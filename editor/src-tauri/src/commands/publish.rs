//! 发布命令：构建卡包、安装到游戏、发布预检与工坊上传。
//! 打包格式与工坊工作区实现在 crate::publish / crate::workshop。

use tauri::State;

use crate::{content_refs, game, game_catalog, project, publish, rules, workshop};
use crate::AppState;

use super::{require_root, touch_last_version};

/// 安装结果：`game_running=true` 时前端提示需重启游戏生效
/// （PCK 在游戏启动时挂载，运行中覆盖安装不会热加载）。
#[derive(serde::Serialize)]
pub struct InstallResult {
    pub dir: String,
    pub game_running: bool,
}

/// 构建卡包到指定目录（不安装）
#[tauri::command]
pub fn build_pack(state: State<AppState>, out_dir: String, version: String) -> Result<String, String> {
    let root = require_root(&state)?;
    let (meta, cards) = project::load_project(&root)?;
    let dir = publish::build_pack(
        &root,
        &out_dir,
        &meta.pack_id,
        &meta.name,
        &meta.author,
        &meta.description,
        &version,
        &cards,
    )?;
    touch_last_version(&root, &meta, &version)?;
    Ok(dir.to_string_lossy().into_owned())
}

/// 一键安装到游戏 mods 目录
#[tauri::command]
pub fn install_to_game(state: State<AppState>, version: String) -> Result<InstallResult, String> {
    let root = require_root(&state)?;
    let game_dir = state.settings.lock().unwrap().game_dir.clone();
    if game_dir.is_empty() {
        return Err("尚未配置游戏目录".into());
    }
    // 前置 mod 兜底：缺失/过期时自动装（游戏运行中锁文件则保持现版本，不阻断装包）
    let _ = game::ensure_bundled_runtime(&game_dir);
    let (meta, cards) = project::load_project(&root)?;
    if cards.is_empty() {
        return Err("卡包中没有卡牌".into());
    }
    let dir = publish::install_to_game(
        &game_dir,
        &root,
        &meta.pack_id,
        &meta.name,
        &meta.author,
        &meta.description,
        &version,
        &cards,
    )?;
    touch_last_version(&root, &meta, &version)?;
    Ok(InstallResult {
        dir,
        game_running: game::game_process_running(),
    })
}

/// 发布前预检：Entry 冲突 / vanilla_id 重复 / 空 custom handler / 缺失文案等
#[tauri::command]
pub fn validate_project(state: State<AppState>) -> Result<Vec<publish::ValidationIssue>, String> {
    let root = require_root(&state)?;
    let (meta, mut cards) = project::load_project(&root)?;
    for card in &mut cards { rules::bind_statuses(card, &meta.rule_statuses)?; }
    let mut issues = publish::preflight_with_pools(
        &meta.pack_id,
        &cards,
        &meta.custom_pools,
    );
    let game_dir = state.settings.lock().map_err(|_| "设置读取失败")?.game_dir.clone();
    let catalog = game_catalog::read_game_catalog(&game_dir).ok();
    issues.extend(content_refs::preflight(&cards, catalog.as_ref()));
    Ok(issues)
}

/// 生成工坊上传工作区（dependencies 按 meta.runtime_workshop_id 写入；
/// meta.workshop_id 恢复 mod_id.txt，防换目录误发新条目）
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn prepare_workshop(
    state: State<AppState>,
    out_dir: String,
    version: String,
    visibility: String,
    change_note: String,
) -> Result<String, String> {
    let root = require_root(&state)?;
    let (meta, cards) = project::load_project(&root)?;
    if cards.is_empty() {
        return Err("卡包中没有卡牌".into());
    }
    let signature = workshop::source_signature(&root, &meta, &cards)?;
    // 重新生成失败后，旧工作区不得继续上传。
    *state.prepared_workshop.lock().map_err(|_| "工坊状态读取失败")? = None;
    let ws = workshop::prepare_workspace(
        &out_dir,
        &root,
        &meta,
        &version,
        &visibility,
        &change_note,
        &cards,
    )?;
    touch_last_version(&root, &meta, &version)?;
    let (current_meta, current_cards) = project::load_project(&root)?;
    if signature != workshop::source_signature(&root, &current_meta, &current_cards)? {
        return Err("生成期间项目内容发生变化，请重新生成工坊工作区".into());
    }
    *state.prepared_workshop.lock().map_err(|_| "工坊状态读取失败")? = Some(workshop::PreparedWorkspace {
        root, workspace: ws.clone(), version, visibility, change_note,
        runtime_dependency: current_meta.runtime_workshop_id,
        source_signature: signature,
        content_signature: workshop::content_signature(&ws)?,
    });
    Ok(ws)
}

/// 调用官方 ModUploader 上传；成功后把 mod_id.txt 回写进项目 meta
#[tauri::command]
pub fn publish_workshop(state: State<AppState>, workspace: String, version: String, visibility: String,
    change_note: String, runtime_dependency: Option<u64>) -> Result<String, String> {
    let root = require_root(&state)?;
    let prepared = state.prepared_workshop.lock().map_err(|_| "工坊状态读取失败")?.clone()
        .ok_or("请先重新生成工坊工作区")?;
    let (meta, cards) = project::load_project(&root)?;
    prepared.verify(&root, &workspace, &version, &visibility, &change_note, runtime_dependency, &meta, &cards)?;
    let uploader = state
        .settings
        .lock()
        .unwrap()
        .uploader_path
        .clone()
        .ok_or("尚未设置 ModUploader.exe 路径（设置 → 工坊上传器）")?;
    let log = workshop::run_uploader(&uploader, &workspace)?;
    if let Some(root) = state.project_root.lock().unwrap().clone() {
        if let Some(id) = workshop::read_workshop_id(&workspace) {
            if let Ok(mut meta) = project::read_meta(&root) {
                if meta.workshop_id != Some(id) {
                    meta.workshop_id = Some(id);
                    let _ = project::write_meta(&root, &meta);
                }
            }
        }
    }
    Ok(log)
}

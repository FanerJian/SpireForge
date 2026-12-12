//! 项目生命周期命令：列表、新建、打开、元数据与备份恢复。
//! 只做参数校验与状态编排，磁盘读写实现在 crate::project / crate::recovery。

use tauri::State;

use crate::model::CardDef;
use crate::model::ProjectMeta;
use crate::{demo, project, project_library, recovery};
use crate::AppState;

use super::{remember_project, require_root};

#[tauri::command]
pub fn list_projects(legacy_path: Option<String>, state: State<AppState>) -> Result<project_library::ProjectLibrary, String> {
    let _guard = state.library_lock.lock().map_err(|_| "卡包列表暂不可用")?;
    let root = project::default_projects_root()?;
    let mut roots = vec![root.clone()];
    // 兼容早期便携版本把项目放在 exe 同级 projects 的情况。
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(|p| p.to_path_buf())) {
        let legacy = dir.join("projects");
        if legacy != root { roots.push(legacy); }
    }
    Ok(project_library::list(&root, &roots, legacy_path.as_deref()))
}

/// 在自动分配的目录创建内置示例卡包（5 张演示卡 + 占位立绘）；path 省略时同 new_project 自动去重
#[tauri::command]
pub fn create_demo_project(path: Option<String>, state: State<AppState>) -> Result<String, String> {
    let path = match path {
        Some(p) if !p.trim().is_empty() => p,
        _ => project::auto_project_dir(&project::default_projects_root()?, "Demo")?,
    };
    demo::create_demo_project(&path)?;
    remember_project(&state, &path);
    *state.project_root.lock().unwrap() = Some(path.clone());
    Ok(path)
}

/// 新建项目默认根目录（编辑器目录下 projects\；不可写时回落 Documents），前端展示去向用
#[tauri::command]
pub fn default_projects_root() -> Result<String, String> {
    project::default_projects_root().map(|p| p.to_string_lossy().into_owned())
}

/// 创建卡包项目。path 省略时自动放到编辑器目录 projects\ 下：
/// 文件夹与 pack_id 同名，重名自动加 _2/_3 后缀（用户无需选目录、无需改名）
#[tauri::command]
pub fn new_project(
    path: Option<String>,
    pack_id: String,
    name: String,
    author: String,
    state: State<AppState>,
) -> Result<String, String> {
    let path = match path {
        Some(p) if !p.trim().is_empty() => p,
        _ => project::auto_project_dir(&project::default_projects_root()?, &pack_id)?,
    };
    project::create_project(&path, &pack_id, &name, &author)?;
    remember_project(&state, &path);
    *state.project_root.lock().unwrap() = Some(path.clone());
    Ok(path)
}

#[tauri::command]
pub fn open_project(
    path: String,
    state: State<AppState>,
) -> Result<(ProjectMeta, Vec<CardDef>), String> {
    let data = project::load_project(&path)?;
    remember_project(&state, &path);
    *state.project_root.lock().unwrap() = Some(path);
    Ok(data)
}

/// 当前项目 meta（前端发布后刷新元数据用）
#[tauri::command]
pub fn get_project_meta(state: State<AppState>) -> Result<ProjectMeta, String> {
    let root = require_root(&state)?;
    project::read_meta(&root)
}

#[tauri::command]
pub fn update_project_meta(state: State<AppState>, meta: ProjectMeta) -> Result<(), String> {
    let root = require_root(&state)?;
    project::write_meta(&root, &meta)
}

#[tauri::command]
pub fn list_backups(state: State<AppState>, path: Option<String>) -> Result<Vec<recovery::BackupEntry>, String> {
    let root = match path { Some(path) => path, None => require_root(&state)? };
    recovery::list(&root)
}

#[tauri::command]
pub fn restore_backup(state: State<AppState>, key: String, path: Option<String>) -> Result<(ProjectMeta, Vec<CardDef>), String> {
    let root = match path { Some(path) => path, None => require_root(&state)? };
    let result = recovery::restore(&root, &key)?;
    *state.project_root.lock().map_err(|_| "项目状态读取失败")? = Some(root.clone());
    remember_project(&state, &root);
    Ok(result)
}

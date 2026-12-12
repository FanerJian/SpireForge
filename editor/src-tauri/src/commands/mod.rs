//! Tauri 命令层：按领域拆分的薄包装。
//!
//! 约定：
//! - 命令只做参数校验、状态编排与错误信息转换，磁盘/网络实现在 crate 的领域模块；
//! - 命令函数必须 `pub`，`generate_handler!` 从 crate 根引用 `commands::<领域>::<命令>`；
//! - 跨领域复用的辅助函数集中在本文件，避免各模块各写一份。

pub mod asset;
pub mod card;
pub mod game;
pub mod import;
pub mod project;
pub mod publish;
pub mod settings;
pub mod update;

use std::collections::HashSet;

use tauri::State;

use crate::model::ProjectMeta;
use crate::project_library;

use crate::AppState;

/// 当前打开的项目根；未打开时返回统一错误。
pub(super) fn require_root(state: &State<AppState>) -> Result<String, String> {
    state
        .project_root
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "尚未打开项目".into())
}

/// 记录最近打开的卡包。记录失败不改变已成功打开的语义，仅打印提示。
pub(super) fn remember_project(state: &State<'_, AppState>, path: &str) {
    let result = (|| {
        let _guard = state.library_lock.lock().map_err(|_| "卡包记录暂不可用")?;
        project_library::remember(&crate::project::default_projects_root()?, path)
    })();
    // 记录失败不能把已成功打开/新建的项目伪装成失败；列表中会显示记录读取问题。
    if let Err(e) = result {
        eprintln!("记录最近卡包失败：{e}");
    }
}

/// 卡牌 id 去重：与现有及本批已用 id 冲突时追加 _2/_3…
pub(super) fn dedup_id(used: &mut HashSet<String>, base: &str) -> String {
    if !used.contains(base) {
        used.insert(base.to_string());
        return base.to_string();
    }
    let mut n = 2;
    loop {
        let cand = format!("{base}_{n}");
        if !used.contains(&cand) {
            used.insert(cand.clone());
            return cand;
        }
        n += 1;
    }
}

/// 把本次构建版本记入 project.json（发布面板的版本号默认值，避免更新时忘改）。
pub(super) fn touch_last_version(root: &str, meta: &ProjectMeta, version: &str) -> Result<(), String> {
    if meta.last_version.as_deref() == Some(version) {
        return Ok(());
    }
    let mut m = meta.clone();
    m.last_version = Some(version.to_string());
    crate::project::write_meta(root, &m)}

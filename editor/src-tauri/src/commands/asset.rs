//! 素材命令：立绘、效果图标与用户选择的文本文件。
//! 所有磁盘路径由 crate::project 限定在项目内，命令层只做项目一致性校验。

use tauri::State;

use crate::{import, project};
use crate::AppState;

use super::require_root;

#[tauri::command]
pub fn save_portrait(
    state: State<AppState>,
    id: String,
    ext: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let root = require_root(&state)?;
    project::save_portrait(&root, &id, &ext, &bytes)
}

#[tauri::command]
pub fn save_effect_icon(
    state: State<AppState>,
    name: String,
    ext: String,
    bytes: Vec<u8>,
    project_root: Option<String>,
) -> Result<String, String> {
    let root = require_root(&state)?;
    if project_root.as_deref().is_some_and(|expected| expected != root) {
        return Err("项目已切换，请重新选择图标".into());
    }
    project::save_effect_icon(&root, &name, &ext, &bytes)
}

#[tauri::command]
pub fn read_portrait(state: State<AppState>, rel: String, project_root: Option<String>) -> Result<Vec<u8>, String> {
    let root = require_root(&state)?;
    if project_root.as_deref().is_some_and(|expected| expected != root) {
        return Err("项目已切换，请重新读取立绘".into());
    }
    project::read_portrait_bytes(&root, &rel)
}

/// 读取用户通过对话框选择的文本文件（导入卡牌 JSON 用）
#[tauri::command]
pub fn read_text_file(path: String) -> Result<String, String> {
    import::read_json_file(std::path::Path::new(&path))
}

/// 写入用户通过对话框指定的文本文件（导出卡牌 JSON 用）
#[tauri::command]
pub fn write_text_file(path: String, content: String) -> Result<(), String> {
    std::fs::write(&path, content).map_err(|e| e.to_string())
}

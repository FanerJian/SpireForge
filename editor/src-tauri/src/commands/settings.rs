//! 设置命令：游戏目录检测、读写设置与工坊上传器路径。
//! 设置持久化在 crate::game，命令层负责校验与默认值。

use tauri::State;

use crate::{game, workshop};
use crate::game::EditorSettings;
use crate::AppState;

#[tauri::command]
pub fn detect_game_dir() -> Option<String> {
    game::detect_game_dir()
}

#[tauri::command]
pub fn get_settings(state: State<AppState>) -> EditorSettings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
pub fn set_game_dir(state: State<AppState>, dir: String) -> Result<(), String> {
    if !game::validate_game_dir(&dir) {
        return Err(
            "目录中未找到 data_sts2_windows_x86_64/sts2.dll，请确认选择了游戏根目录".into(),
        );
    }
    let mut s = state.settings.lock().unwrap();
    s.game_dir = dir;
    game::save_settings(&s)
}

/// 确保内置 ModUploader 已释放；未设置上传器路径时自动指向内置副本
#[tauri::command]
pub fn ensure_bundled_uploader(state: State<AppState>) -> Result<String, String> {
    let base = game::data_dir()
        .ok_or("无法定位应用数据目录")?
        .to_string_lossy()
        .into_owned();
    let exe = workshop::ensure_bundled_uploader(&base)?;
    let mut s = state.settings.lock().unwrap();
    let need = match &s.uploader_path {
        Some(p) => !std::path::Path::new(p).exists(),
        None => true,
    };
    if need {
        s.uploader_path = Some(exe.clone());
        game::save_settings(&s)?;
    }
    Ok(exe)
}

/// 设置 ModUploader.exe 路径
#[tauri::command]
pub fn set_uploader_path(state: State<AppState>, path: String) -> Result<(), String> {
    let mut s = state.settings.lock().unwrap();
    s.uploader_path = if path.is_empty() { None } else { Some(path) };
    game::save_settings(&s)
}

//! 自动更新命令：检查、下载、应用与打开发布页。
//! 网络与文件替换实现在 crate::update；命令层只是薄包装。

use crate::update;

#[tauri::command]
pub async fn check_update(app: tauri::AppHandle) -> Result<Option<update::UpdateCheck>, String> {
    update::check_update(app).await
}

#[tauri::command]
pub async fn download_update(
    app: tauri::AppHandle,
    urls: Vec<String>,
    sha256: String,
    size: u64,
) -> Result<String, String> {
    update::download_update(app, urls, sha256, size).await
}

#[tauri::command]
pub fn apply_update(app: tauri::AppHandle, path: String) -> Result<bool, String> {
    update::apply_update(app, path)
}

#[tauri::command]
pub fn open_release_page(app: tauri::AppHandle) -> Result<(), String> {
    update::open_release_page(app)
}

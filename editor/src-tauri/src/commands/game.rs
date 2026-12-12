//! 游戏交互命令：目录内容、自定义卡池、Runtime 前置 mod 与游戏内桥接。
//! 桥接请求走 crate::game_bridge，动作语义由 Runtime 侧实现。

use tauri::State;

use crate::custom_pools::CustomPoolDef;
use crate::{custom_pools, game, game_bridge, game_catalog};
use crate::AppState;

/// 登记到 Runtime 的拿卡清单（游戏内即时发放：入组 + 战斗中塞手牌）
#[tauri::command]
pub fn queue_card_grant(entries: Vec<String>) -> Result<game::GrantQueueResult, String> {
    game::queue_card_grant(entries)
}

#[tauri::command]
pub fn read_game_bridge(state: State<AppState>) -> Result<serde_json::Value, String> {
    let game_dir = state.settings.lock().map_err(|_| "设置读取失败")?.game_dir.clone();
    game_bridge::read_game_bridge(&game_dir)
}

#[tauri::command]
pub fn queue_game_command(
    state: State<AppState>,
    session_id: String,
    player_id: String,
    command: String,
) -> Result<game_bridge::CommandQueued, String> {
    let game_dir = state.settings.lock().map_err(|_| "设置读取失败")?.game_dir.clone();
    game_bridge::queue_game_command(&game_dir, &session_id, &player_id, &command)
}

/// 检测/安装内置 Runtime 前置 mod 到游戏 mods（幂等、防降级、游戏锁文件时返回 locked）
#[tauri::command]
pub fn ensure_runtime(state: State<AppState>) -> Result<game::RuntimeEnsure, String> {
    let game_dir = state.settings.lock().unwrap().game_dir.clone();
    if game_dir.is_empty() {
        return Err("尚未配置游戏目录".into());
    }
    let result = game::ensure_bundled_runtime(&game_dir)?;
    if result.action != "locked" {
        state.settings.lock().unwrap().runtime_version = Some(result.version.clone());
    }
    Ok(result)
}

#[tauri::command]
pub fn read_game_pools(state: State<AppState>) -> Result<Vec<CustomPoolDef>, String> {
    let game_dir = state
        .settings
        .lock()
        .map_err(|_| "设置读取失败")?
        .game_dir
        .clone();
    custom_pools::read_game_pools(&game_dir)
}

#[tauri::command]
pub fn import_custom_pools(raw: String) -> Result<Vec<CustomPoolDef>, String> {
    custom_pools::parse_catalog(&raw)
}

/// 读取游戏内容目录（Runtime 导出的全部力量/怪物/卡牌，含 mod 内容）。
/// 文件不存在/损坏时报错，由前端静默降级为内置目录。
#[tauri::command]
pub fn read_game_catalog(state: State<AppState>) -> Result<game_catalog::RuntimeCatalog, String> {
    let game_dir = state
        .settings
        .lock()
        .map_err(|_| "设置读取失败")?
        .game_dir
        .clone();
    game_catalog::read_game_catalog(&game_dir)
}

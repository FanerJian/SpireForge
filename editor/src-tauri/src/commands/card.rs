//! 卡牌读写命令：保存、改名、删除与撤销删除。
//! 卡牌内容的一致性处理（状态绑定、内容引用）在保存路径统一完成。

use tauri::State;

use crate::model::CardDef;
use crate::{content_refs, game_catalog, project, rules};
use crate::AppState;

use super::require_root;

#[tauri::command]
pub fn save_card(state: State<AppState>, mut card: CardDef) -> Result<(), String> {
    let root = require_root(&state)?;
    let game_dir = state.settings.lock().map_err(|_| "设置读取失败")?.game_dir.clone();
    let catalog = game_catalog::read_game_catalog(&game_dir).ok();
    rules::bind_statuses(&mut card, &project::read_meta(&root)?.rule_statuses)?;
    content_refs::enrich(&mut card, catalog.as_ref());
    // Keep previously learned Workshop identities when saving an offline UI snapshot.
    if let Ok(previous) = project::read_card(&root, &card.id) {
        content_refs::merge_known(&mut card, &previous.content_dependencies);
    }
    project::add_card(&root, &card)
}

/// 重命名卡牌（事务：新文件 → meta 原位替换 → 删旧文件；默认命名立绘跟随）。
/// 注意：改名会改变 Entry，已发布/安装过的卡会破坏存档引用，前端需先警告。
#[tauri::command]
pub fn rename_card(state: State<AppState>, old_id: String, new_id: String) -> Result<CardDef, String> {
    let root = require_root(&state)?;
    project::rename_card(&root, &old_id, &new_id)?;
    project::read_card(&root, &new_id)
}

#[tauri::command]
pub fn delete_card(state: State<AppState>, id: String) -> Result<(), String> {
    let root = require_root(&state)?;
    project::remove_card(&root, &id)
}

#[tauri::command]
pub fn restore_deleted_card(state: State<AppState>, card: CardDef, index: usize) -> Result<(), String> {
    project::restore_deleted_card(&require_root(&state)?, &card, index)
}

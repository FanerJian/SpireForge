//! 导入导出命令：原生卡牌、外来格式、整包与 .pck 卡包。
//! 卡牌 id 去重与落盘统一在 crate::import 的转换结果之上完成。

use std::collections::HashSet;

use tauri::State;

use crate::model::CardDef;
use crate::{import, project, vanilla};
use crate::AppState;

use super::{dedup_id, require_root};

#[tauri::command]
pub fn import_card_json(state: State<AppState>, raw: String) -> Result<CardDef, String> {
    let root = require_root(&state)?;
    project::import_card_json(&root, &raw)
}

#[tauri::command]
pub fn export_card_json(state: State<AppState>, id: String) -> Result<String, String> {
    let root = require_root(&state)?;
    project::export_card_json(&root, &id)
}

/// 导入他人制作的卡牌（原生格式完整保真；外来格式启发式映射并返回说明）
#[tauri::command]
pub fn import_card_any(state: State<AppState>, raw: String) -> Result<import::ImportReport, String> {
    let report = import::import_any(&raw)?;
    let root = require_root(&state)?;
    let meta = project::read_meta(&root)?;
    let mut used: HashSet<String> = meta.cards.iter().cloned().collect();
    let mut card = report.card;
    card.id = dedup_id(&mut used, &card.id);
    project::add_card(&root, &card)?;
    let card = project::read_card(&root, &card.id)?;
    Ok(import::ImportReport { card, ..report })
}

/// 批量导入卡牌 JSON（数组 / {cards:[...]} / SpireForge 整包），逐张入库并自动去重 id
#[tauri::command]
pub fn import_cards_any(
    state: State<AppState>,
    raw: String,
) -> Result<Vec<import::ImportReport>, String> {
    let reports = import::import_many(&raw)?;
    let root = require_root(&state)?;
    let meta = project::read_meta(&root)?;
    let mut used: HashSet<String> = meta.cards.iter().cloned().collect();
    let mut out = Vec::new();
    for r in reports {
        let mut card = r.card;
        card.id = dedup_id(&mut used, &card.id);
        project::add_card(&root, &card)?;
        let card = project::read_card(&root, &card.id)?;
        out.push(import::ImportReport { card, ..r });
    }
    Ok(out)
}

/// 从 .pck 卡包导入：解出 cards/*.json 与 images/ 立绘；立绘按卡牌最终 id
/// 落盘到 assets/cards/（导入→再打包不再丢图），找不到图的卡清空 portrait 并说明
#[tauri::command]
pub fn import_pack_pck(
    state: State<AppState>,
    path: String,
) -> Result<import::PckImportResult, String> {
    let result = import::import_pck(&path)?;
    let root = require_root(&state)?;
    let meta = project::read_meta(&root)?;
    let mut used: HashSet<String> = meta.cards.iter().cloned().collect();
    let mut imported = Vec::new();
    for r in result.imported {
        let mut r = r;
        let mut card = r.card;
        card.id = dedup_id(&mut used, &card.id);
        if !card.portrait.is_empty() {
            // 包内 portrait 是 PCK 内路径（images/cards/x.png），按最后一段文件名匹配解出的图
            let fname = card
                .portrait
                .rsplit('/')
                .next()
                .unwrap_or_default()
                .to_string();
            card.portrait = match import::find_image(&result.images, &card.portrait) {
                Some(img) => {
                    let ext = fname.rsplit('.').next().unwrap_or("png").to_string();
                    match project::save_portrait(&root, &card.id, &ext, &img.data) {
                        Ok(rel) => rel,
                        Err(e) => {
                            r.notes
                                .push(format!("立绘 {fname} 落盘失败（{e}），已移除引用"));
                            String::new()
                        }
                    }
                }
                None => {
                    r.notes.push(format!("包内未找到立绘 {fname}，已移除引用"));
                    String::new()
                }
            };
        }
        import::restore_effect_icons(&root, &mut card, &result.images)?;
        project::add_card(&root, &card)?;
        let card = project::read_card(&root, &card.id)?;
        imported.push(import::ImportReport { card, ..r });
    }
    Ok(import::PckImportResult {
        imported,
        errors: result.errors,
        images: vec![],
    })
}

/// 原版卡牌目录（导入原版卡用）
#[tauri::command]
pub fn vanilla_catalog() -> serde_json::Value {
    vanilla::catalog().clone()
}

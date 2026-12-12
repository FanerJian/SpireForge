//! SpireForge 编辑器后端入口。
//!
//! 分层：
//! - [`commands`]：Tauri 命令薄包装，按领域拆分（项目 / 卡牌 / 素材 / 导入 / 设置 / 游戏 / 发布 / 更新）
//! - 领域模块：`project` `publish` `workshop` `game` `rules` `import` 等，负责磁盘、网络与协议实现
//! - [`AppState`]：跨命令共享的会话状态（当前项目、设置、待上传的工坊工作区）
//!
//! 卡牌 JSON 是前端、Rust 与游戏 Runtime 的唯一契约；字段与枚举变更需三处同步，
//! 见 `docs/SCHEMA.md` 与 `docs/ARCHITECTURE.md`。

mod commands;
mod custom_pools;
mod content_refs;
mod demo;
mod game;
mod game_bridge;
mod game_catalog;
mod import;
mod model;
mod project;
mod project_library;
mod publish;
mod recovery;
mod rules;
mod update;
mod vanilla;
mod workshop;

use game::EditorSettings;
use std::sync::Mutex;

/// 全局编辑器状态：当前项目根、用户设置、卡包列表锁与待上传工作区。
pub struct AppState {
    pub project_root: Mutex<Option<String>>,
    pub settings: Mutex<EditorSettings>,
    pub library_lock: Mutex<()>,
    pub prepared_workshop: Mutex<Option<workshop::PreparedWorkspace>>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            project_root: Mutex::new(None),
            settings: Mutex::new(game::load_settings()),
            library_lock: Mutex::new(()),
            prepared_workshop: Mutex::new(None),
        })
        .setup(|_app| {
            // 上一轮自动更新的 editor.exe.old 残留清理（删不掉留给下次启动）
            update::cleanup_old_update();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // 设置
            commands::settings::detect_game_dir,
            commands::settings::get_settings,
            commands::settings::set_game_dir,
            commands::settings::ensure_bundled_uploader,
            commands::settings::set_uploader_path,
            // 自动更新
            commands::update::check_update,
            commands::update::download_update,
            commands::update::apply_update,
            commands::update::open_release_page,
            // 游戏交互
            commands::game::ensure_runtime,
            commands::game::queue_card_grant,
            commands::game::read_game_bridge,
            commands::game::queue_game_command,
            commands::game::read_game_pools,
            commands::game::import_custom_pools,
            commands::game::read_game_catalog,
            // 项目
            commands::project::create_demo_project,
            commands::project::new_project,
            commands::project::default_projects_root,
            commands::project::list_projects,
            commands::project::open_project,
            commands::project::get_project_meta,
            commands::project::update_project_meta,
            commands::project::list_backups,
            commands::project::restore_backup,
            // 卡牌
            commands::card::save_card,
            commands::card::rename_card,
            commands::card::delete_card,
            commands::card::restore_deleted_card,
            // 素材
            commands::asset::save_portrait,
            commands::asset::save_effect_icon,
            commands::asset::read_portrait,
            commands::asset::read_text_file,
            commands::asset::write_text_file,
            // 导入导出
            commands::import::import_card_json,
            commands::import::export_card_json,
            commands::import::import_card_any,
            commands::import::import_cards_any,
            commands::import::import_pack_pck,
            commands::import::vanilla_catalog,
            // 发布
            commands::publish::build_pack,
            commands::publish::install_to_game,
            commands::publish::validate_project,
            commands::publish::prepare_workshop,
            commands::publish::publish_workshop,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

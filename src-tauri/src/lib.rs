pub mod audio;
pub mod commands;
pub mod settings;
pub mod tablet;
pub mod vault;

use chrono::Utc;
use commands::AppState;
use settings::{InMemorySettingsStore, JsonSettingsStore, SettingsStore};
use std::sync::Arc;
use tablet::{LibwacomInspector, TabletInspector};
use uuid::Uuid;
use vault::{expand_vault_path, FsVaultRepository, VaultRepository};

pub const SCHEMA_VERSION: u32 = 1;

pub fn new_entity_id() -> String {
    Uuid::now_v7().to_string()
}

pub fn now_utc_iso() -> String {
    Utc::now().to_rfc3339()
}

fn build_default_settings_store() -> Arc<dyn SettingsStore> {
    match JsonSettingsStore::default_config_path() {
        Ok(path) => Arc::new(JsonSettingsStore::new(path)),
        Err(error) => {
            eprintln!(
                "warning: unable to resolve OS config directory, using in-memory settings: {error}"
            );
            Arc::new(InMemorySettingsStore::default())
        }
    }
}

fn try_open_initial_vault(settings_store: &dyn SettingsStore) -> Option<Arc<dyn VaultRepository>> {
    let settings = settings_store.load().ok()?;
    let path = settings.active_vault_path?;
    let expanded = expand_vault_path(&path).ok()?;
    match FsVaultRepository::new(expanded) {
        Ok(repo) => Some(Arc::new(repo)),
        Err(error) => {
            eprintln!("warning: saved vault path '{path}' could not be opened: {error}");
            None
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let settings_store = build_default_settings_store();
    let tablet_inspector: Arc<dyn TabletInspector> = Arc::new(LibwacomInspector::default());
    let initial_vault = try_open_initial_vault(settings_store.as_ref());
    let app_state = AppState::new(settings_store, tablet_inspector, initial_vault);

    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(app_state)
        .setup(|app| {
            tablet::event_bridge::install_linux_stylus_bridge(app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::load_settings,
            commands::save_settings,
            commands::read_omarchy_theme,
            commands::audio::audio_play,
            commands::audio::audio_pause,
            commands::audio::audio_resume,
            commands::audio::audio_seek,
            commands::audio::audio_set_rate,
            commands::audio::audio_stop,
            commands::audio::audio_status,
            commands::tablet::detect_tablets,
            commands::vault::vault_open,
            commands::vault::vault_list_tree,
            commands::vault::vault_create_folder,
            commands::vault::vault_create_document,
            commands::vault::vault_rename_entry,
            commands::vault::vault_move_entry,
            commands::vault::vault_delete_entry,
            commands::vault::vault_load_document,
            commands::vault::vault_save_document,
            commands::vault::vault_import_asset,
            commands::vault::vault_resolve_asset_path,
            commands::vault::vault_load_pdf_annotations,
            commands::vault::vault_save_pdf_annotations,
        ])
        .run(tauri::generate_context!());

    if let Err(error) = result {
        eprintln!("failed to run Ajna-Flow application: {error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_valid_uuid_v7_ids() {
        let id = new_entity_id();
        let parsed = Uuid::parse_str(&id);
        assert!(parsed.is_ok());
        assert_eq!(parsed.ok().map(|u| u.get_version_num()), Some(7));
    }

    #[test]
    fn formats_utc_rfc3339_timestamps() {
        let ts = now_utc_iso();
        assert!(chrono::DateTime::parse_from_rfc3339(&ts).is_ok());
    }
}

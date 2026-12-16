pub mod commands;
pub mod settings;

use chrono::Utc;
use commands::AppState;
use settings::{InMemorySettingsStore, JsonSettingsStore, SettingsStore};
use std::sync::Arc;
use uuid::Uuid;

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = AppState::new(build_default_settings_store());

    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            commands::load_settings,
            commands::save_settings,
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

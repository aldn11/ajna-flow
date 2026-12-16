use crate::settings::{AppSettings, SettingsError, SettingsStore};
use std::sync::Arc;
use tauri::State;

pub struct AppState {
    pub settings: Arc<dyn SettingsStore>,
}

impl AppState {
    pub fn new(settings: Arc<dyn SettingsStore>) -> Self {
        Self { settings }
    }
}

#[tauri::command]
pub fn load_settings(state: State<'_, AppState>) -> Result<AppSettings, SettingsError> {
    state.settings.load()
}

#[tauri::command]
pub fn save_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<(), SettingsError> {
    state.settings.save(&settings)
}

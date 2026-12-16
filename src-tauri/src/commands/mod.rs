pub mod vault;

use crate::settings::{AppSettings, SettingsError, SettingsStore};
use crate::vault::{VaultError, VaultRepository};
use std::sync::{Arc, RwLock};
use tauri::State;

pub struct AppState {
    pub settings: Arc<dyn SettingsStore>,
    active_vault: RwLock<Option<Arc<dyn VaultRepository>>>,
}

impl AppState {
    pub fn new(
        settings: Arc<dyn SettingsStore>,
        initial_vault: Option<Arc<dyn VaultRepository>>,
    ) -> Self {
        Self {
            settings,
            active_vault: RwLock::new(initial_vault),
        }
    }

    pub fn active_vault(&self) -> Result<Arc<dyn VaultRepository>, VaultError> {
        let guard = self
            .active_vault
            .read()
            .map_err(|_| VaultError::LockPoisoned)?;
        guard.clone().ok_or(VaultError::NoActiveVault)
    }

    pub fn set_active_vault(
        &self,
        vault: Option<Arc<dyn VaultRepository>>,
    ) -> Result<(), VaultError> {
        let mut guard = self
            .active_vault
            .write()
            .map_err(|_| VaultError::LockPoisoned)?;
        *guard = vault;
        Ok(())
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

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Error)]
pub enum SettingsError {
    #[error("failed to resolve configuration directory")]
    ConfigDirUnavailable,
    #[error("failed to create settings directory '{path}': {source}")]
    CreateDir {
        path: String,
        #[source]
        source: std::io::Error,
    },
    #[error("failed to read settings file '{path}': {source}")]
    ReadFile {
        path: String,
        #[source]
        source: std::io::Error,
    },
    #[error("failed to write settings file '{path}': {source}")]
    WriteFile {
        path: String,
        #[source]
        source: std::io::Error,
    },
    #[error("failed to serialize settings: {0}")]
    Serialize(#[from] serde_json::Error),
    #[error("settings lock poisoned")]
    LockPoisoned,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedSettingsError {
    code: &'static str,
    message: String,
}

impl Serialize for SettingsError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let code = match self {
            Self::ConfigDirUnavailable => "CONFIG_DIR_UNAVAILABLE",
            Self::CreateDir { .. } => "CREATE_DIR_FAILED",
            Self::ReadFile { .. } => "READ_FAILED",
            Self::WriteFile { .. } => "WRITE_FAILED",
            Self::Serialize(_) => "SERIALIZE_FAILED",
            Self::LockPoisoned => "LOCK_POISONED",
        };
        let payload = SerializedSettingsError {
            code,
            message: self.to_string(),
        };
        payload.serialize(serializer)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    #[default]
    Dark,
    Light,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct InkPresets {
    pub color_swatches: Vec<String>,
    pub default_smoothing: f64,
}

impl Default for InkPresets {
    fn default() -> Self {
        Self {
            color_swatches: vec![
                "#e6e8ec".to_string(),
                "#111317".to_string(),
                "#60a5fa".to_string(),
                "#f87171".to_string(),
                "#34d399".to_string(),
                "#fbbf24".to_string(),
            ],
            default_smoothing: 0.65,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub active_vault_path: Option<String>,
    pub theme: ThemeMode,
    pub ink_presets: InkPresets,
    pub shortcuts: BTreeMap<String, String>,
    pub tablet_bindings: BTreeMap<String, BTreeMap<String, serde_json::Value>>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            active_vault_path: None,
            theme: ThemeMode::Dark,
            ink_presets: InkPresets::default(),
            shortcuts: BTreeMap::new(),
            tablet_bindings: BTreeMap::new(),
        }
    }
}

pub trait SettingsStore: Send + Sync {
    fn load(&self) -> Result<AppSettings, SettingsError>;
    fn save(&self, settings: &AppSettings) -> Result<(), SettingsError>;
}

pub struct JsonSettingsStore {
    path: PathBuf,
}

impl JsonSettingsStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn default_config_path() -> Result<PathBuf, SettingsError> {
        let base = dirs::config_dir().ok_or(SettingsError::ConfigDirUnavailable)?;
        Ok(base.join("ajna-flow").join("settings.json"))
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl SettingsStore for JsonSettingsStore {
    fn load(&self) -> Result<AppSettings, SettingsError> {
        if !self.path.exists() {
            return Ok(AppSettings::default());
        }

        let bytes = fs::read(&self.path).map_err(|source| SettingsError::ReadFile {
            path: self.path.display().to_string(),
            source,
        })?;

        match serde_json::from_slice::<AppSettings>(&bytes) {
            Ok(settings) => Ok(settings),
            Err(error) => {
                eprintln!(
                    "warning: corrupt settings file at '{}', falling back to defaults: {error}",
                    self.path.display()
                );
                Ok(AppSettings::default())
            }
        }
    }

    fn save(&self, settings: &AppSettings) -> Result<(), SettingsError> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|source| SettingsError::CreateDir {
                path: parent.display().to_string(),
                source,
            })?;
        }

        let payload = serde_json::to_string_pretty(settings)?;
        let file_name = self
            .path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("settings.json");
        let tmp_name = format!("{file_name}.tmp.{}", Uuid::now_v7());
        let tmp_path = self.path.with_file_name(tmp_name);

        let write_result = (|| -> Result<(), std::io::Error> {
            let mut file = File::create(&tmp_path)?;
            file.write_all(payload.as_bytes())?;
            file.write_all(b"\n")?;
            file.sync_all()?;
            fs::rename(&tmp_path, &self.path)?;
            Ok(())
        })();

        if let Err(source) = write_result {
            let _ = fs::remove_file(&tmp_path);
            return Err(SettingsError::WriteFile {
                path: self.path.display().to_string(),
                source,
            });
        }

        Ok(())
    }
}

pub struct InMemorySettingsStore {
    inner: RwLock<AppSettings>,
}

impl InMemorySettingsStore {
    pub fn new(initial: AppSettings) -> Self {
        Self {
            inner: RwLock::new(initial),
        }
    }
}

impl Default for InMemorySettingsStore {
    fn default() -> Self {
        Self::new(AppSettings::default())
    }
}

impl SettingsStore for InMemorySettingsStore {
    fn load(&self) -> Result<AppSettings, SettingsError> {
        let guard = self.inner.read().map_err(|_| SettingsError::LockPoisoned)?;
        Ok(guard.clone())
    }

    fn save(&self, settings: &AppSettings) -> Result<(), SettingsError> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| SettingsError::LockPoisoned)?;
        *guard = settings.clone();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn missing_file_returns_dark_mode_defaults() {
        let dir = TempDir::new().expect("tempdir");
        let store = JsonSettingsStore::new(dir.path().join("settings.json"));

        let loaded = store.load().expect("load defaults");
        assert_eq!(loaded.theme, ThemeMode::Dark);
        assert_eq!(loaded.active_vault_path, None);
        assert_eq!(loaded.ink_presets.default_smoothing, 0.65);
    }

    #[test]
    fn json_store_round_trip_and_atomic_write() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("nested").join("settings.json");
        let store = JsonSettingsStore::new(path.clone());

        let mut settings = AppSettings {
            active_vault_path: Some("/home/user/AjnaFlow-Vault".to_string()),
            theme: ThemeMode::Light,
            ..AppSettings::default()
        };
        settings
            .shortcuts
            .insert("edit.undo".to_string(), "Ctrl+Z".to_string());

        store.save(&settings).expect("save settings");
        let loaded = store.load().expect("load saved settings");
        assert_eq!(loaded, settings);

        // Ensure no leftover temporary sibling files remain after atomic rename
        let entries: Vec<String> = fs::read_dir(path.parent().expect("parent"))
            .expect("read_dir")
            .filter_map(|e| e.ok())
            .filter_map(|e| e.file_name().into_string().ok())
            .collect();
        assert_eq!(entries, vec!["settings.json".to_string()]);
    }

    #[test]
    fn corrupt_json_falls_back_gracefully_to_defaults() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("settings.json");
        fs::write(&path, "{ invalid json :::").expect("write corrupt file");

        let store = JsonSettingsStore::new(path);
        let loaded = store.load().expect("graceful fallback");
        assert_eq!(loaded, AppSettings::default());
    }

    #[test]
    fn non_utf8_corrupt_file_falls_back_gracefully_to_defaults() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("settings.json");
        fs::write(&path, [0xff_u8, 0xfe, 0x00, 0x80]).expect("write invalid utf-8 bytes");

        let store = JsonSettingsStore::new(path);
        let loaded = store.load().expect("graceful fallback");
        assert_eq!(loaded, AppSettings::default());
    }

    #[test]
    fn partial_json_fills_missing_fields_with_defaults() {
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("settings.json");
        fs::write(&path, r#"{"theme":"light"}"#).expect("write partial json");

        let store = JsonSettingsStore::new(path);
        let loaded = store.load().expect("load partial");
        assert_eq!(loaded.theme, ThemeMode::Light);
        assert_eq!(loaded.active_vault_path, None);
        assert_eq!(loaded.ink_presets, InkPresets::default());
    }

    #[test]
    fn in_memory_store_round_trip() {
        let store = InMemorySettingsStore::default();
        assert_eq!(store.load().expect("initial").theme, ThemeMode::Dark);

        let updated = AppSettings {
            theme: ThemeMode::Light,
            ..AppSettings::default()
        };
        store.save(&updated).expect("save");
        assert_eq!(store.load().expect("reloaded").theme, ThemeMode::Light);
    }
}

use crate::audio::{AudioError, AudioPlaybackStatus};
use crate::commands::AppState;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn audio_play(
    state: State<'_, AppState>,
    bundle_rel_path: String,
    asset_rel_path: String,
    rate: f32,
) -> Result<AudioPlaybackStatus, AudioError> {
    let vault = state.active_vault()?;
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || {
        let abs_path = vault.resolve_asset_path(&bundle_rel_path, &asset_rel_path)?;
        audio.play(abs_path, rate)
    })
    .await
    .map_err(|_| AudioError::WorkerUnavailable)?
}

#[tauri::command]
pub async fn audio_pause(state: State<'_, AppState>) -> Result<AudioPlaybackStatus, AudioError> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || audio.pause())
        .await
        .map_err(|_| AudioError::WorkerUnavailable)?
}

#[tauri::command]
pub async fn audio_resume(state: State<'_, AppState>) -> Result<AudioPlaybackStatus, AudioError> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || audio.resume())
        .await
        .map_err(|_| AudioError::WorkerUnavailable)?
}

#[tauri::command]
pub async fn audio_seek(
    state: State<'_, AppState>,
    seconds: f64,
) -> Result<AudioPlaybackStatus, AudioError> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || audio.seek(seconds))
        .await
        .map_err(|_| AudioError::WorkerUnavailable)?
}

#[tauri::command]
pub async fn audio_set_rate(
    state: State<'_, AppState>,
    rate: f32,
) -> Result<AudioPlaybackStatus, AudioError> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || audio.set_rate(rate))
        .await
        .map_err(|_| AudioError::WorkerUnavailable)?
}

#[tauri::command]
pub async fn audio_stop(state: State<'_, AppState>) -> Result<(), AudioError> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || audio.stop())
        .await
        .map_err(|_| AudioError::WorkerUnavailable)?
}

#[tauri::command]
pub async fn audio_status(state: State<'_, AppState>) -> Result<AudioPlaybackStatus, AudioError> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || audio.status())
        .await
        .map_err(|_| AudioError::WorkerUnavailable)?
}

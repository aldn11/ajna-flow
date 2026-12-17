use crate::commands::AppState;
use crate::tablet::{TabletError, TabletProfile};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn detect_tablets(state: State<'_, AppState>) -> Result<Vec<TabletProfile>, TabletError> {
    let inspector = Arc::clone(&state.tablet_inspector);
    tauri::async_runtime::spawn_blocking(move || inspector.detect_tablets())
        .await
        .map_err(|error| TabletError::TaskFailed(error.to_string()))?
}

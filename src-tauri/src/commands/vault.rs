use crate::commands::AppState;
use crate::vault::{
    expand_vault_path, AssetDescriptor, CreateDocumentRequest, DocumentPayload, FsVaultRepository,
    ImportAssetRequest, PdfAnnotationOverlay, VaultError, VaultTreeEntry,
};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub fn vault_open(
    state: State<'_, AppState>,
    path: String,
    create_if_missing: Option<bool>,
) -> Result<String, VaultError> {
    let vault_path = expand_vault_path(&path)?;
    let repo = if create_if_missing.unwrap_or(false) {
        FsVaultRepository::create_or_open(vault_path)?
    } else {
        FsVaultRepository::new(vault_path)?
    };
    let resolved = repo.root().to_string_lossy().into_owned();
    state.set_active_vault(Some(Arc::new(repo)))?;
    Ok(resolved)
}

#[tauri::command]
pub fn vault_list_tree(state: State<'_, AppState>) -> Result<Vec<VaultTreeEntry>, VaultError> {
    state.active_vault()?.list_tree()
}

#[tauri::command]
pub fn vault_create_folder(
    state: State<'_, AppState>,
    parent_rel_path: String,
    name: String,
) -> Result<VaultTreeEntry, VaultError> {
    state.active_vault()?.create_folder(&parent_rel_path, &name)
}

#[tauri::command]
pub fn vault_create_document(
    state: State<'_, AppState>,
    request: CreateDocumentRequest,
) -> Result<VaultTreeEntry, VaultError> {
    state.active_vault()?.create_document(request)
}

#[tauri::command]
pub fn vault_rename_entry(
    state: State<'_, AppState>,
    rel_path: String,
    new_name: String,
) -> Result<VaultTreeEntry, VaultError> {
    state.active_vault()?.rename_entry(&rel_path, &new_name)
}

#[tauri::command]
pub fn vault_move_entry(
    state: State<'_, AppState>,
    rel_path: String,
    target_folder_rel_path: String,
) -> Result<VaultTreeEntry, VaultError> {
    state
        .active_vault()?
        .move_entry(&rel_path, &target_folder_rel_path)
}

#[tauri::command]
pub fn vault_delete_entry(state: State<'_, AppState>, rel_path: String) -> Result<(), VaultError> {
    state.active_vault()?.delete_entry(&rel_path)
}

#[tauri::command]
pub fn vault_load_document(
    state: State<'_, AppState>,
    bundle_rel_path: String,
) -> Result<DocumentPayload, VaultError> {
    state.active_vault()?.load_document(&bundle_rel_path)
}

#[tauri::command]
pub fn vault_save_document(
    state: State<'_, AppState>,
    bundle_rel_path: String,
    payload: DocumentPayload,
) -> Result<(), VaultError> {
    state
        .active_vault()?
        .save_document(&bundle_rel_path, &payload)
}

#[tauri::command]
pub fn vault_import_asset(
    state: State<'_, AppState>,
    bundle_rel_path: String,
    request: ImportAssetRequest,
) -> Result<AssetDescriptor, VaultError> {
    state
        .active_vault()?
        .import_asset(&bundle_rel_path, request)
}

#[tauri::command]
pub fn vault_resolve_asset_path(
    state: State<'_, AppState>,
    bundle_rel_path: String,
    asset_rel_path: String,
) -> Result<String, VaultError> {
    let resolved = state
        .active_vault()?
        .resolve_asset_path(&bundle_rel_path, &asset_rel_path)?;
    Ok(resolved.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn vault_load_pdf_annotations(
    state: State<'_, AppState>,
    bundle_rel_path: String,
    asset_id: String,
) -> Result<PdfAnnotationOverlay, VaultError> {
    state
        .active_vault()?
        .load_pdf_annotations(&bundle_rel_path, &asset_id)
}

#[tauri::command]
pub fn vault_save_pdf_annotations(
    state: State<'_, AppState>,
    bundle_rel_path: String,
    asset_id: String,
    overlay: PdfAnnotationOverlay,
) -> Result<(), VaultError> {
    state
        .active_vault()?
        .save_pdf_annotations(&bundle_rel_path, &asset_id, &overlay)
}

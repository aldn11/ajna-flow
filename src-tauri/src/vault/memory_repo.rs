use super::{
    is_same_or_descendant, join_rel_path, parse_rel_path, sanitize_asset_filename,
    sort_tree_entries, validate_asset_id, validate_entry_name, validate_schema_version,
    AssetDescriptor, AssetImportSource, CreateDocumentRequest, DocumentKind, DocumentPayload,
    ImportAssetRequest, PdfAnnotationOverlay, VaultError, VaultRepository, VaultTreeEntry,
    ASSETS_DIR_NAME,
};
use crate::{new_entity_id, now_utc_iso};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::PathBuf;
use std::sync::RwLock;

#[derive(Debug, Clone)]
struct StoredAsset {
    descriptor: AssetDescriptor,
    bytes: Vec<u8>,
}

#[derive(Debug, Clone)]
struct StoredBundle {
    kind: DocumentKind,
    payload: DocumentPayload,
    assets: BTreeMap<String, StoredAsset>,
    pdf_annotations: BTreeMap<String, PdfAnnotationOverlay>,
}

#[derive(Debug, Default)]
struct MemoryVaultState {
    folders: BTreeSet<String>,
    bundles: BTreeMap<String, StoredBundle>,
}

/// Pure in-memory `VaultRepository` adapter for unit and IPC command testing.
#[derive(Debug, Default)]
pub struct InMemoryVaultRepository {
    state: RwLock<MemoryVaultState>,
}

impl InMemoryVaultRepository {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn read_asset_bytes(
        &self,
        bundle_rel_path: &str,
        asset_rel_path: &str,
    ) -> Result<Vec<u8>, VaultError> {
        let guard = self.state.read().map_err(|_| VaultError::LockPoisoned)?;
        let bundle = guard
            .bundles
            .get(bundle_rel_path)
            .ok_or_else(|| VaultError::NotFound {
                path: bundle_rel_path.to_string(),
            })?;
        bundle
            .assets
            .get(asset_rel_path)
            .map(|asset| asset.bytes.clone())
            .ok_or_else(|| VaultError::NotFound {
                path: format!("{bundle_rel_path}/{asset_rel_path}"),
            })
    }

    fn ensure_folder_exists(
        state: &MemoryVaultState,
        folder_rel_path: &str,
    ) -> Result<(), VaultError> {
        let segments = parse_rel_path(folder_rel_path)?;
        if segments.is_empty() {
            return Ok(());
        }
        if state.bundles.contains_key(folder_rel_path) {
            return Err(VaultError::NotAFolder {
                path: folder_rel_path.to_string(),
            });
        }
        if !state.folders.contains(folder_rel_path) {
            return Err(VaultError::NotFound {
                path: folder_rel_path.to_string(),
            });
        }
        Ok(())
    }

    fn entry_exists(state: &MemoryVaultState, rel_path: &str) -> bool {
        state.folders.contains(rel_path) || state.bundles.contains_key(rel_path)
    }

    fn build_folder_children(state: &MemoryVaultState, parent_rel: &str) -> Vec<VaultTreeEntry> {
        let mut entries = Vec::new();
        let expected_depth = if parent_rel.is_empty() {
            1
        } else {
            parent_rel.split('/').count() + 1
        };

        for folder_path in &state.folders {
            let depth = folder_path.split('/').count();
            if depth != expected_depth {
                continue;
            }
            let matches_parent = if parent_rel.is_empty() {
                true
            } else {
                folder_path.starts_with(&format!("{parent_rel}/"))
            };
            if !matches_parent {
                continue;
            }
            let name = folder_path
                .rsplit('/')
                .next()
                .unwrap_or(folder_path)
                .to_string();
            let children = Self::build_folder_children(state, folder_path);
            entries.push(VaultTreeEntry::Folder {
                name,
                rel_path: folder_path.clone(),
                children,
            });
        }

        for (bundle_path, bundle) in &state.bundles {
            let depth = bundle_path.split('/').count();
            if depth != expected_depth {
                continue;
            }
            let matches_parent = if parent_rel.is_empty() {
                true
            } else {
                bundle_path.starts_with(&format!("{parent_rel}/"))
            };
            if !matches_parent {
                continue;
            }
            let file_name = bundle_path.rsplit('/').next().unwrap_or(bundle_path);
            let display_name = DocumentKind::from_bundle_name(file_name)
                .map(|(name, _)| name)
                .unwrap_or_else(|| file_name.to_string());
            entries.push(VaultTreeEntry::Document {
                id: bundle.payload.id().to_string(),
                name: display_name,
                rel_path: bundle_path.clone(),
                document_kind: bundle.kind,
                created_at: bundle.payload.created_at().to_string(),
                updated_at: bundle.payload.updated_at().to_string(),
                cover: bundle.payload.notebook_cover(),
            });
        }

        sort_tree_entries(&mut entries);
        entries
    }

    fn relocate_prefix(state: &mut MemoryVaultState, old_prefix: &str, new_prefix: &str) {
        let old_slash = format!("{old_prefix}/");

        let moved_folders: Vec<String> = state
            .folders
            .iter()
            .filter(|path| path.as_str() == old_prefix || path.starts_with(&old_slash))
            .cloned()
            .collect();
        for old_path in moved_folders {
            state.folders.remove(&old_path);
            let updated = if old_path == old_prefix {
                new_prefix.to_string()
            } else {
                format!("{new_prefix}/{}", &old_path[old_slash.len()..])
            };
            state.folders.insert(updated);
        }

        let moved_bundles: Vec<(String, StoredBundle)> = state
            .bundles
            .iter()
            .filter(|(path, _)| path.as_str() == old_prefix || path.starts_with(&old_slash))
            .map(|(path, bundle)| (path.clone(), bundle.clone()))
            .collect();
        for (old_path, bundle) in moved_bundles {
            state.bundles.remove(&old_path);
            let updated = if old_path == old_prefix {
                new_prefix.to_string()
            } else {
                format!("{new_prefix}/{}", &old_path[old_slash.len()..])
            };
            state.bundles.insert(updated, bundle);
        }
    }
}

impl VaultRepository for InMemoryVaultRepository {
    fn list_tree(&self) -> Result<Vec<VaultTreeEntry>, VaultError> {
        let guard = self.state.read().map_err(|_| VaultError::LockPoisoned)?;
        Ok(Self::build_folder_children(&guard, ""))
    }

    fn create_folder(
        &self,
        parent_rel_path: &str,
        name: &str,
    ) -> Result<VaultTreeEntry, VaultError> {
        validate_entry_name(name)?;
        let mut guard = self.state.write().map_err(|_| VaultError::LockPoisoned)?;
        Self::ensure_folder_exists(&guard, parent_rel_path)?;

        let rel_path = join_rel_path(parent_rel_path, name);
        if Self::entry_exists(&guard, &rel_path) {
            return Err(VaultError::AlreadyExists { path: rel_path });
        }

        guard.folders.insert(rel_path.clone());
        Ok(VaultTreeEntry::Folder {
            name: name.to_string(),
            rel_path,
            children: Vec::new(),
        })
    }

    fn create_document(&self, req: CreateDocumentRequest) -> Result<VaultTreeEntry, VaultError> {
        validate_entry_name(&req.name)?;
        let mut guard = self.state.write().map_err(|_| VaultError::LockPoisoned)?;
        Self::ensure_folder_exists(&guard, &req.parent_rel_path)?;

        let bundle_name = format!("{}{}", req.name, req.kind.bundle_extension());
        let rel_path = join_rel_path(&req.parent_rel_path, &bundle_name);
        if Self::entry_exists(&guard, &rel_path) {
            return Err(VaultError::AlreadyExists { path: rel_path });
        }

        let payload = match req.kind {
            DocumentKind::Canvas => DocumentPayload::new_canvas(req.name.clone()),
            DocumentKind::Notebook => {
                DocumentPayload::new_notebook(req.name.clone(), req.cover, req.default_template)
            }
        };

        let entry = VaultTreeEntry::Document {
            id: payload.id().to_string(),
            name: req.name,
            rel_path: rel_path.clone(),
            document_kind: req.kind,
            created_at: payload.created_at().to_string(),
            updated_at: payload.updated_at().to_string(),
            cover: payload.notebook_cover(),
        };

        guard.bundles.insert(
            rel_path,
            StoredBundle {
                kind: req.kind,
                payload,
                assets: BTreeMap::new(),
                pdf_annotations: BTreeMap::new(),
            },
        );

        Ok(entry)
    }

    fn rename_entry(&self, rel_path: &str, new_name: &str) -> Result<VaultTreeEntry, VaultError> {
        if rel_path.is_empty() {
            return Err(VaultError::InvalidPath {
                path: rel_path.to_string(),
            });
        }
        let segments = parse_rel_path(rel_path)?;
        validate_entry_name(new_name)?;

        let mut guard = self.state.write().map_err(|_| VaultError::LockPoisoned)?;
        let parent_rel = if segments.len() > 1 {
            segments[..segments.len() - 1].join("/")
        } else {
            String::new()
        };

        if let Some(bundle) = guard.bundles.get(rel_path) {
            let kind = bundle.kind;
            let new_file_name = format!("{new_name}{}", kind.bundle_extension());
            let new_rel = join_rel_path(&parent_rel, &new_file_name);
            if Self::entry_exists(&guard, &new_rel) {
                return Err(VaultError::AlreadyExists { path: new_rel });
            }
            if let Some(mut moved) = guard.bundles.remove(rel_path) {
                moved.payload.set_title(new_name.to_string());
                let entry = VaultTreeEntry::Document {
                    id: moved.payload.id().to_string(),
                    name: new_name.to_string(),
                    rel_path: new_rel.clone(),
                    document_kind: kind,
                    created_at: moved.payload.created_at().to_string(),
                    updated_at: moved.payload.updated_at().to_string(),
                    cover: moved.payload.notebook_cover(),
                };
                guard.bundles.insert(new_rel, moved);
                return Ok(entry);
            }
        }

        if guard.folders.contains(rel_path) {
            let new_rel = join_rel_path(&parent_rel, new_name);
            if Self::entry_exists(&guard, &new_rel) {
                return Err(VaultError::AlreadyExists { path: new_rel });
            }
            Self::relocate_prefix(&mut guard, rel_path, &new_rel);
            let children = Self::build_folder_children(&guard, &new_rel);
            return Ok(VaultTreeEntry::Folder {
                name: new_name.to_string(),
                rel_path: new_rel,
                children,
            });
        }

        Err(VaultError::NotFound {
            path: rel_path.to_string(),
        })
    }

    fn move_entry(
        &self,
        rel_path: &str,
        target_folder_rel_path: &str,
    ) -> Result<VaultTreeEntry, VaultError> {
        if rel_path.is_empty() {
            return Err(VaultError::InvalidPath {
                path: rel_path.to_string(),
            });
        }
        let segments = parse_rel_path(rel_path)?;
        let mut guard = self.state.write().map_err(|_| VaultError::LockPoisoned)?;

        if !Self::entry_exists(&guard, rel_path) {
            return Err(VaultError::NotFound {
                path: rel_path.to_string(),
            });
        }
        Self::ensure_folder_exists(&guard, target_folder_rel_path)?;

        if is_same_or_descendant(rel_path, target_folder_rel_path) {
            return Err(VaultError::CannotMoveIntoSelf {
                source_path: rel_path.to_string(),
                target_path: target_folder_rel_path.to_string(),
            });
        }

        let file_name = segments.last().ok_or_else(|| VaultError::InvalidPath {
            path: rel_path.to_string(),
        })?;
        let new_rel = join_rel_path(target_folder_rel_path, file_name);
        if Self::entry_exists(&guard, &new_rel) {
            return Err(VaultError::AlreadyExists { path: new_rel });
        }

        let is_bundle = guard.bundles.contains_key(rel_path);
        Self::relocate_prefix(&mut guard, rel_path, &new_rel);

        if is_bundle {
            let bundle = guard
                .bundles
                .get(&new_rel)
                .ok_or_else(|| VaultError::NotFound {
                    path: new_rel.clone(),
                })?;
            let display_name = DocumentKind::from_bundle_name(file_name)
                .map(|(name, _)| name)
                .unwrap_or_else(|| (*file_name).to_string());
            Ok(VaultTreeEntry::Document {
                id: bundle.payload.id().to_string(),
                name: display_name,
                rel_path: new_rel,
                document_kind: bundle.kind,
                created_at: bundle.payload.created_at().to_string(),
                updated_at: bundle.payload.updated_at().to_string(),
                cover: bundle.payload.notebook_cover(),
            })
        } else {
            let children = Self::build_folder_children(&guard, &new_rel);
            Ok(VaultTreeEntry::Folder {
                name: (*file_name).to_string(),
                rel_path: new_rel,
                children,
            })
        }
    }

    fn delete_entry(&self, rel_path: &str) -> Result<(), VaultError> {
        if rel_path.is_empty() {
            return Err(VaultError::InvalidPath {
                path: rel_path.to_string(),
            });
        }
        parse_rel_path(rel_path)?;
        let mut guard = self.state.write().map_err(|_| VaultError::LockPoisoned)?;

        if !Self::entry_exists(&guard, rel_path) {
            return Err(VaultError::NotFound {
                path: rel_path.to_string(),
            });
        }

        let prefix = format!("{rel_path}/");
        guard
            .folders
            .retain(|path| path != rel_path && !path.starts_with(&prefix));
        guard
            .bundles
            .retain(|path, _| path != rel_path && !path.starts_with(&prefix));
        Ok(())
    }

    fn load_document(&self, bundle_rel_path: &str) -> Result<DocumentPayload, VaultError> {
        parse_rel_path(bundle_rel_path)?;
        let guard = self.state.read().map_err(|_| VaultError::LockPoisoned)?;
        let bundle = guard
            .bundles
            .get(bundle_rel_path)
            .ok_or_else(|| VaultError::NotFound {
                path: bundle_rel_path.to_string(),
            })?;
        validate_schema_version(bundle.payload.schema_version())?;
        Ok(bundle.payload.clone())
    }

    fn save_document(
        &self,
        bundle_rel_path: &str,
        payload: &DocumentPayload,
    ) -> Result<(), VaultError> {
        parse_rel_path(bundle_rel_path)?;
        validate_schema_version(payload.schema_version())?;
        let mut guard = self.state.write().map_err(|_| VaultError::LockPoisoned)?;
        let bundle =
            guard
                .bundles
                .get_mut(bundle_rel_path)
                .ok_or_else(|| VaultError::NotFound {
                    path: bundle_rel_path.to_string(),
                })?;
        if payload.kind() != bundle.kind {
            return Err(VaultError::InvalidDocument {
                path: bundle_rel_path.to_string(),
                reason: "document kind does not match bundle extension".to_string(),
            });
        }
        bundle.payload = payload.clone();
        Ok(())
    }

    fn import_asset(
        &self,
        bundle_rel_path: &str,
        req: ImportAssetRequest,
    ) -> Result<AssetDescriptor, VaultError> {
        parse_rel_path(bundle_rel_path)?;
        let bytes = match req.source {
            AssetImportSource::Bytes { data } => data,
            AssetImportSource::FilePath { source_path } => {
                fs::read(&source_path).map_err(|source| VaultError::Io {
                    operation: "read asset source".to_string(),
                    path: source_path,
                    source,
                })?
            }
        };

        let mut guard = self.state.write().map_err(|_| VaultError::LockPoisoned)?;
        let bundle =
            guard
                .bundles
                .get_mut(bundle_rel_path)
                .ok_or_else(|| VaultError::NotFound {
                    path: bundle_rel_path.to_string(),
                })?;

        let id = new_entity_id();
        let created_at = now_utc_iso();
        let sanitized = sanitize_asset_filename(&req.original_name);
        let relative_path = format!("{ASSETS_DIR_NAME}/{id}-{sanitized}");
        let descriptor = AssetDescriptor {
            id,
            relative_path: relative_path.clone(),
            mime_type: req.mime_type,
            original_name: req.original_name,
            byte_size: bytes.len() as u64,
            created_at,
        };

        bundle.assets.insert(
            relative_path,
            StoredAsset {
                descriptor: descriptor.clone(),
                bytes,
            },
        );
        Ok(descriptor)
    }

    fn resolve_asset_path(
        &self,
        bundle_rel_path: &str,
        asset_rel_path: &str,
    ) -> Result<PathBuf, VaultError> {
        parse_rel_path(bundle_rel_path)?;
        let segments = parse_rel_path(asset_rel_path)?;
        if segments.len() != 2 || segments[0] != ASSETS_DIR_NAME {
            return Err(VaultError::InvalidPath {
                path: asset_rel_path.to_string(),
            });
        }

        let guard = self.state.read().map_err(|_| VaultError::LockPoisoned)?;
        let bundle = guard
            .bundles
            .get(bundle_rel_path)
            .ok_or_else(|| VaultError::NotFound {
                path: bundle_rel_path.to_string(),
            })?;

        if !bundle.assets.contains_key(asset_rel_path) {
            return Err(VaultError::NotFound {
                path: format!("{bundle_rel_path}/{asset_rel_path}"),
            });
        }

        Ok(PathBuf::from(format!(
            "memory://{bundle_rel_path}/{asset_rel_path}"
        )))
    }

    fn load_pdf_annotations(
        &self,
        bundle_rel_path: &str,
        asset_id: &str,
    ) -> Result<PdfAnnotationOverlay, VaultError> {
        parse_rel_path(bundle_rel_path)?;
        validate_asset_id(asset_id)?;
        let guard = self.state.read().map_err(|_| VaultError::LockPoisoned)?;
        let bundle = guard
            .bundles
            .get(bundle_rel_path)
            .ok_or_else(|| VaultError::NotFound {
                path: bundle_rel_path.to_string(),
            })?;

        let has_asset = bundle
            .assets
            .values()
            .any(|asset| asset.descriptor.id == asset_id);
        if !has_asset {
            return Err(VaultError::NotFound {
                path: format!("{bundle_rel_path}/{ASSETS_DIR_NAME}/{asset_id}"),
            });
        }

        Ok(bundle
            .pdf_annotations
            .get(asset_id)
            .cloned()
            .unwrap_or_else(|| PdfAnnotationOverlay::empty(asset_id.to_string())))
    }

    fn save_pdf_annotations(
        &self,
        bundle_rel_path: &str,
        asset_id: &str,
        overlay: &PdfAnnotationOverlay,
    ) -> Result<(), VaultError> {
        parse_rel_path(bundle_rel_path)?;
        validate_asset_id(asset_id)?;
        validate_schema_version(overlay.schema_version)?;
        let mut guard = self.state.write().map_err(|_| VaultError::LockPoisoned)?;
        let bundle =
            guard
                .bundles
                .get_mut(bundle_rel_path)
                .ok_or_else(|| VaultError::NotFound {
                    path: bundle_rel_path.to_string(),
                })?;

        let has_asset = bundle
            .assets
            .values()
            .any(|asset| asset.descriptor.id == asset_id);
        if !has_asset {
            return Err(VaultError::NotFound {
                path: format!("{bundle_rel_path}/{ASSETS_DIR_NAME}/{asset_id}"),
            });
        }

        bundle
            .pdf_annotations
            .insert(asset_id.to_string(), overlay.clone());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn in_memory_repository_supports_full_lifecycle() {
        let repo = InMemoryVaultRepository::new();

        repo.create_folder("", "Work").expect("create Work");
        let doc = repo
            .create_document(CreateDocumentRequest {
                parent_rel_path: "Work".to_string(),
                name: "Architecture".to_string(),
                kind: DocumentKind::Canvas,
                cover: None,
                default_template: None,
            })
            .expect("create doc");

        let asset = repo
            .import_asset(
                doc.rel_path(),
                ImportAssetRequest {
                    original_name: "spec.pdf".to_string(),
                    mime_type: "application/pdf".to_string(),
                    source: AssetImportSource::Bytes {
                        data: b"pdf-bytes".to_vec(),
                    },
                },
            )
            .expect("import");

        let moved = repo.move_entry(doc.rel_path(), "").expect("move to root");
        assert_eq!(moved.rel_path(), "Architecture.ajna-canvas");
        assert_eq!(
            repo.read_asset_bytes(moved.rel_path(), &asset.relative_path)
                .expect("asset preserved"),
            b"pdf-bytes"
        );

        let overlay = repo
            .load_pdf_annotations(moved.rel_path(), &asset.id)
            .expect("empty annotations");
        repo.save_pdf_annotations(moved.rel_path(), &asset.id, &overlay)
            .expect("save annotations");

        let tree = repo.list_tree().expect("tree");
        assert_eq!(tree.len(), 2);
        assert_eq!(tree[0].name(), "Work");
        assert_eq!(tree[1].name(), "Architecture");
    }
}

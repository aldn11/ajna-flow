use super::{
    is_same_or_descendant, join_rel_path, parse_rel_path, sanitize_asset_filename,
    sort_tree_entries, validate_asset_id, validate_entry_name, validate_schema_version,
    AssetDescriptor, AssetImportSource, CreateDocumentRequest, DocumentKind, DocumentPayload,
    ImportAssetRequest, NotebookCover, PdfAnnotationOverlay, VaultError, VaultRepository,
    VaultTreeEntry, ANNOTATIONS_SUFFIX, ASSETS_DIR_NAME, DOCUMENT_FILE_NAME,
};
use crate::{new_entity_id, now_utc_iso};
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use uuid::Uuid;

const MAX_IMPORT_ASSET_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DocumentHeader {
    id: String,
    created_at: String,
    updated_at: String,
    #[serde(default)]
    cover: Option<NotebookCover>,
}

#[derive(Debug, Clone)]
pub struct FsVaultRepository {
    root: PathBuf,
}

impl FsVaultRepository {
    pub fn new(root: PathBuf) -> Result<Self, VaultError> {
        if !root.exists() {
            return Err(VaultError::NotFound {
                path: root.display().to_string(),
            });
        }
        if !root.is_dir() {
            return Err(VaultError::NotAFolder {
                path: root.display().to_string(),
            });
        }
        let canonical_root = fs::canonicalize(&root).map_err(|source| VaultError::Io {
            operation: "canonicalize vault root".to_string(),
            path: root.display().to_string(),
            source,
        })?;
        Ok(Self {
            root: canonical_root,
        })
    }

    pub fn create_or_open(root: PathBuf) -> Result<Self, VaultError> {
        if !root.exists() {
            fs::create_dir_all(&root).map_err(|source| VaultError::Io {
                operation: "create vault root".to_string(),
                path: root.display().to_string(),
                source,
            })?;
        }
        Self::new(root)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn resolve_existing_entry(&self, rel_path: &str) -> Result<(PathBuf, Vec<String>), VaultError> {
        if rel_path.is_empty() {
            return Err(VaultError::InvalidPath {
                path: rel_path.to_string(),
            });
        }

        let (path, segments) = self.resolve_rel_path(rel_path)?;
        Self::ensure_no_bundle_ancestor(&segments, rel_path)?;
        if !path.exists() {
            return Err(VaultError::NotFound {
                path: rel_path.to_string(),
            });
        }
        if !path.is_dir() {
            return Err(VaultError::InvalidPath {
                path: rel_path.to_string(),
            });
        }
        Ok((path, segments))
    }

    fn resolve_rel_path(&self, rel_path: &str) -> Result<(PathBuf, Vec<String>), VaultError> {
        let segments: Vec<String> = parse_rel_path(rel_path)?
            .into_iter()
            .map(ToString::to_string)
            .collect();

        let mut full = self.root.clone();
        for segment in &segments {
            full.push(segment);
        }

        self.ensure_contained(&full, rel_path)?;
        Ok((full, segments))
    }

    fn ensure_contained(&self, candidate: &Path, raw_rel_path: &str) -> Result<(), VaultError> {
        let mut probe = candidate;
        loop {
            if probe.exists() {
                let canonical = fs::canonicalize(probe).map_err(|source| VaultError::Io {
                    operation: "canonicalize path".to_string(),
                    path: probe.display().to_string(),
                    source,
                })?;
                if !canonical.starts_with(&self.root) {
                    return Err(VaultError::InvalidPath {
                        path: raw_rel_path.to_string(),
                    });
                }
                return Ok(());
            }
            if let Ok(meta) = fs::symlink_metadata(probe) {
                if meta.file_type().is_symlink() {
                    return Err(VaultError::InvalidPath {
                        path: raw_rel_path.to_string(),
                    });
                }
            }
            match probe.parent() {
                Some(parent) => probe = parent,
                None => {
                    return Err(VaultError::InvalidPath {
                        path: raw_rel_path.to_string(),
                    });
                }
            }
        }
    }

    fn ensure_no_bundle_ancestor(segments: &[String], rel_path: &str) -> Result<(), VaultError> {
        if segments.len() <= 1 {
            return Ok(());
        }
        for ancestor in &segments[..segments.len() - 1] {
            if DocumentKind::from_bundle_name(ancestor).is_some() {
                return Err(VaultError::InvalidPath {
                    path: rel_path.to_string(),
                });
            }
        }
        Ok(())
    }

    fn resolve_existing_folder(&self, folder_rel_path: &str) -> Result<PathBuf, VaultError> {
        let (path, segments) = self.resolve_rel_path(folder_rel_path)?;
        Self::ensure_no_bundle_ancestor(&segments, folder_rel_path)?;

        if let Some(last) = segments.last() {
            if DocumentKind::from_bundle_name(last).is_some() {
                return Err(VaultError::NotAFolder {
                    path: folder_rel_path.to_string(),
                });
            }
        }

        if !path.exists() {
            return Err(VaultError::NotFound {
                path: folder_rel_path.to_string(),
            });
        }
        if !path.is_dir() {
            return Err(VaultError::NotAFolder {
                path: folder_rel_path.to_string(),
            });
        }
        Ok(path)
    }

    fn resolve_existing_bundle(
        &self,
        bundle_rel_path: &str,
    ) -> Result<(PathBuf, DocumentKind), VaultError> {
        if bundle_rel_path.is_empty() {
            return Err(VaultError::NotADocumentBundle {
                path: bundle_rel_path.to_string(),
            });
        }

        let (path, segments) = self.resolve_rel_path(bundle_rel_path)?;
        Self::ensure_no_bundle_ancestor(&segments, bundle_rel_path)?;

        let Some(last) = segments.last() else {
            return Err(VaultError::NotADocumentBundle {
                path: bundle_rel_path.to_string(),
            });
        };
        let Some((_, kind)) = DocumentKind::from_bundle_name(last) else {
            return Err(VaultError::NotADocumentBundle {
                path: bundle_rel_path.to_string(),
            });
        };

        if !path.exists() {
            return Err(VaultError::NotFound {
                path: bundle_rel_path.to_string(),
            });
        }
        if !path.is_dir() {
            return Err(VaultError::NotADocumentBundle {
                path: bundle_rel_path.to_string(),
            });
        }
        Ok((path, kind))
    }

    fn build_document_entry(
        bundle_path: &Path,
        rel_path: String,
        display_name: String,
        document_kind: DocumentKind,
    ) -> VaultTreeEntry {
        let doc_json_path = bundle_path.join(DOCUMENT_FILE_NAME);
        let header = fs::read(&doc_json_path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<DocumentHeader>(&bytes).ok());

        let (id, created_at, updated_at, cover) = match header {
            Some(header) => (
                header.id,
                header.created_at,
                header.updated_at,
                if document_kind == DocumentKind::Notebook {
                    header.cover
                } else {
                    None
                },
            ),
            None => {
                eprintln!(
                    "warning: missing or unreadable document metadata at '{}'",
                    doc_json_path.display()
                );
                (rel_path.clone(), String::new(), String::new(), None)
            }
        };

        VaultTreeEntry::Document {
            id,
            name: display_name,
            rel_path,
            document_kind,
            created_at,
            updated_at,
            cover,
        }
    }

    fn read_folder_children(
        &self,
        dir_path: &Path,
        rel_prefix: &str,
    ) -> Result<Vec<VaultTreeEntry>, VaultError> {
        let read_dir = fs::read_dir(dir_path).map_err(|source| VaultError::Io {
            operation: "read folder".to_string(),
            path: dir_path.display().to_string(),
            source,
        })?;

        let mut entries = Vec::new();
        for dir_entry in read_dir {
            let dir_entry = dir_entry.map_err(|source| VaultError::Io {
                operation: "iterate folder entry".to_string(),
                path: dir_path.display().to_string(),
                source,
            })?;

            let file_name_os = dir_entry.file_name();
            let Some(file_name) = file_name_os.to_str() else {
                continue;
            };

            if file_name.starts_with('.') {
                continue;
            }

            let entry_path = dir_entry.path();
            let file_type = dir_entry.file_type().map_err(|source| VaultError::Io {
                operation: "inspect entry type".to_string(),
                path: entry_path.display().to_string(),
                source,
            })?;

            if !file_type.is_dir() {
                continue;
            }

            let child_rel_path = join_rel_path(rel_prefix, file_name);
            if let Some((display_name, document_kind)) = DocumentKind::from_bundle_name(file_name) {
                entries.push(Self::build_document_entry(
                    &entry_path,
                    child_rel_path,
                    display_name,
                    document_kind,
                ));
            } else {
                let children = self.read_folder_children(&entry_path, &child_rel_path)?;
                entries.push(VaultTreeEntry::Folder {
                    name: file_name.to_string(),
                    rel_path: child_rel_path,
                    children,
                });
            }
        }

        sort_tree_entries(&mut entries);
        Ok(entries)
    }

    fn find_asset_file_by_id(
        bundle_path: &Path,
        bundle_rel_path: &str,
        asset_id: &str,
    ) -> Result<PathBuf, VaultError> {
        validate_asset_id(asset_id)?;
        let assets_dir = bundle_path.join(ASSETS_DIR_NAME);
        if !assets_dir.is_dir() {
            return Err(VaultError::NotFound {
                path: format!("{bundle_rel_path}/{ASSETS_DIR_NAME}/{asset_id}"),
            });
        }
        let canonical_assets = fs::canonicalize(&assets_dir).map_err(|source| VaultError::Io {
            operation: "canonicalize assets directory".to_string(),
            path: assets_dir.display().to_string(),
            source,
        })?;

        let prefix = format!("{asset_id}-");
        let read_dir = fs::read_dir(&assets_dir).map_err(|source| VaultError::Io {
            operation: "read assets directory".to_string(),
            path: assets_dir.display().to_string(),
            source,
        })?;

        for entry in read_dir {
            let entry = entry.map_err(|source| VaultError::Io {
                operation: "iterate assets directory".to_string(),
                path: assets_dir.display().to_string(),
                source,
            })?;
            let file_name_os = entry.file_name();
            let Some(file_name) = file_name_os.to_str() else {
                continue;
            };
            if file_name.starts_with(&prefix) && !file_name.ends_with(ANNOTATIONS_SUFFIX) {
                let candidate = entry.path();
                let canonical_file =
                    fs::canonicalize(&candidate).map_err(|source| VaultError::Io {
                        operation: "canonicalize asset file".to_string(),
                        path: candidate.display().to_string(),
                        source,
                    })?;
                if !canonical_file.starts_with(&canonical_assets) {
                    return Err(VaultError::InvalidPath {
                        path: format!("{bundle_rel_path}/{ASSETS_DIR_NAME}/{file_name}"),
                    });
                }
                return Ok(canonical_file);
            }
        }

        Err(VaultError::NotFound {
            path: format!("{bundle_rel_path}/{ASSETS_DIR_NAME}/{asset_id}"),
        })
    }

    fn annotation_sidecar_path(asset_path: &Path) -> Result<PathBuf, VaultError> {
        let file_name = asset_path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| VaultError::InvalidPath {
                path: asset_path.display().to_string(),
            })?;
        Ok(asset_path.with_file_name(format!("{file_name}{ANNOTATIONS_SUFFIX}")))
    }

    fn atomic_write_json<T: Serialize>(target: &Path, value: &T) -> Result<(), VaultError> {
        let payload = serde_json::to_string_pretty(value)?;
        let file_name = target
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("data.json");
        let tmp_name = format!("{file_name}.tmp.{}", Uuid::now_v7());
        let tmp_path = target.with_file_name(tmp_name);

        let write_result = (|| -> io::Result<()> {
            let mut file = File::create(&tmp_path)?;
            file.write_all(payload.as_bytes())?;
            file.write_all(b"\n")?;
            file.sync_all()?;
            fs::rename(&tmp_path, target)?;
            Ok(())
        })();

        if let Err(source) = write_result {
            let _ = fs::remove_file(&tmp_path);
            return Err(VaultError::Io {
                operation: "atomic write JSON".to_string(),
                path: target.display().to_string(),
                source,
            });
        }

        Ok(())
    }

    fn check_raw_schema_version(bytes: &[u8]) -> Result<(), VaultError> {
        let raw: serde_json::Value = serde_json::from_slice(bytes)?;
        if let Some(version) = raw.get("schemaVersion").and_then(serde_json::Value::as_u64) {
            let version_u32 = u32::try_from(version).unwrap_or(u32::MAX);
            validate_schema_version(version_u32)?;
        }
        Ok(())
    }
}

impl VaultRepository for FsVaultRepository {
    fn list_tree(&self) -> Result<Vec<VaultTreeEntry>, VaultError> {
        self.read_folder_children(&self.root, "")
    }

    fn create_folder(
        &self,
        parent_rel_path: &str,
        name: &str,
    ) -> Result<VaultTreeEntry, VaultError> {
        validate_entry_name(name)?;
        let parent_dir = self.resolve_existing_folder(parent_rel_path)?;
        let target_dir = parent_dir.join(name);
        let rel_path = join_rel_path(parent_rel_path, name);

        if target_dir.exists() {
            return Err(VaultError::AlreadyExists { path: rel_path });
        }

        fs::create_dir(&target_dir).map_err(|source| VaultError::Io {
            operation: "create folder".to_string(),
            path: target_dir.display().to_string(),
            source,
        })?;

        Ok(VaultTreeEntry::Folder {
            name: name.to_string(),
            rel_path,
            children: Vec::new(),
        })
    }

    fn create_document(&self, req: CreateDocumentRequest) -> Result<VaultTreeEntry, VaultError> {
        validate_entry_name(&req.name)?;
        let parent_dir = self.resolve_existing_folder(&req.parent_rel_path)?;
        let bundle_dir_name = format!("{}{}", req.name, req.kind.bundle_extension());
        let bundle_path = parent_dir.join(&bundle_dir_name);
        let rel_path = join_rel_path(&req.parent_rel_path, &bundle_dir_name);

        if bundle_path.exists() {
            return Err(VaultError::AlreadyExists { path: rel_path });
        }

        let payload = match req.kind {
            DocumentKind::Canvas => DocumentPayload::new_canvas(req.name.clone()),
            DocumentKind::Notebook => {
                DocumentPayload::new_notebook(req.name.clone(), req.cover, req.default_template)
            }
        };

        let init_result = (|| -> Result<(), VaultError> {
            fs::create_dir(&bundle_path).map_err(|source| VaultError::Io {
                operation: "create document bundle".to_string(),
                path: bundle_path.display().to_string(),
                source,
            })?;

            let assets_dir = bundle_path.join(ASSETS_DIR_NAME);
            fs::create_dir(&assets_dir).map_err(|source| VaultError::Io {
                operation: "create bundle assets directory".to_string(),
                path: assets_dir.display().to_string(),
                source,
            })?;

            let doc_path = bundle_path.join(DOCUMENT_FILE_NAME);
            Self::atomic_write_json(&doc_path, &payload)?;
            Ok(())
        })();

        if let Err(err) = init_result {
            let _ = fs::remove_dir_all(&bundle_path);
            return Err(err);
        }

        Ok(VaultTreeEntry::Document {
            id: payload.id().to_string(),
            name: req.name,
            rel_path,
            document_kind: req.kind,
            created_at: payload.created_at().to_string(),
            updated_at: payload.updated_at().to_string(),
            cover: payload.notebook_cover(),
        })
    }

    fn rename_entry(&self, rel_path: &str, new_name: &str) -> Result<VaultTreeEntry, VaultError> {
        validate_entry_name(new_name)?;
        let (src_path, segments) = self.resolve_existing_entry(rel_path)?;

        let last_segment = segments.last().ok_or_else(|| VaultError::InvalidPath {
            path: rel_path.to_string(),
        })?;
        let parent_rel = if segments.len() > 1 {
            segments[..segments.len() - 1].join("/")
        } else {
            String::new()
        };

        let bundle_kind = DocumentKind::from_bundle_name(last_segment).map(|(_, kind)| kind);
        let target_file_name = match bundle_kind {
            Some(kind) => format!("{new_name}{}", kind.bundle_extension()),
            None => new_name.to_string(),
        };

        let target_rel_path = join_rel_path(&parent_rel, &target_file_name);
        let target_path = src_path.with_file_name(&target_file_name);

        if target_path.exists() {
            return Err(VaultError::AlreadyExists {
                path: target_rel_path,
            });
        }

        fs::rename(&src_path, &target_path).map_err(|source| VaultError::Io {
            operation: "rename entry".to_string(),
            path: src_path.display().to_string(),
            source,
        })?;

        if let Some(kind) = bundle_kind {
            let doc_path = target_path.join(DOCUMENT_FILE_NAME);
            if doc_path.is_file() {
                if let Ok(mut payload) = self.load_document(&target_rel_path) {
                    payload.set_title(new_name.to_string());
                    let _ = Self::atomic_write_json(&doc_path, &payload);
                }
            }
            Ok(Self::build_document_entry(
                &target_path,
                target_rel_path,
                new_name.to_string(),
                kind,
            ))
        } else {
            let children = self.read_folder_children(&target_path, &target_rel_path)?;
            Ok(VaultTreeEntry::Folder {
                name: new_name.to_string(),
                rel_path: target_rel_path,
                children,
            })
        }
    }

    fn move_entry(
        &self,
        rel_path: &str,
        target_folder_rel_path: &str,
    ) -> Result<VaultTreeEntry, VaultError> {
        let (src_path, segments) = self.resolve_existing_entry(rel_path)?;

        let target_folder_path = self.resolve_existing_folder(target_folder_rel_path)?;
        if is_same_or_descendant(rel_path, target_folder_rel_path) {
            return Err(VaultError::CannotMoveIntoSelf {
                source_path: rel_path.to_string(),
                target_path: target_folder_rel_path.to_string(),
            });
        }

        let file_name = segments.last().ok_or_else(|| VaultError::InvalidPath {
            path: rel_path.to_string(),
        })?;
        let dest_rel_path = join_rel_path(target_folder_rel_path, file_name);
        let dest_path = target_folder_path.join(file_name);

        if dest_path.exists() {
            return Err(VaultError::AlreadyExists {
                path: dest_rel_path,
            });
        }

        fs::rename(&src_path, &dest_path).map_err(|source| VaultError::Io {
            operation: "move entry".to_string(),
            path: src_path.display().to_string(),
            source,
        })?;

        if let Some((display_name, kind)) = DocumentKind::from_bundle_name(file_name) {
            Ok(Self::build_document_entry(
                &dest_path,
                dest_rel_path,
                display_name,
                kind,
            ))
        } else {
            let children = self.read_folder_children(&dest_path, &dest_rel_path)?;
            Ok(VaultTreeEntry::Folder {
                name: file_name.clone(),
                rel_path: dest_rel_path,
                children,
            })
        }
    }

    fn delete_entry(&self, rel_path: &str) -> Result<(), VaultError> {
        let (path, _segments) = self.resolve_existing_entry(rel_path)?;

        fs::remove_dir_all(&path).map_err(|source| VaultError::Io {
            operation: "delete entry".to_string(),
            path: path.display().to_string(),
            source,
        })
    }

    fn load_document(&self, bundle_rel_path: &str) -> Result<DocumentPayload, VaultError> {
        let (bundle_path, expected_kind) = self.resolve_existing_bundle(bundle_rel_path)?;
        let doc_path = bundle_path.join(DOCUMENT_FILE_NAME);
        self.ensure_contained(
            &doc_path,
            &format!("{bundle_rel_path}/{DOCUMENT_FILE_NAME}"),
        )?;
        if !doc_path.is_file() {
            return Err(VaultError::NotFound {
                path: format!("{bundle_rel_path}/{DOCUMENT_FILE_NAME}"),
            });
        }

        let bytes = fs::read(&doc_path).map_err(|source| VaultError::Io {
            operation: "read document".to_string(),
            path: doc_path.display().to_string(),
            source,
        })?;

        Self::check_raw_schema_version(&bytes)?;
        let payload: DocumentPayload = serde_json::from_slice(&bytes)?;
        validate_schema_version(payload.schema_version())?;

        if payload.kind() != expected_kind {
            return Err(VaultError::InvalidDocument {
                path: bundle_rel_path.to_string(),
                reason: "document kind does not match bundle extension".to_string(),
            });
        }

        Ok(payload)
    }

    fn save_document(
        &self,
        bundle_rel_path: &str,
        payload: &DocumentPayload,
    ) -> Result<(), VaultError> {
        let (bundle_path, expected_kind) = self.resolve_existing_bundle(bundle_rel_path)?;
        validate_schema_version(payload.schema_version())?;
        if payload.kind() != expected_kind {
            return Err(VaultError::InvalidDocument {
                path: bundle_rel_path.to_string(),
                reason: "document kind does not match bundle extension".to_string(),
            });
        }

        let doc_path = bundle_path.join(DOCUMENT_FILE_NAME);
        Self::atomic_write_json(&doc_path, payload)
    }

    fn import_asset(
        &self,
        bundle_rel_path: &str,
        req: ImportAssetRequest,
    ) -> Result<AssetDescriptor, VaultError> {
        let (bundle_path, _) = self.resolve_existing_bundle(bundle_rel_path)?;
        let assets_dir = bundle_path.join(ASSETS_DIR_NAME);
        self.ensure_contained(&assets_dir, &format!("{bundle_rel_path}/{ASSETS_DIR_NAME}"))?;
        fs::create_dir_all(&assets_dir).map_err(|source| VaultError::Io {
            operation: "ensure assets directory".to_string(),
            path: assets_dir.display().to_string(),
            source,
        })?;
        self.ensure_contained(&assets_dir, &format!("{bundle_rel_path}/{ASSETS_DIR_NAME}"))?;

        let id = new_entity_id();
        let created_at = now_utc_iso();
        let sanitized = sanitize_asset_filename(&req.original_name);
        let file_name = format!("{id}-{sanitized}");
        let relative_path = format!("{ASSETS_DIR_NAME}/{file_name}");
        let dest_path = assets_dir.join(&file_name);

        let write_result = (|| -> io::Result<u64> {
            let mut dst = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&dest_path)?;

            let byte_size = match req.source {
                AssetImportSource::Bytes { data } => {
                    dst.write_all(&data)?;
                    data.len() as u64
                }
                AssetImportSource::FilePath { source_path } => {
                    let src = File::open(&source_path)?;
                    let meta = src.metadata()?;
                    if !meta.is_file() {
                        return Err(io::Error::new(
                            io::ErrorKind::InvalidInput,
                            "asset import source must be a regular file",
                        ));
                    }
                    if meta.len() > MAX_IMPORT_ASSET_BYTES {
                        return Err(io::Error::new(
                            io::ErrorKind::InvalidInput,
                            "asset import source exceeds maximum allowed size",
                        ));
                    }
                    let copied = io::copy(&mut src.take(MAX_IMPORT_ASSET_BYTES + 1), &mut dst)?;
                    if copied > MAX_IMPORT_ASSET_BYTES {
                        return Err(io::Error::new(
                            io::ErrorKind::InvalidInput,
                            "asset import source exceeds maximum allowed size",
                        ));
                    }
                    copied
                }
            };

            dst.sync_all()?;
            Ok(byte_size)
        })();

        let byte_size = match write_result {
            Ok(size) => size,
            Err(source) => {
                let _ = fs::remove_file(&dest_path);
                return Err(VaultError::Io {
                    operation: "import asset".to_string(),
                    path: dest_path.display().to_string(),
                    source,
                });
            }
        };

        Ok(AssetDescriptor {
            id,
            relative_path,
            mime_type: req.mime_type,
            original_name: req.original_name,
            byte_size,
            created_at,
        })
    }

    fn resolve_asset_path(
        &self,
        bundle_rel_path: &str,
        asset_rel_path: &str,
    ) -> Result<PathBuf, VaultError> {
        let (bundle_path, _) = self.resolve_existing_bundle(bundle_rel_path)?;
        let segments = parse_rel_path(asset_rel_path)?;
        if segments.len() != 2 || segments[0] != ASSETS_DIR_NAME {
            return Err(VaultError::InvalidPath {
                path: asset_rel_path.to_string(),
            });
        }

        let assets_dir = bundle_path.join(ASSETS_DIR_NAME);
        let candidate = assets_dir.join(segments[1]);
        if !candidate.is_file() {
            return Err(VaultError::NotFound {
                path: format!("{bundle_rel_path}/{asset_rel_path}"),
            });
        }

        let canonical_assets = fs::canonicalize(&assets_dir).map_err(|source| VaultError::Io {
            operation: "canonicalize assets directory".to_string(),
            path: assets_dir.display().to_string(),
            source,
        })?;
        let canonical_file = fs::canonicalize(&candidate).map_err(|source| VaultError::Io {
            operation: "canonicalize asset file".to_string(),
            path: candidate.display().to_string(),
            source,
        })?;

        if !canonical_file.starts_with(&canonical_assets) {
            return Err(VaultError::InvalidPath {
                path: asset_rel_path.to_string(),
            });
        }

        Ok(canonical_file)
    }

    fn load_pdf_annotations(
        &self,
        bundle_rel_path: &str,
        asset_id: &str,
    ) -> Result<PdfAnnotationOverlay, VaultError> {
        let (bundle_path, _) = self.resolve_existing_bundle(bundle_rel_path)?;
        let asset_path = Self::find_asset_file_by_id(&bundle_path, bundle_rel_path, asset_id)?;
        let sidecar_path = Self::annotation_sidecar_path(&asset_path)?;
        self.ensure_contained(
            &sidecar_path,
            &format!("{bundle_rel_path}/{ASSETS_DIR_NAME}/{asset_id}{ANNOTATIONS_SUFFIX}"),
        )?;

        if !sidecar_path.exists() {
            return Ok(PdfAnnotationOverlay::empty(asset_id.to_string()));
        }

        let bytes = fs::read(&sidecar_path).map_err(|source| VaultError::Io {
            operation: "read PDF annotations".to_string(),
            path: sidecar_path.display().to_string(),
            source,
        })?;

        Self::check_raw_schema_version(&bytes)?;
        let overlay: PdfAnnotationOverlay = serde_json::from_slice(&bytes)?;
        validate_schema_version(overlay.schema_version)?;
        Ok(overlay)
    }

    fn save_pdf_annotations(
        &self,
        bundle_rel_path: &str,
        asset_id: &str,
        overlay: &PdfAnnotationOverlay,
    ) -> Result<(), VaultError> {
        let (bundle_path, _) = self.resolve_existing_bundle(bundle_rel_path)?;
        validate_schema_version(overlay.schema_version)?;
        let asset_path = Self::find_asset_file_by_id(&bundle_path, bundle_rel_path, asset_id)?;
        let sidecar_path = Self::annotation_sidecar_path(&asset_path)?;
        self.ensure_contained(
            &sidecar_path,
            &format!("{bundle_rel_path}/{ASSETS_DIR_NAME}/{asset_id}{ANNOTATIONS_SUFFIX}"),
        )?;
        Self::atomic_write_json(&sidecar_path, overlay)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::{
        NotebookCover, PaperColor, PaperPattern, PaperTemplate, PdfPageAnnotations,
    };
    use crate::SCHEMA_VERSION;
    use serde_json::json;
    use tempfile::TempDir;

    fn setup_repo() -> (TempDir, FsVaultRepository) {
        let dir = TempDir::new().expect("tempdir");
        let repo = FsVaultRepository::new(dir.path().to_path_buf()).expect("repo");
        (dir, repo)
    }

    #[test]
    fn list_tree_hides_bundle_internals_dotfiles_and_loose_files() {
        let (dir, repo) = setup_repo();

        repo.create_folder("", "Studies").expect("create Studies");
        repo.create_document(CreateDocumentRequest {
            parent_rel_path: "Studies".to_string(),
            name: "Physics".to_string(),
            kind: DocumentKind::Canvas,
            cover: None,
            default_template: None,
        })
        .expect("create Physics");
        repo.create_document(CreateDocumentRequest {
            parent_rel_path: "Studies".to_string(),
            name: "Calculus".to_string(),
            kind: DocumentKind::Notebook,
            cover: None,
            default_template: None,
        })
        .expect("create Calculus");
        repo.create_document(CreateDocumentRequest {
            parent_rel_path: "".to_string(),
            name: "Ideas".to_string(),
            kind: DocumentKind::Canvas,
            cover: None,
            default_template: None,
        })
        .expect("create Ideas");

        // Import an asset and PDF annotations inside Physics bundle
        let asset = repo
            .import_asset(
                "Studies/Physics.ajna-canvas",
                ImportAssetRequest {
                    original_name: "paper.pdf".to_string(),
                    mime_type: "application/pdf".to_string(),
                    source: AssetImportSource::Bytes {
                        data: b"%PDF-1.4 mock".to_vec(),
                    },
                },
            )
            .expect("import pdf");
        let overlay = PdfAnnotationOverlay::empty(asset.id.clone());
        repo.save_pdf_annotations("Studies/Physics.ajna-canvas", &asset.id, &overlay)
            .expect("save annotations");

        // Add hidden dotfiles, hidden folders, and unrecognized loose files
        fs::write(dir.path().join(".DS_Store"), b"junk").expect("write dotfile");
        fs::create_dir(dir.path().join(".git")).expect("create .git");
        fs::write(dir.path().join("README.txt"), b"loose file").expect("write loose file");
        fs::write(dir.path().join("Studies").join("notes.md"), b"loose md").expect("write loose");

        let tree = repo.list_tree().expect("list tree");
        assert_eq!(tree.len(), 2);

        // Folders sorted before Documents
        match &tree[0] {
            VaultTreeEntry::Folder {
                name,
                rel_path,
                children,
            } => {
                assert_eq!(name, "Studies");
                assert_eq!(rel_path, "Studies");
                assert_eq!(children.len(), 2);
                assert_eq!(children[0].name(), "Calculus");
                assert_eq!(children[0].rel_path(), "Studies/Calculus.ajna-notebook");
                assert_eq!(children[1].name(), "Physics");
                assert_eq!(children[1].rel_path(), "Studies/Physics.ajna-canvas");
            }
            other => panic!("expected Studies folder, got {other:?}"),
        }

        match &tree[1] {
            VaultTreeEntry::Document {
                name,
                rel_path,
                document_kind,
                ..
            } => {
                assert_eq!(name, "Ideas");
                assert_eq!(rel_path, "Ideas.ajna-canvas");
                assert_eq!(*document_kind, DocumentKind::Canvas);
            }
            other => panic!("expected Ideas document, got {other:?}"),
        }

        // Loose files were ignored, never deleted
        assert!(dir.path().join("README.txt").exists());
        assert!(dir.path().join("Studies").join("notes.md").exists());
    }

    #[test]
    fn create_document_writes_valid_v1_bundle_with_uuid_v7_and_assets_dir() {
        let (dir, repo) = setup_repo();

        let entry = repo
            .create_document(CreateDocumentRequest {
                parent_rel_path: "".to_string(),
                name: "Linear Algebra".to_string(),
                kind: DocumentKind::Notebook,
                cover: Some(NotebookCover::Preset {
                    preset_id: "indigo".to_string(),
                }),
                default_template: Some(PaperTemplate {
                    pattern: PaperPattern::Grid,
                    paper_color: PaperColor::Cream,
                    ..PaperTemplate::default()
                }),
            })
            .expect("create notebook");

        let bundle_dir = dir.path().join("Linear Algebra.ajna-notebook");
        assert!(bundle_dir.is_dir());
        assert!(bundle_dir.join("assets").is_dir());
        assert!(bundle_dir.join("document.json").is_file());

        let loaded = repo
            .load_document(entry.rel_path())
            .expect("load created notebook");
        match loaded {
            DocumentPayload::Notebook(nb) => {
                assert_eq!(nb.schema_version, SCHEMA_VERSION);
                assert_eq!(nb.title, "Linear Algebra");
                let parsed_id = Uuid::parse_str(&nb.id).expect("valid uuid");
                assert_eq!(parsed_id.get_version_num(), 7);
                assert!(chrono::DateTime::parse_from_rfc3339(&nb.created_at).is_ok());
                assert!(chrono::DateTime::parse_from_rfc3339(&nb.updated_at).is_ok());
                assert_eq!(
                    nb.cover,
                    NotebookCover::Preset {
                        preset_id: "indigo".to_string()
                    }
                );
                assert_eq!(nb.default_template.pattern, PaperPattern::Grid);
                assert_eq!(nb.default_template.paper_color, PaperColor::Cream);
            }
            other => panic!("expected notebook payload, got {other:?}"),
        }
    }

    #[test]
    fn save_document_is_atomic_and_preserves_extra_fields() {
        let (dir, repo) = setup_repo();
        let entry = repo
            .create_document(CreateDocumentRequest {
                parent_rel_path: "".to_string(),
                name: "Physics".to_string(),
                kind: DocumentKind::Canvas,
                cover: None,
                default_template: None,
            })
            .expect("create canvas");

        let mut payload = repo.load_document(entry.rel_path()).expect("load");
        if let DocumentPayload::Canvas(ref mut doc) = payload {
            doc.viewport.zoom = 1.5;
            doc.cards.push(json!({ "id": "card-1", "kind": "text" }));
            doc.extra
                .insert("futureField".to_string(), json!({ "preserved": true }));
        }

        repo.save_document(entry.rel_path(), &payload)
            .expect("save document");
        let reloaded = repo.load_document(entry.rel_path()).expect("reload");
        assert_eq!(reloaded, payload);

        // No temporary sibling files remain
        let bundle_files: Vec<String> = fs::read_dir(dir.path().join("Physics.ajna-canvas"))
            .expect("read bundle dir")
            .filter_map(|e| e.ok())
            .filter_map(|e| e.file_name().into_string().ok())
            .collect();
        assert!(!bundle_files.iter().any(|name| name.contains(".tmp.")));
    }

    #[test]
    fn unsupported_schema_version_is_rejected() {
        let (dir, repo) = setup_repo();
        let entry = repo
            .create_document(CreateDocumentRequest {
                parent_rel_path: "".to_string(),
                name: "Future".to_string(),
                kind: DocumentKind::Canvas,
                cover: None,
                default_template: None,
            })
            .expect("create");

        let doc_path = dir
            .path()
            .join("Future.ajna-canvas")
            .join(DOCUMENT_FILE_NAME);
        fs::write(&doc_path, r#"{"schemaVersion": 99, "kind": "canvas"}"#)
            .expect("write future schema");

        let err = repo
            .load_document(entry.rel_path())
            .expect_err("should reject v99");
        assert!(matches!(
            err,
            VaultError::UnsupportedSchemaVersion { version: 99, .. }
        ));
    }

    #[test]
    fn import_asset_copies_bytes_and_files_immutably_and_resolves_path() {
        let (dir, repo) = setup_repo();
        let entry = repo
            .create_document(CreateDocumentRequest {
                parent_rel_path: "".to_string(),
                name: "Media".to_string(),
                kind: DocumentKind::Canvas,
                cover: None,
                default_template: None,
            })
            .expect("create");

        // Bytes import
        let desc1 = repo
            .import_asset(
                entry.rel_path(),
                ImportAssetRequest {
                    original_name: "my diagram (1).png".to_string(),
                    mime_type: "image/png".to_string(),
                    source: AssetImportSource::Bytes {
                        data: vec![1, 2, 3, 4],
                    },
                },
            )
            .expect("import bytes");
        assert!(desc1.relative_path.starts_with("assets/"));
        assert!(desc1.relative_path.ends_with("-my_diagram__1_.png"));
        assert_eq!(desc1.byte_size, 4);

        let resolved = repo
            .resolve_asset_path(entry.rel_path(), &desc1.relative_path)
            .expect("resolve asset");
        assert_eq!(fs::read(&resolved).expect("read asset"), vec![1, 2, 3, 4]);

        // External file copy import
        let external_dir = TempDir::new().expect("external dir");
        let external_file = external_dir.path().join("lecture.pdf");
        fs::write(&external_file, b"%PDF-1.7 content").expect("write external file");

        let desc2 = repo
            .import_asset(
                entry.rel_path(),
                ImportAssetRequest {
                    original_name: "lecture.pdf".to_string(),
                    mime_type: "application/pdf".to_string(),
                    source: AssetImportSource::FilePath {
                        source_path: external_file.display().to_string(),
                    },
                },
            )
            .expect("import file");
        assert_ne!(desc1.id, desc2.id);

        // Removing external source does not affect bundle copy
        fs::remove_file(&external_file).expect("remove external");
        let resolved2 = repo
            .resolve_asset_path(entry.rel_path(), &desc2.relative_path)
            .expect("resolve copied pdf");
        assert_eq!(fs::read(&resolved2).expect("read pdf"), b"%PDF-1.7 content");

        // Verify assets live inside the bundle directory
        assert!(resolved2.starts_with(dir.path().join("Media.ajna-canvas").join("assets")));
    }

    #[test]
    fn move_entry_preserves_bundle_assets_and_rejects_moving_folder_into_descendant() {
        let (_dir, repo) = setup_repo();
        repo.create_folder("", "Archive").expect("Archive");
        repo.create_folder("Archive", "2026").expect("2026");

        let doc = repo
            .create_document(CreateDocumentRequest {
                parent_rel_path: "".to_string(),
                name: "Physics".to_string(),
                kind: DocumentKind::Canvas,
                cover: None,
                default_template: None,
            })
            .expect("create Physics");

        let asset = repo
            .import_asset(
                doc.rel_path(),
                ImportAssetRequest {
                    original_name: "graph.png".to_string(),
                    mime_type: "image/png".to_string(),
                    source: AssetImportSource::Bytes {
                        data: vec![9, 8, 7],
                    },
                },
            )
            .expect("import asset");

        // Move document bundle into nested folder
        let moved = repo
            .move_entry(doc.rel_path(), "Archive/2026")
            .expect("move bundle");
        assert_eq!(moved.rel_path(), "Archive/2026/Physics.ajna-canvas");

        // Verify asset survived intact
        let moved_asset = repo
            .resolve_asset_path(moved.rel_path(), &asset.relative_path)
            .expect("asset still exists after move");
        assert_eq!(fs::read(moved_asset).expect("read"), vec![9, 8, 7]);

        // Reject moving folder into itself or descendant
        let err_self = repo
            .move_entry("Archive", "Archive")
            .expect_err("reject move into self");
        assert!(matches!(err_self, VaultError::CannotMoveIntoSelf { .. }));

        let err_desc = repo
            .move_entry("Archive", "Archive/2026")
            .expect_err("reject move into descendant");
        assert!(matches!(err_desc, VaultError::CannotMoveIntoSelf { .. }));
    }

    #[test]
    fn rename_entry_updates_document_title_and_rejects_collisions() {
        let (_dir, repo) = setup_repo();
        repo.create_document(CreateDocumentRequest {
            parent_rel_path: "".to_string(),
            name: "Alpha".to_string(),
            kind: DocumentKind::Canvas,
            cover: None,
            default_template: None,
        })
        .expect("Alpha");
        repo.create_document(CreateDocumentRequest {
            parent_rel_path: "".to_string(),
            name: "Beta".to_string(),
            kind: DocumentKind::Canvas,
            cover: None,
            default_template: None,
        })
        .expect("Beta");

        // Collision on rename
        let collision = repo
            .rename_entry("Alpha.ajna-canvas", "Beta")
            .expect_err("collision");
        assert!(matches!(collision, VaultError::AlreadyExists { .. }));

        // Valid rename updates document.json title
        let renamed = repo
            .rename_entry("Alpha.ajna-canvas", "Gamma")
            .expect("rename");
        assert_eq!(renamed.name(), "Gamma");
        assert_eq!(renamed.rel_path(), "Gamma.ajna-canvas");

        let loaded = repo.load_document(renamed.rel_path()).expect("load");
        match loaded {
            DocumentPayload::Canvas(doc) => assert_eq!(doc.title, "Gamma"),
            other => panic!("expected canvas, got {other:?}"),
        }
    }

    #[test]
    fn pdf_annotations_round_trip_and_default_empty_when_missing() {
        let (_dir, repo) = setup_repo();
        let doc = repo
            .create_document(CreateDocumentRequest {
                parent_rel_path: "".to_string(),
                name: "Research".to_string(),
                kind: DocumentKind::Canvas,
                cover: None,
                default_template: None,
            })
            .expect("create");

        let pdf = repo
            .import_asset(
                doc.rel_path(),
                ImportAssetRequest {
                    original_name: "paper.pdf".to_string(),
                    mime_type: "application/pdf".to_string(),
                    source: AssetImportSource::Bytes {
                        data: b"%PDF-1.4".to_vec(),
                    },
                },
            )
            .expect("import pdf");

        // Loading before any annotations exist returns empty v1 overlay
        let empty = repo
            .load_pdf_annotations(doc.rel_path(), &pdf.id)
            .expect("load empty");
        assert_eq!(empty.schema_version, SCHEMA_VERSION);
        assert_eq!(empty.asset_id, pdf.id);
        assert!(empty.pages.is_empty());

        // Save and reload annotations
        let mut updated = empty;
        updated.pages.insert(
            "1".to_string(),
            PdfPageAnnotations {
                strokes: vec![json!({ "id": "s1", "tool": "highlighter" })],
                blocks: vec![],
                extra: Default::default(),
            },
        );
        repo.save_pdf_annotations(doc.rel_path(), &pdf.id, &updated)
            .expect("save annotations");

        let reloaded = repo
            .load_pdf_annotations(doc.rel_path(), &pdf.id)
            .expect("reload annotations");
        assert_eq!(reloaded, updated);

        // Verify original .pdf bytes remain completely unchanged and no .tmp files linger
        let pdf_abs_path = repo
            .resolve_asset_path(doc.rel_path(), &pdf.relative_path)
            .expect("resolve pdf path");
        let after_bytes = fs::read(&pdf_abs_path).expect("read original pdf bytes");
        assert_eq!(after_bytes, b"%PDF-1.4".to_vec());
        let assets_dir = pdf_abs_path.parent().expect("assets parent dir");
        for entry in fs::read_dir(assets_dir).expect("read assets dir") {
            let name = entry.expect("dir entry").file_name();
            assert!(
                !name.to_string_lossy().contains(".tmp"),
                "no temp file should remain after atomic save"
            );
        }
    }

    #[test]
    fn path_traversal_and_invalid_names_are_rejected() {
        let (_dir, repo) = setup_repo();
        repo.create_document(CreateDocumentRequest {
            parent_rel_path: "".to_string(),
            name: "Safe".to_string(),
            kind: DocumentKind::Canvas,
            cover: None,
            default_template: None,
        })
        .expect("Safe");

        for bad_path in [
            "../outside",
            "a/../../outside",
            "/etc/passwd",
            "a\\b",
            "Safe.ajna-canvas/assets",
        ] {
            let err = repo
                .create_folder(bad_path, "Test")
                .expect_err("must reject traversal");
            assert!(
                matches!(err, VaultError::InvalidPath { .. }),
                "expected InvalidPath for '{bad_path}', got {err:?}"
            );
        }

        let escape_asset = repo
            .resolve_asset_path("Safe.ajna-canvas", "assets/../../etc/passwd")
            .expect_err("must reject asset traversal");
        assert!(matches!(escape_asset, VaultError::InvalidPath { .. }));

        let bad_doc_read = repo
            .resolve_asset_path("Safe.ajna-canvas", "document.json")
            .expect_err("must reject non-assets path");
        assert!(matches!(bad_doc_read, VaultError::InvalidPath { .. }));

        for bad_name in ["", "   ", ".hidden", "a/b", "a\\b", "..", "foo.ajna-canvas"] {
            let err = repo
                .create_folder("", bad_name)
                .expect_err("must reject bad name");
            assert!(
                matches!(err, VaultError::InvalidName { .. }),
                "expected InvalidName for '{bad_name}', got {err:?}"
            );
        }
    }

    #[test]
    fn delete_entry_removes_folders_and_document_bundles() {
        let (dir, repo) = setup_repo();
        repo.create_folder("", "Temp").expect("Temp");
        repo.create_document(CreateDocumentRequest {
            parent_rel_path: "Temp".to_string(),
            name: "Scratch".to_string(),
            kind: DocumentKind::Canvas,
            cover: None,
            default_template: None,
        })
        .expect("Scratch");

        repo.delete_entry("Temp/Scratch.ajna-canvas")
            .expect("delete bundle");
        assert!(!dir.path().join("Temp").join("Scratch.ajna-canvas").exists());

        repo.delete_entry("Temp").expect("delete folder");
        assert!(!dir.path().join("Temp").exists());
        assert!(repo.list_tree().expect("empty tree").is_empty());
    }

    #[test]
    fn corrupt_document_and_missing_assets_do_not_break_unrelated_vault_documents() {
        let (dir, repo) = setup_repo();

        // Create two healthy documents and one that we will corrupt on disk
        repo.create_document(CreateDocumentRequest {
            parent_rel_path: String::new(),
            name: "HealthyCanvas".to_string(),
            kind: DocumentKind::Canvas,
            cover: None,
            default_template: None,
        })
        .expect("HealthyCanvas");

        repo.create_document(CreateDocumentRequest {
            parent_rel_path: String::new(),
            name: "BrokenCanvas".to_string(),
            kind: DocumentKind::Canvas,
            cover: None,
            default_template: None,
        })
        .expect("BrokenCanvas");

        repo.create_document(CreateDocumentRequest {
            parent_rel_path: String::new(),
            name: "MissingJsonNotebook".to_string(),
            kind: DocumentKind::Notebook,
            cover: None,
            default_template: None,
        })
        .expect("MissingJsonNotebook");

        // Import a PDF asset into HealthyCanvas and corrupt its annotation sidecar
        let pdf_asset = repo
            .import_asset(
                "HealthyCanvas.ajna-canvas",
                ImportAssetRequest {
                    original_name: "slides.pdf".to_string(),
                    mime_type: "application/pdf".to_string(),
                    source: AssetImportSource::Bytes {
                        data: b"%PDF-1.4\n%%EOF\n".to_vec(),
                    },
                },
            )
            .expect("import pdf");
        let pdf_path = repo
            .resolve_asset_path("HealthyCanvas.ajna-canvas", &pdf_asset.relative_path)
            .expect("resolve pdf");
        let sidecar_path =
            FsVaultRepository::annotation_sidecar_path(&pdf_path).expect("sidecar path");
        fs::write(&sidecar_path, "{ corrupt sidecar json").expect("corrupt sidecar");

        // Corrupt BrokenCanvas document.json and remove MissingJsonNotebook document.json
        fs::write(
            dir.path()
                .join("BrokenCanvas.ajna-canvas")
                .join(DOCUMENT_FILE_NAME),
            "{ truncated json :::",
        )
        .expect("corrupt json");
        fs::remove_file(
            dir.path()
                .join("MissingJsonNotebook.ajna-notebook")
                .join(DOCUMENT_FILE_NAME),
        )
        .expect("remove document.json");

        // 1. list_tree still succeeds and surfaces all 3 documents without crashing
        let tree = repo.list_tree().expect("list_tree must remain resilient");
        assert_eq!(tree.len(), 3);

        // 2. Corrupt/missing documents return structured errors
        let corrupt_err = repo
            .load_document("BrokenCanvas.ajna-canvas")
            .expect_err("corrupt JSON must fail cleanly");
        assert!(matches!(corrupt_err, VaultError::Serialize(_)));

        let missing_err = repo
            .load_document("MissingJsonNotebook.ajna-notebook")
            .expect_err("missing document.json must fail cleanly");
        assert!(matches!(missing_err, VaultError::NotFound { .. }));

        // 3. Corrupt PDF annotation sidecar returns Serialize error without breaking HealthyCanvas
        let sidecar_err = repo
            .load_pdf_annotations("HealthyCanvas.ajna-canvas", &pdf_asset.id)
            .expect_err("corrupt sidecar must fail cleanly");
        assert!(matches!(sidecar_err, VaultError::Serialize(_)));

        // 4. Missing asset returns NotFound cleanly
        let missing_asset_err = repo
            .resolve_asset_path("HealthyCanvas.ajna-canvas", "assets/nonexistent.png")
            .expect_err("missing asset must fail cleanly");
        assert!(matches!(missing_asset_err, VaultError::NotFound { .. }));

        // 5. HealthyCanvas remains completely loadable and intact
        let healthy = repo
            .load_document("HealthyCanvas.ajna-canvas")
            .expect("unrelated healthy document must load cleanly");
        assert_eq!(healthy.kind(), DocumentKind::Canvas);
    }

    #[test]
    fn import_asset_rejects_non_regular_file_paths() {
        let (_dir, repo) = setup_repo();
        repo.create_document(CreateDocumentRequest {
            parent_rel_path: "".to_string(),
            name: "CanvasA".to_string(),
            kind: DocumentKind::Canvas,
            cover: None,
            default_template: None,
        })
        .expect("create canvas");

        let external_dir = TempDir::new().expect("external dir");
        let err = repo
            .import_asset(
                "CanvasA.ajna-canvas",
                ImportAssetRequest {
                    original_name: "not-a-file.bin".to_string(),
                    mime_type: "application/octet-stream".to_string(),
                    source: AssetImportSource::FilePath {
                        source_path: external_dir.path().display().to_string(),
                    },
                },
            )
            .expect_err("directory must be rejected as non-regular file");
        assert!(matches!(err, VaultError::Io { .. }));
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_escaping_vault_in_load_document_and_import_asset() {
        use std::os::unix::fs::symlink;

        let (dir, repo) = setup_repo();
        let outside = TempDir::new().expect("outside dir");
        let secret_file = outside.path().join("secret.json");
        fs::write(&secret_file, r#"{"schemaVersion":1}"#).expect("write outside file");

        repo.create_document(CreateDocumentRequest {
            parent_rel_path: "".to_string(),
            name: "SymlinkDoc".to_string(),
            kind: DocumentKind::Canvas,
            cover: None,
            default_template: None,
        })
        .expect("create doc");

        let bundle_dir = dir.path().join("SymlinkDoc.ajna-canvas");
        let doc_json = bundle_dir.join(DOCUMENT_FILE_NAME);
        fs::remove_file(&doc_json).expect("remove original document.json");
        symlink(&secret_file, &doc_json).expect("symlink document.json outside vault");

        let load_err = repo
            .load_document("SymlinkDoc.ajna-canvas")
            .expect_err("escaping document.json symlink must be rejected");
        assert!(matches!(load_err, VaultError::InvalidPath { .. }));

        let assets_dir = bundle_dir.join(ASSETS_DIR_NAME);
        if assets_dir.exists() {
            fs::remove_dir_all(&assets_dir).expect("remove assets dir");
        }
        symlink(outside.path(), &assets_dir).expect("symlink assets dir outside vault");

        let import_err = repo
            .import_asset(
                "SymlinkDoc.ajna-canvas",
                ImportAssetRequest {
                    original_name: "pic.png".to_string(),
                    mime_type: "image/png".to_string(),
                    source: AssetImportSource::Bytes {
                        data: vec![1, 2, 3],
                    },
                },
            )
            .expect_err("escaping assets dir symlink must be rejected");
        assert!(matches!(import_err, VaultError::InvalidPath { .. }));
    }
}

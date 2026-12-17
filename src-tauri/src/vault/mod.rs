pub mod fs_repo;
pub mod memory_repo;

use crate::{new_entity_id, now_utc_iso, SCHEMA_VERSION};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use thiserror::Error;

pub const CANVAS_BUNDLE_EXT: &str = ".ajna-canvas";
pub const NOTEBOOK_BUNDLE_EXT: &str = ".ajna-notebook";
pub const DOCUMENT_FILE_NAME: &str = "document.json";
pub const ASSETS_DIR_NAME: &str = "assets";
pub const ANNOTATIONS_SUFFIX: &str = ".annotations.json";

#[derive(Debug, Error)]
pub enum VaultError {
    #[error("no active vault is currently open")]
    NoActiveVault,
    #[error("invalid vault path '{path}'")]
    InvalidPath { path: String },
    #[error("invalid entry name '{name}'")]
    InvalidName { name: String },
    #[error("entry already exists at '{path}'")]
    AlreadyExists { path: String },
    #[error("entry not found at '{path}'")]
    NotFound { path: String },
    #[error("entry at '{path}' is not a folder")]
    NotAFolder { path: String },
    #[error("entry at '{path}' is not a document bundle")]
    NotADocumentBundle { path: String },
    #[error("cannot move folder '{source_path}' into itself or descendant '{target_path}'")]
    CannotMoveIntoSelf {
        source_path: String,
        target_path: String,
    },
    #[error("unsupported schema version {version} (max supported: {max_supported})")]
    UnsupportedSchemaVersion { version: u32, max_supported: u32 },
    #[error("invalid document at '{path}': {reason}")]
    InvalidDocument { path: String, reason: String },
    #[error("vault I/O error during {operation} on '{path}': {source}")]
    Io {
        operation: String,
        path: String,
        #[source]
        source: std::io::Error,
    },
    #[error("failed to serialize or deserialize JSON: {0}")]
    Serialize(#[from] serde_json::Error),
    #[error("vault lock poisoned")]
    LockPoisoned,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedVaultError {
    code: &'static str,
    message: String,
}

impl Serialize for VaultError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let code = match self {
            Self::NoActiveVault => "NO_ACTIVE_VAULT",
            Self::InvalidPath { .. } => "INVALID_PATH",
            Self::InvalidName { .. } => "INVALID_NAME",
            Self::AlreadyExists { .. } => "ALREADY_EXISTS",
            Self::NotFound { .. } => "NOT_FOUND",
            Self::NotAFolder { .. } => "NOT_A_FOLDER",
            Self::NotADocumentBundle { .. } => "NOT_A_DOCUMENT_BUNDLE",
            Self::CannotMoveIntoSelf { .. } => "CANNOT_MOVE_INTO_SELF",
            Self::UnsupportedSchemaVersion { .. } => "UNSUPPORTED_SCHEMA_VERSION",
            Self::InvalidDocument { .. } => "INVALID_DOCUMENT",
            Self::Io { .. } => "IO_ERROR",
            Self::Serialize(_) => "SERIALIZE_FAILED",
            Self::LockPoisoned => "LOCK_POISONED",
        };
        let payload = SerializedVaultError {
            code,
            message: self.to_string(),
        };
        payload.serialize(serializer)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DocumentKind {
    Canvas,
    Notebook,
}

impl DocumentKind {
    pub fn bundle_extension(self) -> &'static str {
        match self {
            Self::Canvas => CANVAS_BUNDLE_EXT,
            Self::Notebook => NOTEBOOK_BUNDLE_EXT,
        }
    }

    pub fn from_bundle_name(file_name: &str) -> Option<(String, Self)> {
        if let Some(stem) = file_name.strip_suffix(CANVAS_BUNDLE_EXT) {
            if !stem.is_empty() {
                return Some((stem.to_string(), Self::Canvas));
            }
        }
        if let Some(stem) = file_name.strip_suffix(NOTEBOOK_BUNDLE_EXT) {
            if !stem.is_empty() {
                return Some((stem.to_string(), Self::Notebook));
            }
        }
        None
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum VaultTreeEntry {
    #[serde(rename_all = "camelCase")]
    Folder {
        name: String,
        rel_path: String,
        children: Vec<VaultTreeEntry>,
    },
    #[serde(rename_all = "camelCase")]
    Document {
        id: String,
        name: String,
        rel_path: String,
        document_kind: DocumentKind,
        created_at: String,
        updated_at: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cover: Option<NotebookCover>,
    },
}

impl VaultTreeEntry {
    pub fn name(&self) -> &str {
        match self {
            Self::Folder { name, .. } | Self::Document { name, .. } => name,
        }
    }

    pub fn rel_path(&self) -> &str {
        match self {
            Self::Folder { rel_path, .. } | Self::Document { rel_path, .. } => rel_path,
        }
    }

    pub fn is_folder(&self) -> bool {
        matches!(self, Self::Folder { .. })
    }
}

pub fn sort_tree_entries(entries: &mut [VaultTreeEntry]) {
    entries.sort_by(|a, b| {
        b.is_folder()
            .cmp(&a.is_folder())
            .then_with(|| a.name().to_lowercase().cmp(&b.name().to_lowercase()))
            .then_with(|| a.name().cmp(b.name()))
    });
    for entry in entries.iter_mut() {
        if let VaultTreeEntry::Folder { children, .. } = entry {
            sort_tree_entries(children);
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasViewport {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

impl Default for CanvasViewport {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            zoom: 1.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum NotebookCover {
    #[serde(rename_all = "camelCase")]
    Preset { preset_id: String },
    #[serde(rename_all = "camelCase")]
    Image {
        asset_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        asset_rel_path: Option<String>,
    },
}

impl Default for NotebookCover {
    fn default() -> Self {
        Self::Preset {
            preset_id: "slate-minimal".to_string(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum PaperPattern {
    Blank,
    #[default]
    Lined,
    Grid,
    Dotted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum PageSize {
    #[default]
    A4,
    Letter,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum PageOrientation {
    #[default]
    Portrait,
    Landscape,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum PaperColor {
    #[default]
    White,
    Cream,
    Dark,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PaperTemplate {
    pub pattern: PaperPattern,
    pub size: PageSize,
    pub orientation: PageOrientation,
    pub paper_color: PaperColor,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasDocument {
    pub schema_version: u32,
    pub id: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub viewport: CanvasViewport,
    #[serde(default)]
    pub cards: Vec<serde_json::Value>,
    #[serde(default)]
    pub connectors: Vec<serde_json::Value>,
    #[serde(default)]
    pub strokes: Vec<serde_json::Value>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookDocument {
    pub schema_version: u32,
    pub id: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub cover: NotebookCover,
    #[serde(default)]
    pub default_template: PaperTemplate,
    #[serde(default)]
    pub pages: Vec<serde_json::Value>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum DocumentPayload {
    Canvas(CanvasDocument),
    Notebook(NotebookDocument),
}

impl DocumentPayload {
    pub fn new_canvas(title: String) -> Self {
        let now = now_utc_iso();
        Self::Canvas(CanvasDocument {
            schema_version: SCHEMA_VERSION,
            id: new_entity_id(),
            title,
            created_at: now.clone(),
            updated_at: now,
            viewport: CanvasViewport::default(),
            cards: Vec::new(),
            connectors: Vec::new(),
            strokes: Vec::new(),
            extra: BTreeMap::new(),
        })
    }

    pub fn new_notebook(
        title: String,
        cover: Option<NotebookCover>,
        default_template: Option<PaperTemplate>,
    ) -> Self {
        let now = now_utc_iso();
        Self::Notebook(NotebookDocument {
            schema_version: SCHEMA_VERSION,
            id: new_entity_id(),
            title,
            created_at: now.clone(),
            updated_at: now,
            cover: cover.unwrap_or_default(),
            default_template: default_template.unwrap_or_default(),
            pages: Vec::new(),
            extra: BTreeMap::new(),
        })
    }

    pub fn schema_version(&self) -> u32 {
        match self {
            Self::Canvas(doc) => doc.schema_version,
            Self::Notebook(doc) => doc.schema_version,
        }
    }

    pub fn kind(&self) -> DocumentKind {
        match self {
            Self::Canvas(_) => DocumentKind::Canvas,
            Self::Notebook(_) => DocumentKind::Notebook,
        }
    }

    pub fn id(&self) -> &str {
        match self {
            Self::Canvas(doc) => &doc.id,
            Self::Notebook(doc) => &doc.id,
        }
    }

    pub fn created_at(&self) -> &str {
        match self {
            Self::Canvas(doc) => &doc.created_at,
            Self::Notebook(doc) => &doc.created_at,
        }
    }

    pub fn notebook_cover(&self) -> Option<NotebookCover> {
        match self {
            Self::Canvas(_) => None,
            Self::Notebook(doc) => Some(doc.cover.clone()),
        }
    }

    pub fn updated_at(&self) -> &str {
        match self {
            Self::Canvas(doc) => &doc.updated_at,
            Self::Notebook(doc) => &doc.updated_at,
        }
    }

    pub fn set_title(&mut self, title: String) {
        let now = now_utc_iso();
        match self {
            Self::Canvas(doc) => {
                doc.title = title;
                doc.updated_at = now;
            }
            Self::Notebook(doc) => {
                doc.title = title;
                doc.updated_at = now;
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDocumentRequest {
    pub parent_rel_path: String,
    pub name: String,
    pub kind: DocumentKind,
    #[serde(default)]
    pub cover: Option<NotebookCover>,
    #[serde(default)]
    pub default_template: Option<PaperTemplate>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AssetImportSource {
    #[serde(rename_all = "camelCase")]
    Bytes { data: Vec<u8> },
    #[serde(rename_all = "camelCase")]
    FilePath { source_path: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportAssetRequest {
    pub original_name: String,
    pub mime_type: String,
    pub source: AssetImportSource,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetDescriptor {
    pub id: String,
    pub relative_path: String,
    pub mime_type: String,
    pub original_name: String,
    pub byte_size: u64,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PdfPageAnnotations {
    pub strokes: Vec<serde_json::Value>,
    pub blocks: Vec<serde_json::Value>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotationOverlay {
    pub schema_version: u32,
    pub id: String,
    pub asset_id: String,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub pages: BTreeMap<String, PdfPageAnnotations>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

impl PdfAnnotationOverlay {
    pub fn empty(asset_id: String) -> Self {
        let now = now_utc_iso();
        Self {
            schema_version: SCHEMA_VERSION,
            id: new_entity_id(),
            asset_id,
            created_at: now.clone(),
            updated_at: now,
            pages: BTreeMap::new(),
            extra: BTreeMap::new(),
        }
    }
}

pub trait VaultRepository: Send + Sync {
    fn list_tree(&self) -> Result<Vec<VaultTreeEntry>, VaultError>;
    fn create_folder(
        &self,
        parent_rel_path: &str,
        name: &str,
    ) -> Result<VaultTreeEntry, VaultError>;
    fn create_document(&self, req: CreateDocumentRequest) -> Result<VaultTreeEntry, VaultError>;
    fn rename_entry(&self, rel_path: &str, new_name: &str) -> Result<VaultTreeEntry, VaultError>;
    fn move_entry(
        &self,
        rel_path: &str,
        target_folder_rel_path: &str,
    ) -> Result<VaultTreeEntry, VaultError>;
    fn delete_entry(&self, rel_path: &str) -> Result<(), VaultError>;
    fn load_document(&self, bundle_rel_path: &str) -> Result<DocumentPayload, VaultError>;
    fn save_document(
        &self,
        bundle_rel_path: &str,
        payload: &DocumentPayload,
    ) -> Result<(), VaultError>;
    fn import_asset(
        &self,
        bundle_rel_path: &str,
        req: ImportAssetRequest,
    ) -> Result<AssetDescriptor, VaultError>;
    fn resolve_asset_path(
        &self,
        bundle_rel_path: &str,
        asset_rel_path: &str,
    ) -> Result<PathBuf, VaultError>;
    fn load_pdf_annotations(
        &self,
        bundle_rel_path: &str,
        asset_id: &str,
    ) -> Result<PdfAnnotationOverlay, VaultError>;
    fn save_pdf_annotations(
        &self,
        bundle_rel_path: &str,
        asset_id: &str,
        overlay: &PdfAnnotationOverlay,
    ) -> Result<(), VaultError>;
}

pub(crate) fn validate_schema_version(version: u32) -> Result<(), VaultError> {
    if version == 0 || version > SCHEMA_VERSION {
        return Err(VaultError::UnsupportedSchemaVersion {
            version,
            max_supported: SCHEMA_VERSION,
        });
    }
    Ok(())
}

/// Validates a Vault-relative POSIX path and splits it into clean path segments.
/// Empty string represents the Vault root (`Ok(vec![])`).
pub(crate) fn parse_rel_path(rel_path: &str) -> Result<Vec<&str>, VaultError> {
    if rel_path.is_empty() {
        return Ok(Vec::new());
    }
    if rel_path.contains('\0') || rel_path.contains('\\') || rel_path.starts_with('/') {
        return Err(VaultError::InvalidPath {
            path: rel_path.to_string(),
        });
    }

    let mut segments = Vec::new();
    for segment in rel_path.split('/') {
        if segment.is_empty()
            || segment == "."
            || segment == ".."
            || segment.chars().any(char::is_control)
        {
            return Err(VaultError::InvalidPath {
                path: rel_path.to_string(),
            });
        }
        segments.push(segment);
    }

    Ok(segments)
}

/// Expands a leading `~` or `~/` in a user-provided Vault root path using the OS home directory.
pub fn expand_vault_path(raw: &str) -> Result<PathBuf, VaultError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(VaultError::InvalidPath {
            path: raw.to_string(),
        });
    }
    if trimmed == "~" {
        return dirs::home_dir().ok_or_else(|| VaultError::InvalidPath {
            path: raw.to_string(),
        });
    }
    if let Some(rest) = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix("~\\"))
    {
        let home = dirs::home_dir().ok_or_else(|| VaultError::InvalidPath {
            path: raw.to_string(),
        })?;
        return Ok(home.join(rest));
    }
    Ok(PathBuf::from(trimmed))
}

/// Validates a user-facing Folder or Document display name.
pub(crate) fn validate_entry_name(name: &str) -> Result<(), VaultError> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed != name
        || name == "."
        || name == ".."
        || name.starts_with('.')
        || name.contains('/')
        || name.contains('\\')
        || name.contains('\0')
        || name.chars().any(char::is_control)
        || name.ends_with(CANVAS_BUNDLE_EXT)
        || name.ends_with(NOTEBOOK_BUNDLE_EXT)
    {
        return Err(VaultError::InvalidName {
            name: name.to_string(),
        });
    }

    Ok(())
}

/// Validates an asset ID used to locate sidecar PDF annotations.
pub(crate) fn validate_asset_id(asset_id: &str) -> Result<(), VaultError> {
    if asset_id.is_empty()
        || asset_id == "."
        || asset_id == ".."
        || asset_id.contains('/')
        || asset_id.contains('\\')
        || asset_id.contains('\0')
        || asset_id.chars().any(char::is_control)
    {
        return Err(VaultError::InvalidPath {
            path: asset_id.to_string(),
        });
    }
    Ok(())
}

/// Sanitizes an external filename for immutable storage inside `<bundle>/assets/<uuidv7>-<name>`.
pub(crate) fn sanitize_asset_filename(original_name: &str) -> String {
    let base_name = original_name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(original_name)
        .trim();

    let sanitized: String = base_name
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') {
                ch
            } else {
                '_'
            }
        })
        .collect();

    let trimmed = sanitized.trim_matches('.');
    if trimmed.is_empty() {
        "asset".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

pub(crate) fn join_rel_path(parent: &str, child: &str) -> String {
    if parent.is_empty() {
        child.to_string()
    } else {
        format!("{parent}/{child}")
    }
}

pub(crate) fn is_same_or_descendant(source: &str, target: &str) -> bool {
    target == source || target.starts_with(&format!("{source}/"))
}

pub use fs_repo::FsVaultRepository;
pub use memory_repo::InMemoryVaultRepository;

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn expand_vault_path_expands_tilde_and_rejects_empty() {
        let home = dirs::home_dir().expect("home dir available");
        assert_eq!(expand_vault_path("~").expect("expand ~"), home);
        assert_eq!(
            expand_vault_path("~/AjnaFlow-Vault").expect("expand ~/"),
            home.join("AjnaFlow-Vault")
        );
        assert_eq!(
            expand_vault_path("/tmp/my-vault").expect("absolute path"),
            PathBuf::from("/tmp/my-vault")
        );
        assert!(matches!(
            expand_vault_path("   "),
            Err(VaultError::InvalidPath { .. })
        ));
    }

    #[test]
    fn empty_pdf_annotation_overlay_includes_uuid_v7_id() {
        let overlay = PdfAnnotationOverlay::empty("asset-1".to_string());
        let parsed = Uuid::parse_str(&overlay.id).expect("valid uuid");
        assert_eq!(parsed.get_version_num(), 7);
        assert_eq!(overlay.schema_version, SCHEMA_VERSION);
        assert_eq!(overlay.asset_id, "asset-1");
    }
}

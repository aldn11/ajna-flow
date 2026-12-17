import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import {
  DEFAULT_NOTEBOOK_COVER,
  DEFAULT_PAPER_TEMPLATE,
  NOTEBOOK_COVER_PRESETS,
  type NotebookCover,
  type PageOrientation,
  type PageSize,
  type PaperColor,
  type PaperPattern,
  type PaperTemplate,
  createTemplatePage,
} from "../../domain";
import { formatVaultError, useVaultStore } from "../stores/vaultStore";

export interface CreateNotebookDialogProps {
  open: boolean;
  targetFolderRelPath: string;
  vaultClient: VaultClient;
  onClose: () => void;
}

const PATTERNS: readonly { id: PaperPattern; label: string }[] = [
  { id: "blank", label: "Blank" },
  { id: "lined", label: "Lined" },
  { id: "grid", label: "Grid" },
  { id: "dotted", label: "Dotted" },
];

const SIZES: readonly { id: PageSize; label: string }[] = [
  { id: "a4", label: "A4" },
  { id: "letter", label: "Letter" },
];

const ORIENTATIONS: readonly { id: PageOrientation; label: string }[] = [
  { id: "portrait", label: "Portrait" },
  { id: "landscape", label: "Landscape" },
];

const PAPER_COLORS: readonly { id: PaperColor; label: string; swatch: string }[] = [
  { id: "white", label: "White", swatch: "#ffffff" },
  { id: "cream", label: "Cream", swatch: "#faf6ec" },
  { id: "dark", label: "Dark", swatch: "#1c2026" },
];

async function readFileBytes(file: File): Promise<number[]> {
  if (typeof file.arrayBuffer === "function") {
    const buffer = await file.arrayBuffer();
    return Array.from(new Uint8Array(buffer));
  }
  return [];
}

export function CreateNotebookDialog({
  open,
  targetFolderRelPath,
  vaultClient,
  onClose,
}: CreateNotebookDialogProps) {
  const refreshTree = useVaultStore((state) => state.refreshTree);
  const openDocument = useVaultStore((state) => state.openDocument);

  const [title, setTitle] = useState("");
  const [selectedPresetId, setSelectedPresetId] = useState(
    DEFAULT_NOTEBOOK_COVER.kind === "preset" ? DEFAULT_NOTEBOOK_COVER.presetId : "slate-minimal",
  );
  const [customCoverFile, setCustomCoverFile] = useState<File | null>(null);
  const [customCoverPreviewUrl, setCustomCoverPreviewUrl] = useState<string | null>(null);
  const [template, setTemplate] = useState<PaperTemplate>({ ...DEFAULT_PAPER_TEMPLATE });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setTitle("");
    setSelectedPresetId("slate-minimal");
    setCustomCoverFile(null);
    setCustomCoverPreviewUrl(null);
    setTemplate({ ...DEFAULT_PAPER_TEMPLATE });
    setError(null);
    setSubmitting(false);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      if (customCoverPreviewUrl && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(customCoverPreviewUrl);
      }
    };
  }, [customCoverPreviewUrl]);

  if (!open) {
    return null;
  }

  const handleCustomCoverChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    if (!file) {
      return;
    }
    if (customCoverPreviewUrl && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(customCoverPreviewUrl);
    }
    setCustomCoverFile(file);
    if (typeof URL.createObjectURL === "function") {
      setCustomCoverPreviewUrl(URL.createObjectURL(file));
    } else {
      setCustomCoverPreviewUrl(null);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (trimmed.length === 0) {
      setError("Enter a Notebook title.");
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const initialCover: NotebookCover = {
        kind: "preset",
        presetId: selectedPresetId,
      };
      const created = await vaultClient.createDocument({
        parentRelPath: targetFolderRelPath,
        name: trimmed,
        kind: "notebook",
        cover: initialCover,
        defaultTemplate: template,
      });

      if (created.kind !== "document") {
        throw new Error("Expected created Notebook entry.");
      }

      const loaded = await vaultClient.loadDocument(created.relPath);
      if (loaded.kind === "notebook") {
        let finalCover: NotebookCover = initialCover;
        if (customCoverFile) {
          const bytes = await readFileBytes(customCoverFile);
          const asset = await vaultClient.importAsset(created.relPath, {
            originalName: customCoverFile.name || "cover.png",
            mimeType: customCoverFile.type || "image/png",
            source: { kind: "bytes", data: bytes },
          });
          finalCover = {
            kind: "image",
            assetId: asset.id,
            assetRelPath: asset.relativePath,
          };
        }

        const initialPage = createTemplatePage(template);
        await vaultClient.saveDocument(created.relPath, {
          ...loaded,
          cover: finalCover,
          defaultTemplate: template,
          pages: [initialPage],
          updatedAt: new Date().toISOString(),
        });
      }

      await refreshTree(vaultClient);
      await openDocument(created, vaultClient);
      onClose();
    } catch (err) {
      setError(formatVaultError(err, "Failed to create Notebook."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="vault-dialog notebook-create-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="New Notebook"
      >
        <div className="settings-modal-header">
          <h2>New Notebook</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Close New Notebook dialog"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <form className="vault-dialog-body" onSubmit={(event) => void handleSubmit(event)}>
          <p className="settings-description">
            Location: <strong>{targetFolderRelPath || "Vault Root"}</strong>
          </p>

          <div className="vault-field">
            <label htmlFor="notebook-title-input">Notebook Title</label>
            <input
              id="notebook-title-input"
              type="text"
              className="vault-input"
              placeholder="Calculus Notes"
              value={title}
              autoFocus
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>

          <div className="vault-field">
            <span className="notebook-field-label">Cover</span>
            <div className="notebook-cover-grid" role="group" aria-label="Cover Presets">
              {NOTEBOOK_COVER_PRESETS.map((preset) => {
                const isSelected = customCoverFile === null && selectedPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className="notebook-cover-swatch-btn"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setCustomCoverFile(null);
                      setCustomCoverPreviewUrl(null);
                      setSelectedPresetId(preset.id);
                    }}
                  >
                    <span
                      className="notebook-cover-swatch"
                      style={{
                        background: `linear-gradient(135deg, ${preset.primaryColor} 0%, ${preset.accentColor} 100%)`,
                        color: preset.textColor,
                      }}
                    >
                      <span className="notebook-cover-spine" />
                    </span>
                    <span className="notebook-cover-label">{preset.label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                className="notebook-cover-swatch-btn"
                aria-pressed={customCoverFile !== null}
                onClick={() => fileInputRef.current?.click()}
              >
                <span className="notebook-cover-swatch notebook-cover-custom">
                  {customCoverPreviewUrl ? (
                    <img src={customCoverPreviewUrl} alt="Custom cover preview" />
                  ) : (
                    <ImagePlus size={18} aria-hidden="true" />
                  )}
                </span>
                <span className="notebook-cover-label">
                  {customCoverFile ? customCoverFile.name : "Custom Image"}
                </span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                aria-label="Upload custom Cover image"
                className="visually-hidden"
                onChange={handleCustomCoverChange}
              />
            </div>
          </div>

          <div className="vault-field">
            <span className="notebook-field-label">Paper Template</span>
            <div className="notebook-option-row" role="group" aria-label="Paper Pattern">
              {PATTERNS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="notebook-pill-btn"
                  aria-pressed={template.pattern === item.id}
                  onClick={() => setTemplate((prev) => ({ ...prev, pattern: item.id }))}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="notebook-template-row">
            <div className="vault-field">
              <span className="notebook-field-label">Page Size</span>
              <div className="notebook-option-row" role="group" aria-label="Page Size">
                {SIZES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="notebook-pill-btn"
                    aria-pressed={template.size === item.id}
                    onClick={() => setTemplate((prev) => ({ ...prev, size: item.id }))}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="vault-field">
              <span className="notebook-field-label">Orientation</span>
              <div className="notebook-option-row" role="group" aria-label="Page Orientation">
                {ORIENTATIONS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="notebook-pill-btn"
                    aria-pressed={template.orientation === item.id}
                    onClick={() => setTemplate((prev) => ({ ...prev, orientation: item.id }))}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="vault-field">
            <span className="notebook-field-label">Paper Color</span>
            <div className="notebook-option-row" role="group" aria-label="Paper Color">
              {PAPER_COLORS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="notebook-pill-btn notebook-color-pill"
                  aria-pressed={template.paperColor === item.id}
                  onClick={() => setTemplate((prev) => ({ ...prev, paperColor: item.id }))}
                >
                  <span
                    className="notebook-paper-dot"
                    style={{ backgroundColor: item.swatch }}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          {error && (
            <p className="vault-inline-error" role="alert">
              {error}
            </p>
          )}

          <div className="vault-form-buttons">
            <button type="button" className="vault-secondary-button" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="vault-primary-button" disabled={submitting}>
              {submitting ? "Creating..." : "Create Notebook"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

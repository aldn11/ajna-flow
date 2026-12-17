import { type FormEvent, useEffect, useState } from "react";
import { BookOpen, Map, X } from "lucide-react";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import { type DocumentKind } from "../../domain";
import { formatVaultError, useVaultStore } from "../stores/vaultStore";

export interface NewDocumentDialogProps {
  open: boolean;
  targetFolderRelPath: string;
  vaultClient: VaultClient;
  onClose: () => void;
  onRequestCreateNotebook?: (targetFolderRelPath: string) => void;
}

export function NewDocumentDialog({
  open,
  targetFolderRelPath,
  vaultClient,
  onClose,
  onRequestCreateNotebook,
}: NewDocumentDialogProps) {
  const createDocument = useVaultStore((state) => state.createDocument);
  const [kind, setKind] = useState<DocumentKind>("canvas");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    setName("");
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

  if (!open) {
    return null;
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError("Enter a Document name.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await createDocument(
        {
          parentRelPath: targetFolderRelPath,
          name: trimmed,
          kind,
        },
        vaultClient,
      );
      onClose();
    } catch (err) {
      setError(formatVaultError(err, "Failed to create Document."));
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
      <div className="vault-dialog" role="dialog" aria-modal="true" aria-label="New Document">
        <div className="settings-modal-header">
          <h2>New Document</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Close New Document dialog"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <form className="vault-dialog-body" onSubmit={(event) => void handleSubmit(event)}>
          <p className="settings-description">
            Location: <strong>{targetFolderRelPath || "Vault Root"}</strong>
          </p>

          <div className="theme-options" role="group" aria-label="Document Kind">
            <button
              type="button"
              className="theme-card"
              aria-pressed={kind === "canvas"}
              onClick={() => setKind("canvas")}
            >
              <Map size={18} aria-hidden="true" />
              <span>Canvas</span>
            </button>
            <button
              type="button"
              className="theme-card"
              aria-pressed={kind === "notebook"}
              onClick={() => {
                if (onRequestCreateNotebook) {
                  onRequestCreateNotebook(targetFolderRelPath);
                } else {
                  setKind("notebook");
                }
              }}
            >
              <BookOpen size={18} aria-hidden="true" />
              <span>Notebook</span>
            </button>
          </div>

          <div className="vault-field">
            <label htmlFor="new-document-name">Document Name</label>
            <input
              id="new-document-name"
              type="text"
              className="vault-input"
              placeholder={kind === "canvas" ? "Physics" : "Calculus"}
              value={name}
              autoFocus
              onChange={(event) => setName(event.target.value)}
            />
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
              {submitting ? "Creating..." : `Create ${kind === "canvas" ? "Canvas" : "Notebook"}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

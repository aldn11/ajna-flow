import { type FormEvent, useState } from "react";
import { AlertTriangle, FolderOpen, FolderPlus } from "lucide-react";
import { type DialogClient } from "../../adapters/tauri/dialogClient";
import { type SettingsClient } from "../../adapters/tauri/settingsClient";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import { formatVaultError, useVaultStore } from "../stores/vaultStore";

export interface VaultOnboardingProps {
  vaultClient: VaultClient;
  settingsClient: SettingsClient;
  dialogClient: DialogClient;
}

function joinFsPath(parent: string, child: string): string {
  const cleanedParent = parent.replace(/\/+$/, "");
  return cleanedParent.length > 0 ? `${cleanedParent}/${child}` : child;
}

export function VaultOnboarding({
  vaultClient,
  settingsClient,
  dialogClient,
}: VaultOnboardingProps) {
  const onboardingNotice = useVaultStore((state) => state.onboardingNotice);
  const openOrCreateVault = useVaultStore((state) => state.openOrCreateVault);

  const [mode, setMode] = useState<"choose" | "create">("choose");
  const [parentPath, setParentPath] = useState("~");
  const [vaultName, setVaultName] = useState("AjnaFlow-Vault");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleOpenExisting = async () => {
    setError(null);
    const selected = await dialogClient.pickDirectory("Open Existing Vault");
    if (!selected) {
      return;
    }
    setBusy(true);
    try {
      await openOrCreateVault(selected, false, vaultClient, settingsClient);
    } catch (err) {
      setError(formatVaultError(err, "Unable to open selected Vault folder."));
    } finally {
      setBusy(false);
    }
  };

  const handlePickParent = async () => {
    setError(null);
    const selected = await dialogClient.pickDirectory("Choose Parent Folder for New Vault");
    if (selected) {
      setParentPath(selected);
    }
  };

  const handleCreateVault = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const trimmedName = vaultName.trim();
    const trimmedParent = parentPath.trim();
    if (trimmedParent.length === 0) {
      setError("Choose a parent folder for the new Vault.");
      return;
    }
    if (trimmedName.length === 0 || trimmedName.includes("/") || trimmedName.includes("\\")) {
      setError("Enter a valid folder name for the new Vault.");
      return;
    }

    const fullPath = joinFsPath(trimmedParent, trimmedName);
    setBusy(true);
    try {
      await openOrCreateVault(fullPath, true, vaultClient, settingsClient);
    } catch (err) {
      setError(formatVaultError(err, "Unable to create Vault folder."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="vault-onboarding" aria-label="Vault Setup">
      <div className="vault-onboarding-card">
        <h2>Ajna-Flow</h2>
        <p className="vault-onboarding-subtitle">
          Choose a local Vault folder to store your Folders, Canvases, and Notebooks.
        </p>

        {onboardingNotice && (
          <div className="vault-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{onboardingNotice}</span>
          </div>
        )}

        {error && (
          <div className="vault-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {mode === "choose" ? (
          <div className="vault-onboarding-actions">
            <button
              type="button"
              className="vault-action-card"
              disabled={busy}
              onClick={() => void handleOpenExisting()}
            >
              <FolderOpen size={20} aria-hidden="true" />
              <div className="vault-action-card-text">
                <strong>Open Existing Vault</strong>
                <span>Select an existing Folder on disk containing your Documents.</span>
              </div>
            </button>

            <button
              type="button"
              className="vault-action-card"
              disabled={busy}
              onClick={() => {
                setError(null);
                setMode("create");
              }}
            >
              <FolderPlus size={20} aria-hidden="true" />
              <div className="vault-action-card-text">
                <strong>Create New Vault</strong>
                <span>Create a fresh Vault folder (e.g., ~/AjnaFlow-Vault).</span>
              </div>
            </button>
          </div>
        ) : (
          <form className="vault-create-form" onSubmit={(event) => void handleCreateVault(event)}>
            <div className="vault-field">
              <label htmlFor="vault-parent-path">Parent Folder</label>
              <div className="vault-path-row">
                <input
                  id="vault-parent-path"
                  type="text"
                  className="vault-input"
                  placeholder="~"
                  value={parentPath}
                  onChange={(event) => setParentPath(event.target.value)}
                />
                <button
                  type="button"
                  className="vault-secondary-button"
                  onClick={() => void handlePickParent()}
                >
                  Browse...
                </button>
              </div>
            </div>

            <div className="vault-field">
              <label htmlFor="vault-folder-name">Vault Folder Name</label>
              <input
                id="vault-folder-name"
                type="text"
                className="vault-input"
                value={vaultName}
                onChange={(event) => setVaultName(event.target.value)}
              />
            </div>

            <div className="vault-form-buttons">
              <button
                type="button"
                className="vault-secondary-button"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setMode("choose");
                }}
              >
                Back
              </button>
              <button type="submit" className="vault-primary-button" disabled={busy}>
                {busy ? "Creating..." : "Create Vault"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

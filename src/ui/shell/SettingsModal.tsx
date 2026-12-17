import { type ComponentType, useEffect, useState } from "react";
import { Folder, FolderOpen, Keyboard, Moon, Palette, Sun, X } from "lucide-react";
import { type DialogClient } from "../../adapters/tauri/dialogClient";
import { type SettingsClient } from "../../adapters/tauri/settingsClient";
import { type TabletClient } from "../../adapters/tauri/tabletClient";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import { type ThemeMode } from "../../domain/settings";
import { ShortcutsAndTabletTab } from "../settings/ShortcutsAndTabletTab";
import { type SettingsSection, useSettingsStore } from "../stores/settingsStore";
import { useToastStore } from "../stores/toastStore";
import { formatVaultError, useVaultStore } from "../stores/vaultStore";

export interface SettingsModalProps {
  settingsClient: SettingsClient;
  vaultClient: VaultClient;
  dialogClient: DialogClient;
  tabletClient: TabletClient;
}

const NAV_ITEMS: ReadonlyArray<{
  id: SettingsSection;
  label: string;
  Icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
}> = [
  { id: "appearance", label: "Appearance", Icon: Palette },
  { id: "vault", label: "Vault", Icon: Folder },
  { id: "shortcuts", label: "Shortcuts & Tablet", Icon: Keyboard },
];

export function SettingsModal({
  settingsClient,
  vaultClient,
  dialogClient,
  tabletClient,
}: SettingsModalProps) {
  const modalOpen = useSettingsStore((state) => state.modalOpen);
  const activeSection = useSettingsStore((state) => state.activeSection);
  const settings = useSettingsStore((state) => state.settings);
  const closeModal = useSettingsStore((state) => state.closeModal);
  const setActiveSection = useSettingsStore((state) => state.setActiveSection);
  const setTheme = useSettingsStore((state) => state.setTheme);
  const openOrCreateVault = useVaultStore((state) => state.openOrCreateVault);
  const pushToast = useToastStore((state) => state.pushToast);

  const [switchingVault, setSwitchingVault] = useState(false);

  useEffect(() => {
    if (!modalOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        closeModal();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [modalOpen, closeModal]);

  if (!modalOpen) {
    return null;
  }

  const handleSelectTheme = async (nextTheme: ThemeMode) => {
    try {
      await setTheme(nextTheme, settingsClient);
    } catch {
      pushToast("error", "Failed to save theme preference.");
    }
  };

  const handleSwitchVault = async () => {
    const selected = await dialogClient.pickDirectory("Switch Vault");
    if (!selected) {
      return;
    }
    setSwitchingVault(true);
    try {
      await openOrCreateVault(selected, false, vaultClient, settingsClient);
      pushToast("info", `Switched Vault to ${selected}.`);
      closeModal();
    } catch (error) {
      pushToast("error", formatVaultError(error, "Failed to switch Vault."));
    } finally {
      setSwitchingVault(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          closeModal();
        }
      }}
    >
      <div className="settings-modal" role="dialog" aria-modal="true" aria-label="Settings">
        <div className="settings-modal-header">
          <h2>Settings</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Close Settings"
            onClick={closeModal}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="settings-modal-body">
          <nav className="settings-nav" aria-label="Settings sections">
            {NAV_ITEMS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                className="settings-nav-item"
                aria-current={activeSection === id ? "page" : undefined}
                onClick={() => setActiveSection(id)}
              >
                <Icon size={15} aria-hidden={true} />
                <span>{label}</span>
              </button>
            ))}
          </nav>

          <section className="settings-panel">
            {activeSection === "appearance" && (
              <div>
                <h3>Appearance</h3>
                <p className="settings-description">
                  Choose the UI chrome theme. Notebook Page paper colors remain independent.
                </p>
                <div className="theme-options" role="group" aria-label="UI Theme">
                  <button
                    type="button"
                    className="theme-card"
                    aria-pressed={settings.theme === "dark"}
                    onClick={() => void handleSelectTheme("dark")}
                  >
                    <Moon size={18} aria-hidden="true" />
                    <span>Dark Mode</span>
                  </button>
                  <button
                    type="button"
                    className="theme-card"
                    aria-pressed={settings.theme === "light"}
                    onClick={() => void handleSelectTheme("light")}
                  >
                    <Sun size={18} aria-hidden="true" />
                    <span>Light Mode</span>
                  </button>
                </div>
              </div>
            )}

            {activeSection === "vault" && (
              <div>
                <h3>Vault</h3>
                <p className="settings-description">
                  {settings.activeVaultPath
                    ? `Active Vault: ${settings.activeVaultPath}`
                    : "No Vault selected yet."}
                </p>
                <div className="vault-settings-actions">
                  <button
                    type="button"
                    className="vault-primary-button"
                    disabled={switchingVault}
                    onClick={() => void handleSwitchVault()}
                  >
                    <FolderOpen size={15} aria-hidden="true" />
                    <span>{switchingVault ? "Switching..." : "Switch Vault..."}</span>
                  </button>
                </div>
              </div>
            )}

            {activeSection === "shortcuts" && (
              <ShortcutsAndTabletTab
                settingsClient={settingsClient}
                tabletClient={tabletClient}
              />
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

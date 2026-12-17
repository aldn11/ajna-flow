import { type ComponentType, useEffect, useState } from "react";
import { Folder, FolderOpen, Keyboard, Palette, RefreshCw, X } from "lucide-react";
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

interface ThemeCardOption {
  id: ThemeMode;
  label: string;
  subtitle: string;
  swatches: [string, string, string];
}

const BUILTIN_THEME_OPTIONS: readonly ThemeCardOption[] = [
  {
    id: "dark",
    label: "Dark Mode",
    subtitle: "Default slate dark",
    swatches: ["#111317", "#1b1f27", "#7c8cf8"],
  },
  {
    id: "light",
    label: "Light Mode",
    subtitle: "Crisp daylight",
    swatches: ["#f7f8fa", "#ffffff", "#4f46e5"],
  },
  {
    id: "matrix",
    label: "Matrix",
    subtitle: "Neon phosphor green",
    swatches: ["#040a06", "#0b1b10", "#00ff66"],
  },
  {
    id: "sakura",
    label: "Sakura",
    subtitle: "Soft cherry blossom",
    swatches: ["#fff6f8", "#fcebf0", "#d94877"],
  },
  {
    id: "dracula",
    label: "Dracula",
    subtitle: "Classic midnight violet",
    swatches: ["#282a36", "#363949", "#bd93f9"],
  },
  {
    id: "nord",
    label: "Nord",
    subtitle: "Arctic frost blue",
    swatches: ["#2e3440", "#3b4252", "#88c0d0"],
  },
  {
    id: "gruvbox",
    label: "Gruvbox",
    subtitle: "Warm retro amber",
    swatches: ["#1d2021", "#32302f", "#fabd2f"],
  },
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
  const omarchyTheme = useSettingsStore((state) => state.omarchyTheme);
  const closeModal = useSettingsStore((state) => state.closeModal);
  const setActiveSection = useSettingsStore((state) => state.setActiveSection);
  const setTheme = useSettingsStore((state) => state.setTheme);
  const refreshOmarchyTheme = useSettingsStore((state) => state.refreshOmarchyTheme);
  const openOrCreateVault = useVaultStore((state) => state.openOrCreateVault);
  const pushToast = useToastStore((state) => state.pushToast);

  const [switchingVault, setSwitchingVault] = useState(false);
  const [refreshingOmarchy, setRefreshingOmarchy] = useState(false);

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

  const handleRefreshOmarchy = async () => {
    setRefreshingOmarchy(true);
    try {
      const detected = await refreshOmarchyTheme(settingsClient);
      if (detected) {
        pushToast("info", `Synced Omarchy theme: ${detected.name}.`);
      } else {
        pushToast("warning", "No active Omarchy theme found on disk.");
      }
    } finally {
      setRefreshingOmarchy(false);
    }
  };

  const omarchySwatches: [string, string, string] = omarchyTheme
    ? [omarchyTheme.background, omarchyTheme.lighterBackground, omarchyTheme.accent]
    : ["#090909", "#1a1a1a", "#8d8d8d"];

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
                    aria-label="Omarchy System"
                    aria-pressed={settings.theme === "omarchy"}
                    onClick={() => void handleSelectTheme("omarchy")}
                  >
                    <span className="theme-swatches" aria-hidden="true">
                      {omarchySwatches.map((hex, i) => (
                        <span
                          key={i}
                          className="theme-swatch-dot"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </span>
                    <span className="theme-card-copy">
                      <span className="theme-card-title">Omarchy System</span>
                      <span className="theme-card-subtitle">
                        {omarchyTheme ? `Live: ${omarchyTheme.name}` : "Follows Omarchy theme"}
                      </span>
                    </span>
                  </button>

                  {BUILTIN_THEME_OPTIONS.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      className="theme-card"
                      aria-label={option.label}
                      aria-pressed={settings.theme === option.id}
                      onClick={() => void handleSelectTheme(option.id)}
                    >
                      <span className="theme-swatches" aria-hidden="true">
                        {option.swatches.map((hex, i) => (
                          <span
                            key={i}
                            className="theme-swatch-dot"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </span>
                      <span className="theme-card-copy">
                        <span className="theme-card-title">{option.label}</span>
                        <span className="theme-card-subtitle">{option.subtitle}</span>
                      </span>
                    </button>
                  ))}
                </div>

                {settings.theme === "omarchy" && (
                  <div className="omarchy-theme-sync-row">
                    <span className="settings-description">
                      {omarchyTheme
                        ? `Active Omarchy palette: ${omarchyTheme.name} (${omarchyTheme.mode}). Updates automatically when you refocus the window.`
                        : "Omarchy theme file not detected; using default dark fallback."}
                    </span>
                    <button
                      type="button"
                      className="vault-mini-button"
                      disabled={refreshingOmarchy}
                      onClick={() => void handleRefreshOmarchy()}
                    >
                      <RefreshCw size={12} aria-hidden="true" />
                      <span>{refreshingOmarchy ? "Syncing..." : "Sync Now"}</span>
                    </button>
                  </div>
                )}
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
              <ShortcutsAndTabletTab settingsClient={settingsClient} tabletClient={tabletClient} />
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

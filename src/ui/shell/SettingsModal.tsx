import { useEffect } from "react";
import { Folder, Keyboard, Moon, Palette, Sun, X } from "lucide-react";
import { type SettingsClient } from "../../adapters/tauri/settingsClient";
import { type ThemeMode } from "../../domain/settings";
import { type SettingsSection, useSettingsStore } from "../stores/settingsStore";
import { useToastStore } from "../stores/toastStore";

export interface SettingsModalProps {
  settingsClient: SettingsClient;
}

const NAV_ITEMS: ReadonlyArray<{ id: SettingsSection; label: string }> = [
  { id: "appearance", label: "Appearance" },
  { id: "vault", label: "Vault" },
  { id: "shortcuts", label: "Shortcuts & Tablet" },
];

export function SettingsModal({ settingsClient }: SettingsModalProps) {
  const modalOpen = useSettingsStore((state) => state.modalOpen);
  const activeSection = useSettingsStore((state) => state.activeSection);
  const settings = useSettingsStore((state) => state.settings);
  const closeModal = useSettingsStore((state) => state.closeModal);
  const setActiveSection = useSettingsStore((state) => state.setActiveSection);
  const setTheme = useSettingsStore((state) => state.setTheme);
  const pushToast = useToastStore((state) => state.pushToast);

  useEffect(() => {
    if (!modalOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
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
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="settings-nav-item"
                aria-current={activeSection === item.id ? "page" : undefined}
                onClick={() => setActiveSection(item.id)}
              >
                {item.id === "appearance" && <Palette size={15} aria-hidden="true" />}
                {item.id === "vault" && <Folder size={15} aria-hidden="true" />}
                {item.id === "shortcuts" && <Keyboard size={15} aria-hidden="true" />}
                <span>{item.label}</span>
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
                    : "No Vault selected yet. Vault onboarding and switching arrive in M1."}
                </p>
              </div>
            )}

            {activeSection === "shortcuts" && (
              <div>
                <h3>Shortcuts &amp; Tablet</h3>
                <p className="settings-description">
                  Configure keyboard shortcuts and detected Tablet Profile button bindings.
                </p>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

import { create } from "zustand";
import { type SettingsClient } from "../../adapters/tauri/settingsClient";
import { type AppSettings, type ThemeMode, createDefaultAppSettings } from "../../domain/settings";

export type SettingsSection = "appearance" | "vault" | "shortcuts";

export interface SettingsState {
  settings: AppSettings;
  hydrated: boolean;
  saving: boolean;
  modalOpen: boolean;
  activeSection: SettingsSection;
  hydrate: (client: SettingsClient) => Promise<void>;
  setTheme: (theme: ThemeMode, client: SettingsClient) => Promise<void>;
  updateSettings: (partial: Partial<AppSettings>, client: SettingsClient) => Promise<void>;
  openModal: (section?: SettingsSection) => void;
  closeModal: () => void;
  setActiveSection: (section: SettingsSection) => void;
  reset: () => void;
}

export function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document !== "undefined") {
    document.documentElement.dataset["theme"] = theme;
  }
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: createDefaultAppSettings(),
  hydrated: false,
  saving: false,
  modalOpen: false,
  activeSection: "appearance",

  hydrate: async (client) => {
    const loaded = await client.loadSettings();
    applyThemeToDocument(loaded.theme);
    set({ settings: loaded, hydrated: true });
  },

  setTheme: async (theme, client) => {
    const nextSettings: AppSettings = {
      ...get().settings,
      theme,
    };
    applyThemeToDocument(theme);
    set({ settings: nextSettings, saving: true });
    try {
      await client.saveSettings(nextSettings);
    } finally {
      set({ saving: false });
    }
  },

  updateSettings: async (partial, client) => {
    const nextSettings: AppSettings = {
      ...get().settings,
      ...partial,
    };
    applyThemeToDocument(nextSettings.theme);
    set({ settings: nextSettings, saving: true });
    try {
      await client.saveSettings(nextSettings);
    } finally {
      set({ saving: false });
    }
  },

  openModal: (section) =>
    set((state) => ({
      modalOpen: true,
      activeSection: section ?? state.activeSection,
    })),

  closeModal: () => set({ modalOpen: false }),

  setActiveSection: (section) => set({ activeSection: section }),

  reset: () => {
    const defaults = createDefaultAppSettings();
    applyThemeToDocument(defaults.theme);
    set({
      settings: defaults,
      hydrated: false,
      saving: false,
      modalOpen: false,
      activeSection: "appearance",
    });
  },
}));

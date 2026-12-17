import { create } from "zustand";
import { type SettingsClient } from "../../adapters/tauri/settingsClient";
import {
  type AppSettings,
  type OmarchyThemePalette,
  type ThemeMode,
  createDefaultAppSettings,
} from "../../domain/settings";

export type SettingsSection = "appearance" | "vault" | "shortcuts";

export interface SettingsState {
  settings: AppSettings;
  omarchyTheme: OmarchyThemePalette | null;
  hydrated: boolean;
  saving: boolean;
  modalOpen: boolean;
  activeSection: SettingsSection;
  hydrate: (client: SettingsClient) => Promise<void>;
  refreshOmarchyTheme: (client: SettingsClient) => Promise<OmarchyThemePalette | null>;
  setTheme: (theme: ThemeMode, client: SettingsClient) => Promise<void>;
  updateSettings: (partial: Partial<AppSettings>, client: SettingsClient) => Promise<void>;
  openModal: (section?: SettingsSection) => void;
  closeModal: () => void;
  setActiveSection: (section: SettingsSection) => void;
  reset: () => void;
}

const OMARCHY_CSS_VARS = [
  "--bg-app",
  "--bg-chrome",
  "--bg-surface",
  "--bg-elevated",
  "--bg-hover",
  "--bg-active-tab",
  "--border-subtle",
  "--border-strong",
  "--text-primary",
  "--text-secondary",
  "--text-muted",
  "--accent",
  "--accent-soft",
  "--accent-contrast",
  "--saving-dot",
  "--danger",
  "--danger-soft",
  "--warning",
  "--warning-soft",
  "--backdrop",
  "--shadow-modal",
] as const;

function parseHexRgb(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return null;
  }
  return [
    Number.parseInt(cleaned.slice(0, 2), 16),
    Number.parseInt(cleaned.slice(2, 4), 16),
    Number.parseInt(cleaned.slice(4, 6), 16),
  ];
}

function hexWithAlpha(hex: string, alpha: number, fallback: string): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return fallback;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function mixHex(aHex: string, bHex: string, bWeight: number): string {
  const a = parseHexRgb(aHex);
  const b = parseHexRgb(bHex);
  if (!a || !b) return aHex;
  const w = Math.min(1, Math.max(0, bWeight));
  const r = Math.round(a[0] * (1 - w) + b[0] * w);
  const g = Math.round(a[1] * (1 - w) + b[1] * w);
  const bl = Math.round(a[2] * (1 - w) + b[2] * w);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${bl.toString(16).padStart(2, "0")}`;
}

function contrastTextForHex(hex: string): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return "#0f1219";
  const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  return luminance > 0.58 ? "#0f1219" : "#ffffff";
}

function clearOmarchyCssOverrides(root: HTMLElement): void {
  root.style.removeProperty("color-scheme");
  for (const name of OMARCHY_CSS_VARS) {
    root.style.removeProperty(name);
  }
}

export function applyThemeToDocument(
  theme: ThemeMode,
  omarchyTheme?: OmarchyThemePalette | null,
): void {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement;
  root.dataset["theme"] = theme;

  if (theme !== "omarchy" || !omarchyTheme) {
    clearOmarchyCssOverrides(root);
    return;
  }

  const isLight = omarchyTheme.mode === "light";
  const bgApp = omarchyTheme.background;
  const bgChrome = mixHex(bgApp, omarchyTheme.foreground, isLight ? 0.04 : 0.05);
  const bgSurface = omarchyTheme.lighterBackground || mixHex(bgApp, omarchyTheme.foreground, 0.09);
  const bgElevated = mixHex(bgSurface, omarchyTheme.foreground, 0.06);
  const bgHover = mixHex(bgApp, omarchyTheme.foreground, 0.15);
  const borderSubtle = mixHex(bgApp, omarchyTheme.foreground, 0.16);
  const borderStrong = mixHex(bgApp, omarchyTheme.foreground, 0.28);
  const textSecondary = mixHex(bgApp, omarchyTheme.foreground, 0.72);
  const textMuted = omarchyTheme.muted || mixHex(bgApp, omarchyTheme.foreground, 0.52);

  root.style.setProperty("color-scheme", isLight ? "light" : "dark");
  root.style.setProperty("--bg-app", bgApp);
  root.style.setProperty("--bg-chrome", bgChrome);
  root.style.setProperty("--bg-surface", bgSurface);
  root.style.setProperty("--bg-elevated", bgElevated);
  root.style.setProperty("--bg-hover", bgHover);
  root.style.setProperty("--bg-active-tab", isLight ? "#ffffff" : bgApp);
  root.style.setProperty("--border-subtle", borderSubtle);
  root.style.setProperty("--border-strong", borderStrong);
  root.style.setProperty("--text-primary", omarchyTheme.foreground);
  root.style.setProperty("--text-secondary", textSecondary);
  root.style.setProperty("--text-muted", textMuted);
  root.style.setProperty("--accent", omarchyTheme.accent);
  root.style.setProperty(
    "--accent-soft",
    hexWithAlpha(omarchyTheme.accent, 0.18, "rgba(124, 140, 248, 0.18)"),
  );
  root.style.setProperty("--accent-contrast", contrastTextForHex(omarchyTheme.accent));
  root.style.setProperty("--saving-dot", omarchyTheme.yellow);
  root.style.setProperty("--danger", omarchyTheme.red);
  root.style.setProperty(
    "--danger-soft",
    hexWithAlpha(omarchyTheme.red, 0.16, "rgba(248, 113, 113, 0.16)"),
  );
  root.style.setProperty("--warning", omarchyTheme.yellow);
  root.style.setProperty(
    "--warning-soft",
    hexWithAlpha(omarchyTheme.yellow, 0.16, "rgba(251, 191, 36, 0.16)"),
  );
  root.style.setProperty("--backdrop", isLight ? "rgba(15, 20, 30, 0.42)" : "rgba(4, 6, 10, 0.72)");
  root.style.setProperty(
    "--shadow-modal",
    isLight ? "0 20px 50px rgba(15, 23, 42, 0.22)" : "0 20px 50px rgba(0, 0, 0, 0.6)",
  );
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: createDefaultAppSettings(),
  omarchyTheme: null,
  hydrated: false,
  saving: false,
  modalOpen: false,
  activeSection: "appearance",

  hydrate: async (client) => {
    const [loaded, omarchyTheme] = await Promise.all([
      client.loadSettings(),
      client.readOmarchyTheme ? client.readOmarchyTheme().catch(() => null) : Promise.resolve(null),
    ]);
    applyThemeToDocument(loaded.theme, omarchyTheme);
    set({ settings: loaded, omarchyTheme, hydrated: true });
  },

  refreshOmarchyTheme: async (client) => {
    const omarchyTheme = client.readOmarchyTheme
      ? await client.readOmarchyTheme().catch(() => null)
      : null;
    set({ omarchyTheme });
    const currentTheme = get().settings.theme;
    if (currentTheme === "omarchy") {
      applyThemeToDocument(currentTheme, omarchyTheme);
    }
    return omarchyTheme;
  },

  setTheme: async (theme, client) => {
    if (theme === "omarchy") {
      await get().refreshOmarchyTheme(client);
    }
    await get().updateSettings({ theme }, client);
  },

  updateSettings: async (partial, client) => {
    const previousSettings = get().settings;
    const omarchyTheme = get().omarchyTheme;
    const nextSettings: AppSettings = {
      ...previousSettings,
      ...partial,
    };
    applyThemeToDocument(nextSettings.theme, omarchyTheme);
    set({ settings: nextSettings, saving: true });
    try {
      await client.saveSettings(nextSettings);
    } catch (error) {
      applyThemeToDocument(previousSettings.theme, omarchyTheme);
      set({ settings: previousSettings });
      throw error;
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
    applyThemeToDocument(defaults.theme, null);
    set({
      settings: defaults,
      omarchyTheme: null,
      hydrated: false,
      saving: false,
      modalOpen: false,
      activeSection: "appearance",
    });
  },
}));

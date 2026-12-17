import { invoke } from "@tauri-apps/api/core";
import {
  type AppSettings,
  type OmarchyThemePalette,
  createDefaultAppSettings,
  normalizeAppSettings,
} from "../../domain/settings";

export interface SettingsClient {
  loadSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;
  readOmarchyTheme?(): Promise<OmarchyThemePalette | null>;
}

export class TauriSettingsClient implements SettingsClient {
  async loadSettings(): Promise<AppSettings> {
    const raw = await invoke<unknown>("load_settings");
    return normalizeAppSettings(raw);
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    await invoke("save_settings", { settings });
  }

  async readOmarchyTheme(): Promise<OmarchyThemePalette | null> {
    try {
      const raw = await invoke<OmarchyThemePalette | null>("read_omarchy_theme");
      return raw ?? null;
    } catch {
      return null;
    }
  }
}

export class InMemorySettingsClient implements SettingsClient {
  private current: AppSettings;
  private omarchyTheme: OmarchyThemePalette | null;

  constructor(initial?: Partial<AppSettings>, omarchyTheme: OmarchyThemePalette | null = null) {
    this.current = normalizeAppSettings({
      ...createDefaultAppSettings(),
      ...initial,
    });
    this.omarchyTheme = omarchyTheme;
  }

  async loadSettings(): Promise<AppSettings> {
    return structuredClone(this.current);
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    this.current = structuredClone(normalizeAppSettings(settings));
  }

  async readOmarchyTheme(): Promise<OmarchyThemePalette | null> {
    return this.omarchyTheme ? structuredClone(this.omarchyTheme) : null;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function createDefaultSettingsClient(): SettingsClient {
  return isTauriRuntime() ? new TauriSettingsClient() : new InMemorySettingsClient();
}

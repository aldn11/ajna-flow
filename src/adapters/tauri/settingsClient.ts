import { invoke } from "@tauri-apps/api/core";
import {
  type AppSettings,
  createDefaultAppSettings,
  normalizeAppSettings,
} from "../../domain/settings";

export interface SettingsClient {
  loadSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;
}

export class TauriSettingsClient implements SettingsClient {
  async loadSettings(): Promise<AppSettings> {
    const raw = await invoke<unknown>("load_settings");
    return normalizeAppSettings(raw);
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    await invoke("save_settings", { settings });
  }
}

export class InMemorySettingsClient implements SettingsClient {
  private current: AppSettings;

  constructor(initial?: Partial<AppSettings>) {
    this.current = normalizeAppSettings({
      ...createDefaultAppSettings(),
      ...initial,
    });
  }

  async loadSettings(): Promise<AppSettings> {
    return structuredClone(this.current);
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    this.current = structuredClone(normalizeAppSettings(settings));
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function createDefaultSettingsClient(): SettingsClient {
  return isTauriRuntime() ? new TauriSettingsClient() : new InMemorySettingsClient();
}

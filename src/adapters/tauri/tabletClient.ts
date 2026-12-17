import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./settingsClient";

export interface TabletProfile {
  deviceId: string;
  name: string;
  vendor: string;
  stylusName: string | null;
  stylusButtonCount: number;
  padButtonCount: number;
  supportsPressure: boolean;
  supportsTilt: boolean;
  detectedVia: string;
}

export interface TabletClient {
  detectTablets(): Promise<TabletProfile[]>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeTabletProfile(raw: unknown): TabletProfile | null {
  if (!isRecord(raw)) {
    return null;
  }
  const deviceId = typeof raw["deviceId"] === "string" ? raw["deviceId"] : "";
  const name = typeof raw["name"] === "string" ? raw["name"] : "";
  if (deviceId.length === 0 || name.length === 0) {
    return null;
  }
  const vendor = typeof raw["vendor"] === "string" ? raw["vendor"] : "Unknown";
  const stylusName = typeof raw["stylusName"] === "string" ? raw["stylusName"] : null;
  const stylusButtonCount =
    typeof raw["stylusButtonCount"] === "number" && Number.isFinite(raw["stylusButtonCount"])
      ? Math.max(0, Math.floor(raw["stylusButtonCount"]))
      : 0;
  const padButtonCount =
    typeof raw["padButtonCount"] === "number" && Number.isFinite(raw["padButtonCount"])
      ? Math.max(0, Math.floor(raw["padButtonCount"]))
      : 0;
  const supportsPressure =
    typeof raw["supportsPressure"] === "boolean" ? raw["supportsPressure"] : true;
  const supportsTilt = typeof raw["supportsTilt"] === "boolean" ? raw["supportsTilt"] : false;
  const detectedVia = typeof raw["detectedVia"] === "string" ? raw["detectedVia"] : "libwacom";

  return {
    deviceId,
    name,
    vendor,
    stylusName,
    stylusButtonCount,
    padButtonCount,
    supportsPressure,
    supportsTilt,
    detectedVia,
  };
}

export class TauriTabletClient implements TabletClient {
  async detectTablets(): Promise<TabletProfile[]> {
    const raw = await invoke<unknown>("detect_tablets");
    if (!Array.isArray(raw)) {
      return [];
    }
    const profiles: TabletProfile[] = [];
    for (const entry of raw) {
      const normalized = normalizeTabletProfile(entry);
      if (normalized) {
        profiles.push(normalized);
      }
    }
    return profiles;
  }
}

export class InMemoryTabletClient implements TabletClient {
  private profiles: TabletProfile[];

  constructor(initialProfiles: readonly TabletProfile[] = []) {
    this.profiles = initialProfiles.map((profile) => ({ ...profile }));
  }

  setProfiles(nextProfiles: readonly TabletProfile[]): void {
    this.profiles = nextProfiles.map((profile) => ({ ...profile }));
  }

  async detectTablets(): Promise<TabletProfile[]> {
    return this.profiles.map((profile) => ({ ...profile }));
  }
}

export function createDefaultTabletClient(): TabletClient {
  return isTauriRuntime() ? new TauriTabletClient() : new InMemoryTabletClient();
}

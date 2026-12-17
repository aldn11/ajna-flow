import { create } from "zustand";
import { type TabletClient, type TabletProfile } from "../../adapters/tauri/tabletClient";

export interface TabletState {
  profiles: TabletProfile[];
  scanning: boolean;
  scanned: boolean;
  lastError: string | null;
  detect: (client: TabletClient) => Promise<TabletProfile[]>;
  rescan: (client: TabletClient) => Promise<TabletProfile[]>;
  reset: () => void;
}

export const useTabletStore = create<TabletState>((set) => ({
  profiles: [],
  scanning: false,
  scanned: false,
  lastError: null,

  detect: async (client) => {
    set({ scanning: true, lastError: null });
    try {
      const profiles = await client.detectTablets();
      set({ profiles, scanning: false, scanned: true, lastError: null });
      return profiles;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to detect drawing tablets.";
      set({ profiles: [], scanning: false, scanned: true, lastError: message });
      return [];
    }
  },

  rescan: async (client) => {
    set({ scanning: true, lastError: null });
    try {
      const profiles = await client.detectTablets();
      set({ profiles, scanning: false, scanned: true, lastError: null });
      return profiles;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to rescan drawing tablets.";
      set({ scanning: false, scanned: true, lastError: message });
      return [];
    }
  },

  reset: () =>
    set({
      profiles: [],
      scanning: false,
      scanned: false,
      lastError: null,
    }),
}));

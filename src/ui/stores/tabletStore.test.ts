import { beforeEach, describe, expect, it } from "vitest";
import { InMemoryTabletClient, type TabletProfile } from "../../adapters/tauri/tabletClient";
import { useTabletStore } from "./tabletStore";

const WACOM_INTUOS_S: TabletProfile = {
  deviceId: "056a:0374",
  name: "Wacom Intuos S",
  vendor: "Wacom",
  stylusName: "Wacom Pen 4K",
  stylusButtonCount: 2,
  padButtonCount: 4,
  supportsPressure: true,
  supportsTilt: false,
  detectedVia: "libwacom",
};

describe("useTabletStore", () => {
  beforeEach(() => {
    useTabletStore.getState().reset();
  });

  it("detects connected tablets on startup and updates on rescan", async () => {
    const client = new InMemoryTabletClient([WACOM_INTUOS_S]);

    const detected = await useTabletStore.getState().detect(client);
    expect(detected).toEqual([WACOM_INTUOS_S]);
    expect(useTabletStore.getState().profiles).toEqual([WACOM_INTUOS_S]);
    expect(useTabletStore.getState().scanned).toBe(true);
    expect(useTabletStore.getState().scanning).toBe(false);
    expect(useTabletStore.getState().lastError).toBeNull();

    // Unplug tablet and rescan
    client.setProfiles([]);
    const rescanned = await useTabletStore.getState().rescan(client);
    expect(rescanned).toEqual([]);
    expect(useTabletStore.getState().profiles).toEqual([]);
  });

  it("degrades gracefully without throwing when detection fails", async () => {
    const failingClient = {
      detectTablets: async () => {
        throw new Error("libwacom unavailable");
      },
    };

    const detected = await useTabletStore.getState().detect(failingClient);
    expect(detected).toEqual([]);
    expect(useTabletStore.getState().profiles).toEqual([]);
    expect(useTabletStore.getState().scanned).toBe(true);
    expect(useTabletStore.getState().lastError).toBe("libwacom unavailable");
  });
});

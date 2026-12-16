import { describe, expect, it } from "vitest";
import { createDefaultAppSettings, normalizeAppSettings } from "./settings";

describe("settings domain normalization", () => {
  it("defaults to dark theme with null activeVaultPath", () => {
    const defaults = createDefaultAppSettings();
    expect(defaults.theme).toBe("dark");
    expect(defaults.activeVaultPath).toBeNull();
    expect(defaults.inkPresets.defaultSmoothing).toBe(0.65);
    expect(defaults.inkPresets.colorSwatches.length).toBeGreaterThanOrEqual(6);
  });

  it("falls back to defaults on non-object or corrupt inputs", () => {
    expect(normalizeAppSettings(null)).toEqual(createDefaultAppSettings());
    expect(normalizeAppSettings("corrupt")).toEqual(createDefaultAppSettings());
    expect(normalizeAppSettings({ theme: "sepia", activeVaultPath: "" })).toEqual(
      createDefaultAppSettings(),
    );
  });

  it("clamps smoothing and preserves valid theme, shortcuts, and tablet bindings", () => {
    const normalized = normalizeAppSettings({
      activeVaultPath: "/home/user/Vault",
      theme: "light",
      inkPresets: {
        colorSwatches: ["#ffffff", "#000000"],
        defaultSmoothing: 4.2,
      },
      shortcuts: { "edit.undo": "Ctrl+Z", ignored: 123 },
      tabletBindings: {
        "056a:0374": {
          "2": { kind: "action", actionId: "tool.eraser" },
          "5": { kind: "shortcut", chord: "Ctrl+Z" },
          bad: { kind: "unknown" },
        },
      },
    });

    expect(normalized.activeVaultPath).toBe("/home/user/Vault");
    expect(normalized.theme).toBe("light");
    expect(normalized.inkPresets.defaultSmoothing).toBe(1);
    expect(normalized.inkPresets.colorSwatches).toEqual(["#ffffff", "#000000"]);
    expect(normalized.shortcuts).toEqual({ "edit.undo": "Ctrl+Z" });
    expect(normalized.tabletBindings).toEqual({
      "056a:0374": {
        "2": { kind: "action", actionId: "tool.eraser" },
        "5": { kind: "shortcut", chord: "Ctrl+Z" },
      },
    });
  });
});

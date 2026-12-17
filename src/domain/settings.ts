export type ThemeMode =
  "dark" | "light" | "omarchy" | "matrix" | "sakura" | "dracula" | "nord" | "gruvbox";

export const THEME_MODES: readonly ThemeMode[] = [
  "dark",
  "light",
  "omarchy",
  "matrix",
  "sakura",
  "dracula",
  "nord",
  "gruvbox",
];

export interface OmarchyThemePalette {
  name: string;
  mode: "dark" | "light";
  background: string;
  darkBackground: string;
  lighterBackground: string;
  foreground: string;
  muted: string;
  accent: string;
  selection: string;
  red: string;
  yellow: string;
}

export function getThemeSurfaceTone(
  theme: ThemeMode,
  omarchyTheme?: OmarchyThemePalette | null,
): "dark" | "light" {
  if (theme === "light" || theme === "sakura") {
    return "light";
  }
  if (theme === "omarchy") {
    return omarchyTheme?.mode === "light" ? "light" : "dark";
  }
  return "dark";
}

export interface InkPresets {
  colorSwatches: string[];
  defaultSmoothing: number;
}

export type TabletButtonBinding =
  { kind: "action"; actionId: string } | { kind: "shortcut"; chord: string };

export type TabletDeviceBindings = Record<string, TabletButtonBinding>;

export interface AppSettings {
  activeVaultPath: string | null;
  theme: ThemeMode;
  inkPresets: InkPresets;
  shortcuts: Record<string, string>;
  tabletBindings: Record<string, TabletDeviceBindings>;
}

export const DEFAULT_COLOR_SWATCHES: readonly string[] = [
  "#e6e8ec",
  "#111317",
  "#60a5fa",
  "#f87171",
  "#34d399",
  "#fbbf24",
];

export const DEFAULT_SMOOTHING = 0.65;

export function createDefaultAppSettings(): AppSettings {
  return {
    activeVaultPath: null,
    theme: "dark",
    inkPresets: {
      colorSwatches: [...DEFAULT_COLOR_SWATCHES],
      defaultSmoothing: DEFAULT_SMOOTHING,
    },
    shortcuts: {},
    tabletBindings: {},
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === "string" && (THEME_MODES as readonly string[]).includes(value);
}

function parseInkPresets(value: unknown): InkPresets {
  const defaults = createDefaultAppSettings().inkPresets;
  if (!isRecord(value)) {
    return defaults;
  }

  const rawSwatches = value["colorSwatches"];
  const colorSwatches =
    Array.isArray(rawSwatches) &&
    rawSwatches.every((item): item is string => typeof item === "string")
      ? [...rawSwatches]
      : defaults.colorSwatches;

  const rawSmoothing = value["defaultSmoothing"];
  const defaultSmoothing =
    typeof rawSmoothing === "number" && Number.isFinite(rawSmoothing)
      ? Math.min(1, Math.max(0, rawSmoothing))
      : defaults.defaultSmoothing;

  return { colorSwatches, defaultSmoothing };
}

function parseShortcuts(value: unknown): Record<string, string> {
  if (!isRecord(value)) {
    return {};
  }

  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") {
      result[key] = entry;
    }
  }
  return result;
}

function parseTabletButtonBinding(value: unknown): TabletButtonBinding | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value["kind"] === "action" && typeof value["actionId"] === "string") {
    return { kind: "action", actionId: value["actionId"] };
  }
  if (value["kind"] === "shortcut" && typeof value["chord"] === "string") {
    return { kind: "shortcut", chord: value["chord"] };
  }
  return null;
}

function parseTabletBindings(value: unknown): Record<string, TabletDeviceBindings> {
  if (!isRecord(value)) {
    return {};
  }

  const result: Record<string, TabletDeviceBindings> = {};
  for (const [deviceId, deviceMap] of Object.entries(value)) {
    if (!isRecord(deviceMap)) {
      continue;
    }
    const bindings: TabletDeviceBindings = {};
    for (const [buttonCode, rawBinding] of Object.entries(deviceMap)) {
      const parsed = parseTabletButtonBinding(rawBinding);
      if (parsed) {
        bindings[buttonCode] = parsed;
      }
    }
    result[deviceId] = bindings;
  }
  return result;
}

export function normalizeAppSettings(raw: unknown): AppSettings {
  const defaults = createDefaultAppSettings();
  if (!isRecord(raw)) {
    return defaults;
  }

  const rawVaultPath = raw["activeVaultPath"];
  const activeVaultPath =
    typeof rawVaultPath === "string" && rawVaultPath.length > 0 ? rawVaultPath : null;

  const theme = isThemeMode(raw["theme"]) ? raw["theme"] : defaults.theme;

  return {
    activeVaultPath,
    theme,
    inkPresets: parseInkPresets(raw["inkPresets"]),
    shortcuts: parseShortcuts(raw["shortcuts"]),
    tabletBindings: parseTabletBindings(raw["tabletBindings"]),
  };
}

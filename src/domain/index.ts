export const SCHEMA_VERSION = 1 as const;

export type DocumentKind = "canvas" | "notebook";

export interface EntityMetadata {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export function bundleExtensionForKind(kind: DocumentKind): ".ajna-canvas" | ".ajna-notebook" {
  return kind === "canvas" ? ".ajna-canvas" : ".ajna-notebook";
}

export {
  DEFAULT_COLOR_SWATCHES,
  DEFAULT_SMOOTHING,
  createDefaultAppSettings,
  isThemeMode,
  normalizeAppSettings,
  type AppSettings,
  type InkPresets,
  type TabletButtonBinding,
  type TabletDeviceBindings,
  type ThemeMode,
} from "./settings";

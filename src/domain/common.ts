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

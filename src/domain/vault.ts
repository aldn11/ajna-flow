import {
  type DocumentKind,
  type EntityMetadata,
  SCHEMA_VERSION,
  bundleExtensionForKind,
} from "./common";
import type { CanvasCard } from "./canvas/cards";
import type { Connector } from "./canvas/connectors";
import type { Stroke } from "./ink-engine/types";
import type { Page } from "./notebook/pages";

export type VaultErrorCode =
  | "NO_ACTIVE_VAULT"
  | "INVALID_PATH"
  | "INVALID_NAME"
  | "ALREADY_EXISTS"
  | "NOT_FOUND"
  | "NOT_A_FOLDER"
  | "NOT_A_DOCUMENT_BUNDLE"
  | "CANNOT_MOVE_INTO_SELF"
  | "UNSUPPORTED_SCHEMA_VERSION"
  | "INVALID_DOCUMENT"
  | "IO_ERROR"
  | "SERIALIZE_FAILED"
  | "LOCK_POISONED";

export interface VaultErrorPayload {
  code: VaultErrorCode;
  message: string;
}

export interface VaultFolderEntry {
  kind: "folder";
  name: string;
  relPath: string;
  children: VaultTreeEntry[];
}

export interface VaultDocumentEntry {
  kind: "document";
  id: string;
  name: string;
  relPath: string;
  documentKind: DocumentKind;
  createdAt: string;
  updatedAt: string;
  cover?: NotebookCover;
}

export type VaultTreeEntry = VaultFolderEntry | VaultDocumentEntry;

export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

export type NotebookCover =
  | { kind: "preset"; presetId: string }
  | { kind: "image"; assetId: string; assetRelPath?: string };

export type PaperPattern = "blank" | "lined" | "grid" | "dotted";
export type PageSize = "a4" | "letter";
export type PageOrientation = "portrait" | "landscape";
export type PaperColor = "white" | "cream" | "dark";

export interface PaperTemplate {
  pattern: PaperPattern;
  size: PageSize;
  orientation: PageOrientation;
  paperColor: PaperColor;
}

export interface CanvasDocument extends EntityMetadata {
  schemaVersion: number;
  kind: "canvas";
  title: string;
  viewport: CanvasViewport;
  cards: CanvasCard[];
  connectors: Connector[];
  strokes: Stroke[];
}

export interface NotebookDocument extends EntityMetadata {
  schemaVersion: number;
  kind: "notebook";
  title: string;
  cover: NotebookCover;
  defaultTemplate: PaperTemplate;
  pages: Page[];
}

export type DocumentPayload = CanvasDocument | NotebookDocument;

export interface CreateDocumentRequest {
  parentRelPath: string;
  name: string;
  kind: DocumentKind;
  cover?: NotebookCover;
  defaultTemplate?: PaperTemplate;
}

export type AssetImportSource =
  { kind: "bytes"; data: number[] } | { kind: "filePath"; sourcePath: string };

export interface ImportAssetRequest {
  originalName: string;
  mimeType: string;
  source: AssetImportSource;
}

export interface AssetDescriptor {
  id: string;
  relativePath: string;
  mimeType: string;
  originalName: string;
  byteSize: number;
  createdAt: string;
}

export interface PdfPageAnnotations {
  strokes: Record<string, unknown>[];
  blocks: Record<string, unknown>[];
}

export interface PdfAnnotationOverlay extends EntityMetadata {
  schemaVersion: number;
  assetId: string;
  pages: Record<string, PdfPageAnnotations>;
}

export const DEFAULT_NOTEBOOK_COVER: NotebookCover = {
  kind: "preset",
  presetId: "slate-minimal",
};

export const DEFAULT_PAPER_TEMPLATE: PaperTemplate = {
  pattern: "lined",
  size: "a4",
  orientation: "portrait",
  paperColor: "white",
};

export function createEmptyCanvasDocument(
  id: string,
  title: string,
  timestamp: string,
): CanvasDocument {
  return {
    schemaVersion: SCHEMA_VERSION,
    kind: "canvas",
    id,
    title,
    createdAt: timestamp,
    updatedAt: timestamp,
    viewport: { x: 0, y: 0, zoom: 1 },
    cards: [],
    connectors: [],
    strokes: [],
  };
}

export function createEmptyNotebookDocument(
  id: string,
  title: string,
  timestamp: string,
  cover: NotebookCover = DEFAULT_NOTEBOOK_COVER,
  defaultTemplate: PaperTemplate = DEFAULT_PAPER_TEMPLATE,
): NotebookDocument {
  return {
    schemaVersion: SCHEMA_VERSION,
    kind: "notebook",
    id,
    title,
    createdAt: timestamp,
    updatedAt: timestamp,
    cover: structuredClone(cover),
    defaultTemplate: { ...defaultTemplate },
    pages: [],
  };
}

export function createEmptyPdfAnnotationOverlay(
  id: string,
  assetId: string,
  timestamp: string,
): PdfAnnotationOverlay {
  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    assetId,
    createdAt: timestamp,
    updatedAt: timestamp,
    pages: {},
  };
}

export function bundleDirName(name: string, kind: DocumentKind): string {
  return `${name}${bundleExtensionForKind(kind)}`;
}

export function isVaultErrorPayload(value: unknown): value is VaultErrorPayload {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    typeof value.code === "string" &&
    "message" in value &&
    typeof value.message === "string"
  );
}

/**
 * Filters a Vault tree by case-insensitive substring match on Folder and Document names,
 * preserving parent Folder branches for any matching descendant.
 */
export function filterVaultTree(
  entries: readonly VaultTreeEntry[],
  query: string,
): VaultTreeEntry[] {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) {
    return [...entries];
  }

  const result: VaultTreeEntry[] = [];
  for (const entry of entries) {
    const selfMatches = entry.name.toLowerCase().includes(normalized);
    if (entry.kind === "document") {
      if (selfMatches) {
        result.push(entry);
      }
      continue;
    }

    const matchingChildren = filterVaultTree(entry.children, normalized);
    if (selfMatches) {
      result.push({
        ...entry,
        children: matchingChildren.length > 0 ? matchingChildren : entry.children,
      });
    } else if (matchingChildren.length > 0) {
      result.push({
        ...entry,
        children: matchingChildren,
      });
    }
  }

  return result;
}

export function collectFolderRelPaths(entries: readonly VaultTreeEntry[]): string[] {
  const paths: string[] = [];
  for (const entry of entries) {
    if (entry.kind === "folder") {
      paths.push(entry.relPath);
      paths.push(...collectFolderRelPaths(entry.children));
    }
  }
  return paths;
}

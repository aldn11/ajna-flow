import {
  type EntityMetadata,
  generateUuidV7,
} from "../common";
import {
  type TextFontSizePreset,
  sanitizeCardHtml,
} from "../canvas/cards";
import {
  type Stroke,
  parseStoredStrokes,
} from "../ink-engine/types";
import {
  DEFAULT_PAPER_TEMPLATE,
  type PageOrientation,
  type PageSize,
  type PaperColor,
  type PaperPattern,
  type PaperTemplate,
} from "../vault";

/**
 * Logical page dimensions at 96 DPI base (Spec 04 §3):
 * - A4 Portrait: 794 x 1123
 * - Letter Portrait: 816 x 1056
 */
export const PAGE_BASE_DIMENSIONS: Record<PageSize, { width: number; height: number }> = {
  a4: { width: 794, height: 1123 },
  letter: { width: 816, height: 1056 },
};

export interface PageDimensions {
  width: number;
  height: number;
}

export interface NotebookCoverPreset {
  id: string;
  label: string;
  primaryColor: string;
  accentColor: string;
  textColor: string;
}

export const NOTEBOOK_COVER_PRESETS: readonly NotebookCoverPreset[] = [
  {
    id: "slate-minimal",
    label: "Slate",
    primaryColor: "#334155",
    accentColor: "#64748b",
    textColor: "#f8fafc",
  },
  {
    id: "indigo-dusk",
    label: "Indigo",
    primaryColor: "#3730a3",
    accentColor: "#6366f1",
    textColor: "#eef2ff",
  },
  {
    id: "forest-sage",
    label: "Forest",
    primaryColor: "#14532d",
    accentColor: "#22c55e",
    textColor: "#f0fdf4",
  },
  {
    id: "terracotta-clay",
    label: "Terracotta",
    primaryColor: "#9a3412",
    accentColor: "#ea580c",
    textColor: "#fff7ed",
  },
  {
    id: "sand-linen",
    label: "Sand",
    primaryColor: "#d6c7a9",
    accentColor: "#a68a5b",
    textColor: "#292524",
  },
  {
    id: "obsidian-ink",
    label: "Obsidian",
    primaryColor: "#18181b",
    accentColor: "#52525b",
    textColor: "#fafafa",
  },
];

const FALLBACK_COVER_PRESET: NotebookCoverPreset = {
  id: "slate-minimal",
  label: "Slate",
  primaryColor: "#334155",
  accentColor: "#64748b",
  textColor: "#f8fafc",
};

export function getCoverPresetById(presetId: string): NotebookCoverPreset {
  return (
    NOTEBOOK_COVER_PRESETS.find((preset) => preset.id === presetId) ?? FALLBACK_COVER_PRESET
  );
}

export interface PaperColorPalette {
  background: string;
  lineColor: string;
  marginLineColor: string;
  dotColor: string;
  textColor: string;
  surfaceTone: "light" | "dark";
}

export const PAPER_COLOR_PALETTES: Record<PaperColor, PaperColorPalette> = {
  white: {
    background: "#ffffff",
    lineColor: "rgba(100, 116, 139, 0.24)",
    marginLineColor: "rgba(239, 68, 68, 0.28)",
    dotColor: "rgba(100, 116, 139, 0.36)",
    textColor: "#1e293b",
    surfaceTone: "light",
  },
  cream: {
    background: "#faf6ec",
    lineColor: "rgba(146, 125, 92, 0.25)",
    marginLineColor: "rgba(217, 119, 6, 0.26)",
    dotColor: "rgba(146, 125, 92, 0.38)",
    textColor: "#292524",
    surfaceTone: "light",
  },
  dark: {
    background: "#1c2026",
    lineColor: "rgba(148, 163, 184, 0.18)",
    marginLineColor: "rgba(248, 113, 113, 0.22)",
    dotColor: "rgba(148, 163, 184, 0.28)",
    textColor: "#e2e8f0",
    surfaceTone: "dark",
  },
};

export type PageBackground =
  | { kind: "template"; template: PaperTemplate }
  | {
      kind: "pdf";
      assetId: string;
      assetRelPath?: string;
      pdfPageNumber: number;
      width: number;
      height: number;
    };

export interface BasePageBlock extends EntityMetadata {
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
}

export interface TextPageBlock extends BasePageBlock {
  kind: "text";
  html: string;
  fontSize: TextFontSizePreset;
}

export interface ImagePageBlock extends BasePageBlock {
  kind: "image";
  assetId: string;
  assetRelPath: string;
  originalName: string;
  naturalWidth: number;
  naturalHeight: number;
}

export type PageBlock = TextPageBlock | ImagePageBlock;

export interface Page extends EntityMetadata {
  background: PageBackground;
  strokes: Stroke[];
  blocks: PageBlock[];
}

export const MIN_PAGE_BLOCK_WIDTH = 100;
export const MIN_PAGE_BLOCK_HEIGHT = 48;

export function getTemplateDimensions(template: PaperTemplate): PageDimensions {
  const base = PAGE_BASE_DIMENSIONS[template.size];
  if (template.orientation === "landscape") {
    return { width: base.height, height: base.width };
  }
  return { width: base.width, height: base.height };
}

export function getPageDimensions(page: Page): PageDimensions {
  if (page.background.kind === "pdf") {
    return {
      width: Math.max(100, Math.round(page.background.width)),
      height: Math.max(100, Math.round(page.background.height)),
    };
  }
  return getTemplateDimensions(page.background.template);
}

export function createTemplatePage(
  template: PaperTemplate = DEFAULT_PAPER_TEMPLATE,
  id: string = generateUuidV7(),
  timestamp: string = new Date().toISOString(),
): Page {
  return {
    id,
    createdAt: timestamp,
    updatedAt: timestamp,
    background: {
      kind: "template",
      template: { ...template },
    },
    strokes: [],
    blocks: [],
  };
}

export interface CreatePdfPageInput {
  assetId: string;
  assetRelPath?: string;
  pdfPageNumber: number;
  width: number;
  height: number;
  id?: string;
  timestamp?: string;
}

export function createPdfPage(input: CreatePdfPageInput): Page {
  const timestamp = input.timestamp ?? new Date().toISOString();
  return {
    id: input.id ?? generateUuidV7(),
    createdAt: timestamp,
    updatedAt: timestamp,
    background: {
      kind: "pdf",
      assetId: input.assetId,
      ...(input.assetRelPath !== undefined ? { assetRelPath: input.assetRelPath } : {}),
      pdfPageNumber: input.pdfPageNumber,
      width: Math.max(100, Math.round(input.width)),
      height: Math.max(100, Math.round(input.height)),
    },
    strokes: [],
    blocks: [],
  };
}

export function addPage(
  pages: readonly Page[],
  newPage: Page,
  insertAtIndex?: number,
): Page[] {
  if (insertAtIndex === undefined || insertAtIndex >= pages.length) {
    return [...pages, newPage];
  }
  const clamped = Math.max(0, Math.min(pages.length, insertAtIndex));
  return [...pages.slice(0, clamped), newPage, ...pages.slice(clamped)];
}

export function duplicatePage(
  pages: readonly Page[],
  pageId: string,
  timestamp: string = new Date().toISOString(),
): Page[] {
  const index = pages.findIndex((page) => page.id === pageId);
  if (index === -1) {
    return [...pages];
  }
  const source = pages[index];
  if (!source) {
    return [...pages];
  }

  const clonedStrokes: Stroke[] = source.strokes.map((stroke) => ({
    ...stroke,
    id: generateUuidV7(),
    createdAt: timestamp,
    updatedAt: timestamp,
    points: stroke.points.map((pt) => ({ ...pt })),
  }));

  const clonedBlocks: PageBlock[] = source.blocks.map((block) => ({
    ...block,
    id: generateUuidV7(),
    createdAt: timestamp,
    updatedAt: timestamp,
  }));

  const duplicated: Page = {
    id: generateUuidV7(),
    createdAt: timestamp,
    updatedAt: timestamp,
    background:
      source.background.kind === "template"
        ? { kind: "template", template: { ...source.background.template } }
        : { ...source.background },
    strokes: clonedStrokes,
    blocks: clonedBlocks,
  };

  return addPage(pages, duplicated, index + 1);
}

export function reorderPage(
  pages: readonly Page[],
  fromIndex: number,
  toIndex: number,
): Page[] {
  if (
    fromIndex < 0 ||
    fromIndex >= pages.length ||
    toIndex < 0 ||
    toIndex >= pages.length ||
    fromIndex === toIndex
  ) {
    return [...pages];
  }
  const next = [...pages];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) {
    return [...pages];
  }
  next.splice(toIndex, 0, moved);
  return next;
}

export function deletePage(pages: readonly Page[], pageId: string): Page[] {
  return pages.filter((page) => page.id !== pageId);
}

export function updatePageTemplate(
  pages: readonly Page[],
  pageId: string,
  template: PaperTemplate,
  timestamp: string = new Date().toISOString(),
): Page[] {
  return pages.map((page) => {
    if (page.id !== pageId || page.background.kind !== "template") {
      return page;
    }
    return {
      ...page,
      updatedAt: timestamp,
      background: {
        kind: "template",
        template: { ...template },
      },
    };
  });
}

export function updatePageStrokes(
  pages: readonly Page[],
  pageId: string,
  strokes: Stroke[],
  timestamp: string = new Date().toISOString(),
): Page[] {
  return pages.map((page) =>
    page.id === pageId
      ? {
          ...page,
          updatedAt: timestamp,
          strokes,
        }
      : page,
  );
}

export function nextBlockZIndex(blocks: readonly PageBlock[]): number {
  let maxZ = 0;
  for (const block of blocks) {
    if (block.zIndex > maxZ) {
      maxZ = block.zIndex;
    }
  }
  return maxZ + 1;
}

export interface CreateTextPageBlockInput {
  x: number;
  y: number;
  width?: number;
  height?: number;
  html?: string;
  fontSize?: TextFontSizePreset;
  zIndex?: number;
  id?: string;
  timestamp?: string;
}

export function createTextPageBlock(input: CreateTextPageBlockInput): TextPageBlock {
  const timestamp = input.timestamp ?? new Date().toISOString();
  return {
    id: input.id ?? generateUuidV7(),
    kind: "text",
    x: input.x,
    y: input.y,
    width: Math.max(MIN_PAGE_BLOCK_WIDTH, input.width ?? 240),
    height: Math.max(MIN_PAGE_BLOCK_HEIGHT, input.height ?? 110),
    zIndex: input.zIndex ?? 1,
    html: sanitizeCardHtml(input.html ?? ""),
    fontSize: input.fontSize ?? "md",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export interface CreateImagePageBlockInput {
  x: number;
  y: number;
  assetId: string;
  assetRelPath: string;
  originalName: string;
  naturalWidth: number;
  naturalHeight: number;
  width?: number;
  height?: number;
  zIndex?: number;
  id?: string;
  timestamp?: string;
}

export function createImagePageBlock(input: CreateImagePageBlockInput): ImagePageBlock {
  const timestamp = input.timestamp ?? new Date().toISOString();
  const safeNatW = Math.max(1, input.naturalWidth);
  const safeNatH = Math.max(1, input.naturalHeight);
  const maxWidth = 360;
  const scale = safeNatW > maxWidth ? maxWidth / safeNatW : 1;
  const width = Math.max(MIN_PAGE_BLOCK_WIDTH, Math.round(input.width ?? safeNatW * scale));
  const height = Math.max(MIN_PAGE_BLOCK_HEIGHT, Math.round(input.height ?? safeNatH * scale));

  return {
    id: input.id ?? generateUuidV7(),
    kind: "image",
    x: input.x,
    y: input.y,
    width,
    height,
    zIndex: input.zIndex ?? 1,
    assetId: input.assetId,
    assetRelPath: input.assetRelPath,
    originalName: input.originalName,
    naturalWidth: safeNatW,
    naturalHeight: safeNatH,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function addPageBlock(
  pages: readonly Page[],
  pageId: string,
  block: PageBlock,
  timestamp: string = new Date().toISOString(),
): Page[] {
  return pages.map((page) =>
    page.id === pageId
      ? {
          ...page,
          updatedAt: timestamp,
          blocks: [...page.blocks, block],
        }
      : page,
  );
}

export function updatePageBlock(
  pages: readonly Page[],
  pageId: string,
  blockId: string,
  updater: (block: PageBlock) => PageBlock,
  timestamp: string = new Date().toISOString(),
): Page[] {
  return pages.map((page) => {
    if (page.id !== pageId) {
      return page;
    }
    return {
      ...page,
      updatedAt: timestamp,
      blocks: page.blocks.map((block) =>
        block.id === blockId ? { ...updater(block), updatedAt: timestamp } : block,
      ),
    };
  });
}

export function removePageBlock(
  pages: readonly Page[],
  pageId: string,
  blockId: string,
  timestamp: string = new Date().toISOString(),
): Page[] {
  return pages.map((page) =>
    page.id === pageId
      ? {
          ...page,
          updatedAt: timestamp,
          blocks: page.blocks.filter((block) => block.id !== blockId),
        }
      : page,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPaperPattern(value: unknown): value is PaperPattern {
  return value === "blank" || value === "lined" || value === "grid" || value === "dotted";
}

function isPageSize(value: unknown): value is PageSize {
  return value === "a4" || value === "letter";
}

function isPageOrientation(value: unknown): value is PageOrientation {
  return value === "portrait" || value === "landscape";
}

function isPaperColor(value: unknown): value is PaperColor {
  return value === "white" || value === "cream" || value === "dark";
}

function isTextFontSizePreset(value: unknown): value is TextFontSizePreset {
  return value === "sm" || value === "md" || value === "lg";
}

export function parsePaperTemplate(raw: unknown): PaperTemplate {
  if (!isRecord(raw)) {
    return { ...DEFAULT_PAPER_TEMPLATE };
  }
  return {
    pattern: isPaperPattern(raw.pattern) ? raw.pattern : DEFAULT_PAPER_TEMPLATE.pattern,
    size: isPageSize(raw.size) ? raw.size : DEFAULT_PAPER_TEMPLATE.size,
    orientation: isPageOrientation(raw.orientation)
      ? raw.orientation
      : DEFAULT_PAPER_TEMPLATE.orientation,
    paperColor: isPaperColor(raw.paperColor) ? raw.paperColor : DEFAULT_PAPER_TEMPLATE.paperColor,
  };
}

export function parseStoredPageBlocks(raw: unknown): PageBlock[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: PageBlock[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.kind !== "string") {
      continue;
    }
    const x = typeof item.x === "number" && Number.isFinite(item.x) ? item.x : 40;
    const y = typeof item.y === "number" && Number.isFinite(item.y) ? item.y : 40;
    const width =
      typeof item.width === "number" && Number.isFinite(item.width)
        ? Math.max(MIN_PAGE_BLOCK_WIDTH, item.width)
        : 240;
    const height =
      typeof item.height === "number" && Number.isFinite(item.height)
        ? Math.max(MIN_PAGE_BLOCK_HEIGHT, item.height)
        : 110;
    const zIndex =
      typeof item.zIndex === "number" && Number.isFinite(item.zIndex) ? item.zIndex : result.length + 1;
    const createdAt = typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString();
    const updatedAt = typeof item.updatedAt === "string" ? item.updatedAt : createdAt;

    if (item.kind === "text") {
      result.push({
        id: item.id,
        kind: "text",
        x,
        y,
        width,
        height,
        zIndex,
        html: typeof item.html === "string" ? sanitizeCardHtml(item.html) : "",
        fontSize: isTextFontSizePreset(item.fontSize) ? item.fontSize : "md",
        createdAt,
        updatedAt,
      });
    } else if (
      item.kind === "image" &&
      typeof item.assetId === "string" &&
      typeof item.assetRelPath === "string"
    ) {
      result.push({
        id: item.id,
        kind: "image",
        x,
        y,
        width,
        height,
        zIndex,
        assetId: item.assetId,
        assetRelPath: item.assetRelPath,
        originalName: typeof item.originalName === "string" ? item.originalName : "image",
        naturalWidth:
          typeof item.naturalWidth === "number" && Number.isFinite(item.naturalWidth)
            ? Math.max(1, item.naturalWidth)
            : width,
        naturalHeight:
          typeof item.naturalHeight === "number" && Number.isFinite(item.naturalHeight)
            ? Math.max(1, item.naturalHeight)
            : height,
        createdAt,
        updatedAt,
      });
    }
  }
  return result;
}

export function parseStoredPages(
  raw: unknown,
  fallbackTemplate: PaperTemplate = DEFAULT_PAPER_TEMPLATE,
): Page[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: Page[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.id !== "string") {
      continue;
    }
    const createdAt = typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString();
    const updatedAt = typeof item.updatedAt === "string" ? item.updatedAt : createdAt;

    let background: PageBackground = { kind: "template", template: { ...fallbackTemplate } };
    if (isRecord(item.background)) {
      if (item.background.kind === "template") {
        background = {
          kind: "template",
          template: parsePaperTemplate(item.background.template),
        };
      } else if (
        item.background.kind === "pdf" &&
        typeof item.background.assetId === "string" &&
        typeof item.background.pdfPageNumber === "number"
      ) {
        background = {
          kind: "pdf",
          assetId: item.background.assetId,
          ...(typeof item.background.assetRelPath === "string"
            ? { assetRelPath: item.background.assetRelPath }
            : {}),
          pdfPageNumber: Math.max(1, Math.floor(item.background.pdfPageNumber)),
          width:
            typeof item.background.width === "number" && Number.isFinite(item.background.width)
              ? Math.max(100, item.background.width)
              : PAGE_BASE_DIMENSIONS.a4.width,
          height:
            typeof item.background.height === "number" && Number.isFinite(item.background.height)
              ? Math.max(100, item.background.height)
              : PAGE_BASE_DIMENSIONS.a4.height,
        };
      }
    }

    result.push({
      id: item.id,
      createdAt,
      updatedAt,
      background,
      strokes: parseStoredStrokes(Array.isArray(item.strokes) ? item.strokes : []),
      blocks: parseStoredPageBlocks(item.blocks),
    });
  }
  return result;
}

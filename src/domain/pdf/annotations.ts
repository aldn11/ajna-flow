import {
  SCHEMA_VERSION,
  generateUuidV7,
} from "../common";
import {
  type Stroke,
  parseStoredStrokes,
} from "../ink-engine/types";
import {
  PAGE_BASE_DIMENSIONS,
  type Page,
  type PageBlock,
  createPdfPage,
  parseStoredPageBlocks,
} from "../notebook/pages";
import {
  type PdfAnnotationOverlay,
  type PdfPageAnnotations,
} from "../vault";

export interface TypedPdfPageAnnotations {
  strokes: Stroke[];
  blocks: PageBlock[];
}

export interface PdfPageSizeSpec {
  pageNumber: number;
  width: number;
  height: number;
}

/**
 * Parses a persisted PdfAnnotationOverlay into a typed map keyed by 1-based PDF page number.
 */
export function parsePdfAnnotationOverlay(
  overlay: PdfAnnotationOverlay,
): Record<number, TypedPdfPageAnnotations> {
  const result: Record<number, TypedPdfPageAnnotations> = {};
  for (const [key, value] of Object.entries(overlay.pages)) {
    const pageNumber = Number.parseInt(key, 10);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) {
      continue;
    }
    const strokes = parseStoredStrokes(Array.isArray(value.strokes) ? value.strokes : []);
    const blocks = parseStoredPageBlocks(value.blocks);
    if (strokes.length > 0 || blocks.length > 0) {
      result[pageNumber] = { strokes, blocks };
    }
  }
  return result;
}

/**
 * Serializes typed per-page annotations back into a schemaVersion 1 PdfAnnotationOverlay.
 * Omits empty pages to keep the JSON overlay compact and deterministic.
 */
export function serializePdfAnnotationOverlay(
  base: PdfAnnotationOverlay,
  pagesMap: Record<number, TypedPdfPageAnnotations>,
  timestamp: string = new Date().toISOString(),
): PdfAnnotationOverlay {
  const serializedPages: Record<string, PdfPageAnnotations> = {};
  const sortedNumbers = Object.keys(pagesMap)
    .map((k) => Number.parseInt(k, 10))
    .filter((n) => Number.isInteger(n) && n >= 1)
    .sort((a, b) => a - b);

  for (const pageNumber of sortedNumbers) {
    const entry = pagesMap[pageNumber];
    if (!entry) continue;
    if (entry.strokes.length === 0 && entry.blocks.length === 0) {
      continue;
    }
    serializedPages[String(pageNumber)] = {
      strokes: entry.strokes as unknown as Record<string, unknown>[],
      blocks: entry.blocks as unknown as Record<string, unknown>[],
    };
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    id: base.id || generateUuidV7(),
    assetId: base.assetId,
    createdAt: base.createdAt || timestamp,
    updatedAt: timestamp,
    pages: serializedPages,
  };
}

/**
 * Generates ordered Page entries for a PDF document (used by both PinnedPdfView and
 * Import PDF as Notebook).
 */
export function createPdfNotebookPages(
  assetId: string,
  assetRelPath: string,
  pageSpecs: readonly PdfPageSizeSpec[],
  timestamp: string = new Date().toISOString(),
): Page[] {
  const specs: readonly PdfPageSizeSpec[] =
    pageSpecs.length > 0
      ? pageSpecs
      : [
          {
            pageNumber: 1,
            width: PAGE_BASE_DIMENSIONS.a4.width,
            height: PAGE_BASE_DIMENSIONS.a4.height,
          },
        ];

  return specs.map((spec) =>
    createPdfPage({
      assetId,
      assetRelPath,
      pdfPageNumber: spec.pageNumber,
      width: spec.width,
      height: spec.height,
      timestamp,
    }),
  );
}

/**
 * Hydrates a PinnedPdfView's Page[] state by combining PDF page specs with any saved overlay.
 */
export function buildPagesFromPdfOverlay(
  assetId: string,
  assetRelPath: string,
  pageSpecs: readonly PdfPageSizeSpec[],
  overlay: PdfAnnotationOverlay,
): Page[] {
  const parsedMap = parsePdfAnnotationOverlay(overlay);
  const basePages = createPdfNotebookPages(assetId, assetRelPath, pageSpecs, overlay.createdAt);

  return basePages.map((page) => {
    const pageNum = page.background.kind === "pdf" ? page.background.pdfPageNumber : 1;
    const saved = parsedMap[pageNum];
    if (!saved) {
      return page;
    }
    return {
      ...page,
      strokes: saved.strokes,
      blocks: saved.blocks,
    };
  });
}

/**
 * Extracts per-page strokes and blocks from a PinnedPdfView's Page[] state for non-destructive save.
 */
export function extractOverlayMapFromPages(
  pages: readonly Page[],
): Record<number, TypedPdfPageAnnotations> {
  const map: Record<number, TypedPdfPageAnnotations> = {};
  for (const page of pages) {
    if (page.background.kind !== "pdf") {
      continue;
    }
    if (page.strokes.length === 0 && page.blocks.length === 0) {
      continue;
    }
    map[page.background.pdfPageNumber] = {
      strokes: page.strokes,
      blocks: page.blocks,
    };
  }
  return map;
}

import { PAGE_BASE_DIMENSIONS, type PdfPageSizeSpec } from "../../domain";

export interface PdfRenderTask {
  promise: Promise<void>;
  cancel: () => void;
}

export interface PdfDocumentHandle {
  readonly numPages: number;
  getPageSpecs(): Promise<PdfPageSizeSpec[]>;
  renderPageToCanvas(pageNumber: number, canvas: HTMLCanvasElement, scale: number): PdfRenderTask;
  destroy(): Promise<void>;
}

export type PdfSource = { kind: "url"; url: string } | { kind: "bytes"; data: Uint8Array };
export type PdfLoaderFn = (source: PdfSource) => Promise<PdfDocumentHandle>;

let workerConfigured = false;
let customPdfLoader: PdfLoaderFn | null = null;

/**
 * Allows tests to inject a deterministic stub PDF loader without mutating production code.
 */
export function setPdfLoaderOverride(loader: PdfLoaderFn | null): void {
  customPdfLoader = loader;
}

const PDF_POINTS_TO_CSS_PX = 96 / 72;
const MAX_PDF_CANVAS_PIXEL_DIM = 2048;
const FAST_SPEC_PAGE_THRESHOLD = 12;

async function loadWithPdfJs(source: PdfSource): Promise<PdfDocumentHandle> {
  const pdfjs = await import("pdfjs-dist");
  if (!workerConfigured) {
    try {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
    } catch {
      // Headless/jsdom environments may not support import.meta.url worker resolution.
    }
    workerConfigured = true;
  }

  const loadingTask =
    source.kind === "url"
      ? pdfjs.getDocument({ url: source.url })
      : pdfjs.getDocument({ data: source.data.slice() });

  const pdfDoc = await loadingTask.promise;
  let cachedSpecs: PdfPageSizeSpec[] | null = null;

  return {
    numPages: pdfDoc.numPages,

    async getPageSpecs(): Promise<PdfPageSizeSpec[]> {
      if (cachedSpecs) {
        return cachedSpecs;
      }
      const specs: PdfPageSizeSpec[] = [];
      if (pdfDoc.numPages > FAST_SPEC_PAGE_THRESHOLD) {
        // Large PDFs (50-500+ pages): inspect page 1 once instead of parsing every page tree upfront,
        // preventing massive memory spikes and UI freezes on open.
        const firstPage = await pdfDoc.getPage(1);
        let baseW = PAGE_BASE_DIMENSIONS.a4.width;
        let baseH = PAGE_BASE_DIMENSIONS.a4.height;
        try {
          const viewport = firstPage.getViewport({ scale: PDF_POINTS_TO_CSS_PX });
          baseW = Math.max(100, Math.round(viewport.width));
          baseH = Math.max(100, Math.round(viewport.height));
        } finally {
          firstPage.cleanup();
        }
        for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber += 1) {
          specs.push({ pageNumber, width: baseW, height: baseH });
        }
      } else {
        for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber += 1) {
          const page = await pdfDoc.getPage(pageNumber);
          try {
            const viewport = page.getViewport({ scale: PDF_POINTS_TO_CSS_PX });
            specs.push({
              pageNumber,
              width: Math.max(100, Math.round(viewport.width)),
              height: Math.max(100, Math.round(viewport.height)),
            });
          } finally {
            page.cleanup();
          }
        }
      }
      cachedSpecs = specs;
      return specs;
    },

    renderPageToCanvas(
      pageNumber: number,
      canvas: HTMLCanvasElement,
      scale: number,
    ): PdfRenderTask {
      let cancelled = false;
      let activeRenderTask: { cancel: () => void; promise: Promise<void> } | null = null;

      const promise = (async () => {
        if (cancelled) return;
        const page = await pdfDoc.getPage(pageNumber);
        try {
          if (cancelled) return;
          const rawViewport = page.getViewport({ scale: PDF_POINTS_TO_CSS_PX * scale });
          const maxRawDim = Math.max(rawViewport.width, rawViewport.height, 1);
          const clampFactor =
            maxRawDim > MAX_PDF_CANVAS_PIXEL_DIM ? MAX_PDF_CANVAS_PIXEL_DIM / maxRawDim : 1;
          const viewport =
            clampFactor < 1
              ? page.getViewport({ scale: PDF_POINTS_TO_CSS_PX * scale * clampFactor })
              : rawViewport;
          const pixelW = Math.max(1, Math.round(viewport.width));
          const pixelH = Math.max(1, Math.round(viewport.height));
          canvas.width = pixelW;
          canvas.height = pixelH;
          const ctx = canvas.getContext("2d");
          if (!ctx || cancelled) return;
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          const task = page.render({ canvasContext: ctx, viewport, canvas });
          activeRenderTask = task;
          try {
            await task.promise;
          } catch (err) {
            if (!cancelled) {
              throw err;
            }
          }
        } finally {
          page.cleanup();
        }
      })();

      return {
        promise,
        cancel: () => {
          cancelled = true;
          try {
            activeRenderTask?.cancel();
          } catch {
            // Ignore cancellation race
          }
        },
      };
    },

    async destroy(): Promise<void> {
      try {
        await loadingTask.destroy();
      } catch {
        // Ignore teardown errors
      }
    },
  };
}

export async function loadPdfDocument(source: PdfSource): Promise<PdfDocumentHandle> {
  if (customPdfLoader) {
    return customPdfLoader(source);
  }
  return loadWithPdfJs(source);
}

/**
 * Inspects raw PDF bytes to extract page count and per-page 96-DPI dimensions.
 * Falls back gracefully to a single A4 page if bytes cannot be parsed (e.g., stub data in tests).
 */
export async function inspectPdfBytes(bytes: Uint8Array): Promise<PdfPageSizeSpec[]> {
  try {
    const handle = await loadPdfDocument({ kind: "bytes", data: bytes });
    try {
      return await handle.getPageSpecs();
    } finally {
      await handle.destroy();
    }
  } catch {
    return [
      {
        pageNumber: 1,
        width: PAGE_BASE_DIMENSIONS.a4.width,
        height: PAGE_BASE_DIMENSIONS.a4.height,
      },
    ];
  }
}

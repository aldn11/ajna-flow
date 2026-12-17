import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { type SettingsClient } from "../../adapters/tauri/settingsClient";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import {
  PAGE_BASE_DIMENSIONS,
  type Page,
  type PageBlock,
  type PdfAnnotationOverlay,
  type PdfPageSizeSpec,
  type Stroke,
  addPageBlock,
  buildPagesFromPdfOverlay,
  canRedo,
  canUndo,
  createEmptyPdfAnnotationOverlay,
  extractOverlayMapFromPages,
  generateUuidV7,
  removePageBlock,
  serializePdfAnnotationOverlay,
  updatePageBlock,
  updatePageStrokes,
} from "../../domain";
import { InkToolbar } from "../../ui/ink/InkToolbar";
import { buildActiveToolConfig, useInkToolStore } from "../../ui/stores/inkToolStore";
import { useNotebookHistoryStore } from "../../ui/stores/notebookHistoryStore";
import { useSettingsStore } from "../../ui/stores/settingsStore";
import { useTabsStore } from "../../ui/stores/tabsStore";
import { formatVaultError, useVaultStore } from "../../ui/stores/vaultStore";
import { useAssetUrl } from "../canvas/useAssetUrl";
import { useRegisterShortcutHandlers } from "../input/useShortcutDispatcher";
import { NotebookView } from "../notebook/NotebookView";
import { type PdfDocumentHandle, loadPdfDocument } from "./pdfEngine";
import { PdfPageRenderer } from "./PdfPageRenderer";

export interface PinnedPdfViewProps {
  tabId: string;
  bundleRelPath: string;
  assetId: string;
  assetRelPath: string;
  pageCountHint?: number;
  vaultClient: VaultClient;
  settingsClient: SettingsClient;
}

/**
 * In-app annotatable PDF tab opened from a Canvas PdfPinCard.
 * Loads/saves annotations non-destructively via VaultClient.loadPdfAnnotations / savePdfAnnotations
 * without ever modifying the source .pdf file.
 */
export function PinnedPdfView({
  tabId,
  bundleRelPath,
  assetId,
  assetRelPath,
  pageCountHint,
  vaultClient,
  settingsClient,
}: PinnedPdfViewProps) {
  const modalOpen = useSettingsStore((s) => s.modalOpen);
  const autoSaveDelayMs = useVaultStore((s) => s.autoSaveDelayMs);
  const setTabSaveStatus = useTabsStore((s) => s.setTabSaveStatus);

  const activeTool = useInkToolStore((s) => s.activeTool);
  const eraserMode = useInkToolStore((s) => s.eraserMode);
  const highlighterStraightLine = useInkToolStore((s) => s.highlighterStraightLine);
  const toolSettings = useInkToolStore((s) => s.toolSettings);
  const setActiveTool = useInkToolStore((s) => s.setActiveTool);

  const toolConfig = useMemo(
    () => buildActiveToolConfig(activeTool, eraserMode, highlighterStraightLine, toolSettings),
    [activeTool, eraserMode, highlighterStraightLine, toolSettings],
  );

  const history = useNotebookHistoryStore((s) => s.stacks[tabId]);
  const ensureDocument = useNotebookHistoryStore((s) => s.ensureDocument);
  const commitHistory = useNotebookHistoryStore((s) => s.commit);
  const undoHistoryStore = useNotebookHistoryStore((s) => s.undo);
  const redoHistoryStore = useNotebookHistoryStore((s) => s.redo);

  const { srcUrl, loadError } = useAssetUrl(vaultClient, bundleRelPath, assetRelPath);
  const [pdfDoc, setPdfDoc] = useState<PdfDocumentHandle | null>(null);
  const [loadedPages, setLoadedPages] = useState<Page[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);

  const baseOverlayRef = useRef<PdfAnnotationOverlay>(
    createEmptyPdfAnnotationOverlay(generateUuidV7(), assetId, new Date().toISOString()),
  );
  const annotationsReadOnlyRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestPagesRef = useRef<Page[] | null>(null);

  useEffect(() => {
    setActiveTool("pen");
  }, [tabId, setActiveTool]);

  // Load PDF document and non-destructive annotation overlay once asset URL is resolved (or errored)
  useEffect(() => {
    if (!srcUrl && !loadError) {
      return;
    }
    let cancelled = false;
    let activeHandle: PdfDocumentHandle | null = null;
    setLoading(true);
    setRecoveryNotice(null);
    annotationsReadOnlyRef.current = false;

    void (async () => {
      const warnings: string[] = [];
      let annotationsLoadFailed = false;

      const overlayPromise = vaultClient
        .loadPdfAnnotations(bundleRelPath, assetId)
        .catch((err: unknown) => {
          annotationsLoadFailed = true;
          warnings.push(
            `Saved PDF annotations could not be loaded (${formatVaultError(err, "corrupt annotation data")}). Opened in read-only annotation mode so existing data on disk is not overwritten.`,
          );
          return createEmptyPdfAnnotationOverlay(
            generateUuidV7(),
            assetId,
            new Date().toISOString(),
          );
        });

      const handlePromise = srcUrl
        ? loadPdfDocument({ kind: "url", url: srcUrl }).catch((err: unknown) => {
            warnings.push(
              `PDF file could not be rendered (${formatVaultError(err, "missing or unreadable PDF Asset")}).`,
            );
            return null;
          })
        : Promise.resolve(null);

      if (loadError) {
        warnings.push("The source PDF Asset is missing from this Document Bundle.");
      }

      const [overlay, handle] = await Promise.all([overlayPromise, handlePromise]);

      if (cancelled) {
        if (handle) void handle.destroy();
        return;
      }

      activeHandle = handle;
      annotationsReadOnlyRef.current = annotationsLoadFailed;
      baseOverlayRef.current = overlay;
      setPdfDoc(handle);

      const fallbackCount = Math.max(1, pageCountHint ?? 1);
      const fallbackSpecs = (): PdfPageSizeSpec[] =>
        Array.from({ length: fallbackCount }, (_, idx) => ({
          pageNumber: idx + 1,
          width: PAGE_BASE_DIMENSIONS.a4.width,
          height: PAGE_BASE_DIMENSIONS.a4.height,
        }));

      let specs: PdfPageSizeSpec[];
      if (handle) {
        try {
          specs = await handle.getPageSpecs();
        } catch (err: unknown) {
          warnings.push(
            `PDF page dimensions could not be read (${formatVaultError(err, "corrupt PDF metadata")}).`,
          );
          specs = fallbackSpecs();
        }
      } else {
        specs = fallbackSpecs();
      }

      if (cancelled) return;

      setRecoveryNotice(warnings.length > 0 ? warnings.join(" ") : null);

      const hydrated = buildPagesFromPdfOverlay(assetId, assetRelPath, specs, overlay);
      setLoadedPages(hydrated);
      setActivePageId(hydrated[0]?.id ?? null);
      ensureDocument(tabId, hydrated);
      setLoading(false);
    })();

    return () => {
      cancelled = true;
      if (activeHandle) {
        void activeHandle.destroy();
      }
    };
  }, [
    tabId,
    bundleRelPath,
    assetId,
    assetRelPath,
    pageCountHint,
    srcUrl,
    loadError,
    vaultClient,
    ensureDocument,
  ]);

  const flushOverlayNow = useCallback(
    async (pagesToSave: Page[]) => {
      if (annotationsReadOnlyRef.current) {
        return;
      }
      const map = extractOverlayMapFromPages(pagesToSave);
      const serialized = serializePdfAnnotationOverlay(baseOverlayRef.current, map);
      baseOverlayRef.current = serialized;
      setTabSaveStatus(tabId, "saving");
      try {
        await vaultClient.savePdfAnnotations(bundleRelPath, assetId, serialized);
        setTabSaveStatus(tabId, "saved");
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to save PDF annotations.";
        setTabSaveStatus(tabId, "error", message);
      }
    },
    [tabId, bundleRelPath, assetId, vaultClient, setTabSaveStatus],
  );

  const scheduleOverlaySave = useCallback(
    (nextPages: Page[]) => {
      if (annotationsReadOnlyRef.current) {
        return;
      }
      latestPagesRef.current = nextPages;
      setTabSaveStatus(tabId, "saving");
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        const snapshot = latestPagesRef.current;
        latestPagesRef.current = null;
        if (snapshot) {
          void flushOverlayNow(snapshot);
        }
      }, autoSaveDelayMs);
    },
    [tabId, autoSaveDelayMs, setTabSaveStatus, flushOverlayNow],
  );

  // Flush pending overlay save on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (latestPagesRef.current) {
        const snapshot = latestPagesRef.current;
        latestPagesRef.current = null;
        void flushOverlayNow(snapshot);
      }
    };
  }, [flushOverlayNow]);

  const pages = history?.present ?? loadedPages;
  const undoAvailable = history ? canUndo(history) : false;
  const redoAvailable = history ? canRedo(history) : false;

  const commitNextPages = useCallback(
    (updater: (current: Page[]) => Page[]) => {
      ensureDocument(tabId, loadedPages);
      const next = commitHistory(tabId, updater);
      scheduleOverlaySave(next);
    },
    [tabId, loadedPages, ensureDocument, commitHistory, scheduleOverlaySave],
  );

  const handleUpdatePageStrokes = useCallback(
    (pageId: string, nextStrokes: Stroke[]) => {
      commitNextPages((curr) => updatePageStrokes(curr, pageId, nextStrokes));
    },
    [commitNextPages],
  );

  const handleAddPageBlock = useCallback(
    (pageId: string, block: PageBlock) => {
      commitNextPages((curr) => addPageBlock(curr, pageId, block));
    },
    [commitNextPages],
  );

  const handleUpdatePageBlock = useCallback(
    (pageId: string, blockId: string, updater: (block: PageBlock) => PageBlock) => {
      commitNextPages((curr) => updatePageBlock(curr, pageId, blockId, updater));
    },
    [commitNextPages],
  );

  const handleRemovePageBlock = useCallback(
    (pageId: string, blockId: string) => {
      commitNextPages((curr) => removePageBlock(curr, pageId, blockId));
    },
    [commitNextPages],
  );

  const handleUndo = useCallback(() => {
    const prev = undoHistoryStore(tabId);
    if (prev !== null) {
      scheduleOverlaySave(prev);
    }
  }, [tabId, undoHistoryStore, scheduleOverlaySave]);

  const handleRedo = useCallback(() => {
    const next = redoHistoryStore(tabId);
    if (next !== null) {
      scheduleOverlaySave(next);
    }
  }, [tabId, redoHistoryStore, scheduleOverlaySave]);

  useRegisterShortcutHandlers(
    {
      undo: handleUndo,
      redo: handleRedo,
    },
    !modalOpen,
  );

  const renderPdfBackground = useCallback(
    (page: Page, width: number, height: number, zoom: number) => {
      const pageNumber = page.background.kind === "pdf" ? page.background.pdfPageNumber : 1;
      return (
        <PdfPageRenderer
          pdfDocument={pdfDoc}
          pageNumber={pageNumber}
          width={width}
          height={height}
          zoom={zoom}
        />
      );
    },
    [pdfDoc],
  );

  return (
    <div className="ink-document-host notebook-document-host" data-testid="pinned-pdf-view">
      <div className="ink-toolbar-anchor">
        <InkToolbar
          canUndo={undoAvailable}
          canRedo={redoAvailable}
          onUndo={handleUndo}
          onRedo={handleRedo}
          settingsClient={settingsClient}
        />
      </div>

      {recoveryNotice && (
        <div className="save-error-banner" role="alert" data-testid="pinned-pdf-recovery-banner">
          <AlertCircle size={15} aria-hidden="true" />
          <span className="save-error-banner-text">{recoveryNotice}</span>
        </div>
      )}

      <div className="notebook-body">
        {loading && pages.length === 0 ? (
          <div className="surface-placeholder">
            <p>Loading PDF...</p>
          </div>
        ) : (
          <NotebookView
            bundleRelPath={bundleRelPath}
            vaultClient={vaultClient}
            pages={pages}
            activePageId={activePageId}
            toolConfig={toolConfig}
            onActivePageChange={setActivePageId}
            onUpdatePageStrokes={handleUpdatePageStrokes}
            onUpdatePageTemplate={() => {
              // Pinned PDF pages have fixed PDF backgrounds.
            }}
            onAddPageBlock={handleAddPageBlock}
            onUpdatePageBlock={handleUpdatePageBlock}
            onRemovePageBlock={handleRemovePageBlock}
            onRequestSelectTool={() => setActiveTool("select")}
            renderPdfBackground={renderPdfBackground}
          />
        )}
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from "react";
import { type SettingsClient } from "../../adapters/tauri/settingsClient";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import {
  DEFAULT_PAPER_TEMPLATE,
  type Page,
  type PageBlock,
  type PaperTemplate,
  type Stroke,
  addPage,
  addPageBlock,
  canRedo,
  canUndo,
  createTemplatePage,
  deletePage,
  duplicatePage,
  parseStoredPages,
  removePageBlock,
  reorderPage,
  updatePageBlock,
  updatePageStrokes,
  updatePageTemplate,
} from "../../domain";
import { NotebookView, isEditableTarget } from "../../renderer";
import { type PdfDocumentHandle, loadPdfDocument } from "../../renderer/pdf/pdfEngine";
import { PdfPageRenderer } from "../../renderer/pdf/PdfPageRenderer";
import { InkToolbar } from "../ink/InkToolbar";
import { buildActiveToolConfig, useInkToolStore } from "../stores/inkToolStore";
import { useNotebookHistoryStore } from "../stores/notebookHistoryStore";
import { useSettingsStore } from "../stores/settingsStore";
import { useVaultStore } from "../stores/vaultStore";
import { ThumbnailSidebar } from "./ThumbnailSidebar";

export interface NotebookDocumentHostProps {
  documentId: string;
  vaultClient: VaultClient;
  settingsClient: SettingsClient;
}

export function NotebookDocumentHost({
  documentId,
  vaultClient,
  settingsClient,
}: NotebookDocumentHostProps) {
  const openDocRecord = useVaultStore((s) => s.openDocuments[documentId]);
  const mutateDocument = useVaultStore((s) => s.mutateDocument);
  const modalOpen = useSettingsStore((s) => s.modalOpen);

  const activeTool = useInkToolStore((s) => s.activeTool);
  const eraserMode = useInkToolStore((s) => s.eraserMode);
  const highlighterStraightLine = useInkToolStore((s) => s.highlighterStraightLine);
  const toolSettings = useInkToolStore((s) => s.toolSettings);
  const setActiveTool = useInkToolStore((s) => s.setActiveTool);

  const toolConfig = useMemo(
    () => buildActiveToolConfig(activeTool, eraserMode, highlighterStraightLine, toolSettings),
    [activeTool, eraserMode, highlighterStraightLine, toolSettings],
  );

  const history = useNotebookHistoryStore((s) => s.stacks[documentId]);
  const ensureDocument = useNotebookHistoryStore((s) => s.ensureDocument);
  const commitHistory = useNotebookHistoryStore((s) => s.commit);
  const undoHistoryStore = useNotebookHistoryStore((s) => s.undo);
  const redoHistoryStore = useNotebookHistoryStore((s) => s.redo);

  const notebookDoc = openDocRecord?.payload.kind === "notebook" ? openDocRecord.payload : null;
  const defaultTemplate = notebookDoc?.defaultTemplate ?? DEFAULT_PAPER_TEMPLATE;
  const rawPages = notebookDoc?.pages;

  const loadedPages = useMemo<Page[]>(() => {
    const parsed = parseStoredPages(rawPages, defaultTemplate);
    if (parsed.length > 0) {
      return parsed;
    }
    return [createTemplatePage(defaultTemplate)];
  }, [rawPages, defaultTemplate]);

  useEffect(() => {
    ensureDocument(documentId, loadedPages);
  }, [documentId, loadedPages, ensureDocument]);

  // Notebooks default to Pen mode for immediate handwriting
  useEffect(() => {
    setActiveTool("pen");
  }, [documentId, setActiveTool]);

  const pages = history?.present ?? loadedPages;
  const undoAvailable = history ? canUndo(history) : false;
  const redoAvailable = history ? canRedo(history) : false;

  const [thumbSidebarOpen, setThumbSidebarOpen] = useState(true);
  const [activePageId, setActivePageId] = useState<string | null>(() => pages[0]?.id ?? null);
  const [scrollRequest, setScrollRequest] = useState<{ pageId: string; nonce: number } | null>(
    null,
  );

  useEffect(() => {
    if (activePageId && pages.some((p) => p.id === activePageId)) {
      return;
    }
    setActivePageId(pages[0]?.id ?? null);
  }, [pages, activePageId]);

  const persistPages = useCallback(
    (nextPages: Page[]) => {
      const record = useVaultStore.getState().openDocuments[documentId];
      if (!record || record.payload.kind !== "notebook") {
        return;
      }
      mutateDocument(
        documentId,
        (doc) => (doc.kind === "notebook" ? { ...doc, pages: nextPages } : doc),
        vaultClient,
      );
    },
    [documentId, mutateDocument, vaultClient],
  );

  const commitNextPages = useCallback(
    (updater: (current: Page[]) => Page[]) => {
      ensureDocument(documentId, loadedPages);
      const nextPages = commitHistory(documentId, updater);
      persistPages(nextPages);
      return nextPages;
    },
    [documentId, loadedPages, ensureDocument, commitHistory, persistPages],
  );

  const handleAddPage = useCallback(
    (template: PaperTemplate) => {
      const newPage = createTemplatePage(template);
      const activeIdx = pages.findIndex((p) => p.id === activePageId);
      const insertIdx = activeIdx >= 0 ? activeIdx + 1 : pages.length;
      commitNextPages((curr) => addPage(curr, newPage, insertIdx));
      setActivePageId(newPage.id);
      setScrollRequest((prev) => ({ pageId: newPage.id, nonce: (prev?.nonce ?? 0) + 1 }));
    },
    [pages, activePageId, commitNextPages],
  );

  const handleDuplicatePage = useCallback(
    (pageId: string) => {
      commitNextPages((curr) => duplicatePage(curr, pageId));
    },
    [commitNextPages],
  );

  const handleDeletePage = useCallback(
    (pageId: string) => {
      commitNextPages((curr) => (curr.length <= 1 ? curr : deletePage(curr, pageId)));
    },
    [commitNextPages],
  );

  const handleReorderPage = useCallback(
    (fromIndex: number, toIndex: number) => {
      commitNextPages((curr) => reorderPage(curr, fromIndex, toIndex));
    },
    [commitNextPages],
  );

  const handleUpdatePageStrokes = useCallback(
    (pageId: string, nextStrokes: Stroke[]) => {
      commitNextPages((curr) => updatePageStrokes(curr, pageId, nextStrokes));
    },
    [commitNextPages],
  );

  const handleUpdatePageTemplate = useCallback(
    (pageId: string, nextTemplate: PaperTemplate) => {
      commitNextPages((curr) => updatePageTemplate(curr, pageId, nextTemplate));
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
    const prev = undoHistoryStore(documentId);
    if (prev !== null) {
      persistPages(prev);
    }
  }, [documentId, undoHistoryStore, persistPages]);

  const handleRedo = useCallback(() => {
    const next = redoHistoryStore(documentId);
    if (next !== null) {
      persistPages(next);
    }
  }, [documentId, redoHistoryStore, persistPages]);

  useEffect(() => {
    if (modalOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      if (isEditableTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
      } else if ((key === "z" && event.shiftKey) || (key === "y" && !event.shiftKey)) {
        event.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [modalOpen, handleUndo, handleRedo]);

  const bundleRelPath = openDocRecord?.bundleRelPath ?? "";

  // Collect unique PDF asset paths referenced by pages in this Notebook and load their PdfDocumentHandles
  const pdfAssetRelPathsKey = useMemo(() => {
    const paths = new Set<string>();
    for (const page of pages) {
      if (page.background.kind === "pdf" && page.background.assetRelPath) {
        paths.add(page.background.assetRelPath);
      }
    }
    return [...paths].sort().join("|");
  }, [pages]);

  const [pdfDocsByPath, setPdfDocsByPath] = useState<Record<string, PdfDocumentHandle>>({});

  useEffect(() => {
    const paths = pdfAssetRelPathsKey ? pdfAssetRelPathsKey.split("|") : [];
    if (paths.length === 0 || !bundleRelPath) {
      setPdfDocsByPath({});
      return;
    }

    let cancelled = false;
    const loadedHandles: PdfDocumentHandle[] = [];

    void (async () => {
      const nextMap: Record<string, PdfDocumentHandle> = {};
      for (const assetRelPath of paths) {
        try {
          const url = await vaultClient.resolveAssetUrl(bundleRelPath, assetRelPath);
          const handle = await loadPdfDocument({ kind: "url", url });
          if (cancelled) {
            void handle.destroy();
            return;
          }
          loadedHandles.push(handle);
          nextMap[assetRelPath] = handle;
        } catch {
          // Fallback placeholder renders if PDF cannot be loaded
        }
      }
      if (!cancelled) {
        setPdfDocsByPath(nextMap);
      }
    })();

    return () => {
      cancelled = true;
      for (const handle of loadedHandles) {
        void handle.destroy();
      }
    };
  }, [bundleRelPath, pdfAssetRelPathsKey, vaultClient]);

  const renderPdfBackground = useCallback(
    (page: Page, width: number, height: number, zoom: number) => {
      if (page.background.kind !== "pdf") return null;
      const doc = page.background.assetRelPath
        ? (pdfDocsByPath[page.background.assetRelPath] ?? null)
        : null;
      return (
        <PdfPageRenderer
          pdfDocument={doc}
          pageNumber={page.background.pdfPageNumber}
          width={width}
          height={height}
          zoom={zoom}
        />
      );
    },
    [pdfDocsByPath],
  );

  return (
    <div className="ink-document-host notebook-document-host">
      <div className="ink-toolbar-anchor">
        <InkToolbar
          canUndo={undoAvailable}
          canRedo={redoAvailable}
          onUndo={handleUndo}
          onRedo={handleRedo}
          settingsClient={settingsClient}
        />
      </div>

      <div className="notebook-body">
        <NotebookView
          bundleRelPath={bundleRelPath}
          vaultClient={vaultClient}
          pages={pages}
          activePageId={activePageId}
          toolConfig={toolConfig}
          onActivePageChange={setActivePageId}
          onUpdatePageStrokes={handleUpdatePageStrokes}
          onUpdatePageTemplate={handleUpdatePageTemplate}
          onAddPageBlock={handleAddPageBlock}
          onUpdatePageBlock={handleUpdatePageBlock}
          onRemovePageBlock={handleRemovePageBlock}
          onRequestSelectTool={() => setActiveTool("select")}
          scrollToPageRequest={scrollRequest}
          renderPdfBackground={renderPdfBackground}
        />

        <ThumbnailSidebar
          open={thumbSidebarOpen}
          pages={pages}
          activePageId={activePageId}
          defaultTemplate={defaultTemplate}
          onToggleOpen={() => setThumbSidebarOpen((prev) => !prev)}
          onSelectPage={(pageId) => {
            setActivePageId(pageId);
            setScrollRequest((prev) => ({ pageId, nonce: (prev?.nonce ?? 0) + 1 }));
          }}
          onAddPage={handleAddPage}
          onDuplicatePage={handleDuplicatePage}
          onDeletePage={handleDeletePage}
          onReorderPage={handleReorderPage}
        />
      </div>
    </div>
  );
}

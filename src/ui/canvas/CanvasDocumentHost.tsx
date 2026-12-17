import { useCallback, useEffect, useMemo, useRef } from "react";
import { type SettingsClient } from "../../adapters/tauri/settingsClient";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import { useAudioPlayerStore } from "../../audio";
import {
  type CanvasCard,
  type CanvasViewport,
  type Connector,
  DEFAULT_CANVAS_VIEWPORT,
  type PdfCard,
  type Stroke,
  canRedo,
  canUndo,
  clampZoom,
  getThemeSurfaceTone,
  normalizeViewport,
  parseStoredCards,
  parseStoredConnectors,
  parseStoredStrokes,
} from "../../domain";
import { CanvasView, useRegisterShortcutHandlers } from "../../renderer";
import { InkToolbar } from "../ink/InkToolbar";
import { type CanvasHistorySnapshot, useCanvasHistoryStore } from "../stores/canvasHistoryStore";
import { useCanvasViewportStore } from "../stores/canvasViewportStore";
import { buildActiveToolConfig, useInkToolStore } from "../stores/inkToolStore";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabsStore } from "../stores/tabsStore";
import { useVaultStore } from "../stores/vaultStore";

const VIEWPORT_SYNC_DEBOUNCE_MS = 350;

export interface CanvasDocumentHostProps {
  documentId: string;
  vaultClient: VaultClient;
  settingsClient: SettingsClient;
}

const EMPTY_SNAPSHOT: CanvasHistorySnapshot = {
  cards: [],
  strokes: [],
  connectors: [],
};

/**
 * Connects InkToolbar, CanvasView, per-document unified Canvas HistoryStack (Cards + Strokes + Connectors),
 * viewport camera persistence, and Vault auto-save for the active Canvas tab.
 */
export function CanvasDocumentHost({
  documentId,
  vaultClient,
  settingsClient,
}: CanvasDocumentHostProps) {
  const openDocRecord = useVaultStore((s) => s.openDocuments[documentId]);
  const activeVaultPath = useVaultStore((s) => s.activeVaultPath) ?? "";
  const mutateDocument = useVaultStore((s) => s.mutateDocument);

  const theme = useSettingsStore((s) => s.settings.theme);
  const omarchyTheme = useSettingsStore((s) => s.omarchyTheme);
  const surfaceTone = getThemeSurfaceTone(theme, omarchyTheme);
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

  const history = useCanvasHistoryStore((s) => s.stacks[documentId]);
  const ensureDocument = useCanvasHistoryStore((s) => s.ensureDocument);
  const commitHistory = useCanvasHistoryStore((s) => s.commit);
  const undoHistoryStore = useCanvasHistoryStore((s) => s.undo);
  const redoHistoryStore = useCanvasHistoryStore((s) => s.redo);

  const liveViewport = useCanvasViewportStore((s) => s.viewports[documentId]);
  const ensureViewport = useCanvasViewportStore((s) => s.ensureViewport);
  const setViewport = useCanvasViewportStore((s) => s.setViewport);
  const viewportSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const canvasDoc = openDocRecord?.payload.kind === "canvas" ? openDocRecord.payload : null;
  const rawCards = canvasDoc?.cards;
  const rawStrokes = canvasDoc?.strokes;
  const rawConnectors = canvasDoc?.connectors;
  const rawViewport = canvasDoc?.viewport;

  const loadedSnapshot = useMemo<CanvasHistorySnapshot>(() => {
    if (rawCards && rawStrokes && rawConnectors) {
      return {
        cards: parseStoredCards(rawCards),
        strokes: parseStoredStrokes(rawStrokes),
        connectors: parseStoredConnectors(rawConnectors),
      };
    }
    return EMPTY_SNAPSHOT;
  }, [rawCards, rawStrokes, rawConnectors]);

  const storedViewport = useMemo<CanvasViewport>(() => {
    if (rawViewport) {
      return normalizeViewport(rawViewport);
    }
    return DEFAULT_CANVAS_VIEWPORT;
  }, [rawViewport]);

  const viewport = liveViewport ?? storedViewport;

  useEffect(() => {
    ensureDocument(documentId, loadedSnapshot);
  }, [documentId, loadedSnapshot, ensureDocument]);

  useEffect(() => {
    ensureViewport(documentId, storedViewport);
  }, [documentId, storedViewport, ensureViewport]);

  // Spec 03 §2: Canvas starts in Select mode so Cards & Connectors are immediately interactive.
  useEffect(() => {
    setActiveTool("select");
  }, [documentId, setActiveTool]);

  useEffect(() => {
    return () => {
      if (viewportSyncTimerRef.current !== null) {
        clearTimeout(viewportSyncTimerRef.current);
        viewportSyncTimerRef.current = null;
      }
    };
  }, [documentId]);

  const currentSnapshot = history?.present ?? loadedSnapshot;
  const undoAvailable = history ? canUndo(history) : false;
  const redoAvailable = history ? canRedo(history) : false;

  const persistSnapshot = useCallback(
    (snapshot: CanvasHistorySnapshot) => {
      const record = useVaultStore.getState().openDocuments[documentId];
      if (!record || record.payload.kind !== "canvas") {
        return;
      }
      mutateDocument(
        documentId,
        (doc) =>
          doc.kind === "canvas"
            ? {
                ...doc,
                cards: snapshot.cards,
                strokes: snapshot.strokes,
                connectors: snapshot.connectors,
              }
            : doc,
        vaultClient,
      );
    },
    [documentId, mutateDocument, vaultClient],
  );

  const commitNextSnapshot = useCallback(
    (updater: (current: CanvasHistorySnapshot) => CanvasHistorySnapshot) => {
      ensureDocument(documentId, loadedSnapshot);
      const next = commitHistory(documentId, updater);
      persistSnapshot(next);
    },
    [documentId, loadedSnapshot, ensureDocument, commitHistory, persistSnapshot],
  );

  const handleViewportChange = useCallback(
    (nextViewport: CanvasViewport) => {
      setViewport(documentId, nextViewport);

      if (viewportSyncTimerRef.current !== null) {
        clearTimeout(viewportSyncTimerRef.current);
      }

      const syncDelay = Math.min(
        VIEWPORT_SYNC_DEBOUNCE_MS,
        useVaultStore.getState().autoSaveDelayMs,
      );
      const persistViewport = () => {
        viewportSyncTimerRef.current = null;
        const latest = useCanvasViewportStore.getState().viewports[documentId];
        if (!latest) return;
        const record = useVaultStore.getState().openDocuments[documentId];
        if (!record || record.payload.kind !== "canvas") {
          return;
        }
        mutateDocument(
          documentId,
          (doc) => (doc.kind === "canvas" ? { ...doc, viewport: latest } : doc),
          vaultClient,
        );
      };

      if (syncDelay <= 0) {
        viewportSyncTimerRef.current = setTimeout(persistViewport, 0);
      } else {
        viewportSyncTimerRef.current = setTimeout(persistViewport, syncDelay);
      }
    },
    [documentId, mutateDocument, setViewport, vaultClient],
  );

  const handleCommitCards = useCallback(
    (nextCards: CanvasCard[]) => {
      commitNextSnapshot((curr) => ({ ...curr, cards: nextCards }));
    },
    [commitNextSnapshot],
  );

  const handleAppendCard = useCallback(
    (card: CanvasCard) => {
      commitNextSnapshot((curr) => ({ ...curr, cards: [...curr.cards, card] }));
    },
    [commitNextSnapshot],
  );

  const handleCommitConnectors = useCallback(
    (nextConnectors: Connector[]) => {
      commitNextSnapshot((curr) => ({ ...curr, connectors: nextConnectors }));
    },
    [commitNextSnapshot],
  );

  const handleCommitCardsAndStrokes = useCallback(
    (nextCards: CanvasCard[], nextStrokes: Stroke[], nextConnectors?: Connector[]) => {
      commitNextSnapshot((curr) => ({
        ...curr,
        cards: nextCards,
        strokes: nextStrokes,
        connectors: nextConnectors ?? curr.connectors,
      }));
    },
    [commitNextSnapshot],
  );

  const handleCommitStroke = useCallback(
    (stroke: Stroke) => {
      commitNextSnapshot((curr) => ({ ...curr, strokes: [...curr.strokes, stroke] }));
    },
    [commitNextSnapshot],
  );

  const handleReplaceStrokes = useCallback(
    (nextStrokes: Stroke[]) => {
      commitNextSnapshot((curr) => ({ ...curr, strokes: nextStrokes }));
    },
    [commitNextSnapshot],
  );

  const handleDeleteSelectedStrokes = useCallback(
    (selectedIds: string[]) => {
      const idSet = new Set(selectedIds);
      commitNextSnapshot((curr) => ({
        ...curr,
        strokes: curr.strokes.filter((s) => !idSet.has(s.id)),
      }));
    },
    [commitNextSnapshot],
  );

  const handleUndo = useCallback(() => {
    const prev = undoHistoryStore(documentId);
    if (prev !== null) {
      const activeTrack = useAudioPlayerStore.getState().track;
      if (
        activeTrack &&
        activeTrack.sourceTabId === documentId &&
        !prev.cards.some((card) => card.id === activeTrack.cardId)
      ) {
        useAudioPlayerStore.getState().stop();
      }
      persistSnapshot(prev);
    }
  }, [documentId, undoHistoryStore, persistSnapshot]);

  const handleRedo = useCallback(() => {
    const next = redoHistoryStore(documentId);
    if (next !== null) {
      persistSnapshot(next);
    }
  }, [documentId, redoHistoryStore, persistSnapshot]);

  const handleRequestSelectTool = useCallback(() => {
    setActiveTool("select");
  }, [setActiveTool]);

  const handleOpenPinnedPdf = useCallback(
    (card: PdfCard) => {
      const record = useVaultStore.getState().openDocuments[documentId];
      const relPath = record?.bundleRelPath ?? "";
      const parentTitle = record?.payload.title ?? "Canvas";
      if (!relPath) return;
      useTabsStore.getState().openTab({
        id: `pinned-pdf:${documentId}:${card.assetId}`,
        kind: "pinned-pdf",
        title: card.originalName,
        documentPath: relPath,
        parentCanvasTitle: parentTitle,
        pinnedPdf: {
          bundleRelPath: relPath,
          assetId: card.assetId,
          assetRelPath: card.assetRelPath,
          ...(card.pageCount !== undefined ? { pageCount: card.pageCount } : {}),
        },
        saveStatus: "saved",
      });
    },
    [documentId],
  );

  const handleZoomIn = useCallback(() => {
    const current = useCanvasViewportStore.getState().viewports[documentId] ?? viewport;
    handleViewportChange({ ...current, zoom: clampZoom(current.zoom * 1.15) });
  }, [documentId, viewport, handleViewportChange]);

  const handleZoomOut = useCallback(() => {
    const current = useCanvasViewportStore.getState().viewports[documentId] ?? viewport;
    handleViewportChange({ ...current, zoom: clampZoom(current.zoom / 1.15) });
  }, [documentId, viewport, handleViewportChange]);

  const handleZoomReset = useCallback(() => {
    const current = useCanvasViewportStore.getState().viewports[documentId] ?? viewport;
    handleViewportChange({ ...current, zoom: 1 });
  }, [documentId, viewport, handleViewportChange]);

  useRegisterShortcutHandlers(
    {
      undo: handleUndo,
      redo: handleRedo,
      zoomIn: handleZoomIn,
      zoomOut: handleZoomOut,
      zoomReset: handleZoomReset,
    },
    !modalOpen,
  );

  const bundleRelPath = openDocRecord?.bundleRelPath ?? "";

  return (
    <div className="ink-document-host">
      <div className="ink-toolbar-anchor">
        <InkToolbar
          canUndo={undoAvailable}
          canRedo={redoAvailable}
          onUndo={handleUndo}
          onRedo={handleRedo}
          settingsClient={settingsClient}
        />
      </div>

      <CanvasView
        documentId={documentId}
        vaultPath={activeVaultPath}
        bundleRelPath={bundleRelPath}
        vaultClient={vaultClient}
        viewport={viewport}
        cards={currentSnapshot.cards}
        connectors={currentSnapshot.connectors}
        strokes={currentSnapshot.strokes}
        toolConfig={toolConfig}
        surfaceTone={surfaceTone}
        onViewportChange={handleViewportChange}
        onCommitCards={handleCommitCards}
        onAppendCard={handleAppendCard}
        onCommitConnectors={handleCommitConnectors}
        onCommitCardsAndStrokes={handleCommitCardsAndStrokes}
        onCommitStroke={handleCommitStroke}
        onCommitErase={handleReplaceStrokes}
        onCommitLassoTransform={handleReplaceStrokes}
        onDeleteSelectedStrokes={handleDeleteSelectedStrokes}
        onRequestSelectTool={handleRequestSelectTool}
        onOpenPinnedPdf={handleOpenPinnedPdf}
      />
    </div>
  );
}

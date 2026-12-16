import { useCallback, useEffect, useMemo } from "react";
import { type SettingsClient } from "../../adapters/tauri/settingsClient";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import {
  type Stroke,
  canRedo,
  canUndo,
  parseStoredStrokes,
} from "../../domain";
import { InkSurface } from "../../renderer";
import { useInkHistoryStore } from "../stores/inkHistoryStore";
import { buildActiveToolConfig, useInkToolStore } from "../stores/inkToolStore";
import { useSettingsStore } from "../stores/settingsStore";
import { useVaultStore } from "../stores/vaultStore";
import { InkToolbar } from "./InkToolbar";

export interface InkDocumentHostProps {
  documentId: string;
  vaultClient: VaultClient;
  settingsClient: SettingsClient;
}

const EMPTY_STROKES: Stroke[] = [];

/**
 * Connects InkToolbar, InkSurface, per-document HistoryStack (Undo/Redo with Ctrl+Z / Ctrl+Shift+Z),
 * and Vault auto-save for the active Document tab.
 */
export function InkDocumentHost({ documentId, vaultClient, settingsClient }: InkDocumentHostProps) {
  const openDocRecord = useVaultStore((s) => s.openDocuments[documentId]);
  const mutateDocument = useVaultStore((s) => s.mutateDocument);

  const theme = useSettingsStore((s) => s.settings.theme);
  const modalOpen = useSettingsStore((s) => s.modalOpen);

  const activeTool = useInkToolStore((s) => s.activeTool);
  const eraserMode = useInkToolStore((s) => s.eraserMode);
  const highlighterStraightLine = useInkToolStore((s) => s.highlighterStraightLine);
  const toolSettings = useInkToolStore((s) => s.toolSettings);

  const toolConfig = useMemo(
    () => buildActiveToolConfig(activeTool, eraserMode, highlighterStraightLine, toolSettings),
    [activeTool, eraserMode, highlighterStraightLine, toolSettings],
  );

  const history = useInkHistoryStore((s) => s.stacks[documentId]);
  const ensureDocument = useInkHistoryStore((s) => s.ensureDocument);
  const commitHistory = useInkHistoryStore((s) => s.commit);
  const undoHistoryStore = useInkHistoryStore((s) => s.undo);
  const redoHistoryStore = useInkHistoryStore((s) => s.redo);

  const loadedStrokes = useMemo(() => {
    const doc = openDocRecord?.payload;
    if (doc?.kind === "canvas") {
      return parseStoredStrokes(doc.strokes);
    }
    return EMPTY_STROKES;
  }, [openDocRecord?.payload]);

  useEffect(() => {
    ensureDocument(documentId, loadedStrokes);
  }, [documentId, loadedStrokes, ensureDocument]);

  const currentStrokes = history?.present ?? loadedStrokes;
  const undoAvailable = history ? canUndo(history) : false;
  const redoAvailable = history ? canRedo(history) : false;

  const persistStrokes = useCallback(
    (nextStrokes: Stroke[]) => {
      const record = useVaultStore.getState().openDocuments[documentId];
      if (!record || record.payload.kind !== "canvas") {
        return;
      }
      mutateDocument(
        documentId,
        (doc) => (doc.kind === "canvas" ? { ...doc, strokes: nextStrokes } : doc),
        vaultClient,
      );
    },
    [documentId, mutateDocument, vaultClient],
  );

  const commitNextStrokes = useCallback(
    (updater: (current: Stroke[]) => Stroke[]) => {
      ensureDocument(documentId, loadedStrokes);
      const nextStrokes = commitHistory(documentId, updater);
      persistStrokes(nextStrokes);
    },
    [documentId, loadedStrokes, ensureDocument, commitHistory, persistStrokes],
  );

  const handleCommitStroke = useCallback(
    (stroke: Stroke) => {
      commitNextStrokes((current) => [...current, stroke]);
    },
    [commitNextStrokes],
  );

  const handleReplaceStrokes = useCallback(
    (nextStrokes: Stroke[]) => {
      commitNextStrokes(() => nextStrokes);
    },
    [commitNextStrokes],
  );

  const handleDeleteSelected = useCallback(
    (selectedIds: string[]) => {
      const idSet = new Set(selectedIds);
      commitNextStrokes((current) => current.filter((s) => !idSet.has(s.id)));
    },
    [commitNextStrokes],
  );

  const handleUndo = useCallback(() => {
    const nextStrokes = undoHistoryStore(documentId);
    if (nextStrokes !== null) {
      persistStrokes(nextStrokes);
    }
  }, [documentId, undoHistoryStore, persistStrokes]);

  const handleRedo = useCallback(() => {
    const nextStrokes = redoHistoryStore(documentId);
    if (nextStrokes !== null) {
      persistStrokes(nextStrokes);
    }
  }, [documentId, redoHistoryStore, persistStrokes]);

  useEffect(() => {
    if (modalOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }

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

      <InkSurface
        strokes={currentStrokes}
        toolConfig={toolConfig}
        surfaceTone={theme}
        onCommitStroke={handleCommitStroke}
        onCommitErase={handleReplaceStrokes}
        onCommitLassoTransform={handleReplaceStrokes}
        onDeleteSelectedStrokes={handleDeleteSelected}
      />
    </div>
  );
}

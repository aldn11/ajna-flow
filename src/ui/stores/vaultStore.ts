import { create } from "zustand";
import { type SettingsClient } from "../../adapters/tauri/settingsClient";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import {
  type CreateDocumentRequest,
  type DocumentPayload,
  type VaultDocumentEntry,
  type VaultTreeEntry,
  isVaultErrorPayload,
} from "../../domain";
import { useAudioPlayerStore } from "../../audio";
import { useCanvasHistoryStore } from "./canvasHistoryStore";
import { useCanvasViewportStore } from "./canvasViewportStore";
import { useInkHistoryStore } from "./inkHistoryStore";
import { useNotebookHistoryStore } from "./notebookHistoryStore";
import { useSettingsStore } from "./settingsStore";
import { useTabsStore } from "./tabsStore";

export const AUTO_SAVE_DEBOUNCE_MS = 500;

export type VaultStatus = "idle" | "loading" | "ready" | "needs-onboarding";

export interface OpenDocumentRecord {
  id: string;
  bundleRelPath: string;
  payload: DocumentPayload;
  dirty: boolean;
}

export interface SaveErrorBanner {
  documentId: string;
  title: string;
  message: string;
}

export interface VaultState {
  status: VaultStatus;
  activeVaultPath: string | null;
  onboardingNotice: string | null;
  tree: VaultTreeEntry[];
  searchQuery: string;
  selectedFolderRelPath: string;
  openDocuments: Record<string, OpenDocumentRecord>;
  saveErrorBanner: SaveErrorBanner | null;
  autoSaveDelayMs: number;

  setSearchQuery: (query: string) => void;
  setSelectedFolderRelPath: (relPath: string) => void;
  setAutoSaveDelayMs: (delayMs: number) => void;
  clearSaveErrorBanner: () => void;

  initializeFromSettings: (
    activeVaultPath: string | null,
    vaultClient: VaultClient,
  ) => Promise<void>;
  openOrCreateVault: (
    path: string,
    createIfMissing: boolean,
    vaultClient: VaultClient,
    settingsClient: SettingsClient,
  ) => Promise<void>;
  refreshTree: (vaultClient: VaultClient) => Promise<void>;

  createFolder: (
    parentRelPath: string,
    name: string,
    vaultClient: VaultClient,
  ) => Promise<VaultTreeEntry>;
  createDocument: (
    request: CreateDocumentRequest,
    vaultClient: VaultClient,
  ) => Promise<VaultDocumentEntry>;
  renameEntry: (
    relPath: string,
    newName: string,
    vaultClient: VaultClient,
  ) => Promise<VaultTreeEntry>;
  moveEntry: (
    relPath: string,
    targetFolderRelPath: string,
    vaultClient: VaultClient,
  ) => Promise<VaultTreeEntry>;
  deleteEntry: (relPath: string, vaultClient: VaultClient) => Promise<void>;

  openDocument: (entry: VaultDocumentEntry, vaultClient: VaultClient) => Promise<void>;
  mutateDocument: (
    documentId: string,
    updater: (current: DocumentPayload) => DocumentPayload,
    vaultClient: VaultClient,
  ) => void;
  flushDocument: (documentId: string, vaultClient: VaultClient) => Promise<boolean>;
  flushAllPendingSaves: (vaultClient: VaultClient) => Promise<boolean>;
  closeDocumentTab: (tabId: string, vaultClient: VaultClient) => Promise<void>;
  reset: () => void;
}

const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearTimer(documentId: string): void {
  const existing = pendingTimers.get(documentId);
  if (existing !== undefined) {
    clearTimeout(existing);
    pendingTimers.delete(documentId);
  }
}

function clearAllTimers(): void {
  for (const timer of pendingTimers.values()) {
    clearTimeout(timer);
  }
  pendingTimers.clear();
}

export function formatVaultError(error: unknown, fallback: string): string {
  if (isVaultErrorPayload(error)) {
    switch (error.code) {
      case "SERIALIZE_FAILED":
        return "Document data is corrupted or unreadable JSON.";
      case "UNSUPPORTED_SCHEMA_VERSION":
        return `This Document was created by a newer version of Ajna-Flow (${error.message}).`;
      case "INVALID_DOCUMENT":
        return `Document data is invalid (${error.message}).`;
      case "NOT_FOUND":
        return `Missing file or Asset (${error.message}).`;
      default:
        return error.message;
    }
  }
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return fallback;
}

function relocatePath(currentPath: string, oldPrefix: string, newPrefix: string): string | null {
  if (currentPath === oldPrefix) {
    return newPrefix;
  }
  const slashPrefix = `${oldPrefix}/`;
  if (currentPath.startsWith(slashPrefix)) {
    return `${newPrefix}/${currentPath.slice(slashPrefix.length)}`;
  }
  return null;
}

function pathMatchesOrInside(currentPath: string, targetPrefix: string): boolean {
  return currentPath === targetPrefix || currentPath.startsWith(`${targetPrefix}/`);
}

interface RelocateOpenDocsResult {
  nextDocs: Record<string, OpenDocumentRecord>;
  pathUpdates: Array<{ docId: string; nextPath: string }>;
  renames: Array<{ docId: string; nextTitle: string }>;
}

function relocateOpenDocuments(
  openDocuments: Record<string, OpenDocumentRecord>,
  oldPrefix: string,
  newPrefix: string,
  directRenameTitle: string | null,
): RelocateOpenDocsResult {
  const nextDocs: Record<string, OpenDocumentRecord> = {};
  const pathUpdates: Array<{ docId: string; nextPath: string }> = [];
  const renames: Array<{ docId: string; nextTitle: string }> = [];

  for (const [docId, record] of Object.entries(openDocuments)) {
    const nextPath = relocatePath(record.bundleRelPath, oldPrefix, newPrefix);
    if (nextPath !== null) {
      const isDirectDoc = record.bundleRelPath === oldPrefix && directRenameTitle !== null;
      const nextPayload: DocumentPayload = isDirectDoc
        ? { ...record.payload, title: directRenameTitle }
        : record.payload;
      nextDocs[docId] = {
        ...record,
        bundleRelPath: nextPath,
        payload: nextPayload,
      };
      pathUpdates.push({ docId, nextPath });
      if (isDirectDoc) {
        renames.push({ docId, nextTitle: directRenameTitle });
      }
    } else {
      nextDocs[docId] = record;
    }
  }

  return { nextDocs, pathUpdates, renames };
}

export const useVaultStore = create<VaultState>((set, get) => ({
  status: "idle",
  activeVaultPath: null,
  onboardingNotice: null,
  tree: [],
  searchQuery: "",
  selectedFolderRelPath: "",
  openDocuments: {},
  saveErrorBanner: null,
  autoSaveDelayMs: AUTO_SAVE_DEBOUNCE_MS,

  setSearchQuery: (query) => set({ searchQuery: query }),

  setSelectedFolderRelPath: (relPath) => set({ selectedFolderRelPath: relPath }),

  setAutoSaveDelayMs: (delayMs) => set({ autoSaveDelayMs: Math.max(0, delayMs) }),

  clearSaveErrorBanner: () => set({ saveErrorBanner: null }),

  initializeFromSettings: async (activeVaultPath, vaultClient) => {
    if (!activeVaultPath) {
      set({
        status: "needs-onboarding",
        activeVaultPath: null,
        onboardingNotice: null,
        tree: [],
      });
      return;
    }

    if (get().status === "ready" && get().activeVaultPath === activeVaultPath) {
      return;
    }

    set({ status: "loading", onboardingNotice: null });
    try {
      const resolvedPath = await vaultClient.openVault(activeVaultPath, false);
      const tree = await vaultClient.listTree();
      set({
        status: "ready",
        activeVaultPath: resolvedPath || activeVaultPath,
        onboardingNotice: null,
        tree,
      });
    } catch (error) {
      set({
        status: "needs-onboarding",
        activeVaultPath: null,
        onboardingNotice: `Could not open saved Vault at "${activeVaultPath}": ${formatVaultError(error, "folder unavailable")}.`,
        tree: [],
      });
    }
  },

  openOrCreateVault: async (path, createIfMissing, vaultClient, settingsClient) => {
    const trimmed = path.trim();
    if (trimmed.length === 0) {
      throw new Error("Vault path cannot be empty.");
    }

    // Flush any pending saves in the previous Vault before switching
    if (get().status === "ready") {
      const flushed = await get().flushAllPendingSaves(vaultClient);
      if (!flushed) {
        throw new Error("Failed to save pending changes before switching Vault.");
      }
    }

    const resolvedPath = (await vaultClient.openVault(trimmed, createIfMissing)) || trimmed;
    const tree = await vaultClient.listTree();

    clearAllTimers();
    useAudioPlayerStore.getState().stop();
    useCanvasViewportStore.getState().reset();
    useCanvasHistoryStore.getState().reset();
    useNotebookHistoryStore.getState().reset();
    useInkHistoryStore.getState().reset();
    useTabsStore.getState().closeAllTabs();
    set({
      status: "ready",
      activeVaultPath: resolvedPath,
      onboardingNotice: null,
      tree,
      searchQuery: "",
      selectedFolderRelPath: "",
      openDocuments: {},
      saveErrorBanner: null,
    });

    await useSettingsStore
      .getState()
      .updateSettings({ activeVaultPath: resolvedPath }, settingsClient);
  },

  refreshTree: async (vaultClient) => {
    const tree = await vaultClient.listTree();
    set({ tree });
  },

  createFolder: async (parentRelPath, name, vaultClient) => {
    const entry = await vaultClient.createFolder(parentRelPath, name);
    const tree = await vaultClient.listTree();
    set({ tree, selectedFolderRelPath: entry.relPath });
    return entry;
  },

  createDocument: async (request, vaultClient) => {
    const created = await vaultClient.createDocument(request);
    if (created.kind !== "document") {
      throw new Error("Expected created Document entry.");
    }
    const tree = await vaultClient.listTree();
    set({ tree });
    await get().openDocument(created, vaultClient);
    return created;
  },

  renameEntry: async (relPath, newName, vaultClient) => {
    const renamed = await vaultClient.renameEntry(relPath, newName);
    const tree = await vaultClient.listTree();

    const current = get();
    const { nextDocs, pathUpdates, renames } = relocateOpenDocuments(
      current.openDocuments,
      relPath,
      renamed.relPath,
      renamed.kind === "document" ? renamed.name : null,
    );
    const nextSelected =
      relocatePath(current.selectedFolderRelPath, relPath, renamed.relPath) ??
      current.selectedFolderRelPath;

    set({
      tree,
      openDocuments: nextDocs,
      selectedFolderRelPath: nextSelected,
    });

    const tabsStore = useTabsStore.getState();
    for (const { docId, nextPath } of pathUpdates) {
      tabsStore.updateTabDocumentPath(docId, nextPath);
    }
    for (const { docId, nextTitle } of renames) {
      tabsStore.renameTab(docId, nextTitle);
    }
    useAudioPlayerStore.getState().relocateBundle(relPath, renamed.relPath);

    return renamed;
  },

  moveEntry: async (relPath, targetFolderRelPath, vaultClient) => {
    const moved = await vaultClient.moveEntry(relPath, targetFolderRelPath);
    const tree = await vaultClient.listTree();

    const current = get();
    const { nextDocs, pathUpdates } = relocateOpenDocuments(
      current.openDocuments,
      relPath,
      moved.relPath,
      null,
    );
    const nextSelected =
      relocatePath(current.selectedFolderRelPath, relPath, moved.relPath) ??
      current.selectedFolderRelPath;

    set({
      tree,
      openDocuments: nextDocs,
      selectedFolderRelPath: nextSelected,
    });

    const tabsStore = useTabsStore.getState();
    for (const { docId, nextPath } of pathUpdates) {
      tabsStore.updateTabDocumentPath(docId, nextPath);
    }
    useAudioPlayerStore.getState().relocateBundle(relPath, moved.relPath);

    return moved;
  },

  deleteEntry: async (relPath, vaultClient) => {
    await vaultClient.deleteEntry(relPath);
    const tree = await vaultClient.listTree();

    const current = get();
    const nextDocs: Record<string, OpenDocumentRecord> = {};
    const removedDocIds: string[] = [];
    for (const [docId, record] of Object.entries(current.openDocuments)) {
      if (pathMatchesOrInside(record.bundleRelPath, relPath)) {
        removedDocIds.push(docId);
      } else {
        nextDocs[docId] = record;
      }
    }

    const nextSelected = pathMatchesOrInside(current.selectedFolderRelPath, relPath)
      ? ""
      : current.selectedFolderRelPath;

    const nextBanner =
      current.saveErrorBanner && !nextDocs[current.saveErrorBanner.documentId]
        ? null
        : current.saveErrorBanner;

    set({
      tree,
      openDocuments: nextDocs,
      selectedFolderRelPath: nextSelected,
      saveErrorBanner: nextBanner,
    });

    const tabsStore = useTabsStore.getState();
    useAudioPlayerStore.getState().stopIfMatchesBundle(relPath);
    for (const docId of removedDocIds) {
      clearTimer(docId);
      useCanvasViewportStore.getState().clearDocument(docId);
      useNotebookHistoryStore.getState().clearDocument(docId);
      tabsStore.closeTab(docId);
    }
  },

  openDocument: async (entry, vaultClient) => {
    const existing = get().openDocuments[entry.id];
    if (existing) {
      useTabsStore.getState().openTab({
        id: entry.id,
        kind: entry.documentKind,
        title: entry.name,
        documentPath: existing.bundleRelPath,
      });
      return;
    }

    const payload = await vaultClient.loadDocument(entry.relPath);
    set((state) => ({
      openDocuments: {
        ...state.openDocuments,
        [entry.id]: {
          id: entry.id,
          bundleRelPath: entry.relPath,
          payload,
          dirty: false,
        },
      },
    }));

    useTabsStore.getState().openTab({
      id: entry.id,
      kind: entry.documentKind,
      title: entry.name,
      documentPath: entry.relPath,
      saveStatus: "saved",
    });
  },

  mutateDocument: (documentId, updater, vaultClient) => {
    const record = get().openDocuments[documentId];
    if (!record) {
      return;
    }

    const updatedPayload: DocumentPayload = {
      ...updater(record.payload),
      updatedAt: new Date().toISOString(),
    };

    set((state) => ({
      openDocuments: {
        ...state.openDocuments,
        [documentId]: {
          ...record,
          payload: updatedPayload,
          dirty: true,
        },
      },
    }));

    useTabsStore.getState().setTabSaveStatus(documentId, "saving");

    clearTimer(documentId);
    const delay = get().autoSaveDelayMs;
    const timer = setTimeout(() => {
      pendingTimers.delete(documentId);
      void get().flushDocument(documentId, vaultClient);
    }, delay);
    pendingTimers.set(documentId, timer);
  },

  flushDocument: async (documentId, vaultClient) => {
    clearTimer(documentId);
    let record = get().openDocuments[documentId];
    if (!record) {
      return true;
    }

    if (record.payload.kind === "canvas") {
      const liveViewport = useCanvasViewportStore.getState().viewports[documentId];
      if (
        liveViewport &&
        (liveViewport.x !== record.payload.viewport.x ||
          liveViewport.y !== record.payload.viewport.y ||
          liveViewport.zoom !== record.payload.viewport.zoom)
      ) {
        const updatedRecord: OpenDocumentRecord = {
          ...record,
          dirty: true,
          payload: {
            ...record.payload,
            viewport: liveViewport,
            updatedAt: new Date().toISOString(),
          },
        };
        record = updatedRecord;
        set((state) => ({
          openDocuments: {
            ...state.openDocuments,
            [documentId]: updatedRecord,
          },
        }));
      }
    }

    if (!record.dirty) {
      return true;
    }

    useTabsStore.getState().setTabSaveStatus(documentId, "saving");
    try {
      await vaultClient.saveDocument(record.bundleRelPath, record.payload);
      set((state) => {
        const latest = state.openDocuments[documentId];
        if (!latest) {
          return state;
        }
        const stillSameSnapshot = latest.payload.updatedAt === record.payload.updatedAt;
        return {
          openDocuments: {
            ...state.openDocuments,
            [documentId]: {
              ...latest,
              dirty: !stillSameSnapshot,
            },
          },
          saveErrorBanner:
            state.saveErrorBanner?.documentId === documentId ? null : state.saveErrorBanner,
        };
      });
      if (!get().openDocuments[documentId]?.dirty) {
        useTabsStore.getState().setTabSaveStatus(documentId, "saved");
      }
      return true;
    } catch (error) {
      const message = formatVaultError(error, "Failed to save Document to disk.");
      useTabsStore.getState().setTabSaveStatus(documentId, "error", message);
      set({
        saveErrorBanner: {
          documentId,
          title: record.payload.title,
          message,
        },
      });
      return false;
    }
  },

  flushAllPendingSaves: async (vaultClient) => {
    const liveViewports = useCanvasViewportStore.getState().viewports;
    const dirtyIds = Object.values(get().openDocuments)
      .filter((record) => {
        if (record.dirty) return true;
        if (record.payload.kind === "canvas") {
          const vp = liveViewports[record.id];
          if (
            vp &&
            (vp.x !== record.payload.viewport.x ||
              vp.y !== record.payload.viewport.y ||
              vp.zoom !== record.payload.viewport.zoom)
          ) {
            return true;
          }
        }
        return false;
      })
      .map((record) => record.id);

    if (dirtyIds.length === 0) {
      return true;
    }

    const results = await Promise.all(
      dirtyIds.map((docId) => get().flushDocument(docId, vaultClient)),
    );
    return results.every(Boolean);
  },

  closeDocumentTab: async (tabId, vaultClient) => {
    const record = get().openDocuments[tabId];
    const liveViewport = useCanvasViewportStore.getState().viewports[tabId];
    const hasPendingViewport =
      record?.payload.kind === "canvas" &&
      liveViewport !== undefined &&
      (liveViewport.x !== record.payload.viewport.x ||
        liveViewport.y !== record.payload.viewport.y ||
        liveViewport.zoom !== record.payload.viewport.zoom);

    if (record?.dirty || hasPendingViewport) {
      const flushed = await get().flushDocument(tabId, vaultClient);
      if (!flushed) {
        return;
      }
    } else {
      clearTimer(tabId);
    }

    useAudioPlayerStore.getState().stopIfMatchesTab(tabId);
    useTabsStore.getState().closeTab(tabId);
    useInkHistoryStore.getState().clearDocument(tabId);
    useCanvasHistoryStore.getState().clearDocument(tabId);
    useNotebookHistoryStore.getState().clearDocument(tabId);
    useCanvasViewportStore.getState().clearDocument(tabId);
    set((state) => {
      if (!(tabId in state.openDocuments)) {
        return state;
      }
      const nextDocs = { ...state.openDocuments };
      delete nextDocs[tabId];
      return {
        openDocuments: nextDocs,
        saveErrorBanner: state.saveErrorBanner?.documentId === tabId ? null : state.saveErrorBanner,
      };
    });
  },

  reset: () => {
    clearAllTimers();
    useAudioPlayerStore.getState().reset();
    useInkHistoryStore.getState().reset();
    useCanvasHistoryStore.getState().reset();
    useNotebookHistoryStore.getState().reset();
    useCanvasViewportStore.getState().reset();
    set({
      status: "idle",
      activeVaultPath: null,
      onboardingNotice: null,
      tree: [],
      searchQuery: "",
      selectedFolderRelPath: "",
      openDocuments: {},
      saveErrorBanner: null,
      autoSaveDelayMs: AUTO_SAVE_DEBOUNCE_MS,
    });
  },
}));

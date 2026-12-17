import { create } from "zustand";

export type TabKind = "canvas" | "notebook" | "pinned-pdf";
export type SaveStatus = "saved" | "saving" | "error";

export interface PinnedPdfTabMeta {
  bundleRelPath: string;
  assetId: string;
  assetRelPath: string;
  pageCount?: number;
}

export interface DocumentTab {
  id: string;
  kind: TabKind;
  title: string;
  documentPath: string;
  parentCanvasTitle?: string;
  pinnedPdf?: PinnedPdfTabMeta;
  saveStatus: SaveStatus;
  saveError?: string;
}

export interface OpenTabInput {
  id: string;
  kind: TabKind;
  title: string;
  documentPath: string;
  parentCanvasTitle?: string;
  pinnedPdf?: PinnedPdfTabMeta;
  saveStatus?: SaveStatus;
}

export interface TabsState {
  tabs: DocumentTab[];
  activeTabId: string | null;
  sidebarOpen: boolean;
  openTab: (input: OpenTabInput) => void;
  setActiveTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;
  cycleTab: (direction: 1 | -1) => void;
  setTabSaveStatus: (tabId: string, status: SaveStatus, errorMessage?: string) => void;
  renameTab: (tabId: string, title: string) => void;
  updateTabDocumentPath: (tabId: string, documentPath: string) => void;
  closeAllTabs: () => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  reset: () => void;
}

const initialState = {
  tabs: [] as DocumentTab[],
  activeTabId: null as string | null,
  sidebarOpen: true,
};

export const useTabsStore = create<TabsState>((set) => ({
  ...initialState,

  openTab: (input) =>
    set((state) => {
      const existing = state.tabs.find((tab) => tab.id === input.id);
      if (existing) {
        return { activeTabId: existing.id };
      }

      const nextTab: DocumentTab = {
        id: input.id,
        kind: input.kind,
        title: input.title,
        documentPath: input.documentPath,
        saveStatus: input.saveStatus ?? "saved",
        ...(input.parentCanvasTitle !== undefined
          ? { parentCanvasTitle: input.parentCanvasTitle }
          : {}),
        ...(input.pinnedPdf !== undefined ? { pinnedPdf: input.pinnedPdf } : {}),
      };

      return {
        tabs: [...state.tabs, nextTab],
        activeTabId: nextTab.id,
      };
    }),

  setActiveTab: (tabId) =>
    set((state) => {
      const exists = state.tabs.some((tab) => tab.id === tabId);
      return exists ? { activeTabId: tabId } : state;
    }),

  closeTab: (tabId) =>
    set((state) => {
      const index = state.tabs.findIndex((tab) => tab.id === tabId);
      if (index === -1) {
        return state;
      }

      const nextTabs = state.tabs.filter((tab) => tab.id !== tabId);
      if (state.activeTabId !== tabId) {
        return { tabs: nextTabs };
      }

      if (nextTabs.length === 0) {
        return { tabs: nextTabs, activeTabId: null };
      }

      const nextIndex = Math.min(index, nextTabs.length - 1);
      const nextActive = nextTabs[nextIndex];
      return {
        tabs: nextTabs,
        activeTabId: nextActive ? nextActive.id : null,
      };
    }),

  cycleTab: (direction) =>
    set((state) => {
      if (state.tabs.length <= 1) {
        return state;
      }

      const currentIndex = state.tabs.findIndex((tab) => tab.id === state.activeTabId);
      const startIndex = currentIndex === -1 ? 0 : currentIndex;
      const nextIndex = (startIndex + direction + state.tabs.length) % state.tabs.length;
      const nextTab = state.tabs[nextIndex];
      return nextTab ? { activeTabId: nextTab.id } : state;
    }),

  setTabSaveStatus: (tabId, status, errorMessage) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId) {
          return tab;
        }
        const updated: DocumentTab = {
          id: tab.id,
          kind: tab.kind,
          title: tab.title,
          documentPath: tab.documentPath,
          saveStatus: status,
          ...(tab.parentCanvasTitle !== undefined
            ? { parentCanvasTitle: tab.parentCanvasTitle }
            : {}),
          ...(tab.pinnedPdf !== undefined ? { pinnedPdf: tab.pinnedPdf } : {}),
          ...(status === "error" && errorMessage !== undefined ? { saveError: errorMessage } : {}),
        };
        return updated;
      }),
    })),

  renameTab: (tabId, title) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === tabId ? { ...tab, title } : tab)),
    })),

  updateTabDocumentPath: (tabId, documentPath) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === tabId ? { ...tab, documentPath } : tab)),
    })),

  closeAllTabs: () => set({ tabs: [], activeTabId: null }),

  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),

  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  reset: () => set({ ...initialState }),
}));

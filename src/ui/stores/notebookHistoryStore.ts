import { create } from "zustand";
import {
  type HistoryStack,
  type Page,
  canRedo,
  canUndo,
  createHistoryStack,
  pushHistory,
  redoHistory,
  undoHistory,
} from "../../domain";

export interface NotebookHistoryState {
  stacks: Record<string, HistoryStack<Page[]>>;
  ensureDocument: (documentId: string, initialPages: Page[]) => void;
  commit: (documentId: string, updater: (current: Page[]) => Page[]) => Page[];
  undo: (documentId: string) => Page[] | null;
  redo: (documentId: string) => Page[] | null;
  clearDocument: (documentId: string) => void;
  reset: () => void;
}

export const useNotebookHistoryStore = create<NotebookHistoryState>((set, get) => ({
  stacks: {},

  ensureDocument: (documentId, initialPages) => {
    if (documentId in get().stacks) {
      return;
    }
    set((state) => {
      if (documentId in state.stacks) {
        return state;
      }
      return {
        stacks: {
          ...state.stacks,
          [documentId]: createHistoryStack(initialPages),
        },
      };
    });
  },

  commit: (documentId, updater) => {
    const currentStack = get().stacks[documentId] ?? createHistoryStack<Page[]>([]);
    const nextPages = updater(currentStack.present);
    const nextStack = pushHistory(currentStack, nextPages);
    set((state) => ({
      stacks: {
        ...state.stacks,
        [documentId]: nextStack,
      },
    }));
    return nextPages;
  },

  undo: (documentId) => {
    const currentStack = get().stacks[documentId];
    if (!currentStack || !canUndo(currentStack)) {
      return null;
    }
    const nextStack = undoHistory(currentStack);
    set((state) => ({
      stacks: {
        ...state.stacks,
        [documentId]: nextStack,
      },
    }));
    return nextStack.present;
  },

  redo: (documentId) => {
    const currentStack = get().stacks[documentId];
    if (!currentStack || !canRedo(currentStack)) {
      return null;
    }
    const nextStack = redoHistory(currentStack);
    set((state) => ({
      stacks: {
        ...state.stacks,
        [documentId]: nextStack,
      },
    }));
    return nextStack.present;
  },

  clearDocument: (documentId) =>
    set((state) => {
      if (!(documentId in state.stacks)) {
        return state;
      }
      const nextStacks = { ...state.stacks };
      delete nextStacks[documentId];
      return { stacks: nextStacks };
    }),

  reset: () => set({ stacks: {} }),
}));

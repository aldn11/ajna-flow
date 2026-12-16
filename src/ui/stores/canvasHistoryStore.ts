import { create } from "zustand";
import {
  type CanvasCard,
  type Connector,
  type HistoryStack,
  type Stroke,
  canRedo,
  canUndo,
  createHistoryStack,
  pushHistory,
  redoHistory,
  undoHistory,
} from "../../domain";

export interface CanvasHistorySnapshot {
  cards: CanvasCard[];
  strokes: Stroke[];
  connectors: Connector[];
}

export interface CanvasHistoryState {
  stacks: Record<string, HistoryStack<CanvasHistorySnapshot>>;
  ensureDocument: (documentId: string, initialSnapshot: CanvasHistorySnapshot) => void;
  commit: (
    documentId: string,
    updater: (current: CanvasHistorySnapshot) => CanvasHistorySnapshot,
  ) => CanvasHistorySnapshot;
  undo: (documentId: string) => CanvasHistorySnapshot | null;
  redo: (documentId: string) => CanvasHistorySnapshot | null;
  clearDocument: (documentId: string) => void;
  reset: () => void;
}

const EMPTY_SNAPSHOT: CanvasHistorySnapshot = {
  cards: [],
  strokes: [],
  connectors: [],
};

export const useCanvasHistoryStore = create<CanvasHistoryState>((set, get) => ({
  stacks: {},

  ensureDocument: (documentId, initialSnapshot) => {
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
          [documentId]: createHistoryStack(initialSnapshot),
        },
      };
    });
  },

  commit: (documentId, updater) => {
    const currentStack = get().stacks[documentId] ?? createHistoryStack(EMPTY_SNAPSHOT);
    const nextSnapshot = updater(currentStack.present);
    const nextStack = pushHistory(currentStack, nextSnapshot);
    set((state) => ({
      stacks: {
        ...state.stacks,
        [documentId]: nextStack,
      },
    }));
    return nextSnapshot;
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

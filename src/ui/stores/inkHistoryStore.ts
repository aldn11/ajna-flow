import { create } from "zustand";
import {
  type HistoryStack,
  type Stroke,
  canRedo,
  canUndo,
  createHistoryStack,
  pushHistory,
  redoHistory,
  undoHistory,
} from "../../domain";

export interface InkHistoryState {
  stacks: Record<string, HistoryStack<Stroke[]>>;
  ensureDocument: (documentId: string, initialStrokes: Stroke[]) => void;
  commit: (documentId: string, updater: (current: Stroke[]) => Stroke[]) => Stroke[];
  undo: (documentId: string) => Stroke[] | null;
  redo: (documentId: string) => Stroke[] | null;
  clearDocument: (documentId: string) => void;
  reset: () => void;
}

export const useInkHistoryStore = create<InkHistoryState>((set, get) => ({
  stacks: {},

  ensureDocument: (documentId, initialStrokes) => {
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
          [documentId]: createHistoryStack(initialStrokes),
        },
      };
    });
  },

  commit: (documentId, updater) => {
    const currentStack = get().stacks[documentId] ?? createHistoryStack<Stroke[]>([]);
    const nextStrokes = updater(currentStack.present);
    const nextStack = pushHistory(currentStack, nextStrokes);
    set((state) => ({
      stacks: {
        ...state.stacks,
        [documentId]: nextStack,
      },
    }));
    return nextStrokes;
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

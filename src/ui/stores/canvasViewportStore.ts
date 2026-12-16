import { create } from "zustand";
import { type CanvasViewport, normalizeViewport } from "../../domain";

export interface CanvasViewportState {
  viewports: Record<string, CanvasViewport>;
  ensureViewport: (documentId: string, initial: CanvasViewport) => void;
  setViewport: (documentId: string, viewport: CanvasViewport) => void;
  clearDocument: (documentId: string) => void;
  reset: () => void;
}

/**
 * Focused Zustand store for ephemeral Canvas viewport camera state.
 * Keeps pan/zoom updates at native pointer/wheel frequency without mutating Vault document
 * payloads or triggering full entity re-parsing on every frame.
 */
export const useCanvasViewportStore = create<CanvasViewportState>((set) => ({
  viewports: {},

  ensureViewport: (documentId, initial) =>
    set((state) => {
      if (state.viewports[documentId]) {
        return state;
      }
      return {
        viewports: {
          ...state.viewports,
          [documentId]: normalizeViewport(initial),
        },
      };
    }),

  setViewport: (documentId, viewport) =>
    set((state) => {
      const normalized = normalizeViewport(viewport);
      const prev = state.viewports[documentId];
      if (
        prev &&
        prev.x === normalized.x &&
        prev.y === normalized.y &&
        prev.zoom === normalized.zoom
      ) {
        return state;
      }
      return {
        viewports: {
          ...state.viewports,
          [documentId]: normalized,
        },
      };
    }),

  clearDocument: (documentId) =>
    set((state) => {
      if (!(documentId in state.viewports)) {
        return state;
      }
      const next = { ...state.viewports };
      delete next[documentId];
      return { viewports: next };
    }),

  reset: () => set({ viewports: {} }),
}));

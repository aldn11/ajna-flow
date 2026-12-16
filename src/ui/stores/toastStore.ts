import { create } from "zustand";

export type ToastTone = "info" | "warning" | "error";

export interface ToastItem {
  id: string;
  tone: ToastTone;
  message: string;
}

export interface ToastState {
  toasts: ToastItem[];
  pushToast: (tone: ToastTone, message: string) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
}

let toastCounter = 0;

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],

  pushToast: (tone, message) => {
    toastCounter += 1;
    const id = `toast-${toastCounter}`;
    set((state) => ({
      toasts: [...state.toasts, { id, tone, message }],
    }));
    return id;
  },

  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((toast) => toast.id !== id),
    })),

  clearToasts: () => set({ toasts: [] }),
}));

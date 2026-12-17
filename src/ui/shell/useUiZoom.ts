import { useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { isTauriRuntime } from "../../adapters/tauri/settingsClient";
import { useSettingsStore } from "../stores/settingsStore";

const UI_ZOOM_STORAGE_KEY = "ajna-flow-ui-zoom";
export const MIN_UI_ZOOM = 0.7;
export const MAX_UI_ZOOM = 1.6;
export const UI_ZOOM_STEP = 0.1;

export function clampUiZoom(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Math.min(MAX_UI_ZOOM, Math.max(MIN_UI_ZOOM, rounded));
}

function readStoredUiZoom(): number {
  try {
    const raw = window.localStorage.getItem(UI_ZOOM_STORAGE_KEY);
    if (!raw) return 1;
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? clampUiZoom(parsed) : 1;
  } catch {
    return 1;
  }
}

function applyUiZoom(zoom: number): void {
  if (typeof document !== "undefined") {
    document.documentElement.dataset["uiZoom"] = String(zoom);
  }
  if (isTauriRuntime()) {
    void getCurrentWebview()
      .setZoom(zoom)
      .catch(() => {
        if (typeof document !== "undefined") {
          document.documentElement.style.fontSize = `${Math.round(zoom * 100)}%`;
        }
      });
  } else if (typeof document !== "undefined") {
    document.documentElement.style.fontSize = `${Math.round(zoom * 100)}%`;
  }
}

/**
 * Global Ctrl+Shift+= / Ctrl+Shift+- / Ctrl+Shift+0 UI & font scaling hook.
 * Uses native Tauri Webview zoom (WebKitGTK webkit_web_view_set_zoom_level) when running
 * in the desktop app so typography, icons, and layout scale crisply without distorting
 * HTML5 Canvas pointer coordinates or conflicting with Canvas zoom (Ctrl+Wheel / Ctrl+=/-/0).
 */
export function useUiZoom(): number {
  const [uiZoom, setUiZoom] = useState<number>(() =>
    typeof window !== "undefined" ? readStoredUiZoom() : 1,
  );

  useEffect(() => {
    applyUiZoom(uiZoom);
    try {
      window.localStorage.setItem(UI_ZOOM_STORAGE_KEY, String(uiZoom));
    } catch {
      // Ignore storage quota / private mode failures.
    }
  }, [uiZoom]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (useSettingsStore.getState().modalOpen) {
        return;
      }
      if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) {
        return;
      }

      const key = event.key;
      const code = event.code;

      if (key === "+" || key === "=" || code === "Equal" || code === "NumpadAdd") {
        event.preventDefault();
        event.stopPropagation();
        setUiZoom((prev) => clampUiZoom(prev + UI_ZOOM_STEP));
        return;
      }

      if (key === "-" || key === "_" || code === "Minus" || code === "NumpadSubtract") {
        event.preventDefault();
        event.stopPropagation();
        setUiZoom((prev) => clampUiZoom(prev - UI_ZOOM_STEP));
        return;
      }

      if (key === "0" || key === ")" || code === "Digit0" || code === "Numpad0") {
        event.preventDefault();
        event.stopPropagation();
        setUiZoom(1);
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, []);

  return uiZoom;
}

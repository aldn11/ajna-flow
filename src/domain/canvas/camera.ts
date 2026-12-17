import type { Point2D } from "../ink-engine/types";
import type { CanvasViewport } from "../vault";

export const MIN_CANVAS_ZOOM = 0.1;
export const MAX_CANVAS_ZOOM = 5.0;

export const DEFAULT_CANVAS_VIEWPORT: CanvasViewport = {
  x: 0,
  y: 0,
  zoom: 1,
};

export interface DotGridSpec {
  spacingWorld: number;
  spacingScreen: number;
  radiusScreen: number;
  opacity: number;
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return 1;
  }
  if (zoom < MIN_CANVAS_ZOOM) return MIN_CANVAS_ZOOM;
  if (zoom > MAX_CANVAS_ZOOM) return MAX_CANVAS_ZOOM;
  return zoom;
}

export function normalizeViewport(value: unknown): CanvasViewport {
  if (typeof value !== "object" || value === null) {
    return { ...DEFAULT_CANVAS_VIEWPORT };
  }
  const candidate = value as Record<string, unknown>;
  const x =
    typeof candidate["x"] === "number" && Number.isFinite(candidate["x"]) ? candidate["x"] : 0;
  const y =
    typeof candidate["y"] === "number" && Number.isFinite(candidate["y"]) ? candidate["y"] : 0;
  const zoom =
    typeof candidate["zoom"] === "number" && Number.isFinite(candidate["zoom"])
      ? clampZoom(candidate["zoom"])
      : 1;
  return { x, y, zoom };
}

export function screenToWorld(screenPt: Point2D, viewport: CanvasViewport): Point2D {
  const zoom = clampZoom(viewport.zoom);
  return {
    x: screenPt.x / zoom + viewport.x,
    y: screenPt.y / zoom + viewport.y,
  };
}

export function worldToScreen(worldPt: Point2D, viewport: CanvasViewport): Point2D {
  const zoom = clampZoom(viewport.zoom);
  return {
    x: (worldPt.x - viewport.x) * zoom,
    y: (worldPt.y - viewport.y) * zoom,
  };
}

/**
 * Zooms the viewport while keeping the world coordinate under `screenAnchor` pinned
 * to the exact same screen position.
 */
export function zoomViewportAtScreenPoint(
  viewport: CanvasViewport,
  nextZoom: number,
  screenAnchor: Point2D,
): CanvasViewport {
  const currentZoom = clampZoom(viewport.zoom);
  const clampedNext = clampZoom(nextZoom);
  const worldAnchorX = screenAnchor.x / currentZoom + viewport.x;
  const worldAnchorY = screenAnchor.y / currentZoom + viewport.y;

  return {
    x: worldAnchorX - screenAnchor.x / clampedNext,
    y: worldAnchorY - screenAnchor.y / clampedNext,
    zoom: clampedNext,
  };
}

/**
 * Pans the viewport by a screen-space pointer drag delta `(dxScreen, dyScreen)`.
 * Dragging the canvas right (`dxScreen > 0`) moves the viewport origin left (`x` decreases).
 */
export function panViewportByScreenDelta(
  viewport: CanvasViewport,
  dxScreen: number,
  dyScreen: number,
): CanvasViewport {
  const zoom = clampZoom(viewport.zoom);
  return {
    x: viewport.x - dxScreen / zoom,
    y: viewport.y - dyScreen / zoom,
    zoom,
  };
}

/**
 * Computes a zoom-adaptive dot grid step so dots stay visually crisp and readable
 * across the entire [10% .. 500%] zoom range.
 */
export function computeDotGridSpec(zoom: number): DotGridSpec {
  const clamped = clampZoom(zoom);
  const baseWorldStep = 24;
  let spacingWorld = baseWorldStep;

  while (spacingWorld * clamped < 18) {
    spacingWorld *= 2;
  }
  while (spacingWorld * clamped > 56 && spacingWorld > 6) {
    spacingWorld /= 2;
  }

  const spacingScreen = spacingWorld * clamped;
  const radiusScreen = clamped >= 2 ? 1.5 : clamped >= 0.6 ? 1.2 : 1.0;
  const opacity = clamped < 0.25 ? 0.22 : 0.32;

  return {
    spacingWorld,
    spacingScreen,
    radiusScreen,
    opacity,
  };
}

import {
  type Bounds,
  type EraserMode,
  type PencilStamp,
  type Point2D,
  type Stroke,
  type StrokePoint,
  boundsIntersect,
  clamp,
  computeStrokeBounds,
  generatePenOutline,
  generatePencilStamps,
  processHighlighterPoints,
} from "../../domain";
import { getPencilGrainPattern } from "./pencilTexture";

const strokeBoundsCache = new WeakMap<Stroke, Bounds | null>();
const penOutlineCache = new WeakMap<Stroke, { zoomBucket: number; outline: Point2D[] }>();
const pencilStampsCache = new WeakMap<Stroke, { zoomBucket: number; stamps: PencilStamp[] }>();
const highlighterRibbonCache = new WeakMap<Stroke, { zoomBucket: number; ribbon: Point2D[] }>();

function quantizeZoomBucket(zoom: number): number {
  const safeZoom = clamp(zoom, 0.1, 8);
  return Math.round(Math.log2(safeZoom) * 2);
}

function getCachedStrokeBounds(stroke: Stroke): Bounds | null {
  if (strokeBoundsCache.has(stroke)) {
    return strokeBoundsCache.get(stroke) ?? null;
  }
  const bounds = computeStrokeBounds(stroke);
  strokeBoundsCache.set(stroke, bounds);
  return bounds;
}

/**
 * Computes the visible world-space bounding box for a given viewport and surface size,
 * padded slightly to avoid clipping wide strokes or tapers at viewport edges.
 */
export function computeViewportWorldBounds(
  width: number,
  height: number,
  viewport: SurfaceViewport,
  marginPx = 32,
): Bounds {
  const safeZoom = Math.max(viewport.zoom, 0.05);
  const worldMargin = marginPx / safeZoom;
  return {
    minX: viewport.x - worldMargin,
    minY: viewport.y - worldMargin,
    maxX: viewport.x + width / safeZoom + worldMargin,
    maxY: viewport.y + height / safeZoom + worldMargin,
  };
}

/**
 * Filters a list of committed Strokes to only those intersecting the visible viewport.
 * Uses a WeakMap-backed bounds cache so repeated pan/zoom frames stay O(N) with negligible allocations.
 */
export function filterVisibleStrokes(
  strokes: readonly Stroke[],
  width: number,
  height: number,
  viewport: SurfaceViewport,
): Stroke[] {
  if (width <= 0 || height <= 0 || viewport.zoom <= 0) {
    return [...strokes];
  }
  const viewBounds = computeViewportWorldBounds(width, height, viewport);
  const visible: Stroke[] = [];
  for (const stroke of strokes) {
    const bounds = getCachedStrokeBounds(stroke);
    if (bounds && boundsIntersect(bounds, viewBounds)) {
      visible.push(stroke);
    }
  }
  return visible;
}

export interface SurfaceViewport {
  x: number;
  y: number;
  zoom: number;
}

export type SurfaceTone = "dark" | "light";

export interface LaserTrailPoint extends Point2D {
  timestamp: number;
}

export interface LaserTrail {
  color: string;
  size: number;
  points: LaserTrailPoint[];
}

export const LASER_FADE_MS = 1500;
export const LASSO_HANDLE_RADIUS = 5;

export interface StrokeDrawOptions {
  color: string;
  size: number;
  opacity: number;
  smoothing: number;
  zoom?: number;
}

export interface HighlighterDrawOptions extends StrokeDrawOptions {
  straightLine?: boolean;
  angleSnap?: boolean;
  surfaceTone?: SurfaceTone;
}

function fillPenOutline(
  ctx: CanvasRenderingContext2D,
  outline: readonly Point2D[],
  color: string,
  opacity: number,
): void {
  const first = outline[0];
  if (!first) {
    return;
  }

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < outline.length; i += 1) {
    const pt = outline[i];
    if (pt) {
      ctx.lineTo(pt.x, pt.y);
    }
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawPenStroke(
  ctx: CanvasRenderingContext2D,
  points: readonly StrokePoint[],
  options: StrokeDrawOptions,
): void {
  const outline = generatePenOutline(points, {
    size: options.size,
    smoothing: options.smoothing,
    zoom: options.zoom ?? 1,
    taperStart: options.size * 1.2,
    taperEnd: options.size * 1.5,
  });
  fillPenOutline(ctx, outline, options.color, options.opacity);
}

function fillPencilStamps(
  ctx: CanvasRenderingContext2D,
  stamps: readonly PencilStamp[],
  color: string,
): void {
  if (stamps.length === 0) {
    return;
  }

  ctx.save();
  const pattern = getPencilGrainPattern(ctx, color);
  ctx.fillStyle = pattern ?? color;

  for (const stamp of stamps) {
    ctx.globalAlpha = stamp.opacity;
    ctx.beginPath();
    if (typeof ctx.ellipse === "function") {
      ctx.ellipse(stamp.x, stamp.y, stamp.radiusX, stamp.radiusY, stamp.angle, 0, Math.PI * 2);
    } else {
      ctx.arc(stamp.x, stamp.y, (stamp.radiusX + stamp.radiusY) / 2, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  ctx.restore();
}

export function drawPencilStroke(
  ctx: CanvasRenderingContext2D,
  points: readonly StrokePoint[],
  options: StrokeDrawOptions,
): void {
  const stamps = generatePencilStamps(points, {
    size: options.size,
    smoothing: options.smoothing,
    opacity: options.opacity,
    zoom: options.zoom ?? 1,
  });
  fillPencilStamps(ctx, stamps, options.color);
}

function strokeHighlighterRibbon(
  ctx: CanvasRenderingContext2D,
  ribbon: readonly Point2D[],
  color: string,
  size: number,
  opacity: number,
  surfaceTone?: SurfaceTone,
): void {
  const first = ribbon[0];
  if (!first) {
    return;
  }

  ctx.save();
  ctx.globalCompositeOperation = surfaceTone === "light" ? "multiply" : "source-over";
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.lineWidth = size;
  ctx.lineCap = "butt";
  ctx.lineJoin = "round";

  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  if (ribbon.length === 1) {
    ctx.lineTo(first.x + 0.01, first.y);
  } else {
    for (let i = 1; i < ribbon.length; i += 1) {
      const pt = ribbon[i];
      if (pt) {
        ctx.lineTo(pt.x, pt.y);
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

export function drawHighlighterStroke(
  ctx: CanvasRenderingContext2D,
  points: readonly StrokePoint[],
  options: HighlighterDrawOptions,
): void {
  const ribbon = processHighlighterPoints(points, {
    smoothing: options.smoothing,
    straightLine: options.straightLine ?? false,
    angleSnap: options.angleSnap ?? false,
    zoom: options.zoom ?? 1,
  });
  strokeHighlighterRibbon(
    ctx,
    ribbon,
    options.color,
    options.size,
    options.opacity,
    options.surfaceTone,
  );
}

export function drawCommittedStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  zoom: number,
  surfaceTone: SurfaceTone,
): void {
  const zoomBucket = quantizeZoomBucket(zoom);

  switch (stroke.tool) {
    case "highlighter": {
      let cached = highlighterRibbonCache.get(stroke);
      if (!cached || cached.zoomBucket !== zoomBucket) {
        cached = {
          zoomBucket,
          ribbon: processHighlighterPoints(stroke.points, {
            smoothing: stroke.smoothing,
            straightLine: false,
            angleSnap: false,
            zoom,
          }),
        };
        highlighterRibbonCache.set(stroke, cached);
      }
      strokeHighlighterRibbon(
        ctx,
        cached.ribbon,
        stroke.color,
        stroke.size,
        stroke.opacity,
        surfaceTone,
      );
      break;
    }
    case "pencil": {
      let cached = pencilStampsCache.get(stroke);
      if (!cached || cached.zoomBucket !== zoomBucket) {
        cached = {
          zoomBucket,
          stamps: generatePencilStamps(stroke.points, {
            size: stroke.size,
            smoothing: stroke.smoothing,
            opacity: stroke.opacity,
            zoom,
          }),
        };
        pencilStampsCache.set(stroke, cached);
      }
      fillPencilStamps(ctx, cached.stamps, stroke.color);
      break;
    }
    case "pen": {
      let cached = penOutlineCache.get(stroke);
      if (!cached || cached.zoomBucket !== zoomBucket) {
        cached = {
          zoomBucket,
          outline: generatePenOutline(stroke.points, {
            size: stroke.size,
            smoothing: stroke.smoothing,
            zoom,
            taperStart: stroke.size * 1.2,
            taperEnd: stroke.size * 1.5,
          }),
        };
        penOutlineCache.set(stroke, cached);
      }
      fillPenOutline(ctx, cached.outline, stroke.color, stroke.opacity);
      break;
    }
  }
}

/**
 * Renders Layer 2 (Committed Ink) with HiDPI DPR scaling, viewport culling,
 * geometry caching, and two explicit passes:
 *   Sub-pass A: Highlighter strokes (multiply on light surfaces / under-ink on dark surfaces).
 *   Sub-pass B: Pen and Pencil strokes on top so dark ink stays crisp and legible.
 */
export function renderCommittedLayer(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
  strokes: readonly Stroke[],
  viewport: SurfaceViewport,
  surfaceTone: SurfaceTone,
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, Math.round(width * dpr), Math.round(height * dpr));

  const visibleStrokes = filterVisibleStrokes(strokes, width, height, viewport);
  if (visibleStrokes.length === 0) {
    ctx.restore();
    return;
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.scale(viewport.zoom, viewport.zoom);
  ctx.translate(-viewport.x, -viewport.y);

  // Sub-pass A: Highlighters
  for (const stroke of visibleStrokes) {
    if (stroke.tool === "highlighter") {
      drawCommittedStroke(ctx, stroke, viewport.zoom, surfaceTone);
    }
  }

  // Sub-pass B: Pen and Pencil
  for (const stroke of visibleStrokes) {
    if (stroke.tool !== "highlighter") {
      drawCommittedStroke(ctx, stroke, viewport.zoom, surfaceTone);
    }
  }

  ctx.restore();
}

/**
 * Renders ephemeral Laser trails fading over LASER_FADE_MS (~1500ms).
 * Mutates/prunes expired trail points in place and returns true while any trail remains visible.
 */
export function renderLaserTrails(
  ctx: CanvasRenderingContext2D,
  trails: LaserTrail[],
  nowMs: number,
): boolean {
  let hasActive = false;

  for (let tIdx = trails.length - 1; tIdx >= 0; tIdx -= 1) {
    const trail = trails[tIdx];
    if (!trail) continue;

    trail.points = trail.points.filter((pt) => nowMs - pt.timestamp <= LASER_FADE_MS);
    if (trail.points.length === 0) {
      trails.splice(tIdx, 1);
      continue;
    }

    hasActive = true;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (let i = 1; i < trail.points.length; i += 1) {
      const prev = trail.points[i - 1];
      const curr = trail.points[i];
      if (!prev || !curr) continue;

      const age = nowMs - curr.timestamp;
      const life = Math.max(0, 1 - age / LASER_FADE_MS);
      if (life <= 0) continue;

      // Outer luminous glow
      ctx.globalAlpha = life * 0.45;
      ctx.strokeStyle = trail.color;
      ctx.lineWidth = trail.size * (0.6 + 0.9 * life);
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(curr.x, curr.y);
      ctx.stroke();

      // Bright inner core
      ctx.globalAlpha = life * 0.95;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = Math.max(1.5, trail.size * 0.35 * life);
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(curr.x, curr.y);
      ctx.stroke();
    }

    const tip = trail.points[trail.points.length - 1];
    if (tip) {
      const tipLife = Math.max(0, 1 - (nowMs - tip.timestamp) / LASER_FADE_MS);
      if (tipLife > 0) {
        ctx.globalAlpha = tipLife * 0.5;
        ctx.fillStyle = trail.color;
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, trail.size * 0.85, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = tipLife;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, Math.max(2, trail.size * 0.3), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  return hasActive;
}

export function renderEraserPreview(
  ctx: CanvasRenderingContext2D,
  eraserPath: readonly Point2D[],
  eraserSize: number,
  mode: EraserMode,
  zoom: number,
): void {
  const first = eraserPath[0];
  if (!first) return;

  ctx.save();
  ctx.strokeStyle =
    mode === "precision" ? "rgba(124, 140, 248, 0.55)" : "rgba(248, 113, 113, 0.55)";
  ctx.lineWidth = eraserSize;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = 0.25;

  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < eraserPath.length; i += 1) {
    const pt = eraserPath[i];
    if (pt) ctx.lineTo(pt.x, pt.y);
  }
  ctx.stroke();

  const last = eraserPath[eraserPath.length - 1] ?? first;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 1.5 / Math.max(zoom, 0.25);
  ctx.beginPath();
  ctx.arc(last.x, last.y, eraserSize / 2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

export function renderLassoOverlay(
  ctx: CanvasRenderingContext2D,
  lassoPath: readonly Point2D[],
  selectionBounds: Bounds | null,
  zoom: number,
): void {
  const invZoom = 1 / Math.max(zoom, 0.25);

  if (lassoPath.length >= 2) {
    const first = lassoPath[0];
    if (first) {
      ctx.save();
      ctx.strokeStyle = "#7c8cf8";
      ctx.fillStyle = "rgba(124, 140, 248, 0.12)";
      ctx.lineWidth = 1.5 * invZoom;
      ctx.setLineDash([6 * invZoom, 4 * invZoom]);
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < lassoPath.length; i += 1) {
        const pt = lassoPath[i];
        if (pt) ctx.lineTo(pt.x, pt.y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  if (selectionBounds) {
    const { minX, minY, maxX, maxY } = selectionBounds;
    const w = maxX - minX;
    const h = maxY - minY;
    const handleRadius = LASSO_HANDLE_RADIUS * invZoom;

    ctx.save();
    ctx.strokeStyle = "#7c8cf8";
    ctx.lineWidth = 1.5 * invZoom;
    ctx.setLineDash([5 * invZoom, 3 * invZoom]);
    ctx.strokeRect(minX, minY, w, h);
    ctx.setLineDash([]);

    const corners: Point2D[] = [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ];
    for (const c of corners) {
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#7c8cf8";
      ctx.beginPath();
      ctx.rect(c.x - handleRadius, c.y - handleRadius, handleRadius * 2, handleRadius * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
}

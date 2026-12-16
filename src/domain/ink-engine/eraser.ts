import { generateUuidV7 } from "../common";
import {
  type Point2D,
  type Stroke,
  type StrokePoint,
  boundsIntersect,
  computePointsBounds,
  computeStrokeBounds,
  distanceBetween,
} from "./types";

export interface PrecisionEraseOptions {
  /** Generator for fresh UUID v7 IDs assigned to split sub-strokes. Defaults to generateUuidV7. */
  idGenerator?: () => string;
  /** ISO-8601 timestamp supplier for updatedAt on split sub-strokes. */
  now?: () => string;
}

export interface PrecisionEraseStrokeResult {
  erased: boolean;
  resultingStrokes: Stroke[];
}

export interface PrecisionEraseBatchResult {
  changed: boolean;
  strokes: Stroke[];
  removedStrokeIds: string[];
  addedStrokes: Stroke[];
}

export interface WholeEraseBatchResult {
  changed: boolean;
  strokes: Stroke[];
  removedStrokeIds: string[];
}

interface Interval {
  start: number;
  end: number;
}

const EPSILON = 1e-9;
const MIN_SPLIT_STROKE_LENGTH = 1e-3;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function interpolateStrokePoint(a: StrokePoint, b: StrokePoint, u: number): StrokePoint {
  if (u <= 0) return { ...a };
  if (u >= 1) return { ...b };
  return {
    x: lerp(a.x, b.x, u),
    y: lerp(a.y, b.y, u),
    pressure: lerp(a.pressure, b.pressure, u),
    tiltX: lerp(a.tiltX, b.tiltX, u),
    tiltY: lerp(a.tiltY, b.tiltY, u),
    t: lerp(a.t, b.t, u),
  };
}

function clipLinearConstraint(
  valueAtZero: number,
  delta: number,
  minBound: number,
  maxBound: number,
  current: Interval,
): Interval | null {
  let tMin = current.start;
  let tMax = current.end;

  if (Math.abs(delta) <= EPSILON) {
    if (valueAtZero < minBound - EPSILON || valueAtZero > maxBound + EPSILON) {
      return null;
    }
    return { start: tMin, end: tMax };
  }

  let t1 = (minBound - valueAtZero) / delta;
  let t2 = (maxBound - valueAtZero) / delta;
  if (t1 > t2) {
    const tmp = t1;
    t1 = t2;
    t2 = tmp;
  }

  tMin = Math.max(tMin, t1);
  tMax = Math.min(tMax, t2);
  if (tMax < tMin - EPSILON) {
    return null;
  }
  return { start: Math.max(0, tMin), end: Math.min(1, tMax) };
}

function segmentCircleInterval(
  a: Point2D,
  b: Point2D,
  center: Point2D,
  radius: number,
): Interval | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - center.x;
  const fy = a.y - center.y;

  const aa = dx * dx + dy * dy;
  const r2 = radius * radius;
  const cc = fx * fx + fy * fy - r2;

  if (aa <= EPSILON) {
    return cc <= EPSILON ? { start: 0, end: 1 } : null;
  }

  const bb = 2 * (fx * dx + fy * dy);
  const disc = bb * bb - 4 * aa * cc;
  if (disc < 0) {
    return null;
  }

  const sqrtDisc = Math.sqrt(Math.max(0, disc));
  const u1 = (-bb - sqrtDisc) / (2 * aa);
  const u2 = (-bb + sqrtDisc) / (2 * aa);

  const start = Math.max(0, u1);
  const end = Math.min(1, u2);
  if (end < start) {
    return null;
  }
  return { start, end };
}

function segmentOrientedRectInterval(
  a: Point2D,
  b: Point2D,
  e0: Point2D,
  e1: Point2D,
  radius: number,
): Interval | null {
  const ex = e1.x - e0.x;
  const ey = e1.y - e0.y;
  const len = Math.hypot(ex, ey);
  if (len <= EPSILON) {
    return null;
  }

  const tx = ex / len;
  const ty = ey / len;
  const nx = -ty;
  const ny = tx;

  const sA = (a.x - e0.x) * tx + (a.y - e0.y) * ty;
  const sB = (b.x - e0.x) * tx + (b.y - e0.y) * ty;
  const wA = (a.x - e0.x) * nx + (a.y - e0.y) * ny;
  const wB = (b.x - e0.x) * nx + (b.y - e0.y) * ny;

  let interval: Interval | null = { start: 0, end: 1 };
  interval = clipLinearConstraint(sA, sB - sA, 0, len, interval);
  if (!interval) return null;
  interval = clipLinearConstraint(wA, wB - wA, -radius, radius, interval);
  return interval;
}

function collectSegmentCapsuleIntervals(
  a: Point2D,
  b: Point2D,
  eraserPath: readonly Point2D[],
  radius: number,
): Interval[] {
  const intervals: Interval[] = [];

  if (eraserPath.length === 1) {
    const c = eraserPath[0];
    if (c) {
      const hit = segmentCircleInterval(a, b, c, radius);
      if (hit) intervals.push(hit);
    }
    return intervals;
  }

  for (let k = 0; k < eraserPath.length - 1; k += 1) {
    const e0 = eraserPath[k];
    const e1 = eraserPath[k + 1];
    if (!e0 || !e1) continue;

    const c0 = segmentCircleInterval(a, b, e0, radius);
    if (c0) intervals.push(c0);

    const c1 = segmentCircleInterval(a, b, e1, radius);
    if (c1) intervals.push(c1);

    const rect = segmentOrientedRectInterval(a, b, e0, e1, radius);
    if (rect) intervals.push(rect);
  }

  return intervals;
}

function mergeIntervals(intervals: readonly Interval[]): Interval[] {
  if (intervals.length === 0) {
    return [];
  }

  const sorted = [...intervals].sort((lhs, rhs) => lhs.start - rhs.start);
  const first = sorted[0];
  if (!first) return [];

  const merged: Interval[] = [{ start: first.start, end: first.end }];

  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i];
    const last = merged[merged.length - 1];
    if (!next || !last) continue;

    if (next.start <= last.end + 1e-7) {
      if (next.end > last.end) {
        last.end = next.end;
      }
    } else {
      merged.push({ start: next.start, end: next.end });
    }
  }

  return merged;
}

function complementIntervals(erased: readonly Interval[]): Interval[] {
  if (erased.length === 0) {
    return [{ start: 0, end: 1 }];
  }

  const surviving: Interval[] = [];
  let cursor = 0;

  for (const cut of erased) {
    if (cut.start > cursor + 1e-7) {
      surviving.push({ start: cursor, end: cut.start });
    }
    if (cut.end > cursor) {
      cursor = cut.end;
    }
  }

  if (cursor < 1 - 1e-7) {
    surviving.push({ start: cursor, end: 1 });
  }

  return surviving;
}

function polylineLength(points: readonly Point2D[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    if (prev && curr) {
      length += distanceBetween(prev, curr);
    }
  }
  return length;
}

function pointToSegmentDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= EPSILON) {
    return distanceBetween(p, a);
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

function orientation(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: Point2D, b: Point2D, p: Point2D): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - EPSILON &&
    p.x <= Math.max(a.x, b.x) + EPSILON &&
    p.y >= Math.min(a.y, b.y) - EPSILON &&
    p.y <= Math.max(a.y, b.y) + EPSILON
  );
}

export function segmentsIntersect(a0: Point2D, a1: Point2D, b0: Point2D, b1: Point2D): boolean {
  const o1 = orientation(a0, a1, b0);
  const o2 = orientation(a0, a1, b1);
  const o3 = orientation(b0, b1, a0);
  const o4 = orientation(b0, b1, a1);

  if (
    ((o1 > EPSILON && o2 < -EPSILON) || (o1 < -EPSILON && o2 > EPSILON)) &&
    ((o3 > EPSILON && o4 < -EPSILON) || (o3 < -EPSILON && o4 > EPSILON))
  ) {
    return true;
  }

  if (Math.abs(o1) <= EPSILON && onSegment(a0, a1, b0)) return true;
  if (Math.abs(o2) <= EPSILON && onSegment(a0, a1, b1)) return true;
  if (Math.abs(o3) <= EPSILON && onSegment(b0, b1, a0)) return true;
  if (Math.abs(o4) <= EPSILON && onSegment(b0, b1, a1)) return true;

  return false;
}

function segmentToSegmentDistance(a0: Point2D, a1: Point2D, b0: Point2D, b1: Point2D): number {
  if (segmentsIntersect(a0, a1, b0, b1)) {
    return 0;
  }
  return Math.min(
    pointToSegmentDistance(a0, b0, b1),
    pointToSegmentDistance(a1, b0, b1),
    pointToSegmentDistance(b0, a0, a1),
    pointToSegmentDistance(b1, a0, a1),
  );
}

function pointDistanceToPath(point: Point2D, path: readonly Point2D[]): number {
  const first = path[0];
  if (!first) {
    return Number.POSITIVE_INFINITY;
  }
  if (path.length === 1) {
    return distanceBetween(point, first);
  }
  let minDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < path.length - 1; i += 1) {
    const e0 = path[i];
    const e1 = path[i + 1];
    if (!e0 || !e1) continue;
    const d = pointToSegmentDistance(point, e0, e1);
    if (d < minDist) {
      minDist = d;
    }
  }
  return minDist;
}

/**
 * Precision Eraser (Default): sweeps a circular capsule of radius `eraserSize / 2` along
 * `eraserPath`, splitting `stroke` into 0, 1, or N continuous sub-strokes with exact
 * boundary interpolation and fresh UUID v7 IDs.
 */
export function eraseStrokePrecision(
  stroke: Stroke,
  eraserPath: readonly Point2D[],
  eraserSize: number,
  options: PrecisionEraseOptions = {},
): PrecisionEraseStrokeResult {
  const radius = Math.max(0, eraserSize / 2);
  if (stroke.points.length === 0 || eraserPath.length === 0 || radius <= 0) {
    return { erased: false, resultingStrokes: [stroke] };
  }

  const strokeBounds = computePointsBounds(stroke.points, 0);
  const eraserBounds = computePointsBounds(eraserPath, radius);
  if (!strokeBounds || !eraserBounds || !boundsIntersect(strokeBounds, eraserBounds)) {
    return { erased: false, resultingStrokes: [stroke] };
  }

  if (stroke.points.length === 1) {
    const onlyPt = stroke.points[0];
    if (onlyPt && pointDistanceToPath(onlyPt, eraserPath) <= radius + EPSILON) {
      return { erased: true, resultingStrokes: [] };
    }
    return { erased: false, resultingStrokes: [stroke] };
  }

  const subPolylines: StrokePoint[][] = [];
  let activePolyline: StrokePoint[] | null = null;
  let anyErased = false;

  for (let i = 0; i < stroke.points.length - 1; i += 1) {
    const a = stroke.points[i];
    const b = stroke.points[i + 1];
    if (!a || !b) continue;

    const rawCuts = collectSegmentCapsuleIntervals(a, b, eraserPath, radius);
    const mergedCuts = mergeIntervals(rawCuts);
    if (mergedCuts.length > 0) {
      anyErased = true;
    }

    const surviving = complementIntervals(mergedCuts);
    if (surviving.length === 0) {
      if (activePolyline && activePolyline.length >= 2) {
        subPolylines.push(activePolyline);
      }
      activePolyline = null;
      continue;
    }

    for (const seg of surviving) {
      const startPt = interpolateStrokePoint(a, b, seg.start);
      const endPt = interpolateStrokePoint(a, b, seg.end);

      if (seg.start <= 1e-7 && activePolyline) {
        const lastInActive = activePolyline[activePolyline.length - 1];
        if (!lastInActive || distanceBetween(lastInActive, endPt) > 1e-7) {
          activePolyline.push(endPt);
        }
      } else {
        if (activePolyline && activePolyline.length >= 2) {
          subPolylines.push(activePolyline);
        }
        activePolyline = [startPt, endPt];
      }

      if (seg.end < 1 - 1e-7) {
        if (activePolyline && activePolyline.length >= 2) {
          subPolylines.push(activePolyline);
        }
        activePolyline = null;
      }
    }
  }

  if (activePolyline && activePolyline.length >= 2) {
    subPolylines.push(activePolyline);
  }

  if (!anyErased) {
    return { erased: false, resultingStrokes: [stroke] };
  }

  const idGenerator = options.idGenerator ?? generateUuidV7;
  const now = options.now ?? (() => new Date().toISOString());
  const updatedAt = now();

  const resultingStrokes: Stroke[] = [];
  for (const pts of subPolylines) {
    if (polylineLength(pts) < MIN_SPLIT_STROKE_LENGTH) {
      continue;
    }
    resultingStrokes.push({
      id: idGenerator(),
      createdAt: stroke.createdAt,
      updatedAt,
      tool: stroke.tool,
      color: stroke.color,
      size: stroke.size,
      opacity: stroke.opacity,
      smoothing: stroke.smoothing,
      points: pts,
      anchor:
        stroke.anchor.kind === "card"
          ? { kind: "card", cardId: stroke.anchor.cardId }
          : { kind: "free" },
    });
  }

  return { erased: true, resultingStrokes };
}

/**
 * Applies Precision Eraser across a collection of Strokes, returning the new Stroke array
 * along with removed IDs and newly created split sub-strokes.
 */
export function eraseStrokesPrecision(
  strokes: readonly Stroke[],
  eraserPath: readonly Point2D[],
  eraserSize: number,
  options: PrecisionEraseOptions = {},
): PrecisionEraseBatchResult {
  if (strokes.length === 0 || eraserPath.length === 0 || eraserSize <= 0) {
    return {
      changed: false,
      strokes: [...strokes],
      removedStrokeIds: [],
      addedStrokes: [],
    };
  }

  const nextStrokes: Stroke[] = [];
  const removedStrokeIds: string[] = [];
  const addedStrokes: Stroke[] = [];
  let changed = false;

  for (const stroke of strokes) {
    const res = eraseStrokePrecision(stroke, eraserPath, eraserSize, options);
    if (!res.erased) {
      nextStrokes.push(stroke);
    } else {
      changed = true;
      removedStrokeIds.push(stroke.id);
      for (const sub of res.resultingStrokes) {
        nextStrokes.push(sub);
        addedStrokes.push(sub);
      }
    }
  }

  return {
    changed,
    strokes: nextStrokes,
    removedStrokeIds,
    addedStrokes,
  };
}

/**
 * Whole-Stroke Eraser hit test: bounding-box pre-filter followed by exact
 * segment-to-segment distance check against `eraserSize / 2 + stroke.size / 2`.
 */
export function doesEraserHitStroke(
  stroke: Stroke,
  eraserPath: readonly Point2D[],
  eraserSize: number,
): boolean {
  if (stroke.points.length === 0 || eraserPath.length === 0 || eraserSize <= 0) {
    return false;
  }

  const eraserRadius = eraserSize / 2;
  const strokeBounds = computeStrokeBounds(stroke);
  const eraserBounds = computePointsBounds(eraserPath, eraserRadius);
  if (!strokeBounds || !eraserBounds || !boundsIntersect(strokeBounds, eraserBounds)) {
    return false;
  }

  const hitThreshold = eraserRadius + stroke.size / 2;

  if (stroke.points.length === 1) {
    const onlyPt = stroke.points[0];
    return onlyPt ? pointDistanceToPath(onlyPt, eraserPath) <= hitThreshold + EPSILON : false;
  }

  if (eraserPath.length === 1) {
    const eraserPt = eraserPath[0];
    return eraserPt
      ? pointDistanceToPath(eraserPt, stroke.points) <= hitThreshold + EPSILON
      : false;
  }

  for (let i = 0; i < stroke.points.length - 1; i += 1) {
    const a0 = stroke.points[i];
    const a1 = stroke.points[i + 1];
    if (!a0 || !a1) continue;

    for (let k = 0; k < eraserPath.length - 1; k += 1) {
      const b0 = eraserPath[k];
      const b1 = eraserPath[k + 1];
      if (!b0 || !b1) continue;

      if (segmentToSegmentDistance(a0, a1, b0, b1) <= hitThreshold + EPSILON) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Applies Whole-Stroke Eraser across a collection of Strokes.
 */
export function eraseStrokesWhole(
  strokes: readonly Stroke[],
  eraserPath: readonly Point2D[],
  eraserSize: number,
): WholeEraseBatchResult {
  if (strokes.length === 0 || eraserPath.length === 0 || eraserSize <= 0) {
    return {
      changed: false,
      strokes: [...strokes],
      removedStrokeIds: [],
    };
  }

  const nextStrokes: Stroke[] = [];
  const removedStrokeIds: string[] = [];

  for (const stroke of strokes) {
    if (doesEraserHitStroke(stroke, eraserPath, eraserSize)) {
      removedStrokeIds.push(stroke.id);
    } else {
      nextStrokes.push(stroke);
    }
  }

  return {
    changed: removedStrokeIds.length > 0,
    strokes: nextStrokes,
    removedStrokeIds,
  };
}

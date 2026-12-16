import { segmentsIntersect } from "./eraser";
import {
  type Bounds,
  type LassoTransform,
  type Point2D,
  type Stroke,
  type StrokePoint,
  boundsIntersect,
  computePointsBounds,
  computeStrokeBounds,
  distanceBetween,
  unionBounds,
} from "./types";

const EPSILON = 1e-9;

function isPointOnSegment(point: Point2D, a: Point2D, b: Point2D): boolean {
  const cross = (point.y - a.y) * (b.x - a.x) - (point.x - a.x) * (b.y - a.y);
  if (Math.abs(cross) > 1e-7) {
    return false;
  }
  return (
    point.x >= Math.min(a.x, b.x) - 1e-7 &&
    point.x <= Math.max(a.x, b.x) + 1e-7 &&
    point.y >= Math.min(a.y, b.y) - 1e-7 &&
    point.y <= Math.max(a.y, b.y) + 1e-7
  );
}

/**
 * Ray-casting point-in-polygon test (inclusive of polygon boundary).
 * Returns false for degenerate polygons with fewer than 3 vertices.
 */
export function isPointInPolygon(point: Point2D, polygon: readonly Point2D[]): boolean {
  const count = polygon.length;
  if (count < 3) {
    return false;
  }

  let inside = false;
  for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (!pi || !pj) continue;

    if (isPointOnSegment(point, pj, pi)) {
      return true;
    }

    const intersects =
      pi.y > point.y !== pj.y > point.y &&
      point.x < ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y) + pi.x;

    if (intersects) {
      inside = !inside;
    }
  }

  return inside;
}

/**
 * Computes the arc-length midpoint of a Stroke polyline.
 */
export function computeStrokeMidpoint(points: readonly StrokePoint[]): Point2D | null {
  const first = points[0];
  if (!first) {
    return null;
  }
  if (points.length === 1) {
    return { x: first.x, y: first.y };
  }

  let totalLength = 0;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    if (prev && curr) {
      totalLength += distanceBetween(prev, curr);
    }
  }

  if (totalLength <= EPSILON) {
    return { x: first.x, y: first.y };
  }

  const halfLength = totalLength / 2;
  let traversed = 0;

  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    if (!prev || !curr) continue;
    const segLen = distanceBetween(prev, curr);
    if (traversed + segLen >= halfLength) {
      const ratio = segLen > EPSILON ? (halfLength - traversed) / segLen : 0;
      return {
        x: prev.x + (curr.x - prev.x) * ratio,
        y: prev.y + (curr.y - prev.y) * ratio,
      };
    }
    traversed += segLen;
  }

  const last = points[points.length - 1];
  return last ? { x: last.x, y: last.y } : { x: first.x, y: first.y };
}

/**
 * Spec 02 Lasso semantics: selects a Stroke if its arc-length midpoint OR >= 50% of its
 * points fall inside the closed Lasso polygon.
 */
export function doesStrokeMatchLasso(stroke: Stroke, polygon: readonly Point2D[]): boolean {
  if (stroke.points.length === 0 || polygon.length < 3) {
    return false;
  }

  const strokeBounds = computePointsBounds(stroke.points);
  const polyBounds = computePointsBounds(polygon);
  if (!strokeBounds || !polyBounds || !boundsIntersect(strokeBounds, polyBounds)) {
    return false;
  }

  const midpoint = computeStrokeMidpoint(stroke.points);
  if (midpoint && isPointInPolygon(midpoint, polygon)) {
    return true;
  }

  let insideCount = 0;
  for (const pt of stroke.points) {
    if (isPointInPolygon(pt, polygon)) {
      insideCount += 1;
    }
  }

  return insideCount / stroke.points.length >= 0.5;
}

export function isPointInBounds(point: Point2D, bounds: Bounds): boolean {
  return (
    point.x >= bounds.minX - EPSILON &&
    point.x <= bounds.maxX + EPSILON &&
    point.y >= bounds.minY - EPSILON &&
    point.y <= bounds.maxY + EPSILON
  );
}

/**
 * Tests whether a rectangular Bounds (e.g., a Card on a Canvas) intersects a closed Lasso polygon.
 */
export function doesBoundsMatchLasso(bounds: Bounds, polygon: readonly Point2D[]): boolean {
  if (polygon.length < 3) {
    return false;
  }

  const polyBounds = computePointsBounds(polygon);
  if (!polyBounds || !boundsIntersect(bounds, polyBounds)) {
    return false;
  }

  const topLeft: Point2D = { x: bounds.minX, y: bounds.minY };
  const topRight: Point2D = { x: bounds.maxX, y: bounds.minY };
  const bottomRight: Point2D = { x: bounds.maxX, y: bounds.maxY };
  const bottomLeft: Point2D = { x: bounds.minX, y: bounds.maxY };
  const corners: readonly Point2D[] = [topLeft, topRight, bottomRight, bottomLeft];

  const center: Point2D = {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
  };

  if (isPointInPolygon(center, polygon)) {
    return true;
  }

  for (const corner of corners) {
    if (isPointInPolygon(corner, polygon)) {
      return true;
    }
  }

  for (const vertex of polygon) {
    if (isPointInBounds(vertex, bounds)) {
      return true;
    }
  }

  const rectEdges: readonly [Point2D, Point2D][] = [
    [topLeft, topRight],
    [topRight, bottomRight],
    [bottomRight, bottomLeft],
    [bottomLeft, topLeft],
  ];

  for (let i = 0; i < polygon.length; i += 1) {
    const p0 = polygon[i];
    const p1 = polygon[(i + 1) % polygon.length];
    if (!p0 || !p1) continue;

    for (const [r0, r1] of rectEdges) {
      if (segmentsIntersect(p0, p1, r0, r1)) {
        return true;
      }
    }
  }

  return false;
}

export function selectStrokesByLasso(
  strokes: readonly Stroke[],
  polygon: readonly Point2D[],
): string[] {
  if (polygon.length < 3) {
    return [];
  }
  const selected: string[] = [];
  for (const stroke of strokes) {
    if (doesStrokeMatchLasso(stroke, polygon)) {
      selected.push(stroke.id);
    }
  }
  return selected;
}

export function selectBoundsByLasso<T extends { id: string; bounds: Bounds }>(
  items: readonly T[],
  polygon: readonly Point2D[],
): string[] {
  if (polygon.length < 3) {
    return [];
  }
  const selected: string[] = [];
  for (const item of items) {
    if (doesBoundsMatchLasso(item.bounds, polygon)) {
      selected.push(item.id);
    }
  }
  return selected;
}

export function computeSelectionBounds(
  strokes: readonly Stroke[],
  selectedIds: ReadonlySet<string>,
): Bounds | null {
  const boundsList: Bounds[] = [];
  for (const stroke of strokes) {
    if (!selectedIds.has(stroke.id)) continue;
    const b = computeStrokeBounds(stroke);
    if (b) boundsList.push(b);
  }
  return unionBounds(boundsList);
}

/**
 * Applies a pure immutable LassoTransform (translate, scale, or recolor) to a single Stroke.
 */
export function transformStroke(
  stroke: Stroke,
  transform: LassoTransform,
  updatedAt: string = stroke.updatedAt,
): Stroke {
  switch (transform.kind) {
    case "translate":
      return {
        ...stroke,
        updatedAt,
        points: stroke.points.map((pt) => ({
          ...pt,
          x: pt.x + transform.dx,
          y: pt.y + transform.dy,
        })),
      };

    case "scale": {
      const sizeScale = Math.sqrt(Math.abs(transform.scaleX * transform.scaleY));
      const nextSize = Math.max(0.5, stroke.size * (sizeScale > EPSILON ? sizeScale : 1));
      return {
        ...stroke,
        updatedAt,
        size: nextSize,
        points: stroke.points.map((pt) => ({
          ...pt,
          x: transform.originX + (pt.x - transform.originX) * transform.scaleX,
          y: transform.originY + (pt.y - transform.originY) * transform.scaleY,
        })),
      };
    }

    case "recolor":
      return {
        ...stroke,
        updatedAt,
        color: transform.color,
      };
  }
}

/**
 * Applies a LassoTransform to all Strokes whose IDs are in `selectedIds`, returning a new
 * array while keeping unselected Strokes intact by reference.
 */
export function transformStrokes(
  strokes: readonly Stroke[],
  selectedIds: ReadonlySet<string>,
  transform: LassoTransform,
  updatedAt?: string,
): Stroke[] {
  if (selectedIds.size === 0) {
    return [...strokes];
  }
  return strokes.map((stroke) =>
    selectedIds.has(stroke.id) ? transformStroke(stroke, transform, updatedAt) : stroke,
  );
}

import type { EntityMetadata } from "../common";

export interface Point2D {
  x: number;
  y: number;
}

export interface StrokePoint extends Point2D {
  /** Normalized [0.0 .. 1.0]; mouse input defaults to 0.5. */
  pressure: number;
  /** Degrees [-90 .. 90]; 0 when unsupported. */
  tiltX: number;
  /** Degrees [-90 .. 90]; 0 when unsupported. */
  tiltY: number;
  /** Milliseconds relative to stroke start. */
  t: number;
}

export type DrawingToolKind = "pen" | "pencil" | "highlighter";

export type InkToolKind = "select" | DrawingToolKind | "eraser" | "laser" | "lasso";

export type EraserMode = "precision" | "stroke";

export type StrokeAnchor = { kind: "free" } | { kind: "card"; cardId: string };

export interface Stroke extends EntityMetadata {
  tool: DrawingToolKind;
  color: string;
  /** Base diameter in world/page logical pixels. */
  size: number;
  /** [0.05 .. 1.0] */
  opacity: number;
  /** [0.0 .. 1.0], persisted so re-rendering stays deterministic. */
  smoothing: number;
  points: StrokePoint[];
  anchor: StrokeAnchor;
}

export interface InkToolConfig {
  tool: InkToolKind;
  color: string;
  size: number;
  opacity: number;
  smoothing: number;
  eraserMode: EraserMode;
  highlighterStraightLine: boolean;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface PencilStamp {
  x: number;
  y: number;
  radiusX: number;
  radiusY: number;
  /** Radians. */
  angle: number;
  opacity: number;
}

export type LassoTransform =
  | { kind: "translate"; dx: number; dy: number }
  | { kind: "scale"; originX: number; originY: number; scaleX: number; scaleY: number }
  | { kind: "recolor"; color: string };

export const DEFAULT_MOUSE_PRESSURE = 0.5;
export const DEFAULT_HIGHLIGHTER_OPACITY = 0.35;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isDrawingToolKind(value: unknown): value is DrawingToolKind {
  return value === "pen" || value === "pencil" || value === "highlighter";
}

export function isStrokeAnchor(value: unknown): value is StrokeAnchor {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  if (candidate["kind"] === "free") {
    return true;
  }
  return candidate["kind"] === "card" && typeof candidate["cardId"] === "string";
}

export function isStrokePoint(value: unknown): value is StrokePoint {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const pt = value as Record<string, unknown>;
  return (
    isFiniteNumber(pt["x"]) &&
    isFiniteNumber(pt["y"]) &&
    isFiniteNumber(pt["pressure"]) &&
    isFiniteNumber(pt["tiltX"]) &&
    isFiniteNumber(pt["tiltY"]) &&
    isFiniteNumber(pt["t"])
  );
}

export function isStroke(value: unknown): value is Stroke {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const item = value as Record<string, unknown>;
  return (
    typeof item["id"] === "string" &&
    typeof item["createdAt"] === "string" &&
    typeof item["updatedAt"] === "string" &&
    isDrawingToolKind(item["tool"]) &&
    typeof item["color"] === "string" &&
    isFiniteNumber(item["size"]) &&
    isFiniteNumber(item["opacity"]) &&
    isFiniteNumber(item["smoothing"]) &&
    isStrokeAnchor(item["anchor"]) &&
    Array.isArray(item["points"]) &&
    item["points"].every(isStrokePoint)
  );
}

export function parseStoredStrokes(raw: readonly unknown[]): Stroke[] {
  const valid: Stroke[] = [];
  for (const item of raw) {
    if (isStroke(item)) {
      valid.push(item);
    }
  }
  return valid;
}

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function distanceBetween(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function computePointsBounds(points: readonly Point2D[], padding = 0): Bounds | null {
  const first = points[0];
  if (!first) {
    return null;
  }

  let minX = first.x;
  let minY = first.y;
  let maxX = first.x;
  let maxY = first.y;

  for (let i = 1; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt) continue;
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }

  return {
    minX: minX - padding,
    minY: minY - padding,
    maxX: maxX + padding,
    maxY: maxY + padding,
  };
}

export function computeStrokeBounds(stroke: Stroke): Bounds | null {
  return computePointsBounds(stroke.points, stroke.size / 2);
}

export function expandBounds(bounds: Bounds, margin: number): Bounds {
  return {
    minX: bounds.minX - margin,
    minY: bounds.minY - margin,
    maxX: bounds.maxX + margin,
    maxY: bounds.maxY + margin,
  };
}

export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function unionBounds(boundsList: readonly Bounds[]): Bounds | null {
  const first = boundsList[0];
  if (!first) {
    return null;
  }

  let minX = first.minX;
  let minY = first.minY;
  let maxX = first.maxX;
  let maxY = first.maxY;

  for (let i = 1; i < boundsList.length; i += 1) {
    const b = boundsList[i];
    if (!b) continue;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }

  return { minX, minY, maxX, maxY };
}

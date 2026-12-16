import {
  DEFAULT_MOUSE_PRESSURE,
  type PencilStamp,
  type Point2D,
  type StrokePoint,
  clamp,
  distanceBetween,
} from "./types";

export interface SmoothingOptions {
  /** Minimum point spacing in world/page logical pixels at zoom = 1. */
  minDistance?: number;
  /** Current viewport zoom; effective decimation distance scales inversely with zoom. */
  zoom?: number;
}

export interface PenOutlineOptions {
  /** Base stroke diameter in logical pixels. */
  size: number;
  /** Smoothing factor in [0.0 .. 1.0]. Defaults to 0 (assumes pre-smoothed or raw). */
  smoothing?: number;
  /** Pressure sensitivity in [0.0 .. 0.9]. Defaults to 0.55. */
  thinning?: number;
  /** Entry taper length in logical pixels. Defaults to 0. */
  taperStart?: number;
  /** Exit taper length in logical pixels. Defaults to 0. */
  taperEnd?: number;
  /** Viewport zoom for inverse decimation scaling. Defaults to 1. */
  zoom?: number;
  /** Base minimum decimation distance at zoom = 1. Defaults to 0.5. */
  minDistance?: number;
}

export interface PencilStampOptions {
  /** Base diameter in logical pixels. */
  size: number;
  /** Smoothing factor in [0.0 .. 1.0]. Defaults to 0. */
  smoothing?: number;
  /** Base tool opacity in [0.05 .. 1.0]. Defaults to 1. */
  opacity?: number;
  /** Viewport zoom for inverse decimation scaling. Defaults to 1. */
  zoom?: number;
}

export interface HighlighterProcessOptions {
  /** Smoothing factor in [0.0 .. 1.0]. Defaults to 0. */
  smoothing?: number;
  /** Snap start-to-end into a straight segment. Defaults to false. */
  straightLine?: boolean;
  /** When straightLine is true, snap angle to nearest snapDegrees increment. Defaults to false. */
  angleSnap?: boolean;
  /** Angle increment in degrees when angleSnap is enabled. Defaults to 15. */
  snapDegrees?: number;
  /** Viewport zoom for inverse decimation scaling. Defaults to 1. */
  zoom?: number;
}

const DEFAULT_SAMPLE_DT_SEC = 1 / 120;
const MIN_DT_SEC = 1 / 1000;
const EPSILON = 1e-6;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lowPassAlpha(cutoffHz: number, dtSec: number): number {
  const safeCutoff = Math.max(cutoffHz, EPSILON);
  const tau = 1 / (2 * Math.PI * safeCutoff);
  return 1 / (1 + tau / dtSec);
}

/**
 * 1D One-Euro adaptive low-pass filter (Casiez et al., CHI 2012).
 * Smooths slow micro-jitter while keeping fast intentional strokes responsive.
 */
export class OneEuroFilter1D {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;

  private initialized = false;
  private lastValue = 0;
  private lastDerivative = 0;
  private lastTimeSec = 0;

  constructor(minCutoff: number, beta: number, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  reset(): void {
    this.initialized = false;
    this.lastValue = 0;
    this.lastDerivative = 0;
    this.lastTimeSec = 0;
  }

  filter(value: number, timeSec: number): number {
    if (!this.initialized) {
      this.initialized = true;
      this.lastValue = value;
      this.lastDerivative = 0;
      this.lastTimeSec = timeSec;
      return value;
    }

    const rawDt = timeSec - this.lastTimeSec;
    const dt = rawDt > MIN_DT_SEC ? rawDt : DEFAULT_SAMPLE_DT_SEC;
    this.lastTimeSec = rawDt > MIN_DT_SEC ? timeSec : this.lastTimeSec + dt;

    const rawDerivative = (value - this.lastValue) / dt;
    const dAlpha = lowPassAlpha(this.dCutoff, dt);
    const filteredDerivative = lerp(this.lastDerivative, rawDerivative, dAlpha);
    this.lastDerivative = filteredDerivative;

    const dynamicCutoff = this.minCutoff + this.beta * Math.abs(filteredDerivative);
    const alpha = lowPassAlpha(dynamicCutoff, dt);
    const filteredValue = lerp(this.lastValue, value, alpha);
    this.lastValue = filteredValue;

    return filteredValue;
  }
}

/**
 * Streaming One-Euro filter for StrokePoint (x, y, pressure).
 * Usable both for batch smoothing and live pointermove filtering.
 */
export class StrokePointFilter {
  private readonly smoothing: number;
  private readonly xFilter: OneEuroFilter1D;
  private readonly yFilter: OneEuroFilter1D;
  private readonly pressureFilter: OneEuroFilter1D;

  constructor(smoothing: number) {
    this.smoothing = clamp(smoothing, 0, 1);
    const s = this.smoothing;
    const minCutoff = 10 * Math.pow(0.08, s);
    const beta = 0.025 * Math.pow(0.15, s);
    this.xFilter = new OneEuroFilter1D(minCutoff, beta, 1.0);
    this.yFilter = new OneEuroFilter1D(minCutoff, beta, 1.0);

    const pressureMinCutoff = 1.5 + (1 - s) * 6.0;
    this.pressureFilter = new OneEuroFilter1D(pressureMinCutoff, 0.05, 1.0);
  }

  reset(): void {
    this.xFilter.reset();
    this.yFilter.reset();
    this.pressureFilter.reset();
  }

  filter(point: StrokePoint): StrokePoint {
    if (this.smoothing <= 0) {
      return { ...point };
    }
    const timeSec = point.t / 1000;
    const pressure = clamp(
      Number.isFinite(point.pressure) ? point.pressure : DEFAULT_MOUSE_PRESSURE,
      0,
      1,
    );
    return {
      x: this.xFilter.filter(point.x, timeSec),
      y: this.yFilter.filter(point.y, timeSec),
      pressure: clamp(this.pressureFilter.filter(pressure, timeSec), 0, 1),
      tiltX: point.tiltX,
      tiltY: point.tiltY,
      t: point.t,
    };
  }
}

/**
 * Discards redundant points closer than minDistance / max(zoom, 0.05).
 * Always preserves the first and last point when at least 2 points are provided.
 */
export function decimatePoints(
  points: readonly StrokePoint[],
  minDistance: number,
  zoom = 1,
): StrokePoint[] {
  if (points.length <= 2) {
    return points.map((p) => ({ ...p }));
  }

  const effectiveZoom = Math.max(zoom, 0.05);
  const threshold = Math.max(0, minDistance) / effectiveZoom;
  if (threshold <= 0) {
    return points.map((p) => ({ ...p }));
  }

  const first = points[0];
  if (!first) {
    return [];
  }

  const result: StrokePoint[] = [{ ...first }];
  let lastKept = first;

  for (let i = 1; i < points.length - 1; i += 1) {
    const pt = points[i];
    if (!pt) continue;
    if (distanceBetween(lastKept, pt) >= threshold) {
      result.push({ ...pt });
      lastKept = pt;
    }
  }

  const last = points[points.length - 1];
  if (last) {
    if (distanceBetween(lastKept, last) > EPSILON || result.length === 1) {
      result.push({ ...last });
    }
  }

  return result;
}

/**
 * Runs minimum-distance decimation followed by One-Euro adaptive filtering.
 * When smoothing === 0, returns points without altering coordinates or pressure.
 */
export function smoothStrokePoints(
  points: readonly StrokePoint[],
  smoothing: number,
  options: SmoothingOptions = {},
): StrokePoint[] {
  const clampedSmoothing = clamp(smoothing, 0, 1);
  if (points.length === 0) {
    return [];
  }

  const minDistance = options.minDistance ?? 0;
  const zoom = options.zoom ?? 1;
  const working = minDistance > 0 ? decimatePoints(points, minDistance, zoom) : points;

  if (clampedSmoothing <= 0 || working.length <= 1) {
    return working.map((p) => ({ ...p }));
  }

  const filter = new StrokePointFilter(clampedSmoothing);
  return working.map((pt) => filter.filter(pt));
}

function knotDelta(a: Point2D, b: Point2D): number {
  const d = distanceBetween(a, b);
  return Math.max(Math.sqrt(d), 1e-3);
}

function evalCentripetalCatmullRom(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  u: number,
): Point2D {
  const t0 = 0;
  const t1 = t0 + knotDelta(p0, p1);
  const t2 = t1 + knotDelta(p1, p2);
  const t3 = t2 + knotDelta(p2, p3);

  const t = lerp(t1, t2, u);

  const a1x = ((t1 - t) / (t1 - t0)) * p0.x + ((t - t0) / (t1 - t0)) * p1.x;
  const a1y = ((t1 - t) / (t1 - t0)) * p0.y + ((t - t0) / (t1 - t0)) * p1.y;

  const a2x = ((t2 - t) / (t2 - t1)) * p1.x + ((t - t1) / (t2 - t1)) * p2.x;
  const a2y = ((t2 - t) / (t2 - t1)) * p1.y + ((t - t1) / (t2 - t1)) * p2.y;

  const a3x = ((t3 - t) / (t3 - t2)) * p2.x + ((t - t2) / (t3 - t2)) * p3.x;
  const a3y = ((t3 - t) / (t3 - t2)) * p2.y + ((t - t2) / (t3 - t2)) * p3.y;

  const b1x = ((t2 - t) / (t2 - t0)) * a1x + ((t - t0) / (t2 - t0)) * a2x;
  const b1y = ((t2 - t) / (t2 - t0)) * a1y + ((t - t0) / (t2 - t0)) * a2y;

  const b2x = ((t3 - t) / (t3 - t1)) * a2x + ((t - t1) / (t3 - t1)) * a3x;
  const b2y = ((t3 - t) / (t3 - t1)) * a2y + ((t - t1) / (t3 - t1)) * a3y;

  const cx = ((t2 - t) / (t2 - t1)) * b1x + ((t - t1) / (t2 - t1)) * b2x;
  const cy = ((t2 - t) / (t2 - t1)) * b1y + ((t - t1) / (t2 - t1)) * b2y;

  return { x: cx, y: cy };
}

/**
 * Resamples a polyline along a centripetal Catmull-Rom spline (alpha = 0.5)
 * to eliminate polygonal kinks while avoiding cusps on sharp corners.
 */
export function resampleCatmullRom(points: readonly StrokePoint[], spacing = 2): StrokePoint[] {
  if (points.length <= 1) {
    return points.map((p) => ({ ...p }));
  }

  const safeSpacing = Math.max(spacing, 0.25);

  if (points.length === 2) {
    const a = points[0];
    const b = points[1];
    if (!a || !b) return [];
    const dist = distanceBetween(a, b);
    const steps = clamp(Math.ceil(dist / safeSpacing), 1, 64);
    const out: StrokePoint[] = [{ ...a }];
    for (let s = 1; s <= steps; s += 1) {
      const u = s / steps;
      out.push({
        x: lerp(a.x, b.x, u),
        y: lerp(a.y, b.y, u),
        pressure: lerp(a.pressure, b.pressure, u),
        tiltX: lerp(a.tiltX, b.tiltX, u),
        tiltY: lerp(a.tiltY, b.tiltY, u),
        t: lerp(a.t, b.t, u),
      });
    }
    return out;
  }

  const first = points[0];
  const second = points[1];
  const prevLast = points[points.length - 2];
  const last = points[points.length - 1];
  if (!first || !second || !prevLast || !last) {
    return [];
  }

  const phantomStart: Point2D = {
    x: 2 * first.x - second.x,
    y: 2 * first.y - second.y,
  };
  const phantomEnd: Point2D = {
    x: 2 * last.x - prevLast.x,
    y: 2 * last.y - prevLast.y,
  };

  const result: StrokePoint[] = [{ ...first }];

  for (let i = 0; i < points.length - 1; i += 1) {
    const p1 = points[i];
    const p2 = points[i + 1];
    if (!p1 || !p2) continue;

    const p0: Point2D = points[i - 1] ?? phantomStart;
    const p3: Point2D = points[i + 2] ?? phantomEnd;

    const segDist = distanceBetween(p1, p2);
    const steps = clamp(Math.ceil(segDist / safeSpacing), 1, 64);

    for (let s = 1; s <= steps; s += 1) {
      const u = s / steps;
      const pos = s === steps ? { x: p2.x, y: p2.y } : evalCentripetalCatmullRom(p0, p1, p2, p3, u);
      result.push({
        x: pos.x,
        y: pos.y,
        pressure: lerp(p1.pressure, p2.pressure, u),
        tiltX: lerp(p1.tiltX, p2.tiltX, u),
        tiltY: lerp(p1.tiltY, p2.tiltY, u),
        t: lerp(p1.t, p2.t, u),
      });
    }
  }

  return result;
}

function pressureToRadius(baseSize: number, pressure: number, thinning: number): number {
  const p = clamp(Number.isFinite(pressure) ? pressure : DEFAULT_MOUSE_PRESSURE, 0, 1);
  const k = clamp(thinning, 0, 0.9);
  const baseRadius = Math.max(baseSize, 0.5) / 2;
  // At mouse default pressure = 0.5, factor is exactly 1.0.
  return baseRadius * (1 - k + 2 * k * p);
}

function buildCirclePolygon(center: Point2D, radius: number, segments = 12): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 0; i < segments; i += 1) {
    const angle = (i / segments) * Math.PI * 2;
    out.push({
      x: center.x + Math.cos(angle) * radius,
      y: center.y + Math.sin(angle) * radius,
    });
  }
  return out;
}

function buildCapArc(
  center: Point2D,
  startAngle: number,
  endAngle: number,
  radius: number,
  steps = 6,
): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 1; i < steps; i += 1) {
    const angle = lerp(startAngle, endAngle, i / steps);
    out.push({
      x: center.x + Math.cos(angle) * radius,
      y: center.y + Math.sin(angle) * radius,
    });
  }
  return out;
}

/**
 * Generates a closed variable-width polygon outline for the Pen Ink Tool.
 * Modulates stroke width smoothly from pressure [0..1] and falls back gracefully
 * to balanced base width at mouse pressure (0.5).
 */
export function generatePenOutline(
  points: readonly StrokePoint[],
  options: PenOutlineOptions,
): Point2D[] {
  if (points.length === 0) {
    return [];
  }

  const thinning = options.thinning ?? 0.55;
  const smoothing = options.smoothing ?? 0;
  const zoom = options.zoom ?? 1;
  const minDistance = options.minDistance ?? 0.5;
  const taperStart = Math.max(0, options.taperStart ?? 0);
  const taperEnd = Math.max(0, options.taperEnd ?? 0);

  const smoothed = smoothStrokePoints(points, smoothing, { minDistance, zoom });
  const spacing = Math.max(0.75, Math.min(2.5, options.size * 0.35));
  const sampled = resampleCatmullRom(smoothed, spacing);

  const first = sampled[0];
  if (!first) {
    return [];
  }

  // Deduplicate consecutive identical points for clean tangent computation.
  const clean: StrokePoint[] = [first];
  for (let i = 1; i < sampled.length; i += 1) {
    const pt = sampled[i];
    const prev = clean[clean.length - 1];
    if (pt && prev && distanceBetween(prev, pt) > EPSILON) {
      clean.push(pt);
    }
  }

  if (clean.length === 1) {
    const dotRadius = pressureToRadius(options.size, first.pressure, thinning);
    return buildCirclePolygon(first, dotRadius, 12);
  }

  // Compute cumulative arc length for smooth start/end tapering.
  const arcLengths: number[] = [0];
  let totalLength = 0;
  for (let i = 1; i < clean.length; i += 1) {
    const prev = clean[i - 1];
    const curr = clean[i];
    if (prev && curr) {
      totalLength += distanceBetween(prev, curr);
    }
    arcLengths.push(totalLength);
  }

  const leftRail: Point2D[] = [];
  const rightRail: Point2D[] = [];
  let startNormalAngle = 0;
  let endNormalAngle = 0;
  let startRadius = 0;
  let endRadius = 0;

  for (let i = 0; i < clean.length; i += 1) {
    const curr = clean[i];
    if (!curr) continue;
    const prev = clean[i - 1] ?? curr;
    const next = clean[i + 1] ?? curr;

    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const len = Math.hypot(tx, ty);
    if (len > EPSILON) {
      tx /= len;
      ty /= len;
    } else {
      tx = 1;
      ty = 0;
    }

    // Left normal (-ty, tx)
    const nx = -ty;
    const ny = tx;

    let radius = pressureToRadius(options.size, curr.pressure, thinning);
    const distFromStart = arcLengths[i] ?? 0;
    const distFromEnd = totalLength - distFromStart;

    if (taperStart > 0 && distFromStart < taperStart) {
      radius *= Math.max(0.15, distFromStart / taperStart);
    }
    if (taperEnd > 0 && distFromEnd < taperEnd) {
      radius *= Math.max(0.15, distFromEnd / taperEnd);
    }

    if (i === 0) {
      startNormalAngle = Math.atan2(ny, nx);
      startRadius = radius;
    }
    if (i === clean.length - 1) {
      endNormalAngle = Math.atan2(ny, nx);
      endRadius = radius;
    }

    leftRail.push({ x: curr.x + nx * radius, y: curr.y + ny * radius });
    rightRail.push({ x: curr.x - nx * radius, y: curr.y - ny * radius });
  }

  const firstPt = clean[0];
  const lastPt = clean[clean.length - 1];
  if (!firstPt || !lastPt) {
    return [];
  }

  // End cap sweeps from left rail (+normal) through forward tangent to right rail (-normal).
  const endCap = buildCapArc(lastPt, endNormalAngle, endNormalAngle - Math.PI, endRadius, 6);
  // Start cap sweeps from right rail (-normal) through backward tangent to left rail (+normal).
  const startCap = buildCapArc(
    firstPt,
    startNormalAngle + Math.PI,
    startNormalAngle,
    startRadius,
    6,
  );

  const outline: Point2D[] = [];
  for (const pt of leftRail) outline.push(pt);
  for (const pt of endCap) outline.push(pt);
  for (let i = rightRail.length - 1; i >= 0; i -= 1) {
    const pt = rightRail[i];
    if (pt) outline.push(pt);
  }
  for (const pt of startCap) outline.push(pt);

  return outline;
}

/**
 * Computes graphite stamp positions, elliptical tilt shading geometry, and pressure-modulated
 * opacity along a smoothed Pencil stroke.
 */
export function generatePencilStamps(
  points: readonly StrokePoint[],
  options: PencilStampOptions,
): PencilStamp[] {
  if (points.length === 0) {
    return [];
  }

  const baseSize = Math.max(options.size, 0.5);
  const baseOpacity = clamp(options.opacity ?? 1, 0.05, 1);
  const smoothing = options.smoothing ?? 0;
  const zoom = options.zoom ?? 1;

  const smoothed = smoothStrokePoints(points, smoothing, { minDistance: 0.4, zoom });
  const stampSpacing = Math.max(0.75, baseSize * 0.25);
  const resampled = resampleCatmullRom(smoothed, stampSpacing);

  const stamps: PencilStamp[] = [];
  for (let i = 0; i < resampled.length; i += 1) {
    const pt = resampled[i];
    if (!pt) continue;

    const pressure = clamp(
      Number.isFinite(pt.pressure) ? pt.pressure : DEFAULT_MOUSE_PRESSURE,
      0,
      1,
    );
    const tiltMag = clamp(Math.hypot(pt.tiltX, pt.tiltY) / 90, 0, 1);

    const baseRadius = (baseSize / 2) * (0.65 + 0.55 * pressure);
    // Shading with a tilted stylus widens and elongates the graphite contact patch.
    const radiusX = baseRadius * (1 + tiltMag * 1.25);
    const radiusY = baseRadius * (1 + tiltMag * 0.35);

    let angle = 0;
    if (tiltMag > 0.05) {
      angle = Math.atan2(pt.tiltY, pt.tiltX);
    } else {
      const prev = resampled[i - 1] ?? pt;
      const next = resampled[i + 1] ?? pt;
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      if (Math.hypot(dx, dy) > EPSILON) {
        angle = Math.atan2(dy, dx);
      }
    }

    // Heavier pressure darkens graphite; high tilt spreads pigment softer.
    const stampOpacity = clamp(
      baseOpacity * (0.35 + 0.65 * pressure) * (1 - tiltMag * 0.35),
      0.05,
      1,
    );

    stamps.push({
      x: pt.x,
      y: pt.y,
      radiusX,
      radiusY,
      angle,
      opacity: stampOpacity,
    });
  }

  return stamps;
}

/**
 * Snaps a Highlighter stroke to a clean straight segment from start to end.
 * When angleSnap is true, snaps the segment angle to the nearest snapDegrees increment (default 15 deg).
 */
export function snapHighlighterLine(
  start: StrokePoint,
  end: StrokePoint,
  angleSnap = false,
  snapDegrees = 15,
): [StrokePoint, StrokePoint] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);

  if (!angleSnap || length <= EPSILON || snapDegrees <= 0) {
    return [{ ...start }, { ...end }];
  }

  const snapRad = (snapDegrees * Math.PI) / 180;
  const rawAngle = Math.atan2(dy, dx);
  const snappedAngle = Math.round(rawAngle / snapRad) * snapRad;

  const snappedEnd: StrokePoint = {
    ...end,
    x: start.x + Math.cos(snappedAngle) * length,
    y: start.y + Math.sin(snappedAngle) * length,
  };

  return [{ ...start }, snappedEnd];
}

/**
 * Processes raw Highlighter points: either snaps to a straight line (optionally 15-degree snapped)
 * or smooths and resamples the ribbon centerline.
 */
export function processHighlighterPoints(
  points: readonly StrokePoint[],
  options: HighlighterProcessOptions = {},
): StrokePoint[] {
  if (points.length === 0) {
    return [];
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) {
    return [];
  }

  if (options.straightLine) {
    if (points.length === 1) {
      return [{ ...first }];
    }
    return snapHighlighterLine(first, last, options.angleSnap ?? false, options.snapDegrees ?? 15);
  }

  const smoothed = smoothStrokePoints(points, options.smoothing ?? 0, {
    minDistance: 0.5,
    zoom: options.zoom ?? 1,
  });
  return resampleCatmullRom(smoothed, 2);
}

import { describe, expect, it } from "vitest";
import {
  DEFAULT_MOUSE_PRESSURE,
  type StrokePoint,
  decimatePoints,
  generatePenOutline,
  generatePencilStamps,
  processHighlighterPoints,
  resampleCatmullRom,
  smoothStrokePoints,
  snapHighlighterLine,
} from "../index";

function makePoint(
  x: number,
  y: number,
  t: number,
  pressure = DEFAULT_MOUSE_PRESSURE,
  tiltX = 0,
  tiltY = 0,
): StrokePoint {
  return { x, y, pressure, tiltX, tiltY, t };
}

function outlineWidthAtX(outline: readonly { x: number; y: number }[], targetX: number): number {
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of outline) {
    if (Math.abs(pt.x - targetX) <= 3) {
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }
  return maxY - minY;
}

describe("ink-engine smoothing & stroke geometry", () => {
  describe("decimatePoints", () => {
    it("discards redundant points while preserving endpoints and scaling inversely with zoom", () => {
      const dense: StrokePoint[] = [];
      for (let i = 0; i <= 20; i += 1) {
        dense.push(makePoint(i * 1, 0, i * 8));
      }

      const atZoom1 = decimatePoints(dense, 4, 1);
      const atZoom4 = decimatePoints(dense, 4, 4);

      expect(atZoom1[0]).toEqual(dense[0]);
      expect(atZoom1[atZoom1.length - 1]).toEqual(dense[dense.length - 1]);
      expect(atZoom1.length).toBeLessThan(dense.length);
      // Higher zoom lowers effective epsilon so zoomed-in writing retains more points.
      expect(atZoom4.length).toBeGreaterThan(atZoom1.length);
    });
  });

  describe("smoothStrokePoints (One-Euro Filter)", () => {
    it("returns raw coordinates and pressure unmodified when smoothing is 0", () => {
      const raw: StrokePoint[] = [
        makePoint(0, 0, 0, 0.2),
        makePoint(10, 5, 16, 0.8),
        makePoint(20, -4, 32, 0.4),
      ];
      const result = smoothStrokePoints(raw, 0);
      expect(result).toEqual(raw);
    });

    it("visibly reduces synthetic high-frequency jitter with higher smoothing producing smoother output", () => {
      const jittery: StrokePoint[] = [];
      for (let i = 0; i <= 60; i += 1) {
        const jitterY = i === 0 ? 0 : (i % 2 === 0 ? 1 : -1) * 3.0;
        jittery.push(makePoint(i * 2, jitterY, i * 16, 0.5));
      }

      const rmsY = (pts: readonly StrokePoint[]): number => {
        const sumSq = pts.reduce((acc, p) => acc + p.y * p.y, 0);
        return Math.sqrt(sumSq / pts.length);
      };

      const rawRms = rmsY(jittery);
      const lightSmooth = smoothStrokePoints(jittery, 0.3);
      const balancedSmooth = smoothStrokePoints(jittery, 0.65);
      const strongSmooth = smoothStrokePoints(jittery, 1.0);

      expect(rmsY(lightSmooth)).toBeLessThan(rawRms);
      expect(rmsY(balancedSmooth)).toBeLessThan(rmsY(lightSmooth));
      expect(rmsY(strongSmooth)).toBeLessThan(rmsY(balancedSmooth));
      expect(rmsY(balancedSmooth)).toBeLessThan(rawRms * 0.5);
    });

    it("preserves intentional sharp 90-degree corners without collapsing the apex", () => {
      const lShape: StrokePoint[] = [];
      let t = 0;
      for (let x = 0; x <= 100; x += 5) {
        lShape.push(makePoint(x, 0, t));
        t += 16;
      }
      for (let y = 5; y <= 100; y += 5) {
        lShape.push(makePoint(100, y, t));
        t += 16;
      }

      const smoothed = smoothStrokePoints(lShape, 0.65);

      // Find closest smoothed point to the sharp corner (100, 0).
      let minCornerDist = Number.POSITIVE_INFINITY;
      for (const pt of smoothed) {
        const d = Math.hypot(pt.x - 100, pt.y - 0);
        if (d < minCornerDist) minCornerDist = d;
      }

      expect(minCornerDist).toBeLessThan(12);
    });
  });

  describe("resampleCatmullRom", () => {
    it("densifies sparse polylines smoothly without losing endpoints", () => {
      const sparse: StrokePoint[] = [
        makePoint(0, 0, 0),
        makePoint(20, 20, 16),
        makePoint(40, 0, 32),
      ];
      const resampled = resampleCatmullRom(sparse, 2);

      expect(resampled.length).toBeGreaterThan(sparse.length * 4);
      expect(resampled[0]).toEqual(sparse[0]);
      expect(resampled[resampled.length - 1]).toEqual(sparse[sparse.length - 1]);
    });
  });

  describe("generatePenOutline", () => {
    it("modulates width smoothly from pressure 0.0 to 1.0 and uses base size at mouse pressure 0.5", () => {
      const makeHorizontal = (pressure: number): StrokePoint[] => [
        makePoint(0, 0, 0, pressure),
        makePoint(50, 0, 16, pressure),
        makePoint(100, 0, 32, pressure),
      ];

      const lightOutline = generatePenOutline(makeHorizontal(0.1), { size: 10, smoothing: 0 });
      const mouseOutline = generatePenOutline(makeHorizontal(DEFAULT_MOUSE_PRESSURE), {
        size: 10,
        smoothing: 0,
      });
      const heavyOutline = generatePenOutline(makeHorizontal(0.95), { size: 10, smoothing: 0 });

      const lightWidth = outlineWidthAtX(lightOutline, 50);
      const mouseWidth = outlineWidthAtX(mouseOutline, 50);
      const heavyWidth = outlineWidthAtX(heavyOutline, 50);

      expect(lightWidth).toBeGreaterThan(0);
      expect(mouseWidth).toBeCloseTo(10, 1);
      expect(lightWidth).toBeLessThan(mouseWidth);
      expect(mouseWidth).toBeLessThan(heavyWidth);
    });

    it("handles empty and single-point strokes gracefully", () => {
      expect(generatePenOutline([], { size: 8 })).toEqual([]);

      const dot = generatePenOutline([makePoint(25, 30, 0, 0.5)], { size: 8 });
      expect(dot.length).toBeGreaterThanOrEqual(8);
      for (const pt of dot) {
        expect(Math.hypot(pt.x - 25, pt.y - 30)).toBeCloseTo(4, 3);
      }
    });
  });

  describe("generatePencilStamps", () => {
    it("widens graphite contact patch and softens opacity when stylus tilt increases", () => {
      const upright = [makePoint(0, 0, 0, 0.6, 0, 0), makePoint(40, 0, 32, 0.6, 0, 0)];
      const tilted = [makePoint(0, 0, 0, 0.6, 60, 0), makePoint(40, 0, 32, 0.6, 60, 0)];

      const uprightStamps = generatePencilStamps(upright, { size: 6, opacity: 0.9 });
      const tiltedStamps = generatePencilStamps(tilted, { size: 6, opacity: 0.9 });

      expect(uprightStamps.length).toBeGreaterThan(5);
      expect(tiltedStamps.length).toBeGreaterThan(5);

      const uMid = uprightStamps[Math.floor(uprightStamps.length / 2)];
      const tMid = tiltedStamps[Math.floor(tiltedStamps.length / 2)];
      expect(uMid).toBeDefined();
      expect(tMid).toBeDefined();
      if (uMid && tMid) {
        expect(tMid.radiusX).toBeGreaterThan(uMid.radiusX);
        expect(tMid.opacity).toBeLessThan(uMid.opacity);
      }
    });
  });

  describe("snapHighlighterLine & processHighlighterPoints", () => {
    it("snaps start-to-end into a clean straight segment and supports 15-degree angle snapping", () => {
      const start = makePoint(10, 20, 0, 0.5);
      const end = makePoint(110, 32, 100, 0.5); // ~6.84 degrees -> snaps to 0 degrees

      const [s0, s1] = snapHighlighterLine(start, end, false);
      expect(s0).toEqual(start);
      expect(s1).toEqual(end);

      const [a0, a1] = snapHighlighterLine(start, end, true, 15);
      const expectedLength = Math.hypot(end.x - start.x, end.y - start.y);
      expect(a0).toEqual(start);
      expect(a1.y).toBeCloseTo(start.y, 6);
      expect(a1.x).toBeCloseTo(start.x + expectedLength, 6);

      // ~41 degrees -> snaps to 45 degrees
      const diagEnd = makePoint(110, 107, 100, 0.5);
      const [d0, d1] = snapHighlighterLine(start, diagEnd, true, 15);
      const angleDeg = (Math.atan2(d1.y - d0.y, d1.x - d0.x) * 180) / Math.PI;
      expect(angleDeg).toBeCloseTo(45, 5);
    });

    it("processes straight-line mode to 2 points and freehand mode to a resampled curve", () => {
      const raw = [makePoint(0, 0, 0), makePoint(30, 15, 16), makePoint(60, 2, 32)];
      const straight = processHighlighterPoints(raw, { straightLine: true, angleSnap: true });
      expect(straight).toHaveLength(2);

      const freehand = processHighlighterPoints(raw, { straightLine: false, smoothing: 0.5 });
      expect(freehand.length).toBeGreaterThan(raw.length);
    });
  });
});

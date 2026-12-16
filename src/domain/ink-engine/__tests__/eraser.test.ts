import { describe, expect, it } from "vitest";
import {
  type Point2D,
  type Stroke,
  type StrokePoint,
  doesEraserHitStroke,
  eraseStrokePrecision,
  eraseStrokesPrecision,
  eraseStrokesWhole,
} from "../index";

const UUID_V7_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function pt(x: number, y: number, t = 0, pressure = 0.5): StrokePoint {
  return { x, y, pressure, tiltX: 0, tiltY: 0, t };
}

function makeStroke(id: string, points: StrokePoint[], overrides: Partial<Stroke> = {}): Stroke {
  return {
    id,
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
    tool: "pen",
    color: "#e6e8ec",
    size: 4,
    opacity: 1,
    smoothing: 0.65,
    points,
    anchor: { kind: "free" },
    ...overrides,
  };
}

describe("ink-engine erasers", () => {
  describe("Precision Eraser", () => {
    it("splits a stroke in the middle into 2 continuous sub-strokes with exact boundary interpolation and UUID v7 IDs", () => {
      const stroke = makeStroke("orig-1", [pt(0, 0, 0, 0.2), pt(100, 0, 100, 0.8)], {
        tool: "pencil",
        color: "#60a5fa",
        size: 6,
        anchor: { kind: "card", cardId: "card-1" },
      });

      // Vertical eraser sweep at x = 50 with diameter 20 (radius 10) -> erases [40, 60]
      const eraserPath: Point2D[] = [
        { x: 50, y: -30 },
        { x: 50, y: 30 },
      ];

      const result = eraseStrokePrecision(stroke, eraserPath, 20, {
        now: () => "2026-12-16T11:00:00.000Z",
      });

      expect(result.erased).toBe(true);
      expect(result.resultingStrokes).toHaveLength(2);

      const [left, right] = result.resultingStrokes;
      expect(left).toBeDefined();
      expect(right).toBeDefined();
      if (!left || !right) return;

      expect(left.id).toMatch(UUID_V7_REGEX);
      expect(right.id).toMatch(UUID_V7_REGEX);
      expect(left.id).not.toBe(stroke.id);
      expect(right.id).not.toBe(stroke.id);
      expect(left.id).not.toBe(right.id);

      // Preserves tool metadata & anchor
      expect(left.tool).toBe("pencil");
      expect(left.color).toBe("#60a5fa");
      expect(left.size).toBe(6);
      expect(left.anchor).toEqual({ kind: "card", cardId: "card-1" });
      expect(left.createdAt).toBe(stroke.createdAt);
      expect(left.updatedAt).toBe("2026-12-16T11:00:00.000Z");

      // Exact boundary interpolation on x and pressure
      const leftEnd = left.points[left.points.length - 1];
      const rightStart = right.points[0];
      expect(left.points[0]?.x).toBeCloseTo(0, 5);
      expect(leftEnd?.x).toBeCloseTo(40, 5);
      expect(leftEnd?.pressure).toBeCloseTo(0.44, 2); // 0.2 + 0.4 * 0.6
      expect(rightStart?.x).toBeCloseTo(60, 5);
      expect(rightStart?.pressure).toBeCloseTo(0.56, 2); // 0.2 + 0.6 * 0.6
      expect(right.points[right.points.length - 1]?.x).toBeCloseTo(100, 5);
    });

    it("splits a multi-segment zigzag stroke into 3+ sub-strokes", () => {
      // M-shape crossing y = 50 three times
      const stroke = makeStroke("zigzag", [
        pt(0, 0),
        pt(0, 100),
        pt(50, 100),
        pt(50, 0),
        pt(100, 0),
        pt(100, 100),
      ]);

      const eraserPath: Point2D[] = [
        { x: -20, y: 50 },
        { x: 120, y: 50 },
      ];

      const result = eraseStrokePrecision(stroke, eraserPath, 10);
      expect(result.erased).toBe(true);
      expect(result.resultingStrokes).toHaveLength(4);
    });

    it("trims an end into 1 sub-stroke and erases a fully covered stroke into 0 sub-strokes", () => {
      const stroke = makeStroke("line", [pt(0, 0), pt(100, 0)]);

      const trimmed = eraseStrokePrecision(stroke, [{ x: 95, y: 0 }], 20);
      expect(trimmed.erased).toBe(true);
      expect(trimmed.resultingStrokes).toHaveLength(1);
      expect(trimmed.resultingStrokes[0]?.points[0]?.x).toBeCloseTo(0, 5);
      expect(trimmed.resultingStrokes[0]?.points[1]?.x).toBeCloseTo(85, 5);

      const completelyErased = eraseStrokePrecision(
        stroke,
        [
          { x: -5, y: 0 },
          { x: 105, y: 0 },
        ],
        20,
      );
      expect(completelyErased.erased).toBe(true);
      expect(completelyErased.resultingStrokes).toHaveLength(0);
    });

    it("leaves untouched strokes intact by reference in batch precision erase", () => {
      const hitStroke = makeStroke("hit", [pt(0, 0), pt(100, 0)]);
      const safeStroke = makeStroke("safe", [pt(0, 100), pt(100, 100)]);

      const batch = eraseStrokesPrecision(
        [hitStroke, safeStroke],
        [
          { x: 50, y: -10 },
          { x: 50, y: 10 },
        ],
        10,
      );

      expect(batch.changed).toBe(true);
      expect(batch.removedStrokeIds).toEqual(["hit"]);
      expect(batch.addedStrokes).toHaveLength(2);
      expect(batch.strokes).toHaveLength(3);
      expect(batch.strokes[2]).toBe(safeStroke);
    });
  });

  describe("Whole-Stroke Eraser", () => {
    it("removes intersecting strokes without false positives on nearby non-intersecting strokes", () => {
      const intersecting = makeStroke("s-hit", [pt(0, 0), pt(100, 100)], { size: 4 });
      // Bounding box overlaps the eraser path's AABB, but the diagonal stays far away!
      const nearbyMiss = makeStroke("s-miss", [pt(0, 100), pt(100, 100)], { size: 4 });
      // Parallel stroke just outside combined radius (eraserRadius 5 + strokeRadius 2 = 7; distance = 9)
      const parallelMiss = makeStroke("s-parallel-miss", [pt(0, 9), pt(100, 9)], { size: 4 });

      const eraserPath: Point2D[] = [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ];

      expect(doesEraserHitStroke(intersecting, eraserPath, 10)).toBe(true);
      expect(doesEraserHitStroke(nearbyMiss, eraserPath, 10)).toBe(false);
      expect(doesEraserHitStroke(parallelMiss, eraserPath, 10)).toBe(false);

      const batch = eraseStrokesWhole([intersecting, nearbyMiss, parallelMiss], eraserPath, 10);
      expect(batch.changed).toBe(true);
      expect(batch.removedStrokeIds).toEqual(["s-hit"]);
      expect(batch.strokes).toEqual([nearbyMiss, parallelMiss]);
    });
  });
});

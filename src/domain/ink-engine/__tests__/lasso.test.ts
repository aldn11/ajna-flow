import { describe, expect, it } from "vitest";
import {
  type Bounds,
  type Point2D,
  type Stroke,
  type StrokePoint,
  computeSelectionBounds,
  doesBoundsMatchLasso,
  doesStrokeMatchLasso,
  isPointInPolygon,
  selectBoundsByLasso,
  selectStrokesByLasso,
  transformStroke,
  transformStrokes,
} from "../index";

function pt(x: number, y: number): StrokePoint {
  return { x, y, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 };
}

function makeStroke(id: string, points: StrokePoint[], color = "#e6e8ec", size = 4): Stroke {
  return {
    id,
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
    tool: "pen",
    color,
    size,
    opacity: 1,
    smoothing: 0.65,
    points,
    anchor: { kind: "free" },
  };
}

const SQUARE_LASSO: readonly Point2D[] = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];

describe("ink-engine lasso hit-testing & transforms", () => {
  describe("isPointInPolygon", () => {
    it("classifies interior, boundary, exterior, and concave polygon points accurately", () => {
      expect(isPointInPolygon({ x: 50, y: 50 }, SQUARE_LASSO)).toBe(true);
      expect(isPointInPolygon({ x: 0, y: 50 }, SQUARE_LASSO)).toBe(true);
      expect(isPointInPolygon({ x: 150, y: 50 }, SQUARE_LASSO)).toBe(false);
      expect(
        isPointInPolygon({ x: 10, y: 10 }, [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ]),
      ).toBe(false);

      // U-shaped concave polygon with hollow notch at x in [30..70], y in [0..60]
      const uShape: Point2D[] = [
        { x: 0, y: 0 },
        { x: 30, y: 0 },
        { x: 30, y: 60 },
        { x: 70, y: 60 },
        { x: 70, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ];
      expect(isPointInPolygon({ x: 15, y: 50 }, uShape)).toBe(true);
      expect(isPointInPolygon({ x: 50, y: 30 }, uShape)).toBe(false);
      expect(isPointInPolygon({ x: 50, y: 80 }, uShape)).toBe(true);
    });
  });

  describe("Stroke & Card Bounds selection", () => {
    it("selects strokes whose midpoint or >= 50% of points fall inside the lasso polygon", () => {
      const inside = makeStroke("inside", [pt(20, 20), pt(80, 80)]);
      const midpointInside = makeStroke("mid-inside", [pt(-50, 50), pt(50, 50), pt(150, 50)]);
      const mostlyOutside = makeStroke("mostly-out", [
        pt(90, 50),
        pt(120, 50),
        pt(150, 50),
        pt(180, 50),
      ]);
      const completelyOutside = makeStroke("outside", [pt(200, 200), pt(250, 250)]);

      expect(doesStrokeMatchLasso(inside, SQUARE_LASSO)).toBe(true);
      expect(doesStrokeMatchLasso(midpointInside, SQUARE_LASSO)).toBe(true);
      expect(doesStrokeMatchLasso(mostlyOutside, SQUARE_LASSO)).toBe(false);
      expect(doesStrokeMatchLasso(completelyOutside, SQUARE_LASSO)).toBe(false);

      const selected = selectStrokesByLasso(
        [inside, midpointInside, mostlyOutside, completelyOutside],
        SQUARE_LASSO,
      );
      expect(selected).toEqual(["inside", "mid-inside"]);
    });

    it("detects rectangular Bounds intersections for Canvas Cards", () => {
      const cardInside: Bounds = { minX: 20, minY: 20, maxX: 60, maxY: 60 };
      const cardEdgeCross: Bounds = { minX: 80, minY: 40, maxX: 140, maxY: 80 };
      const cardContainsLasso: Bounds = { minX: -50, minY: -50, maxX: 200, maxY: 200 };
      const cardOutside: Bounds = { minX: 120, minY: 120, maxX: 180, maxY: 180 };

      expect(doesBoundsMatchLasso(cardInside, SQUARE_LASSO)).toBe(true);
      expect(doesBoundsMatchLasso(cardEdgeCross, SQUARE_LASSO)).toBe(true);
      expect(doesBoundsMatchLasso(cardContainsLasso, SQUARE_LASSO)).toBe(true);
      expect(doesBoundsMatchLasso(cardOutside, SQUARE_LASSO)).toBe(false);

      const ids = selectBoundsByLasso(
        [
          { id: "c1", bounds: cardInside },
          { id: "c2", bounds: cardEdgeCross },
          { id: "c3", bounds: cardOutside },
        ],
        SQUARE_LASSO,
      );
      expect(ids).toEqual(["c1", "c2"]);
    });
  });

  describe("Lasso transforms (translate, scale, recolor)", () => {
    it("applies translate, scale, and recolor deterministically without mutating originals", () => {
      const s1 = makeStroke("s1", [pt(10, 20), pt(30, 40)], "#111111", 4);
      const s2 = makeStroke("s2", [pt(200, 200), pt(220, 220)], "#222222", 6);
      const selected = new Set(["s1"]);

      const moved = transformStrokes(
        [s1, s2],
        selected,
        { kind: "translate", dx: 15, dy: -5 },
        "2026-12-16T12:00:00.000Z",
      );
      expect(moved[0]?.points[0]).toMatchObject({ x: 25, y: 15 });
      expect(moved[0]?.points[1]).toMatchObject({ x: 45, y: 35 });
      expect(moved[0]?.updatedAt).toBe("2026-12-16T12:00:00.000Z");
      expect(moved[1]).toBe(s2);
      // Original s1 unchanged
      expect(s1.points[0]).toMatchObject({ x: 10, y: 20 });

      const scaled = transformStroke(s1, {
        kind: "scale",
        originX: 10,
        originY: 20,
        scaleX: 2,
        scaleY: 2,
      });
      expect(scaled.points[0]).toMatchObject({ x: 10, y: 20 });
      expect(scaled.points[1]).toMatchObject({ x: 50, y: 60 });
      expect(scaled.size).toBeCloseTo(8, 5);

      const recolored = transformStrokes([s1, s2], selected, {
        kind: "recolor",
        color: "#f87171",
      });
      expect(recolored[0]?.color).toBe("#f87171");
      expect(recolored[1]?.color).toBe("#222222");

      const selBounds = computeSelectionBounds([s1, s2], selected);
      expect(selBounds).toEqual({ minX: 8, minY: 18, maxX: 32, maxY: 42 });
    });
  });
});

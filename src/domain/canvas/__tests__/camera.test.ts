import { describe, expect, it } from "vitest";
import {
  DEFAULT_CANVAS_VIEWPORT,
  MAX_CANVAS_ZOOM,
  MIN_CANVAS_ZOOM,
  clampZoom,
  computeDotGridSpec,
  normalizeViewport,
  panViewportByScreenDelta,
  screenToWorld,
  worldToScreen,
  zoomViewportAtScreenPoint,
} from "../camera";

describe("canvas camera domain", () => {
  it("clamps zoom strictly to [0.1 .. 5.0] and handles non-finite inputs", () => {
    expect(clampZoom(0.01)).toBe(MIN_CANVAS_ZOOM);
    expect(clampZoom(12)).toBe(MAX_CANVAS_ZOOM);
    expect(clampZoom(1.5)).toBe(1.5);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it("normalizes persisted viewport safely", () => {
    expect(normalizeViewport(null)).toEqual(DEFAULT_CANVAS_VIEWPORT);
    expect(normalizeViewport({ x: 120, y: -40, zoom: 10 })).toEqual({
      x: 120,
      y: -40,
      zoom: MAX_CANVAS_ZOOM,
    });
    expect(normalizeViewport({ x: "bad", y: 5, zoom: 0.01 })).toEqual({
      x: 0,
      y: 5,
      zoom: MIN_CANVAS_ZOOM,
    });
  });

  it("round-trips screenToWorld and worldToScreen accurately", () => {
    const viewport = { x: -150, y: 240, zoom: 2.5 };
    const screenPt = { x: 420, y: 310 };
    const worldPt = screenToWorld(screenPt, viewport);
    const backToScreen = worldToScreen(worldPt, viewport);

    expect(backToScreen.x).toBeCloseTo(screenPt.x, 6);
    expect(backToScreen.y).toBeCloseTo(screenPt.y, 6);
  });

  it("keeps the world coordinate under the cursor pinned during zoom across [10% .. 500%]", () => {
    let vp = { x: 100, y: -50, zoom: 1 };
    const cursor = { x: 340, y: 210 };
    const anchorWorld = screenToWorld(cursor, vp);

    for (const targetZoom of [0.1, 0.35, 1.25, 3.0, 5.0, 0.75]) {
      vp = zoomViewportAtScreenPoint(vp, targetZoom, cursor);
      const afterWorld = screenToWorld(cursor, vp);
      expect(afterWorld.x).toBeCloseTo(anchorWorld.x, 6);
      expect(afterWorld.y).toBeCloseTo(anchorWorld.y, 6);
    }
  });

  it("pans inversely by screen delta divided by zoom", () => {
    const vp = { x: 20, y: 40, zoom: 2 };
    const panned = panViewportByScreenDelta(vp, 100, -50);
    expect(panned).toEqual({ x: -30, y: 65, zoom: 2 });
  });

  it("computes readable zoom-adaptive dot grid spacing from 10% to 500%", () => {
    for (const zoom of [0.1, 0.25, 0.5, 1, 2, 5]) {
      const spec = computeDotGridSpec(zoom);
      expect(spec.spacingScreen).toBeGreaterThanOrEqual(16);
      expect(spec.spacingScreen).toBeLessThanOrEqual(60);
      expect(spec.radiusScreen).toBeGreaterThan(0);
    }
  });
});

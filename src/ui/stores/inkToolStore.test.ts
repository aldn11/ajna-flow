import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_COLOR_SWATCHES,
  DEFAULT_HIGHLIGHTER_OPACITY,
  DEFAULT_SMOOTHING,
} from "../../domain";
import { useInkToolStore } from "./inkToolStore";

describe("inkToolStore", () => {
  beforeEach(() => {
    useInkToolStore.getState().reset();
  });

  it("defaults to Pen tool, Precision Eraser mode, 6+ color swatches, and 3 size presets per tool", () => {
    const state = useInkToolStore.getState();

    expect(state.activeTool).toBe("pen");
    expect(state.eraserMode).toBe("precision");
    expect(state.highlighterStraightLine).toBe(false);
    expect(state.colorSwatches.length).toBeGreaterThanOrEqual(6);
    expect(state.colorSwatches).toEqual([...DEFAULT_COLOR_SWATCHES]);

    expect(state.toolSettings.pen.smoothing).toBe(DEFAULT_SMOOTHING);
    expect(state.toolSettings.highlighter.opacity).toBe(DEFAULT_HIGHLIGHTER_OPACITY);
    expect(state.toolSettings.pen.sizePresets).toHaveLength(3);
    expect(state.toolSettings.pencil.sizePresets).toHaveLength(3);
    expect(state.toolSettings.highlighter.sizePresets).toHaveLength(3);
    expect(state.toolSettings.eraser.sizePresets).toHaveLength(3);
    expect(state.toolSettings.laser.sizePresets).toHaveLength(3);
  });

  it("maintains independent per-tool settings and toggles eraser/highlighter modes", () => {
    const store = useInkToolStore.getState();

    store.setActiveTool("pen");
    store.setColor("#60a5fa");
    store.setSize(6);

    store.setActiveTool("highlighter");
    store.setColor("#34d399");
    store.setSize(28);
    store.setHighlighterStraightLine(true);

    store.setActiveTool("eraser");
    store.setEraserMode("stroke");

    const updated = useInkToolStore.getState();
    expect(updated.toolSettings.pen.color).toBe("#60a5fa");
    expect(updated.toolSettings.pen.size).toBe(6);
    expect(updated.toolSettings.highlighter.color).toBe("#34d399");
    expect(updated.toolSettings.highlighter.size).toBe(28);
    expect(updated.highlighterStraightLine).toBe(true);
    expect(updated.eraserMode).toBe("stroke");
    expect(updated.getActiveConfig()).toMatchObject({
      tool: "eraser",
      eraserMode: "stroke",
      highlighterStraightLine: true,
    });
  });

  it("syncs colorSwatches and defaultSmoothing with AppSettings.inkPresets", () => {
    const store = useInkToolStore.getState();
    const customSwatches = ["#111111", "#222222", "#333333", "#444444", "#555555", "#666666"];

    store.syncFromAppSettings({
      colorSwatches: customSwatches,
      defaultSmoothing: 0.85,
    });

    let state = useInkToolStore.getState();
    expect(state.colorSwatches).toEqual(customSwatches);
    expect(state.toolSettings.pen.smoothing).toBe(0.85);
    expect(state.toolSettings.pencil.smoothing).toBe(0.85);
    expect(state.toolSettings.highlighter.smoothing).toBe(0.85);

    state.setColorSwatch(0, "#abcdef");
    state.setActiveTool("pen");
    state.setSmoothing(0.4);

    state = useInkToolStore.getState();
    expect(state.toInkPresets()).toEqual({
      colorSwatches: ["#abcdef", "#222222", "#333333", "#444444", "#555555", "#666666"],
      defaultSmoothing: 0.4,
    });
  });
});

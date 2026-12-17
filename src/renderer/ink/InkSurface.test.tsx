import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemorySettingsClient } from "../../adapters/tauri/settingsClient";
import { InMemoryVaultClient } from "../../adapters/tauri/vaultClient";
import { type InkToolConfig, type Stroke } from "../../domain";
import { InkDocumentHost } from "../../ui/ink/InkDocumentHost";
import { useInkToolStore } from "../../ui/stores/inkToolStore";
import { useSettingsStore } from "../../ui/stores/settingsStore";
import { useVaultStore } from "../../ui/stores/vaultStore";
import { InkSurface } from "./InkSurface";
import { LASER_FADE_MS, renderCommittedLayer } from "./strokeRenderer";

function createMockContext2D() {
  const ops: { method: string; args: unknown[]; composite?: string }[] = [];
  let composite = "source-over";
  const compositeStack: string[] = [];

  const ctx = {
    ops,
    get globalCompositeOperation() {
      return composite;
    },
    set globalCompositeOperation(value: string) {
      composite = value;
    },
    globalAlpha: 1,
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    save: vi.fn(() => {
      compositeStack.push(composite);
    }),
    restore: vi.fn(() => {
      composite = compositeStack.pop() ?? "source-over";
    }),
    setTransform: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    rect: vi.fn(),
    setLineDash: vi.fn(),
    strokeRect: vi.fn(),
    fill: vi.fn(() => {
      ops.push({ method: "fill", args: [], composite });
    }),
    stroke: vi.fn(() => {
      ops.push({ method: "stroke", args: [], composite });
    }),
    createPattern: vi.fn(() => null),
  };

  return ctx;
}

function dispatchPointer(
  target: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  init: {
    clientX: number;
    clientY: number;
    button?: number;
    shiftKey?: boolean;
    pointerType?: string;
    pressure?: number;
  },
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX,
    clientY: init.clientY,
    button: init.button ?? 0,
    shiftKey: init.shiftKey ?? false,
  });
  if (init.pointerType !== undefined) {
    Object.defineProperty(event, "pointerType", { value: init.pointerType });
  }
  if (init.pressure !== undefined) {
    Object.defineProperty(event, "pressure", { value: init.pressure });
  }
  fireEvent(target, event);
}

function makePenConfig(overrides: Partial<InkToolConfig> = {}): InkToolConfig {
  return {
    tool: "pen",
    color: "#e6e8ec",
    size: 4,
    opacity: 1,
    smoothing: 0.65,
    eraserMode: "precision",
    highlighterStraightLine: false,
    ...overrides,
  };
}

function makeStroke(id: string, tool: Stroke["tool"], x0: number, x1: number): Stroke {
  return {
    id,
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
    tool,
    color: tool === "highlighter" ? "#fbbf24" : "#111317",
    size: tool === "highlighter" ? 20 : 4,
    opacity: tool === "highlighter" ? 0.35 : 1,
    smoothing: 0,
    points: [
      { x: x0, y: 50, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
      { x: x1, y: 50, pressure: 0.5, tiltX: 0, tiltY: 0, t: 32 },
    ],
    anchor: { kind: "free" },
  };
}

describe("InkSurface, Multi-Layer Renderer & Undo/Redo", () => {
  let mockCtx: ReturnType<typeof createMockContext2D>;

  beforeEach(() => {
    mockCtx = createMockContext2D();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => mockCtx as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    useInkToolStore.getState().reset();
    useSettingsStore.getState().reset();
    useVaultStore.getState().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Highlighter strokes in Sub-pass A with multiply on light surfaces before Pen strokes", () => {
    const penStroke = makeStroke("pen-1", "pen", 0, 100);
    const hlStroke = makeStroke("hl-1", "highlighter", 0, 100);

    // Even when penStroke appears first in the array, Highlighter renders first with multiply.
    renderCommittedLayer(
      mockCtx as unknown as CanvasRenderingContext2D,
      800,
      600,
      2,
      [penStroke, hlStroke],
      { x: 0, y: 0, zoom: 1 },
      "light",
    );

    const drawOps = mockCtx.ops.filter((op) => op.method === "stroke" || op.method === "fill");
    expect(drawOps.length).toBeGreaterThanOrEqual(2);
    expect(drawOps[0]).toMatchObject({ method: "stroke", composite: "multiply" });
    expect(drawOps[1]).toMatchObject({ method: "fill", composite: "source-over" });
  });

  it("draws imperatively on pointermove without React re-renders and commits one Stroke on pointerup", () => {
    let renderCount = 0;
    const onCommitStroke = vi.fn();

    function TrackedHost() {
      renderCount += 1;
      return (
        <InkSurface
          strokes={[]}
          toolConfig={makePenConfig()}
          width={800}
          height={600}
          onCommitStroke={onCommitStroke}
        />
      );
    }

    render(<TrackedHost />);
    const initialRenders = renderCount;
    const activeCanvas = screen.getByLabelText("Ink Drawing Surface");

    dispatchPointer(activeCanvas, "pointerdown", { clientX: 10, clientY: 20 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 30, clientY: 25 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 60, clientY: 30 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 90, clientY: 35 });

    // Zero React re-renders during pointermove!
    expect(renderCount).toBe(initialRenders);
    expect(onCommitStroke).not.toHaveBeenCalled();

    dispatchPointer(activeCanvas, "pointerup", { clientX: 90, clientY: 35 });
    expect(onCommitStroke).toHaveBeenCalledTimes(1);
    const committed = onCommitStroke.mock.calls[0]?.[0] as Stroke;
    expect(committed.tool).toBe("pen");
    expect(committed.points).toHaveLength(4);
    expect(committed.points[0]).toMatchObject({ x: 10, y: 20 });
    expect(committed.points[3]).toMatchObject({ x: 90, y: 35 });
  });

  it("dispatches Precision Eraser splits and Whole-Stroke removals on pointerup", () => {
    const stroke = makeStroke("s-1", "pen", 0, 100);
    const onCommitErase = vi.fn();

    const { rerender } = render(
      <InkSurface
        strokes={[stroke]}
        toolConfig={makePenConfig({ tool: "eraser", size: 20, eraserMode: "precision" })}
        width={800}
        height={600}
        onCommitErase={onCommitErase}
      />,
    );

    const activeCanvas = screen.getByLabelText("Ink Drawing Surface");
    dispatchPointer(activeCanvas, "pointerdown", { clientX: 50, clientY: 20 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 50, clientY: 80 });
    dispatchPointer(activeCanvas, "pointerup", { clientX: 50, clientY: 80 });

    expect(onCommitErase).toHaveBeenCalledTimes(1);
    const [nextStrokes, removedIds, addedStrokes] = onCommitErase.mock.calls[0] as [
      Stroke[],
      string[],
      Stroke[],
    ];
    expect(removedIds).toEqual(["s-1"]);
    expect(addedStrokes).toHaveLength(2);
    expect(nextStrokes).toHaveLength(2);

    // Switch to Whole Stroke mode
    onCommitErase.mockClear();
    rerender(
      <InkSurface
        strokes={[stroke]}
        toolConfig={makePenConfig({ tool: "eraser", size: 20, eraserMode: "stroke" })}
        width={800}
        height={600}
        onCommitErase={onCommitErase}
      />,
    );

    dispatchPointer(activeCanvas, "pointerdown", { clientX: 50, clientY: 20 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 50, clientY: 80 });
    dispatchPointer(activeCanvas, "pointerup", { clientX: 50, clientY: 80 });

    expect(onCommitErase).toHaveBeenCalledTimes(1);
    expect(onCommitErase.mock.calls[0]?.[0]).toEqual([]);
    expect(onCommitErase.mock.calls[0]?.[1]).toEqual(["s-1"]);
  });

  it("commits Hold-to-Erase even when the momentary eraser tool reverts to pen before pointerup", () => {
    const stroke: Stroke = {
      id: "s-hold-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      tool: "pen",
      color: "#ffffff",
      size: 4,
      opacity: 1,
      smoothing: 0,
      points: [
        { x: 0, y: 50, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
        { x: 100, y: 50, pressure: 0.5, tiltX: 0, tiltY: 0, t: 10 },
      ],
      anchor: { kind: "free" },
    };

    const onCommitErase = vi.fn();
    const { rerender } = render(
      <InkSurface
        strokes={[stroke]}
        toolConfig={makePenConfig({ tool: "eraser", size: 20, eraserMode: "stroke" })}
        width={800}
        height={600}
        onCommitErase={onCommitErase}
      />,
    );

    const activeCanvas = screen.getByLabelText("Ink Drawing Surface");
    dispatchPointer(activeCanvas, "pointerdown", { clientX: 50, clientY: 20 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 50, clientY: 80 });

    // Simulate releasing the Hold-to-Erase stylus button before lifting the pen tip
    rerender(
      <InkSurface
        strokes={[stroke]}
        toolConfig={makePenConfig({ tool: "pen" })}
        width={800}
        height={600}
        onCommitErase={onCommitErase}
      />,
    );

    expect(onCommitErase).toHaveBeenCalledTimes(1);
    expect(onCommitErase.mock.calls[0]?.[0]).toEqual([]);
    expect(onCommitErase.mock.calls[0]?.[1]).toEqual(["s-hold-1"]);

    // Subsequent pointerup should not double-commit or draw a stray stroke
    dispatchPointer(activeCanvas, "pointerup", { clientX: 50, clientY: 80 });
    expect(onCommitErase).toHaveBeenCalledTimes(1);
  });

  it("animates ephemeral Laser trails via requestAnimationFrame, auto-stops after ~1.5s, and never commits", () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.spyOn(performance, "now").mockReturnValue(1000);

    const onCommitStroke = vi.fn();
    render(
      <InkSurface
        strokes={[]}
        toolConfig={makePenConfig({ tool: "laser", color: "#f87171", size: 10 })}
        width={800}
        height={600}
        onCommitStroke={onCommitStroke}
      />,
    );

    const activeCanvas = screen.getByLabelText("Ink Drawing Surface");
    dispatchPointer(activeCanvas, "pointerdown", { clientX: 20, clientY: 20 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 80, clientY: 40 });
    dispatchPointer(activeCanvas, "pointerup", { clientX: 80, clientY: 40 });

    expect(onCommitStroke).not.toHaveBeenCalled();
    expect(rafCallbacks.length).toBeGreaterThanOrEqual(1);

    // Mid-decay frame schedules another animation frame
    const firstTick = rafCallbacks.shift();
    firstTick?.(1000 + 500);
    expect(rafCallbacks.length).toBeGreaterThanOrEqual(1);

    // Past LASER_FADE_MS (~1500ms) -> stops scheduling automatically
    const nextTick = rafCallbacks.shift();
    rafCallbacks.length = 0;
    nextTick?.(1000 + LASER_FADE_MS + 100);
    expect(rafCallbacks).toHaveLength(0);
  });

  it("supports Lasso selection + Delete and Ctrl+Z / Ctrl+Shift+Z Undo/Redo via InkDocumentHost", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient();
    const vaultClient = new InMemoryVaultClient("/vault");

    render(
      <InkDocumentHost
        documentId="doc-1"
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    const undoBtn = screen.getByRole("button", { name: "Undo" });
    const redoBtn = screen.getByRole("button", { name: "Redo" });
    expect(undoBtn).toBeDisabled();
    expect(redoBtn).toBeDisabled();

    // Draw a Pen stroke
    const activeCanvas = screen.getByLabelText("Ink Drawing Surface");
    dispatchPointer(activeCanvas, "pointerdown", { clientX: 30, clientY: 30 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 70, clientY: 70 });
    dispatchPointer(activeCanvas, "pointerup", { clientX: 70, clientY: 70 });

    expect(undoBtn).toBeEnabled();
    expect(redoBtn).toBeDisabled();

    // Switch to Lasso, draw loop around stroke, and delete selection
    await user.click(screen.getByRole("button", { name: "Lasso" }));
    dispatchPointer(activeCanvas, "pointerdown", { clientX: 10, clientY: 10 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 90, clientY: 10 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 90, clientY: 90 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 10, clientY: 90 });
    dispatchPointer(activeCanvas, "pointerup", { clientX: 10, clientY: 90 });

    const deleteSelectionBtn = screen.getByRole("button", { name: "Delete selected strokes" });
    await user.click(deleteSelectionBtn);

    // Undo Delete via Ctrl+Z, then Undo Draw via Ctrl+Z, then Redo via Ctrl+Shift+Z
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(redoBtn).toBeEnabled();
    expect(undoBtn).toBeEnabled();

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(undoBtn).toBeDisabled();
    expect(redoBtn).toBeEnabled();

    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(undoBtn).toBeEnabled();
    expect(redoBtn).toBeEnabled();
  });

  it("commits straight-line Highlighter strokes with smoothing: 0 so endpoints do not shrink on re-render", () => {
    const onCommitStroke = vi.fn();
    render(
      <InkSurface
        strokes={[]}
        toolConfig={makePenConfig({
          tool: "highlighter",
          smoothing: 0.65,
          highlighterStraightLine: true,
        })}
        width={800}
        height={600}
        onCommitStroke={onCommitStroke}
      />,
    );

    const activeCanvas = screen.getByLabelText("Ink Drawing Surface");
    dispatchPointer(activeCanvas, "pointerdown", { clientX: 20, clientY: 40 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 120, clientY: 95 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 220, clientY: 40 });
    dispatchPointer(activeCanvas, "pointerup", { clientX: 220, clientY: 40 });

    expect(onCommitStroke).toHaveBeenCalledTimes(1);
    const committed = onCommitStroke.mock.calls[0]?.[0] as Stroke;
    expect(committed.tool).toBe("highlighter");
    expect(committed.smoothing).toBe(0);
    expect(committed.points).toHaveLength(2);
    expect(committed.points[0]).toMatchObject({ x: 20, y: 40 });
    expect(committed.points[1]).toMatchObject({ x: 220, y: 40 });
  });

  it("preserves valid 0.0 stylus pressure instead of coercing to mouse default 0.5", () => {
    const onCommitStroke = vi.fn();
    render(
      <InkSurface
        strokes={[]}
        toolConfig={makePenConfig()}
        width={800}
        height={600}
        onCommitStroke={onCommitStroke}
      />,
    );

    const activeCanvas = screen.getByLabelText("Ink Drawing Surface");
    dispatchPointer(activeCanvas, "pointerdown", {
      clientX: 10,
      clientY: 10,
      pointerType: "pen",
      pressure: 0,
    });
    dispatchPointer(activeCanvas, "pointermove", {
      clientX: 40,
      clientY: 10,
      pointerType: "pen",
      pressure: 0.8,
    });
    dispatchPointer(activeCanvas, "pointerup", {
      clientX: 40,
      clientY: 10,
      pointerType: "pen",
      pressure: 0,
    });

    const committed = onCommitStroke.mock.calls[0]?.[0] as Stroke;
    expect(committed.points[0]?.pressure).toBe(0);
    expect(committed.points[1]?.pressure).toBe(0.8);
  });

  it("preserves per-document HistoryStack when switching between open document tabs", () => {
    const settingsClient = new InMemorySettingsClient();
    const vaultClient = new InMemoryVaultClient("/vault");

    const { rerender } = render(
      <InkDocumentHost
        documentId="doc-a"
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    const activeCanvas = screen.getByLabelText("Ink Drawing Surface");
    dispatchPointer(activeCanvas, "pointerdown", { clientX: 10, clientY: 10 });
    dispatchPointer(activeCanvas, "pointermove", { clientX: 50, clientY: 50 });
    dispatchPointer(activeCanvas, "pointerup", { clientX: 50, clientY: 50 });

    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();

    // Switch to doc-b (fresh history)
    rerender(
      <InkDocumentHost
        documentId="doc-b"
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();

    // Switch back to doc-a -> Undo history is still intact!
    rerender(
      <InkDocumentHost
        documentId="doc-a"
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  });
});

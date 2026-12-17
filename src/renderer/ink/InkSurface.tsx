import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Palette, Trash2, Unlink } from "lucide-react";
import {
  type Bounds,
  DEFAULT_MOUSE_PRESSURE,
  type InkToolConfig,
  type LassoTransform,
  type Point2D,
  type Stroke,
  type StrokePoint,
  clamp,
  computeSelectionBounds,
  eraseStrokesPrecision,
  eraseStrokesWhole,
  generateUuidV7,
  isDrawingToolKind,
  isPointInBounds,
  processHighlighterPoints,
  selectStrokesByLasso,
  transformStrokes,
} from "../../domain";
import {
  LASSO_HANDLE_RADIUS,
  type LaserTrail,
  type SurfaceTone,
  type SurfaceViewport,
  drawCommittedStroke,
  drawHighlighterStroke,
  drawPenStroke,
  drawPencilStroke,
  renderCommittedLayer,
  renderEraserPreview,
  renderLaserTrails,
  renderLassoOverlay,
} from "./strokeRenderer";

export interface InkSurfaceProps {
  strokes: readonly Stroke[];
  toolConfig: InkToolConfig;
  viewport?: SurfaceViewport;
  surfaceTone?: SurfaceTone;
  width?: number;
  height?: number;
  className?: string;
  onCommitStroke?: (stroke: Stroke) => void;
  onCommitErase?: (nextStrokes: Stroke[], removedIds: string[], addedStrokes: Stroke[]) => void;
  onCommitLassoTransform?: (nextStrokes: Stroke[]) => void;
  onDeleteSelectedStrokes?: (selectedIds: string[]) => void;
  onDetachSelectedStrokes?: (selectedIds: string[]) => void;
  onSelectionChange?: (selectedIds: string[]) => void;
}

type ResizeCorner = "nw" | "ne" | "se" | "sw";

type LassoInteraction =
  | { kind: "draw" }
  | { kind: "move"; startWorld: Point2D; dx: number; dy: number }
  | {
      kind: "resize";
      corner: ResizeCorner;
      origin: Point2D;
      initialBounds: Bounds;
      scale: number;
    };

const DEFAULT_VIEWPORT: SurfaceViewport = { x: 0, y: 0, zoom: 1 };

function hitTestResizeCorner(worldPt: Point2D, bounds: Bounds, zoom: number): ResizeCorner | null {
  const hitRadius = (LASSO_HANDLE_RADIUS + 5) / Math.max(zoom, 0.25);
  const corners: readonly { corner: ResizeCorner; x: number; y: number }[] = [
    { corner: "nw", x: bounds.minX, y: bounds.minY },
    { corner: "ne", x: bounds.maxX, y: bounds.minY },
    { corner: "se", x: bounds.maxX, y: bounds.maxY },
    { corner: "sw", x: bounds.minX, y: bounds.maxY },
  ];
  for (const c of corners) {
    if (Math.hypot(worldPt.x - c.x, worldPt.y - c.y) <= hitRadius) {
      return c.corner;
    }
  }
  return null;
}

function oppositeCornerPoint(corner: ResizeCorner, bounds: Bounds): Point2D {
  switch (corner) {
    case "nw":
      return { x: bounds.maxX, y: bounds.maxY };
    case "ne":
      return { x: bounds.minX, y: bounds.maxY };
    case "se":
      return { x: bounds.minX, y: bounds.minY };
    case "sw":
      return { x: bounds.maxX, y: bounds.minY };
  }
}

function extractStrokePoint(
  event: PointerEvent | ReactPointerEvent<HTMLCanvasElement>,
  rect: DOMRect,
  viewport: SurfaceViewport,
  startTimeMs: number,
): StrokePoint {
  const worldX = (event.clientX - rect.left) / viewport.zoom + viewport.x;
  const worldY = (event.clientY - rect.top) / viewport.zoom + viewport.y;
  const isStylus = event.pointerType === "pen";
  const pressure =
    isStylus && Number.isFinite(event.pressure) && event.pressure >= 0
      ? clamp(event.pressure, 0, 1)
      : DEFAULT_MOUSE_PRESSURE;
  const tiltX = isStylus && Number.isFinite(event.tiltX) ? event.tiltX : 0;
  const tiltY = isStylus && Number.isFinite(event.tiltY) ? event.tiltY : 0;
  const t = Math.max(0, (event.timeStamp || Date.now()) - startTimeMs);

  return { x: worldX, y: worldY, pressure, tiltX, tiltY, t };
}

/**
 * Reusable multi-layer HTML5 Canvas 2D Ink Surface shared across Canvas and Notebook Pages.
 * - Layer 2 (Committed): Highlighter pass + Pen/Pencil pass, HiDPI DPR-scaled.
 * - Layer 3 (Active/Ephemeral): Imperative pointermove drawing with zero per-frame React re-renders,
 *   auto-stopping requestAnimationFrame Laser decay (~1.5s), and Lasso selection/transform overlay.
 */
export function InkSurface({
  strokes,
  toolConfig,
  viewport = DEFAULT_VIEWPORT,
  surfaceTone = "dark",
  width: fixedWidth,
  height: fixedHeight,
  className,
  onCommitStroke,
  onCommitErase,
  onCommitLassoTransform,
  onDeleteSelectedStrokes,
  onDetachSelectedStrokes,
  onSelectionChange,
}: InkSurfaceProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const committedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [measuredSize, setMeasuredSize] = useState<{ width: number; height: number }>({
    width: fixedWidth ?? 800,
    height: fixedHeight ?? 600,
  });

  const width = fixedWidth ?? measuredSize.width;
  const height = fixedHeight ?? measuredSize.height;

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  // Keep refs for imperative Layer 3 rendering with zero React re-renders during pointermove.
  const activePointerIdRef = useRef<number | null>(null);
  const activePointsRef = useRef<StrokePoint[]>([]);
  const activeStartTimeRef = useRef<number>(0);
  const shiftKeyRef = useRef<boolean>(false);
  const eraserPathRef = useRef<Point2D[]>([]);
  const laserTrailsRef = useRef<LaserTrail[]>([]);
  const activeLaserTrailRef = useRef<LaserTrail | null>(null);
  const laserRafIdRef = useRef<number | null>(null);
  const lassoPathRef = useRef<Point2D[]>([]);
  const lassoInteractionRef = useRef<LassoInteraction | null>(null);
  const activeGestureConfigRef = useRef<InkToolConfig | null>(null);

  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const toolConfigRef = useRef(toolConfig);
  toolConfigRef.current = toolConfig;
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const surfaceToneRef = useRef(surfaceTone);
  surfaceToneRef.current = surfaceTone;
  const sizeRef = useRef({ width, height });
  sizeRef.current = { width, height };
  const selectedIdSetRef = useRef(selectedIdSet);
  selectedIdSetRef.current = selectedIdSet;

  // Clear selection when leaving lasso tool or when selected strokes disappear.
  useEffect(() => {
    if (toolConfig.tool !== "lasso" && selectedIds.length > 0) {
      setSelectedIds([]);
      onSelectionChange?.([]);
    }
  }, [toolConfig.tool, selectedIds.length, onSelectionChange]);

  useEffect(() => {
    if (selectedIds.length === 0) return;
    const validSet = new Set(strokes.map((s) => s.id));
    const filtered = selectedIds.filter((id) => validSet.has(id));
    if (filtered.length !== selectedIds.length) {
      setSelectedIds(filtered);
      onSelectionChange?.(filtered);
    }
  }, [strokes, selectedIds, onSelectionChange]);

  // Measure container automatically when fixed dimensions are not provided.
  useEffect(() => {
    if (fixedWidth !== undefined && fixedHeight !== undefined) {
      return;
    }
    const el = containerRef.current;
    if (!el) return;

    const updateFromElement = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setMeasuredSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    updateFromElement();

    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(updateFromElement);
    observer.observe(el);
    return () => observer.disconnect();
  }, [fixedWidth, fixedHeight]);

  // Sync backing canvas pixel dimensions with DPR.
  useEffect(() => {
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const pixelW = Math.max(1, Math.round(width * dpr));
    const pixelH = Math.max(1, Math.round(height * dpr));

    for (const canvas of [committedCanvasRef.current, activeCanvasRef.current]) {
      if (!canvas) continue;
      if (canvas.width !== pixelW) canvas.width = pixelW;
      if (canvas.height !== pixelH) canvas.height = pixelH;
    }
  }, [width, height]);

  // Render Layer 2 (Committed Ink) whenever committed strokes, viewport, theme, or size changes.
  useEffect(() => {
    const canvas = committedCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    renderCommittedLayer(ctx, width, height, dpr, strokes, viewport, surfaceTone);
  }, [strokes, viewport, surfaceTone, width, height]);

  const selectionBounds = useMemo(
    () => computeSelectionBounds(strokes, selectedIdSet),
    [strokes, selectedIdSet],
  );
  const selectionBoundsRef = useRef<Bounds | null>(selectionBounds);
  selectionBoundsRef.current = selectionBounds;

  const redrawActiveLayer = useCallback((nowMs: number = performance.now()): boolean => {
    const canvas = activeCanvasRef.current;
    if (!canvas) return false;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;

    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const { width: w, height: h } = sizeRef.current;
    const vp = viewportRef.current;
    const cfg = activeGestureConfigRef.current ?? toolConfigRef.current;
    const tone = surfaceToneRef.current;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, Math.round(w * dpr), Math.round(h * dpr));

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.scale(vp.zoom, vp.zoom);
    ctx.translate(-vp.x, -vp.y);

    // 1. Active in-progress drawing stroke
    const livePoints = activePointsRef.current;
    if (livePoints.length > 0 && isDrawingToolKind(cfg.tool)) {
      if (cfg.tool === "pen") {
        drawPenStroke(ctx, livePoints, {
          color: cfg.color,
          size: cfg.size,
          opacity: cfg.opacity,
          smoothing: cfg.smoothing,
          zoom: vp.zoom,
        });
      } else if (cfg.tool === "pencil") {
        drawPencilStroke(ctx, livePoints, {
          color: cfg.color,
          size: cfg.size,
          opacity: cfg.opacity,
          smoothing: cfg.smoothing,
          zoom: vp.zoom,
        });
      } else if (cfg.tool === "highlighter") {
        const useStraight = cfg.highlighterStraightLine || shiftKeyRef.current;
        drawHighlighterStroke(ctx, livePoints, {
          color: cfg.color,
          size: cfg.size,
          opacity: cfg.opacity,
          smoothing: cfg.smoothing,
          straightLine: useStraight,
          angleSnap: shiftKeyRef.current,
          zoom: vp.zoom,
          surfaceTone: tone,
        });
      }
    }

    // 2. Active Eraser preview
    if (eraserPathRef.current.length > 0 && cfg.tool === "eraser") {
      renderEraserPreview(ctx, eraserPathRef.current, cfg.size, cfg.eraserMode, vp.zoom);
    }

    // 3. Active Lasso loop / live move-or-resize preview / selection handles
    const lassoInteraction = lassoInteractionRef.current;
    if (
      lassoInteraction &&
      (lassoInteraction.kind === "move" || lassoInteraction.kind === "resize")
    ) {
      const transform: LassoTransform =
        lassoInteraction.kind === "move"
          ? { kind: "translate", dx: lassoInteraction.dx, dy: lassoInteraction.dy }
          : {
              kind: "scale",
              originX: lassoInteraction.origin.x,
              originY: lassoInteraction.origin.y,
              scaleX: lassoInteraction.scale,
              scaleY: lassoInteraction.scale,
            };
      const previewStrokes = transformStrokes(
        strokesRef.current,
        selectedIdSetRef.current,
        transform,
      );
      for (const stroke of previewStrokes) {
        if (selectedIdSetRef.current.has(stroke.id)) {
          drawCommittedStroke(ctx, stroke, vp.zoom, tone);
        }
      }
      const previewBounds = computeSelectionBounds(previewStrokes, selectedIdSetRef.current);
      renderLassoOverlay(ctx, [], previewBounds, vp.zoom);
    } else if (lassoPathRef.current.length > 0 || selectionBoundsRef.current) {
      renderLassoOverlay(ctx, lassoPathRef.current, selectionBoundsRef.current, vp.zoom);
    }

    // 4. Ephemeral Laser trails
    const hasLaser = renderLaserTrails(ctx, laserTrailsRef.current, nowMs);

    ctx.restore();
    return hasLaser;
  }, []);

  // Redraw selection handles on Layer 3 when selectionBounds or viewport changes.
  useEffect(() => {
    redrawActiveLayer();
  }, [selectionBounds, viewport, width, height, redrawActiveLayer]);

  const startLaserLoop = useCallback(() => {
    if (laserRafIdRef.current !== null) {
      return;
    }
    const tick = (nowMs: number) => {
      const stillActive = redrawActiveLayer(nowMs);
      if (stillActive) {
        laserRafIdRef.current = window.requestAnimationFrame(tick);
      } else {
        laserRafIdRef.current = null;
      }
    };
    laserRafIdRef.current = window.requestAnimationFrame(tick);
  }, [redrawActiveLayer]);

  useEffect(() => {
    return () => {
      if (laserRafIdRef.current !== null) {
        window.cancelAnimationFrame(laserRafIdRef.current);
        laserRafIdRef.current = null;
      }
    };
  }, []);

  // Delete/Backspace removes Lasso-selected strokes.
  useEffect(() => {
    if (selectedIds.length === 0) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      event.preventDefault();
      onDeleteSelectedStrokes?.(selectedIds);
      setSelectedIds([]);
      onSelectionChange?.([]);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedIds, onDeleteSelectedStrokes, onSelectionChange]);

  // Commit any in-progress Hold-to-Erase gesture immediately when leaving the eraser tool
  // (e.g., user released the momentary stylus side button before lifting the pen tip).
  useEffect(() => {
    const gestureCfg = activeGestureConfigRef.current;
    if (
      toolConfig.tool !== "eraser" &&
      gestureCfg?.tool === "eraser" &&
      eraserPathRef.current.length > 0
    ) {
      const path = eraserPathRef.current;
      eraserPathRef.current = [];
      activePointerIdRef.current = null;
      activeGestureConfigRef.current = null;
      if (gestureCfg.eraserMode === "precision") {
        const result = eraseStrokesPrecision(strokesRef.current, path, gestureCfg.size);
        if (result.changed) {
          onCommitErase?.(result.strokes, result.removedStrokeIds, result.addedStrokes);
        }
      } else {
        const result = eraseStrokesWhole(strokesRef.current, path, gestureCfg.size);
        if (result.changed) {
          onCommitErase?.(result.strokes, result.removedStrokeIds, []);
        }
      }
      redrawActiveLayer();
    }
  }, [toolConfig.tool, onCommitErase, redrawActiveLayer]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (event.button > 0) return;
      const cfg = toolConfigRef.current;
      if (cfg.tool === "select") return;

      const canvas = activeCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();

      const pointerId = event.pointerId ?? 0;
      activePointerIdRef.current = pointerId;
      activeGestureConfigRef.current = { ...cfg };
      shiftKeyRef.current = event.shiftKey;
      if (typeof canvas.setPointerCapture === "function") {
        try {
          canvas.setPointerCapture(pointerId);
        } catch {
          // Ignore synthetic pointer events in tests that cannot be captured.
        }
      }

      const startMs = event.timeStamp || Date.now();
      activeStartTimeRef.current = startMs;
      const pt = extractStrokePoint(event, rect, viewportRef.current, startMs);

      if (isDrawingToolKind(cfg.tool)) {
        activePointsRef.current = [pt];
        redrawActiveLayer();
        return;
      }

      if (cfg.tool === "eraser") {
        eraserPathRef.current = [{ x: pt.x, y: pt.y }];
        redrawActiveLayer();
        return;
      }

      if (cfg.tool === "laser") {
        const now = performance.now();
        const trail: LaserTrail = {
          color: cfg.color,
          size: cfg.size,
          points: [{ x: pt.x, y: pt.y, timestamp: now }],
        };
        activeLaserTrailRef.current = trail;
        laserTrailsRef.current.push(trail);
        redrawActiveLayer(now);
        startLaserLoop();
        return;
      }

      if (cfg.tool === "lasso") {
        const currentBounds = selectionBoundsRef.current;
        if (currentBounds && selectedIdSetRef.current.size > 0) {
          const hitCorner = hitTestResizeCorner(pt, currentBounds, viewportRef.current.zoom);
          if (hitCorner) {
            lassoInteractionRef.current = {
              kind: "resize",
              corner: hitCorner,
              origin: oppositeCornerPoint(hitCorner, currentBounds),
              initialBounds: currentBounds,
              scale: 1,
            };
            redrawActiveLayer();
            return;
          }
          if (isPointInBounds(pt, currentBounds)) {
            lassoInteractionRef.current = {
              kind: "move",
              startWorld: { x: pt.x, y: pt.y },
              dx: 0,
              dy: 0,
            };
            redrawActiveLayer();
            return;
          }
        }

        lassoInteractionRef.current = { kind: "draw" };
        lassoPathRef.current = [{ x: pt.x, y: pt.y }];
        redrawActiveLayer();
      }
    },
    [redrawActiveLayer, startLaserLoop],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      const pointerId = event.pointerId ?? 0;
      if (activePointerIdRef.current !== pointerId) return;

      const canvas = activeCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const cfg = activeGestureConfigRef.current ?? toolConfigRef.current;
      shiftKeyRef.current = event.shiftKey;

      const coalesced =
        typeof event.nativeEvent.getCoalescedEvents === "function"
          ? event.nativeEvent.getCoalescedEvents()
          : [];
      const eventsToProcess: readonly (PointerEvent | ReactPointerEvent<HTMLCanvasElement>)[] =
        coalesced.length > 0 ? coalesced : [event];

      if (isDrawingToolKind(cfg.tool)) {
        for (const ev of eventsToProcess) {
          activePointsRef.current.push(
            extractStrokePoint(ev, rect, viewportRef.current, activeStartTimeRef.current),
          );
        }
        redrawActiveLayer();
        return;
      }

      if (cfg.tool === "eraser") {
        for (const ev of eventsToProcess) {
          const pt = extractStrokePoint(ev, rect, viewportRef.current, activeStartTimeRef.current);
          eraserPathRef.current.push({ x: pt.x, y: pt.y });
        }
        redrawActiveLayer();
        return;
      }

      if (cfg.tool === "laser") {
        const now = performance.now();
        const trail = activeLaserTrailRef.current;
        if (trail) {
          for (const ev of eventsToProcess) {
            const pt = extractStrokePoint(
              ev,
              rect,
              viewportRef.current,
              activeStartTimeRef.current,
            );
            trail.points.push({ x: pt.x, y: pt.y, timestamp: now });
          }
        }
        redrawActiveLayer(now);
        startLaserLoop();
        return;
      }

      if (cfg.tool === "lasso") {
        const pt = extractStrokePoint(event, rect, viewportRef.current, activeStartTimeRef.current);
        const interaction = lassoInteractionRef.current;
        if (!interaction) return;

        if (interaction.kind === "draw") {
          lassoPathRef.current.push({ x: pt.x, y: pt.y });
        } else if (interaction.kind === "move") {
          interaction.dx = pt.x - interaction.startWorld.x;
          interaction.dy = pt.y - interaction.startWorld.y;
        } else if (interaction.kind === "resize") {
          const baseW = Math.max(
            1,
            interaction.initialBounds.maxX - interaction.initialBounds.minX,
          );
          const baseH = Math.max(
            1,
            interaction.initialBounds.maxY - interaction.initialBounds.minY,
          );
          const baseDiag = Math.hypot(baseW, baseH);
          const currDiag = Math.hypot(pt.x - interaction.origin.x, pt.y - interaction.origin.y);
          interaction.scale = Math.max(0.15, currDiag / baseDiag);
        }
        redrawActiveLayer();
      }
    },
    [redrawActiveLayer, startLaserLoop],
  );

  const finishPointerInteraction = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      const pointerId = event.pointerId ?? 0;
      if (activePointerIdRef.current !== pointerId) return;
      activePointerIdRef.current = null;
      const cfg = activeGestureConfigRef.current ?? toolConfigRef.current;
      activeGestureConfigRef.current = null;

      const canvas = activeCanvasRef.current;
      if (canvas && typeof canvas.releasePointerCapture === "function") {
        try {
          canvas.releasePointerCapture(pointerId);
        } catch {
          // Ignore when pointer was not captured.
        }
      }

      if (isDrawingToolKind(cfg.tool)) {
        const rawPoints = activePointsRef.current;
        activePointsRef.current = [];

        if (rawPoints.length > 0) {
          const useStraight =
            cfg.tool === "highlighter" && (cfg.highlighterStraightLine || shiftKeyRef.current);
          const finalPoints = useStraight
            ? processHighlighterPoints(rawPoints, {
                straightLine: true,
                angleSnap: shiftKeyRef.current,
              })
            : rawPoints;

          const timestamp = new Date().toISOString();
          const committed: Stroke = {
            id: generateUuidV7(),
            createdAt: timestamp,
            updatedAt: timestamp,
            tool: cfg.tool,
            color: cfg.color,
            size: cfg.size,
            opacity: cfg.opacity,
            smoothing: useStraight ? 0 : cfg.smoothing,
            points: finalPoints,
            anchor: { kind: "free" },
          };
          onCommitStroke?.(committed);
        }
        redrawActiveLayer();
        return;
      }

      if (cfg.tool === "eraser") {
        const path = eraserPathRef.current;
        eraserPathRef.current = [];
        if (path.length > 0) {
          if (cfg.eraserMode === "precision") {
            const result = eraseStrokesPrecision(strokesRef.current, path, cfg.size);
            if (result.changed) {
              onCommitErase?.(result.strokes, result.removedStrokeIds, result.addedStrokes);
            }
          } else {
            const result = eraseStrokesWhole(strokesRef.current, path, cfg.size);
            if (result.changed) {
              onCommitErase?.(result.strokes, result.removedStrokeIds, []);
            }
          }
        }
        redrawActiveLayer();
        return;
      }

      if (cfg.tool === "laser") {
        activeLaserTrailRef.current = null;
        startLaserLoop();
        return;
      }

      if (cfg.tool === "lasso") {
        const interaction = lassoInteractionRef.current;
        lassoInteractionRef.current = null;

        if (interaction?.kind === "draw") {
          const polygon = lassoPathRef.current;
          lassoPathRef.current = [];
          const nextSelected = selectStrokesByLasso(strokesRef.current, polygon);
          setSelectedIds(nextSelected);
          onSelectionChange?.(nextSelected);
        } else if (interaction?.kind === "move") {
          if (Math.hypot(interaction.dx, interaction.dy) > 0.5) {
            const nextStrokes = transformStrokes(
              strokesRef.current,
              selectedIdSetRef.current,
              { kind: "translate", dx: interaction.dx, dy: interaction.dy },
              new Date().toISOString(),
            );
            onCommitLassoTransform?.(nextStrokes);
          }
        } else if (interaction?.kind === "resize") {
          if (Math.abs(interaction.scale - 1) > 0.01) {
            const nextStrokes = transformStrokes(
              strokesRef.current,
              selectedIdSetRef.current,
              {
                kind: "scale",
                originX: interaction.origin.x,
                originY: interaction.origin.y,
                scaleX: interaction.scale,
                scaleY: interaction.scale,
              },
              new Date().toISOString(),
            );
            onCommitLassoTransform?.(nextStrokes);
          }
        }

        redrawActiveLayer();
      }
    },
    [
      onCommitErase,
      onCommitLassoTransform,
      onCommitStroke,
      onSelectionChange,
      redrawActiveLayer,
      startLaserLoop,
    ],
  );

  const handleRecolorSelection = useCallback(
    (color: string) => {
      if (selectedIdSet.size === 0) return;
      const nextStrokes = transformStrokes(
        strokes,
        selectedIdSet,
        { kind: "recolor", color },
        new Date().toISOString(),
      );
      onCommitLassoTransform?.(nextStrokes);
    },
    [strokes, selectedIdSet, onCommitLassoTransform],
  );

  const hasAnchoredSelection = useMemo(
    () =>
      selectedIds.length > 0 &&
      strokes.some((s) => selectedIdSet.has(s.id) && s.anchor.kind === "card"),
    [strokes, selectedIdSet, selectedIds.length],
  );

  const handleDetachSelection = useCallback(() => {
    if (!hasAnchoredSelection || !onDetachSelectedStrokes) return;
    onDetachSelectedStrokes(selectedIds);
  }, [hasAnchoredSelection, onDetachSelectedStrokes, selectedIds]);

  const handleDeleteSelection = useCallback(() => {
    if (selectedIds.length === 0) return;
    onDeleteSelectedStrokes?.(selectedIds);
    setSelectedIds([]);
    onSelectionChange?.([]);
  }, [selectedIds, onDeleteSelectedStrokes, onSelectionChange]);

  const selectionBarStyle = useMemo(() => {
    if (!selectionBounds || selectedIds.length === 0) return null;
    const left = (selectionBounds.minX - viewport.x) * viewport.zoom;
    const top = Math.max(8, (selectionBounds.minY - viewport.y) * viewport.zoom - 40);
    return { left, top };
  }, [selectionBounds, selectedIds.length, viewport]);

  return (
    <div
      ref={containerRef}
      className={`ink-surface${className ? ` ${className}` : ""}`}
      data-tool={toolConfig.tool}
    >
      <canvas
        ref={committedCanvasRef}
        className="ink-layer ink-layer-committed"
        aria-hidden="true"
      />
      <canvas
        ref={activeCanvasRef}
        className="ink-layer ink-layer-active"
        aria-label="Ink Drawing Surface"
        style={{
          pointerEvents: toolConfig.tool === "select" ? "none" : "auto",
          touchAction: "none",
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointerInteraction}
        onPointerCancel={finishPointerInteraction}
      />

      {selectionBarStyle && (
        <div
          className="lasso-action-bar"
          role="toolbar"
          aria-label="Lasso Selection Actions"
          style={{ left: `${selectionBarStyle.left}px`, top: `${selectionBarStyle.top}px` }}
        >
          <label className="lasso-action-button" title="Recolor selection">
            <Palette size={14} aria-hidden="true" />
            <span>Recolor</span>
            <input
              type="color"
              className="lasso-color-input"
              aria-label="Recolor selected strokes"
              value={toolConfig.color}
              onChange={(event) => handleRecolorSelection(event.target.value)}
            />
          </label>
          {hasAnchoredSelection && onDetachSelectedStrokes && (
            <button
              type="button"
              className="lasso-action-button"
              aria-label="Ungroup / Detach Strokes"
              title="Ungroup / Detach Strokes (Ctrl+Shift+G)"
              onClick={handleDetachSelection}
            >
              <Unlink size={14} aria-hidden="true" />
              <span>Detach</span>
            </button>
          )}
          <button
            type="button"
            className="lasso-action-button lasso-action-danger"
            aria-label="Delete selected strokes"
            onClick={handleDeleteSelection}
          >
            <Trash2 size={14} aria-hidden="true" />
            <span>Delete</span>
          </button>
        </div>
      )}
    </div>
  );
}

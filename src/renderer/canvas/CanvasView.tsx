import {
  type ChangeEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { FileText, ImagePlus, Minus, Music, Plus, Trash2, Type, Unlink } from "lucide-react";
import { createDefaultDialogClient } from "../../adapters/tauri/dialogClient";
import { isTauriRuntime } from "../../adapters/tauri/settingsClient";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import { useAudioPlayerStore } from "../../audio";
import {
  type AnchorSide,
  type CanvasCard,
  type CanvasViewport,
  type CardRect,
  type CardResizeCorner,
  type Connector,
  DEFAULT_TEXT_CARD_HEIGHT,
  DEFAULT_TEXT_CARD_WIDTH,
  type InkToolConfig,
  type Point2D,
  type Stroke,
  type TextFontSizePreset,
  anchorStrokeToBestCard,
  bringCardToFront,
  chooseBestConnectorSides,
  computeDotGridSpec,
  createConnector,
  createTextCard,
  deleteCardsWithAnchoredStrokes,
  deleteConnector,
  deleteConnectorsForCards,
  detachStrokesByIds,
  detachStrokesFromCard,
  encodeStrokesForStorage,
  findNearestPort,
  getAnchoredStrokeCount,
  getNextZIndex,
  panViewportByScreenDelta,
  resizeCardFromCorner,
  resolveStrokesToWorld,
  screenToWorld,
  updateCard,
  updateConnector,
  zoomViewportAtScreenPoint,
} from "../../domain";
import { asHtmlElement, isEditableTarget } from "../dom/isEditableTarget";
import { useRegisterShortcutHandlers } from "../input/useShortcutDispatcher";
import { useInkToolStore } from "../../ui/stores/inkToolStore";
import { InkSurface } from "../ink/InkSurface";
import { type SurfaceTone } from "../ink/strokeRenderer";
import { ConnectorLayer, type DraftConnectorState } from "./ConnectorLayer";
import { AudioCardView } from "./cards/AudioCard";
import { ImageCardView } from "./cards/ImageCard";
import { PdfPinCardView } from "./cards/PdfPinCard";
import { TextCardView } from "./cards/TextCard";
import { useClipboardIngest } from "./useClipboardIngest";

export interface CanvasViewProps {
  documentId?: string;
  vaultPath?: string;
  bundleRelPath: string;
  vaultClient: VaultClient;
  viewport: CanvasViewport;
  cards: readonly CanvasCard[];
  connectors?: readonly Connector[];
  strokes: readonly Stroke[];
  toolConfig: InkToolConfig;
  surfaceTone?: SurfaceTone;
  onViewportChange: (nextViewport: CanvasViewport) => void;
  onCommitCards: (nextCards: CanvasCard[]) => void;
  onAppendCard?: (card: CanvasCard) => void;
  onCommitConnectors?: (nextConnectors: Connector[]) => void;
  onCommitCardsAndStrokes?: (
    nextCards: CanvasCard[],
    nextStrokes: Stroke[],
    nextConnectors?: Connector[],
  ) => void;
  onCommitStroke: (stroke: Stroke) => void;
  onCommitErase: (nextStrokes: Stroke[], removedIds: string[], addedStrokes: Stroke[]) => void;
  onCommitLassoTransform: (nextStrokes: Stroke[]) => void;
  onDeleteSelectedStrokes: (selectedIds: string[]) => void;
  onRequestSelectTool?: () => void;
  onOpenPinnedPdf?: (card: Extract<CanvasCard, { kind: "pdf" }>) => void;
}

type PointerGesture =
  | {
      kind: "pan";
      pointerId: number;
      button: number;
      startClientX: number;
      startClientY: number;
      lastClientX: number;
      lastClientY: number;
      moved: boolean;
    }
  | {
      kind: "drag-card";
      pointerId: number;
      cardId: string;
      startClientX: number;
      startClientY: number;
      initialRect: CardRect;
      moved: boolean;
    }
  | {
      kind: "resize-card";
      pointerId: number;
      cardId: string;
      corner: CardResizeCorner;
      startClientX: number;
      startClientY: number;
      initialRect: CardRect;
      defaultLockAspect: boolean;
      moved: boolean;
    }
  | {
      kind: "drag-connector";
      pointerId: number;
      fromCardId: string;
      fromSide: AnchorSide;
    };

/**
 * Returns true when a plain wheel event (without Ctrl/Meta zoom modifier) originates inside
 * a scrollable element within a Canvas Card (such as `.text-card-content`) that has room to scroll.
 */
function shouldLetCardScroll(
  target: EventTarget | null,
  container: HTMLElement,
  deltaX: number,
  deltaY: number,
): boolean {
  let node = asHtmlElement(target);
  while (node && node !== container) {
    if (node.classList.contains("text-card-content")) {
      const canScrollY = node.scrollHeight > node.clientHeight + 1;
      const canScrollX = node.scrollWidth > node.clientWidth + 1;
      if (canScrollY && Math.abs(deltaY) > 0) {
        const atTop = node.scrollTop <= 0 && deltaY < 0;
        const atBottom = node.scrollTop + node.clientHeight >= node.scrollHeight - 1 && deltaY > 0;
        if (!atTop && !atBottom) {
          return true;
        }
      }
      if (canScrollX && Math.abs(deltaX) > 0) {
        const atLeft = node.scrollLeft <= 0 && deltaX < 0;
        const atRight = node.scrollLeft + node.clientWidth >= node.scrollWidth - 1 && deltaX > 0;
        if (!atLeft && !atRight) {
          return true;
        }
      }
    }
    node = node.parentElement;
  }
  return false;
}

function renderDotGrid(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  viewport: CanvasViewport,
  surfaceTone: SurfaceTone,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const pixelW = Math.max(1, Math.round(width * dpr));
  const pixelH = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== pixelW) canvas.width = pixelW;
  if (canvas.height !== pixelH) canvas.height = pixelH;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, pixelW, pixelH);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const spec = computeDotGridSpec(viewport.zoom);

  const startWorldX = Math.floor(viewport.x / spec.spacingWorld) * spec.spacingWorld;
  const endWorldX = viewport.x + width / viewport.zoom + spec.spacingWorld;
  const startWorldY = Math.floor(viewport.y / spec.spacingWorld) * spec.spacingWorld;
  const endWorldY = viewport.y + height / viewport.zoom + spec.spacingWorld;

  ctx.fillStyle =
    surfaceTone === "dark"
      ? `rgba(164, 173, 188, ${spec.opacity})`
      : `rgba(76, 85, 102, ${spec.opacity})`;

  const radius = spec.radiusScreen;
  for (let wx = startWorldX; wx <= endWorldX; wx += spec.spacingWorld) {
    const sx = (wx - viewport.x) * viewport.zoom;
    if (sx < -4 || sx > width + 4) continue;
    for (let wy = startWorldY; wy <= endWorldY; wy += spec.spacingWorld) {
      const sy = (wy - viewport.y) * viewport.zoom;
      if (sy < -4 || sy > height + 4) continue;
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

const EMPTY_CONNECTORS: readonly Connector[] = [];

export function CanvasView({
  documentId = "",
  vaultPath = "",
  bundleRelPath,
  vaultClient,
  viewport,
  cards,
  connectors = EMPTY_CONNECTORS,
  strokes,
  toolConfig,
  surfaceTone = "dark",
  onViewportChange,
  onCommitCards,
  onAppendCard,
  onCommitConnectors,
  onCommitCardsAndStrokes,
  onCommitStroke,
  onCommitErase,
  onCommitLassoTransform,
  onDeleteSelectedStrokes,
  onRequestSelectTool,
  onOpenPinnedPdf,
}: CanvasViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const gridCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imagePickerRef = useRef<HTMLInputElement | null>(null);
  const pdfPickerRef = useRef<HTMLInputElement | null>(null);
  const audioPickerRef = useRef<HTMLInputElement | null>(null);

  const [size, setSize] = useState<{ width: number; height: number }>({ width: 960, height: 640 });
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [selectedConnectorId, setSelectedConnectorId] = useState<string | null>(null);
  const [connectingFromCardId, setConnectingFromCardId] = useState<string | null>(null);
  const [draftConnector, setDraftConnector] = useState<DraftConnectorState | null>(null);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [lassoSelectedIds, setLassoSelectedIds] = useState<string[]>([]);
  const [contextMenu, setContextMenu] = useState<{
    cardId: string;
    x: number;
    y: number;
  } | null>(null);
  const panMode = useInkToolStore((s) => s.panMode);
  const [isPanning, setIsPanning] = useState(false);
  const [liveCardPreview, setLiveCardPreview] = useState<{
    cardId: string;
    rect: CardRect;
  } | null>(null);

  const gestureRef = useRef<PointerGesture | null>(null);
  const suppressContextMenuUntilRef = useRef<number>(0);
  const lastPointerClientRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const connectorsRef = useRef(connectors);
  connectorsRef.current = connectors;
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const liveCardPreviewRef = useRef(liveCardPreview);
  liveCardPreviewRef.current = liveCardPreview;
  const draftConnectorRef = useRef(draftConnector);
  draftConnectorRef.current = draftConnector;

  // Measure container automatically.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Render Layer 1 zoom-adaptive dot grid.
  useEffect(() => {
    const canvas = gridCanvasRef.current;
    if (!canvas) return;
    renderDotGrid(canvas, size.width, size.height, viewport, surfaceTone);
  }, [size.width, size.height, viewport, surfaceTone]);

  // Clear selection/editing if selected card was deleted or tool changed away from Select.
  useEffect(() => {
    if (selectedCardId && !cards.some((c) => c.id === selectedCardId)) {
      setSelectedCardId(null);
      setEditingCardId(null);
    }
  }, [cards, selectedCardId]);

  useEffect(() => {
    if (selectedConnectorId && !connectors.some((c) => c.id === selectedConnectorId)) {
      setSelectedConnectorId(null);
    }
  }, [connectors, selectedConnectorId]);

  useEffect(() => {
    if (toolConfig.tool !== "select") {
      setEditingCardId(null);
    }
  }, [toolConfig.tool]);

  const handleDeleteCard = useCallback(
    (cardId: string) => {
      const idSet = new Set([cardId]);
      const { cards: nextCards, strokes: nextStrokes } = deleteCardsWithAnchoredStrokes(
        cardsRef.current,
        strokesRef.current,
        idSet,
      );
      const nextConnectors = deleteConnectorsForCards(connectorsRef.current, idSet);
      useAudioPlayerStore.getState().stopIfMatchesCard(cardId);
      setSelectedCardId((curr) => (curr === cardId ? null : curr));
      setEditingCardId((curr) => (curr === cardId ? null : curr));
      setContextMenu(null);
      if (onCommitCardsAndStrokes) {
        onCommitCardsAndStrokes(nextCards, nextStrokes, nextConnectors);
      } else {
        onCommitCards(nextCards);
      }
    },
    [onCommitCards, onCommitCardsAndStrokes],
  );

  const handleSelectConnector = useCallback((connectorId: string | null) => {
    setSelectedConnectorId(connectorId);
    if (connectorId !== null) {
      setSelectedCardId(null);
      setEditingCardId(null);
    }
  }, []);

  const handleToggleConnectorStyle = useCallback(
    (connectorId: string) => {
      const next = updateConnector(connectorsRef.current, connectorId, (c) => ({
        ...c,
        style: c.style === "curved" ? "straight" : "curved",
      }));
      onCommitConnectors?.(next);
    },
    [onCommitConnectors],
  );

  const handleUpdateConnectorLabel = useCallback(
    (connectorId: string, label: string) => {
      const next = updateConnector(connectorsRef.current, connectorId, (c) => {
        const updated = { ...c };
        if (label.length > 0) {
          updated.label = label;
        } else {
          delete updated.label;
        }
        return updated;
      });
      onCommitConnectors?.(next);
    },
    [onCommitConnectors],
  );

  const handleDeleteConnector = useCallback(
    (connectorId: string) => {
      const next = deleteConnector(connectorsRef.current, connectorId);
      setSelectedConnectorId((curr) => (curr === connectorId ? null : curr));
      onCommitConnectors?.(next);
    },
    [onCommitConnectors],
  );

  const handleDetachCardStrokes = useCallback(
    (cardId: string) => {
      const card = cardsRef.current.find((c) => c.id === cardId);
      if (!card) return;
      const nextStrokes = detachStrokesFromCard(strokesRef.current, card);
      setContextMenu(null);
      onCommitLassoTransform(nextStrokes);
    },
    [onCommitLassoTransform],
  );

  const handleDetachSelectedStrokes = useCallback(
    (strokeIds: string[]) => {
      if (strokeIds.length === 0) return;
      const nextStrokes = detachStrokesByIds(
        strokesRef.current,
        new Set(strokeIds),
        cardsRef.current,
      );
      onCommitLassoTransform(nextStrokes);
    },
    [onCommitLassoTransform],
  );

  const handleOpenCardContextMenu = useCallback(
    (cardId: string, event: ReactMouseEvent<HTMLElement>) => {
      if (Date.now() <= suppressContextMenuUntilRef.current) {
        return;
      }
      const rect = containerRef.current?.getBoundingClientRect();
      const x = rect ? event.clientX - rect.left : event.clientX;
      const y = rect ? event.clientY - rect.top : event.clientY;
      setContextMenu({ cardId, x, y });
    },
    [],
  );

  const handleUngroupShortcut = useCallback(() => {
    if (lassoSelectedIds.length > 0) {
      const hasAnchored = strokesRef.current.some(
        (s) => lassoSelectedIds.includes(s.id) && s.anchor.kind === "card",
      );
      if (hasAnchored) {
        handleDetachSelectedStrokes(lassoSelectedIds);
        return;
      }
    }
    if (selectedCardId && getAnchoredStrokeCount(strokesRef.current, selectedCardId) > 0) {
      handleDetachCardStrokes(selectedCardId);
    }
  }, [lassoSelectedIds, selectedCardId, handleDetachSelectedStrokes, handleDetachCardStrokes]);

  useRegisterShortcutHandlers({ ungroupStrokes: handleUngroupShortcut }, true);

  // Escape context menu / connect mode, Delete selected card/connector. (Pan mode is driven by useShortcutDispatcher via panMode.)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (connectingFromCardId) {
          setConnectingFromCardId(null);
          setDraftConnector(null);
          return;
        }
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
      }

      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        selectedConnectorId &&
        !isEditableTarget(event.target)
      ) {
        event.preventDefault();
        handleDeleteConnector(selectedConnectorId);
        return;
      }

      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        selectedCardId &&
        !editingCardId &&
        !isEditableTarget(event.target)
      ) {
        event.preventDefault();
        handleDeleteCard(selectedCardId);
      }
    };

    const handleWindowBlur = () => {
      setIsPanning(false);
      setContextMenu(null);
      gestureRef.current = null;
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [
    connectingFromCardId,
    contextMenu,
    selectedCardId,
    selectedConnectorId,
    editingCardId,
    lassoSelectedIds,
    handleDeleteCard,
    handleDeleteConnector,
    handleDetachCardStrokes,
    handleDetachSelectedStrokes,
  ]);

  const getInsertionWorldPoint = useCallback(
    (clientPos?: { clientX: number; clientY: number }): Point2D => {
      const el = containerRef.current;
      const rect = el?.getBoundingClientRect();
      const vp = viewportRef.current;
      const pos = clientPos ?? lastPointerClientRef.current;

      if (rect && pos && rect.width > 0 && rect.height > 0) {
        const sx = pos.clientX - rect.left;
        const sy = pos.clientY - rect.top;
        if (sx >= 0 && sx <= rect.width && sy >= 0 && sy <= rect.height) {
          return screenToWorld({ x: sx, y: sy }, vp);
        }
      }
      return screenToWorld({ x: size.width / 2, y: size.height / 2 }, vp);
    },
    [size.width, size.height],
  );

  const handleCreateIngestedCard = useCallback(
    (card: CanvasCard) => {
      if (onAppendCard) {
        onAppendCard(card);
      } else {
        onCommitCards([...cardsRef.current, card]);
      }
      onRequestSelectTool?.();
      setSelectedCardId(card.id);
    },
    [onAppendCard, onCommitCards, onRequestSelectTool],
  );

  const { isDragOver, ingestFile, ingestFilePath, handleDragOver, handleDragLeave, handleDrop } =
    useClipboardIngest({
      enabled: editingCardId === null,
      bundleRelPath,
      vaultClient,
      getInsertionWorldPoint,
      getNextZIndex: () => getNextZIndex(cardsRef.current),
      onCreateCard: handleCreateIngestedCard,
    });

  const handlePickNativeAsset = useCallback(
    async (kind: "image" | "pdf" | "audio") => {
      if (!isTauriRuntime()) {
        if (kind === "image") imagePickerRef.current?.click();
        else if (kind === "pdf") pdfPickerRef.current?.click();
        else audioPickerRef.current?.click();
        return;
      }

      const dialog = createDefaultDialogClient();
      if (!dialog.pickFiles) return;

      const options =
        kind === "image"
          ? {
              title: "Add Image Card",
              multiple: true,
              filters: [
                { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif", "svg"] },
              ],
            }
          : kind === "pdf"
            ? {
                title: "Add PDF Card",
                multiple: false,
                filters: [{ name: "PDF Documents", extensions: ["pdf"] }],
              }
            : {
                title: "Add Audio Card",
                multiple: false,
                filters: [
                  { name: "Audio Files", extensions: ["mp3", "wav", "ogg", "m4a", "webm"] },
                ],
              };

      const paths = await dialog.pickFiles(options);
      if (paths.length === 0) return;

      const center = screenToWorld({ x: size.width / 2, y: size.height / 2 }, viewportRef.current);
      const baseZ = getNextZIndex(cardsRef.current);
      for (let i = 0; i < paths.length; i += 1) {
        const filePath = paths[i];
        if (filePath) {
          await ingestFilePath(filePath, { x: center.x + i * 28, y: center.y + i * 28 }, baseZ + i);
        }
      }
    },
    [ingestFilePath, size.width, size.height],
  );

  const handleAssetFilePicked = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files;
      if (!files || files.length === 0) return;
      const center = screenToWorld({ x: size.width / 2, y: size.height / 2 }, viewportRef.current);
      const baseZ = getNextZIndex(cardsRef.current);
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        if (file) {
          void ingestFile(file, { x: center.x + i * 28, y: center.y + i * 28 }, baseZ + i);
        }
      }
      event.target.value = "";
    },
    [ingestFile, size.width, size.height],
  );

  // Native non-passive wheel listener: Ctrl+Wheel / trackpad pinch zooms anchored at cursor;
  // plain wheel pans unless scrolling scrollable content inside a Text Card.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleNativeWheel = (event: WheelEvent) => {
      const isZoom = event.ctrlKey || event.metaKey;
      if (!isZoom && shouldLetCardScroll(event.target, el, event.deltaX, event.deltaY)) {
        return;
      }

      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const vp = viewportRef.current;

      if (isZoom) {
        const screenAnchor: Point2D = {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        };
        const zoomFactor = Math.exp(-event.deltaY * 0.0022);
        const nextViewport = zoomViewportAtScreenPoint(vp, vp.zoom * zoomFactor, screenAnchor);
        onViewportChange(nextViewport);
      } else {
        const nextViewport = panViewportByScreenDelta(vp, -event.deltaX, -event.deltaY);
        onViewportChange(nextViewport);
      }
    };

    el.addEventListener("wheel", handleNativeWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleNativeWheel);
  }, [onViewportChange]);

  const handleStartConnectFromCard = useCallback((cardId: string) => {
    setConnectingFromCardId(cardId);
    setSelectedCardId(cardId);
    setSelectedConnectorId(null);
    setEditingCardId(null);
    setContextMenu(null);
  }, []);

  const handleSelectCard = useCallback(
    (cardId: string) => {
      if (connectingFromCardId && connectingFromCardId !== cardId) {
        const fromCard = cardsRef.current.find((c) => c.id === connectingFromCardId);
        const toCard = cardsRef.current.find((c) => c.id === cardId);
        setConnectingFromCardId(null);
        setDraftConnector(null);
        if (fromCard && toCard) {
          const { fromSide, toSide } = chooseBestConnectorSides(fromCard, toCard);
          const nextConnector = createConnector({
            fromCardId: fromCard.id,
            fromSide,
            toCardId: toCard.id,
            toSide,
          });
          onCommitConnectors?.([...connectorsRef.current, nextConnector]);
          setSelectedConnectorId(nextConnector.id);
          setSelectedCardId(null);
          return;
        }
      }
      setSelectedCardId(cardId);
      setSelectedConnectorId(null);
    },
    [connectingFromCardId, onCommitConnectors],
  );

  const handleCardDragStart = useCallback(
    (cardId: string, event: ReactPointerEvent<HTMLElement>) => {
      if (panMode || connectingFromCardId) return;
      const card = cardsRef.current.find((c) => c.id === cardId);
      if (!card) return;
      gestureRef.current = {
        kind: "drag-card",
        pointerId: event.pointerId ?? 0,
        cardId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        initialRect: { x: card.x, y: card.y, width: card.width, height: card.height },
        moved: false,
      };
      // Do NOT capture pointer eagerly on pointerdown; defer until drag threshold is crossed
      // so native click/dblclick events still target the Card cleanly.
    },
    [panMode, connectingFromCardId],
  );

  const handleCardResizeStart = useCallback(
    (cardId: string, corner: CardResizeCorner, event: ReactPointerEvent<HTMLElement>) => {
      if (panMode) return;
      const card = cardsRef.current.find((c) => c.id === cardId);
      if (!card) return;
      gestureRef.current = {
        kind: "resize-card",
        pointerId: event.pointerId ?? 0,
        cardId,
        corner,
        startClientX: event.clientX,
        startClientY: event.clientY,
        initialRect: { x: card.x, y: card.y, width: card.width, height: card.height },
        defaultLockAspect: card.kind === "image",
        moved: false,
      };
      containerRef.current?.setPointerCapture?.(event.pointerId ?? 0);
    },
    [panMode],
  );

  const handlePortDragStart = useCallback(
    (cardId: string, side: AnchorSide, event: ReactPointerEvent<HTMLElement>) => {
      if (panMode || (event.button ?? 0) !== 0) return;
      const rect = containerRef.current?.getBoundingClientRect();
      const vp = viewportRef.current;
      const worldPt = screenToWorld(
        {
          x: rect ? event.clientX - rect.left : event.clientX,
          y: rect ? event.clientY - rect.top : event.clientY,
        },
        vp,
      );
      gestureRef.current = {
        kind: "drag-connector",
        pointerId: event.pointerId ?? 0,
        fromCardId: cardId,
        fromSide: side,
      };
      setDraftConnector({
        fromCardId: cardId,
        fromSide: side,
        currentWorld: worldPt,
        snappedTarget: null,
      });
      try {
        containerRef.current?.setPointerCapture?.(event.pointerId ?? 0);
      } catch {
        // Ignore synthetic pointer events in tests.
      }
    },
    [panMode],
  );

  const handleContainerPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      lastPointerClientRef.current = { clientX: event.clientX, clientY: event.clientY };
      setContextMenu(null);

      // Middle-mouse drag, Right-mouse drag (non-pen), OR Pan mode (H / Space / stylus pan) + Primary drag pans.
      const isRightMousePan = event.button === 2 && event.pointerType !== "pen";
      if (event.button === 1 || isRightMousePan || (panMode && (event.button ?? 0) === 0)) {
        if (!isRightMousePan) {
          event.preventDefault();
        }
        gestureRef.current = {
          kind: "pan",
          pointerId: event.pointerId ?? 0,
          button: event.button ?? 0,
          startClientX: event.clientX,
          startClientY: event.clientY,
          lastClientX: event.clientX,
          lastClientY: event.clientY,
          moved: !isRightMousePan,
        };
        if (!isRightMousePan) {
          setIsPanning(true);
          try {
            containerRef.current?.setPointerCapture?.(event.pointerId ?? 0);
          } catch {
            // Ignore synthetic pointer events in tests.
          }
        }
        return;
      }

      // Clicking empty canvas background in Select mode deselects any active card or connector.
      if (toolConfig.tool === "select" && (event.button ?? 0) === 0) {
        if (connectingFromCardId) {
          setConnectingFromCardId(null);
          setDraftConnector(null);
        }
        setSelectedCardId(null);
        setSelectedConnectorId(null);
        setEditingCardId(null);
      }
    },
    [connectingFromCardId, panMode, toolConfig.tool],
  );

  const handleContainerPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      lastPointerClientRef.current = { clientX: event.clientX, clientY: event.clientY };

      // Live preview arrow while in click-to-connect mode
      if (connectingFromCardId && !gestureRef.current) {
        const fromCard = cardsRef.current.find((c) => c.id === connectingFromCardId);
        if (fromCard) {
          const rect = containerRef.current?.getBoundingClientRect();
          const vp = viewportRef.current;
          const worldPt = screenToWorld(
            {
              x: rect ? event.clientX - rect.left : event.clientX,
              y: rect ? event.clientY - rect.top : event.clientY,
            },
            vp,
          );
          const snap = findNearestPort(
            worldPt,
            cardsRef.current,
            connectingFromCardId,
            Math.max(36, 48 / vp.zoom),
          );
          const targetRect = snap ? cardsRef.current.find((c) => c.id === snap.cardId) : null;
          const { fromSide } = targetRect
            ? chooseBestConnectorSides(fromCard, targetRect)
            : chooseBestConnectorSides(fromCard, {
                x: worldPt.x,
                y: worldPt.y,
                width: 1,
                height: 1,
              });
          const nextDraft: DraftConnectorState = {
            fromCardId: connectingFromCardId,
            fromSide,
            currentWorld: worldPt,
            snappedTarget: snap
              ? { cardId: snap.cardId, side: snap.side, point: snap.point }
              : null,
          };
          draftConnectorRef.current = nextDraft;
          setDraftConnector(nextDraft);
        }
      }

      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== (event.pointerId ?? 0)) return;

      const vp = viewportRef.current;

      if (gesture.kind === "pan") {
        if (!gesture.moved) {
          const dist = Math.hypot(
            event.clientX - gesture.startClientX,
            event.clientY - gesture.startClientY,
          );
          if (dist < 3) {
            return;
          }
          gesture.moved = true;
          setIsPanning(true);
          try {
            containerRef.current?.setPointerCapture?.(gesture.pointerId);
          } catch {
            // Ignore synthetic pointer events in tests.
          }
        }
        const dx = event.clientX - gesture.lastClientX;
        const dy = event.clientY - gesture.lastClientY;
        gesture.lastClientX = event.clientX;
        gesture.lastClientY = event.clientY;
        onViewportChange(panViewportByScreenDelta(vp, dx, dy));
        return;
      }

      if (gesture.kind === "drag-card") {
        const screenDist = Math.hypot(
          event.clientX - gesture.startClientX,
          event.clientY - gesture.startClientY,
        );
        if (!gesture.moved && screenDist < 4) {
          return;
        }
        if (!gesture.moved) {
          gesture.moved = true;
          try {
            containerRef.current?.setPointerCapture?.(gesture.pointerId);
          } catch {
            // Ignore synthetic pointer events in tests.
          }
        }
        const dxWorld = (event.clientX - gesture.startClientX) / vp.zoom;
        const dyWorld = (event.clientY - gesture.startClientY) / vp.zoom;
        const nextPreview = {
          cardId: gesture.cardId,
          rect: {
            ...gesture.initialRect,
            x: gesture.initialRect.x + dxWorld,
            y: gesture.initialRect.y + dyWorld,
          },
        };
        liveCardPreviewRef.current = nextPreview;
        setLiveCardPreview(nextPreview);
        return;
      }

      if (gesture.kind === "resize-card") {
        const dxWorld = (event.clientX - gesture.startClientX) / vp.zoom;
        const dyWorld = (event.clientY - gesture.startClientY) / vp.zoom;
        if (Math.hypot(dxWorld, dyWorld) > 0.5) {
          gesture.moved = true;
        }
        // Image cards lock aspect ratio by default; Shift toggles free resize.
        const lockAspectRatio = gesture.defaultLockAspect ? !event.shiftKey : event.shiftKey;
        const nextRect = resizeCardFromCorner(
          gesture.initialRect,
          gesture.corner,
          dxWorld,
          dyWorld,
          { lockAspectRatio },
        );
        const nextPreview = { cardId: gesture.cardId, rect: nextRect };
        liveCardPreviewRef.current = nextPreview;
        setLiveCardPreview(nextPreview);
        return;
      }

      if (gesture.kind === "drag-connector") {
        const rect = containerRef.current?.getBoundingClientRect();
        const worldPt = screenToWorld(
          {
            x: rect ? event.clientX - rect.left : event.clientX,
            y: rect ? event.clientY - rect.top : event.clientY,
          },
          vp,
        );
        const snap = findNearestPort(
          worldPt,
          cardsRef.current,
          gesture.fromCardId,
          Math.max(36, 48 / vp.zoom),
        );
        const nextDraft: DraftConnectorState = {
          fromCardId: gesture.fromCardId,
          fromSide: gesture.fromSide,
          currentWorld: worldPt,
          snappedTarget: snap ? { cardId: snap.cardId, side: snap.side, point: snap.point } : null,
        };
        draftConnectorRef.current = nextDraft;
        setDraftConnector(nextDraft);
      }
    },
    [connectingFromCardId, onViewportChange],
  );

  const finishContainerGesture = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== (event.pointerId ?? 0)) return;
      gestureRef.current = null;
      try {
        containerRef.current?.releasePointerCapture?.(event.pointerId ?? 0);
      } catch {
        // Ignore if not captured.
      }

      if (gesture.kind === "pan") {
        if (gesture.button === 2 && gesture.moved) {
          suppressContextMenuUntilRef.current = Date.now() + 300;
        }
        setIsPanning(false);
        return;
      }

      if (gesture.kind === "drag-connector") {
        const draft = draftConnectorRef.current;
        setDraftConnector(null);
        if (draft?.snappedTarget) {
          const nextConnector = createConnector({
            fromCardId: draft.fromCardId,
            fromSide: draft.fromSide,
            toCardId: draft.snappedTarget.cardId,
            toSide: draft.snappedTarget.side,
          });
          onCommitConnectors?.([...connectorsRef.current, nextConnector]);
          setSelectedConnectorId(nextConnector.id);
          setSelectedCardId(null);
        }
        return;
      }

      const preview = liveCardPreviewRef.current;
      setLiveCardPreview(null);
      if (gesture.moved && preview && preview.cardId === gesture.cardId) {
        const resizedOrMoved = updateCard(cardsRef.current, gesture.cardId, (card) => ({
          ...card,
          x: preview.rect.x,
          y: preview.rect.y,
          width: preview.rect.width,
          height: preview.rect.height,
        }));
        onCommitCards(bringCardToFront(resizedOrMoved, gesture.cardId));
      }
    },
    [onCommitCards, onCommitConnectors],
  );

  const handleStartTextEdit = useCallback((cardId: string) => {
    setSelectedCardId(cardId);
    setEditingCardId(cardId);
  }, []);

  const handleEndTextEdit = useCallback(
    (cardId: string, nextHtml: string) => {
      setEditingCardId((curr) => (curr === cardId ? null : curr));
      const existing = cardsRef.current.find((c) => c.id === cardId);
      if (!existing || existing.kind !== "text" || existing.html === nextHtml) {
        return;
      }
      const nextCards = updateCard(cardsRef.current, cardId, (c) =>
        c.kind === "text" ? { ...c, html: nextHtml } : c,
      );
      onCommitCards(bringCardToFront(nextCards, cardId));
    },
    [onCommitCards],
  );

  const handleChangeTextFontSize = useCallback(
    (cardId: string, fontSize: TextFontSizePreset) => {
      const nextCards = updateCard(cardsRef.current, cardId, (c) =>
        c.kind === "text" ? { ...c, fontSize } : c,
      );
      onCommitCards(bringCardToFront(nextCards, cardId));
    },
    [onCommitCards],
  );

  const handleInkCommitStroke = useCallback(
    (worldStroke: Stroke) => {
      const anchored = anchorStrokeToBestCard(worldStroke, cardsRef.current);
      onCommitStroke(anchored);
    },
    [onCommitStroke],
  );

  const handleInkCommitErase = useCallback(
    (nextWorldStrokes: Stroke[], removedIds: string[], addedStrokes: Stroke[]) => {
      const encoded = encodeStrokesForStorage(nextWorldStrokes, cardsRef.current);
      onCommitErase(encoded, removedIds, addedStrokes);
    },
    [onCommitErase],
  );

  const handleInkCommitLassoTransform = useCallback(
    (nextWorldStrokes: Stroke[]) => {
      const encoded = encodeStrokesForStorage(nextWorldStrokes, cardsRef.current);
      onCommitLassoTransform(encoded);
    },
    [onCommitLassoTransform],
  );

  const handleCreateTextCardAtCenter = useCallback(() => {
    const center = screenToWorld({ x: size.width / 2, y: size.height / 2 }, viewportRef.current);
    const card = createTextCard({
      x: center.x - DEFAULT_TEXT_CARD_WIDTH / 2,
      y: center.y - DEFAULT_TEXT_CARD_HEIGHT / 2,
      zIndex: getNextZIndex(cardsRef.current),
    });
    onCommitCards([...cardsRef.current, card]);
    onRequestSelectTool?.();
    setSelectedCardId(card.id);
    setEditingCardId(card.id);
  }, [onCommitCards, onRequestSelectTool, size.width, size.height]);

  const handleCanvasDoubleClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (toolConfig.tool !== "select" || panMode) return;
      const target = asHtmlElement(event.target);
      if (
        target?.closest(".canvas-card") ||
        target?.closest(".canvas-hud") ||
        target?.closest(".canvas-add-bar")
      ) {
        return;
      }
      const worldPt = getInsertionWorldPoint({
        clientX: event.clientX,
        clientY: event.clientY,
      });

      // Second line of defense: if double-click coordinates fall inside an existing Card,
      // edit/open that Card instead of creating a new overlapping Card.
      let hitCard: CanvasCard | null = null;
      for (const existing of cardsRef.current) {
        if (
          worldPt.x >= existing.x &&
          worldPt.x <= existing.x + existing.width &&
          worldPt.y >= existing.y &&
          worldPt.y <= existing.y + existing.height
        ) {
          if (!hitCard || existing.zIndex >= hitCard.zIndex) {
            hitCard = existing;
          }
        }
      }
      if (hitCard) {
        setSelectedCardId(hitCard.id);
        if (hitCard.kind === "text") {
          setEditingCardId(hitCard.id);
        } else if (hitCard.kind === "pdf") {
          onOpenPinnedPdf?.(hitCard);
        }
        return;
      }

      const card = createTextCard({
        x: worldPt.x - DEFAULT_TEXT_CARD_WIDTH / 2,
        y: worldPt.y - DEFAULT_TEXT_CARD_HEIGHT / 2,
        zIndex: getNextZIndex(cardsRef.current),
      });
      onCommitCards([...cardsRef.current, card]);
      setSelectedCardId(card.id);
      setEditingCardId(card.id);
    },
    [getInsertionWorldPoint, onCommitCards, onOpenPinnedPdf, panMode, toolConfig.tool],
  );

  const handleZoomByFactor = useCallback(
    (factor: number) => {
      const centerScreen: Point2D = { x: size.width / 2, y: size.height / 2 };
      onViewportChange(
        zoomViewportAtScreenPoint(
          viewportRef.current,
          viewportRef.current.zoom * factor,
          centerScreen,
        ),
      );
    },
    [onViewportChange, size.width, size.height],
  );

  const handleResetZoom = useCallback(() => {
    const centerScreen: Point2D = { x: size.width / 2, y: size.height / 2 };
    onViewportChange(zoomViewportAtScreenPoint(viewportRef.current, 1, centerScreen));
  }, [onViewportChange, size.width, size.height]);

  const effectiveCards = useMemo<CanvasCard[]>(() => {
    if (!liveCardPreview) {
      return [...cards];
    }
    return cards.map((c) =>
      c.id === liveCardPreview.cardId ? { ...c, ...liveCardPreview.rect } : c,
    );
  }, [cards, liveCardPreview]);

  const resolvedWorldStrokes = useMemo(
    () => resolveStrokesToWorld(strokes, effectiveCards),
    [strokes, effectiveCards],
  );

  const anchoredCountByCardId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const stroke of strokes) {
      if (stroke.anchor.kind === "card") {
        counts.set(stroke.anchor.cardId, (counts.get(stroke.anchor.cardId) ?? 0) + 1);
      }
    }
    return counts;
  }, [strokes]);

  const effectiveInkToolConfig = useMemo<InkToolConfig>(
    () => (panMode || isPanning ? { ...toolConfig, tool: "select" } : toolConfig),
    [panMode, isPanning, toolConfig],
  );

  const cardsInteractive = toolConfig.tool === "select" && !panMode && !isPanning;
  const zoomPercent = Math.round(viewport.zoom * 100);
  const contextMenuAnchoredCount = contextMenu
    ? (anchoredCountByCardId.get(contextMenu.cardId) ?? 0)
    : 0;

  return (
    <div
      ref={containerRef}
      className="canvas-view"
      data-panning={isPanning ? "active" : panMode ? "ready" : "off"}
      data-drag-over={isDragOver ? "true" : "false"}
      aria-label="Infinite Canvas"
      onPointerDown={handleContainerPointerDown}
      onPointerMove={handleContainerPointerMove}
      onPointerUp={finishContainerGesture}
      onPointerCancel={finishContainerGesture}
      onContextMenu={(event) => {
        // Suppress native WebKitGTK context menu on Canvas background (and after right-click pan)
        event.preventDefault();
      }}
      onDoubleClick={handleCanvasDoubleClick}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Layer 1: Zoom-adaptive dot grid */}
      <canvas ref={gridCanvasRef} className="canvas-grid-layer" aria-hidden="true" />

      {/* Synchronized SVG Connector Layer */}
      <ConnectorLayer
        viewport={viewport}
        cards={effectiveCards}
        connectors={connectors}
        interactive={cardsInteractive}
        selectedConnectorId={selectedConnectorId}
        draftConnector={draftConnector}
        onSelectConnector={handleSelectConnector}
        onToggleStyle={handleToggleConnectorStyle}
        onUpdateLabel={handleUpdateConnectorLabel}
        onDeleteConnector={handleDeleteConnector}
      />

      {/* Synchronized DOM Card Layer */}
      <div
        className="canvas-card-layer"
        style={{
          transform: `translate3d(${-viewport.x * viewport.zoom}px, ${-viewport.y * viewport.zoom}px, 0) scale(${viewport.zoom})`,
          pointerEvents: cardsInteractive ? "auto" : "none",
        }}
      >
        {effectiveCards.map((card) => {
          const anchoredCount = anchoredCountByCardId.get(card.id) ?? 0;

          if (card.kind === "text") {
            return (
              <TextCardView
                key={card.id}
                card={card}
                selected={selectedCardId === card.id}
                editing={editingCardId === card.id}
                interactive={cardsInteractive}
                anchoredStrokeCount={anchoredCount}
                onSelect={handleSelectCard}
                onStartEdit={handleStartTextEdit}
                onEndEdit={handleEndTextEdit}
                onChangeFontSize={handleChangeTextFontSize}
                onDragStart={handleCardDragStart}
                onResizeStart={handleCardResizeStart}
                onPortDragStart={handlePortDragStart}
                onStartConnect={handleStartConnectFromCard}
                onDetachStrokes={handleDetachCardStrokes}
                onContextMenu={handleOpenCardContextMenu}
                onDelete={handleDeleteCard}
              />
            );
          }

          if (card.kind === "image") {
            return (
              <ImageCardView
                key={card.id}
                card={card}
                bundleRelPath={bundleRelPath}
                vaultClient={vaultClient}
                selected={selectedCardId === card.id}
                interactive={cardsInteractive}
                anchoredStrokeCount={anchoredCount}
                onSelect={handleSelectCard}
                onDragStart={handleCardDragStart}
                onResizeStart={handleCardResizeStart}
                onPortDragStart={handlePortDragStart}
                onStartConnect={handleStartConnectFromCard}
                onDetachStrokes={handleDetachCardStrokes}
                onContextMenu={handleOpenCardContextMenu}
                onDelete={handleDeleteCard}
              />
            );
          }

          if (card.kind === "audio") {
            return (
              <AudioCardView
                key={card.id}
                card={card}
                vaultPath={vaultPath}
                bundleRelPath={bundleRelPath}
                sourceTabId={documentId}
                vaultClient={vaultClient}
                selected={selectedCardId === card.id}
                interactive={cardsInteractive}
                anchoredStrokeCount={anchoredCount}
                onSelect={handleSelectCard}
                onDragStart={handleCardDragStart}
                onResizeStart={handleCardResizeStart}
                onPortDragStart={handlePortDragStart}
                onStartConnect={handleStartConnectFromCard}
                onDetachStrokes={handleDetachCardStrokes}
                onContextMenu={handleOpenCardContextMenu}
                onDelete={handleDeleteCard}
              />
            );
          }

          if (card.kind === "pdf") {
            return (
              <PdfPinCardView
                key={card.id}
                card={card}
                bundleRelPath={bundleRelPath}
                vaultClient={vaultClient}
                selected={selectedCardId === card.id}
                interactive={cardsInteractive}
                anchoredStrokeCount={anchoredCount}
                onSelect={handleSelectCard}
                onDragStart={handleCardDragStart}
                onResizeStart={handleCardResizeStart}
                onPortDragStart={handlePortDragStart}
                onStartConnect={handleStartConnectFromCard}
                onDetachStrokes={handleDetachCardStrokes}
                onContextMenu={handleOpenCardContextMenu}
                onDelete={handleDeleteCard}
                onOpenPinnedPdf={(pdfCard) => onOpenPinnedPdf?.(pdfCard)}
              />
            );
          }

          return null;
        })}
      </div>

      {/* Layers 2 & 3: Shared InkSurface pixel-locked to the exact same viewport */}
      <InkSurface
        className="canvas-ink-overlay"
        strokes={resolvedWorldStrokes}
        toolConfig={effectiveInkToolConfig}
        viewport={viewport}
        surfaceTone={surfaceTone}
        width={size.width}
        height={size.height}
        onCommitStroke={handleInkCommitStroke}
        onCommitErase={handleInkCommitErase}
        onCommitLassoTransform={handleInkCommitLassoTransform}
        onDeleteSelectedStrokes={onDeleteSelectedStrokes}
        onDetachSelectedStrokes={handleDetachSelectedStrokes}
        onSelectionChange={setLassoSelectedIds}
      />

      {contextMenu && (
        <div
          className="canvas-context-menu"
          role="menu"
          aria-label="Card Actions"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {contextMenuAnchoredCount > 0 && (
            <button
              type="button"
              role="menuitem"
              className="canvas-context-menu-item"
              onClick={() => handleDetachCardStrokes(contextMenu.cardId)}
            >
              <Unlink size={14} aria-hidden="true" />
              <span>Ungroup / Detach Strokes ({contextMenuAnchoredCount})</span>
              <span className="canvas-context-shortcut">Ctrl+Shift+G</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="canvas-context-menu-item danger"
            onClick={() => handleDeleteCard(contextMenu.cardId)}
          >
            <Trash2 size={14} aria-hidden="true" />
            <span>
              Delete Card
              {contextMenuAnchoredCount > 0 ? ` (+${contextMenuAnchoredCount} strokes)` : ""}
            </span>
          </button>
        </div>
      )}

      {isDragOver && (
        <div className="canvas-drop-overlay" aria-live="polite">
          Drop image or text onto Canvas
        </div>
      )}

      {connectingFromCardId && (
        <div className="canvas-connect-hint" role="status" aria-live="polite">
          <span>Click another Card to connect an arrow</span>
          <button
            type="button"
            className="vault-mini-button"
            onClick={(e) => {
              e.stopPropagation();
              setConnectingFromCardId(null);
              setDraftConnector(null);
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {/* Hidden file pickers for native Add Card buttons */}
      <input
        ref={imagePickerRef}
        type="file"
        accept="image/*"
        multiple
        className="visually-hidden"
        aria-label="Add Image Card"
        onChange={handleAssetFilePicked}
      />
      <input
        ref={pdfPickerRef}
        type="file"
        accept="application/pdf,.pdf"
        className="visually-hidden"
        aria-label="Add PDF Card"
        onChange={handleAssetFilePicked}
      />
      <input
        ref={audioPickerRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm"
        className="visually-hidden"
        aria-label="Add Audio Card"
        onChange={handleAssetFilePicked}
      />

      {/* Native Add Card Dock (bottom-left) */}
      <div
        className="canvas-add-bar"
        role="toolbar"
        aria-label="Add Card"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="canvas-hud-btn"
          title="Add Text Card"
          aria-label="Add Text Card"
          onClick={handleCreateTextCardAtCenter}
        >
          <Type size={14} aria-hidden="true" />
          <span>Text Card</span>
        </button>
        <button
          type="button"
          className="canvas-hud-btn"
          title="Add Image Card"
          aria-label="Add Image Card"
          onClick={() => void handlePickNativeAsset("image")}
        >
          <ImagePlus size={14} aria-hidden="true" />
          <span>Image</span>
        </button>
        <button
          type="button"
          className="canvas-hud-btn"
          title="Add Pinned PDF Card"
          aria-label="Add PDF Card"
          onClick={() => void handlePickNativeAsset("pdf")}
        >
          <FileText size={14} aria-hidden="true" />
          <span>PDF</span>
        </button>
        <button
          type="button"
          className="canvas-hud-btn"
          title="Add Audio Card"
          aria-label="Add Audio Card"
          onClick={() => void handlePickNativeAsset("audio")}
        >
          <Music size={14} aria-hidden="true" />
          <span>Audio</span>
        </button>
      </div>

      {/* Zoom & Card HUD */}
      <div
        className="canvas-hud"
        role="toolbar"
        aria-label="Canvas Controls"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="canvas-hud-btn"
          title="New Text Card"
          aria-label="New Text Card"
          onClick={handleCreateTextCardAtCenter}
        >
          <Type size={14} aria-hidden="true" />
          <span>Text</span>
        </button>
        <span className="canvas-hud-sep" aria-hidden="true" />
        <button
          type="button"
          className="canvas-hud-btn"
          title="Zoom out"
          aria-label="Zoom out"
          onClick={() => handleZoomByFactor(1 / 1.25)}
        >
          <Minus size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="canvas-hud-btn canvas-hud-zoom"
          title="Reset zoom to 100%"
          aria-label={`Zoom ${zoomPercent}%`}
          onClick={handleResetZoom}
        >
          {zoomPercent}%
        </button>
        <button
          type="button"
          className="canvas-hud-btn"
          title="Zoom in"
          aria-label="Zoom in"
          onClick={() => handleZoomByFactor(1.25)}
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

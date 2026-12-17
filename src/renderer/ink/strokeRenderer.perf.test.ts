import { describe, expect, it, vi } from "vitest";
import {
  type CanvasCard,
  type Connector,
  type Stroke,
  type StrokePoint,
  createConnector,
  createImageCard,
  createPdfCard,
  createTextCard,
  createAudioCard,
  findBestAnchorCard,
  generateUuidV7,
} from "../../domain";
import { type SurfaceViewport, filterVisibleStrokes, renderCommittedLayer } from "./strokeRenderer";

function createMockCanvasContext(): CanvasRenderingContext2D {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    rect: vi.fn(),
    strokeRect: vi.fn(),
    setLineDash: vi.fn(),
    createPattern: vi.fn(() => null),
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    fillStyle: "#ffffff",
    strokeStyle: "#ffffff",
    lineWidth: 1,
    lineCap: "round",
    lineJoin: "round",
  } as unknown as CanvasRenderingContext2D;
}

function buildStressStrokes(count: number): Stroke[] {
  const tools: Stroke["tool"][] = ["pen", "pencil", "highlighter"];
  const now = new Date().toISOString();
  const strokes: Stroke[] = [];

  for (let i = 0; i < count; i += 1) {
    // Spread strokes across a 10x10 grid of 1000x1000 world tiles (0..10000)
    const tileX = (i % 10) * 1000;
    const tileY = (Math.floor(i / 10) % 10) * 1000;
    const baseX = tileX + ((i * 37) % 800);
    const baseY = tileY + ((i * 53) % 800);

    const points: StrokePoint[] = [];
    for (let p = 0; p < 12; p += 1) {
      points.push({
        x: baseX + p * 8,
        y: baseY + Math.sin(p * 0.6) * 12,
        pressure: 0.4 + (p % 5) * 0.1,
        tiltX: 0,
        tiltY: 0,
        t: p * 8,
      });
    }

    strokes.push({
      id: generateUuidV7(),
      createdAt: now,
      updatedAt: now,
      tool: tools[i % tools.length] ?? "pen",
      color: "#60a5fa",
      size: i % 3 === 2 ? 14 : 3,
      opacity: i % 3 === 2 ? 0.35 : 1,
      smoothing: 0.65,
      points,
      anchor: { kind: "free" },
    });
  }

  return strokes;
}

function buildStressCardsAndConnectors(): { cards: CanvasCard[]; connectors: Connector[] } {
  const cards: CanvasCard[] = [];
  for (let i = 0; i < 24; i += 1) {
    const x = (i % 6) * 420;
    const y = Math.floor(i / 6) * 320;
    const mod = i % 4;
    if (mod === 0) {
      cards.push(createTextCard({ x, y, html: `<p>Note card ${i}</p>`, zIndex: i + 1 }));
    } else if (mod === 1) {
      cards.push(
        createImageCard({
          x,
          y,
          assetId: `img-${i}`,
          assetRelPath: `assets/img-${i}.png`,
          mimeType: "image/png",
          originalName: `diagram-${i}.png`,
          naturalWidth: 640,
          naturalHeight: 400,
          zIndex: i + 1,
        }),
      );
    } else if (mod === 2) {
      cards.push(
        createPdfCard({
          x,
          y,
          assetId: `pdf-${i}`,
          assetRelPath: `assets/paper-${i}.pdf`,
          originalName: `paper-${i}.pdf`,
          pageCount: 55,
          zIndex: i + 1,
        }),
      );
    } else {
      cards.push(
        createAudioCard({
          x,
          y,
          assetId: `aud-${i}`,
          assetRelPath: `assets/lecture-${i}.mp3`,
          mimeType: "audio/mpeg",
          originalName: `lecture-${i}.mp3`,
          durationSec: 180,
          zIndex: i + 1,
        }),
      );
    }
  }

  const connectors: Connector[] = [];
  for (let i = 0; i < 16; i += 1) {
    const source = cards[i];
    const target = cards[i + 1];
    if (source && target) {
      connectors.push(
        createConnector({
          fromCardId: source.id,
          toCardId: target.id,
          fromSide: "right",
          toSide: "left",
          label: `link ${i + 1}`,
        }),
      );
    }
  }

  return { cards, connectors };
}

describe("T014 Large-Canvas Stress & Culling Performance", () => {
  it("culls offscreen strokes and renders 1,200+ smoothed strokes across pan/zoom frames rapidly", () => {
    const strokes = buildStressStrokes(1200);
    const { cards, connectors } = buildStressCardsAndConnectors();

    expect(strokes.length).toBeGreaterThanOrEqual(1000);
    expect(cards.length).toBeGreaterThanOrEqual(20);
    expect(connectors.length).toBeGreaterThan(0);

    // Viewport showing only the top-left 1280x800 region of the 10000x10000 world
    const viewport: SurfaceViewport = { x: 0, y: 0, zoom: 1 };
    const visible = filterVisibleStrokes(strokes, 1280, 800, viewport);
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.length).toBeLessThan(strokes.length * 0.25);

    const ctx = createMockCanvasContext();

    // First frame populates WeakMap geometry & bounds caches
    renderCommittedLayer(ctx, 1280, 800, 1, strokes, viewport, "dark");

    // Simulate 10 consecutive pan frames at zoom=1; cached geometry should keep frames fast
    const start = performance.now();
    for (let step = 1; step <= 10; step += 1) {
      renderCommittedLayer(
        ctx,
        1280,
        800,
        1,
        strokes,
        { x: step * 15, y: step * 10, zoom: 1 },
        "dark",
      );
    }
    const elapsedMs = performance.now() - start;
    const avgFrameMs = elapsedMs / 10;

    // Average frame should stay well under interactive 60fps budget (generous 50ms CI threshold)
    expect(avgFrameMs).toBeLessThan(50);

    // Auto-anchoring lookup across 24 cards stays responsive
    const sampleStroke = strokes[0];
    expect(sampleStroke).toBeDefined();
    if (sampleStroke) {
      const anchored = findBestAnchorCard(sampleStroke.points, cards);
      expect(anchored === null || typeof anchored.id === "string").toBe(true);
    }
  });
});

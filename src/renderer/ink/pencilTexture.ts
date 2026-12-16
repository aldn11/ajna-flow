const GRAIN_TILE_SIZE = 64;
const MAX_CACHED_TEXTURES = 32;

const grainCanvasCache = new Map<string, HTMLCanvasElement>();

function parseHexRgb(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, "");
  if (cleaned.length === 3) {
    const r = Number.parseInt((cleaned[0] ?? "0").repeat(2), 16);
    const g = Number.parseInt((cleaned[1] ?? "0").repeat(2), 16);
    const b = Number.parseInt((cleaned[2] ?? "0").repeat(2), 16);
    return [
      Number.isFinite(r) ? r : 200,
      Number.isFinite(g) ? g : 200,
      Number.isFinite(b) ? b : 200,
    ];
  }
  if (cleaned.length >= 6) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    return [
      Number.isFinite(r) ? r : 200,
      Number.isFinite(g) ? g : 200,
      Number.isFinite(b) ? b : 200,
    ];
  }
  return [200, 200, 200];
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates (and caches) a deterministic 64x64 procedural graphite paper-grain tile tinted to `color`.
 * Returns null if offscreen canvas pixel manipulation is unavailable (e.g., headless jsdom).
 */
export function getPencilGrainCanvas(color: string): HTMLCanvasElement | null {
  if (typeof document === "undefined") {
    return null;
  }

  const cached = grainCanvasCache.get(color);
  if (cached) {
    return cached;
  }

  const canvas = document.createElement("canvas");
  canvas.width = GRAIN_TILE_SIZE;
  canvas.height = GRAIN_TILE_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof ctx.createImageData !== "function") {
    return null;
  }

  const [r, g, b] = parseHexRgb(color);
  const imageData = ctx.createImageData(GRAIN_TILE_SIZE, GRAIN_TILE_SIZE);
  const rand = createMulberry32(0x9e3779b9);

  for (let i = 0; i < imageData.data.length; i += 4) {
    // Paper tooth grain: sparse high-contrast graphite speckles with soft mid-tones.
    const n1 = rand();
    const n2 = rand();
    const tooth = n1 * 0.65 + n2 * 0.35;
    const alpha = tooth > 0.34 ? Math.round(((tooth - 0.34) / 0.66) * 235) : 0;
    imageData.data[i] = r;
    imageData.data[i + 1] = g;
    imageData.data[i + 2] = b;
    imageData.data[i + 3] = alpha;
  }

  ctx.putImageData(imageData, 0, 0);

  if (grainCanvasCache.size >= MAX_CACHED_TEXTURES) {
    const oldestKey = grainCanvasCache.keys().next().value;
    if (oldestKey !== undefined) {
      grainCanvasCache.delete(oldestKey);
    }
  }
  grainCanvasCache.set(color, canvas);
  return canvas;
}

export function getPencilGrainPattern(
  ctx: CanvasRenderingContext2D,
  color: string,
): CanvasPattern | null {
  if (typeof ctx.createPattern !== "function") {
    return null;
  }
  const tile = getPencilGrainCanvas(color);
  if (!tile) {
    return null;
  }
  return ctx.createPattern(tile, "repeat");
}

export function clearPencilGrainCache(): void {
  grainCanvasCache.clear();
}

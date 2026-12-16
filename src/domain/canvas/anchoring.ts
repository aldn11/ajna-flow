import type { Point2D, Stroke, StrokePoint } from "../ink-engine/types";
import type { CanvasCard, CardRect } from "./cards";

const EPSILON = 1e-6;

/**
 * Clips a 2D line segment P0->P1 against an axis-aligned rectangle using Liang-Barsky.
 * Returns `[t0, t1]` in `[0, 1]` if the segment intersects the rectangle, or `null` otherwise.
 */
function clipSegmentToRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rect: CardRect,
): [number, number] | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const minX = rect.x;
  const maxX = rect.x + rect.width;
  const minY = rect.y;
  const maxY = rect.y + rect.height;

  let t0 = 0;
  let t1 = 1;

  const p = [-dx, dx, -dy, dy];
  const q = [x0 - minX, maxX - x0, y0 - minY, maxY - y0];

  for (let i = 0; i < 4; i += 1) {
    const pi = p[i] ?? 0;
    const qi = q[i] ?? 0;
    if (Math.abs(pi) < 1e-12) {
      if (qi < 0) {
        return null;
      }
    } else {
      const r = qi / pi;
      if (pi < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }

  if (t0 > t1) {
    return null;
  }
  return [t0, t1];
}

function isPointInsideRect(pt: Point2D, rect: CardRect): boolean {
  return (
    pt.x >= rect.x &&
    pt.x <= rect.x + rect.width &&
    pt.y >= rect.y &&
    pt.y <= rect.y + rect.height
  );
}

interface CardOverlapMetrics {
  overlapLength: number;
  firstTouchParam: number;
  touched: boolean;
}

function measureStrokeOverlapWithCard(
  strokePoints: readonly Point2D[],
  card: CardRect,
): CardOverlapMetrics {
  if (strokePoints.length === 0) {
    return { overlapLength: 0, firstTouchParam: Number.POSITIVE_INFINITY, touched: false };
  }

  if (strokePoints.length === 1) {
    const pt = strokePoints[0];
    if (pt && isPointInsideRect(pt, card)) {
      return { overlapLength: 1e-3, firstTouchParam: 0, touched: true };
    }
    return { overlapLength: 0, firstTouchParam: Number.POSITIVE_INFINITY, touched: false };
  }

  let totalLength = 0;
  let firstTouchParam = Number.POSITIVE_INFINITY;
  let touched = false;

  for (let i = 0; i < strokePoints.length - 1; i += 1) {
    const a = strokePoints[i];
    const b = strokePoints[i + 1];
    if (!a || !b) continue;

    const clipped = clipSegmentToRect(a.x, a.y, b.x, b.y, card);
    if (!clipped) continue;

    const [t0, t1] = clipped;
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    const insideLen = (t1 - t0) * segLen;

    touched = true;
    const touchParam = i + t0;
    if (touchParam < firstTouchParam) {
      firstTouchParam = touchParam;
    }
    totalLength += insideLen;
  }

  // If the stroke grazed the card border or was a zero-length multi-point tap inside the card,
  // give it a tiny positive overlap so it still anchors cleanly.
  if (touched && totalLength === 0) {
    totalLength = 1e-3;
  }

  return { overlapLength: totalLength, firstTouchParam, touched };
}

/**
 * Finds the single Card with the greatest polyline overlap length for a finished Stroke.
 * Tie-breaker: first Card touched chronologically along the stroke (then highest zIndex).
 * Returns `null` if the stroke intersects zero Cards.
 */
export function findBestAnchorCard(
  strokePoints: readonly Point2D[],
  cards: readonly CanvasCard[],
): CanvasCard | null {
  if (strokePoints.length === 0 || cards.length === 0) {
    return null;
  }

  let bestCard: CanvasCard | null = null;
  let bestOverlap = 0;
  let bestFirstTouch = Number.POSITIVE_INFINITY;

  for (const card of cards) {
    if (card.width <= 0 || card.height <= 0) {
      continue;
    }
    const metrics = measureStrokeOverlapWithCard(strokePoints, card);
    if (!metrics.touched || metrics.overlapLength <= 0) {
      continue;
    }

    if (bestCard === null) {
      bestCard = card;
      bestOverlap = metrics.overlapLength;
      bestFirstTouch = metrics.firstTouchParam;
      continue;
    }

    const diff = metrics.overlapLength - bestOverlap;
    if (diff > EPSILON) {
      bestCard = card;
      bestOverlap = metrics.overlapLength;
      bestFirstTouch = metrics.firstTouchParam;
    } else if (Math.abs(diff) <= EPSILON) {
      // Chronological tie-breaker: first card touched along the stroke wins.
      const touchDiff = metrics.firstTouchParam - bestFirstTouch;
      if (touchDiff < -EPSILON || (Math.abs(touchDiff) <= EPSILON && card.zIndex > bestCard.zIndex)) {
        bestCard = card;
        bestOverlap = metrics.overlapLength;
        bestFirstTouch = metrics.firstTouchParam;
      }
    }
  }

  return bestCard;
}

/**
 * Converts world-space StrokePoints into Card-normalized coordinates `[nx, ny]`.
 * Points extending outside the Card border naturally have `nx < 0` or `nx > 1` (and same for `ny`).
 */
export function toCardNormalizedPoints(
  worldPoints: readonly StrokePoint[],
  card: CardRect,
): StrokePoint[] {
  const safeW = card.width > 0 ? card.width : 1;
  const safeH = card.height > 0 ? card.height : 1;
  return worldPoints.map((pt) => ({
    ...pt,
    x: (pt.x - card.x) / safeW,
    y: (pt.y - card.y) / safeH,
  }));
}

/**
 * Reconstructs world-space StrokePoints dynamically from Card-normalized coordinates
 * and the Card's current `{ x, y, width, height }`.
 */
export function toWorldPoints(
  normalizedPoints: readonly StrokePoint[],
  card: CardRect,
): StrokePoint[] {
  return normalizedPoints.map((pt) => ({
    ...pt,
    x: card.x + pt.x * card.width,
    y: card.y + pt.y * card.height,
  }));
}

/**
 * Auto-anchors a freshly committed world-space Stroke to the highest-overlap Card,
 * or keeps it free in world coordinates if it intersects zero Cards.
 */
export function anchorStrokeToBestCard(
  worldStroke: Stroke,
  cards: readonly CanvasCard[],
): Stroke {
  const bestCard = findBestAnchorCard(worldStroke.points, cards);
  if (!bestCard) {
    return worldStroke.anchor.kind === "free"
      ? worldStroke
      : { ...worldStroke, anchor: { kind: "free" } };
  }
  return {
    ...worldStroke,
    anchor: { kind: "card", cardId: bestCard.id },
    points: toCardNormalizedPoints(worldStroke.points, bestCard),
  };
}

/**
 * Resolves a stored Stroke into world coordinates for rendering, hit-testing, erasing, and lassoing.
 * Preserves `stroke.anchor` metadata so callers can still inspect whether it is anchored.
 */
export function resolveStrokeToWorld(
  stroke: Stroke,
  cardMap: ReadonlyMap<string, CardRect>,
): Stroke {
  if (stroke.anchor.kind !== "card") {
    return stroke;
  }
  const card = cardMap.get(stroke.anchor.cardId);
  if (!card) {
    return stroke;
  }
  return {
    ...stroke,
    points: toWorldPoints(stroke.points, card),
  };
}

export function resolveStrokesToWorld(
  strokes: readonly Stroke[],
  cards: readonly CanvasCard[],
): Stroke[] {
  if (strokes.length === 0) {
    return [];
  }
  const cardMap = new Map<string, CardRect>();
  for (const card of cards) {
    cardMap.set(card.id, card);
  }
  return strokes.map((stroke) => resolveStrokeToWorld(stroke, cardMap));
}

/**
 * Re-encodes world-space Strokes back into storage representation (normalizing points for any
 * Stroke whose anchor targets an existing Card).
 */
export function encodeStrokesForStorage(
  worldStrokes: readonly Stroke[],
  cards: readonly CanvasCard[],
): Stroke[] {
  if (worldStrokes.length === 0) {
    return [];
  }
  const cardMap = new Map<string, CardRect>();
  for (const card of cards) {
    cardMap.set(card.id, card);
  }
  return worldStrokes.map((stroke) => {
    if (stroke.anchor.kind !== "card") {
      return stroke;
    }
    const card = cardMap.get(stroke.anchor.cardId);
    if (!card) {
      return { ...stroke, anchor: { kind: "free" } };
    }
    return {
      ...stroke,
      points: toCardNormalizedPoints(stroke.points, card),
    };
  });
}

/**
 * Detaches all Strokes anchored to `card`, converting their normalized points back into exact
 * current world coordinates with `anchor: { kind: "free" }`.
 */
export function detachStrokesFromCard(
  strokes: readonly Stroke[],
  card: CanvasCard,
  timestamp: string = new Date().toISOString(),
): Stroke[] {
  let changed = false;
  const next = strokes.map((stroke) => {
    if (stroke.anchor.kind === "card" && stroke.anchor.cardId === card.id) {
      changed = true;
      return {
        ...stroke,
        updatedAt: timestamp,
        anchor: { kind: "free" as const },
        points: toWorldPoints(stroke.points, card),
      };
    }
    return stroke;
  });
  return changed ? next : [...strokes];
}

/**
 * Detaches a specific set of Stroke IDs (e.g. from Lasso selection) from their anchored Cards
 * back into free Canvas world coordinates, preserving exact visual position and scale.
 */
export function detachStrokesByIds(
  strokes: readonly Stroke[],
  strokeIds: ReadonlySet<string>,
  cards: readonly CanvasCard[],
  timestamp: string = new Date().toISOString(),
): Stroke[] {
  if (strokeIds.size === 0) {
    return [...strokes];
  }
  const cardMap = new Map<string, CardRect>();
  for (const card of cards) {
    cardMap.set(card.id, card);
  }

  let changed = false;
  const next = strokes.map((stroke) => {
    if (!strokeIds.has(stroke.id) || stroke.anchor.kind !== "card") {
      return stroke;
    }
    const card = cardMap.get(stroke.anchor.cardId);
    if (!card) {
      return stroke;
    }
    changed = true;
    return {
      ...stroke,
      updatedAt: timestamp,
      anchor: { kind: "free" as const },
      points: toWorldPoints(stroke.points, card),
    };
  });
  return changed ? next : [...strokes];
}

/**
 * Atomically deletes the specified Cards and all Strokes anchored to them.
 */
export function deleteCardsWithAnchoredStrokes(
  cards: readonly CanvasCard[],
  strokes: readonly Stroke[],
  cardIds: ReadonlySet<string>,
): { cards: CanvasCard[]; strokes: Stroke[] } {
  return {
    cards: cards.filter((c) => !cardIds.has(c.id)),
    strokes: strokes.filter(
      (s) => !(s.anchor.kind === "card" && cardIds.has(s.anchor.cardId)),
    ),
  };
}

export function getAnchoredStrokeCount(strokes: readonly Stroke[], cardId: string): number {
  let count = 0;
  for (const stroke of strokes) {
    if (stroke.anchor.kind === "card" && stroke.anchor.cardId === cardId) {
      count += 1;
    }
  }
  return count;
}

import { type EntityMetadata, generateUuidV7 } from "../common";
import { type Point2D, clamp } from "../ink-engine/types";
import type { CanvasCard, CardRect } from "./cards";

export type AnchorSide = "top" | "right" | "bottom" | "left";
export type ConnectorStyle = "curved" | "straight";

export interface Connector extends EntityMetadata {
  fromCardId: string;
  fromSide: AnchorSide;
  toCardId: string;
  toSide: AnchorSide;
  style: ConnectorStyle;
  arrowEnd: boolean;
  arrowStart: boolean;
  label?: string;
  color?: string;
}

export interface ConnectorGeometry {
  fromPoint: Point2D;
  toPoint: Point2D;
  pathD: string;
  midpoint: Point2D;
  startAngleRad: number;
  endAngleRad: number;
  arrowEndPolygon: Point2D[];
  arrowStartPolygon: Point2D[];
}

export interface PortMatch {
  cardId: string;
  side: AnchorSide;
  point: Point2D;
  distance: number;
}

export const ANCHOR_SIDES: readonly AnchorSide[] = ["top", "right", "bottom", "left"];

export function isAnchorSide(value: unknown): value is AnchorSide {
  return value === "top" || value === "right" || value === "bottom" || value === "left";
}

export function isConnectorStyle(value: unknown): value is ConnectorStyle {
  return value === "curved" || value === "straight";
}

export function isConnector(value: unknown): value is Connector {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const item = value as Record<string, unknown>;
  if (
    typeof item["id"] !== "string" ||
    typeof item["createdAt"] !== "string" ||
    typeof item["updatedAt"] !== "string" ||
    typeof item["fromCardId"] !== "string" ||
    !isAnchorSide(item["fromSide"]) ||
    typeof item["toCardId"] !== "string" ||
    !isAnchorSide(item["toSide"]) ||
    !isConnectorStyle(item["style"]) ||
    typeof item["arrowEnd"] !== "boolean" ||
    typeof item["arrowStart"] !== "boolean"
  ) {
    return false;
  }
  if (item["label"] !== undefined && typeof item["label"] !== "string") {
    return false;
  }
  if (item["color"] !== undefined && typeof item["color"] !== "string") {
    return false;
  }
  return true;
}

export function parseStoredConnectors(raw: readonly unknown[]): Connector[] {
  const valid: Connector[] = [];
  for (const item of raw) {
    if (isConnector(item)) {
      valid.push(item);
    }
  }
  return valid;
}

export interface CreateConnectorParams {
  fromCardId: string;
  fromSide: AnchorSide;
  toCardId: string;
  toSide: AnchorSide;
  style?: ConnectorStyle;
  arrowEnd?: boolean;
  arrowStart?: boolean;
  label?: string;
  color?: string;
  id?: string;
  timestamp?: string;
}

export function createConnector(params: CreateConnectorParams): Connector {
  const now = params.timestamp ?? new Date().toISOString();
  const base: Connector = {
    id: params.id ?? generateUuidV7(),
    createdAt: now,
    updatedAt: now,
    fromCardId: params.fromCardId,
    fromSide: params.fromSide,
    toCardId: params.toCardId,
    toSide: params.toSide,
    style: params.style ?? "curved",
    arrowEnd: params.arrowEnd ?? true,
    arrowStart: params.arrowStart ?? false,
  };
  if (params.label !== undefined) {
    base.label = params.label;
  }
  if (params.color !== undefined) {
    base.color = params.color;
  }
  return base;
}

export function updateConnector(
  connectors: readonly Connector[],
  connectorId: string,
  updater: (connector: Connector) => Connector,
  timestamp: string = new Date().toISOString(),
): Connector[] {
  let changed = false;
  const next = connectors.map((conn) => {
    if (conn.id !== connectorId) return conn;
    changed = true;
    return {
      ...updater(conn),
      updatedAt: timestamp,
    };
  });
  return changed ? next : [...connectors];
}

export function deleteConnector(
  connectors: readonly Connector[],
  connectorId: string,
): Connector[] {
  return connectors.filter((c) => c.id !== connectorId);
}

/**
 * Removes all Connectors attached to any Card in `cardIds`.
 */
export function deleteConnectorsForCards(
  connectors: readonly Connector[],
  cardIds: ReadonlySet<string>,
): Connector[] {
  if (cardIds.size === 0) {
    return [...connectors];
  }
  return connectors.filter((c) => !cardIds.has(c.fromCardId) && !cardIds.has(c.toCardId));
}

export function getCardPortPoint(card: CardRect, side: AnchorSide): Point2D {
  switch (side) {
    case "top":
      return { x: card.x + card.width / 2, y: card.y };
    case "right":
      return { x: card.x + card.width, y: card.y + card.height / 2 };
    case "bottom":
      return { x: card.x + card.width / 2, y: card.y + card.height };
    case "left":
      return { x: card.x, y: card.y + card.height / 2 };
  }
}

export function getSideNormal(side: AnchorSide): Point2D {
  switch (side) {
    case "top":
      return { x: 0, y: -1 };
    case "right":
      return { x: 1, y: 0 };
    case "bottom":
      return { x: 0, y: 1 };
    case "left":
      return { x: -1, y: 0 };
  }
}

export function computeArrowheadPolygon(
  tip: Point2D,
  directionAngleRad: number,
  length = 11,
  halfWidth = 5.5,
): Point2D[] {
  const cos = Math.cos(directionAngleRad);
  const sin = Math.sin(directionAngleRad);
  const baseX = tip.x - cos * length;
  const baseY = tip.y - sin * length;
  const perpX = -sin * halfWidth;
  const perpY = cos * halfWidth;

  return [
    { x: tip.x, y: tip.y },
    { x: baseX + perpX, y: baseY + perpY },
    { x: baseX - perpX, y: baseY - perpY },
  ];
}

export function formatPolygonPoints(points: readonly Point2D[]): string {
  return points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
}

/**
 * Computes SVG path, midpoint for label placement, and arrowhead polygons for a Connector.
 */
export function computeConnectorGeometry(
  fromPoint: Point2D,
  fromSide: AnchorSide,
  toPoint: Point2D,
  toSide: AnchorSide,
  style: ConnectorStyle,
): ConnectorGeometry {
  if (style === "straight") {
    const dx = toPoint.x - fromPoint.x;
    const dy = toPoint.y - fromPoint.y;
    const endAngleRad = Math.atan2(dy, dx);
    const startAngleRad = Math.atan2(-dy, -dx);

    return {
      fromPoint,
      toPoint,
      pathD: `M ${fromPoint.x.toFixed(2)} ${fromPoint.y.toFixed(2)} L ${toPoint.x.toFixed(2)} ${toPoint.y.toFixed(2)}`,
      midpoint: {
        x: (fromPoint.x + toPoint.x) / 2,
        y: (fromPoint.y + toPoint.y) / 2,
      },
      startAngleRad,
      endAngleRad,
      arrowEndPolygon: computeArrowheadPolygon(toPoint, endAngleRad),
      arrowStartPolygon: computeArrowheadPolygon(fromPoint, startAngleRad),
    };
  }

  const dist = Math.hypot(toPoint.x - fromPoint.x, toPoint.y - fromPoint.y);
  const controlOffset = clamp(dist * 0.42, 40, 180);
  const n1 = getSideNormal(fromSide);
  const n2 = getSideNormal(toSide);

  const c1: Point2D = {
    x: fromPoint.x + n1.x * controlOffset,
    y: fromPoint.y + n1.y * controlOffset,
  };
  const c2: Point2D = {
    x: toPoint.x + n2.x * controlOffset,
    y: toPoint.y + n2.y * controlOffset,
  };

  // Exact cubic Bezier midpoint at t = 0.5
  const midpoint: Point2D = {
    x: 0.125 * fromPoint.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * toPoint.x,
    y: 0.125 * fromPoint.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * toPoint.y,
  };

  const endDx = toPoint.x - c2.x;
  const endDy = toPoint.y - c2.y;
  const endAngleRad =
    Math.hypot(endDx, endDy) > 1e-4
      ? Math.atan2(endDy, endDx)
      : Math.atan2(toPoint.y - fromPoint.y, toPoint.x - fromPoint.x);

  const startDx = fromPoint.x - c1.x;
  const startDy = fromPoint.y - c1.y;
  const startAngleRad =
    Math.hypot(startDx, startDy) > 1e-4
      ? Math.atan2(startDy, startDx)
      : Math.atan2(fromPoint.y - toPoint.y, fromPoint.x - toPoint.x);

  const pathD = `M ${fromPoint.x.toFixed(2)} ${fromPoint.y.toFixed(2)} C ${c1.x.toFixed(2)} ${c1.y.toFixed(2)}, ${c2.x.toFixed(2)} ${c2.y.toFixed(2)}, ${toPoint.x.toFixed(2)} ${toPoint.y.toFixed(2)}`;

  return {
    fromPoint,
    toPoint,
    pathD,
    midpoint,
    startAngleRad,
    endAngleRad,
    arrowEndPolygon: computeArrowheadPolygon(toPoint, endAngleRad),
    arrowStartPolygon: computeArrowheadPolygon(fromPoint, startAngleRad),
  };
}

/**
 * Chooses the cleanest facing AnchorSides when connecting `fromCard` to `toCard`.
 */
export function chooseBestConnectorSides(
  fromCard: CardRect,
  toCard: CardRect,
): { fromSide: AnchorSide; toSide: AnchorSide } {
  const fromCx = fromCard.x + fromCard.width / 2;
  const fromCy = fromCard.y + fromCard.height / 2;
  const toCx = toCard.x + toCard.width / 2;
  const toCy = toCard.y + toCard.height / 2;
  const dx = toCx - fromCx;
  const dy = toCy - fromCy;

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { fromSide: "right", toSide: "left" } : { fromSide: "left", toSide: "right" };
  }
  return dy >= 0 ? { fromSide: "bottom", toSide: "top" } : { fromSide: "top", toSide: "bottom" };
}

/**
 * Finds the nearest edge port on any other Card within `maxDistance` world pixels.
 * If the pointer is dropped anywhere inside another Card's body, snaps to that Card's closest edge port.
 */
export function findNearestPort(
  worldPt: Point2D,
  cards: readonly CanvasCard[],
  excludeCardId: string,
  maxDistance = 42,
): PortMatch | null {
  let best: PortMatch | null = null;
  for (const card of cards) {
    if (card.id === excludeCardId) continue;
    for (const side of ANCHOR_SIDES) {
      const point = getCardPortPoint(card, side);
      const distance = Math.hypot(worldPt.x - point.x, worldPt.y - point.y);
      if (distance <= maxDistance && (best === null || distance < best.distance)) {
        best = { cardId: card.id, side, point, distance };
      }
    }
  }
  if (best) {
    return best;
  }

  // Fallback: if worldPt lies inside another Card's bounding box, snap to its closest edge port
  let hitCard: CanvasCard | null = null;
  for (const card of cards) {
    if (card.id === excludeCardId) continue;
    if (
      worldPt.x >= card.x &&
      worldPt.x <= card.x + card.width &&
      worldPt.y >= card.y &&
      worldPt.y <= card.y + card.height
    ) {
      if (!hitCard || card.zIndex >= hitCard.zIndex) {
        hitCard = card;
      }
    }
  }

  if (!hitCard) {
    return null;
  }

  let closestSide: AnchorSide = "left";
  let closestPoint = getCardPortPoint(hitCard, "left");
  let closestDist = Number.POSITIVE_INFINITY;
  for (const side of ANCHOR_SIDES) {
    const point = getCardPortPoint(hitCard, side);
    const distance = Math.hypot(worldPt.x - point.x, worldPt.y - point.y);
    if (distance < closestDist) {
      closestDist = distance;
      closestSide = side;
      closestPoint = point;
    }
  }

  return { cardId: hitCard.id, side: closestSide, point: closestPoint, distance: closestDist };
}

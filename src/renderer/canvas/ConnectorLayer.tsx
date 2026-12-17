import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Spline, Tag, Trash2 } from "lucide-react";
import {
  type AnchorSide,
  type CanvasCard,
  type CanvasViewport,
  type Connector,
  type Point2D,
  computeConnectorGeometry,
  formatPolygonPoints,
  getCardPortPoint,
} from "../../domain";

export interface DraftConnectorState {
  fromCardId: string;
  fromSide: AnchorSide;
  currentWorld: Point2D;
  snappedTarget: { cardId: string; side: AnchorSide; point: Point2D } | null;
}

export interface ConnectorLayerProps {
  viewport: CanvasViewport;
  cards: readonly CanvasCard[];
  connectors: readonly Connector[];
  interactive: boolean;
  selectedConnectorId: string | null;
  draftConnector: DraftConnectorState | null;
  onSelectConnector: (connectorId: string | null) => void;
  onToggleStyle: (connectorId: string) => void;
  onUpdateLabel: (connectorId: string, label: string) => void;
  onDeleteConnector: (connectorId: string) => void;
}

function oppositeSide(side: AnchorSide): AnchorSide {
  switch (side) {
    case "top":
      return "bottom";
    case "bottom":
      return "top";
    case "left":
      return "right";
    case "right":
      return "left";
  }
}

export function ConnectorLayer({
  viewport,
  cards,
  connectors,
  interactive,
  selectedConnectorId,
  draftConnector,
  onSelectConnector,
  onToggleStyle,
  onUpdateLabel,
  onDeleteConnector,
}: ConnectorLayerProps) {
  const [editingConnectorId, setEditingConnectorId] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editingConnectorId) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingConnectorId]);

  useEffect(() => {
    if (editingConnectorId && !connectors.some((c) => c.id === editingConnectorId)) {
      setEditingConnectorId(null);
    }
  }, [connectors, editingConnectorId]);

  const cardMap = useMemo(() => {
    const map = new Map<string, CanvasCard>();
    for (const card of cards) {
      map.set(card.id, card);
    }
    return map;
  }, [cards]);

  const renderedConnectors = useMemo(() => {
    const items: Array<{
      connector: Connector;
      geometry: ReturnType<typeof computeConnectorGeometry>;
    }> = [];
    for (const connector of connectors) {
      const fromCard = cardMap.get(connector.fromCardId);
      const toCard = cardMap.get(connector.toCardId);
      if (!fromCard || !toCard) continue;
      const fromPt = getCardPortPoint(fromCard, connector.fromSide);
      const toPt = getCardPortPoint(toCard, connector.toSide);
      const geometry = computeConnectorGeometry(
        fromPt,
        connector.fromSide,
        toPt,
        connector.toSide,
        connector.style,
      );
      items.push({ connector, geometry });
    }
    return items;
  }, [cardMap, connectors]);

  const draftGeometry = useMemo(() => {
    if (!draftConnector) return null;
    const fromCard = cardMap.get(draftConnector.fromCardId);
    if (!fromCard) return null;
    const fromPt = getCardPortPoint(fromCard, draftConnector.fromSide);
    const toPt = draftConnector.snappedTarget
      ? draftConnector.snappedTarget.point
      : draftConnector.currentWorld;
    const toSide = draftConnector.snappedTarget
      ? draftConnector.snappedTarget.side
      : oppositeSide(draftConnector.fromSide);
    return computeConnectorGeometry(fromPt, draftConnector.fromSide, toPt, toSide, "curved");
  }, [cardMap, draftConnector]);

  const startEditingLabel = (connector: Connector) => {
    onSelectConnector(connector.id);
    setDraftLabel(connector.label ?? "");
    setEditingConnectorId(connector.id);
  };

  const commitLabel = (connectorId: string) => {
    setEditingConnectorId(null);
    onUpdateLabel(connectorId, draftLabel.trim());
  };

  const handleLabelKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>, connectorId: string) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitLabel(connectorId);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setEditingConnectorId(null);
    }
  };

  const transformStyle = `translate3d(${-viewport.x * viewport.zoom}px, ${-viewport.y * viewport.zoom}px, 0) scale(${viewport.zoom})`;

  return (
    <div
      className="canvas-connector-layer"
      style={{ transform: transformStyle }}
      aria-label="Canvas Connectors"
    >
      <svg className="connector-svg" overflow="visible">
        {renderedConnectors.map(({ connector, geometry }) => {
          const isSelected = selectedConnectorId === connector.id;
          const strokeColor =
            connector.color ?? (isSelected ? "var(--accent)" : "var(--text-secondary)");

          return (
            <g
              key={connector.id}
              className={`connector-group${isSelected ? " selected" : ""}`}
              data-connector-id={connector.id}
              data-connector-style={connector.style}
            >
              {/* Wide invisible hit target for easy click & double-click */}
              <path
                d={geometry.pathD}
                fill="none"
                stroke="transparent"
                strokeWidth={16}
                style={{ pointerEvents: interactive ? "stroke" : "none", cursor: "pointer" }}
                onPointerDown={(event) => {
                  if (!interactive || (event.button ?? 0) !== 0) return;
                  event.stopPropagation();
                  onSelectConnector(connector.id);
                }}
                onDoubleClick={(event) => {
                  if (!interactive) return;
                  event.stopPropagation();
                  startEditingLabel(connector);
                }}
              />

              <path
                d={geometry.pathD}
                fill="none"
                stroke={strokeColor}
                strokeWidth={isSelected ? 2.6 : 2}
                strokeLinecap="round"
                style={{ pointerEvents: "none" }}
              />

              {connector.arrowEnd && (
                <polygon
                  points={formatPolygonPoints(geometry.arrowEndPolygon)}
                  fill={strokeColor}
                  style={{ pointerEvents: "none" }}
                />
              )}
              {connector.arrowStart && (
                <polygon
                  points={formatPolygonPoints(geometry.arrowStartPolygon)}
                  fill={strokeColor}
                  style={{ pointerEvents: "none" }}
                />
              )}
            </g>
          );
        })}

        {draftGeometry && (
          <g className="connector-draft-group" style={{ pointerEvents: "none" }}>
            <path
              d={draftGeometry.pathD}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={2}
              strokeDasharray="6 4"
            />
            <polygon
              points={formatPolygonPoints(draftGeometry.arrowEndPolygon)}
              fill="var(--accent)"
            />
          </g>
        )}
      </svg>

      {/* Labels & Selected Connector Controls in world space */}
      {renderedConnectors.map(({ connector, geometry }) => {
        const isSelected = selectedConnectorId === connector.id;
        const isEditing = editingConnectorId === connector.id;
        const hasLabel = Boolean(connector.label && connector.label.length > 0);

        if (!hasLabel && !isSelected && !isEditing) {
          return null;
        }

        return (
          <div
            key={`overlay-${connector.id}`}
            className="connector-midpoint-anchor"
            style={{
              left: `${geometry.midpoint.x}px`,
              top: `${geometry.midpoint.y}px`,
              pointerEvents: interactive ? "auto" : "none",
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {isEditing ? (
              <input
                ref={inputRef}
                type="text"
                className="connector-label-input"
                aria-label="Connector label"
                placeholder="Label..."
                value={draftLabel}
                onChange={(e) => setDraftLabel(e.target.value)}
                onBlur={() => commitLabel(connector.id)}
                onKeyDown={(e) => handleLabelKeyDown(e, connector.id)}
              />
            ) : (
              hasLabel && (
                <button
                  type="button"
                  className={`connector-label-pill${isSelected ? " selected" : ""}`}
                  onClick={() => onSelectConnector(connector.id)}
                  onDoubleClick={() => startEditingLabel(connector)}
                >
                  {connector.label}
                </button>
              )
            )}

            {isSelected && !isEditing && interactive && (
              <div className="connector-action-bar" role="toolbar" aria-label="Connector Actions">
                <button
                  type="button"
                  className="connector-action-btn"
                  title={connector.style === "curved" ? "Switch to straight" : "Switch to curved"}
                  aria-label="Toggle connector style"
                  onClick={() => onToggleStyle(connector.id)}
                >
                  <Spline size={12} aria-hidden="true" />
                  <span>{connector.style === "curved" ? "Curved" : "Straight"}</span>
                </button>
                <button
                  type="button"
                  className="connector-action-btn"
                  title="Edit label (Double-click)"
                  aria-label="Edit connector label"
                  onClick={() => startEditingLabel(connector)}
                >
                  <Tag size={12} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="connector-action-btn danger"
                  title="Delete connector"
                  aria-label="Delete connector"
                  onClick={() => onDeleteConnector(connector.id)}
                >
                  <Trash2 size={12} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

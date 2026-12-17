import {
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import { ArrowUpRight, Trash2, Unlink } from "lucide-react";
import {
  ANCHOR_SIDES,
  type AnchorSide,
  type BaseCard,
  type CardResizeCorner,
} from "../../../domain";

const CARD_RESIZE_CORNERS: readonly CardResizeCorner[] = ["nw", "ne", "se", "sw"];

export interface CommonCardActionProps {
  selected: boolean;
  interactive: boolean;
  anchoredStrokeCount?: number | undefined;
  onSelect: (cardId: string) => void;
  onDragStart: (cardId: string, event: ReactPointerEvent<HTMLElement>) => void;
  onResizeStart: (
    cardId: string,
    corner: CardResizeCorner,
    event: ReactPointerEvent<HTMLElement>,
  ) => void;
  onPortDragStart?:
    ((cardId: string, side: AnchorSide, event: ReactPointerEvent<HTMLElement>) => void) | undefined;
  onStartConnect?: ((cardId: string) => void) | undefined;
  onDetachStrokes?: ((cardId: string) => void) | undefined;
  onContextMenu?: ((cardId: string, event: ReactMouseEvent<HTMLElement>) => void) | undefined;
  onDelete: (cardId: string) => void;
}

export interface CardFrameProps extends CommonCardActionProps {
  card: BaseCard;
  className: string;
  frameRef?: Ref<HTMLDivElement> | undefined;
  dataFontSize?: string | undefined;
  showFloatingActions?: boolean | undefined;
  showPorts?: boolean | undefined;
  allowContextMenu?: boolean | undefined;
  resizeHandleTitle?: string | undefined;
  onPointerDown?: ((event: ReactPointerEvent<HTMLDivElement>) => void) | undefined;
  onDoubleClick?: ((event: ReactMouseEvent<HTMLDivElement>) => void) | undefined;
  onBlur?: ((event: ReactFocusEvent<HTMLDivElement>) => void) | undefined;
  children: ReactNode;
}

/**
 * Shared frame for all Canvas Cards (Text, Image, Audio, Pinned PDF):
 * handles world positioning, floating Detach/Delete actions, 4 Connector edge ports,
 * 4 corner resize handles, and context-menu wiring.
 */
export function CardFrame({
  card,
  className,
  frameRef,
  dataFontSize,
  selected,
  interactive,
  anchoredStrokeCount = 0,
  showFloatingActions,
  showPorts,
  allowContextMenu = true,
  resizeHandleTitle,
  onSelect,
  onDragStart,
  onResizeStart,
  onPortDragStart,
  onStartConnect,
  onDetachStrokes,
  onContextMenu,
  onDelete,
  onPointerDown,
  onDoubleClick,
  onBlur,
  children,
}: CardFrameProps) {
  const handleDefaultPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (onPointerDown) {
      onPointerDown(event);
      return;
    }
    if (!interactive || (event.button ?? 0) !== 0) return;
    event.stopPropagation();
    onSelect(card.id);
    onDragStart(card.id, event);
  };

  const renderFloatingActions = showFloatingActions ?? (selected && interactive);
  const renderPorts = showPorts ?? (interactive && Boolean(onPortDragStart));

  return (
    <div
      ref={frameRef}
      className={className}
      data-card-id={card.id}
      data-card-kind={card.kind}
      data-font-size={dataFontSize}
      style={{
        left: `${card.x}px`,
        top: `${card.y}px`,
        width: `${card.width}px`,
        height: `${card.height}px`,
        zIndex: card.zIndex,
      }}
      onPointerDown={handleDefaultPointerDown}
      onDoubleClick={onDoubleClick}
      onBlur={onBlur}
      onContextMenu={(event) => {
        if (!interactive || !allowContextMenu) return;
        event.preventDefault();
        event.stopPropagation();
        onSelect(card.id);
        onContextMenu?.(card.id, event);
      }}
    >
      {renderFloatingActions && (
        <div className="card-floating-actions" onPointerDown={(e) => e.stopPropagation()}>
          {onStartConnect && (
            <button
              type="button"
              className="card-action-pill"
              aria-label="Connect arrow to another Card"
              title="Connect arrow to another Card (click then choose target Card)"
              onClick={(e) => {
                e.stopPropagation();
                onStartConnect(card.id);
              }}
            >
              <ArrowUpRight size={12} aria-hidden="true" />
              <span>Connect</span>
            </button>
          )}
          {anchoredStrokeCount > 0 && onDetachStrokes && (
            <button
              type="button"
              className="card-action-pill"
              aria-label="Ungroup / Detach Strokes"
              title={`Ungroup / Detach ${anchoredStrokeCount} anchored stroke(s) (Ctrl+Shift+G)`}
              onClick={(e) => {
                e.stopPropagation();
                onDetachStrokes(card.id);
              }}
            >
              <Unlink size={12} aria-hidden="true" />
              <span>Detach ({anchoredStrokeCount})</span>
            </button>
          )}
          <button
            type="button"
            className="card-delete-btn"
            aria-label="Delete card"
            title="Delete card (Delete)"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(card.id);
            }}
          >
            <Trash2 size={12} aria-hidden="true" />
          </button>
        </div>
      )}

      {children}

      {renderPorts &&
        onPortDragStart &&
        ANCHOR_SIDES.map((side) => (
          <div
            key={side}
            className={`card-connector-port card-port-${side}`}
            data-port-card={card.id}
            data-port-side={side}
            aria-label={`Connect from ${side}`}
            title="Drag to connect to another Card"
            onPointerDown={(event) => {
              event.stopPropagation();
              onPortDragStart(card.id, side, event);
            }}
          />
        ))}

      {selected &&
        interactive &&
        CARD_RESIZE_CORNERS.map((corner) => (
          <div
            key={corner}
            className={`card-resize-handle card-resize-${corner}`}
            data-resize-corner={corner}
            aria-label={`Resize ${corner}`}
            title={resizeHandleTitle}
            onPointerDown={(event) => {
              event.stopPropagation();
              onResizeStart(card.id, corner, event);
            }}
          />
        ))}
    </div>
  );
}

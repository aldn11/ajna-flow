import { ImageOff } from "lucide-react";
import { type VaultClient } from "../../../adapters/tauri/vaultClient";
import { type ImageCard } from "../../../domain";
import { useAssetUrl } from "../useAssetUrl";
import { CardFrame, type CommonCardActionProps } from "./CardFrame";

export interface ImageCardViewProps extends CommonCardActionProps {
  card: ImageCard;
  bundleRelPath: string;
  vaultClient: VaultClient;
}

export function ImageCardView({
  card,
  bundleRelPath,
  vaultClient,
  selected,
  interactive,
  anchoredStrokeCount,
  onSelect,
  onDragStart,
  onResizeStart,
  onPortDragStart,
  onStartConnect,
  onDetachStrokes,
  onContextMenu,
  onDelete,
}: ImageCardViewProps) {
  const { srcUrl, loadError, markLoadError } = useAssetUrl(
    vaultClient,
    bundleRelPath,
    card.assetRelPath,
  );

  return (
    <CardFrame
      card={card}
      className={`canvas-card canvas-card-image${selected ? " selected" : ""}`}
      selected={selected}
      interactive={interactive}
      anchoredStrokeCount={anchoredStrokeCount}
      resizeHandleTitle="Drag to resize (hold Shift for free resize)"
      onSelect={onSelect}
      onDragStart={onDragStart}
      onResizeStart={onResizeStart}
      onPortDragStart={onPortDragStart}
      onStartConnect={onStartConnect}
      onDetachStrokes={onDetachStrokes}
      onContextMenu={onContextMenu}
      onDelete={onDelete}
    >
      {loadError ? (
        <div className="image-card-fallback" role="img" aria-label={card.originalName}>
          <ImageOff size={22} aria-hidden="true" />
          <span>{card.originalName}</span>
        </div>
      ) : srcUrl ? (
        <img
          src={srcUrl}
          alt={card.originalName}
          className="image-card-img"
          draggable={false}
          onError={markLoadError}
        />
      ) : (
        <div className="image-card-loading">Loading image…</div>
      )}
    </CardFrame>
  );
}

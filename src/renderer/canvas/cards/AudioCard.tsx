import { Pause, Play, Volume2 } from "lucide-react";
import { type VaultClient } from "../../../adapters/tauri/vaultClient";
import { useAudioPlayerStore } from "../../../audio";
import { type AudioCard, formatAudioDuration } from "../../../domain";
import { useAssetUrl } from "../useAssetUrl";
import { CardFrame, type CommonCardActionProps } from "./CardFrame";

export interface AudioCardViewProps extends CommonCardActionProps {
  card: AudioCard;
  vaultPath: string;
  bundleRelPath: string;
  sourceTabId: string;
  vaultClient: VaultClient;
}

export function AudioCardView({
  card,
  vaultPath,
  bundleRelPath,
  sourceTabId,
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
}: AudioCardViewProps) {
  const { srcUrl, loadError: resolveError } = useAssetUrl(
    vaultClient,
    bundleRelPath,
    card.assetRelPath,
  );

  const activeTrack = useAudioPlayerStore((s) => s.track);
  const isPlayingGlobal = useAudioPlayerStore((s) => s.isPlaying);
  const currentTimeGlobal = useAudioPlayerStore((s) => s.currentTime);
  const durationGlobal = useAudioPlayerStore((s) => s.duration);
  const playbackRate = useAudioPlayerStore((s) => s.playbackRate);
  const toggleTrack = useAudioPlayerStore((s) => s.toggleTrack);
  const seek = useAudioPlayerStore((s) => s.seek);
  const cyclePlaybackRate = useAudioPlayerStore((s) => s.cyclePlaybackRate);

  const isThisTrack =
    activeTrack !== null &&
    activeTrack.cardId === card.id &&
    activeTrack.assetId === card.assetId &&
    activeTrack.bundleRelPath === bundleRelPath;

  const isPlaying = isThisTrack && isPlayingGlobal;
  const currentTime = isThisTrack ? currentTimeGlobal : 0;
  const duration = isThisTrack && durationGlobal > 0 ? durationGlobal : (card.durationSec ?? 0);

  const handleTogglePlay = () => {
    if (!srcUrl) return;
    void toggleTrack({
      vaultPath,
      bundleRelPath,
      assetId: card.assetId,
      assetRelPath: card.assetRelPath,
      cardId: card.id,
      title: card.originalName,
      sourceTabId,
      srcUrl,
    });
  };

  return (
    <CardFrame
      card={card}
      className={`canvas-card canvas-card-audio${selected ? " selected" : ""}${isPlaying ? " playing" : ""}`}
      selected={selected}
      interactive={interactive}
      anchoredStrokeCount={anchoredStrokeCount}
      onSelect={onSelect}
      onDragStart={onDragStart}
      onResizeStart={onResizeStart}
      onPortDragStart={onPortDragStart}
      onStartConnect={onStartConnect}
      onDetachStrokes={onDetachStrokes}
      onContextMenu={onContextMenu}
      onDelete={onDelete}
    >
      <div className="audio-card-header">
        <Volume2 size={14} className="audio-card-icon" aria-hidden="true" />
        <span className="audio-card-filename" title={card.originalName}>
          {card.originalName}
        </span>
      </div>

      {resolveError ? (
        <div className="audio-card-error">Unable to load audio asset</div>
      ) : (
        <div className="audio-card-controls" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="audio-card-play-btn"
            aria-label={isPlaying ? `Pause ${card.originalName}` : `Play ${card.originalName}`}
            disabled={!srcUrl}
            onClick={handleTogglePlay}
          >
            {isPlaying ? (
              <Pause size={14} aria-hidden="true" />
            ) : (
              <Play size={14} aria-hidden="true" />
            )}
          </button>

          <input
            type="range"
            className="audio-card-scrub"
            aria-label={`Timeline for ${card.originalName}`}
            min={0}
            max={duration > 0 ? duration : 100}
            step={0.1}
            value={Math.min(currentTime, duration > 0 ? duration : 100)}
            disabled={!isThisTrack}
            onChange={(event) => seek(Number(event.target.value))}
          />

          <span className="audio-card-time">
            {formatAudioDuration(currentTime)} / {formatAudioDuration(duration)}
          </span>

          <button
            type="button"
            className="audio-card-speed-btn"
            aria-label={`Playback speed ${playbackRate}x`}
            title="Toggle playback speed"
            onClick={cyclePlaybackRate}
          >
            {playbackRate}x
          </button>
        </div>
      )}
    </CardFrame>
  );
}

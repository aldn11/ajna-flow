import { ArrowUpRight, Pause, Play, Volume2, X } from "lucide-react";
import { isTrackVisibleInMiniPlayer, useAudioPlayerStore } from "../../audio";
import { formatAudioDuration } from "../../domain";
import { useTabsStore } from "../stores/tabsStore";

/**
 * Compact cross-tab Audio Mini-Player shown in AppShell whenever audio is active
 * from a Canvas tab other than the currently active tab.
 */
export function AudioMiniPlayer() {
  const track = useAudioPlayerStore((s) => s.track);
  const isPlaying = useAudioPlayerStore((s) => s.isPlaying);
  const currentTime = useAudioPlayerStore((s) => s.currentTime);
  const duration = useAudioPlayerStore((s) => s.duration);
  const playbackRate = useAudioPlayerStore((s) => s.playbackRate);
  const pause = useAudioPlayerStore((s) => s.pause);
  const resume = useAudioPlayerStore((s) => s.resume);
  const seek = useAudioPlayerStore((s) => s.seek);
  const cyclePlaybackRate = useAudioPlayerStore((s) => s.cyclePlaybackRate);
  const stop = useAudioPlayerStore((s) => s.stop);

  const activeTabId = useTabsStore((s) => s.activeTabId);
  const setActiveTab = useTabsStore((s) => s.setActiveTab);

  if (!isTrackVisibleInMiniPlayer(track, activeTabId) || !track) {
    return null;
  }

  return (
    <div className="audio-mini-player" role="region" aria-label="Audio Mini-Player">
      <Volume2 size={15} className="audio-mini-icon" aria-hidden="true" />
      <button
        type="button"
        className="audio-mini-play-btn"
        aria-label={isPlaying ? "Pause audio" : "Play audio"}
        onClick={() => {
          if (isPlaying) {
            pause();
          } else {
            void resume();
          }
        }}
      >
        {isPlaying ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
      </button>

      <span className="audio-mini-title" title={track.title}>
        {track.title}
      </span>

      <input
        type="range"
        className="audio-mini-scrub"
        aria-label="Audio timeline"
        min={0}
        max={duration > 0 ? duration : 100}
        step={0.1}
        value={Math.min(currentTime, duration > 0 ? duration : 100)}
        onChange={(event) => seek(Number(event.target.value))}
      />

      <span className="audio-mini-time">
        {formatAudioDuration(currentTime)} / {formatAudioDuration(duration)}
      </span>

      <button
        type="button"
        className="audio-mini-speed-btn"
        aria-label={`Playback speed ${playbackRate}x`}
        title="Change playback speed"
        onClick={cyclePlaybackRate}
      >
        {playbackRate}x
      </button>

      <button
        type="button"
        className="audio-mini-jump-btn"
        aria-label="Return to Canvas"
        title="Return to owning Canvas"
        onClick={() => setActiveTab(track.sourceTabId)}
      >
        <span>Return to Canvas</span>
        <ArrowUpRight size={13} aria-hidden="true" />
      </button>

      <button
        type="button"
        className="audio-mini-close-btn"
        aria-label="Stop audio"
        title="Stop audio"
        onClick={stop}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

import { create } from "zustand";

export type PlaybackRate = 1 | 1.25 | 1.5 | 2;
export const PLAYBACK_RATES: readonly PlaybackRate[] = [1, 1.25, 1.5, 2];

export interface ActiveAudioTrack {
  vaultPath: string;
  bundleRelPath: string;
  assetId: string;
  assetRelPath: string;
  cardId: string;
  title: string;
  sourceTabId: string;
  srcUrl: string;
}

export interface AudioElementLike {
  src: string;
  currentTime: number;
  readonly duration: number;
  playbackRate: number;
  play: () => Promise<void> | void;
  pause: () => void;
  addEventListener: (event: string, listener: () => void) => void;
  removeEventListener: (event: string, listener: () => void) => void;
}

export interface AudioPlayerState {
  track: ActiveAudioTrack | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  playbackRate: PlaybackRate;
  error: string | null;

  playTrack: (track: ActiveAudioTrack) => Promise<void>;
  pause: () => void;
  resume: () => Promise<void>;
  toggleTrack: (track: ActiveAudioTrack) => Promise<void>;
  seek: (seconds: number) => void;
  setPlaybackRate: (rate: PlaybackRate) => void;
  cyclePlaybackRate: () => void;
  stop: () => void;
  stopIfMatchesCard: (cardId: string) => void;
  stopIfMatchesTab: (tabId: string) => void;
  stopIfMatchesBundle: (bundleRelPath: string) => void;
  relocateBundle: (oldPrefix: string, newPrefix: string) => void;
  reset: () => void;
}

let sharedAudio: AudioElementLike | null = null;
let audioFactory: () => AudioElementLike | null = () =>
  typeof Audio !== "undefined" ? (new Audio() as unknown as AudioElementLike) : null;

export function setAudioElementFactoryForTests(
  factory: (() => AudioElementLike | null) | null,
): void {
  if (sharedAudio) {
    try {
      sharedAudio.pause();
    } catch {
      // Ignore test teardown errors.
    }
    sharedAudio = null;
  }
  audioFactory =
    factory ??
    (() => (typeof Audio !== "undefined" ? (new Audio() as unknown as AudioElementLike) : null));
}

function isSameTrack(a: ActiveAudioTrack | null, b: ActiveAudioTrack): boolean {
  if (!a) return false;
  return (
    a.vaultPath === b.vaultPath &&
    a.bundleRelPath === b.bundleRelPath &&
    a.assetId === b.assetId &&
    a.cardId === b.cardId
  );
}

export function isTrackVisibleInMiniPlayer(
  track: ActiveAudioTrack | null,
  activeTabId: string | null,
): boolean {
  return track !== null && track.sourceTabId !== activeTabId;
}

function getOrCreateAudioElement(): AudioElementLike | null {
  if (sharedAudio) {
    return sharedAudio;
  }
  const el = audioFactory();
  if (!el) {
    return null;
  }

  el.addEventListener("timeupdate", () => {
    const t = Number.isFinite(el.currentTime) ? el.currentTime : 0;
    useAudioPlayerStore.setState({ currentTime: t });
  });
  el.addEventListener("loadedmetadata", () => {
    const d = Number.isFinite(el.duration) ? el.duration : 0;
    useAudioPlayerStore.setState({ duration: d });
  });
  el.addEventListener("durationchange", () => {
    const d = Number.isFinite(el.duration) ? el.duration : 0;
    useAudioPlayerStore.setState({ duration: d });
  });
  el.addEventListener("play", () => {
    useAudioPlayerStore.setState({ isPlaying: true, error: null });
  });
  el.addEventListener("pause", () => {
    useAudioPlayerStore.setState({ isPlaying: false });
  });
  el.addEventListener("ended", () => {
    useAudioPlayerStore.setState({ isPlaying: false, currentTime: 0 });
  });
  el.addEventListener("error", () => {
    useAudioPlayerStore.setState({
      isPlaying: false,
      error: "Unable to play this audio file.",
    });
  });

  sharedAudio = el;
  return sharedAudio;
}

export const useAudioPlayerStore = create<AudioPlayerState>((set, get) => ({
  track: null,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  playbackRate: 1,
  error: null,

  playTrack: async (track) => {
    const el = getOrCreateAudioElement();
    const prev = get().track;
    const same = isSameTrack(prev, track);

    if (!same) {
      set({
        track,
        currentTime: 0,
        duration: 0,
        error: null,
      });
      if (el) {
        el.src = track.srcUrl;
        el.currentTime = 0;
        el.playbackRate = get().playbackRate;
      }
    } else if (el) {
      el.playbackRate = get().playbackRate;
    }

    if (!el) {
      set({ track, isPlaying: true, error: null });
      return;
    }

    try {
      await el.play();
      set({ track, isPlaying: true, error: null });
    } catch {
      set({
        track,
        isPlaying: false,
        error: "Audio playback could not start.",
      });
    }
  },

  pause: () => {
    if (sharedAudio) {
      sharedAudio.pause();
    }
    set({ isPlaying: false });
  },

  resume: async () => {
    const current = get().track;
    if (!current) return;
    await get().playTrack(current);
  },

  toggleTrack: async (track) => {
    const state = get();
    if (isSameTrack(state.track, track) && state.isPlaying) {
      state.pause();
      return;
    }
    await state.playTrack(track);
  },

  seek: (seconds) => {
    const safeSec = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const maxDur = get().duration;
    const clamped = maxDur > 0 ? Math.min(safeSec, maxDur) : safeSec;
    if (sharedAudio) {
      sharedAudio.currentTime = clamped;
    }
    set({ currentTime: clamped });
  },

  setPlaybackRate: (rate) => {
    if (sharedAudio) {
      sharedAudio.playbackRate = rate;
    }
    set({ playbackRate: rate });
  },

  cyclePlaybackRate: () => {
    const current = get().playbackRate;
    const idx = PLAYBACK_RATES.indexOf(current);
    const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length] ?? 1;
    get().setPlaybackRate(next);
  },

  stop: () => {
    if (sharedAudio) {
      try {
        sharedAudio.pause();
        sharedAudio.src = "";
      } catch {
        // Ignore teardown issues in headless environments.
      }
    }
    set({
      track: null,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      error: null,
    });
  },

  stopIfMatchesCard: (cardId) => {
    if (get().track?.cardId === cardId) {
      get().stop();
    }
  },

  stopIfMatchesTab: (tabId) => {
    if (get().track?.sourceTabId === tabId) {
      get().stop();
    }
  },

  stopIfMatchesBundle: (bundleRelPath) => {
    const current = get().track?.bundleRelPath;
    if (!current) return;
    if (current === bundleRelPath || current.startsWith(`${bundleRelPath}/`)) {
      get().stop();
    }
  },

  relocateBundle: (oldPrefix, newPrefix) => {
    const currentTrack = get().track;
    if (!currentTrack) return;
    const currentPath = currentTrack.bundleRelPath;
    if (currentPath === oldPrefix) {
      set({ track: { ...currentTrack, bundleRelPath: newPrefix } });
      return;
    }
    if (currentPath.startsWith(`${oldPrefix}/`)) {
      const nextPath = `${newPrefix}/${currentPath.slice(oldPrefix.length + 1)}`;
      set({ track: { ...currentTrack, bundleRelPath: nextPath } });
    }
  },

  reset: () => {
    get().stop();
    set({ playbackRate: 1 });
  },
}));

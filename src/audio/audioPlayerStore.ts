import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { isTauriRuntime } from "../adapters/tauri/settingsClient";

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

interface NativeAudioStatus {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  ended: boolean;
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
let customTestFactoryActive = false;
let nativePollTimer: ReturnType<typeof setInterval> | null = null;
let nativeStateGeneration = 0;

function bumpNativeGeneration(): number {
  nativeStateGeneration += 1;
  return nativeStateGeneration;
}

let audioFactory: () => AudioElementLike | null = () =>
  typeof Audio !== "undefined" ? (new Audio() as unknown as AudioElementLike) : null;

function shouldUseNativeRustAudio(): boolean {
  return !customTestFactoryActive && isTauriRuntime();
}

function stopNativePoller(): void {
  if (nativePollTimer !== null) {
    clearInterval(nativePollTimer);
    nativePollTimer = null;
  }
}

function startNativePoller(generation: number): void {
  stopNativePoller();
  nativePollTimer = setInterval(() => {
    if (generation !== nativeStateGeneration) {
      stopNativePoller();
      return;
    }
    void invoke<NativeAudioStatus>("audio_status")
      .then((status) => {
        if (generation !== nativeStateGeneration) {
          return;
        }
        if (status.ended) {
          stopNativePoller();
          useAudioPlayerStore.setState({
            isPlaying: false,
            currentTime: 0,
            duration:
              status.duration > 0 ? status.duration : useAudioPlayerStore.getState().duration,
          });
          return;
        }
        useAudioPlayerStore.setState({
          isPlaying: status.isPlaying,
          currentTime: Number.isFinite(status.currentTime) ? status.currentTime : 0,
          duration: status.duration > 0 ? status.duration : useAudioPlayerStore.getState().duration,
        });
        if (!status.isPlaying) {
          stopNativePoller();
        }
      })
      .catch(() => {
        if (generation === nativeStateGeneration) {
          stopNativePoller();
        }
      });
  }, 250);
}

export function setAudioElementFactoryForTests(
  factory: (() => AudioElementLike | null) | null,
): void {
  bumpNativeGeneration();
  stopNativePoller();
  if (sharedAudio) {
    try {
      sharedAudio.pause();
    } catch {
      // Ignore test teardown errors.
    }
    sharedAudio = null;
  }
  customTestFactoryActive = factory !== null;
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
    const prev = get().track;
    const same = isSameTrack(prev, track);

    if (shouldUseNativeRustAudio()) {
      const rate = get().playbackRate;
      const gen = bumpNativeGeneration();
      stopNativePoller();
      if (same && get().duration > 0 && get().currentTime > 0) {
        try {
          const status = await invoke<NativeAudioStatus>("audio_resume");
          if (gen !== nativeStateGeneration) {
            return;
          }
          if (!status.ended) {
            set({
              track,
              isPlaying: status.isPlaying,
              currentTime: status.currentTime,
              duration: status.duration > 0 ? status.duration : get().duration,
              error: null,
            });
            startNativePoller(gen);
            return;
          }
        } catch {
          if (gen !== nativeStateGeneration) {
            return;
          }
          // Fall through to fresh play
        }
      }

      set({
        track,
        currentTime: 0,
        duration: 0,
        error: null,
      });

      try {
        const status = await invoke<NativeAudioStatus>("audio_play", {
          bundleRelPath: track.bundleRelPath,
          assetRelPath: track.assetRelPath,
          rate,
        });
        if (gen !== nativeStateGeneration) {
          return;
        }
        set({
          track,
          isPlaying: status.isPlaying,
          currentTime: status.currentTime,
          duration: status.duration,
          error: null,
        });
        if (status.isPlaying) {
          startNativePoller(gen);
        }
      } catch {
        if (gen !== nativeStateGeneration) {
          return;
        }
        stopNativePoller();
        set({
          track,
          isPlaying: false,
          error: "Audio playback could not start.",
        });
      }
      return;
    }

    const el = getOrCreateAudioElement();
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
    if (shouldUseNativeRustAudio()) {
      bumpNativeGeneration();
      stopNativePoller();
      void invoke<NativeAudioStatus>("audio_pause").catch(() => {});
      set({ isPlaying: false });
      return;
    }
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
    if (shouldUseNativeRustAudio()) {
      const gen = bumpNativeGeneration();
      const wasPlaying = get().isPlaying;
      void invoke<NativeAudioStatus>("audio_seek", { seconds: clamped }).catch(() => {});
      set({ currentTime: clamped });
      if (wasPlaying) {
        startNativePoller(gen);
      }
      return;
    }
    if (sharedAudio) {
      sharedAudio.currentTime = clamped;
    }
    set({ currentTime: clamped });
  },

  setPlaybackRate: (rate) => {
    if (shouldUseNativeRustAudio()) {
      void invoke<NativeAudioStatus>("audio_set_rate", { rate }).catch(() => {});
      set({ playbackRate: rate });
      return;
    }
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
    if (shouldUseNativeRustAudio()) {
      bumpNativeGeneration();
      stopNativePoller();
      void invoke("audio_stop").catch(() => {});
    } else if (sharedAudio) {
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
    const current = get().track;
    if (!current) return;
    const currentPath = current.bundleRelPath;
    if (currentPath === oldPrefix) {
      set({ track: { ...current, bundleRelPath: newPrefix } });
      return;
    }
    if (currentPath.startsWith(`${oldPrefix}/`)) {
      const nextPath = `${newPrefix}/${currentPath.slice(oldPrefix.length + 1)}`;
      set({ track: { ...current, bundleRelPath: nextPath } });
    }
  },

  reset: () => {
    get().stop();
    set({ playbackRate: 1 });
  },
}));

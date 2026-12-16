import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type ActiveAudioTrack,
  type AudioElementLike,
  isTrackVisibleInMiniPlayer,
  setAudioElementFactoryForTests,
  useAudioPlayerStore,
} from "../audioPlayerStore";

class MockAudioElement implements AudioElementLike {
  src = "";
  currentTime = 0;
  duration = 120;
  playbackRate = 1;
  playCalls = 0;
  pauseCalls = 0;
  private listeners = new Map<string, Set<() => void>>();

  play(): Promise<void> {
    this.playCalls += 1;
    this.emit("loadedmetadata");
    this.emit("play");
    return Promise.resolve();
  }

  pause(): void {
    this.pauseCalls += 1;
    this.emit("pause");
  }

  addEventListener(event: string, listener: () => void): void {
    const set = this.listeners.get(event) ?? new Set();
    set.add(listener);
    this.listeners.set(event, set);
  }

  removeEventListener(event: string, listener: () => void): void {
    this.listeners.get(event)?.delete(listener);
  }

  emit(event: string): void {
    for (const fn of this.listeners.get(event) ?? []) {
      fn();
    }
  }
}

const SAMPLE_TRACK: ActiveAudioTrack = {
  vaultPath: "/vault",
  bundleRelPath: "Lecture.ajna-canvas",
  assetId: "a1",
  assetRelPath: "assets/a1-lecture.mp3",
  cardId: "card-audio-1",
  title: "lecture.mp3",
  sourceTabId: "tab-canvas-1",
  srcUrl: "memory://Lecture.ajna-canvas/assets/a1-lecture.mp3",
};

describe("audioPlayerStore", () => {
  let mockAudio: MockAudioElement;

  beforeEach(() => {
    mockAudio = new MockAudioElement();
    setAudioElementFactoryForTests(() => mockAudio);
    useAudioPlayerStore.getState().reset();
  });

  afterEach(() => {
    useAudioPlayerStore.getState().reset();
    setAudioElementFactoryForTests(null);
  });

  it("plays, pauses, seeks, and cycles playback rate cleanly", async () => {
    const store = useAudioPlayerStore.getState();

    await store.playTrack(SAMPLE_TRACK);
    expect(useAudioPlayerStore.getState().isPlaying).toBe(true);
    expect(useAudioPlayerStore.getState().duration).toBe(120);
    expect(mockAudio.src).toBe(SAMPLE_TRACK.srcUrl);

    store.seek(45);
    expect(useAudioPlayerStore.getState().currentTime).toBe(45);
    expect(mockAudio.currentTime).toBe(45);

    store.cyclePlaybackRate();
    expect(useAudioPlayerStore.getState().playbackRate).toBe(1.25);
    expect(mockAudio.playbackRate).toBe(1.25);

    store.cyclePlaybackRate();
    expect(useAudioPlayerStore.getState().playbackRate).toBe(1.5);
    store.cyclePlaybackRate();
    expect(useAudioPlayerStore.getState().playbackRate).toBe(2);
    store.cyclePlaybackRate();
    expect(useAudioPlayerStore.getState().playbackRate).toBe(1);

    await store.toggleTrack(SAMPLE_TRACK);
    expect(useAudioPlayerStore.getState().isPlaying).toBe(false);
  });

  it("determines cross-tab Mini-Player visibility and tears down on card/bundle removal", async () => {
    await useAudioPlayerStore.getState().playTrack(SAMPLE_TRACK);
    const activeTrack = useAudioPlayerStore.getState().track;

    // Same tab -> mini-player hidden; different tab -> mini-player visible
    expect(isTrackVisibleInMiniPlayer(activeTrack, "tab-canvas-1")).toBe(false);
    expect(isTrackVisibleInMiniPlayer(activeTrack, "tab-notebook-2")).toBe(true);

    // Deleting a different card does not stop playback
    useAudioPlayerStore.getState().stopIfMatchesCard("other-card");
    expect(useAudioPlayerStore.getState().track).not.toBeNull();

    // Deleting the owning card stops playback and clears track
    useAudioPlayerStore.getState().stopIfMatchesCard("card-audio-1");
    expect(useAudioPlayerStore.getState().track).toBeNull();
    expect(useAudioPlayerStore.getState().isPlaying).toBe(false);

    // Deleting owning bundle stops playback
    await useAudioPlayerStore.getState().playTrack(SAMPLE_TRACK);
    useAudioPlayerStore.getState().stopIfMatchesBundle("Lecture.ajna-canvas");
    expect(useAudioPlayerStore.getState().track).toBeNull();

    // Closing owning tab stops playback while ignoring unrelated tabs
    await useAudioPlayerStore.getState().playTrack(SAMPLE_TRACK);
    useAudioPlayerStore.getState().stopIfMatchesTab("other-tab");
    expect(useAudioPlayerStore.getState().track).not.toBeNull();
    useAudioPlayerStore.getState().stopIfMatchesTab("tab-canvas-1");
    expect(useAudioPlayerStore.getState().track).toBeNull();

    // Relocating a bundle or parent folder updates bundleRelPath so teardown still matches
    await useAudioPlayerStore.getState().playTrack({
      ...SAMPLE_TRACK,
      bundleRelPath: "Course/Lecture.ajna-canvas",
    });
    useAudioPlayerStore.getState().relocateBundle("Course", "Archive/Course");
    expect(useAudioPlayerStore.getState().track?.bundleRelPath).toBe(
      "Archive/Course/Lecture.ajna-canvas",
    );
    useAudioPlayerStore
      .getState()
      .relocateBundle("Archive/Course/Lecture.ajna-canvas", "Archive/Course/Week1.ajna-canvas");
    expect(useAudioPlayerStore.getState().track?.bundleRelPath).toBe(
      "Archive/Course/Week1.ajna-canvas",
    );
    useAudioPlayerStore.getState().stopIfMatchesBundle("Archive/Course/Week1.ajna-canvas");
    expect(useAudioPlayerStore.getState().track).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { generateUuidV7 } from "../common";
import {
  DEFAULT_HISTORY_MAX_ENTRIES,
  canRedo,
  canUndo,
  clearHistory,
  createHistoryStack,
  pushHistory,
  redoHistory,
  undoHistory,
} from "../history";

describe("HistoryStack", () => {
  it("supports push, undo, redo, and clears redo branch on new push", () => {
    const s0 = createHistoryStack("v0");
    expect(canUndo(s0)).toBe(false);
    expect(canRedo(s0)).toBe(false);
    expect(undoHistory(s0)).toBe(s0);
    expect(redoHistory(s0)).toBe(s0);

    const s1 = pushHistory(s0, "v1");
    const s2 = pushHistory(s1, "v2");
    expect(s2.present).toBe("v2");
    expect(s2.past).toEqual(["v0", "v1"]);
    expect(canUndo(s2)).toBe(true);
    expect(canRedo(s2)).toBe(false);

    const u1 = undoHistory(s2);
    expect(u1.present).toBe("v1");
    expect(u1.future).toEqual(["v2"]);
    expect(canRedo(u1)).toBe(true);

    const r1 = redoHistory(u1);
    expect(r1.present).toBe("v2");
    expect(r1.future).toEqual([]);

    // Branching after undo clears future
    const u2 = undoHistory(undoHistory(r1));
    expect(u2.present).toBe("v0");
    expect(u2.future).toEqual(["v1", "v2"]);

    const branched = pushHistory(u2, "v1-alt");
    expect(branched.present).toBe("v1-alt");
    expect(branched.past).toEqual(["v0"]);
    expect(branched.future).toEqual([]);
    expect(canRedo(branched)).toBe(false);
  });

  it("enforces the default 100-entry cap and preserves immutability", () => {
    let stack = createHistoryStack(0);
    expect(stack.maxEntries).toBe(DEFAULT_HISTORY_MAX_ENTRIES);

    for (let i = 1; i <= 125; i += 1) {
      stack = pushHistory(stack, i);
    }

    expect(stack.present).toBe(125);
    expect(stack.past).toHaveLength(100);
    // Oldest entries (0..24) were evicted; earliest remaining is 25
    expect(stack.past[0]).toBe(25);
    expect(stack.past[stack.past.length - 1]).toBe(124);

    // Verify immutability: operating on a snapshot does not mutate prior references
    const snapshotBeforeUndo = stack;
    const pastBefore = [...snapshotBeforeUndo.past];
    const undone = undoHistory(snapshotBeforeUndo);
    expect(snapshotBeforeUndo.present).toBe(125);
    expect(snapshotBeforeUndo.past).toEqual(pastBefore);
    expect(undone.present).toBe(124);

    const cleared = clearHistory(undone, 999);
    expect(cleared.present).toBe(999);
    expect(cleared.past).toEqual([]);
    expect(cleared.future).toEqual([]);
  });
});

describe("generateUuidV7", () => {
  it("produces RFC 9562 time-sortable UUID v7 identifiers", () => {
    const earlier = generateUuidV7(1_700_000_000_000);
    const later = generateUuidV7(1_700_000_005_000);
    const uuidV7Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

    expect(earlier).toMatch(uuidV7Pattern);
    expect(later).toMatch(uuidV7Pattern);
    expect(earlier < later).toBe(true);
  });
});

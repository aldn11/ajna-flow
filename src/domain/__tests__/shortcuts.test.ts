import { describe, expect, it } from "vitest";
import {
  DEFAULT_TABLET_DEVICE_ID,
  INITIAL_MOMENTARY_HOLD_STATE,
  beginMomentaryHold,
  buildDefaultButtonSlots,
  endMomentaryHold,
  extractStylusSideButtonsFromBitmask,
  findShortcutConflicts,
  formatKeyboardEventToChord,
  formatStylusButtonCode,
  normalizeChordString,
  parseStylusButtonCode,
  resolveActionForChord,
  resolveEffectiveShortcuts,
  resolveTabletButtonAction,
} from "../shortcuts";

describe("shortcuts domain", () => {
  it("normalizes chord strings and keyboard events into canonical modifier order", () => {
    expect(normalizeChordString("shift+ctrl+z")).toBe("Ctrl+Shift+Z");
    expect(normalizeChordString("ctrl+plus")).toBe("Ctrl+=");
    expect(normalizeChordString("  space  ")).toBe("Space");
    expect(normalizeChordString("Ctrl+Shift")).toBe("");

    expect(formatKeyboardEventToChord({ key: "z", ctrlKey: true, shiftKey: true })).toBe(
      "Ctrl+Shift+Z",
    );
    expect(formatKeyboardEventToChord({ key: " ", ctrlKey: false })).toBe("Space");
    expect(formatKeyboardEventToChord({ key: "Control", ctrlKey: true })).toBe("");
  });

  it("resolves defaults, custom overrides, Ctrl+Y redo alias, and detects conflicts", () => {
    expect(resolveActionForChord("Ctrl+Z", {})).toBe("edit.undo");
    expect(resolveActionForChord("Ctrl+Shift+Z", {})).toBe("edit.redo");
    expect(resolveActionForChord("Ctrl+Y", {})).toBe("edit.redo");
    expect(resolveActionForChord("E", {})).toBe("tool.eraser");

    const overrides = { "tool.pen": "E" };
    const effective = resolveEffectiveShortcuts(overrides);
    const conflicts = findShortcutConflicts(effective);
    expect(conflicts["E"]).toEqual(["tool.pen", "tool.eraser"]);
  });

  it("resolves stylus button bindings directly and through recorded keyboard shortcut indirection", () => {
    const tabletBindings = {
      "056a:0374": {
        "stylus:button:2": { kind: "shortcut" as const, chord: "ctrl+z" },
        "stylus:button:5": { kind: "action" as const, actionId: "tool.eraser.hold" },
      },
      [DEFAULT_TABLET_DEVICE_ID]: {
        "stylus:button:1": { kind: "action" as const, actionId: "tool.lasso" },
      },
    };

    expect(resolveTabletButtonAction("056a:0374", "stylus:button:2", tabletBindings, {})).toEqual({
      kind: "action",
      actionId: "edit.undo",
      viaChord: "Ctrl+Z",
    });

    expect(resolveTabletButtonAction("056a:0374", "stylus:button:5", tabletBindings, {})).toEqual({
      kind: "action",
      actionId: "tool.eraser.hold",
    });

    // Falls back to default bindings when device-specific binding is absent
    expect(resolveTabletButtonAction("056a:0374", "stylus:button:1", tabletBindings, {})).toEqual({
      kind: "action",
      actionId: "tool.lasso",
    });

    // Respects customized keyboard shortcut overrides for chord-bound stylus buttons
    expect(
      resolveTabletButtonAction("056a:0374", "stylus:button:2", tabletBindings, {
        "edit.undo": "Ctrl+U",
        "tool.lasso": "Ctrl+Z",
      }),
    ).toEqual({
      kind: "action",
      actionId: "tool.lasso",
      viaChord: "Ctrl+Z",
    });
  });

  it("tracks momentary hold-to-erase and restores prior tool cleanly on release", () => {
    const start = beginMomentaryHold(
      INITIAL_MOMENTARY_HOLD_STATE,
      "stylus:button:5",
      "eraser",
      "pen",
    );
    expect(start.nextTool).toBe("eraser");
    expect(start.nextState.activeHold?.previousTool).toBe("pen");

    // Repeated keydown/press from same source does not clobber previousTool
    const repeat = beginMomentaryHold(start.nextState, "stylus:button:5", "eraser", "eraser");
    expect(repeat.nextTool).toBe("eraser");
    expect(repeat.nextState.activeHold?.previousTool).toBe("pen");

    // Unrelated key release does not cancel active hold
    const unrelated = endMomentaryHold(repeat.nextState, "Space");
    expect(unrelated.restoredTool).toBeNull();
    expect(unrelated.nextState.activeHold).not.toBeNull();

    // Matching release restores Pen
    const end = endMomentaryHold(repeat.nextState, "stylus:button:5");
    expect(end.restoredTool).toBe("pen");
    expect(end.nextState.activeHold).toBeNull();
  });

  it("builds default button slots from TabletProfile counts plus custom captured buttons", () => {
    const slots = buildDefaultButtonSlots(2, 1, {
      "stylus:button:2": { kind: "action", actionId: "edit.undo" },
      "stylus:button:8": { kind: "action", actionId: "tool.lasso" },
    });
    expect(slots.map((s) => s.code)).toEqual([
      "stylus:button:2",
      "stylus:button:5",
      "pad:button:0",
      "stylus:button:8",
    ]);
  });

  it("formats/parses stylus button codes and extracts side buttons from PointerEvent bitmasks", () => {
    expect(formatStylusButtonCode(2)).toBe("stylus:button:2");
    expect(parseStylusButtonCode("stylus:button:5")).toBe(5);
    expect(parseStylusButtonCode("pad:button:0")).toBeNull();

    // Primary tip contact (bit 1) is ignored; side buttons (2, 32, 4, 8, 16) are extracted
    expect(extractStylusSideButtonsFromBitmask(0)).toEqual([]);
    expect(extractStylusSideButtonsFromBitmask(1)).toEqual([]);
    expect(extractStylusSideButtonsFromBitmask(2)).toEqual([2]);
    expect(extractStylusSideButtonsFromBitmask(32)).toEqual([5]);
    expect(extractStylusSideButtonsFromBitmask(1 | 32)).toEqual([5]);
    expect(extractStylusSideButtonsFromBitmask(2 | 32)).toEqual([2, 5]);
  });

  it("tracks momentary hold-to-pan and restores prior tool cleanly on release", () => {
    const start = beginMomentaryHold(INITIAL_MOMENTARY_HOLD_STATE, "key:Space", "pan", "pen");
    expect(start.nextTool).toBe("pan");
    expect(start.nextState.activeHold?.previousTool).toBe("pen");

    const end = endMomentaryHold(start.nextState, "key:Space");
    expect(end.restoredTool).toBe("pen");
    expect(end.nextState.activeHold).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { type Stroke, isStroke, parseStoredStrokes } from "../types";

function makeValidStroke(overrides: Partial<Stroke> = {}): Stroke {
  return {
    id: "0194f000-0000-7000-8000-000000000001",
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
    tool: "pen",
    color: "#e6e8ec",
    size: 4,
    opacity: 1,
    smoothing: 0.65,
    points: [
      { x: 10, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
      { x: 30, y: 40, pressure: 0.7, tiltX: 5, tiltY: -5, t: 16 },
    ],
    anchor: { kind: "free" },
    ...overrides,
  };
}

describe("Stroke type guards", () => {
  it("accepts valid free and card-anchored strokes", () => {
    expect(isStroke(makeValidStroke())).toBe(true);
    expect(isStroke(makeValidStroke({ anchor: { kind: "card", cardId: "card-1" } }))).toBe(true);
  });

  it("rejects malformed stroke payloads without unsafe casting", () => {
    const valid = makeValidStroke();
    expect(isStroke(null)).toBe(false);
    expect(isStroke({ ...valid, tool: "laser" })).toBe(false);
    expect(isStroke({ ...valid, size: Number.NaN })).toBe(false);
    expect(isStroke({ ...valid, anchor: { kind: "card" } })).toBe(false);
    expect(
      isStroke({
        ...valid,
        points: [{ x: 0, y: 0, pressure: "bad", tiltX: 0, tiltY: 0, t: 0 }],
      }),
    ).toBe(false);
  });

  it("filters only valid strokes in parseStoredStrokes", () => {
    const valid = makeValidStroke();
    const parsed = parseStoredStrokes([
      valid,
      { id: "bad-1", tool: "unknown", points: [] },
      { id: "bad-2", tool: "pen", points: [{ x: 1 }] },
    ]);
    expect(parsed).toEqual([valid]);
  });
});

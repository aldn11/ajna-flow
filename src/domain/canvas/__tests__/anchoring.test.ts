import { describe, expect, it } from "vitest";
import type { Stroke, StrokePoint } from "../../ink-engine/types";
import {
  anchorStrokeToBestCard,
  deleteCardsWithAnchoredStrokes,
  detachStrokesByIds,
  detachStrokesFromCard,
  encodeStrokesForStorage,
  findBestAnchorCard,
  getAnchoredStrokeCount,
  resolveStrokesToWorld,
  toCardNormalizedPoints,
  toWorldPoints,
} from "../anchoring";
import { createTextCard } from "../cards";

function pt(x: number, y: number, t = 0): StrokePoint {
  return { x, y, pressure: 0.5, tiltX: 0, tiltY: 0, t };
}

function makeStroke(id: string, points: StrokePoint[], cardId?: string): Stroke {
  return {
    id,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    tool: "pen",
    color: "#ffffff",
    size: 4,
    opacity: 1,
    smoothing: 0.5,
    points,
    anchor: cardId ? { kind: "card", cardId } : { kind: "free" },
  };
}

describe("stroke-card auto-anchoring domain", () => {
  it("returns null and keeps stroke free when intersecting zero cards", () => {
    const card = createTextCard({ id: "c1", x: 100, y: 100, width: 200, height: 100 });
    const stroke = makeStroke("s1", [pt(0, 0), pt(50, 50), pt(80, 90)]);

    expect(findBestAnchorCard(stroke.points, [card])).toBeNull();
    const result = anchorStrokeToBestCard(stroke, [card]);
    expect(result.anchor).toEqual({ kind: "free" });
    expect(result.points).toEqual(stroke.points);
  });

  it("anchors a circle extending partially outside the card border and preserves exterior coordinates", () => {
    const card = createTextCard({ id: "c1", x: 100, y: 100, width: 200, height: 100 });
    // Circle centered near right border (300, 150) with radius 40 -> x spans [260 .. 340]
    const circlePts: StrokePoint[] = [
      pt(260, 150, 0),
      pt(300, 110, 10),
      pt(340, 150, 20), // outside card (nx = 1.2)
      pt(300, 190, 30),
      pt(260, 150, 40),
    ];
    const stroke = makeStroke("s1", circlePts);

    const anchored = anchorStrokeToBestCard(stroke, [card]);
    expect(anchored.anchor).toEqual({ kind: "card", cardId: "c1" });

    // Exterior point (340, 150) normalizes to nx = (340 - 100) / 200 = 1.2, ny = 0.5
    expect(anchored.points[2]?.x).toBeCloseTo(1.2, 6);
    expect(anchored.points[2]?.y).toBeCloseTo(0.5, 6);

    // Reconstructing world points reproduces exact original points
    const reconstructed = toWorldPoints(anchored.points, card);
    for (let i = 0; i < circlePts.length; i += 1) {
      expect(reconstructed[i]?.x).toBeCloseTo(circlePts[i]?.x ?? 0, 6);
      expect(reconstructed[i]?.y).toBeCloseTo(circlePts[i]?.y ?? 0, 6);
    }
  });

  it("picks the single card with greatest overlap length and breaks equal ties chronologically", () => {
    const cardA = createTextCard({ id: "card-a", x: 0, y: 0, width: 120, height: 100, zIndex: 1 });
    const cardB = createTextCard({
      id: "card-b",
      x: 140,
      y: 0,
      width: 120,
      height: 100,
      zIndex: 2,
    });

    // Overlap: 30px inside cardA (x: 90..120), 80px inside cardB (x: 140..220) -> cardB wins
    const moreInB = [pt(90, 50), pt(220, 50)];
    expect(findBestAnchorCard(moreInB, [cardA, cardB])?.id).toBe("card-b");

    // Equal overlap: 50px inside cardA (x: 70..120), 50px inside cardB (x: 140..190)
    // Drawn left-to-right -> cardA touched first chronologically
    const tieLeftToRight = [pt(70, 50), pt(190, 50)];
    expect(findBestAnchorCard(tieLeftToRight, [cardA, cardB])?.id).toBe("card-a");

    // Drawn right-to-left -> cardB touched first chronologically
    const tieRightToLeft = [pt(190, 50), pt(70, 50)];
    expect(findBestAnchorCard(tieRightToLeft, [cardA, cardB])?.id).toBe("card-b");
  });

  it("scales anchored strokes proportionally on card resize and preserves exact world coords on detach", () => {
    const initialCard = createTextCard({ id: "c1", x: 100, y: 200, width: 200, height: 100 });
    const stroke = makeStroke("s1", [pt(150, 225), pt(250, 275), pt(320, 250)]);

    const anchored = anchorStrokeToBestCard(stroke, [initialCard]);

    // Move card to (300, 400) and double its dimensions to 400x200
    const movedAndResizedCard = {
      ...initialCard,
      x: 300,
      y: 400,
      width: 400,
      height: 200,
    };

    const resolvedBeforeDetach = resolveStrokesToWorld([anchored], [movedAndResizedCard]);
    // (150, 225) was (0.25, 0.25) -> now (300 + 100, 400 + 50) = (400, 450)
    expect(resolvedBeforeDetach[0]?.points[0]?.x).toBeCloseTo(400, 6);
    expect(resolvedBeforeDetach[0]?.points[0]?.y).toBeCloseTo(450, 6);
    // (320, 250) was (1.1, 0.5) -> now (300 + 440, 400 + 100) = (740, 500)
    expect(resolvedBeforeDetach[0]?.points[2]?.x).toBeCloseTo(740, 6);
    expect(resolvedBeforeDetach[0]?.points[2]?.y).toBeCloseTo(500, 6);

    // Detach at the resized state
    const detached = detachStrokesFromCard([anchored], movedAndResizedCard, "2026-01-02T00:00:00Z");
    expect(detached[0]?.anchor).toEqual({ kind: "free" });
    expect(detached[0]?.points[0]?.x).toBeCloseTo(400, 6);
    expect(detached[0]?.points[0]?.y).toBeCloseTo(450, 6);
    expect(detached[0]?.points[2]?.x).toBeCloseTo(740, 6);
    expect(detached[0]?.points[2]?.y).toBeCloseTo(500, 6);

    // Moving the card again leaves the detached stroke behind at (400, 450)
    const movedAgain = { ...movedAndResizedCard, x: 900, y: 900 };
    const afterCardMovedAgain = resolveStrokesToWorld(detached, [movedAgain]);
    expect(afterCardMovedAgain[0]?.points[0]?.x).toBeCloseTo(400, 6);
    expect(afterCardMovedAgain[0]?.points[0]?.y).toBeCloseTo(450, 6);
  });

  it("supports selective Lasso detach, storage re-encoding, and atomic card+stroke deletion", () => {
    const c1 = createTextCard({ id: "c1", x: 0, y: 0, width: 200, height: 100 });
    const c2 = createTextCard({ id: "c2", x: 400, y: 0, width: 200, height: 100 });

    const s1 = anchorStrokeToBestCard(makeStroke("s1", [pt(20, 20), pt(80, 80)]), [c1, c2]);
    const s2 = anchorStrokeToBestCard(makeStroke("s2", [pt(40, 40), pt(120, 60)]), [c1, c2]);
    const sFree = makeStroke("s3", [pt(250, 250), pt(280, 280)]);

    expect(getAnchoredStrokeCount([s1, s2, sFree], "c1")).toBe(2);

    // Detach only s1 via Lasso ID set
    const afterPartialDetach = detachStrokesByIds([s1, s2, sFree], new Set(["s1"]), [c1, c2]);
    expect(afterPartialDetach[0]?.anchor).toEqual({ kind: "free" });
    expect(afterPartialDetach[1]?.anchor).toEqual({ kind: "card", cardId: "c1" });
    expect(getAnchoredStrokeCount(afterPartialDetach, "c1")).toBe(1);

    // Storage round-trip preserves normalized points after world-space edit
    const inWorld = resolveStrokesToWorld([s2], [c1]);
    const reEncoded = encodeStrokesForStorage(inWorld, [c1]);
    expect(reEncoded[0]?.points).toEqual(toCardNormalizedPoints(inWorld[0]?.points ?? [], c1));

    // Atomic deletion of c1 removes c1 and s2, keeping c2, detached s1, and sFree
    const deleted = deleteCardsWithAnchoredStrokes([c1, c2], afterPartialDetach, new Set(["c1"]));
    expect(deleted.cards.map((c) => c.id)).toEqual(["c2"]);
    expect(deleted.strokes.map((s) => s.id)).toEqual(["s1", "s3"]);
  });
});

import { describe, expect, it } from "vitest";
import { createTextCard } from "../cards";
import {
  computeConnectorGeometry,
  createConnector,
  deleteConnector,
  deleteConnectorsForCards,
  findNearestPort,
  getCardPortPoint,
  parseStoredConnectors,
  updateConnector,
} from "../connectors";

describe("canvas connectors domain", () => {
  it("computes accurate edge port coordinates for all 4 sides", () => {
    const rect = { x: 100, y: 200, width: 300, height: 100 };
    expect(getCardPortPoint(rect, "top")).toEqual({ x: 250, y: 200 });
    expect(getCardPortPoint(rect, "right")).toEqual({ x: 400, y: 250 });
    expect(getCardPortPoint(rect, "bottom")).toEqual({ x: 250, y: 300 });
    expect(getCardPortPoint(rect, "left")).toEqual({ x: 100, y: 250 });
  });

  it("computes straight and curved Bezier geometry with accurate midpoints and arrowheads", () => {
    const from = { x: 100, y: 100 };
    const to = { x: 300, y: 100 };

    const straight = computeConnectorGeometry(from, "right", to, "left", "straight");
    expect(straight.pathD).toBe("M 100.00 100.00 L 300.00 100.00");
    expect(straight.midpoint).toEqual({ x: 200, y: 100 });
    expect(straight.arrowEndPolygon[0]).toEqual(to);
    expect(straight.arrowEndPolygon).toHaveLength(3);

    const curved = computeConnectorGeometry(from, "right", to, "left", "curved");
    expect(curved.pathD).toMatch(/^M 100\.00 100\.00 C /);
    expect(curved.midpoint.x).toBeCloseTo(200, 4);
    expect(curved.midpoint.y).toBeCloseTo(100, 4);
    expect(curved.arrowEndPolygon[0]).toEqual(to);
  });

  it("snaps to nearest port on another card while excluding the source card", () => {
    const c1 = createTextCard({ id: "c1", x: 0, y: 0, width: 200, height: 100 });
    const c2 = createTextCard({ id: "c2", x: 300, y: 0, width: 200, height: 100 });

    // Near c2's left port (300, 50)
    const match = findNearestPort({ x: 308, y: 54 }, [c1, c2], "c1", 40);
    expect(match?.cardId).toBe("c2");
    expect(match?.side).toBe("left");

    // Near c1's own right port (200, 50) -> excluded
    const selfMatch = findNearestPort({ x: 200, y: 50 }, [c1, c2], "c1", 40);
    expect(selfMatch).toBeNull();
  });

  it("creates, updates, validates, and cascade-deletes connectors on card delete", () => {
    const conn1 = createConnector({
      id: "conn-1",
      fromCardId: "c1",
      fromSide: "right",
      toCardId: "c2",
      toSide: "left",
      label: "causes",
      timestamp: "2026-01-01T00:00:00Z",
    });
    const conn2 = createConnector({
      id: "conn-2",
      fromCardId: "c2",
      fromSide: "bottom",
      toCardId: "c3",
      toSide: "top",
      timestamp: "2026-01-01T00:00:00Z",
    });

    expect(parseStoredConnectors([conn1, { id: "bad" }, null])).toHaveLength(1);

    const toggled = updateConnector([conn1, conn2], "conn-1", (c) => ({
      ...c,
      style: "straight",
    }));
    expect(toggled[0]?.style).toBe("straight");

    // Deleting c1 removes conn-1 but preserves conn-2
    const afterDeleteC1 = deleteConnectorsForCards(toggled, new Set(["c1"]));
    expect(afterDeleteC1.map((c) => c.id)).toEqual(["conn-2"]);

    // Deleting conn-2 explicitly leaves empty
    expect(deleteConnector(afterDeleteC1, "conn-2")).toEqual([]);
  });
});

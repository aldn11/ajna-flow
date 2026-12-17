import { describe, expect, it } from "vitest";
import { createEmptyPdfAnnotationOverlay } from "../../vault";
import { createTextPageBlock } from "../../notebook/pages";
import {
  buildPagesFromPdfOverlay,
  createPdfNotebookPages,
  extractOverlayMapFromPages,
  parsePdfAnnotationOverlay,
  serializePdfAnnotationOverlay,
} from "../annotations";
import type { Stroke } from "../../ink-engine/types";

function makeSampleStroke(id: string): Stroke {
  return {
    id,
    tool: "pen",
    color: "#2563eb",
    size: 3,
    opacity: 1,
    smoothing: 0.4,
    anchor: { kind: "free" },
    points: [
      { x: 10, y: 20, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
      { x: 40, y: 60, pressure: 0.6, tiltX: 0, tiltY: 0, t: 16 },
    ],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("pdf/annotations domain model", () => {
  it("serializes and deserializes PdfAnnotationOverlay non-destructively", () => {
    const base = createEmptyPdfAnnotationOverlay(
      "overlay-1",
      "asset-pdf-1",
      "2026-01-01T00:00:00.000Z",
    );
    const stroke = makeSampleStroke("stroke-1");
    const block = createTextPageBlock({ x: 30, y: 40, html: "Margin note", id: "block-1" });

    const serialized = serializePdfAnnotationOverlay(
      base,
      {
        1: { strokes: [stroke], blocks: [] },
        2: { strokes: [], blocks: [] }, // empty page should be omitted
        5: { strokes: [], blocks: [block] },
      },
      "2026-01-02T00:00:00.000Z",
    );

    expect(serialized.schemaVersion).toBe(1);
    expect(serialized.assetId).toBe("asset-pdf-1");
    expect(Object.keys(serialized.pages)).toEqual(["1", "5"]);

    const parsed = parsePdfAnnotationOverlay(serialized);
    expect(parsed[1]?.strokes).toHaveLength(1);
    expect(parsed[1]?.strokes[0]?.id).toBe("stroke-1");
    expect(parsed[2]).toBeUndefined();
    expect(parsed[5]?.blocks).toHaveLength(1);
    expect(parsed[5]?.blocks[0]?.id).toBe("block-1");
  });

  it("generates PDF-backed Notebook pages and round-trips overlay state", () => {
    const pageSpecs = [
      { pageNumber: 1, width: 612, height: 792 },
      { pageNumber: 2, width: 612, height: 792 },
      { pageNumber: 3, width: 792, height: 612 },
    ];

    const notebookPages = createPdfNotebookPages(
      "asset-pdf-2",
      "assets/asset-pdf-2-lecture.pdf",
      pageSpecs,
      "2026-01-01T00:00:00.000Z",
    );
    expect(notebookPages).toHaveLength(3);
    expect(notebookPages[2]?.background).toEqual({
      kind: "pdf",
      assetId: "asset-pdf-2",
      assetRelPath: "assets/asset-pdf-2-lecture.pdf",
      pdfPageNumber: 3,
      width: 792,
      height: 612,
    });

    const base = createEmptyPdfAnnotationOverlay(
      "overlay-2",
      "asset-pdf-2",
      "2026-01-01T00:00:00.000Z",
    );
    const hydrated = buildPagesFromPdfOverlay(
      "asset-pdf-2",
      "assets/asset-pdf-2-lecture.pdf",
      pageSpecs,
      serializePdfAnnotationOverlay(base, {
        2: { strokes: [makeSampleStroke("s-2")], blocks: [] },
      }),
    );
    expect(hydrated[0]?.strokes).toHaveLength(0);
    expect(hydrated[1]?.strokes).toHaveLength(1);

    const extracted = extractOverlayMapFromPages(hydrated);
    expect(Object.keys(extracted)).toEqual(["2"]);
    expect(extracted[2]?.strokes[0]?.id).toBe("s-2");
  });
});

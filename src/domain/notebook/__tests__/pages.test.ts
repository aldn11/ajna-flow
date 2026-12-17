import { describe, expect, it } from "vitest";
import {
  PAGE_BASE_DIMENSIONS,
  addPage,
  addPageBlock,
  createImagePageBlock,
  createPdfPage,
  createTemplatePage,
  createTextPageBlock,
  deletePage,
  duplicatePage,
  getPageDimensions,
  getTemplateDimensions,
  parseStoredPages,
  removePageBlock,
  reorderPage,
  updatePageBlock,
  updatePageStrokes,
  updatePageTemplate,
} from "../pages";
import { DEFAULT_PAPER_TEMPLATE, type PaperTemplate } from "../../vault";

describe("notebook/pages domain model", () => {
  it("computes A4 and Letter portrait and landscape dimensions at 96 DPI", () => {
    expect(
      getTemplateDimensions({
        pattern: "lined",
        size: "a4",
        orientation: "portrait",
        paperColor: "white",
      }),
    ).toEqual({ width: 794, height: 1123 });

    expect(
      getTemplateDimensions({
        pattern: "grid",
        size: "a4",
        orientation: "landscape",
        paperColor: "cream",
      }),
    ).toEqual({ width: 1123, height: 794 });

    expect(
      getTemplateDimensions({
        pattern: "dotted",
        size: "letter",
        orientation: "portrait",
        paperColor: "dark",
      }),
    ).toEqual({ width: 816, height: 1056 });

    expect(
      getTemplateDimensions({
        pattern: "blank",
        size: "letter",
        orientation: "landscape",
        paperColor: "white",
      }),
    ).toEqual({ width: 1056, height: 816 });

    expect(PAGE_BASE_DIMENSIONS.a4).toEqual({ width: 794, height: 1123 });
  });

  it("supports mixed Paper Templates and orientations across Pages immutably", () => {
    const p1 = createTemplatePage(
      { pattern: "lined", size: "a4", orientation: "portrait", paperColor: "white" },
      "page-1",
      "2026-01-01T00:00:00.000Z",
    );
    const p2 = createTemplatePage(
      { pattern: "grid", size: "a4", orientation: "landscape", paperColor: "dark" },
      "page-2",
      "2026-01-01T00:01:00.000Z",
    );

    const pages = addPage([p1], p2);
    expect(pages).toHaveLength(2);
    const first = pages[0];
    const second = pages[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first && second) {
      expect(getPageDimensions(first)).toEqual({ width: 794, height: 1123 });
      expect(getPageDimensions(second)).toEqual({ width: 1123, height: 794 });
    }

    const updatedTemplate: PaperTemplate = {
      pattern: "dotted",
      size: "letter",
      orientation: "portrait",
      paperColor: "cream",
    };
    const updated = updatePageTemplate(
      pages,
      "page-1",
      updatedTemplate,
      "2026-01-02T00:00:00.000Z",
    );
    expect(updated[0]?.background).toEqual({ kind: "template", template: updatedTemplate });
    expect(updated[1]?.background).toEqual(p2.background);
    // Original array is untouched
    expect(pages[0]?.background).toEqual(p1.background);
  });

  it("duplicates, reorders, and deletes Pages immutably with fresh IDs", () => {
    const p1 = createTemplatePage(DEFAULT_PAPER_TEMPLATE, "page-1", "2026-01-01T00:00:00.000Z");
    const block = createTextPageBlock({ x: 40, y: 50, html: "Hello", id: "block-1" });
    const withBlock = addPageBlock([p1], "page-1", block);
    const p2 = createTemplatePage(DEFAULT_PAPER_TEMPLATE, "page-2", "2026-01-01T00:01:00.000Z");
    const pages = addPage(withBlock, p2);

    const duplicated = duplicatePage(pages, "page-1", "2026-01-01T00:02:00.000Z");
    expect(duplicated).toHaveLength(3);
    expect(duplicated[1]?.id).not.toBe("page-1");
    expect(duplicated[1]?.blocks).toHaveLength(1);
    expect(duplicated[1]?.blocks[0]?.id).not.toBe("block-1");

    const dupId = duplicated[1]?.id ?? "";
    const reordered = reorderPage(duplicated, 2, 0);
    expect(reordered.map((p) => p.id)).toEqual(["page-2", "page-1", dupId]);

    const afterDelete = deletePage(reordered, "page-1");
    expect(afterDelete.map((p) => p.id)).toEqual(["page-2", dupId]);
    expect(reordered).toHaveLength(3);
  });

  it("manages PageBlocks (text and image) and strokes per page immutably", () => {
    const p1 = createTemplatePage(DEFAULT_PAPER_TEMPLATE, "page-1");
    const textBlock = createTextPageBlock({ x: 20, y: 30, html: "<b>Note</b>", id: "tb-1" });
    const imgBlock = createImagePageBlock({
      x: 100,
      y: 120,
      assetId: "asset-1",
      assetRelPath: "assets/asset-1-photo.png",
      originalName: "photo.png",
      naturalWidth: 720,
      naturalHeight: 360,
      id: "ib-1",
    });

    expect(imgBlock.width).toBe(360);
    expect(imgBlock.height).toBe(180);

    let pages = addPageBlock([p1], "page-1", textBlock);
    pages = addPageBlock(pages, "page-1", imgBlock);
    expect(pages[0]?.blocks).toHaveLength(2);

    pages = updatePageBlock(pages, "page-1", "tb-1", (b) => ({ ...b, x: 80, y: 90 }));
    expect(pages[0]?.blocks[0]?.x).toBe(80);
    expect(pages[0]?.blocks[0]?.y).toBe(90);

    pages = removePageBlock(pages, "page-1", "ib-1");
    expect(pages[0]?.blocks.map((b) => b.id)).toEqual(["tb-1"]);

    pages = updatePageStrokes(pages, "page-1", []);
    expect(pages[0]?.strokes).toEqual([]);
  });

  it("parses stored template and pdf pages safely", () => {
    const pdfPage = createPdfPage({
      assetId: "pdf-1",
      assetRelPath: "assets/pdf-1-doc.pdf",
      pdfPageNumber: 3,
      width: 612,
      height: 792,
      id: "page-pdf-3",
    });
    expect(getPageDimensions(pdfPage)).toEqual({ width: 612, height: 792 });

    const parsed = parseStoredPages([pdfPage, { id: "broken-no-bg" }, { invalid: true }]);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.background).toEqual({
      kind: "pdf",
      assetId: "pdf-1",
      assetRelPath: "assets/pdf-1-doc.pdf",
      pdfPageNumber: 3,
      width: 612,
      height: 792,
    });
    expect(parsed[1]?.background).toEqual({
      kind: "template",
      template: DEFAULT_PAPER_TEMPLATE,
    });
  });
});

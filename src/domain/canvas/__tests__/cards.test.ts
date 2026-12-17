import { describe, expect, it } from "vitest";
import {
  MIN_CARD_HEIGHT,
  MIN_CARD_WIDTH,
  addCard,
  bringCardToFront,
  classifyFilePayload,
  classifyTextPayload,
  createImageCard,
  createTextCard,
  deleteCards,
  getNextZIndex,
  isBareUrl,
  parseStoredCards,
  plainTextToCardHtml,
  resizeCardFromCorner,
  sanitizeCardHtml,
  updateCard,
} from "../cards";

describe("canvas cards domain", () => {
  it("creates, updates, raises zIndex, and deletes cards immutably", () => {
    const c1 = createTextCard({
      x: 10,
      y: 20,
      zIndex: 1,
      id: "c1",
      timestamp: "2026-01-01T00:00:00Z",
    });
    const c2 = createImageCard({
      x: 100,
      y: 120,
      assetId: "a1",
      assetRelPath: "assets/a1-photo.png",
      originalName: "photo.png",
      mimeType: "image/png",
      naturalWidth: 1600,
      naturalHeight: 800,
      zIndex: 2,
      id: "c2",
      timestamp: "2026-01-01T00:00:00Z",
    });

    // Initial image card fits within 480x360 while preserving 2:1 aspect ratio
    expect(c2.width).toBe(480);
    expect(c2.height).toBe(240);

    const list = addCard([c1], c2);
    expect(getNextZIndex(list)).toBe(3);

    const raised = bringCardToFront(list, "c1", "2026-01-01T12:00:00Z");
    const raisedC1 = raised.find((c) => c.id === "c1");
    expect(raisedC1?.zIndex).toBe(3);
    expect(raisedC1?.updatedAt).toBe("2026-01-01T12:00:00Z");

    const updated = updateCard(
      raised,
      "c1",
      (c) => (c.kind === "text" ? { ...c, html: "<p>Hello</p>" } : c),
      "2026-01-02T00:00:00Z",
    );
    const updatedC1 = updated.find((c) => c.id === "c1");
    expect(updatedC1?.kind === "text" && updatedC1.html).toBe("<p>Hello</p>");
    expect(updatedC1?.updatedAt).toBe("2026-01-02T00:00:00Z");

    const remaining = deleteCards(updated, new Set(["c1"]));
    expect(remaining.map((c) => c.id)).toEqual(["c2"]);
  });

  it("filters malformed persisted cards via parseStoredCards including optional fields", () => {
    const validText = createTextCard({ x: 0, y: 0, id: "ok-text" });
    const validImage = createImageCard({
      x: 0,
      y: 0,
      assetId: "a1",
      assetRelPath: "assets/a1-pic.png",
      originalName: "pic.png",
      mimeType: "image/png",
      byteSize: 2048,
      assetCreatedAt: "2026-01-01T00:00:00Z",
      naturalWidth: 400,
      naturalHeight: 300,
      id: "ok-img",
    });
    const badPdf = {
      id: "bad-pdf",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      kind: "pdf",
      x: 0,
      y: 0,
      width: 200,
      height: 260,
      zIndex: 1,
      assetId: "p1",
      assetRelPath: "assets/p1-doc.pdf",
      originalName: "doc.pdf",
      pageCount: "ten",
    };
    const badAudio = {
      id: "bad-audio",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      kind: "audio",
      x: 0,
      y: 0,
      width: 300,
      height: 96,
      zIndex: 1,
      assetId: "au1",
      assetRelPath: "assets/au1-clip.mp3",
      originalName: "clip.mp3",
      mimeType: "audio/mpeg",
      durationSec: Number.NaN,
    };

    const parsed = parseStoredCards([
      validText,
      validImage,
      badPdf,
      badAudio,
      { id: "bad", kind: "unknown" },
      null,
      42,
    ]);
    expect(parsed.map((c) => c.id)).toEqual(["ok-text", "ok-img"]);
    expect(validImage.byteSize).toBe(2048);
    expect(validImage.assetCreatedAt).toBe("2026-01-01T00:00:00Z");
  });

  it("resizes cards from corners while keeping opposite anchor pinned (locked & free)", () => {
    const initial = { x: 100, y: 100, width: 400, height: 200 }; // 2:1 aspect

    // SE corner, locked aspect ratio
    const seLocked = resizeCardFromCorner(initial, "se", 100, 10, { lockAspectRatio: true });
    expect(seLocked.x).toBe(100);
    expect(seLocked.y).toBe(100);
    expect(seLocked.width).toBeCloseTo(500, 5);
    expect(seLocked.height).toBeCloseTo(250, 5);

    // NW corner, locked aspect ratio -> SE corner (500, 300) stays pinned
    const nwLocked = resizeCardFromCorner(initial, "nw", -100, 0, { lockAspectRatio: true });
    expect(nwLocked.x + nwLocked.width).toBeCloseTo(500, 5);
    expect(nwLocked.y + nwLocked.height).toBeCloseTo(300, 5);
    expect(nwLocked.width / nwLocked.height).toBeCloseTo(2, 5);

    // SE corner, free resize (Shift held)
    const seFree = resizeCardFromCorner(initial, "se", 80, 120, { lockAspectRatio: false });
    expect(seFree).toEqual({ x: 100, y: 100, width: 480, height: 320 });

    // Clamping to min dimensions
    const clamped = resizeCardFromCorner(initial, "se", -1000, -1000, { lockAspectRatio: false });
    expect(clamped.width).toBe(MIN_CARD_WIDTH);
    expect(clamped.height).toBe(MIN_CARD_HEIGHT);
  });

  it("classifies file and text payloads accurately", () => {
    expect(classifyFilePayload("diagram.png", "image/png")).toBe("image");
    expect(classifyFilePayload("photo.WEBP", "")).toBe("image");
    expect(classifyFilePayload("lecture.pdf", "application/pdf")).toBe("pdf");
    expect(classifyFilePayload("voice.mp3", "audio/mpeg")).toBe("audio");
    expect(classifyFilePayload("voice.webm", "audio/webm")).toBe("audio");
    expect(classifyFilePayload("lossless.flac", "audio/flac")).toBe("unsupported-audio");
    expect(classifyFilePayload("archive.zip", "application/zip")).toBe("unsupported");

    expect(isBareUrl("https://example.com/docs?q=1")).toBe(true);
    expect(isBareUrl("https://example.com\nsecond line")).toBe(false);
    expect(classifyTextPayload("https://ajna.dev")).toBe("url");
    expect(classifyTextPayload("Hello spatial world")).toBe("text");
    expect(classifyTextPayload("   ")).toBeNull();
  });

  it("converts plain text & bare URLs to safe HTML and strips scripts", () => {
    const urlHtml = plainTextToCardHtml("https://example.com/a");
    expect(urlHtml).toContain('<a href="https://example.com/a"');

    const textHtml = plainTextToCardHtml("Line 1\n<script>alert(1)</script>");
    expect(textHtml).not.toContain("<script>");
    expect(textHtml).toContain("&lt;script&gt;");

    const sanitized = sanitizeCardHtml(
      '<h1>Title</h1><script>evil()</script><p onclick="bad()">Hi <a href="javascript:alert(1)">bad</a> <a href="https://ok.dev">ok</a></p>',
    );
    expect(sanitized).toContain("<h1>Title</h1>");
    expect(sanitized).not.toContain("evil()");
    expect(sanitized).not.toContain("onclick");
    expect(sanitized).not.toContain("javascript:");
    expect(sanitized).toContain('href="https://ok.dev"');
  });
});

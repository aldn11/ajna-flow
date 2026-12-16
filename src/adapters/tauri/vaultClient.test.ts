import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION, isVaultErrorPayload } from "../../domain";
import { InMemoryVaultClient } from "./vaultClient";

describe("InMemoryVaultClient", () => {
  it("manages nested folders, document bundles, assets, and PDF annotations", async () => {
    const client = new InMemoryVaultClient("/vault");

    await client.createFolder("", "Studies");
    const doc = await client.createDocument({
      parentRelPath: "Studies",
      name: "Physics",
      kind: "canvas",
    });

    expect(doc.kind).toBe("document");
    expect(doc.name).toBe("Physics");
    expect(doc.relPath).toBe("Studies/Physics.ajna-canvas");

    const asset = await client.importAsset(doc.relPath, {
      originalName: "paper.pdf",
      mimeType: "application/pdf",
      source: { kind: "bytes", data: [37, 80, 68, 70] },
    });
    expect(asset.relativePath).toMatch(/^assets\/.*-paper\.pdf$/);

    const moved = await client.moveEntry(doc.relPath, "");
    expect(moved.relPath).toBe("Physics.ajna-canvas");

    const resolved = await client.resolveAssetPath(moved.relPath, asset.relativePath);
    expect(resolved).toContain(asset.relativePath);

    const resolvedUrl = await client.resolveAssetUrl(moved.relPath, asset.relativePath);
    expect(resolvedUrl).toMatch(/^data:application\/pdf;base64,/);

    const emptyOverlay = await client.loadPdfAnnotations(moved.relPath, asset.id);
    expect(emptyOverlay.schemaVersion).toBe(SCHEMA_VERSION);
    expect(emptyOverlay.pages).toEqual({});

    await client.savePdfAnnotations(moved.relPath, asset.id, {
      ...emptyOverlay,
      pages: { "1": { strokes: [{ id: "s1" }], blocks: [] } },
    });
    const reloaded = await client.loadPdfAnnotations(moved.relPath, asset.id);
    expect(reloaded.pages["1"]?.strokes).toHaveLength(1);
  });

  it("rejects path traversal, self-moves, and name collisions", async () => {
    const client = new InMemoryVaultClient("/vault");
    await client.createFolder("", "Archive");
    await client.createFolder("Archive", "2026");

    await expect(client.createFolder("../escape", "Bad")).rejects.toSatisfy(
      (err: unknown) => isVaultErrorPayload(err) && err.code === "INVALID_PATH",
    );

    await expect(client.createFolder("", "Archive")).rejects.toSatisfy(
      (err: unknown) => isVaultErrorPayload(err) && err.code === "ALREADY_EXISTS",
    );

    await expect(client.moveEntry("Archive", "Archive/2026")).rejects.toSatisfy(
      (err: unknown) => isVaultErrorPayload(err) && err.code === "CANNOT_MOVE_INTO_SELF",
    );
  });
});

import { describe, expect, it } from "vitest";
import {
  DEFAULT_NOTEBOOK_COVER,
  DEFAULT_PAPER_TEMPLATE,
  SCHEMA_VERSION,
  type VaultTreeEntry,
  bundleDirName,
  collectFolderRelPaths,
  createEmptyCanvasDocument,
  createEmptyNotebookDocument,
  createEmptyPdfAnnotationOverlay,
  filterVaultTree,
  isVaultErrorPayload,
} from "./index";

const SAMPLE_TREE: VaultTreeEntry[] = [
  {
    kind: "folder",
    name: "Studies",
    relPath: "Studies",
    children: [
      {
        kind: "folder",
        name: "Physics",
        relPath: "Studies/Physics",
        children: [
          {
            kind: "document",
            id: "doc-1",
            name: "Mechanics",
            relPath: "Studies/Physics/Mechanics.ajna-canvas",
            documentKind: "canvas",
            createdAt: "2026-12-16T10:00:00.000Z",
            updatedAt: "2026-12-16T10:00:00.000Z",
          },
        ],
      },
      {
        kind: "document",
        id: "doc-2",
        name: "Calculus",
        relPath: "Studies/Calculus.ajna-notebook",
        documentKind: "notebook",
        createdAt: "2026-12-16T10:00:00.000Z",
        updatedAt: "2026-12-16T10:00:00.000Z",
      },
    ],
  },
  {
    kind: "document",
    id: "doc-3",
    name: "Scratchpad",
    relPath: "Scratchpad.ajna-canvas",
    documentKind: "canvas",
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
  },
];

describe("domain/vault", () => {
  it("builds canonical Document Bundle directory names", () => {
    expect(bundleDirName("Physics", "canvas")).toBe("Physics.ajna-canvas");
    expect(bundleDirName("Calculus", "notebook")).toBe("Calculus.ajna-notebook");
  });

  it("creates empty Canvas, Notebook, and PdfAnnotationOverlay schemas with required metadata", () => {
    const ts = "2026-12-16T18:00:00.000Z";

    const canvas = createEmptyCanvasDocument("id-canvas", "Physics", ts);
    expect(canvas).toEqual({
      schemaVersion: SCHEMA_VERSION,
      kind: "canvas",
      id: "id-canvas",
      title: "Physics",
      createdAt: ts,
      updatedAt: ts,
      viewport: { x: 0, y: 0, zoom: 1 },
      cards: [],
      connectors: [],
      strokes: [],
    });

    const notebook = createEmptyNotebookDocument("id-nb", "Calculus", ts);
    expect(notebook).toEqual({
      schemaVersion: SCHEMA_VERSION,
      kind: "notebook",
      id: "id-nb",
      title: "Calculus",
      createdAt: ts,
      updatedAt: ts,
      cover: DEFAULT_NOTEBOOK_COVER,
      defaultTemplate: DEFAULT_PAPER_TEMPLATE,
      pages: [],
    });
    expect(notebook.cover).not.toBe(DEFAULT_NOTEBOOK_COVER);
    expect(notebook.defaultTemplate).not.toBe(DEFAULT_PAPER_TEMPLATE);

    const overlay = createEmptyPdfAnnotationOverlay("id-overlay", "asset-1", ts);
    expect(overlay).toEqual({
      schemaVersion: SCHEMA_VERSION,
      id: "id-overlay",
      assetId: "asset-1",
      createdAt: ts,
      updatedAt: ts,
      pages: {},
    });
  });

  it("validates VaultErrorPayload shape accurately", () => {
    expect(isVaultErrorPayload({ code: "NOT_FOUND", message: "missing" })).toBe(true);
    expect(isVaultErrorPayload({ code: "NOT_FOUND" })).toBe(false);
    expect(isVaultErrorPayload({ code: 404, message: "missing" })).toBe(false);
    expect(isVaultErrorPayload(null)).toBe(false);
    expect(isVaultErrorPayload("NOT_FOUND")).toBe(false);
  });

  it("filters Vault tree case-insensitively while preserving ancestor Folder branches", () => {
    expect(filterVaultTree(SAMPLE_TREE, "   ")).toEqual(SAMPLE_TREE);

    const mech = filterVaultTree(SAMPLE_TREE, "mech");
    expect(mech).toHaveLength(1);
    const studies = mech[0];
    expect(studies?.kind).toBe("folder");
    if (studies?.kind === "folder") {
      expect(studies.children).toHaveLength(1);
      const physics = studies.children[0];
      expect(physics?.kind).toBe("folder");
      if (physics?.kind === "folder") {
        expect(physics.children.map((c) => c.name)).toEqual(["Mechanics"]);
      }
    }

    // Matching a Folder retains its children when none of the children match directly
    const physFolder = filterVaultTree(SAMPLE_TREE, "PHYSICS");
    expect(physFolder).toHaveLength(1);
    const matchedStudies = physFolder[0];
    if (matchedStudies?.kind === "folder") {
      const matchedPhysics = matchedStudies.children[0];
      expect(matchedPhysics?.kind).toBe("folder");
      if (matchedPhysics?.kind === "folder") {
        expect(matchedPhysics.children.map((c) => c.name)).toEqual(["Mechanics"]);
      }
    }

    expect(filterVaultTree(SAMPLE_TREE, "nonexistent")).toEqual([]);
  });

  it("collects all nested Folder relative paths depth-first", () => {
    expect(collectFolderRelPaths(SAMPLE_TREE)).toEqual(["Studies", "Studies/Physics"]);
    expect(collectFolderRelPaths([])).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { InMemorySettingsClient } from "../adapters/tauri/settingsClient";
import { InMemoryTabletClient } from "../adapters/tauri/tabletClient";
import { InMemoryVaultClient } from "../adapters/tauri/vaultClient";
import { useAudioPlayerStore } from "../audio";
import {
  DEFAULT_NOTEBOOK_COVER,
  DEFAULT_PAPER_TEMPLATE,
  type PdfPageSizeSpec,
  createAudioCard,
  createConnector,
  createPdfCard,
  createPdfNotebookPages,
  createTextCard,
  generateUuidV7,
} from "../domain";
import { type PdfDocumentHandle, PinnedPdfView, setPdfLoaderOverride } from "../renderer";
import { NotebookView } from "../renderer/notebook/NotebookView";
import { AppShell } from "./shell/AppShell";
import { DocumentErrorBoundary } from "./shell/DocumentErrorBoundary";
import { useInkToolStore } from "./stores/inkToolStore";
import { useSettingsStore } from "./stores/settingsStore";
import { useTabletStore } from "./stores/tabletStore";
import { useTabsStore } from "./stores/tabsStore";
import { useToastStore } from "./stores/toastStore";
import { useVaultStore } from "./stores/vaultStore";

function createStubPdfHandle(numPages: number): {
  handle: PdfDocumentHandle;
  renderCalls: number[];
  destroyed: () => boolean;
} {
  const renderCalls: number[] = [];
  let isDestroyed = false;

  const specs: PdfPageSizeSpec[] = Array.from({ length: numPages }, (_, idx) => ({
    pageNumber: idx + 1,
    width: 794,
    height: 1123,
  }));

  const handle: PdfDocumentHandle = {
    numPages,
    async getPageSpecs() {
      return specs;
    },
    renderPageToCanvas(pageNumber) {
      renderCalls.push(pageNumber);
      return {
        promise: Promise.resolve(),
        cancel: () => {
          // noop
        },
      };
    },
    async destroy() {
      isDestroyed = true;
    },
  };

  return {
    handle,
    renderCalls,
    destroyed: () => isDestroyed,
  };
}

describe("T014 End-to-End Integration, Large PDF Bounded RAM & Error Recovery", () => {
  beforeEach(() => {
    useVaultStore.getState().reset();
    useTabsStore.getState().closeAllTabs();
    useSettingsStore.getState().reset();
    useInkToolStore.getState().reset();
    useTabletStore.getState().reset();
    useToastStore.getState().clearToasts();
    useAudioPlayerStore.getState().reset();
    setPdfLoaderOverride(null);
  });

  afterEach(() => {
    cleanup();
    setPdfLoaderOverride(null);
  });

  it("completes cross-module Vault -> Canvas -> Connectors/Audio -> Pinned PDF -> Notebook workflow", async () => {
    const vaultClient = new InMemoryVaultClient();
    const settingsClient = new InMemorySettingsClient({
      activeVaultPath: "/vault/study",
      theme: "dark",
      inkPresets: {
        colorSwatches: ["#e6e8ec", "#60a5fa", "#f87171"],
        defaultSmoothing: 0.65,
      },
      shortcuts: {},
      tabletBindings: {},
    });
    const tabletClient = new InMemoryTabletClient([]);

    await vaultClient.openVault("/vault/study");
    await vaultClient.createFolder("", "Neuroscience");

    const canvasEntry = await vaultClient.createDocument({
      parentRelPath: "Neuroscience",
      name: "Synapses",
      kind: "canvas",
    });
    expect(canvasEntry.kind).toBe("document");

    const pdfAsset = await vaultClient.importAsset(canvasEntry.relPath, {
      originalName: "chapter-01.pdf",
      mimeType: "application/pdf",
      source: { kind: "bytes", data: [37, 80, 68, 70] },
    });
    const audioAsset = await vaultClient.importAsset(canvasEntry.relPath, {
      originalName: "lecture-01.mp3",
      mimeType: "audio/mpeg",
      source: { kind: "bytes", data: [73, 68, 51] },
    });

    const loadedCanvas = await vaultClient.loadDocument(canvasEntry.relPath);
    expect(loadedCanvas.kind).toBe("canvas");
    if (loadedCanvas.kind === "canvas") {
      const textCard = createTextCard({ x: 80, y: 80, html: "<p>Action potential</p>", zIndex: 1 });
      const pdfCard = createPdfCard({
        x: 420,
        y: 80,
        assetId: pdfAsset.id,
        assetRelPath: pdfAsset.relativePath,
        originalName: pdfAsset.originalName,
        pageCount: 5,
        zIndex: 2,
      });
      const audioCard = createAudioCard({
        x: 80,
        y: 340,
        assetId: audioAsset.id,
        assetRelPath: audioAsset.relativePath,
        mimeType: "audio/mpeg",
        originalName: audioAsset.originalName,
        durationSec: 240,
        zIndex: 3,
      });
      const connector = createConnector({
        fromCardId: textCard.id,
        toCardId: pdfCard.id,
        fromSide: "right",
        toSide: "left",
        label: "see fig 2",
      });

      await vaultClient.saveDocument(canvasEntry.relPath, {
        ...loadedCanvas,
        cards: [textCard, pdfCard, audioCard],
        connectors: [connector],
      });
    }

    const notebookEntry = await vaultClient.createDocument({
      parentRelPath: "Neuroscience",
      name: "Lecture Notes",
      kind: "notebook",
      cover: DEFAULT_NOTEBOOK_COVER,
      defaultTemplate: DEFAULT_PAPER_TEMPLATE,
    });
    expect(notebookEntry.kind).toBe("document");

    const stubPdf = createStubPdfHandle(5);
    setPdfLoaderOverride(async () => stubPdf.handle);

    render(
      <AppShell
        settingsClient={settingsClient}
        vaultClient={vaultClient}
        tabletClient={tabletClient}
      />,
    );

    // Wait for Vault folder tree to hydrate
    await waitFor(() => {
      expect(screen.getByText("Neuroscience")).toBeTruthy();
    });

    // Expand folder and open the Canvas
    fireEvent.click(screen.getByText("Neuroscience"));
    await waitFor(() => {
      expect(screen.getByText("Synapses")).toBeTruthy();
      expect(screen.getByText("Lecture Notes")).toBeTruthy();
    });

    fireEvent.click(screen.getByText("Synapses"));
    await waitFor(() => {
      expect(screen.getByText("chapter-01.pdf")).toBeTruthy();
      expect(screen.getByText("lecture-01.mp3")).toBeTruthy();
    });

    // Open pinned PDF tab from the Canvas PdfPinCard
    fireEvent.click(screen.getByRole("button", { name: "Open chapter-01.pdf" }));
    await waitFor(() => {
      expect(screen.getByTestId("pinned-pdf-view")).toBeTruthy();
    });

    // Switch to Notebook tab in the same session
    fireEvent.click(screen.getByText("Lecture Notes"));
    await waitFor(() => {
      expect(screen.getByTestId("notebook-scroll-container")).toBeTruthy();
    });
  });

  it("maintains bounded mounted page canvases on a 60-page PDF (Notebook & Pinned PDF)", async () => {
    const vaultClient = new InMemoryVaultClient();
    const settingsClient = new InMemorySettingsClient();
    await vaultClient.openVault("/vault/large-pdf");

    const canvasEntry = await vaultClient.createDocument({
      parentRelPath: "",
      name: "Textbook",
      kind: "canvas",
    });
    const pdfAsset = await vaultClient.importAsset(canvasEntry.relPath, {
      originalName: "textbook-60p.pdf",
      mimeType: "application/pdf",
      source: { kind: "bytes", data: [37, 80, 68, 70] },
    });

    const stubPdf = createStubPdfHandle(60);
    setPdfLoaderOverride(async () => stubPdf.handle);

    // 1. Verify PinnedPdfView mounts only a bounded window (not all 60 canvases)
    const { unmount } = render(
      <PinnedPdfView
        tabId="pinned-pdf:textbook:1"
        bundleRelPath={canvasEntry.relPath}
        assetId={pdfAsset.id}
        assetRelPath={pdfAsset.relativePath}
        pageCountHint={60}
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Page 1 / 60")).toBeTruthy();
    });

    // Only the visible window (<= 3 pages) should have rendered PDF canvases mounted
    const mountedCanvasesPinned = document.querySelectorAll('canvas[aria-label^="PDF Page"]');
    expect(mountedCanvasesPinned.length).toBeGreaterThan(0);
    expect(mountedCanvasesPinned.length).toBeLessThanOrEqual(4);
    unmount();

    // 2. Verify NotebookView with 60 PDF pages evicts old pages when jumping via scrollToPageRequest
    const specs = await stubPdf.handle.getPageSpecs();
    const sixtyPages = createPdfNotebookPages(pdfAsset.id, pdfAsset.relativePath, specs);
    expect(sixtyPages.length).toBe(60);

    const { rerender } = render(
      <NotebookView
        bundleRelPath={canvasEntry.relPath}
        vaultClient={vaultClient}
        pages={sixtyPages}
        activePageId={sixtyPages[0]?.id ?? null}
        toolConfig={{
          tool: "pen",
          color: "#111317",
          size: 3,
          opacity: 1,
          smoothing: 0.65,
          eraserMode: "precision",
          highlighterStraightLine: false,
        }}
        onActivePageChange={vi.fn()}
        onUpdatePageStrokes={vi.fn()}
        onUpdatePageTemplate={vi.fn()}
        onAddPageBlock={vi.fn()}
        onUpdatePageBlock={vi.fn()}
        onRemovePageBlock={vi.fn()}
        renderPdfBackground={(page) => (
          <div
            data-testid={`pdf-bg-${page.background.kind === "pdf" ? page.background.pdfPageNumber : 0}`}
          />
        )}
      />,
    );

    expect(screen.getAllByTestId(/^pdf-bg-/).length).toBeLessThanOrEqual(3);

    // Jump to page 45: old pages 1..3 must be evicted, only 44..46 remain mounted
    const page45 = sixtyPages[44];
    expect(page45).toBeDefined();
    rerender(
      <NotebookView
        bundleRelPath={canvasEntry.relPath}
        vaultClient={vaultClient}
        pages={sixtyPages}
        activePageId={page45?.id ?? null}
        toolConfig={{
          tool: "pen",
          color: "#111317",
          size: 3,
          opacity: 1,
          smoothing: 0.65,
          eraserMode: "precision",
          highlighterStraightLine: false,
        }}
        onActivePageChange={vi.fn()}
        onUpdatePageStrokes={vi.fn()}
        onUpdatePageTemplate={vi.fn()}
        onAddPageBlock={vi.fn()}
        onUpdatePageBlock={vi.fn()}
        onRemovePageBlock={vi.fn()}
        scrollToPageRequest={page45 ? { pageId: page45.id, nonce: 1 } : null}
        renderPdfBackground={(page) => (
          <div
            data-testid={`pdf-bg-${page.background.kind === "pdf" ? page.background.pdfPageNumber : 0}`}
          />
        )}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("pdf-bg-45")).toBeTruthy();
    });
    expect(screen.queryByTestId("pdf-bg-1")).toBeNull();
    expect(screen.getAllByTestId(/^pdf-bg-/).length).toBeLessThanOrEqual(3);
  });

  it("recovers gracefully from corrupt JSON, missing PDF assets, and render errors without losing unrelated Documents", async () => {
    const vaultClient = new InMemoryVaultClient();
    const settingsClient = new InMemorySettingsClient({
      activeVaultPath: "/vault/recovery",
      theme: "dark",
      inkPresets: {
        colorSwatches: ["#e6e8ec"],
        defaultSmoothing: 0.65,
      },
      shortcuts: {},
      tabletBindings: {},
    });
    const tabletClient = new InMemoryTabletClient([]);

    await vaultClient.openVault("/vault/recovery");
    const healthyDoc = await vaultClient.createDocument({
      parentRelPath: "",
      name: "Healthy Notes",
      kind: "canvas",
    });
    const corruptDoc = await vaultClient.createDocument({
      parentRelPath: "",
      name: "Corrupt Notes",
      kind: "canvas",
    });

    // Simulate corrupt JSON failure for Corrupt Notes only
    const originalLoadDocument = vaultClient.loadDocument.bind(vaultClient);
    vi.spyOn(vaultClient, "loadDocument").mockImplementation(async (bundleRelPath) => {
      if (bundleRelPath === corruptDoc.relPath) {
        throw { code: "SERIALIZE_FAILED", message: "expected value at line 1 column 1" };
      }
      return originalLoadDocument(bundleRelPath);
    });

    render(
      <AppShell
        settingsClient={settingsClient}
        vaultClient={vaultClient}
        tabletClient={tabletClient}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Corrupt Notes")).toBeTruthy();
      expect(screen.getByText("Healthy Notes")).toBeTruthy();
    });

    // Clicking the corrupt Document surfaces a user-friendly toast without crashing
    fireEvent.click(screen.getByText("Corrupt Notes"));
    await waitFor(() => {
      expect(screen.getByText(/corrupted or unreadable JSON/i)).toBeTruthy();
    });

    // Unrelated Healthy Notes opens and works normally
    expect(healthyDoc.kind).toBe("document");
    fireEvent.click(screen.getByText("Healthy Notes"));
    await waitFor(() => {
      if (healthyDoc.kind === "document") {
        expect(useVaultStore.getState().openDocuments[healthyDoc.id]).toBeDefined();
      }
    });

    cleanup();

    // PinnedPdfView with missing PDF asset + corrupt annotation sidecar shows recovery banner without crashing
    // and enters read-only annotation mode so corrupt annotations on disk are never overwritten.
    const saveAnnotationsSpy = vi.spyOn(vaultClient, "savePdfAnnotations");
    vi.spyOn(vaultClient, "resolveAssetUrl").mockRejectedValueOnce({
      code: "NOT_FOUND",
      message: "missing pdf asset",
    });
    vi.spyOn(vaultClient, "loadPdfAnnotations").mockRejectedValueOnce({
      code: "SERIALIZE_FAILED",
      message: "unexpected EOF",
    });

    const { unmount: unmountBrokenPdf } = render(
      <PinnedPdfView
        tabId="pinned-pdf:broken"
        bundleRelPath={healthyDoc.relPath}
        assetId={generateUuidV7()}
        assetRelPath="assets/missing.pdf"
        pageCountHint={1}
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("pinned-pdf-recovery-banner")).toBeTruthy();
    });
    expect(screen.getByTestId("pinned-pdf-recovery-banner").textContent).toMatch(
      /read-only annotation mode/i,
    );
    unmountBrokenPdf();
    expect(saveAnnotationsSpy).not.toHaveBeenCalled();

    cleanup();

    // DocumentErrorBoundary isolates unexpected render exceptions
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onCloseTab = vi.fn();
    function ThrowingDocument(): never {
      throw new Error("Simulated malformed document crash");
    }

    act(() => {
      render(
        <DocumentErrorBoundary documentTitle="Broken Doc" onCloseTab={onCloseTab}>
          <ThrowingDocument />
        </DocumentErrorBoundary>,
      );
    });

    expect(screen.getByRole("alert").textContent).toContain("Unable to display Broken Doc");
    fireEvent.click(screen.getByRole("button", { name: "Close Tab" }));
    expect(onCloseTab).toHaveBeenCalledTimes(1);
    consoleErrorSpy.mockRestore();
  });
});

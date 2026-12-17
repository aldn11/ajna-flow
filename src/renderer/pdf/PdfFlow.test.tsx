import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StubDialogClient } from "../../adapters/tauri/dialogClient";
import { InMemorySettingsClient } from "../../adapters/tauri/settingsClient";
import { InMemoryVaultClient } from "../../adapters/tauri/vaultClient";
import { AppShell } from "../../ui/shell/AppShell";
import { useCanvasHistoryStore } from "../../ui/stores/canvasHistoryStore";
import { useCanvasViewportStore } from "../../ui/stores/canvasViewportStore";
import { useInkToolStore } from "../../ui/stores/inkToolStore";
import { useNotebookHistoryStore } from "../../ui/stores/notebookHistoryStore";
import { useSettingsStore } from "../../ui/stores/settingsStore";
import { useTabsStore } from "../../ui/stores/tabsStore";
import { useToastStore } from "../../ui/stores/toastStore";
import { useVaultStore } from "../../ui/stores/vaultStore";
import { type PdfDocumentHandle, setPdfLoaderOverride } from "./pdfEngine";

function createStubPdfHandle(numPages: number): PdfDocumentHandle {
  return {
    numPages,
    async getPageSpecs() {
      return Array.from({ length: numPages }, (_, idx) => ({
        pageNumber: idx + 1,
        width: 612,
        height: 792,
      }));
    },
    renderPageToCanvas(_pageNumber, canvas, scale) {
      canvas.width = Math.max(1, Math.round(612 * scale));
      canvas.height = Math.max(1, Math.round(792 * scale));
      return {
        promise: Promise.resolve(),
        cancel: () => undefined,
      };
    },
    async destroy() {
      return undefined;
    },
  };
}

describe("T011 PDF.js Engine, Pinned PDF Tabs & Import PDF as Notebook", () => {
  beforeEach(() => {
    setPdfLoaderOverride(async () => createStubPdfHandle(3));
  });

  afterEach(() => {
    setPdfLoaderOverride(null);
    useVaultStore.getState().reset();
    useTabsStore.getState().reset();
    useSettingsStore.getState().reset();
    useToastStore.getState().clearToasts();
    useCanvasHistoryStore.getState().reset();
    useCanvasViewportStore.getState().reset();
    useNotebookHistoryStore.getState().reset();
    useInkToolStore.getState().reset();
  });

  it("drops a PDF onto a Canvas, opens PinnedPdfView in a tab, and saves non-destructive annotations", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient({ activeVaultPath: "/vault" });
    const vaultClient = new InMemoryVaultClient("/vault");
    useVaultStore.getState().setAutoSaveDelayMs(0);

    await vaultClient.createDocument({
      parentRelPath: "",
      name: "Research",
      kind: "canvas",
    });

    render(
      <AppShell
        settingsClient={settingsClient}
        vaultClient={vaultClient}
        dialogClient={new StubDialogClient(null)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Research" })).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Research" }));

    const canvasRoot = await screen.findByLabelText("Infinite Canvas");
    const pdfBytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]); // %PDF-1.7
    const pdfFile = new File([pdfBytes], "quantum-paper.pdf", { type: "application/pdf" });

    fireEvent.drop(canvasRoot, {
      clientX: 300,
      clientY: 220,
      dataTransfer: { files: [pdfFile] },
    });

    await waitFor(() => {
      expect(screen.getByText("quantum-paper.pdf")).toBeInTheDocument();
    });
    expect(screen.getByText("3 pages")).toBeInTheDocument();

    // Open the Pinned PDF in an in-app tab
    await user.click(screen.getByRole("button", { name: "Open quantum-paper.pdf" }));

    await waitFor(() => {
      expect(screen.getByTestId("pinned-pdf-view")).toBeInTheDocument();
    });

    // Tab should show parent Canvas badge
    expect(screen.getByText("Research", { selector: ".tab-parent-badge" })).toBeInTheDocument();

    // Insert a Text Box annotation on Page 1 of the pinned PDF
    await user.click(screen.getByRole("button", { name: "Insert Text Box on Page 1" }));
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Page text block" })).toBeInTheDocument();
    });

    // Verify non-destructive overlay saved to VaultClient
    const canvasDoc = await vaultClient.loadDocument("Research.ajna-canvas");
    expect(canvasDoc.kind).toBe("canvas");
    if (canvasDoc.kind === "canvas") {
      const pdfCard = canvasDoc.cards.find((c) => c.kind === "pdf");
      expect(pdfCard).toBeDefined();
      if (pdfCard && pdfCard.kind === "pdf") {
        await waitFor(async () => {
          const overlay = await vaultClient.loadPdfAnnotations(
            "Research.ajna-canvas",
            pdfCard.assetId,
          );
          expect(overlay.schemaVersion).toBe(1);
          expect(overlay.pages["1"]?.blocks).toHaveLength(1);
        });
      }
    }

    // Undo removes the text block
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(screen.queryByRole("textbox", { name: "Page text block" })).not.toBeInTheDocument();
    });
  });

  it("imports a PDF as a Notebook and allows inserting template Pages between PDF pages", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient({ activeVaultPath: "/vault" });
    const vaultClient = new InMemoryVaultClient("/vault");
    useVaultStore.getState().setAutoSaveDelayMs(0);

    render(
      <AppShell
        settingsClient={settingsClient}
        vaultClient={vaultClient}
        dialogClient={new StubDialogClient(null)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Import PDF as Notebook" })).toBeInTheDocument();
    });

    const pdfInput = screen.getByLabelText("Import PDF as Notebook file") as HTMLInputElement;
    const pdfFile = new File([new Uint8Array([37, 80, 68, 70])], "LinearAlgebra.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(pdfInput, { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(screen.getByText("Pages (3)")).toBeInTheDocument();
    });

    // Insert a lined template page after Page 1 (between PDF pages)
    await user.click(screen.getByRole("button", { name: "Add Page" }));
    await user.click(screen.getByRole("button", { name: "Insert Page" }));

    await waitFor(() => {
      expect(screen.getByText("Pages (4)")).toBeInTheDocument();
    });

    const loaded = await vaultClient.loadDocument("LinearAlgebra.ajna-notebook");
    expect(loaded.kind).toBe("notebook");
    if (loaded.kind === "notebook") {
      expect(loaded.pages).toHaveLength(4);
      expect(loaded.pages[0]?.background.kind).toBe("pdf");
      expect(loaded.pages[1]?.background.kind).toBe("template");
      expect(loaded.pages[2]?.background.kind).toBe("pdf");
      expect(loaded.pages[3]?.background.kind).toBe("pdf");
    }
  });
});

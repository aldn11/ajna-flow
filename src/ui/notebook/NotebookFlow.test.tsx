import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { StubDialogClient } from "../../adapters/tauri/dialogClient";
import { InMemorySettingsClient } from "../../adapters/tauri/settingsClient";
import { InMemoryVaultClient } from "../../adapters/tauri/vaultClient";
import { AppShell } from "../shell/AppShell";
import { useInkToolStore } from "../stores/inkToolStore";
import { useNotebookHistoryStore } from "../stores/notebookHistoryStore";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabsStore } from "../stores/tabsStore";
import { useToastStore } from "../stores/toastStore";
import { useVaultStore } from "../stores/vaultStore";

function createDataTransfer() {
  const store = new Map<string, string>();
  return {
    effectAllowed: "move",
    setData: (type: string, value: string) => store.set(type, value),
    getData: (type: string) => store.get(type) ?? "",
  };
}

describe("T010 Notebook Creation, Covers, Paper Templates & Thumbnail Sidebar", () => {
  afterEach(() => {
    useVaultStore.getState().reset();
    useTabsStore.getState().reset();
    useSettingsStore.getState().reset();
    useToastStore.getState().clearToasts();
    useNotebookHistoryStore.getState().reset();
    useInkToolStore.getState().reset();
  });

  it("creates a Notebook with a custom cover image and mixed Paper Templates via CreateNotebookDialog", async () => {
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
      expect(screen.getByRole("button", { name: "New Notebook" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "New Notebook" }));
    expect(screen.getByRole("dialog", { name: "New Notebook" })).toBeInTheDocument();

    await user.type(screen.getByLabelText("Notebook Title"), "Organic Chemistry");

    // Upload a custom cover image
    const coverInput = screen.getByLabelText("Upload custom Cover image") as HTMLInputElement;
    const coverFile = new File([new Uint8Array([137, 80, 78, 71])], "chem-cover.png", {
      type: "image/png",
    });
    fireEvent.change(coverInput, { target: { files: [coverFile] } });

    // Pick Grid + Landscape + Dark paper
    await user.click(screen.getByRole("button", { name: "Grid" }));
    await user.click(screen.getByRole("button", { name: "Landscape" }));
    await user.click(screen.getByRole("button", { name: "Dark" }));

    await user.click(screen.getByRole("button", { name: "Create Notebook" }));

    await waitFor(() => {
      expect(screen.getByRole("complementary", { name: "Page Thumbnails" })).toBeInTheDocument();
    });

    // Verify persisted Notebook document has custom image cover + initial page
    const loaded = await vaultClient.loadDocument("Organic Chemistry.ajna-notebook");
    expect(loaded.kind).toBe("notebook");
    if (loaded.kind === "notebook") {
      expect(loaded.cover.kind).toBe("image");
      expect(loaded.defaultTemplate).toEqual({
        pattern: "grid",
        size: "a4",
        orientation: "landscape",
        paperColor: "dark",
      });
      expect(loaded.pages).toHaveLength(1);
    }

    // Add a second page with Dotted + Portrait + Cream
    await user.click(screen.getByRole("button", { name: "Add Page" }));
    await user.selectOptions(screen.getByLabelText("Pattern"), "dotted");
    await user.selectOptions(screen.getByLabelText("Orient."), "portrait");
    await user.selectOptions(screen.getByLabelText("Paper"), "cream");
    await user.click(screen.getByRole("button", { name: "Insert Page" }));

    await waitFor(() => {
      expect(screen.getByText("Pages (2)")).toBeInTheDocument();
    });

    // Insert a Text Box on Page 1
    await user.click(screen.getByRole("button", { name: "Insert Text Box on Page 1" }));
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Page text block" })).toBeInTheDocument();
    });

    // Duplicate Page 1 -> 3 pages
    await user.click(screen.getByRole("button", { name: "Duplicate Page 1" }));
    await waitFor(() => {
      expect(screen.getByText("Pages (3)")).toBeInTheDocument();
    });

    // Reorder Page 3 to index 0 via drag-and-drop
    const thumbItems = screen.getAllByRole("listitem");
    const sourceItem = thumbItems[2];
    const targetItem = thumbItems[0];
    expect(sourceItem).toBeDefined();
    expect(targetItem).toBeDefined();
    if (sourceItem && targetItem) {
      const dataTransfer = createDataTransfer();
      fireEvent.dragStart(sourceItem, { dataTransfer });
      fireEvent.dragOver(targetItem, { dataTransfer });
      fireEvent.drop(targetItem, { dataTransfer });
    }

    // Delete Page 2 -> back to 2 pages
    await user.click(screen.getByRole("button", { name: "Delete Page 2" }));
    await waitFor(() => {
      expect(screen.getByText("Pages (2)")).toBeInTheDocument();
    });

    // Undo restores the deleted page (back to 3 pages)
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(screen.getByText("Pages (3)")).toBeInTheDocument();
    });

    // Collapse and re-expand thumbnail sidebar
    await user.click(screen.getByRole("button", { name: "Collapse Page Thumbnails" }));
    expect(screen.getByRole("button", { name: "Expand Page Thumbnails" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Expand Page Thumbnails" }));
    expect(screen.getByRole("complementary", { name: "Page Thumbnails" })).toBeInTheDocument();
  }, 15_000);

  it("commits block drag as a single Undo step, supports per-page size changes, and assigns UUID v7 to fallback pages", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient({ activeVaultPath: "/vault" });
    const vaultClient = new InMemoryVaultClient("/vault");
    useVaultStore.getState().setAutoSaveDelayMs(0);

    // Create an empty Notebook (0 persisted pages) to exercise the fallback initial page path
    const created = await vaultClient.createDocument({
      parentRelPath: "",
      name: "Physics Notes",
      kind: "notebook",
    });
    expect(created.kind).toBe("document");

    render(
      <AppShell
        settingsClient={settingsClient}
        vaultClient={vaultClient}
        dialogClient={new StubDialogClient(null)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Physics Notes" })).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Physics Notes" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Page 1 Page Size")).toBeInTheDocument();
    });

    // Change Page 1 size from A4 to Letter
    await user.selectOptions(screen.getByLabelText("Page 1 Page Size"), "letter");

    // Verify fallback Page id is a UUID v7 (not synthetic "<docId>-page-1") and size persisted
    await waitFor(async () => {
      const saved = await vaultClient.loadDocument("Physics Notes.ajna-notebook");
      expect(saved.kind).toBe("notebook");
      if (saved.kind === "notebook") {
        expect(saved.pages).toHaveLength(1);
        const page = saved.pages[0] as { id: string; background: { template: { size: string } } };
        expect(page.id).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        );
        expect(page.background.template.size).toBe("letter");
      }
    });

    // Insert a Text Box (automatically switches to Select tool & starts editing)
    await user.click(screen.getByRole("button", { name: "Insert Text Box on Page 1" }));
    const textbox = await screen.findByRole("textbox", { name: "Page text block" });
    // Exit edit mode before dragging the block
    fireEvent.blur(textbox);
    const blockEl = textbox.closest(".notebook-text-block") as HTMLElement | null;
    expect(blockEl).not.toBeNull();

    const initialLeft = blockEl?.style.left;
    fireEvent.pointerDown(blockEl as HTMLElement, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 120, clientY: 110 });
    fireEvent.pointerMove(window, { clientX: 140, clientY: 120 });
    fireEvent.pointerMove(window, { clientX: 160, clientY: 130 });
    fireEvent.pointerMove(window, { clientX: 180, clientY: 140 });
    fireEvent.pointerUp(window, { clientX: 180, clientY: 140 });

    await waitFor(() => {
      expect(blockEl?.style.left).not.toBe(initialLeft);
    });

    // A single Undo click must return the block all the way back to its initial position
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(blockEl?.style.left).toBe(initialLeft);
    });
  }, 15_000);
});

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StubDialogClient } from "../../adapters/tauri/dialogClient";
import { InMemorySettingsClient } from "../../adapters/tauri/settingsClient";
import { InMemoryVaultClient } from "../../adapters/tauri/vaultClient";
import { AppShell } from "../shell/AppShell";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabsStore } from "../stores/tabsStore";
import { useToastStore } from "../stores/toastStore";
import { useVaultStore } from "../stores/vaultStore";

function createDataTransfer(initial?: Record<string, string>) {
  const store = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    effectAllowed: "move",
    setData: (type: string, value: string) => {
      store.set(type, value);
    },
    getData: (type: string) => store.get(type) ?? "",
  };
}

describe("T004 Vault Onboarding, Sidebar Tree, Search, Drag-and-Drop & Auto-Save", () => {
  beforeEach(() => {
    useSettingsStore.getState().reset();
    useTabsStore.getState().reset();
    useToastStore.getState().clearToasts();
    useVaultStore.getState().reset();
  });

  it("prompts onboarding on first launch, opens selected Vault, and persists activeVaultPath", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient({ activeVaultPath: null });
    const vaultClient = new InMemoryVaultClient(null);
    const dialogClient = new StubDialogClient("/home/aldn/MyVault");

    const openSpy = vi.spyOn(vaultClient, "openVault");
    const listTreeSpy = vi.spyOn(vaultClient, "listTree");

    render(
      <AppShell
        settingsClient={settingsClient}
        vaultClient={vaultClient}
        dialogClient={dialogClient}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Open Existing Vault/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /Open Existing Vault/i }));

    await waitFor(() => {
      expect(useVaultStore.getState().status).toBe("ready");
    });
    expect(screen.getByRole("searchbox", { name: "Search Vault" })).toBeInTheDocument();
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(listTreeSpy).toHaveBeenCalledTimes(1);

    const persisted = await settingsClient.loadSettings();
    expect(persisted.activeVaultPath).toBe("/home/aldn/MyVault");
  });

  it("defaults Create New Vault to ~/AjnaFlow-Vault and creates it cleanly", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient({ activeVaultPath: null });
    const vaultClient = new InMemoryVaultClient(null);
    const dialogClient = new StubDialogClient(null);

    render(
      <AppShell
        settingsClient={settingsClient}
        vaultClient={vaultClient}
        dialogClient={dialogClient}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Create New Vault/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /Create New Vault/i }));
    expect(screen.getByLabelText("Parent Folder")).toHaveValue("~");
    expect(screen.getByLabelText("Vault Folder Name")).toHaveValue("AjnaFlow-Vault");

    await user.click(screen.getByRole("button", { name: "Create Vault" }));
    await waitFor(() => {
      expect(useVaultStore.getState().status).toBe("ready");
    });
    expect(useVaultStore.getState().activeVaultPath).toBe("~/AjnaFlow-Vault");
  });

  it("supports folder/document creation, quick search filtering, inline rename, delete confirmation, and drag-and-drop move", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient({ activeVaultPath: "/vault" });
    const vaultClient = new InMemoryVaultClient("/vault");
    await vaultClient.createFolder("", "Studies");
    await vaultClient.createDocument({
      parentRelPath: "Studies",
      name: "Physics",
      kind: "canvas",
    });
    await vaultClient.createDocument({
      parentRelPath: "Studies",
      name: "Calculus",
      kind: "notebook",
    });
    await vaultClient.createDocument({
      parentRelPath: "",
      name: "Scratchpad",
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
      expect(screen.getByRole("button", { name: "Studies" })).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Scratchpad" })).toBeInTheDocument();

    // Quick search filters documents while preserving matching parent branch (Studies -> Calculus)
    const searchInput = screen.getByRole("searchbox", { name: "Search Vault" });
    await user.type(searchInput, "Calc");

    expect(screen.getByRole("button", { name: "Studies" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Calculus" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Physics" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Scratchpad" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("button", { name: "Scratchpad" })).toBeInTheDocument();

    // Create a new Folder via toolbar
    await user.click(screen.getByRole("button", { name: "New Folder" }));
    const folderInput = screen.getByLabelText("New Folder name");
    await user.type(folderInput, "Archive{Enter}");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Archive" })).toBeInTheDocument();
    });

    // Drag-and-drop Scratchpad into Archive folder
    const scratchpadRow = screen
      .getByRole("button", { name: "Scratchpad" })
      .closest(".vault-tree-row");
    const archiveRow = screen.getByRole("button", { name: "Archive" }).closest(".vault-tree-row");
    expect(scratchpadRow).not.toBeNull();
    expect(archiveRow).not.toBeNull();

    const dataTransfer = createDataTransfer();
    fireEvent.dragStart(scratchpadRow as Element, { dataTransfer });
    fireEvent.dragOver(archiveRow as Element, { dataTransfer });
    fireEvent.drop(archiveRow as Element, { dataTransfer });

    await waitFor(async () => {
      const tree = await vaultClient.listTree();
      const archive = tree.find((e) => e.kind === "folder" && e.name === "Archive");
      expect(
        archive?.kind === "folder" && archive.children.some((c) => c.name === "Scratchpad"),
      ).toBe(true);
    });

    // Create a new Notebook via NewDocumentDialog -> delegates to CreateNotebookDialog
    await user.click(screen.getByRole("button", { name: "New Document" }));
    expect(screen.getByRole("dialog", { name: "New Document" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Notebook" }));
    expect(screen.getByRole("dialog", { name: "New Notebook" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Notebook Title"), "Chemistry{Enter}");

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /^Chemistry/i })).toBeInTheDocument();
    });

    // Rename Chemistry inline via row menu
    await user.click(screen.getByRole("button", { name: "Actions for Chemistry" }));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const renameInput = screen.getByLabelText("Rename Chemistry");
    await user.clear(renameInput);
    await user.type(renameInput, "Organic Chemistry{Enter}");

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /^Organic Chemistry/i })).toBeInTheDocument();
    });

    // Delete Organic Chemistry with confirmation dialog
    await user.click(screen.getByRole("button", { name: "Actions for Organic Chemistry" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(screen.getByRole("dialog", { name: "Delete confirmation" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(screen.queryByRole("tab", { name: /^Organic Chemistry/i })).not.toBeInTheDocument();
    });
  }, 15000);

  it("debounces auto-save, flushes immediately on tab close and vault switch, and shows error banner on write failure", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient({ activeVaultPath: "/vault-a" });
    const vaultClient = new InMemoryVaultClient("/vault-a");
    const docEntry = await vaultClient.createDocument({
      parentRelPath: "",
      name: "Physics",
      kind: "canvas",
    });
    const saveSpy = vi.spyOn(vaultClient, "saveDocument");

    // Use a short debounce for deterministic fast test without fake-timer conflicts
    useVaultStore.getState().setAutoSaveDelayMs(40);

    render(
      <AppShell
        settingsClient={settingsClient}
        vaultClient={vaultClient}
        dialogClient={new StubDialogClient("/vault-b")}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Physics" })).toBeInTheDocument();
    });

    // Open Physics document in a tab
    await user.click(screen.getByRole("button", { name: "Physics" }));
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /^Physics/i })).toBeInTheDocument();
    });

    const docId = docEntry.kind === "document" ? docEntry.id : "";

    // Mutate document -> triggers debounced auto-save
    act(() => {
      useVaultStore
        .getState()
        .mutateDocument(
          docId,
          (doc) =>
            doc.kind === "canvas" ? { ...doc, viewport: { x: 42, y: 10, zoom: 1.5 } } : doc,
          vaultClient,
        );
    });

    expect(saveSpy).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });

    // Mutate again with long debounce and close tab -> must flush immediately before closing
    useVaultStore.getState().setAutoSaveDelayMs(10_000);
    act(() => {
      useVaultStore
        .getState()
        .mutateDocument(
          docId,
          (doc) => (doc.kind === "canvas" ? { ...doc, viewport: { x: 99, y: 0, zoom: 2 } } : doc),
          vaultClient,
        );
    });

    await user.click(screen.getByRole("button", { name: "Close Physics" }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByRole("tab", { name: /^Physics/i })).not.toBeInTheDocument();

    // Reopen and simulate write failure -> visible save error banner appears
    await user.click(screen.getByRole("button", { name: "Physics" }));
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /^Physics/i })).toBeInTheDocument();
    });

    saveSpy.mockRejectedValueOnce({ code: "IO_ERROR", message: "Disk full" });
    useVaultStore.getState().setAutoSaveDelayMs(20);
    act(() => {
      useVaultStore
        .getState()
        .mutateDocument(
          docId,
          (doc) => (doc.kind === "canvas" ? { ...doc, viewport: { x: 1, y: 2, zoom: 1 } } : doc),
          vaultClient,
        );
    });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Disk full/i);
    });

    // Closing tab while flush fails keeps the tab, openDocument, and error banner intact
    saveSpy.mockRejectedValueOnce({ code: "IO_ERROR", message: "Still full" });
    await user.click(screen.getByRole("button", { name: "Close Physics" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Still full/i);
    });
    expect(screen.getByRole("tab", { name: /^Physics/i })).toBeInTheDocument();
    expect(useVaultStore.getState().openDocuments[docId]?.dirty).toBe(true);

    // Switching Vault while flush fails aborts the switch and preserves the active Vault
    saveSpy.mockRejectedValueOnce({ code: "IO_ERROR", message: "Switch blocked" });
    await user.click(screen.getByRole("button", { name: "Open Settings" }));
    await user.click(screen.getByRole("button", { name: "Vault" }));
    await user.click(screen.getByRole("button", { name: "Switch Vault..." }));
    await waitFor(() => {
      expect(screen.getByText(/Switch blocked/i)).toBeInTheDocument();
    });
    expect(useVaultStore.getState().activeVaultPath).toBe("/vault-a");
    expect(useVaultStore.getState().openDocuments[docId]?.dirty).toBe(true);

    // Once save succeeds, Switch Vault flushes pending saves and closes previous tabs cleanly
    await user.click(screen.getByRole("button", { name: "Switch Vault..." }));

    await waitFor(() => {
      expect(useVaultStore.getState().activeVaultPath).toBe("/vault-b");
    });
    expect(useTabsStore.getState().tabs).toHaveLength(0);
  });
});

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { InMemorySettingsClient } from "../../adapters/tauri/settingsClient";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabsStore } from "../stores/tabsStore";
import { useToastStore } from "../stores/toastStore";
import { useVaultStore } from "../stores/vaultStore";
import { AppShell } from "./AppShell";

describe("AppShell layout, sidebar, and multi-tab bar", () => {
  beforeEach(() => {
    useSettingsStore.getState().reset();
    useTabsStore.getState().reset();
    useToastStore.getState().clearToasts();
    useVaultStore.getState().reset();
  });

  it("toggles left sidebar via header button and Ctrl+B", async () => {
    const user = userEvent.setup();
    const client = new InMemorySettingsClient();
    render(<AppShell settingsClient={client} />);

    expect(screen.getByRole("complementary", { name: "Vault Explorer" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Collapse Sidebar" }));
    expect(screen.queryByRole("complementary", { name: "Vault Explorer" })).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(screen.getByRole("complementary", { name: "Vault Explorer" })).toBeInTheDocument();
  });

  it("supports switching tabs with Ctrl+Tab, closing with Ctrl+W and middle-click, and shows save indicators", async () => {
    const client = new InMemorySettingsClient();
    const tabsStore = useTabsStore.getState();

    tabsStore.openTab({
      id: "physics",
      kind: "canvas",
      title: "Physics",
      documentPath: "Physics.ajna-canvas",
    });
    tabsStore.openTab({
      id: "calculus",
      kind: "notebook",
      title: "Calculus",
      documentPath: "Calculus.ajna-notebook",
    });
    tabsStore.openTab({
      id: "pdf-1",
      kind: "pinned-pdf",
      title: "paper.pdf",
      documentPath: "Physics.ajna-canvas/assets/paper.pdf",
      parentCanvasTitle: "Physics",
    });

    tabsStore.setTabSaveStatus("physics", "saving");
    tabsStore.setTabSaveStatus("calculus", "error", "Permission denied");

    render(<AppShell settingsClient={client} />);

    await waitFor(() => {
      expect(useSettingsStore.getState().hydrated).toBe(true);
    });

    expect(screen.getByLabelText("Saving changes")).toBeInTheDocument();
    expect(screen.getByLabelText("Save failed")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^paper\.pdf/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Ctrl+Tab cycles from paper.pdf -> Physics
    fireEvent.keyDown(window, { key: "Tab", ctrlKey: true });
    expect(screen.getByRole("tab", { name: /^Physics/i })).toHaveAttribute("aria-selected", "true");

    // Ctrl+W closes active tab (Physics)
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });
    expect(screen.queryByRole("tab", { name: /^Physics/i })).not.toBeInTheDocument();

    // Middle-click closes Calculus tab
    const calculusTab = screen.getByRole("tab", { name: /^Calculus/i });
    fireEvent.mouseDown(calculusTab, { button: 1 });
    expect(screen.queryByRole("tab", { name: /^Calculus/i })).not.toBeInTheDocument();
  });

  it("suppresses global shell shortcuts while SettingsModal is open", async () => {
    const user = userEvent.setup();
    const client = new InMemorySettingsClient();
    const tabsStore = useTabsStore.getState();

    tabsStore.openTab({
      id: "physics",
      kind: "canvas",
      title: "Physics",
      documentPath: "Physics.ajna-canvas",
    });
    tabsStore.openTab({
      id: "calculus",
      kind: "notebook",
      title: "Calculus",
      documentPath: "Calculus.ajna-notebook",
    });

    render(<AppShell settingsClient={client} />);

    await waitFor(() => {
      expect(useSettingsStore.getState().hydrated).toBe(true);
    });

    await user.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    fireEvent.keyDown(window, { key: "Tab", ctrlKey: true });
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });

    expect(screen.getByRole("complementary", { name: "Vault Explorer" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^Calculus/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: /^Physics/i })).toBeInTheDocument();

    // Closing SettingsModal restores global shell shortcuts
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(screen.queryByRole("complementary", { name: "Vault Explorer" })).not.toBeInTheDocument();
  });

  it("scales UI zoom on Ctrl+Shift+=, Ctrl+Shift+-, and resets on Ctrl+Shift+0 without hijacking Ctrl+= or Settings", async () => {
    try {
      window.localStorage?.removeItem?.("ajna-flow-ui-zoom");
    } catch {
      // Ignore in Node environments without Web Storage
    }
    const user = userEvent.setup();
    const client = new InMemorySettingsClient();
    render(<AppShell settingsClient={client} />);

    await waitFor(() => {
      expect(document.documentElement.dataset["uiZoom"]).toBe("1");
    });

    // Plain Ctrl+= is reserved for Canvas zoom and must not change UI zoom
    fireEvent.keyDown(window, { key: "=", ctrlKey: true });
    expect(document.documentElement.dataset["uiZoom"]).toBe("1");

    fireEvent.keyDown(window, { key: "+", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(document.documentElement.dataset["uiZoom"]).toBe("1.1");
    });

    fireEvent.keyDown(window, { key: "_", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "_", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(document.documentElement.dataset["uiZoom"]).toBe("0.9");
    });

    // While SettingsModal is open, UI zoom shortcuts are suppressed
    await user.click(screen.getByRole("button", { name: "Open Settings" }));
    fireEvent.keyDown(window, { key: "+", ctrlKey: true, shiftKey: true });
    expect(document.documentElement.dataset["uiZoom"]).toBe("0.9");
    fireEvent.keyDown(window, { key: "Escape" });

    fireEvent.keyDown(window, { key: ")", code: "Digit0", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(document.documentElement.dataset["uiZoom"]).toBe("1");
    });
  });
});

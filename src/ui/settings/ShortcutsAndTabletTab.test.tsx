import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemorySettingsClient } from "../../adapters/tauri/settingsClient";
import { InMemoryTabletClient, type TabletProfile } from "../../adapters/tauri/tabletClient";
import { useRegisterShortcutHandlers } from "../../renderer/input/useShortcutDispatcher";
import { useInkToolStore } from "../stores/inkToolStore";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabletStore } from "../stores/tabletStore";
import { useToastStore } from "../stores/toastStore";
import { ShortcutsAndTabletTab } from "./ShortcutsAndTabletTab";

const WACOM_INTUOS_S: TabletProfile = {
  deviceId: "056a:0374",
  name: "Wacom Intuos S",
  vendor: "Wacom",
  stylusName: "Wacom Pen 4K",
  stylusButtonCount: 2,
  padButtonCount: 4,
  supportsPressure: true,
  supportsTilt: false,
  detectedVia: "libwacom",
};

function ShortcutHarness({ onUndo, onRedo }: { onUndo: () => void; onRedo: () => void }) {
  useRegisterShortcutHandlers({ undo: onUndo, redo: onRedo }, true);
  return (
    <div>
      <input aria-label="Search Vault" />
      <div data-testid="canvas-surface" />
    </div>
  );
}

describe("ShortcutsAndTabletTab and useShortcutDispatcher", () => {
  beforeEach(() => {
    useSettingsStore.getState().reset();
    useTabletStore.getState().reset();
    useInkToolStore.getState().reset();
    useToastStore.getState().clearToasts();
  });

  it("records custom keyboard shortcuts, warns on duplicate bindings, and persists via SettingsClient", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient();
    const tabletClient = new InMemoryTabletClient([WACOM_INTUOS_S]);
    await useSettingsStore.getState().hydrate(settingsClient);
    await useTabletStore.getState().detect(tabletClient);

    render(<ShortcutsAndTabletTab settingsClient={settingsClient} tabletClient={tabletClient} />);

    // Rebind Pen from "P" to "E" (which conflicts with Eraser)
    const penShortcutBtn = screen.getByRole("button", { name: "Shortcut for Pen" });
    await user.click(penShortcutBtn);
    expect(penShortcutBtn).toHaveTextContent("Press keys...");

    fireEvent.keyDown(window, { key: "e" });

    await waitFor(() => {
      expect(penShortcutBtn).toHaveTextContent("E");
    });

    // Duplicate conflict badge appears
    expect(screen.getByText(/Conflicts with Eraser/)).toBeInTheDocument();
    expect(screen.getByText(/Conflicts with Pen/)).toBeInTheDocument();

    const saved = await settingsClient.loadSettings();
    expect(saved.shortcuts["tool.pen"]).toBe("E");
  });

  it("captures stylus buttons interactively and binds both Actions and recorded Shortcut chords per TabletProfile.deviceId", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient();
    const tabletClient = new InMemoryTabletClient([WACOM_INTUOS_S]);
    await useSettingsStore.getState().hydrate(settingsClient);
    await useTabletStore.getState().detect(tabletClient);

    render(<ShortcutsAndTabletTab settingsClient={settingsClient} tabletClient={tabletClient} />);

    // 1. Bind Stylus Button 1 to recorded keyboard shortcut Ctrl+Z
    const btn1Mode = screen.getByLabelText("Stylus Button 1 binding type");
    await user.selectOptions(btn1Mode, "shortcut");

    const btn1Chord = screen.getByRole("button", { name: "Stylus Button 1 shortcut chord" });
    await user.click(btn1Chord);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });

    await waitFor(() => {
      expect(btn1Chord).toHaveTextContent("Ctrl+Z");
    });

    // 2. Bind Stylus Button 2 to Hold to Erase (Momentary)
    const btn2Action = screen.getByLabelText("Stylus Button 2 action");
    await user.selectOptions(btn2Action, "tool.eraser.hold");

    // 3. Interactive capture: click "Press stylus button to bind" and fire pen pointerdown button=3
    const captureBtn = screen.getByRole("button", { name: "Press stylus button to bind" });
    await user.click(captureBtn);
    expect(captureBtn).toHaveAttribute("aria-pressed", "true");

    const pointerDown = new Event("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperty(pointerDown, "pointerType", { value: "pen" });
    Object.defineProperty(pointerDown, "button", { value: 3 });
    window.dispatchEvent(pointerDown);

    await waitFor(() => {
      expect(screen.getByText(/Captured button signal:/)).toBeInTheDocument();
      expect(screen.getAllByText("stylus:button:3").length).toBeGreaterThanOrEqual(2);
    });

    const persisted = await settingsClient.loadSettings();
    expect(persisted.tabletBindings["056a:0374"]?.["stylus:button:2"]).toEqual({
      kind: "shortcut",
      chord: "Ctrl+Z",
    });
    expect(persisted.tabletBindings["056a:0374"]?.["stylus:button:5"]).toEqual({
      kind: "action",
      actionId: "tool.eraser.hold",
    });
  });

  it("dispatches stylus button bindings (Undo via Ctrl+Z and momentary Hold-to-Erase) and suppresses single-key shortcuts inside inputs", async () => {
    const onUndo = vi.fn();
    const onRedo = vi.fn();

    const settingsClient = new InMemorySettingsClient({
      tabletBindings: {
        "056a:0374": {
          "stylus:button:2": { kind: "shortcut", chord: "Ctrl+Z" },
          "stylus:button:5": { kind: "action", actionId: "tool.eraser.hold" },
        },
      },
    });
    const tabletClient = new InMemoryTabletClient([WACOM_INTUOS_S]);
    await useSettingsStore.getState().hydrate(settingsClient);
    await useTabletStore.getState().detect(tabletClient);
    useInkToolStore.getState().setActiveTool("pen");

    render(<ShortcutHarness onUndo={onUndo} onRedo={onRedo} />);

    // Single-key shortcut while focused inside an input must NOT switch tool
    const searchInput = screen.getByLabelText("Search Vault");
    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: "e" });
    expect(useInkToolStore.getState().activeTool).toBe("pen");

    // Single-key shortcut outside input switches tool
    fireEvent.keyDown(window, { key: "l" });
    expect(useInkToolStore.getState().activeTool).toBe("laser");

    // Switch back to pen, then press Stylus Button 1 (button 2 -> Ctrl+Z -> Undo)
    useInkToolStore.getState().setActiveTool("pen");
    const btn1Down = new Event("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperty(btn1Down, "pointerType", { value: "pen" });
    Object.defineProperty(btn1Down, "button", { value: 2 });
    window.dispatchEvent(btn1Down);
    expect(onUndo).toHaveBeenCalledTimes(1);

    // Hold Stylus Button 2 (button 5 -> tool.eraser.hold), then release -> restores Pen!
    const btn2Down = new Event("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperty(btn2Down, "pointerType", { value: "pen" });
    Object.defineProperty(btn2Down, "button", { value: 5 });
    window.dispatchEvent(btn2Down);
    expect(useInkToolStore.getState().activeTool).toBe("eraser");

    const btn2Up = new Event("pointerup", { bubbles: true, cancelable: true });
    Object.defineProperty(btn2Up, "pointerType", { value: "pen" });
    Object.defineProperty(btn2Up, "button", { value: 5 });
    window.dispatchEvent(btn2Up);
    expect(useInkToolStore.getState().activeTool).toBe("pen");

    // Hover/mid-stroke stylus side button via pointermove buttons bitmask (bit 32 = button 5)
    const hoverPress = new Event("pointermove", { bubbles: true, cancelable: true });
    Object.defineProperty(hoverPress, "pointerType", { value: "pen" });
    Object.defineProperty(hoverPress, "button", { value: -1 });
    Object.defineProperty(hoverPress, "buttons", { value: 32 });
    window.dispatchEvent(hoverPress);
    expect(useInkToolStore.getState().activeTool).toBe("eraser");

    const hoverRelease = new Event("pointermove", { bubbles: true, cancelable: true });
    Object.defineProperty(hoverRelease, "pointerType", { value: "pen" });
    Object.defineProperty(hoverRelease, "button", { value: -1 });
    Object.defineProperty(hoverRelease, "buttons", { value: 0 });
    window.dispatchEvent(hoverRelease);
    expect(useInkToolStore.getState().activeTool).toBe("pen");

    // Pan tool (H) activates panMode, switching back to Pen (P) clears panMode
    fireEvent.keyDown(window, { key: "h" });
    expect(useInkToolStore.getState().panMode).toBe(true);
    fireEvent.keyDown(window, { key: "p" });
    expect(useInkToolStore.getState().panMode).toBe(false);
    expect(useInkToolStore.getState().activeTool).toBe("pen");

    // Momentary Hold-to-Pan (Space) activates panMode while held and restores Pen on release
    fireEvent.keyDown(window, { key: " " });
    expect(useInkToolStore.getState().panMode).toBe(true);
    expect(useInkToolStore.getState().activeTool).toBe("pen");
    fireEvent.keyUp(window, { key: " " });
    expect(useInkToolStore.getState().panMode).toBe(false);
    expect(useInkToolStore.getState().activeTool).toBe("pen");
  });

  it("ignores mouse buttons during stylus capture, supports pointermove bitmask capture, and hides dead pad slots", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient();
    const tabletClient = new InMemoryTabletClient([WACOM_INTUOS_S]);
    await useSettingsStore.getState().hydrate(settingsClient);
    await useTabletStore.getState().detect(tabletClient);

    render(<ShortcutsAndTabletTab settingsClient={settingsClient} tabletClient={tabletClient} />);

    // Dead pad:button:0 rows are not rendered; note explains pad express-key mapping
    expect(screen.queryByText("pad:button:0")).not.toBeInTheDocument();
    expect(screen.getByText(/Tablet pad express-keys/i)).toBeInTheDocument();

    const captureBtn = screen.getByRole("button", { name: "Press stylus button to bind" });
    await user.click(captureBtn);
    expect(captureBtn).toHaveAttribute("aria-pressed", "true");

    // Mouse right-click must NOT be captured as a stylus button
    const mouseRight = new Event("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperty(mouseRight, "pointerType", { value: "mouse" });
    Object.defineProperty(mouseRight, "button", { value: 2 });
    window.dispatchEvent(mouseRight);
    expect(captureBtn).toHaveAttribute("aria-pressed", "true");

    // Pen pointermove with buttons=32 (side button 2 while hovering) IS captured
    const penHoverBit = new Event("pointermove", { bubbles: true, cancelable: true });
    Object.defineProperty(penHoverBit, "pointerType", { value: "pen" });
    Object.defineProperty(penHoverBit, "button", { value: -1 });
    Object.defineProperty(penHoverBit, "buttons", { value: 32 });
    window.dispatchEvent(penHoverBit);

    await waitFor(() => {
      expect(screen.getByText(/Captured button signal:/)).toBeInTheDocument();
      expect(captureBtn).toHaveAttribute("aria-pressed", "false");
    });
  });

  it("maps Linux stylus:button:1 to Stylus Button 2 (stylus:button:5) and fires one-shot edit.undo repeatedly without release", async () => {
    const settingsClient = new InMemorySettingsClient({
      tabletBindings: {
        [WACOM_INTUOS_S.deviceId]: {
          "stylus:button:5": { kind: "action", actionId: "edit.undo" },
        },
      },
    });
    const tabletClient = new InMemoryTabletClient([WACOM_INTUOS_S]);
    await useSettingsStore.getState().hydrate(settingsClient);
    await useTabletStore.getState().detect(tabletClient);

    const onUndo = vi.fn();
    render(<ShortcutHarness onUndo={onUndo} onRedo={vi.fn()} />);

    // First press of stylus button 1 (Linux BTN_STYLUS -> W3C button 1)
    const press1 = new Event("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperty(press1, "pointerType", { value: "pen" });
    Object.defineProperty(press1, "button", { value: 1 });
    window.dispatchEvent(press1);
    expect(onUndo).toHaveBeenCalledTimes(1);

    // Wait past 40ms dedupe window and press again WITHOUT dispatching pointerup
    await new Promise((resolve) => setTimeout(resolve, 50));
    const press2 = new Event("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperty(press2, "pointerType", { value: "pen" });
    Object.defineProperty(press2, "button", { value: 1 });
    window.dispatchEvent(press2);
    expect(onUndo).toHaveBeenCalledTimes(2);
  });
});

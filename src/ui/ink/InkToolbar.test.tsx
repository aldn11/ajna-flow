import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemorySettingsClient } from "../../adapters/tauri/settingsClient";
import { useInkToolStore } from "../stores/inkToolStore";
import { useSettingsStore } from "../stores/settingsStore";
import { InkToolbar } from "./InkToolbar";

describe("InkToolbar", () => {
  beforeEach(() => {
    useInkToolStore.getState().reset();
    useSettingsStore.getState().reset();
  });

  it("selects color swatches and customizes the active swatch slot for any drawing tool including Pencil", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient();
    await useSettingsStore.getState().hydrate(settingsClient);

    render(
      <InkToolbar
        canUndo={false}
        canRedo={false}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        settingsClient={settingsClient}
      />,
    );

    // Switch to Pencil (default color #d1d5db does not match any default swatch)
    await user.click(screen.getByRole("button", { name: "Pencil" }));
    expect(useInkToolStore.getState().activeTool).toBe("pencil");

    // Pick swatch 2, then customize it with the color picker
    await user.click(screen.getByRole("button", { name: "Color swatch 2" }));
    const colorInput = screen.getByLabelText("Custom ink color");
    fireEvent.change(colorInput, { target: { value: "#123456" } });

    expect(useInkToolStore.getState().toolSettings.pencil.color).toBe("#123456");
    expect(useInkToolStore.getState().colorSwatches[1]).toBe("#123456");

    await waitFor(async () => {
      const saved = await settingsClient.loadSettings();
      expect(saved.inkPresets.colorSwatches[1]).toBe("#123456");
    });

    // Customize swatch slot even when Pencil has a non-swatch color
    act(() => {
      useInkToolStore.getState().setColor("#d1d5db");
      useInkToolStore.getState().setActiveSwatchIndex(3);
    });
    fireEvent.change(colorInput, { target: { value: "#abcdef" } });

    expect(useInkToolStore.getState().colorSwatches[3]).toBe("#abcdef");
  });

  it("updates size presets, size/opacity/smoothing sliders without snapping Pencil/Highlighter smoothing back", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient();
    await useSettingsStore.getState().hydrate(settingsClient);

    render(
      <InkToolbar
        canUndo={false}
        canRedo={false}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        settingsClient={settingsClient}
      />,
    );

    // Pen size preset and size slider
    await user.click(screen.getByRole("button", { name: "Size preset 8px" }));
    expect(useInkToolStore.getState().toolSettings.pen.size).toBe(8);

    fireEvent.change(screen.getByLabelText("Stroke size"), { target: { value: "12" } });
    expect(useInkToolStore.getState().toolSettings.pen.size).toBe(12);

    // Opacity slider
    fireEvent.change(screen.getByLabelText("Stroke opacity"), { target: { value: "0.75" } });
    expect(useInkToolStore.getState().toolSettings.pen.opacity).toBe(0.75);

    // Switch to Pencil and change smoothing slider -> must stay at 0.25 and persist
    await user.click(screen.getByRole("button", { name: "Pencil" }));
    fireEvent.change(screen.getByLabelText("Stroke smoothing"), { target: { value: "0.25" } });

    expect(useInkToolStore.getState().toolSettings.pencil.smoothing).toBe(0.25);
    // Pen smoothing remains independent
    expect(useInkToolStore.getState().toolSettings.pen.smoothing).toBe(0.65);

    await waitFor(async () => {
      const saved = await settingsClient.loadSettings();
      expect(saved.inkPresets.defaultSmoothing).toBe(0.25);
    });
    expect(useInkToolStore.getState().toolSettings.pencil.smoothing).toBe(0.25);
  });

  it("toggles Eraser mode (Precision default -> Whole Stroke), Highlighter Straight Line, and Undo/Redo buttons", async () => {
    const user = userEvent.setup();
    const onUndo = vi.fn();
    const onRedo = vi.fn();

    render(<InkToolbar canUndo={true} canRedo={true} onUndo={onUndo} onRedo={onRedo} />);

    // Eraser mode toggle
    await user.click(screen.getByRole("button", { name: "Eraser" }));
    const precisionBtn = screen.getByRole("button", { name: "Precision" });
    const wholeStrokeBtn = screen.getByRole("button", { name: "Whole Stroke" });
    expect(precisionBtn).toHaveAttribute("aria-pressed", "true");
    expect(wholeStrokeBtn).toHaveAttribute("aria-pressed", "false");

    await user.click(wholeStrokeBtn);
    expect(useInkToolStore.getState().eraserMode).toBe("stroke");
    expect(wholeStrokeBtn).toHaveAttribute("aria-pressed", "true");

    // Highlighter Straight Line toggle
    await user.click(screen.getByRole("button", { name: "Highlighter" }));
    const straightLineBtn = screen.getByRole("button", { name: "Straight Line" });
    expect(straightLineBtn).toHaveAttribute("aria-pressed", "false");

    await user.click(straightLineBtn);
    expect(useInkToolStore.getState().highlighterStraightLine).toBe(true);
    expect(straightLineBtn).toHaveAttribute("aria-pressed", "true");

    // Undo / Redo callbacks
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await user.click(screen.getByRole("button", { name: "Redo" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onRedo).toHaveBeenCalledTimes(1);
  });
});

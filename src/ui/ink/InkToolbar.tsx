import { useCallback } from "react";
import {
  Eraser,
  Highlighter,
  Lasso,
  Minus,
  MousePointer2,
  PenTool,
  Pencil,
  Redo2,
  Sparkles,
  Undo2,
} from "lucide-react";
import { type SettingsClient } from "../../adapters/tauri/settingsClient";
import { type InkToolKind } from "../../domain";
import { isConfigurableInkTool, useInkToolStore } from "../stores/inkToolStore";
import { useSettingsStore } from "../stores/settingsStore";

export interface InkToolbarProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  settingsClient?: SettingsClient;
}

const TOOL_ITEMS: readonly {
  kind: InkToolKind;
  label: string;
  Icon: typeof PenTool;
}[] = [
  { kind: "select", label: "Select", Icon: MousePointer2 },
  { kind: "pen", label: "Pen", Icon: PenTool },
  { kind: "pencil", label: "Pencil", Icon: Pencil },
  { kind: "highlighter", label: "Highlighter", Icon: Highlighter },
  { kind: "eraser", label: "Eraser", Icon: Eraser },
  { kind: "laser", label: "Laser", Icon: Sparkles },
  { kind: "lasso", label: "Lasso", Icon: Lasso },
];

export function InkToolbar({ canUndo, canRedo, onUndo, onRedo, settingsClient }: InkToolbarProps) {
  const activeTool = useInkToolStore((s) => s.activeTool);
  const eraserMode = useInkToolStore((s) => s.eraserMode);
  const highlighterStraightLine = useInkToolStore((s) => s.highlighterStraightLine);
  const colorSwatches = useInkToolStore((s) => s.colorSwatches);
  const activeSwatchIndex = useInkToolStore((s) => s.activeSwatchIndex);
  const toolSettings = useInkToolStore((s) => s.toolSettings);

  const setActiveTool = useInkToolStore((s) => s.setActiveTool);
  const setEraserMode = useInkToolStore((s) => s.setEraserMode);
  const setHighlighterStraightLine = useInkToolStore((s) => s.setHighlighterStraightLine);
  const setColor = useInkToolStore((s) => s.setColor);
  const setSize = useInkToolStore((s) => s.setSize);
  const setOpacity = useInkToolStore((s) => s.setOpacity);
  const setSmoothing = useInkToolStore((s) => s.setSmoothing);
  const setActiveSwatchIndex = useInkToolStore((s) => s.setActiveSwatchIndex);
  const setColorSwatch = useInkToolStore((s) => s.setColorSwatch);
  const toInkPresets = useInkToolStore((s) => s.toInkPresets);

  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const persistPresets = useCallback(() => {
    if (!settingsClient) return;
    void updateSettings({ inkPresets: toInkPresets() }, settingsClient).catch(() => {
      // Non-fatal: presets remain active in memory even if disk write fails.
    });
  }, [settingsClient, toInkPresets, updateSettings]);

  const activeSettings = isConfigurableInkTool(activeTool)
    ? toolSettings[activeTool]
    : toolSettings.pen;

  const showColor =
    activeTool === "pen" ||
    activeTool === "pencil" ||
    activeTool === "highlighter" ||
    activeTool === "laser";
  const showSize = isConfigurableInkTool(activeTool);
  const showOpacity =
    activeTool === "pen" || activeTool === "pencil" || activeTool === "highlighter";
  const showSmoothing =
    activeTool === "pen" || activeTool === "pencil" || activeTool === "highlighter";

  return (
    <div className="ink-toolbar" role="toolbar" aria-label="Ink Toolbar">
      <div className="ink-toolbar-group" role="group" aria-label="Ink Tools">
        {TOOL_ITEMS.map(({ kind, label, Icon }) => (
          <button
            key={kind}
            type="button"
            className="ink-tool-button"
            aria-label={label}
            aria-pressed={activeTool === kind}
            title={label}
            onClick={() => setActiveTool(kind)}
          >
            <Icon size={16} aria-hidden="true" />
          </button>
        ))}
      </div>

      <span className="ink-toolbar-divider" aria-hidden="true" />

      {showColor && (
        <div className="ink-toolbar-group" role="group" aria-label="Color Swatches">
          {colorSwatches.map((swatch, index) => (
            <button
              key={`swatch-${index}`}
              type="button"
              className="ink-color-swatch"
              aria-label={`Color swatch ${index + 1}`}
              aria-pressed={activeSettings.color.toLowerCase() === swatch.toLowerCase()}
              style={{ backgroundColor: swatch }}
              onClick={() => {
                setActiveSwatchIndex(index);
                setColor(swatch);
              }}
            />
          ))}
          <label
            className="ink-color-picker-label"
            title={`Customize color swatch ${activeSwatchIndex + 1}`}
          >
            <input
              type="color"
              className="ink-color-picker"
              aria-label="Custom ink color"
              value={activeSettings.color}
              onChange={(event) => {
                const nextColor = event.target.value;
                const matchingIdx = colorSwatches.findIndex(
                  (c) => c.toLowerCase() === activeSettings.color.toLowerCase(),
                );
                const targetIdx = matchingIdx >= 0 ? matchingIdx : activeSwatchIndex;
                setColor(nextColor);
                setColorSwatch(targetIdx, nextColor);
                persistPresets();
              }}
            />
          </label>
        </div>
      )}

      {showSize && (
        <div className="ink-toolbar-group" role="group" aria-label="Size Controls">
          {activeSettings.sizePresets.map((preset, index) => (
            <button
              key={`size-preset-${index}`}
              type="button"
              className="ink-size-preset"
              aria-label={`Size preset ${preset}px`}
              aria-pressed={Math.abs(activeSettings.size - preset) < 0.5}
              onClick={() => setSize(preset)}
            >
              <span
                className="ink-size-dot"
                style={{
                  width: `${Math.min(14, Math.max(4, preset * 0.45))}px`,
                  height: `${Math.min(14, Math.max(4, preset * 0.45))}px`,
                }}
              />
            </button>
          ))}
          <label className="ink-slider-label">
            <span>Size</span>
            <input
              type="range"
              aria-label="Stroke size"
              min={1}
              max={64}
              step={1}
              value={activeSettings.size}
              onChange={(event) => setSize(Number(event.target.value))}
            />
            <span className="ink-slider-value">{activeSettings.size}</span>
          </label>
        </div>
      )}

      {showOpacity && (
        <label className="ink-slider-label">
          <span>Opacity</span>
          <input
            type="range"
            aria-label="Stroke opacity"
            min={0.05}
            max={1}
            step={0.05}
            value={activeSettings.opacity}
            onChange={(event) => setOpacity(Number(event.target.value))}
          />
          <span className="ink-slider-value">{Math.round(activeSettings.opacity * 100)}%</span>
        </label>
      )}

      {showSmoothing && (
        <label className="ink-slider-label">
          <span>Smooth</span>
          <input
            type="range"
            aria-label="Stroke smoothing"
            min={0}
            max={1}
            step={0.05}
            value={activeSettings.smoothing}
            onChange={(event) => {
              setSmoothing(Number(event.target.value));
              persistPresets();
            }}
          />
          <span className="ink-slider-value">{Math.round(activeSettings.smoothing * 100)}%</span>
        </label>
      )}

      {activeTool === "eraser" && (
        <div className="ink-toolbar-group" role="group" aria-label="Eraser Mode">
          <button
            type="button"
            className="ink-mode-chip"
            aria-pressed={eraserMode === "precision"}
            onClick={() => setEraserMode("precision")}
          >
            Precision
          </button>
          <button
            type="button"
            className="ink-mode-chip"
            aria-pressed={eraserMode === "stroke"}
            onClick={() => setEraserMode("stroke")}
          >
            Whole Stroke
          </button>
        </div>
      )}

      {activeTool === "highlighter" && (
        <button
          type="button"
          className="ink-mode-chip"
          aria-pressed={highlighterStraightLine}
          title="Straight Line Mode (or hold Shift)"
          onClick={() => setHighlighterStraightLine(!highlighterStraightLine)}
        >
          <Minus size={14} aria-hidden="true" />
          <span>Straight Line</span>
        </button>
      )}

      <span className="ink-toolbar-divider" aria-hidden="true" />

      <div className="ink-toolbar-group" role="group" aria-label="History Actions">
        <button
          type="button"
          className="ink-tool-button"
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          disabled={!canUndo}
          onClick={onUndo}
        >
          <Undo2 size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="ink-tool-button"
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          disabled={!canRedo}
          onClick={onRedo}
        >
          <Redo2 size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

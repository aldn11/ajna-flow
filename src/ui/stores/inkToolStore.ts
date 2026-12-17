import { create } from "zustand";
import {
  DEFAULT_COLOR_SWATCHES,
  DEFAULT_HIGHLIGHTER_OPACITY,
  DEFAULT_SMOOTHING,
  type EraserMode,
  type InkPresets,
  type InkToolConfig,
  type InkToolKind,
  clamp,
  isDrawingToolKind,
} from "../../domain";

export type ConfigurableInkTool = "pen" | "pencil" | "highlighter" | "eraser" | "laser";

export interface PerToolSettings {
  color: string;
  size: number;
  opacity: number;
  smoothing: number;
  sizePresets: [number, number, number];
}

export type ToolSettingsMap = Record<ConfigurableInkTool, PerToolSettings>;

export interface InkToolState {
  activeTool: InkToolKind;
  panMode: boolean;
  eraserMode: EraserMode;
  highlighterStraightLine: boolean;
  colorSwatches: string[];
  activeSwatchIndex: number;
  toolSettings: ToolSettingsMap;
  setActiveTool: (tool: InkToolKind) => void;
  setPanMode: (enabled: boolean) => void;
  setEraserMode: (mode: EraserMode) => void;
  setHighlighterStraightLine: (enabled: boolean) => void;
  setColor: (color: string) => void;
  setSize: (size: number) => void;
  setOpacity: (opacity: number) => void;
  setSmoothing: (smoothing: number) => void;
  setActiveSwatchIndex: (index: number) => void;
  setColorSwatch: (index: number, color: string) => void;
  syncFromAppSettings: (presets: InkPresets) => void;
  toInkPresets: () => InkPresets;
  getActiveConfig: () => InkToolConfig;
  reset: () => void;
}

export function isConfigurableInkTool(tool: InkToolKind): tool is ConfigurableInkTool {
  return (
    tool === "pen" ||
    tool === "pencil" ||
    tool === "highlighter" ||
    tool === "eraser" ||
    tool === "laser"
  );
}

export function buildActiveToolConfig(
  activeTool: InkToolKind,
  eraserMode: EraserMode,
  highlighterStraightLine: boolean,
  toolSettings: ToolSettingsMap,
): InkToolConfig {
  const settings = isConfigurableInkTool(activeTool) ? toolSettings[activeTool] : toolSettings.pen;
  return {
    tool: activeTool,
    color: settings.color,
    size: settings.size,
    opacity: settings.opacity,
    smoothing: settings.smoothing,
    eraserMode,
    highlighterStraightLine,
  };
}

function createDefaultToolSettings(defaultSmoothing: number = DEFAULT_SMOOTHING): ToolSettingsMap {
  return {
    pen: {
      color: "#e6e8ec",
      size: 4,
      opacity: 1,
      smoothing: defaultSmoothing,
      sizePresets: [2, 4, 8],
    },
    pencil: {
      color: "#d1d5db",
      size: 5,
      opacity: 0.85,
      smoothing: defaultSmoothing,
      sizePresets: [2, 5, 10],
    },
    highlighter: {
      color: "#fbbf24",
      size: 20,
      opacity: DEFAULT_HIGHLIGHTER_OPACITY,
      smoothing: defaultSmoothing,
      sizePresets: [12, 20, 32],
    },
    eraser: {
      color: "#e6e8ec",
      size: 24,
      opacity: 1,
      smoothing: 0,
      sizePresets: [12, 24, 48],
    },
    laser: {
      color: "#f87171",
      size: 10,
      opacity: 1,
      smoothing: 0.25,
      sizePresets: [6, 10, 16],
    },
  };
}

function createInitialState() {
  return {
    activeTool: "pen" as InkToolKind,
    panMode: false,
    eraserMode: "precision" as EraserMode,
    highlighterStraightLine: false,
    colorSwatches: [...DEFAULT_COLOR_SWATCHES],
    activeSwatchIndex: 0,
    toolSettings: createDefaultToolSettings(DEFAULT_SMOOTHING),
  };
}

export const useInkToolStore = create<InkToolState>((set, get) => ({
  ...createInitialState(),

  setActiveTool: (tool) => set({ activeTool: tool, panMode: false }),

  setPanMode: (enabled) => set({ panMode: enabled }),

  setEraserMode: (mode) => set({ eraserMode: mode }),

  setHighlighterStraightLine: (enabled) => set({ highlighterStraightLine: enabled }),

  setColor: (color) =>
    set((state) => {
      const target: ConfigurableInkTool = isConfigurableInkTool(state.activeTool)
        ? state.activeTool
        : "pen";
      return {
        toolSettings: {
          ...state.toolSettings,
          [target]: {
            ...state.toolSettings[target],
            color,
          },
        },
      };
    }),

  setSize: (size) =>
    set((state) => {
      if (!isConfigurableInkTool(state.activeTool)) {
        return state;
      }
      const nextSize = clamp(size, 1, 96);
      return {
        toolSettings: {
          ...state.toolSettings,
          [state.activeTool]: {
            ...state.toolSettings[state.activeTool],
            size: nextSize,
          },
        },
      };
    }),

  setOpacity: (opacity) =>
    set((state) => {
      if (!isConfigurableInkTool(state.activeTool)) {
        return state;
      }
      const nextOpacity = clamp(opacity, 0.05, 1);
      return {
        toolSettings: {
          ...state.toolSettings,
          [state.activeTool]: {
            ...state.toolSettings[state.activeTool],
            opacity: nextOpacity,
          },
        },
      };
    }),

  setSmoothing: (smoothing) =>
    set((state) => {
      if (!isConfigurableInkTool(state.activeTool)) {
        return state;
      }
      const nextSmoothing = clamp(smoothing, 0, 1);
      return {
        toolSettings: {
          ...state.toolSettings,
          [state.activeTool]: {
            ...state.toolSettings[state.activeTool],
            smoothing: nextSmoothing,
          },
        },
      };
    }),

  setActiveSwatchIndex: (index) =>
    set((state) => {
      if (index < 0 || index >= state.colorSwatches.length) {
        return state;
      }
      return { activeSwatchIndex: index };
    }),

  setColorSwatch: (index, color) =>
    set((state) => {
      if (index < 0 || index >= state.colorSwatches.length) {
        return state;
      }
      const nextSwatches = [...state.colorSwatches];
      nextSwatches[index] = color;
      return { colorSwatches: nextSwatches, activeSwatchIndex: index };
    }),

  syncFromAppSettings: (presets) =>
    set((state) => {
      const swatches =
        presets.colorSwatches.length >= 6
          ? [...presets.colorSwatches]
          : [...DEFAULT_COLOR_SWATCHES];
      const smoothing = clamp(presets.defaultSmoothing, 0, 1);
      return {
        colorSwatches: swatches,
        activeSwatchIndex: Math.min(state.activeSwatchIndex, swatches.length - 1),
        toolSettings: {
          ...state.toolSettings,
          pen: { ...state.toolSettings.pen, smoothing },
          pencil: { ...state.toolSettings.pencil, smoothing },
          highlighter: { ...state.toolSettings.highlighter, smoothing },
        },
      };
    }),

  toInkPresets: () => {
    const state = get();
    const smoothing = isDrawingToolKind(state.activeTool)
      ? state.toolSettings[state.activeTool].smoothing
      : state.toolSettings.pen.smoothing;
    return {
      colorSwatches: [...state.colorSwatches],
      defaultSmoothing: smoothing,
    };
  },

  getActiveConfig: () => {
    const state = get();
    return buildActiveToolConfig(
      state.activeTool,
      state.eraserMode,
      state.highlighterStraightLine,
      state.toolSettings,
    );
  },

  reset: () => set(createInitialState()),
}));

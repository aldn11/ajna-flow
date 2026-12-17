import { type InkToolKind } from "./ink-engine/types";
import { type TabletButtonBinding, type TabletDeviceBindings } from "./settings";

export type ActionId =
  | "edit.undo"
  | "edit.redo"
  | "tool.select"
  | "tool.pan"
  | "tool.pan.hold"
  | "tool.pen"
  | "tool.pencil"
  | "tool.highlighter"
  | "tool.eraser"
  | "tool.eraser.hold"
  | "tool.laser"
  | "tool.lasso"
  | "canvas.zoomIn"
  | "canvas.zoomOut"
  | "canvas.zoomReset"
  | "canvas.ungroupStrokes";

export type ActionCategory = "Edit" | "Ink Tools" | "Canvas";

export type MomentaryHoldTarget = InkToolKind | "pan";

export interface ActionDefinition {
  id: ActionId;
  label: string;
  category: ActionCategory;
  defaultChord: string;
  momentaryTool?: MomentaryHoldTarget;
}

export const ACTION_REGISTRY: readonly ActionDefinition[] = [
  { id: "edit.undo", label: "Undo", category: "Edit", defaultChord: "Ctrl+Z" },
  { id: "edit.redo", label: "Redo", category: "Edit", defaultChord: "Ctrl+Shift+Z" },
  { id: "tool.select", label: "Select Tool", category: "Ink Tools", defaultChord: "V" },
  { id: "tool.pan", label: "Pan Tool", category: "Ink Tools", defaultChord: "H" },
  {
    id: "tool.pan.hold",
    label: "Hold to Pan (Momentary)",
    category: "Ink Tools",
    defaultChord: "Space",
    momentaryTool: "pan",
  },
  { id: "tool.pen", label: "Pen", category: "Ink Tools", defaultChord: "P" },
  { id: "tool.pencil", label: "Pencil", category: "Ink Tools", defaultChord: "B" },
  { id: "tool.highlighter", label: "Highlighter", category: "Ink Tools", defaultChord: "M" },
  { id: "tool.eraser", label: "Eraser", category: "Ink Tools", defaultChord: "E" },
  {
    id: "tool.eraser.hold",
    label: "Hold to Erase (Momentary)",
    category: "Ink Tools",
    defaultChord: "",
    momentaryTool: "eraser",
  },
  { id: "tool.laser", label: "Laser Pointer", category: "Ink Tools", defaultChord: "L" },
  { id: "tool.lasso", label: "Lasso Selection", category: "Ink Tools", defaultChord: "S" },
  { id: "canvas.zoomIn", label: "Zoom In", category: "Canvas", defaultChord: "Ctrl+=" },
  { id: "canvas.zoomOut", label: "Zoom Out", category: "Canvas", defaultChord: "Ctrl+-" },
  {
    id: "canvas.zoomReset",
    label: "Reset Zoom (100%)",
    category: "Canvas",
    defaultChord: "Ctrl+0",
  },
  {
    id: "canvas.ungroupStrokes",
    label: "Detach Anchored Strokes",
    category: "Canvas",
    defaultChord: "Ctrl+Shift+G",
  },
];

const ACTION_BY_ID: ReadonlyMap<ActionId, ActionDefinition> = new Map(
  ACTION_REGISTRY.map((def) => [def.id, def]),
);

export function isActionId(value: string): value is ActionId {
  return ACTION_BY_ID.has(value as ActionId);
}

export function getActionDefinition(actionId: ActionId): ActionDefinition {
  const def = ACTION_BY_ID.get(actionId);
  if (!def) {
    throw new Error(`Unknown ActionId: ${actionId}`);
  }
  return def;
}

export interface KeyEventLike {
  key: string;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}

const MODIFIER_KEYS = new Set(["control", "ctrl", "shift", "alt", "meta", "os", "super"]);

function normalizeKeyToken(rawKey: string): string {
  if (rawKey === " " || rawKey.toLowerCase() === "space" || rawKey.toLowerCase() === "spacebar") {
    return "Space";
  }
  const trimmed = rawKey.trim();
  if (trimmed.length === 0) {
    return "";
  }
  const lower = trimmed.toLowerCase();
  if (MODIFIER_KEYS.has(lower)) {
    return "";
  }
  if (trimmed === "+" || lower === "plus" || lower === "equal") {
    return "=";
  }
  if (lower === "minus" || trimmed === "_") {
    return "-";
  }
  if (lower === "esc" || lower === "escape") {
    return "Escape";
  }
  if (lower === "tab") {
    return "Tab";
  }
  if (lower === "enter" || lower === "return") {
    return "Enter";
  }
  if (lower === "backspace") {
    return "Backspace";
  }
  if (lower === "delete" || lower === "del") {
    return "Delete";
  }
  if (trimmed.length === 1) {
    return trimmed.toUpperCase();
  }
  // Preserve named keys like F1..F12, ArrowUp, etc.
  if (/^f\d{1,2}$/i.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Normalizes a human-written shortcut chord string (e.g. "shift+ctrl+z" -> "Ctrl+Shift+Z").
 * Returns "" if the string has no valid non-modifier key.
 */
export function normalizeChordString(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "";
  }

  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let primaryKey = "";

  // Handle trailing "+" key specially (e.g. "Ctrl++" -> Ctrl + "=")
  const prepared = trimmed.endsWith("++") ? `${trimmed.slice(0, -1)}=` : trimmed;
  const tokens = prepared.split("+").map((token) => token.trim());

  for (const token of tokens) {
    if (token.length === 0) {
      continue;
    }
    const lower = token.toLowerCase();
    if (lower === "ctrl" || lower === "control") {
      ctrl = true;
    } else if (lower === "alt" || lower === "option") {
      alt = true;
    } else if (lower === "shift") {
      shift = true;
    } else if (lower === "meta" || lower === "cmd" || lower === "command" || lower === "super") {
      meta = true;
    } else {
      primaryKey = normalizeKeyToken(token);
    }
  }

  if (primaryKey.length === 0) {
    return "";
  }

  const parts: string[] = [];
  if (ctrl) parts.push("Ctrl");
  if (alt) parts.push("Alt");
  if (shift) parts.push("Shift");
  if (meta) parts.push("Meta");
  parts.push(primaryKey);
  return parts.join("+");
}

/**
 * Formats a keyboard event into a canonical chord string (e.g., "Ctrl+Shift+Z").
 * Returns "" if only a modifier key was pressed.
 */
export function formatKeyboardEventToChord(event: KeyEventLike): string {
  const key = normalizeKeyToken(event.key);
  if (key.length === 0) {
    return "";
  }
  const parts: string[] = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (event.metaKey) parts.push("Meta");
  parts.push(key);
  return parts.join("+");
}

export function resolveEffectiveShortcuts(
  overrides: Readonly<Record<string, string>>,
): Record<ActionId, string> {
  const resolved = {} as Record<ActionId, string>;
  for (const def of ACTION_REGISTRY) {
    const custom = overrides[def.id];
    resolved[def.id] =
      custom !== undefined ? normalizeChordString(custom) : normalizeChordString(def.defaultChord);
  }
  return resolved;
}

/**
 * Returns a map of normalized chord -> ActionId[] for every chord assigned to 2 or more actions.
 */
export function findShortcutConflicts(
  effectiveShortcuts: Readonly<Record<ActionId, string>>,
): Record<string, ActionId[]> {
  const byChord = new Map<string, ActionId[]>();
  for (const def of ACTION_REGISTRY) {
    const chord = normalizeChordString(effectiveShortcuts[def.id]);
    if (chord.length === 0) {
      continue;
    }
    const list = byChord.get(chord);
    if (list) {
      list.push(def.id);
    } else {
      byChord.set(chord, [def.id]);
    }
  }

  const conflicts: Record<string, ActionId[]> = {};
  for (const [chord, actionIds] of byChord.entries()) {
    if (actionIds.length > 1) {
      conflicts[chord] = actionIds;
    }
  }
  return conflicts;
}

/**
 * Resolves a normalized chord string to its bound ActionId.
 * Also supports `Ctrl+Y` as a secondary alias for `edit.redo` unless explicitly bound elsewhere.
 */
export function resolveActionForChord(
  rawChord: string,
  overrides: Readonly<Record<string, string>>,
): ActionId | null {
  const chord = normalizeChordString(rawChord);
  if (chord.length === 0) {
    return null;
  }

  const effective = resolveEffectiveShortcuts(overrides);
  for (const def of ACTION_REGISTRY) {
    if (effective[def.id] === chord) {
      return def.id;
    }
  }

  if (chord === "Ctrl+Y") {
    return "edit.redo";
  }

  return null;
}

export const DEFAULT_TABLET_DEVICE_ID = "default";

export interface TabletButtonSlot {
  code: string;
  label: string;
  source: "stylus" | "pad" | "custom";
}

const STANDARD_STYLUS_BUTTON_CODES: readonly number[] = [2, 5, 1, 3, 4];

/**
 * W3C PointerEvent `buttons` bitmask entries for non-primary stylus side buttons
 * (bit 1 = primary tip contact and is intentionally excluded).
 */
export const STYLUS_SIDE_BUTTON_BITS: ReadonlyArray<{ bit: number; button: number }> = [
  { bit: 2, button: 2 },
  { bit: 32, button: 5 },
  { bit: 4, button: 1 },
  { bit: 8, button: 3 },
  { bit: 16, button: 4 },
];

export function formatStylusButtonCode(button: number): string {
  return `stylus:button:${button}`;
}

export function parseStylusButtonCode(code: string): number | null {
  const match = /^stylus:button:(\d+)$/.exec(code);
  return match ? Number(match[1]) : null;
}

/**
 * Extracts all currently pressed non-primary stylus side button numbers from a
 * PointerEvent `buttons` bitmask (e.g. `buttons & 2` -> button 2, `buttons & 32` -> button 5).
 */
export function extractStylusSideButtonsFromBitmask(buttons: number): number[] {
  if (!Number.isFinite(buttons) || buttons <= 0) {
    return [];
  }
  const pressed: number[] = [];
  for (const entry of STYLUS_SIDE_BUTTON_BITS) {
    if ((buttons & entry.bit) !== 0) {
      pressed.push(entry.button);
    }
  }
  return pressed;
}

export function buildDefaultButtonSlots(
  stylusButtonCount: number,
  padButtonCount: number,
  existingBindings?: Readonly<TabletDeviceBindings>,
): TabletButtonSlot[] {
  const slots: TabletButtonSlot[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < stylusButtonCount; i += 1) {
    const pointerButton = STANDARD_STYLUS_BUTTON_CODES[i] ?? i + 2;
    const code = formatStylusButtonCode(pointerButton);
    seen.add(code);
    slots.push({
      code,
      label: `Stylus Button ${i + 1}`,
      source: "stylus",
    });
  }

  for (let i = 0; i < padButtonCount; i += 1) {
    const code = `pad:button:${i}`;
    seen.add(code);
    slots.push({
      code,
      label: `Pad Button ${i + 1}`,
      source: "pad",
    });
  }

  if (existingBindings) {
    for (const code of Object.keys(existingBindings)) {
      if (!seen.has(code)) {
        seen.add(code);
        slots.push({
          code,
          label: formatButtonCodeLabel(code),
          source: "custom",
        });
      }
    }
  }

  return slots;
}

export function formatButtonCodeLabel(code: string): string {
  const stylusButton = parseStylusButtonCode(code);
  if (stylusButton !== null) {
    if (stylusButton === 2) return "Stylus Button 1 (button 2)";
    if (stylusButton === 5) return "Stylus Button 2 (button 5)";
    return `Stylus Button (button ${stylusButton})`;
  }

  const padMatch = /^pad:button:(\d+)$/.exec(code);
  if (padMatch) {
    return `Pad Button ${Number(padMatch[1]) + 1}`;
  }

  return `Captured Button (${code})`;
}

export type ResolvedTabletBinding =
  | { kind: "action"; actionId: ActionId; viaChord?: string }
  | { kind: "unmapped-chord"; chord: string };

export function lookupTabletButtonBinding(
  deviceId: string | null,
  buttonCode: string,
  tabletBindings: Readonly<Record<string, TabletDeviceBindings>>,
): TabletButtonBinding | null {
  const lookupExact = (code: string): TabletButtonBinding | null => {
    if (deviceId) {
      const direct = tabletBindings[deviceId]?.[code];
      if (direct) {
        return direct;
      }
    }
    return tabletBindings[DEFAULT_TABLET_DEVICE_ID]?.[code] ?? null;
  };

  const exact = lookupExact(buttonCode);
  if (exact) {
    return exact;
  }

  // On Linux GTK3/Wayland (WebKitGTK), the second Wacom stylus side button (BTN_STYLUS/BTN_STYLUS2)
  // is commonly delivered as button 1 (middle), 3 (back), or 4 (forward) rather than W3C button 5.
  if (
    buttonCode === "stylus:button:1" ||
    buttonCode === "stylus:button:3" ||
    buttonCode === "stylus:button:4"
  ) {
    return lookupExact("stylus:button:5");
  }

  return null;
}

export function resolveTabletButtonAction(
  deviceId: string | null,
  buttonCode: string,
  tabletBindings: Readonly<Record<string, TabletDeviceBindings>>,
  shortcutOverrides: Readonly<Record<string, string>>,
): ResolvedTabletBinding | null {
  const binding = lookupTabletButtonBinding(deviceId, buttonCode, tabletBindings);
  if (!binding) {
    return null;
  }

  if (binding.kind === "action") {
    return isActionId(binding.actionId) ? { kind: "action", actionId: binding.actionId } : null;
  }

  const normalizedChord = normalizeChordString(binding.chord);
  if (normalizedChord.length === 0) {
    return null;
  }
  const resolvedAction = resolveActionForChord(normalizedChord, shortcutOverrides);
  if (resolvedAction) {
    return { kind: "action", actionId: resolvedAction, viaChord: normalizedChord };
  }
  return { kind: "unmapped-chord", chord: normalizedChord };
}

export interface MomentaryHoldEntry {
  sourceKey: string;
  holdTool: MomentaryHoldTarget;
  previousTool: MomentaryHoldTarget;
}

export interface MomentaryToolHoldState {
  activeHold: MomentaryHoldEntry | null;
}

export const INITIAL_MOMENTARY_HOLD_STATE: MomentaryToolHoldState = {
  activeHold: null,
};

export function beginMomentaryHold(
  state: MomentaryToolHoldState,
  sourceKey: string,
  holdTool: MomentaryHoldTarget,
  currentTool: MomentaryHoldTarget,
): { nextState: MomentaryToolHoldState; nextTool: MomentaryHoldTarget } {
  if (state.activeHold && state.activeHold.sourceKey === sourceKey) {
    return { nextState: state, nextTool: state.activeHold.holdTool };
  }
  const previousTool = state.activeHold ? state.activeHold.previousTool : currentTool;
  return {
    nextState: {
      activeHold: {
        sourceKey,
        holdTool,
        previousTool,
      },
    },
    nextTool: holdTool,
  };
}

export function endMomentaryHold(
  state: MomentaryToolHoldState,
  sourceKey: string,
): { nextState: MomentaryToolHoldState; restoredTool: MomentaryHoldTarget | null } {
  if (!state.activeHold || state.activeHold.sourceKey !== sourceKey) {
    return { nextState: state, restoredTool: null };
  }
  return {
    nextState: { activeHold: null },
    restoredTool: state.activeHold.previousTool,
  };
}

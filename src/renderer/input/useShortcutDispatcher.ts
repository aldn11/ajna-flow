import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { isTauriRuntime } from "../../adapters/tauri/settingsClient";
import {
  type ActionId,
  INITIAL_MOMENTARY_HOLD_STATE,
  type MomentaryHoldTarget,
  type MomentaryToolHoldState,
  beginMomentaryHold,
  endMomentaryHold,
  extractStylusSideButtonsFromBitmask,
  formatKeyboardEventToChord,
  formatStylusButtonCode,
  getActionDefinition,
  normalizeChordString,
  resolveActionForChord,
  resolveTabletButtonAction,
} from "../../domain";
import { useInkToolStore } from "../../ui/stores/inkToolStore";
import { useSettingsStore } from "../../ui/stores/settingsStore";
import { useTabletStore } from "../../ui/stores/tabletStore";
import { isEditableTarget } from "../dom/isEditableTarget";

export interface DocumentShortcutHandlers {
  undo?: () => void;
  redo?: () => void;
  zoomIn?: () => void;
  zoomOut?: () => void;
  zoomReset?: () => void;
  ungroupStrokes?: () => void;
}

const activeHandlers: DocumentShortcutHandlers = {};

let activeDispatcherSubscribers = 0;
let holdState: MomentaryToolHoldState = INITIAL_MOMENTARY_HOLD_STATE;
const activeStylusButtons = new Set<number>();
const nativeStylusButtons = new Set<number>();
const bitmaskSideButtons = new Set<number>();
const lastOneShotPressAt = new Map<number, number>();
let suppressContextMenuUntil = 0;
let lastPenActivityAt = 0;
let listenersAttached = false;
let nativeListenerGeneration = 0;
let unlistenNativeStylus: (() => void) | null = null;

const PEN_ACTIVITY_WINDOW_MS = 800;
const ONE_SHOT_DEDUPE_MS = 40;

function isLikelyStylusEvent(pointerType: string): boolean {
  if (pointerType === "pen") {
    lastPenActivityAt = Date.now();
    return true;
  }
  return lastPenActivityAt > 0 && Date.now() - lastPenActivityAt <= PEN_ACTIVITY_WINDOW_MS;
}

const DIRECT_TOOL_ACTIONS: Readonly<Partial<Record<ActionId, MomentaryHoldTarget>>> = {
  "tool.select": "select",
  "tool.pan": "pan",
  "tool.pen": "pen",
  "tool.pencil": "pencil",
  "tool.highlighter": "highlighter",
  "tool.eraser": "eraser",
  "tool.laser": "laser",
  "tool.lasso": "lasso",
};

const HANDLER_ACTION_MAP: Readonly<Partial<Record<ActionId, keyof DocumentShortcutHandlers>>> = {
  "edit.undo": "undo",
  "edit.redo": "redo",
  "canvas.zoomIn": "zoomIn",
  "canvas.zoomOut": "zoomOut",
  "canvas.zoomReset": "zoomReset",
  "canvas.ungroupStrokes": "ungroupStrokes",
};

function applyToolTarget(target: MomentaryHoldTarget): void {
  if (target === "pan") {
    useInkToolStore.getState().setPanMode(true);
  } else {
    useInkToolStore.getState().setActiveTool(target);
  }
}

function getCurrentToolTarget(): MomentaryHoldTarget {
  const { activeTool, panMode } = useInkToolStore.getState();
  return panMode ? "pan" : activeTool;
}

export function executeShortcutAction(actionId: ActionId): boolean {
  const directTool = DIRECT_TOOL_ACTIONS[actionId];
  if (directTool) {
    applyToolTarget(directTool);
    return true;
  }

  const handlerKey = HANDLER_ACTION_MAP[actionId];
  if (handlerKey && activeHandlers[handlerKey]) {
    activeHandlers[handlerKey]?.();
    return true;
  }
  return false;
}

function restoreAnyActiveHold(): void {
  activeStylusButtons.clear();
  nativeStylusButtons.clear();
  bitmaskSideButtons.clear();
  const currentHold = holdState.activeHold;
  if (currentHold) {
    holdState = INITIAL_MOMENTARY_HOLD_STATE;
    applyToolTarget(currentHold.previousTool);
  }
}

function triggerActionPress(actionId: ActionId, sourceKey: string, isRepeat: boolean): boolean {
  const def = getActionDefinition(actionId);
  if (def.momentaryTool) {
    const currentTool = getCurrentToolTarget();
    const { nextState, nextTool } = beginMomentaryHold(
      holdState,
      sourceKey,
      def.momentaryTool,
      currentTool,
    );
    holdState = nextState;
    applyToolTarget(nextTool);
    return true;
  }
  if (isRepeat) {
    return false;
  }
  return executeShortcutAction(actionId);
}

function handleGlobalKeyDown(event: KeyboardEvent): void {
  if (useSettingsStore.getState().modalOpen) {
    return;
  }
  if (isEditableTarget(event.target)) {
    return;
  }

  const chord = formatKeyboardEventToChord(event);
  if (chord.length === 0) {
    return;
  }

  const shortcuts = useSettingsStore.getState().settings.shortcuts;
  const actionId = resolveActionForChord(chord, shortcuts);
  if (!actionId) {
    return;
  }

  const handled = triggerActionPress(actionId, `key:${chord}`, event.repeat);
  if (handled) {
    event.preventDefault();
  }
}

function handleGlobalKeyUp(event: KeyboardEvent): void {
  const activeHold = holdState.activeHold;
  if (!activeHold || !activeHold.sourceKey.startsWith("key:")) {
    return;
  }

  const releasedChord = formatKeyboardEventToChord(event);
  const releasedKey = normalizeChordString(event.key);
  const heldChord = activeHold.sourceKey.slice("key:".length);
  const heldPrimaryKey = heldChord.split("+").pop() ?? "";

  if (
    (releasedChord.length > 0 && releasedChord === heldChord) ||
    (releasedKey.length > 0 && releasedKey === heldPrimaryKey)
  ) {
    const { nextState, restoredTool } = endMomentaryHold(holdState, activeHold.sourceKey);
    holdState = nextState;
    if (restoredTool) {
      applyToolTarget(restoredTool);
    }
  }
}

function pressStylusButton(button: number, event?: Event): void {
  if (button <= 0) {
    return;
  }

  const buttonCode = formatStylusButtonCode(button);
  const { shortcuts, tabletBindings } = useSettingsStore.getState().settings;
  const activeDeviceId = useTabletStore.getState().profiles[0]?.deviceId ?? null;
  const resolved = resolveTabletButtonAction(activeDeviceId, buttonCode, tabletBindings, shortcuts);

  if (!resolved || resolved.kind !== "action") {
    return;
  }

  const def = getActionDefinition(resolved.actionId);
  if (def.momentaryTool) {
    if (activeStylusButtons.has(button)) {
      return;
    }
    activeStylusButtons.add(button);
  } else {
    // One-shot actions (Undo, Redo, tool switches, zoom) should never get stuck if a release
    // event is dropped on Wayland; dedupe rapid duplicate native+DOM presses instead.
    const now = Date.now();
    const last = lastOneShotPressAt.get(button) ?? 0;
    if (now - last < ONE_SHOT_DEDUPE_MS) {
      return;
    }
    lastOneShotPressAt.set(button, now);
  }

  if (button === 2) {
    suppressContextMenuUntil = Date.now() + 400;
  }

  const handled = triggerActionPress(resolved.actionId, buttonCode, false);
  if (handled && event) {
    event.preventDefault();
    event.stopPropagation();
  }
}

function releaseStylusButton(button: number): void {
  if (button <= 0) {
    return;
  }
  activeStylusButtons.delete(button);
  const buttonCode = formatStylusButtonCode(button);
  const { nextState, restoredTool } = endMomentaryHold(holdState, buttonCode);
  holdState = nextState;
  if (restoredTool) {
    applyToolTarget(restoredTool);
  }
}

function handleGlobalPointerDown(event: PointerEvent): void {
  if (useSettingsStore.getState().modalOpen) {
    return;
  }
  if (!isLikelyStylusEvent(event.pointerType)) {
    return;
  }

  if (event.button > 0) {
    pressStylusButton(event.button, event);
  }
  if (typeof event.buttons === "number" && event.buttons > 0) {
    for (const btn of extractStylusSideButtonsFromBitmask(event.buttons)) {
      pressStylusButton(btn, event);
    }
  }
}

function handleGlobalPointerMove(event: PointerEvent): void {
  if (useSettingsStore.getState().modalOpen) {
    return;
  }
  if (!isLikelyStylusEvent(event.pointerType) || typeof event.buttons !== "number") {
    return;
  }

  const currentSideButtons = new Set(extractStylusSideButtonsFromBitmask(event.buttons));
  for (const btn of currentSideButtons) {
    if (!bitmaskSideButtons.has(btn)) {
      bitmaskSideButtons.add(btn);
      pressStylusButton(btn, event);
    }
  }
  for (const btn of [...bitmaskSideButtons]) {
    if (!currentSideButtons.has(btn)) {
      bitmaskSideButtons.delete(btn);
      if (!nativeStylusButtons.has(btn)) {
        releaseStylusButton(btn);
      }
    }
  }
  for (const btn of [...activeStylusButtons]) {
    if (!currentSideButtons.has(btn) && !nativeStylusButtons.has(btn)) {
      releaseStylusButton(btn);
    }
  }
}

function handleGlobalPointerUp(event: PointerEvent): void {
  if (!isLikelyStylusEvent(event.pointerType) && activeStylusButtons.size === 0) {
    return;
  }
  if (event.button > 0 && !nativeStylusButtons.has(event.button)) {
    releaseStylusButton(event.button);
  }
  if (typeof event.buttons === "number") {
    const stillPressed = new Set(extractStylusSideButtonsFromBitmask(event.buttons));
    for (const btn of [...bitmaskSideButtons]) {
      if (!stillPressed.has(btn)) {
        bitmaskSideButtons.delete(btn);
      }
    }
    for (const btn of [...activeStylusButtons]) {
      if (!stillPressed.has(btn) && !nativeStylusButtons.has(btn)) {
        releaseStylusButton(btn);
      }
    }
  }
}

function handleGlobalMouseDown(event: MouseEvent): void {
  if (useSettingsStore.getState().modalOpen) {
    return;
  }
  // In the native desktop runtime, Linux GTK3 event_bridge distinguishes stylus vs mouse
  // hardware devices directly, so we must not hijack real mouse right-clicks after pen use.
  if (isTauriRuntime()) {
    return;
  }
  if (event.button <= 0 || !isLikelyStylusEvent("mouse")) {
    return;
  }
  pressStylusButton(event.button, event);
}

function handleGlobalMouseUp(event: MouseEvent): void {
  if (
    event.button > 0 &&
    activeStylusButtons.has(event.button) &&
    !nativeStylusButtons.has(event.button)
  ) {
    releaseStylusButton(event.button);
  }
}

function handleGlobalContextMenu(event: MouseEvent): void {
  if (Date.now() <= suppressContextMenuUntil) {
    event.preventDefault();
  }
}

function attachGlobalListeners(): void {
  if (listenersAttached || typeof window === "undefined") {
    return;
  }
  listenersAttached = true;
  window.addEventListener("keydown", handleGlobalKeyDown);
  window.addEventListener("keyup", handleGlobalKeyUp);
  window.addEventListener("pointerdown", handleGlobalPointerDown, { capture: true });
  window.addEventListener("pointermove", handleGlobalPointerMove, { capture: true });
  window.addEventListener("pointerup", handleGlobalPointerUp, { capture: true });
  window.addEventListener("mousedown", handleGlobalMouseDown, { capture: true });
  window.addEventListener("mouseup", handleGlobalMouseUp, { capture: true });
  window.addEventListener("contextmenu", handleGlobalContextMenu, { capture: true });
  window.addEventListener("blur", restoreAnyActiveHold);

  if (isTauriRuntime()) {
    const gen = ++nativeListenerGeneration;
    void listen<{ button: number; pressed: boolean }>("tablet:stylus-button", (event) => {
      if (useSettingsStore.getState().modalOpen) {
        return;
      }
      const { button, pressed } = event.payload;
      if (pressed) {
        nativeStylusButtons.add(button);
        pressStylusButton(button);
      } else {
        nativeStylusButtons.delete(button);
        releaseStylusButton(button);
      }
    }).then((unlisten) => {
      if (!listenersAttached || gen !== nativeListenerGeneration) {
        unlisten();
      } else {
        unlistenNativeStylus = unlisten;
      }
    });
  }
}

function detachGlobalListeners(): void {
  if (!listenersAttached || typeof window === "undefined") {
    return;
  }
  listenersAttached = false;
  nativeListenerGeneration += 1;
  unlistenNativeStylus?.();
  unlistenNativeStylus = null;
  window.removeEventListener("keydown", handleGlobalKeyDown);
  window.removeEventListener("keyup", handleGlobalKeyUp);
  window.removeEventListener("pointerdown", handleGlobalPointerDown, { capture: true });
  window.removeEventListener("pointermove", handleGlobalPointerMove, { capture: true });
  window.removeEventListener("pointerup", handleGlobalPointerUp, { capture: true });
  window.removeEventListener("mousedown", handleGlobalMouseDown, { capture: true });
  window.removeEventListener("mouseup", handleGlobalMouseUp, { capture: true });
  window.removeEventListener("contextmenu", handleGlobalContextMenu, { capture: true });
  window.removeEventListener("blur", restoreAnyActiveHold);
  restoreAnyActiveHold();
}

export interface UseShortcutDispatcherOptions {
  enabled: boolean;
}

/**
 * Ref-counted global keyboard and stylus-button shortcut dispatcher.
 * Safe to invoke in both AppShell and standalone document host tests without double-firing.
 */
export function useShortcutDispatcher({ enabled }: UseShortcutDispatcherOptions): void {
  useEffect(() => {
    if (!enabled) {
      restoreAnyActiveHold();
      return;
    }

    activeDispatcherSubscribers += 1;
    attachGlobalListeners();

    return () => {
      activeDispatcherSubscribers = Math.max(0, activeDispatcherSubscribers - 1);
      if (activeDispatcherSubscribers === 0) {
        detachGlobalListeners();
      }
    };
  }, [enabled]);
}

/**
 * Registers the active document host's contextual action handlers (undo/redo/zoom/ungroup)
 * and ensures the global shortcut dispatcher is active while the host is mounted.
 */
export function useRegisterShortcutHandlers(
  handlers: DocumentShortcutHandlers,
  enabled: boolean = true,
): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useShortcutDispatcher({ enabled });

  const hasUndo = Boolean(handlers.undo);
  const hasRedo = Boolean(handlers.redo);
  const hasZoomIn = Boolean(handlers.zoomIn);
  const hasZoomOut = Boolean(handlers.zoomOut);
  const hasZoomReset = Boolean(handlers.zoomReset);
  const hasUngroupStrokes = Boolean(handlers.ungroupStrokes);

  useEffect(() => {
    const keys: Array<keyof DocumentShortcutHandlers> = [
      "undo",
      "redo",
      "zoomIn",
      "zoomOut",
      "zoomReset",
      "ungroupStrokes",
    ];

    const registered: Partial<Record<keyof DocumentShortcutHandlers, () => void>> = {};
    for (const key of keys) {
      if (handlersRef.current[key]) {
        const wrapper = () => {
          handlersRef.current[key]?.();
        };
        activeHandlers[key] = wrapper;
        registered[key] = wrapper;
      }
    }

    return () => {
      for (const key of keys) {
        if (registered[key] && activeHandlers[key] === registered[key]) {
          delete activeHandlers[key];
        }
      }
    };
  }, [hasUndo, hasRedo, hasZoomIn, hasZoomOut, hasZoomReset, hasUngroupStrokes]);
}

export const DEFAULT_HISTORY_MAX_ENTRIES = 100;

export interface HistoryStack<T> {
  readonly past: readonly T[];
  readonly present: T;
  readonly future: readonly T[];
  readonly maxEntries: number;
}

export function createHistoryStack<T>(
  initialPresent: T,
  maxEntries: number = DEFAULT_HISTORY_MAX_ENTRIES,
): HistoryStack<T> {
  const safeMax = Math.max(1, Math.floor(maxEntries));
  return {
    past: [],
    present: initialPresent,
    future: [],
    maxEntries: safeMax,
  };
}

export function canUndo<T>(stack: HistoryStack<T>): boolean {
  return stack.past.length > 0;
}

export function canRedo<T>(stack: HistoryStack<T>): boolean {
  return stack.future.length > 0;
}

/**
 * Pushes a new present snapshot onto the HistoryStack.
 * Enforces `maxEntries` by dropping oldest entries and clears the redo (`future`) branch.
 */
export function pushHistory<T>(stack: HistoryStack<T>, nextPresent: T): HistoryStack<T> {
  const nextPast =
    stack.past.length >= stack.maxEntries
      ? [...stack.past.slice(stack.past.length - stack.maxEntries + 1), stack.present]
      : [...stack.past, stack.present];

  return {
    past: nextPast,
    present: nextPresent,
    future: [],
    maxEntries: stack.maxEntries,
  };
}

/**
 * Steps backward one entry in the HistoryStack. Returns the same stack reference when
 * there is nothing to undo.
 */
export function undoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (stack.past.length === 0) {
    return stack;
  }

  const previous = stack.past[stack.past.length - 1];
  if (previous === undefined && !(stack.past.length - 1 in stack.past)) {
    return stack;
  }

  return {
    past: stack.past.slice(0, -1),
    present: previous as T,
    future: [stack.present, ...stack.future],
    maxEntries: stack.maxEntries,
  };
}

/**
 * Steps forward one entry in the HistoryStack. Returns the same stack reference when
 * there is nothing to redo.
 */
export function redoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (stack.future.length === 0) {
    return stack;
  }

  const next = stack.future[0];
  if (next === undefined && !(0 in stack.future)) {
    return stack;
  }

  return {
    past: [...stack.past, stack.present],
    present: next as T,
    future: stack.future.slice(1),
    maxEntries: stack.maxEntries,
  };
}

/**
 * Resets past and future branches while optionally replacing the present snapshot.
 */
export function clearHistory<T>(stack: HistoryStack<T>, nextPresent?: T): HistoryStack<T> {
  return {
    past: [],
    present: nextPresent !== undefined ? nextPresent : stack.present,
    future: [],
    maxEntries: stack.maxEntries,
  };
}

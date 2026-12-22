// Which folder the file finder is open on (issue 2093, §5.37).
//
// A module, for `find-bar-state`'s reason: it is asked for from the keyboard
// (App) and from the Explorer's box (a contributed view), and drawn by neither.
export interface QuickOpenTarget {
  readonly folder: string;
  /** the session it belongs to: a file opened from it wears that session's colour */
  readonly cardId: string;
  readonly title: string;
}

/**
 * Where Esc puts the keyboard back when another box opened the finder: the
 * palette's own box is gone by the time the finder looks (`CommandPalette`).
 */
let cameFrom: HTMLElement | null = null;
let passed: HTMLElement | null = null;
export const quickOpenCameFrom = (): HTMLElement | null => cameFrom;
/** The same, for the Search view: null unless the palette is running a command now. */
export const openingFromNow = (): HTMLElement | null => passed;

/** Run `fn`; if it opens the finder, `from` is where the keyboard was before. */
export function openingFrom(from: HTMLElement | null, fn: () => void): void {
  passed = from;
  try {
    fn();
  } finally {
    passed = null;
  }
}

let target: QuickOpenTarget | null = null;
const listeners = new Set<() => void>();

function set(next: QuickOpenTarget | null): void {
  if (next === target) return;
  target = next;
  for (const fn of [...listeners]) fn();
}

export function openQuickOpen(on: QuickOpenTarget): void {
  cameFrom = passed;
  set(on);
}
export const closeQuickOpen = (): void => set(null);
export const quickOpenTarget = (): QuickOpenTarget | null => target;

export function subscribeQuickOpen(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

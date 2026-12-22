// "Save, don't save, or cancel?" before a tab with unsaved text goes (E43 step
// 5, §5.37). Every way of closing an editor, and of moving one to another file,
// comes through `beforeLosing`; `UnsavedChangesDialog` draws the question.
//
// A module, not a grid method: a tab, the viewer inside it and the grid's own
// "Close all documents" all ask, and none of them is an ancestor of the others.
import { unsavedAmong } from './edit-buffer';

export interface UnsavedAsk {
  /** a new number for every question */
  readonly seq: number;
  /** the panels whose text would go: only the ones with some */
  readonly panelIds: readonly string[];
  /** the window it was asked in; null is the main one */
  readonly doc: Document | null;
  /** what to do once nothing is left to lose, or the user said to lose it */
  readonly go: () => void;
}

let ask: UnsavedAsk | null = null;
let seq = 0;
const listeners = new Set<() => void>();

export function subscribeUnsavedAsk(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
export const unsavedAsk = (): UnsavedAsk | null => ask;

function set(next: UnsavedAsk | null): void {
  ask = next;
  for (const cb of [...listeners]) cb();
}

/** Do `go`, after asking about any of `panelIds` with unsaved text. */
export function beforeLosing(panelIds: readonly string[], inWindow: Window | null | undefined, go: () => void): void {
  const unsaved = unsavedAmong(panelIds);
  if (unsaved.length === 0) {
    go();
    return;
  }
  const mine: UnsavedAsk = { seq: ++seq, panelIds: unsaved, doc: inWindow?.document ?? null, go };
  set(mine);
  // the popped-out window it was asked in went away, so the question did too,
  // and nothing was agreed to
  if (inWindow && inWindow !== window) {
    inWindow.addEventListener('pagehide', () => ask === mine && set(null), { once: true });
  }
}

export function endUnsavedAsk(): void {
  if (ask) set(null);
}

// Settings ▸ General ▸ "Mark where I left off" (issue 1871).
//
// ON by default (P4: it works with no setup). Off, the session view draws no
// "New since you last looked" line and offers no "Where I left off" button:
// exactly the view from before this setting existed (litmus 4, the escape
// hatch).
//
// The `lib/changes-fold-pref` shape: a key in the workspace `ui` blob, read
// on every call, a subscriber set, `useSyncExternalStore` in components.
import { uiGet, uiSet } from './ui-state';

/** The ui-blob key. Named, because a key is a contract on disk. */
export const LEFT_OFF_KEY = 'leftOffMarker';

/** Anything that is not a real boolean is the default (on): a blob outlives the code. */
export function getLeftOffMarker(): boolean {
  const raw = uiGet<unknown>(LEFT_OFF_KEY, undefined);
  return typeof raw === 'boolean' ? raw : true;
}

const listeners = new Set<() => void>();

/** Set and persist. A no-op write announces nothing. */
export function setLeftOffMarker(next: boolean): void {
  if (getLeftOffMarker() === next) return;
  uiSet(LEFT_OFF_KEY, next);
  // copy first: a listener that unsubscribes during the walk would mutate the set
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      /* fail-open: a bad subscriber costs its own update, not everyone's */
    }
  }
}

/** For `useSyncExternalStore`. */
export function subscribeLeftOffMarker(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

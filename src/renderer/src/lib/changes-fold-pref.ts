// Settings ▸ General ▸ "Fold lockfiles and generated files" (issue 1827).
//
// ON by default (P4: it works with no setup). Off, the all-changes panel folds
// by size alone, exactly as it did before this setting existed.
//
// The `lib/diff-view-prefs` shape: a key in the workspace `ui` blob (not
// localStorage — the packaged renderer's origin changes port every launch),
// read on every call, a subscriber set, `useSyncExternalStore` in components.
// Workspace-wide, because "do I want lockfiles in my way" is a habit, not a
// property of one project.
import { uiGet, uiSet } from './ui-state';

/** The ui-blob key. Named, because a key is a contract on disk. */
export const CHANGES_FOLD_KEY = 'changesFoldGenerated';

/** Anything that is not a real boolean is the default (on): a blob outlives the code. */
export function getChangesFoldGenerated(): boolean {
  const raw = uiGet<unknown>(CHANGES_FOLD_KEY, undefined);
  return typeof raw === 'boolean' ? raw : true;
}

const listeners = new Set<() => void>();

/** Set and persist. A no-op write announces nothing. */
export function setChangesFoldGenerated(next: boolean): void {
  if (getChangesFoldGenerated() === next) return;
  uiSet(CHANGES_FOLD_KEY, next);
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
export function subscribeChangesFoldGenerated(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

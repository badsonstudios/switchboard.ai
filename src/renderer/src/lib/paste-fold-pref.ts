// Settings ▸ Sessions ▸ "Fold long pastes" (issue 1661): how long a paste must
// be before the prompt box folds it into a chip, or never.
//
// The `lib/changes-fold-pref` shape: a key in the workspace `ui` blob (not
// localStorage, whose origin changes every launch), a subscriber set, and
// `useSyncExternalStore` in components. Workspace-wide: how much paste you
// want to see is a habit, not a property of one project.
import React from 'react';
import { uiGet, uiSet } from './ui-state';

/** The ui-blob key. Named, because a key is a contract on disk. */
export const PASTE_FOLD_KEY = 'pasteFoldLines';

/**
 * Twenty lines. A ten-line stack trace stays readable in the box, where it is
 * useful; a log or a whole file (hundreds of lines) folds. Twenty lines is also
 * about where the prompt box stops growing and starts to scroll.
 */
export const DEFAULT_PASTE_FOLD_LINES = 20;

/** The choices the setting offers, in lines. 0 is "never fold". */
export const PASTE_FOLD_CHOICES: readonly number[] = [0, 10, 20, 50, 100, 200];

/** Anything that is not one of the choices is the default: a blob outlives the code. */
export function pasteFoldLinesOf(raw: unknown): number {
  return typeof raw === 'number' && PASTE_FOLD_CHOICES.includes(raw) ? raw : DEFAULT_PASTE_FOLD_LINES;
}

export function getPasteFoldLines(): number {
  return pasteFoldLinesOf(uiGet<unknown>(PASTE_FOLD_KEY, undefined));
}

const listeners = new Set<() => void>();

/** Set and persist. A no-op write announces nothing. */
export function setPasteFoldLines(next: number): void {
  const value = pasteFoldLinesOf(next);
  if (getPasteFoldLines() === value) return;
  uiSet(PASTE_FOLD_KEY, value);
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      /* fail-open: a bad subscriber costs its own update, not everyone's */
    }
  }
}

/** For `useSyncExternalStore`. */
export function subscribePasteFoldLines(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** The threshold, live: a change in Settings reaches every box at once. */
export function usePasteFoldLines(): number {
  return React.useSyncExternalStore(subscribePasteFoldLines, getPasteFoldLines);
}

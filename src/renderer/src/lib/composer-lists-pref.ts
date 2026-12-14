// Settings ▸ Sessions ▸ "Lists and bold in the prompt box" (issue 1669): one
// switch for the small editing helps in `lib/composer-lists` (lists that
// continue on Enter, Tab to nest, numbers in order, Ctrl/Cmd+B and +I). Off,
// the prompt box is a literal textarea again.
//
// The `lib/paste-fold-pref` shape: a key in the workspace `ui` blob (not
// localStorage, whose origin changes every launch), a subscriber set, and
// `useSyncExternalStore` in components. Workspace-wide: how you like to type
// is a habit, not a property of one project.
import React from 'react';
import { uiGet, uiSet } from './ui-state';

/** The ui-blob key. Named, because a key is a contract on disk. */
export const COMPOSER_LISTS_KEY = 'composerLists';

/** On unless switched off: it stays out of the way until you type a list. */
export function composerListsOf(raw: unknown): boolean {
  return raw !== false;
}

export function getComposerLists(): boolean {
  return composerListsOf(uiGet<unknown>(COMPOSER_LISTS_KEY, undefined));
}

const listeners = new Set<() => void>();

/** Set and persist. A no-op write announces nothing. */
export function setComposerLists(on: boolean): void {
  if (getComposerLists() === on) return;
  uiSet(COMPOSER_LISTS_KEY, on);
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      /* fail-open: a bad subscriber costs its own update, not everyone's */
    }
  }
}

/** For `useSyncExternalStore`. */
export function subscribeComposerLists(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** The switch, live: a change in Settings reaches every prompt box at once. */
export function useComposerLists(): boolean {
  return React.useSyncExternalStore(subscribeComposerLists, getComposerLists);
}

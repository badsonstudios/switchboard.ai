// Settings ▸ Sessions ▸ "Tell the AI when you change a file" (E43 step 6c, issue
// 2108): send the note by itself instead of offering it. The
// `lib/composer-lists-pref` shape, and its reasons.
import React from 'react';
import { uiGet, uiSet } from './ui-state';

/** The ui-blob key. Named, because a key is a contract on disk. */
export const EDIT_NOTE_KEY = 'editNoteAlways';

/** Off unless switched on: a sent note starts a turn, which uses the user's plan. */
export function getEditNoteAlways(): boolean {
  return uiGet<unknown>(EDIT_NOTE_KEY, undefined) === true;
}

const listeners = new Set<() => void>();

export function setEditNoteAlways(on: boolean): void {
  if (getEditNoteAlways() === on) return;
  uiSet(EDIT_NOTE_KEY, on);
  for (const fn of [...listeners]) fn();
}

export function subscribeEditNoteAlways(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useEditNoteAlways(): boolean {
  return React.useSyncExternalStore(subscribeEditNoteAlways, getEditNoteAlways);
}

// Conversation text size (#1663): how big the conversation and the prompt box
// are drawn, apart from the window-wide zoom.
//
// Owner, 2026-12-14: "A conversation text size separate from window zoom, for
// the conversation and the prompt box, in Settings and on rebindable shortcuts,
// remembered, and reaching popped-out windows."
//
// ONE NUMBER, A PERCENT. 100 is today's look exactly, and is what someone who
// never touches this gets. It multiplies whatever window zoom (#1114) already
// does: zoom scales the whole window, this scales two surfaces inside it.
//
// WHERE IT IS STORED. The renderer's ui blob (`lib/ui-state`), beside the theme
// and the other appearance prefs — persisted to `workspace.json` by main, so it
// survives a restart, and with no IPC channel of its own to keep in step.
//
// WHY POPOUTS NEED NOTHING. The feed and the composer apply this as inline
// style written by React on their own elements. A popped-out card is the same
// React tree drawing into a second document, so it re-renders with the new size
// the moment this store emits. (A flag on `<html>` would NOT reach it — that is
// what `syncDocumentFlags` exists to copy.)
import * as React from 'react';
import { uiGet, uiSet } from './ui-state';

/**
 * The sizes a press steps through, in percent.
 *
 * Steps rather than a free number: a press that lands on 113% and another on
 * 127% would never come back to 100 by pressing the other way. The list is
 * Chromium's own zoom ladder between the two bounds, so a step here feels the
 * same size as a step of window zoom.
 */
export const CONVERSATION_TEXT_SIZES = [80, 90, 100, 110, 125, 150, 175, 200] as const;

export const DEFAULT_CONVERSATION_TEXT_SIZE = 100;
export const MIN_CONVERSATION_TEXT_SIZE = CONVERSATION_TEXT_SIZES[0];
export const MAX_CONVERSATION_TEXT_SIZE = CONVERSATION_TEXT_SIZES[CONVERSATION_TEXT_SIZES.length - 1];

/** the ui-blob key */
export const CONVERSATION_TEXT_SIZE_KEY = 'conversationTextSize';

export type ConversationTextAction = 'bigger' | 'smaller' | 'reset';

/**
 * The default chords, ONE copy: `command-set.ts` binds them and the Settings
 * section shows them in its tooltips. Window zoom's are the same three keys
 * WITHOUT Alt, and main's zoom matcher refuses any chord with Alt, so the two
 * can never answer one keystroke.
 */
export const CONVERSATION_TEXT_BINDINGS: Readonly<Record<ConversationTextAction, string>> = {
  bigger: 'Mod+Alt+=',
  smaller: 'Mod+Alt+-',
  reset: 'Mod+Alt+0',
};

/**
 * The size to use for a stored value.
 *
 * Untrusted: the blob is a file a person can edit. Not a number → the default
 * (a value nobody chose is not a preference). A number out of range is CLAMPED
 * rather than thrown away: 500 in the file means "big", and the biggest we
 * allow is the honest reading of it. Snapped to the nearest step, so the next
 * press moves one step from where the user is, not from somewhere in between.
 */
export function conversationTextSizeOf(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_CONVERSATION_TEXT_SIZE;
  const clamped = Math.min(MAX_CONVERSATION_TEXT_SIZE, Math.max(MIN_CONVERSATION_TEXT_SIZE, raw));
  let best: number = CONVERSATION_TEXT_SIZES[0];
  for (const s of CONVERSATION_TEXT_SIZES) {
    if (Math.abs(s - clamped) < Math.abs(best - clamped)) best = s;
  }
  return best;
}

/** The size after one action, held inside the bounds. */
export function nextConversationTextSize(current: number, action: ConversationTextAction): number {
  if (action === 'reset') return DEFAULT_CONVERSATION_TEXT_SIZE;
  const from = conversationTextSizeOf(current);
  const i = CONVERSATION_TEXT_SIZES.indexOf(from as (typeof CONVERSATION_TEXT_SIZES)[number]);
  const j = action === 'bigger' ? i + 1 : i - 1;
  return CONVERSATION_TEXT_SIZES[Math.min(CONVERSATION_TEXT_SIZES.length - 1, Math.max(0, j))];
}

/**
 * Would this action change anything? A press at a bound is refused WITH a
 * reason (the command's `enabled`), because a chord that silently does nothing
 * is indistinguishable from one that has stopped working (§5.32).
 */
export function canChangeConversationText(current: number, action: ConversationTextAction): boolean {
  return nextConversationTextSize(current, action) !== conversationTextSizeOf(current);
}

/** The multiplier the surfaces apply: 1 at the default. */
export function conversationTextScale(size: number): number {
  return conversationTextSizeOf(size) / 100;
}

const listeners = new Set<() => void>();

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/**
 * What is stored right now. Read straight from the ui blob's cache, which is
 * synchronous once App has loaded it — so there is no init step to forget and
 * no second copy that could disagree with the file.
 */
export function getConversationTextSize(): number {
  return conversationTextSizeOf(uiGet<unknown>(CONVERSATION_TEXT_SIZE_KEY, undefined));
}

/** Store a size (sanitised) and redraw every surface that shows it. Returns what was stored. */
export function setConversationTextSize(size: number): number {
  const next = conversationTextSizeOf(size);
  if (next === getConversationTextSize()) return next;
  uiSet(CONVERSATION_TEXT_SIZE_KEY, next);
  for (const l of listeners) l();
  return next;
}

/** One press of Bigger, Smaller or Reset — the commands and the Settings buttons both. */
export function stepConversationTextSize(action: ConversationTextAction): number {
  return setConversationTextSize(nextConversationTextSize(getConversationTextSize(), action));
}

/** React binding: the size in percent. */
export function useConversationTextSize(): number {
  return React.useSyncExternalStore(
    subscribe,
    getConversationTextSize,
    () => DEFAULT_CONVERSATION_TEXT_SIZE
  );
}

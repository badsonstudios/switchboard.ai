// Settings ▸ Sessions ▸ New sessions start in (#1804): the mode a BRAND-NEW
// session begins at. Ask unless you change it.
//
// NOT A SECOND MODE CONTROL. #1434 removed the title-bar chip that used to
// decide this, because two LIVE mode controls for one idea were confusing.
// This lives in Settings, never shows on a session, and only decides where a
// new card starts; from then on the shield chip under the prompt box is the
// one control. The `autonomy` key that chip wrote to the ui blob stays
// ignored: this is a NEW key, so a value left over from the chip cannot come
// back to life as this setting.
//
// ONLY A BRAND-NEW CARD READS IT, and the card reads it once, when it is made
// (`addSessionCardTo` stamps it into the card's params as `startMode`). Main
// keeps a card's own mode across restarts and resumes, and a dispatched
// session's role mode (`prior ?? template ?? sent`), so a value sent for any
// other card is never used anyway. What does NOT get it, on purpose: a card
// opened on a conversation from history, a Fork, a Duplicate (both keep what
// they did before this setting: ask), a dispatched card, and a session another
// session started through `start_session`. See `followsNewSessionMode`.
//
// FULL-AUTO IS NOT OFFERED. It is `bypassPermissions`: one setting would
// quietly take every approval away from every new session in every folder,
// including ones opened months from now. One session can still be switched to
// full-auto from its own chip, with that session in front of you. A stored
// `full-auto` (a hand-edited file) reads as ask, like any other value the list
// does not offer.
import * as React from 'react';
import { DEFAULT_AUTONOMY, isAutonomy, type Autonomy } from './autonomy';
import { uiGet, uiSet } from './ui-state';

/** the ui-blob key. NOT `autonomy`, which the removed title-bar chip wrote. */
export const NEW_SESSION_MODE_KEY = 'newSessionMode';

/** Settings' `data-settings-item` for the picker */
export const NEW_SESSION_MODE_ITEM = 'new-session-mode';

/**
 * The modes the setting offers, in the chip menu's order. Full-auto is left
 * out on purpose (see the header); adding it back is this one list, and it
 * should come with a confirmation that names what it does.
 */
export const NEW_SESSION_MODES: readonly Autonomy[] = ['ask', 'plan', 'auto-edit'];

/**
 * A stored value as a mode a new session may start at: ask for anything that
 * is missing, unknown, or not on the list (fail-open to the safe default).
 */
export function newSessionModeOf(raw: unknown): Autonomy {
  return isAutonomy(raw) && NEW_SESSION_MODES.includes(raw) ? raw : DEFAULT_AUTONOMY;
}

/**
 * Does a new card made with these options start at the setting's mode? Only a
 * plain new session does. Everything else keeps the mode it had before this
 * setting existed (ask), or has its mode decided in main.
 */
export function followsNewSessionMode(opts: {
  resumeConversationId?: string;
  forkFrom?: unknown;
  dispatchId?: string;
  startId?: string;
  duplicate?: boolean;
}): boolean {
  return !opts.resumeConversationId && !opts.forkFrom && !opts.dispatchId && !opts.startId && !opts.duplicate;
}

let current: Autonomy = DEFAULT_AUTONOMY;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Read the stored choice, once the ui blob has loaded (App calls this). */
export function initNewSessionMode(): void {
  current = newSessionModeOf(uiGet<unknown>(NEW_SESSION_MODE_KEY, undefined));
  emit();
}

/** The mode a new session starts at right now. */
export function getNewSessionMode(): Autonomy {
  return current;
}

/**
 * Settings ▸ Sessions. A value the list does not offer is IGNORED rather than
 * stored as ask: a bad write must not overwrite a choice the user really made.
 */
export function setNewSessionMode(next: unknown): void {
  if (!isAutonomy(next) || !NEW_SESSION_MODES.includes(next)) return;
  if (next === current) return;
  current = next;
  uiSet(NEW_SESSION_MODE_KEY, next);
  emit();
}

/** React binding. */
export function useNewSessionMode(): Autonomy {
  return React.useSyncExternalStore(
    subscribe,
    () => current,
    () => DEFAULT_AUTONOMY
  );
}

/** Tests only. */
export function resetNewSessionModeForTests(mode: Autonomy = DEFAULT_AUTONOMY): void {
  current = mode;
  emit();
}

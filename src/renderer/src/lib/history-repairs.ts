// What the app changed about a card's conversation without being asked (#539),
// for the window: main keeps the list, this is the view of it that the card's
// own notice and the banner over the workspace both read (issue 2334).
//
// ASKED FOR AND SUBSCRIBED TO: a "ceded" one is decided while the workspace is
// loaded, before any window exists, and an "adopted" one when a card starts,
// which can be minutes later. Main drops one only when the user says so, so a
// notice outlives a quit, and "Got it" outlives a restart.
//
// TWO PLACES, ONE NOTICE. The card says it, for as long as the notice stands.
// A card nobody has had on screen cannot say anything, so until it has been
// there once the banner says it too (`met`), and again when the card had no room
// for it before it can have been read. And the banner says it for a card
// that is closed, met or not: there is nowhere else then (`ShellNotices`).
import React from 'react';
import { answered } from '../../../shared/ipc/refusal';
import type { HistoryRepairNotice } from '../../../shared/history-repair';

let list: readonly HistoryRepairNotice[] = [];
let unmet: readonly HistoryRepairNotice[] = [];
/** when each was first on screen on its card */
const met = new Map<string, number>();
/** a notice that was there for less than this has not been read */
const READ_MS = 5_000;
const listeners = new Set<() => void>();

function set(next: readonly HistoryRepairNotice[]): void {
  list = next;
  unmet = next.filter((n) => !met.has(n.id));
  for (const l of [...listeners]) l();
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Follow main's list. App calls this once; returns the unsubscribe. */
export function followHistoryRepairs(): () => void {
  const api = window.switchboard?.sessions;
  void Promise.resolve(api?.historyRepairs?.())
    .then((got) => {
      const all = answered(got) ?? [];
      // what a push has already brought stays, once
      if (all.length > 0) set([...all, ...list.filter((n) => !all.some((a) => a.id === n.id))]);
    })
    // a refused channel is a missing notice, never an unhandled rejection
    .catch(() => undefined);
  const off = api?.onHistoryRepair?.((n) => {
    if (!list.some((x) => x.id === n.id)) set([...list, n]);
  });
  return () => off?.();
}

/** "Got it": main owns the list, and the local drop is what makes the click immediate. */
export function historyRepairRead(id: string): void {
  window.switchboard?.sessions?.dismissHistoryRepair?.(id);
  set(list.filter((n) => n.id !== id));
}

/** This card is on screen with its notice: the banner need not say it any more. */
export function historyRepairsMet(cardId: string): void {
  const news = list.filter((n) => n.cardId === cardId && !met.has(n.id));
  if (news.length === 0) return;
  for (const n of news) met.set(n.id, Date.now());
  set(list);
}

/**
 * This card has no room for its notices. One that went before it can have been
 * read is the banner's again: a card starts with room, until its message box, a
 * message that waits or an approval is there.
 */
export function historyRepairsOutOfSight(cardId: string): void {
  const unread = list.filter((n) => n.cardId === cardId && Date.now() - (met.get(n.id) ?? -Infinity) < READ_MS);
  if (unread.length === 0) return;
  for (const n of unread) met.delete(n.id);
  set(list);
}

const all = (): readonly HistoryRepairNotice[] => list;
const banner = (): readonly HistoryRepairNotice[] => unmet;

/** Every notice that stands; a card picks its own. */
export function useHistoryRepairs(): readonly HistoryRepairNotice[] {
  return React.useSyncExternalStore(subscribe, all, all);
}

/** The ones whose card has not been on screen yet. */
export function useUnmetHistoryRepairs(): readonly HistoryRepairNotice[] {
  return React.useSyncExternalStore(subscribe, banner, banner);
}

/** Tests only. */
export function resetHistoryRepairsForTests(): void {
  list = [];
  unmet = [];
  met.clear();
}

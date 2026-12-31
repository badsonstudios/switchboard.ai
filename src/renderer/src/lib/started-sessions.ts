// The window's copy of who started which session (#1800): an orchestrator's
// real worker sessions. Pulled once (`sessions:startedAll`), then kept current
// by `sessions:startedByChanged`. A worker's row draws "started by"; the
// starter's row draws the count.
//
// `session-workers.ts`'s shape, and for its reason: a module-level map and
// `useSyncExternalStore`, so a popped-out card (a second document in the same
// renderer) reads the same links.
import * as React from 'react';
import {
  closeBlockOf,
  startedStateOf,
  type StartedBy,
  type StartedByChange,
  type StartedState,
} from '../../../shared/started-sessions';
import { currentJobs, itemThatEndsWith, type Job } from '../../../shared/pm';
import type { CardUnread } from '../../../shared/worker-sleep';
import { pmRecordFor } from './pm-records';
import { sessionStore } from '../store/session-store';

let byCard: ReadonlyMap<string, StartedBy> = new Map();
const listeners = new Set<() => void>();
const emit = (): void => {
  // the session store keeps a copy of who started whom, because the list's
  // order is derived from it (issue 1869); this module is its only writer
  sessionStore.setStarters(new Map([...byCard].map(([card, by]) => [card, by.cardId])));
  for (const l of listeners) l();
};
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export { subscribe as subscribeStarted };

/** A card's link was made, changed or dropped. */
export function setStartedBy(change: StartedByChange): void {
  if (!change || typeof change.cardId !== 'string') return;
  if (!change.startedBy && !byCard.has(change.cardId)) return;
  const next = new Map(byCard);
  if (change.startedBy) next.set(change.cardId, change.startedBy);
  else next.delete(change.cardId);
  byCard = next;
  emit();
}

/** The window's first pull. A push that already landed is newer and is kept. */
export function initStarted(all: readonly StartedByChange[]): void {
  const next = new Map(byCard);
  for (const c of all) {
    if (typeof c?.cardId !== 'string' || !c.startedBy || next.has(c.cardId)) continue;
    next.set(c.cardId, c.startedBy);
  }
  if (next.size === byCard.size) return;
  byCard = next;
  emit();
}

export function startedByFor(cardId: string | undefined): StartedBy | undefined {
  return cardId === undefined ? undefined : byCard.get(cardId);
}

/** Who started this card's session, kept current; undefined for a session a person started. */
export function useStartedBy(cardId: string | undefined): StartedBy | undefined {
  return React.useSyncExternalStore(
    subscribe,
    () => startedByFor(cardId),
    () => undefined
  );
}

/** What a starter's sessions are doing, as counts. `total` 0 = it started none. */
export interface StartedCounts {
  total: number;
  working: number;
  /** waiting on the user (an approval or a question) */
  waiting: number;
  /** turn ended, no report */
  idle: number;
  ended: number;
  done: number;
  failed: number;
  blocked: number;
  /** nothing has come back yet from at least one that still can report */
  open: number;
}

const NO_COUNTS: StartedCounts = Object.freeze({
  total: 0,
  working: 0,
  waiting: 0,
  idle: 0,
  ended: 0,
  done: 0,
  failed: 0,
  blocked: 0,
  open: 0,
});

/** Is this card's session running, as the list knows it? */
function liveCard(s: { status?: string; liveId?: string }): boolean {
  return s.liveId !== undefined && s.status !== 'ended' && s.status !== 'suspended' && s.status !== 'asleep' && s.status !== 'not-started';
}

/**
 * The cards `starterCard` started that "Close finished worker sessions" would close
 * (#1844): the ones that have reported or ended, in the order given. A worker
 * still running, or with a question or an approval waiting, is not among
 * them (`closeBlockOf`, the rule `close_session` reads too).
 *
 * Nor is one of a PM's `jobs` that ended without a report while its item
 * is still open (issue 2223): closing that one cancels the item, and tidying up
 * is not deciding that. It can be closed by itself.
 *
 * Nor is one with a message it has not read (issue 2377): there is more for it to do.
 */
export function finishedWorkersOf(
  starterCard: string,
  links: ReadonlyMap<string, StartedBy>,
  sessions: ReadonlyArray<{ id: string; status?: string; liveId?: string; unread?: CardUnread }>,
  jobs: readonly Job[] = []
): string[] {
  const out: string[] = [];
  for (const s of sessions) {
    const link = links.get(s.id);
    if (!link || link.cardId !== starterCard || s.unread) continue;
    if (!link.reported && jobs.some((j) => itemThatEndsWith(j, s.id))) continue;
    if (closeBlockOf(link, s.status, liveCard(s)) === null) out.push(s.id);
  }
  return out;
}

/**
 * ...read now, against the window's own links and sessions, in list order.
 * `closable`: without the pinned ones, which every bulk close keeps.
 */
export function finishedWorkerIds(starterCard: string, closable = false): string[] {
  if (byCard.size === 0) return [];
  const ids = finishedWorkersOf(starterCard, byCard, sessionStore.getRailOrder().flat, currentJobs(pmRecordFor(starterCard)));
  return closable ? ids.filter((id) => !sessionStore.isPinned(id)) : ids;
}

/**
 * Why this started card may not be closed for its starter RIGHT NOW, as the
 * window sees it; null when it may, or when it is not a started card at all
 * (main decided that part). The window's second look before a `close_session`.
 */
export function startedCloseBlock(cardId: string): ReturnType<typeof closeBlockOf> {
  const link = byCard.get(cardId);
  const s = sessionStore.getState().sessions.find((x) => x.id === cardId);
  if (!link || !s) return null;
  return closeBlockOf(link, s.status, liveCard(s));
}

/** Count the sessions `starterCard` started. Cards that are closed are not counted. */
export function startedCountsFor(
  starterCard: string,
  links: ReadonlyMap<string, StartedBy>,
  sessions: ReadonlyArray<{ id: string; status?: string; liveId?: string }>
): StartedCounts {
  let out: StartedCounts | undefined;
  for (const [cardId, link] of links) {
    if (link.cardId !== starterCard) continue;
    const s = sessions.find((x) => x.id === cardId);
    if (!s) continue;
    const live = liveCard(s);
    const state: StartedState = startedStateOf(link, s.status, live);
    out ??= { ...NO_COUNTS };
    out.total++;
    out[state]++;
    if (state === 'working' || state === 'waiting' || state === 'idle') out.open++;
  }
  return out ?? NO_COUNTS;
}

/** The counts for one starter's row, kept current against both stores. */
export function useStartedCounts(starterCard: string): StartedCounts {
  const last = React.useRef<{ sig: string; value: StartedCounts }>({ sig: '', value: NO_COUNTS });
  const both = React.useCallback((l: () => void): (() => void) => {
    const a = subscribe(l);
    const b = sessionStore.subscribe(l);
    return () => {
      a();
      b();
    };
  }, []);
  const read = React.useCallback((): StartedCounts => {
    // no link at all is the common case for every row: answer without counting
    if (byCard.size === 0) return NO_COUNTS;
    const c = startedCountsFor(starterCard, byCard, sessionStore.getState().sessions);
    const sig = `${c.total}|${c.working}|${c.waiting}|${c.idle}|${c.ended}|${c.done}|${c.failed}|${c.blocked}`;
    if (sig !== last.current.sig) last.current = { sig, value: c };
    return last.current.value;
  }, [starterCard]);
  return React.useSyncExternalStore(both, read, () => NO_COUNTS);
}

// ── the jump from a worker's row to its starter ─────────────────────────────

let openCard: ((cardId: string) => void) | null = null;

/** The Sessions list registers how a card is brought to the front. */
export function setStarterOpener(fn: ((cardId: string) => void) | null): void {
  openCard = fn;
}

/**
 * Can the jump be made? The link is there, and the starter's card is still
 * open. The row's menu dims its item on this (issue 1821).
 */
export function starterIsOpen(cardId: string): boolean {
  const link = byCard.get(cardId);
  // no opener registered (the list is not mounted): the item would do nothing
  return !!link && openCard !== null && sessionStore.getState().sessions.some((s) => s.id === link.cardId);
}

/** Bring the session that started this one to the front. FALSE when it cannot. */
export function openStarterOf(cardId: string): boolean {
  const link = byCard.get(cardId);
  if (!link || !openCard) return false;
  if (!sessionStore.getState().sessions.some((s) => s.id === link.cardId)) return false;
  openCard(link.cardId);
  return true;
}

// ── "Close finished worker sessions" on a starter's row (#1844) ─────────────────────

let closeFinished: ((starterCard: string, inWindow?: Window) => void) | null = null;

/** The app registers how a starter's finished workers are closed (the grid asks first). */
export function setFinishedCloser(fn: ((starterCard: string, inWindow?: Window) => void) | null): void {
  closeFinished = fn;
}

/** Can the action run at all? The menu offers it only then. */
export function canCloseFinishedWorkers(): boolean {
  return closeFinished !== null;
}

/**
 * Ask to close every session `starterCard` started that has reported or
 * ended. `inWindow`: the popped-out window the gesture was made in.
 */
export function closeFinishedWorkers(starterCard: string, inWindow?: Window): void {
  closeFinished?.(starterCard, inWindow);
}

export function resetStartedForTest(): void {
  byCard = new Map();
  openCard = null;
  closeFinished = null;
  emit();
}

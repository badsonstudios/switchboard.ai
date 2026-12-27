// The window's copy of each card's WORKERS (#1776): the subagents a session
// started, and the worktree each works in. Pulled once at start
// (`sessions:workersAll`), then kept current by `sessions:workers`. A session's
// row counts them, and has a line for each one step in under it when that is
// opened (issue 2256).
//
// `worktree-jobs.ts`'s shape (a module-level list and `useSyncExternalStore`),
// not a slice of the session store: nothing here is a status, nothing routes
// attention, and a popped-out card is a second document in the same renderer,
// so one map serves both windows.
import * as React from 'react';
import type { SessionWorker } from '../../../shared/session-workers';

const NONE: readonly SessionWorker[] = Object.freeze([]);

let byCard: ReadonlyMap<string, readonly SessionWorker[]> = new Map();
const listeners = new Set<() => void>();
const emit = (): void => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** A card's workers changed (`sessions:workers`). Empty = it has none. */
export function setWorkers(cardId: string, workers: readonly SessionWorker[]): void {
  if (!byCard.has(cardId) && workers.length === 0) return;
  const next = new Map(byCard);
  if (workers.length > 0) next.set(cardId, workers);
  else next.delete(cardId);
  byCard = next;
  emit();
}

/** The window's first pull: every card at once. A push that already landed is newer and is kept. */
export function initWorkers(all: Readonly<Record<string, readonly SessionWorker[]>>): void {
  const next = new Map(byCard);
  for (const [cardId, workers] of Object.entries(all)) {
    if (next.has(cardId) || !Array.isArray(workers) || workers.length === 0) continue;
    next.set(cardId, workers);
  }
  if (next.size === byCard.size) return;
  byCard = next;
  emit();
}

export function workersFor(cardId: string | undefined): readonly SessionWorker[] {
  return (cardId !== undefined && byCard.get(cardId)) || NONE;
}

/** This card's workers, kept current; the same empty list for none. */
export function useWorkers(cardId: string | undefined): readonly SessionWorker[] {
  return React.useSyncExternalStore(
    subscribe,
    () => workersFor(cardId),
    () => NONE
  );
}

/** Has this card any? Its own hook, so that a row is not drawn again at every progress line of every helper. */
export function useHasWorkers(cardId: string | undefined): boolean {
  return React.useSyncExternalStore(
    subscribe,
    () => workersFor(cardId).length > 0,
    () => false
  );
}

/** A clock that moves once a minute while `active`: an elapsed time is coarse on purpose. */
export function useMinuteNow(active: boolean): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** Tests only. */
export function resetWorkersForTest(): void {
  byCard = new Map();
  emit();
}

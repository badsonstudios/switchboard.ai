// The window's copy of each card's WORKERS (#1776): the subagents a session
// started, and the worktree each works in. Pulled once at start
// (`sessions:workersAll`), then kept current by `sessions:workers`. The project
// card draws them as rows; a session's own row draws their count.
//
// `worktree-jobs.ts`'s shape (a module-level list and `useSyncExternalStore`),
// not a slice of the session store: nothing here is a status, nothing routes
// attention, and a popped-out card is a second document in the same renderer,
// so one map serves both windows.
import * as React from 'react';
import { pathKey } from '../../../shared/projects';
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

const NO_CARDS: ReadonlyMap<string, readonly SessionWorker[]> = new Map();

/**
 * The workers of THESE sessions, kept current: what a project card reads.
 *
 * The answer is the same object until one of these sessions' lists changes.
 * Main pushes a card's list on every progress line of every worker, and the
 * Sessions list has a card per project: without this, one worker's tool call
 * in one project would redraw every project's rows.
 */
export function useWorkersOf(sessions: ReadonlyArray<{ id: string }>): ReadonlyMap<string, readonly SessionWorker[]> {
  const last = React.useRef(NO_CARDS);
  const ids = sessions.map((s) => s.id);
  const idsRef = React.useRef(ids);
  idsRef.current = ids;
  const read = React.useCallback((): ReadonlyMap<string, readonly SessionWorker[]> => {
    const prev = last.current;
    let same = true;
    let size = 0;
    for (const id of idsRef.current) {
      const now = byCard.get(id);
      if (now) size += 1;
      if (now !== prev.get(id)) same = false;
    }
    if (same && size === prev.size) return prev;
    const next = new Map<string, readonly SessionWorker[]>();
    for (const id of idsRef.current) {
      const now = byCard.get(id);
      if (now) next.set(id, now);
    }
    last.current = next;
    return next;
  }, []);
  return React.useSyncExternalStore(subscribe, read, () => NO_CARDS);
}

/** A worker and the card that started it: one row. */
export interface WorkerRow {
  cardId: string;
  /** the starting session's name, for "worker of <name>" */
  sessionTitle: string;
  worker: SessionWorker;
}

/**
 * Where a project card draws its sessions' workers.
 *
 * `placed`: worktree folder (`pathKey` form) -> the workers in it. A worker
 * whose worktree is not one of the card's sections (hidden, or gone) is not
 * placed. `loose`: card id -> its workers that have no section of their own
 * and are still running, drawn under the section their session is in; one
 * that ended there has nothing left to say (main drops an unplaced worker when
 * it ends, so this only filters the hidden-worktree case).
 */
export function workerRows(
  sessions: ReadonlyArray<{ id: string; title: string }>,
  all: ReadonlyMap<string, readonly SessionWorker[]>,
  sectionPaths: readonly string[]
): { placed: Map<string, WorkerRow[]>; loose: Map<string, WorkerRow[]>; rows: WorkerRow[] } {
  const known = new Set(sectionPaths.filter((p) => p !== '').map(pathKey));
  const placed = new Map<string, WorkerRow[]>();
  const loose = new Map<string, WorkerRow[]>();
  const rows: WorkerRow[] = [];
  for (const s of sessions) {
    for (const worker of all.get(s.id) ?? NONE) {
      const row: WorkerRow = { cardId: s.id, sessionTitle: s.title, worker };
      const key = worker.worktree ? pathKey(worker.worktree) : '';
      if (key && known.has(key)) {
        placed.set(key, [...(placed.get(key) ?? []), row]);
        rows.push(row);
      } else if (worker.state === 'working' || worker.state === 'unknown') {
        loose.set(s.id, [...(loose.get(s.id) ?? []), row]);
        rows.push(row);
      }
    }
  }
  return { placed, loose, rows };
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

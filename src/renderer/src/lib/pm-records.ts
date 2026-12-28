// The window's copy of the PM sessions and their jobs (epic 2142, issue 2144).
// Main owns the record (ADR 0001): this is pulled once (`pm:all`), then kept
// current by `pm:changed`, and nothing here writes one.
//
// `started-sessions.ts`'s shape, for its reasons: a module-level map and
// `useSyncExternalStore`, so a popped-out card (a second document in the same
// renderer) reads the same record.
//
// READ A SLICE. Every hook below answers for ONE card with an object that stays
// the same until that card's record changes, so a job moving in one project
// redraws that PM session's row and board, never the whole Sessions list.
import * as React from 'react';
import { currentJobs, pmDefaults, type JobItem, type PmChange, type PmRecord, type PmSettings } from '../../../shared/pm';
import { workOfSession, type WaitingOf, type WorkerWait } from '../../../shared/pm-board';
import { sessionStore } from '../store/session-store';
import { shownStatus } from './rail-view';
import { pmWork, reviewTargets } from './session-tree';
import { uiDelete } from './ui-state';

/** ui key: the layout the user picked on this PM session's board (List or Columns) */
export const boardLayoutKey = (cardId: string): string => `pmBoardLayout.${cardId}`;

let byCard: ReadonlyMap<string, PmRecord> = new Map();
let settings: PmSettings = pmDefaults();
const listeners = new Set<() => void>();
const emit = (): void => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function hold(next: ReadonlyMap<string, PmRecord>): void {
  byCard = next;
  // the Sessions list's order is derived from WHICH cards are PM sessions, and
  // from which session reviews which (issue 2183), and from which items are still
  // running (issue 2256); this module is the store's only writer of the three,
  // and an unchanged answer costs nothing
  sessionStore.setPmCards(new Set(byCard.keys()));
  sessionStore.setReviews(reviewTargets(byCard.values()));
  sessionStore.setPmWork(pmWork(byCard.values()));
  emit();
}

/** One card's role or record moved (`pm:changed`). */
export function setPmRecord(change: PmChange): void {
  if (!change || typeof change.cardId !== 'string') return;
  if (!change.record && !byCard.has(change.cardId)) return;
  const next = new Map(byCard);
  if (change.record) next.set(change.cardId, change.record);
  else {
    next.delete(change.cardId);
    // the board's layout was this PM session's, and there is none now
    uiDelete([boardLayoutKey(change.cardId)]);
  }
  hold(next);
}

/** The window's first pull. A push that already landed is newer and is kept. */
export function initPmRecords(all: readonly PmRecord[]): void {
  const next = new Map(byCard);
  for (const r of all) if (typeof r?.cardId === 'string' && !next.has(r.cardId)) next.set(r.cardId, r);
  if (next.size !== byCard.size) hold(next);
}

/** Settings > PM sessions, as main holds them. */
export function setPmSettings(next: PmSettings): void {
  if (!next || typeof next !== 'object') return;
  settings = next;
  emit();
}

export function pmRecordFor(cardId: string | undefined): PmRecord | undefined {
  return cardId === undefined ? undefined : byCard.get(cardId);
}

export function allPmRecords(): Iterable<PmRecord> {
  return byCard.values();
}

/** Every record, for a list over all of them. It redraws with each move of any job: small things only. */
export function useAllPmRecords(): ReadonlyMap<string, PmRecord> {
  return React.useSyncExternalStore(
    subscribe,
    () => byCard,
    () => byCard
  );
}

/** This card's record; undefined when it is not a PM session. */
export function usePmRecord(cardId: string | undefined): PmRecord | undefined {
  return React.useSyncExternalStore(
    subscribe,
    () => pmRecordFor(cardId),
    () => undefined
  );
}

/** Several cards' records, in that order; one that is no PM has none. */
export function usePmRecords(cardIds: readonly string[]): readonly PmRecord[] {
  const held = React.useRef<readonly PmRecord[]>([]);
  return React.useSyncExternalStore(
    subscribe,
    () => {
      const now = cardIds.flatMap((id) => pmRecordFor(id) ?? []);
      const same = now.length === held.current.length && now.every((r, i) => r === held.current[i]);
      return same ? held.current : (held.current = now);
    },
    () => held.current
  );
}

/** How many items this PM's jobs on the board have (0 = no job yet); undefined when it is not a PM. */
export function usePmItemCount(cardId: string | undefined): number | undefined {
  const count = (): number | undefined => {
    const r = pmRecordFor(cardId);
    return r && currentJobs(r).reduce((n, j) => n + j.items.length, 0);
  };
  return React.useSyncExternalStore(subscribe, count, () => undefined);
}

export function usePmSettings(): PmSettings {
  return React.useSyncExternalStore(
    subscribe,
    () => settings,
    () => settings
  );
}

/** The item this worker session is on, for its row under the PM session. */
export function useItemOfWorker(pmCard: string | undefined, workerCard: string): JobItem | undefined {
  return React.useSyncExternalStore(
    subscribe,
    // `structuredClone` across IPC makes every push's items new objects: the
    // row redraws when its PM session's record moves, which is when it can matter
    () => workOfSession(pmRecordFor(pmCard), workerCard)?.item,
    () => undefined
  );
}

// ── which sessions are waiting on the user ──────────────────────────────────

/** What a card is waiting on the user for, by the word its own row says. */
function waitOf(cardId: string, status: string | undefined): WorkerWait | undefined {
  if (status !== 'needs-permission' && status !== 'needs-input') return undefined;
  return shownStatus(status, sessionStore.hasHeldQuestion(cardId)) === 'needs-input' ? 'question' : 'approval';
}

/** One string for "who waits, and on what", so a stream frame that changes neither redraws nothing. */
function waitsNow(): string {
  const out: string[] = [];
  for (const s of sessionStore.getState().sessions) {
    const w = waitOf(s.id, s.status);
    if (w) out.push(`${w} ${s.id}`);
  }
  return out.join('\n');
}

const subscribeStore = (l: () => void): (() => void) => sessionStore.subscribe(l);

/**
 * Is this card's session waiting on the user? The board's "needs you" asks it
 * beside the record's own flag, so an item cannot look calm while the session
 * working on it is lit.
 */
export function useWaiting(): WaitingOf {
  const now = React.useSyncExternalStore(subscribeStore, waitsNow, () => '');
  return React.useMemo(() => {
    const by = new Map<string, WorkerWait>();
    for (const line of now === '' ? [] : now.split('\n')) {
      const at = line.indexOf(' ');
      by.set(line.slice(at + 1), line.slice(0, at) as WorkerWait);
    }
    return (cardId: string) => by.get(cardId);
  }, [now]);
}

/**
 * The sessions of this project that need the user, for whatever reason: the ones
 * every "N need you" counts, and any that waits for an answer now. Those under
 * its PMs, and the others of its workspace.
 */
export function useNeedingIn(projectId: string, pms: readonly string[]): readonly string[] {
  const now = React.useSyncExternalStore(
    subscribeStore,
    () => {
      const needing = sessionStore.getNeedingCards();
      const { listed, underPm } = sessionStore.getRailOrder();
      const here = (id: string): boolean => {
        const top = underPm.get(id)?.pm;
        return top !== undefined && pms.includes(top) ? true : sessionStore.workspaceOf(top ?? id) === projectId;
      };
      return listed
        .filter((s) => (needing.has(s.id) || waitOf(s.id, s.status)) && here(s.id))
        .map((s) => s.id)
        .join('\n');
    },
    () => ''
  );
  return React.useMemo(() => (now === '' ? [] : now.split('\n')), [now]);
}

/** Tests only. */
export function resetPmRecordsForTest(): void {
  settings = pmDefaults();
  hold(new Map());
}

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
import {
  calledOf,
  pmStands,
  projectControls,
  projectStands,
  workOfSession,
  type Called,
  type CallingSession,
  type PmFacts,
  type PmStands,
  type ProjectControls,
  type ProjectStands,
  type SessionCall,
  type WaitingOf,
  type WorkerWait,
} from '../../../shared/pm-board';
import { pmsOf } from '../../../shared/project-pms';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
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

// ── how the PMs stand (issue 2353) ──────────────────────────────────────────
//
// THE ONE PLACE that says it of one PM, and of a project, which is the sum. The
// counting is `shared/pm-board`'s; what is worked out here is whose each session
// that calls the user is, so that every one is counted once: under the PM it
// works for, else as the user's own in that project.

/** The PMs of this project, in the list's order. */
const pmsIn = (projectId: string): readonly string[] => {
  const project = sessionStore.getState().projects.find((p) => p.id === projectId);
  return project ? pmsOf(project) : [];
};

/** This session's status as its row shows it, now. */
export function shownStatusOf(cardId: string): ReturnType<typeof shownStatus> {
  return shownStatus(
    sessionStore.getState().sessions.find((s) => s.id === cardId)?.status,
    sessionStore.hasHeldQuestion(cardId),
    sessionStore.isWaitDismissed(cardId),
    sessionStore.backgroundTasksFor(cardId).length > 0,
    sessionStore.getCalls().get(cardId) === 'waiting',
    sessionStore.isPmShownClosed(cardId)
  );
}

/** Is its own session at work, by the word its row shows? */
function isBusy(cardId: string): boolean {
  const shown = shownStatusOf(cardId);
  return shown === 'working' || shown === 'starting' || shown === 'background';
}

/** The sessions in the list that call the user, and why, each with the PM whose tree it is in. */
function callingNow(): { id: string; call: SessionCall; pm: string | undefined }[] {
  const calls = sessionStore.getCalls();
  const { listed, underPm } = sessionStore.getRailOrder();
  return listed.flatMap((s) => {
    const call = calls.get(s.id);
    return call ? [{ id: s.id, call, pm: underPm.get(s.id)?.pm }] : [];
  });
}

interface Facts {
  pms: { id: string; busy: boolean; calls: CallingSession[] }[];
  own: CallingSession[];
}

const callingOf = ({ id, call }: CallingSession): CallingSession => ({ id, call });

/** `of`: which sessions that are under none of these PMs are counted too: a project's own, these cards, or every one there is. */
function factsOf(ids: readonly string[], of?: { project: string } | { cards: ReadonlySet<string> } | 'all'): Facts {
  const calling = callingNow();
  const mine = new Set(ids);
  const own = calling.filter((n) => !mine.has(n.pm ?? n.id));
  const counted = (n: (typeof own)[number]): boolean =>
    of !== undefined && (of === 'all' || ('cards' in of ? of.cards.has(n.id) : sessionStore.workspaceOf(n.pm ?? n.id) === of.project));
  return {
    pms: ids.map((id) => ({ id, busy: isBusy(id), calls: calling.filter((n) => (n.pm ?? n.id) === id).map(callingOf) })),
    own: own.filter(counted).map(callingOf),
  };
}

/** The same object for as long as it says the same: one string is what is compared. */
function useFacts(read: () => Facts): Facts {
  const now = React.useSyncExternalStore(
    subscribeStore,
    () => JSON.stringify(read()),
    () => '{"pms":[],"own":[]}'
  );
  return React.useMemo(() => JSON.parse(now) as Facts, [now]);
}

/** These cards' records: a list that stays the same until one of them moves. */
function useRecordsOf(ids: readonly string[]): readonly (PmRecord | undefined)[] {
  const held = React.useRef<readonly (PmRecord | undefined)[]>([]);
  const read = (): readonly (PmRecord | undefined)[] => {
    const next = ids.map(pmRecordFor);
    if (next.length !== held.current.length || next.some((r, i) => r !== held.current[i])) held.current = next;
    return held.current;
  };
  return React.useSyncExternalStore(subscribe, read, read);
}

const together = (facts: Facts, records: readonly (PmRecord | undefined)[]): (PmFacts & { cardId: string })[] =>
  facts.pms.map(({ id, busy, calls }, i) => ({ cardId: id, record: records[i], busy, calls }));

/** How one stands, and what each of its counts counts (issue 2298). */
export interface Standing<S> {
  stands: S;
  called: readonly Called[];
}

/** How this PM stands: its own jobs, its own session and the ones under it, and nothing of another PM. */
export function usePmStands(cardId: string): Standing<PmStands> {
  const facts = useFacts(() => factsOf([cardId]));
  const records = useRecordsOf(facts.pms.map((p) => p.id));
  const waiting = useWaiting();
  return React.useMemo(() => {
    const pms = together(facts, records);
    return { stands: pmStands(pms[0] ?? { record: undefined, calls: [], busy: false }, waiting), called: calledOf(pms, waiting) };
  }, [facts, records, waiting]);
}

export interface ProjectStanding extends Standing<ProjectStands> {
  /** each PM, in the list's order, for whoever has more to say of them */
  pms: readonly (PmFacts & { cardId: string })[];
  waiting: WaitingOf;
}

function useStanding(read: () => Facts): ProjectStanding {
  const facts = useFacts(read);
  const records = useRecordsOf(facts.pms.map((p) => p.id));
  const waiting = useWaiting();
  return React.useMemo(() => {
    const pms = together(facts, records);
    return { stands: projectStands(pms, waiting, facts.own), called: calledOf(pms, waiting, facts.own), pms, waiting };
  }, [facts, records, waiting]);
}

/** How a project stands: the sum of its PMs' own counts. */
export function useProjectStands(projectId: string): ProjectStanding {
  return useStanding(() => factsOf(pmsIn(projectId), { project: projectId }));
}

/** ...and the plain sessions, for their folded heading (issue 2374). A PM of an older version can stand among them, with its work. */
export function usePlainStands(): ProjectStanding {
  return useStanding(() => {
    const cards = sessionStore.getRailOrder().plain.map((s) => s.id);
    return factsOf(cards.filter((id) => byCard.has(id)), { cards: new Set(cards) });
  });
}

/** ...and everything in the list together, for its foot and the line across the top. */
export function useListStands(): ProjectStanding {
  return useStanding(() => factsOf(sessionStore.getState().projects.flatMap(pmsOf), 'all'));
}

/** What Pause all, Stop all and Resume all would do now. One on another AI is no PM while it is there, as in main. */
export function projectControlsNow(projectId: string): ProjectControls {
  const { sessions } = sessionStore.getState();
  const ai = (cardId: string): string | undefined => sessions.find((s) => s.id === cardId)?.providerId;
  return projectControls(pmsIn(projectId).filter((id) => (ai(id) ?? CLAUDE_PROVIDER_ID) === CLAUDE_PROVIDER_ID).map(pmRecordFor));
}

/** Tests only. */
export function resetPmRecordsForTest(): void {
  settings = pmDefaults();
  hold(new Map());
}

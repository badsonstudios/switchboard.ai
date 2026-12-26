// What the worker sessions of a PM session are asking the user, right now
// (issue 2195): the window's list of every held request, joined to the job
// record. `WorkerAsks` draws it above the PM session's message box and on the
// board.
//
// THE USER'S LIST AND NOBODY ELSE'S. Nothing here goes to the PM session's AI:
// it is told nothing of a request or of its answer (DESIGN 5.38).
//
// Pure but for the hook at the end.
import * as React from 'react';
import type { PermissionRequestDto } from '../../../shared/ipc/permissions';
import { ASK_USER_QUESTION_TOOL } from '../../../shared/ask-user-question';
import { currentJobs, jobRunning, type ItemSession, type JobItem, type PmRecord } from '../../../shared/pm';
import { workOfSession } from '../../../shared/pm-board';
import { sessionStore } from '../store/session-store';
import { DEFAULT_PANEL_ID } from '../extensibility/contributions';
import { allPmRecords, pmRecordFor, usePmRecord } from './pm-records';
import { sessionExited } from './session-link';
import { startedByFor } from './started-sessions';

export interface WorkerAsk {
  request: PermissionRequestDto;
  item: JobItem;
  /** the session that asks, as the job record has it */
  session: ItemSession;
}

/** `question`: it is answered with words or a choice. `approval`: with yes or no. */
export const askKind = (r: Pick<PermissionRequestDto, 'tool'>): 'question' | 'approval' =>
  r.tool === ASK_USER_QUESTION_TOOL ? 'question' : 'approval';

/**
 * Every open request of the sessions in this PM's jobs on the board, oldest
 * first (the ledger's own order), or only those of one item.
 *
 * The sessions come from the RECORD, workers and reviewers alike, whatever
 * became of the item: a session of an ended item that still asks is still
 * blocked. With no job open there are none.
 */
export function workerAsks(
  record: PmRecord | undefined,
  ledger: readonly PermissionRequestDto[],
  itemId?: string
): WorkerAsk[] {
  if (ledger.length === 0 || !record || !jobRunning(record)) return [];
  const by = new Map<string, { item: JobItem; session: ItemSession }>();
  for (const item of currentJobs(record).flatMap((j) => j.items)) {
    for (const session of item.sessions) {
      const had = by.get(session.cardId);
      // a session that went from an item that ended to another one is with that one
      if (!had || had.item.ending || !item.ending) by.set(session.cardId, { item, session });
    }
  }
  // its own requests have their own bar, and stay there
  by.delete(record.cardId);
  const out: WorkerAsk[] = [];
  for (const request of ledger) {
    const on = request.cardId === undefined ? undefined : by.get(request.cardId);
    if (on && (itemId === undefined || on.item.id === itemId)) out.push({ request, ...on });
  }
  return out;
}

const NONE: WorkerAsk[] = [];
const subscribeStore = (l: () => void): (() => void) => sessionStore.subscribe(l);

/** The same, kept current. None while the PM session itself is not running. */
export function useWorkerAsks(pmCardId: string, itemId?: string): WorkerAsk[] {
  const record = usePmRecord(pmCardId);
  const ledger = React.useSyncExternalStore(subscribeStore, () => sessionStore.getState().pendingPermissions);
  const running = React.useSyncExternalStore(subscribeStore, () => {
    const pm = sessionStore.getState().sessions.find((s) => s.id === pmCardId);
    return pm !== undefined && !sessionExited(pm);
  });
  return React.useMemo(() => (running ? workerAsks(record, ledger, itemId) : NONE), [running, record, ledger, itemId]);
}

/** Is a worker session of this PM session asking something at this moment? */
export function hasWorkerAsks(pmCardId: string | undefined): boolean {
  return workerAsks(pmRecordFor(pmCardId), sessionStore.getState().pendingPermissions).length > 0;
}

/** The tabs of a PM session that draw its worker sessions' requests. */
const SHOWING_VIEWS: ReadonlySet<string> = new Set([DEFAULT_PANEL_ID, 'pm-board']);

/**
 * The PM session whose running job this card works for, and whether that PM
 * session SHOWS a request of this card now (issue 2200): it runs, the user has
 * opened it before, the tab it is on is one that draws them, and the request
 * is one main holds. A question without a held request (steps an AI's own
 * safety check refused, say) can only be answered in the worker itself.
 */
export function pmOfWorker(workerCard: string): { cardId: string; shows: boolean } | undefined {
  const { sessions, pendingPermissions } = sessionStore.getState();
  let found: { cardId: string; shows: boolean } | undefined;
  for (const record of allPmRecords()) {
    if (record.cardId === workerCard || !jobRunning(record)) continue;
    if (!workOfSession(record, workerCard, true)) continue;
    const pm = sessions.find((s) => s.id === record.cardId);
    const shows =
      pm !== undefined &&
      !sessionExited(pm) &&
      !sessionStore.isUnopened(pm.id) &&
      SHOWING_VIEWS.has(sessionStore.getPresentation(pm.id).view) &&
      workerAsks(record, pendingPermissions).some((a) => a.request.cardId === workerCard);
    if (shows) return { cardId: record.cardId, shows };
    found ??= { cardId: record.cardId, shows };
  }
  return found;
}

/**
 * Was this card's session started by another one? By its link, or by a PM
 * session's job record, which keeps the session when the link is gone.
 */
export function startedByAnother(cardId: string): boolean {
  if (startedByFor(cardId)) return true;
  for (const record of allPmRecords()) {
    if (record.cardId !== cardId && workOfSession(record, cardId)) return true;
  }
  return false;
}

/**
 * The requests a screen reader has been told of, so that each is said once: the
 * strip is drawn again each time its tab is opened, and the board has one per
 * item. Request ids are never used twice; the oldest go when there are many.
 */
const said = new Set<string>();
const MAX_SAID = 200;

/** True the first time only. */
export function firstTimeSaid(requestId: string): boolean {
  if (said.has(requestId)) return false;
  said.add(requestId);
  if (said.size > MAX_SAID) said.delete(said.values().next().value as string);
  return true;
}

/** Tests only. */
export function resetSaidForTest(): void {
  said.clear();
}

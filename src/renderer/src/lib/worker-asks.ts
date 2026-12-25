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
import { jobRunning, type ItemSession, type JobItem, type PmRecord } from '../../../shared/pm';
import { sessionStore } from '../store/session-store';
import { pmRecordFor, usePmRecord } from './pm-records';
import { sessionExited } from './session-link';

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
 * Every open request of the sessions in this PM session's running job, oldest
 * first (the ledger's own order), or only those of one item.
 *
 * The sessions come from the RECORD, workers and reviewers alike, whatever
 * became of the item: a session of an ended item that still asks is still
 * blocked. A job that has finished has none.
 */
export function workerAsks(
  record: PmRecord | undefined,
  ledger: readonly PermissionRequestDto[],
  itemId?: string
): WorkerAsk[] {
  if (ledger.length === 0 || !record?.job || !jobRunning(record)) return [];
  const by = new Map<string, { item: JobItem; session: ItemSession }>();
  for (const item of record.job.items) {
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

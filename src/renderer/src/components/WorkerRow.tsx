// A WORKER in the Sessions list (#1776): one of the subagents a session
// started, drawn under the worktree it works in, and the one-line count the
// starting session's own row carries.
//
// LIGHTER THAN A SESSION ROW ON PURPOSE: no card, a dashed edge, no status
// pill. A worker is not a session. You cannot type into it, stop it or answer
// it from here (the CLI keeps all three), and a row that looked like a session
// would promise that you can. What it does on a click is open the session that
// started it, at that worker's messages.
//
// The look is `.worker-row` in tokens.css, keyed on `data-worker-state`.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { countWorkers, type SessionWorker, type WorkerState } from '../../../shared/session-workers';
import { backgroundElapsed } from '../lib/background-view';
import { useMinuteNow, useWorkers, type WorkerRow as WorkerRowModel } from '../lib/session-workers';
import { useListLook } from '../lib/list-look';

/** The order the count reads in: what is moving first, then how the rest ended. */
const COUNT_ORDER: readonly WorkerState[] = ['working', 'done', 'failed', 'stopped', 'unknown'];

export function WorkerRow(props: {
  row: WorkerRowModel;
  now: number;
  onOpen?: (cardId: string, workerId: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { look, plain } = useListLook();
  const { worker, sessionTitle, cardId } = props.row;
  const state = t(`workers.state.${worker.state}`);
  // Status column does not write "working" (issue 2198): the mark turns, and
  // the tooltip and the row's name say it
  const quiet = look === 'column' && worker.state === 'working';
  // a finished worker says how long it took; a running one, how long so far
  const until = worker.endedAt ?? props.now;
  const elapsed = backgroundElapsed(t, worker.startedAt, Math.max(until, worker.startedAt));
  return (
    <button
      type="button"
      className="worker-row"
      data-worker-row={worker.id}
      data-worker-state={worker.state}
      data-worker-of={cardId}
      title={t(`workers.hint.${worker.state}`, { session: sessionTitle })}
      aria-label={t('workers.rowLabel', {
        description: worker.description,
        state,
        elapsed,
        session: sessionTitle,
      })}
      onClick={(e) => {
        e.stopPropagation();
        props.onOpen?.(cardId, worker.id);
      }}
    >
      <span className="worker-glyph" aria-hidden>
        {/* no boxes: a session's ring without an AI in it, while it works */}
        {plain && worker.state === 'working' ? <i className="worker-ring" /> : t(`workers.glyph.${worker.state}`)}
      </span>
      <span className="worker-name" data-worker-name>
        {worker.description}
      </span>
      <span className="worker-state" data-worker-status>
        {quiet ? null : state}
        <span className="worker-elapsed">{quiet ? elapsed : t('workers.elapsed', { elapsed })}</span>
      </span>
      <span className="worker-activity">
        <span className="worker-what" data-worker-activity>
          {worker.activity ?? ''}
        </span>
        <span className="worker-by">{t('workers.of', { session: sessionTitle })}</span>
      </span>
    </button>
  );
}

/**
 * "2 working · 1 done", each in its own state's ink. Nothing for no workers.
 * `withoutWorking`: leave "N working" out, for a header that already says it
 * in its one working count (issue 2043).
 */
export function WorkerCountsLine(props: {
  workers: readonly SessionWorker[];
  withoutWorking?: boolean;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  if (props.workers.length === 0) return null;
  const counts = countWorkers(props.workers);
  return (
    <>
      {COUNT_ORDER.filter((s) => counts[s] > 0 && !(props.withoutWorking && s === 'working')).map((s) => (
        <span key={s} className="worker-count" data-worker-state={s} data-worker-count={s}>
          {t(`workers.count.${s}`, { n: counts[s] })}
        </span>
      ))}
    </>
  );
}

/**
 * The count a session's own row carries for the workers it started: "3
 * workers: 2 working · 1 done". On the row and not only in the project card,
 * because a session outside any project has workers too, and a folded card
 * still has to say its run is going.
 */
export function WorkerRollup(props: { cardId: string }): React.JSX.Element | null {
  const { t } = useTranslation();
  const workers = useWorkers(props.cardId);
  if (workers.length === 0) return null;
  return (
    <span className="worker-rollup" data-rail-workers={props.cardId}>
      <span>{t('workers.rollup', { n: workers.length })}</span>
      <WorkerCountsLine workers={workers} />
    </span>
  );
}

/** The clock a list of worker rows shares: it only runs while something is. */
export function useWorkerClock(rows: readonly WorkerRowModel[]): number {
  return useMinuteNow(rows.some((r) => r.worker.state === 'working' || r.worker.state === 'unknown'));
}

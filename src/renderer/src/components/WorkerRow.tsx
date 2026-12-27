// A HELPER in the Sessions list (#1776; in code a "worker"): one of the
// subagents a session started. Its session's row counts them on a line of its
// own, and that line folds open to one slim line for each (issue 2256).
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
import { useMinuteNow, useWorkers } from '../lib/session-workers';
import { useListLook } from '../lib/list-look';

/** The order the count reads in: what is moving first, then how the rest ended. */
const COUNT_ORDER: readonly WorkerState[] = ['working', 'done', 'failed', 'stopped', 'unknown'];

/** One line for each helper of this session. */
export function HelperRows(props: {
  cardId: string;
  sessionTitle: string;
  onOpen?: (cardId: string, workerId: string) => void;
}): React.JSX.Element {
  const workers = useWorkers(props.cardId);
  const now = useMinuteNow(workers.some((w) => w.state === 'working' || w.state === 'unknown'));
  return (
    <>
      {workers.map((worker) => (
        <WorkerRow key={worker.id} worker={worker} now={now} {...props} />
      ))}
    </>
  );
}

export function WorkerRow(props: {
  cardId: string;
  sessionTitle: string;
  worker: SessionWorker;
  now: number;
  onOpen?: (cardId: string, workerId: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { look, plain } = useListLook();
  const { worker, sessionTitle, cardId } = props;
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
      </span>
    </button>
  );
}

/** "2 working · 1 done", each in its own state's ink. */
function WorkerCountsLine(props: { workers: readonly SessionWorker[] }): React.JSX.Element {
  const { t } = useTranslation();
  const counts = countWorkers(props.workers);
  return (
    <>
      {COUNT_ORDER.filter((s) => counts[s] > 0).map((s) => (
        <span key={s} className="worker-count" data-worker-state={s} data-worker-count={s}>
          {t(`workers.count.${s}`, { n: counts[s] })}
        </span>
      ))}
    </>
  );
}

/** "3 helpers: 2 working · 1 done", where it is only a count: the strip's lists. */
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

/** The same, as the button that folds a line for each of them open and shut. */
export function HelpersLine(props: {
  cardId: string;
  name: string;
  open: boolean;
  /** the id of the list they are in */
  controls: string;
  onToggle: () => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const workers = useWorkers(props.cardId);
  if (workers.length === 0) return null;
  return (
    <button
      type="button"
      className="worker-rollup helpers-line"
      data-rail-workers={props.cardId}
      data-helpers-toggle={props.cardId}
      aria-expanded={props.open}
      aria-controls={props.controls}
      title={t(props.open ? 'workers.fold' : 'workers.unfold', { name: props.name })}
      onClick={(e) => {
        e.stopPropagation();
        props.onToggle();
      }}
      // a double-click here is two folds, not a rename
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <span aria-hidden data-helpers-caret>
        {t('projects.caret')}
      </span>
      <span>{t('workers.rollup', { n: workers.length })}</span>
      <WorkerCountsLine workers={workers} />
    </button>
  );
}

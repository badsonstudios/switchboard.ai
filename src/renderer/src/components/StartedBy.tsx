// A session another session started (#1800), on the Sessions list: the
// "started by" line on the worker's own row, and the count on its starter's.
//
// Both are spans, never buttons: they sit INSIDE the row's own button, and a
// button inside a button is not a thing. The jump from a worker to its
// starter is a click the row itself reads (`startedChipClicked`).
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useStartedBy, useStartedCounts, type StartedCounts } from '../lib/started-sessions';

/** Was this click on a row's "started by" line? The row then opens the starter instead of itself. */
export function startedChipClicked(target: EventTarget | null): boolean {
  // `closest` exists on every Element of every document; `instanceof Element`
  // is false for a node that belongs to a popped-out window's document
  const el = target as { closest?: (sel: string) => unknown } | null;
  return typeof el?.closest === 'function' && el.closest('[data-started-by]') != null;
}

/**
 * "started by Orchestrator", plus its one report once it has made it. Nothing for an ordinary session.
 * `onlyReport`: a tree that is drawn says who started it already, so only the report is left (issue 2198).
 */
export function StartedChip(props: { cardId: string; onlyReport?: boolean }): React.JSX.Element | null {
  const { t } = useTranslation();
  const by = useStartedBy(props.cardId);
  if (!by || (props.onlyReport && !by.reported)) return null;
  return (
    <span
      className="started-chip"
      data-started-by={by.cardId}
      data-started-reported={by.reported ?? ''}
      title={t('started.chipHint', { session: by.name })}
    >
      {!props.onlyReport && <span>{t('started.by', { session: by.name })}</span>}
      {by.reported ? (
        <span className="started-count" data-started-state={by.reported}>
          {t(`started.reported.${by.reported}`)}
        </span>
      ) : null}
    </span>
  );
}

const ORDER = ['working', 'waiting', 'idle', 'ended', 'done', 'failed', 'blocked'] as const satisfies ReadonlyArray<
  keyof StartedCounts
>;

/**
 * "3 sessions: 2 working · 1 done" on the row of the session that started
 * them, and "waiting on them" while it has nothing else to do. Nothing for a
 * session that started none. `onlyReported`: nothing until one has reported.
 */
export function StartedRollup(props: { cardId: string; idle: boolean; onlyReported?: boolean }): React.JSX.Element | null {
  const { t } = useTranslation();
  const c = useStartedCounts(props.cardId);
  if (c.total === 0 || (props.onlyReported && c.done + c.failed + c.blocked === 0)) return null;
  return (
    <span className="worker-rollup" data-rail-started={props.cardId}>
      <span>{t('started.rollup', { n: c.total })}</span>
      {ORDER.filter((s) => c[s] > 0).map((s) => (
        <span key={s} className="started-count" data-started-state={s} data-started-count={s}>
          {t(`started.count.${s}`, { n: c[s] })}
        </span>
      ))}
      {props.idle && c.open > 0 ? (
        <span className="started-waiting" data-started-waiting>
          {t('started.waitingOn')}
        </span>
      ) : null}
    </span>
  );
}

// The pieces of a PM session's row in the Sessions list (issue 2144): the PM tag
// and the fold for the worker sessions listed under it. On a worker session's
// row, the item it is on. And, where a PM is picked, how its job stands.
//
// Everything inside the row's own button is a span: a button inside a button
// is not a thing. The fold is the one button, and it stands outside it.
//
// EACH PIECE READS ITS OWN SLICE, so a job that moves redraws these spans and
// not the Sessions list around them.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { openJobs } from '../../../shared/pm';
import { boardRow, countedJobs, countsOf, pmState, stageWord, workOfSession, type CountPart, type Tone } from '../../../shared/pm-board';
import { useItemOfWorker, usePmRecord, useWaiting } from '../lib/pm-records';
import { chipWord, summaryWords } from '../lib/pm-view';
import '../theme/pm-board.css';

export interface PmFoldProps {
  /** a PM session's worker sessions, or what any other session has under it (issue 2183) */
  of: 'pm' | 'session';
  folded: boolean;
  /** the id of the list it folds */
  controls: string;
  onToggle: () => void;
}

/** What the arrow takes of a row, the gap after it included (`.pm-fold`, and the row's own 9px). */
export const FOLD_ROOM = 17;

export function PmFold(props: PmFoldProps & { name: string }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="rail-x pm-fold"
      data-row-fold
      data-pm-fold={props.of === 'pm' ? '' : undefined}
      aria-expanded={!props.folded}
      aria-controls={props.controls}
      aria-label={t(props.of === 'pm' ? 'pmBoard.row.fold' : 'rail.tree.fold', { name: props.name })}
      onClick={(e) => {
        e.stopPropagation();
        props.onToggle();
      }}
      // a double-click here is two folds, not a rename
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <span aria-hidden data-folded={props.folded ? 'true' : undefined}>
        {t('projects.caret')}
      </span>
    </button>
  );
}

export function PmTag(props: { id?: string }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <span id={props.id} className="pm-tag" data-pm-tag title={t('pmBoard.row.tagHint')}>
      {t('pmBoard.row.tag')}
    </span>
  );
}

/** One segment per kind of item, as wide as its share of the job. The words beside it say the same. */
export function StageBar(props: { parts: readonly CountPart[]; total: number }): React.JSX.Element {
  return (
    <span aria-hidden className="pm-bar" data-pm-bar>
      {props.parts.map((p) => (
        <span
          key={`${p.tone}:${p.stage ?? ''}`}
          data-tone={p.tone}
          data-count={p.count}
          style={{ inlineSize: `${(p.count / Math.max(1, props.total)) * 100}%` }}
        />
      ))}
    </span>
  );
}

/**
 * "3 working · 1 QA · 1 needs you · 2 done of 8", and the bar under it: a PM in
 * the question which of them something is for (`PmPicker`).
 */
export function PmSummary(props: { cardId: string }): React.JSX.Element | null {
  const { t } = useTranslation();
  const record = usePmRecord(props.cardId);
  const waiting = useWaiting();
  if (!record) return null;
  const state = pmState(record);
  const jobs = countedJobs(record);
  const open = openJobs(record);
  const counts = jobs.length > 0 ? countsOf(jobs, waiting) : undefined;
  const lead =
    state === 'finished'
      ? t('pmBoard.row.finished')
      : open.some((j) => j.state === 'paused')
        ? t('pmBoard.row.paused')
        : open.length > 1
          ? t('pmBoard.row.jobs', { n: open.length })
          : undefined;
  const plain = !counts ? t('pmBoard.row.noJob') : counts.total === 0 ? t('pmBoard.row.noItems') : undefined;
  return (
    <span className="pm-summary" data-pm-summary={props.cardId} data-pm-state={state} title={jobs.map((j) => j.text).join('\n\n') || undefined}>
      <span className="pm-counts">
        {lead && <b>{lead}</b>}
        {plain !== undefined || !counts
          ? plain
          : summaryWords(t, counts).map((w, i) => (
              <React.Fragment key={w.text}>
                {(i > 0 || lead) && <span className="pm-dot">{t('pmBoard.row.join')}</span>}
                <span data-tone={w.tone}>{w.text}</span>
              </React.Fragment>
            ))}
      </span>
      {counts && counts.total > 0 && <StageBar parts={counts.bar} total={counts.total} />}
    </span>
  );
}

/** The id of the item a worker session is on, in front of its name, unless the name begins with it. */
export function WorkerItem(props: { pmCard: string; cardId: string; title: string; id?: string }): React.JSX.Element | null {
  const item = useItemOfWorker(props.pmCard, props.cardId);
  if (!item || namesItem(props.title, item.id)) return null;
  return (
    <span id={props.id} className="pm-item-id" data-pm-item={item.id} title={item.title}>
      {item.id}
    </span>
  );
}

/** "2166 review" says its item, "#2166" or "2166"; "21660 other" does not. */
export function namesItem(title: string, id: string): boolean {
  const bare = (s: string): string => s.trim().replace(/^#/, '').toLowerCase();
  const [name, want] = [bare(title), bare(id)];
  return want !== '' && name.startsWith(want) && !/^[\p{L}\p{N}]/u.test(name.slice(want.length));
}

/**
 * Where a worker session's item stands: "QA", "waiting for you", "done". Undefined
 * when its session's own state is the news: no item, or it has stopped, crashed
 * or is waiting on the user itself, which the row already says in its own word.
 */
export function useItemWord(
  pmCard: string | undefined,
  cardId: string,
  status: string | undefined
): { tone: Tone; word: string; /** the word is the stage's own name */ stage: boolean; /** why it is the user's move */ reason?: string } | undefined {
  const { t } = useTranslation();
  const on = workOfSession(usePmRecord(pmCard), cardId);
  if (!on) return undefined;
  // (a sleeping one keeps the stage: its item is where it was, and a click wakes it)
  if (!['working', 'starting', 'idle', 'done', 'background', 'suspended'].includes(status ?? '')) return undefined;
  // its own state, not a sibling's: the other session on this item says its own
  const row = boardRow(on.job, on.item, () => undefined);
  const word = chipWord(t, row);
  const stage = !row.item.ending && !row.move;
  const reason = row.move && row.move.tone !== 'needs' ? { reason: row.move.reason } : {};
  return { tone: row.tone, word: stage ? stageWord(word) : word.toLowerCase(), stage, ...reason };
}

// The parts of the board around the items (issue 2147): Pause, Resume and Stop
// in its header, why the job is paused, and under the items what was not closed
// after an item ended, and the jobs this PM session ran before.
//
// Main holds every rule. The buttons ask (`pm:control`) and the record that is
// pushed back is what the board draws, so a refusal changes nothing here.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { answered } from '../../../shared/ipc/refusal';
import { ranInOwnTree, type ItemLeft, type Job, type JobControl, type JobItem } from '../../../shared/pm';
import { jobCounts, type WaitingOf } from '../../../shared/pm-board';
import { resetWhen } from '../lib/plan-limit-view';
import { openPmEdit, pmRefusalWords } from '../lib/pm-role';
import { summaryWords } from '../lib/pm-view';
import { openSessionLink } from '../lib/session-link';
import { sessionStore } from '../store/session-store';

/** a glyph, not a word: hidden from a screen reader, which hears `aria-expanded` */
const FOLD = '\u25BE';

const time = (iso: string | undefined, now: number): string => (iso ? resetWhen(Date.parse(iso), now) : '');

/** Edit, and Pause and Stop for a job that runs or Resume (and Stop) for one that is paused; nothing once it has finished. */
export function JobButtons(props: { cardId: string; job: Job; onSaid: (words: string) => void }): React.JSX.Element | null {
  const { t } = useTranslation();
  const [busy, setBusy] = React.useState(false);
  const { job } = props;
  if (job.state === 'finished') return null;
  const stopped = job.paused?.why === 'stop';
  const shown: JobControl[] = job.state === 'paused' ? ['resume', ...(stopped ? [] : ['stop' as const])] : ['pause', 'stop'];
  const ask = async (what: JobControl): Promise<void> => {
    setBusy(true);
    try {
      const r = answered(await window.switchboard?.pm?.control?.(props.cardId, what));
      if (!r) props.onSaid(t('pmBoard.control.noAnswer'));
      else if (!r.ok) props.onSaid(r.reason === 'not-running' ? t('pmBoard.control.notRunning') : pmRefusalWords(t, r));
      else props.onSaid(what === 'stop' && r.asked !== undefined && job.items.length > 0 ? t('pmBoard.control.asked', { n: r.asked }) : '');
    } catch {
      props.onSaid(t('pmBoard.control.noAnswer'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="group" aria-label={t('pmBoard.control.label')} className="pmb-control">
      <button
        type="button"
        data-pm-edit-job
        title={t('pmBoard.control.editHint')}
        onClick={(e) => openPmEdit(props.cardId, e.currentTarget.ownerDocument.defaultView ?? undefined)}
      >
        {t('pmBoard.control.edit')}
      </button>
      {shown.map((what) => (
        <button
          key={what}
          type="button"
          data-pm-control={what}
          title={t(`pmBoard.control.${what}Hint`)}
          disabled={busy}
          onClick={() => void ask(what)}
        >
          {t(`pmBoard.control.${what}`)}
        </button>
      ))}
    </div>
  );
}

/** Why nothing new is started, and what ends that. */
export function PausedLine(props: { job: Job; now: number }): React.JSX.Element | null {
  const { t } = useTranslation();
  const p = props.job.paused;
  if (props.job.state !== 'paused' || !p) return null;
  return (
    <p className="pmb-paused" data-pm-paused={p.why}>
      {t(`pmBoard.paused.${p.why}`, {
        when: time(p.at, props.now),
        percent: p.percent ?? 0,
        reset: time(p.resetsAt, props.now),
      })}
    </p>
  );
}

const subscribeStore = (l: () => void): (() => void) => sessionStore.subscribe(l);

/** Items named in the line about worktrees that a start command made; the rest are counted. */
const OWN_NAMED = 10;

/** What the setting said to close or remove after an item ended, and that is still there. */
export function LeftOpen(props: { job: Job }): React.JSX.Element | null {
  const { t } = useTranslation();
  // a session that was closed since is not open any more, whoever closed it
  const open = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore
      .getState()
      .sessions.map((s) => s.id)
      .join('\n')
  );
  const cards = new Set(open.split('\n'));
  const lines = props.job.items.flatMap((item) => linesOf(item, cards));
  // one line for them all: where the command put each worktree is not known here
  const own = props.job.items.filter((i) => i.after !== undefined && i.after.rule !== 'keep' && ranInOwnTree(props.job, i)).map((i) => i.id);
  if (lines.length === 0 && own.length === 0) return null;
  return (
    <section className="pmb-left" data-pm-left aria-label={t('pmBoard.left.label')}>
      <h3>{t('pmBoard.left.label')}</h3>
      <ul>
        {lines.map(({ item, left }) => (
          <li key={`${item.id}/${left ? `${left.what}/${left.cardId}` : 'finish'}`} data-pm-left-item={item.id} data-why={left?.why ?? 'finish'}>
            {!left ? (
              t('pmBoard.left.finish', { item: item.id })
            ) : left.what === 'session' ? (
              <>
                <button type="button" className="pmb-link" onClick={() => void openSessionLink(left.cardId, 'pm-board')}>
                  {left.name}
                </button>{' '}
                {t(`pmBoard.left.session.${left.why}`, { item: item.id })}
              </>
            ) : (
              <span title={left.folder}>
                {t('pmBoard.left.worktree', { item: item.id, name: folderName(left.folder), why: t(`pmBoard.left.kept.${left.why}`) })}
              </span>
            )}
          </li>
        ))}
        {own.length > 0 && (
          <li data-pm-left-own>
            {t('pmBoard.left.own', { items: own.slice(0, OWN_NAMED).join(', '), more: Math.max(0, own.length - OWN_NAMED) })}
          </li>
        )}
      </ul>
    </section>
  );
}

function linesOf(item: JobItem, cards: ReadonlySet<string>): { item: JobItem; left?: ItemLeft }[] {
  if (item.after?.step === 'finish') return [{ item }];
  return (item.after?.left ?? []).filter((l) => l.what === 'worktree' || cards.has(l.cardId)).map((left) => ({ item, left }));
}

const folderName = (folder: string): string => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;

/** The jobs before this one, newest first. One opens to the board it had. */
export function PastJobs(props: {
  past: readonly Job[];
  waiting: WaitingOf;
  now: number;
  children: (job: Job) => React.ReactNode;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const [shown, setShown] = React.useState<string | null>(null);
  if (props.past.length === 0) return null;
  return (
    <section className="pmb-past" data-pm-past aria-label={t('pmBoard.past.label')}>
      <h3>{t('pmBoard.past.label')}</h3>
      {[...props.past].reverse().map((job) => (
        <div key={job.id} data-pm-past-job={job.id}>
          <button
            type="button"
            className="pmb-past-job"
            aria-expanded={shown === job.id}
            onClick={() => setShown(shown === job.id ? null : job.id)}
          >
            <span aria-hidden="true" className="pmb-past-fold" data-folded={shown === job.id ? undefined : 'true'}>
              {FOLD}
            </span>
            <span className="pmb-past-text" title={job.text}>
              {job.text}
            </span>
            <span className="pmb-past-count">
              {job.items.length === 0
                ? t('pmBoard.past.empty')
                : summaryWords(t, jobCounts(job, props.waiting)).map((w, i) => (
                    <React.Fragment key={w.text}>
                      {i > 0 && t('pmBoard.row.join')}
                      <span data-tone={w.tone}>{w.text}</span>
                    </React.Fragment>
                  ))}
            </span>
            <span className="pmb-past-when">{time(job.finishedAt, props.now)}</span>
          </button>
          {shown === job.id && (
            <div className="pmb-past-board">
              {job.items.length > 0 && props.children(job)}
              <LeftOpen job={job} />
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

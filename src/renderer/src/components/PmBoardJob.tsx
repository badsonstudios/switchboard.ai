// The parts of the board around the items (issue 2147): Pause, Resume and Stop
// in its header, why the work is paused, the strip of the jobs and what shows one
// of them alone (issue 2255), and under the items what was not closed after an
// item ended, and Finished jobs.
//
// Main holds every rule. The buttons ask (`pm:control`) and the record that is
// pushed back is what the board draws, so a refusal changes nothing here.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { answered } from '../../../shared/ipc/refusal';
import { effectivePolicy, openJobs, pausedWeeks, ranInOwnTree, type ItemLeft, type Job, type JobControl, type JobItem, type PmRecord } from '../../../shared/pm';
import { jobControls, jobCounts, jobStands, type UserMove, type WaitingOf } from '../../../shared/pm-board';
import { aiLook, getAisState, subscribeAis } from '../lib/ais-store';
import { resetWhen } from '../lib/plan-limit-view';
import { usePmSettings } from '../lib/pm-records';
import { pmRefusalWords } from '../lib/pm-refusals';
import { stoppedWords } from '../lib/pm-role';
import { summaryWords } from '../lib/pm-view';
import { openSessionLink } from '../lib/session-link';
import { sessionStore } from '../store/session-store';

/** what an item can wait for the user with, in the order it is said */
const MOVES = ['needs', 'stuck', 'waiting'] as const satisfies readonly UserMove['tone'][];

/** a glyph, not a word: hidden from a screen reader, which hears `aria-expanded` */
const FOLD = '\u25BE';

const time = (iso: string | undefined, now: number): string => (iso ? resetWhen(Date.parse(iso), now) : '');

/** Pause and Stop for work that goes on, Resume (and Stop) for work that is paused; nothing when no job is open. */
export function JobButtons(props: { record: PmRecord; onSaid: (words: string) => void }): React.JSX.Element | null {
  const { t } = useTranslation();
  const [busy, setBusy] = React.useState(false);
  const { cardId } = props.record;
  const open = openJobs(props.record);
  if (open.length === 0) return null;
  const items = open.some((j) => j.items.length > 0);
  const ask = async (what: JobControl): Promise<void> => {
    setBusy(true);
    try {
      const r = answered(await window.switchboard?.pm?.control?.(cardId, what));
      if (!r) props.onSaid(t('pmBoard.control.noAnswer'));
      else if (!r.ok) props.onSaid(r.reason === 'not-running' ? t('pmBoard.control.notRunning') : pmRefusalWords(t, r));
      else props.onSaid(what === 'stop' && r.asked !== undefined && items ? stoppedWords(t, r) : '');
    } catch {
      props.onSaid(t('pmBoard.control.noAnswer'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="group" aria-label={t('pmBoard.control.label')} className="pmb-control">
      {jobControls(props.record).map((what) => (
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
export function PausedLine(props: { record: PmRecord; now: number }): React.JSX.Element | null {
  const { t } = useTranslation();
  const ais = React.useSyncExternalStore(subscribeAis, getAisState);
  const p = openJobs(props.record).find((j) => j.state === 'paused')?.paused;
  if (!p) return null;
  const weeks = pausedWeeks(p);
  return (
    <p className="pmb-paused" data-pm-paused={p.why}>
      {t(weeks.length > 1 ? 'pmBoard.paused.weeks' : `pmBoard.paused.${p.why}`, {
        when: time(p.at, props.now),
        // whose week it is, each on its own (issue 2345)
        weeks: weeks.map((w) => t('pmBoard.paused.weekOf', { percent: w.percent ?? 0, ai: aiLook(ais, w.ai, '').name })).join('; '),
        reset: time(weeks.flatMap((w) => w.resetsAt ?? []).sort().at(-1), props.now),
      })}
    </p>
  );
}

export function Fact(props: { name: string; fact: string; hint?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div data-pm-fact={props.fact} title={props.hint}>
      <dt>{props.name}</dt>
      <dd>{props.children}</dd>
    </div>
  );
}

/** "Job 3"; undefined for a job from before they had numbers. */
export const jobLabel = (t: TFunction, job: Job): string | undefined =>
  job.no === undefined ? undefined : t('pmBoard.jobNo', { n: job.no });

function JobNo(props: { job: Job }): React.JSX.Element | null {
  const { t } = useTranslation();
  const label = jobLabel(t, props.job);
  return label ? (
    <span className="pmb-job-no" data-pm-job-no={props.job.no}>
      {label}
    </span>
  ) : null;
}

/** What was said about this job alone, in whoever's words it was. */
function Instruction(props: { job: Job }): React.JSX.Element | null {
  const { t } = useTranslation();
  if (!props.job.instruction) return null;
  return (
    <p className="pmb-instruction" data-pm-instruction>
      {t('pmBoard.instruction', { text: props.job.instruction })}
    </p>
  );
}

/** How the job is getting on, when that is not simply "running". */
function stateOf(job: Job): 'paused' | 'splitting' | 'wrap-up' | 'reporting' | undefined {
  if (job.state === 'finished') return job.report === 'wrap-up' ? 'wrap-up' : 'reporting';
  if (job.state === 'paused') return 'paused';
  return job.items.length === 0 ? 'splitting' : undefined;
}

/**
 * The jobs still on the board, one line each. A click shows that job's items
 * alone, and another click on it shows them all again. With one job there is
 * nothing to leave out, so it is no button.
 */
export function JobsStrip(props: {
  jobs: readonly Job[];
  waiting: WaitingOf;
  only?: string;
  onOnly: (jobId: string | null) => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  if (props.jobs.length === 0) return null;
  const pickable = props.jobs.length > 1;
  return (
    <section className="pmb-jobs" data-pm-jobs aria-label={t('pmBoard.jobs.label')}>
      <h3>{t('pmBoard.jobs.label')}</h3>
      <ul>
        {props.jobs.map((job) => {
          const stands = jobStands(job, props.waiting);
          const { left } = stands;
          const state = stateOf(job);
          const on = props.only === job.id;
          const inside = (
            <>
              <JobNo job={job} />
              <span className="pmb-jobs-text">{job.text}</span>
              <span className="pmb-jobs-by" data-pm-job-by={job.by ?? 'user'}>
                {t(`pmBoard.jobs.by.${job.by ?? 'user'}`)}
              </span>
              {job.items.length > 0 && (
                <span className="pmb-jobs-left" data-pm-job-left={left}>
                  {t('pmBoard.jobs.left', { n: left, total: job.items.length })}
                </span>
              )}
              {MOVES.filter((m) => stands[m] > 0).map((m) => (
                <span key={m} className="pmb-jobs-needs" data-tone={m} data-pm-job-move={m} data-pm-job-needs={m === 'needs' ? stands.needs : undefined}>
                  {t(`pmBoard.count.${m}`, { n: stands[m] })}
                </span>
              ))}
              {state && (
                <span className="pmb-jobs-state" data-pm-job-state={state}>
                  {t(`pmBoard.jobs.state.${state}`)}
                </span>
              )}
            </>
          );
          return (
            <li key={job.id} data-pm-job={job.id}>
              {pickable ? (
                <button
                  type="button"
                  className="pmb-jobs-line"
                  data-pm-job-pick
                  aria-pressed={on}
                  title={t(on ? 'pmBoard.jobs.allHint' : 'pmBoard.jobs.onlyHint', { text: job.text })}
                  onClick={() => props.onOnly(on ? null : job.id)}
                >
                  {inside}
                </button>
              ) : (
                <div className="pmb-jobs-line" title={job.text}>
                  {inside}
                </div>
              )}
              <Instruction job={job} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Which job is shown alone, the way back, and what is out of sight that is the
 * user's move. The status line is there without a filter too, empty: words that come
 * together with their live region are often not read out.
 */
export function FilterBar(props: { job?: Job; moves: readonly Record<UserMove['tone'], number>[]; onAll: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const { job } = props;
  return (
    <div className={job && 'pmb-filter'} data-pm-filter={job?.id}>
      <span role="status">
        {job && t('pmBoard.filter.only', { job: jobLabel(t, job) ?? job.text })}
        {job &&
          MOVES.map((m) => {
            const n = props.moves.reduce((sum, s) => sum + s[m], 0);
            return n === 0 ? null : (
              <React.Fragment key={m}>
                {' '}
                <span data-tone={m} data-pm-filter-move={m} data-pm-filter-needs={m === 'needs' ? n : undefined}>
                  {t(`pmBoard.filter.${m}`, { n })}
                </span>
              </React.Fragment>
            );
          })}
      </span>
      {job && (
        <button type="button" data-pm-filter-all onClick={props.onAll}>
          {t('pmBoard.filter.all')}
        </button>
      )}
    </div>
  );
}

/** What one job goes by. They can differ from job to job, so they are said when one is shown. */
export function JobFacts(props: { job: Job }): React.JSX.Element {
  const { t } = useTranslation();
  const { job } = props;
  const policy = effectivePolicy(usePmSettings(), job);
  const merge = t(`pmBoard.merge.${policy.mergePolicy}`);
  return (
    <dl className="pmb-facts" data-pm-job-facts={job.id}>
      <Fact name={t('pmBoard.template')} fact="template">
        {job.template.name}
      </Fact>
      <Fact name={t('pmBoard.merge.label')} fact="merge" hint={policy.mergeFellBack ? t('pmBoard.merge.fellBackHint') : undefined}>
        {policy.mergeFellBack ? t('pmBoard.merge.fellBack', { merge }) : merge}
      </Fact>
      {job.start && job.start.command !== '' && (
        <Fact name={t('pmBoard.command')} fact="command">
          <code>{job.start.command}</code>
        </Fact>
      )}
    </dl>
  );
}

const subscribeStore = (l: () => void): (() => void) => sessionStore.subscribe(l);

/** Items named in the line about worktrees that a start command made; the rest are counted. */
const OWN_NAMED = 10;

/** The cards there are now: a session that was closed since is not open any more, whoever closed it. */
function useOpenCards(): ReadonlySet<string> {
  const open = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore
      .getState()
      .sessions.map((s) => s.id)
      .join('\n')
  );
  return React.useMemo(() => new Set(open.split('\n')), [open]);
}

/** What the setting said to close or remove after an item ended, and that is still there. */
export function LeftOpen(props: { jobs: readonly Job[] }): React.JSX.Element | null {
  const { t } = useTranslation();
  const cards = useOpenCards();
  const lines = props.jobs.flatMap((job) => job.items.flatMap((item) => linesOf(item, cards)));
  // one line for them all: where the command put each worktree is not known here
  const own = props.jobs.flatMap((job) =>
    job.items.filter((i) => i.after !== undefined && i.after.rule !== 'keep' && ranInOwnTree(job, i)).map((i) => i.id)
  );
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

/** Is something of this job still open, or on the disk, that an ended item left? For its folded row. */
function leftSome(job: Job, cards: ReadonlySet<string>): boolean {
  return job.items.some((item) => linesOf(item, cards).length > 0);
}

/** Newest first, by the time that is shown on them: a job can leave the board later than one that finished after it. */
function newestFirst(past: readonly Job[]): Job[] {
  const at = (j: Job): number => Date.parse(j.finishedAt ?? j.startedAt) || 0;
  return [...past].reverse().sort((a, b) => at(b) - at(a));
}

/** The jobs that have been reported, newest first, each with its items. One opens to what it did. */
export function FinishedJobs(props: {
  past: readonly Job[];
  waiting: WaitingOf;
  now: number;
  children: (job: Job) => React.ReactNode;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const [shown, setShown] = React.useState<string | null>(null);
  const cards = useOpenCards();
  if (props.past.length === 0) return null;
  return (
    <section className="pmb-past" data-pm-past aria-label={t('pmBoard.finished.label')}>
      <h3>{t('pmBoard.finished.label')}</h3>
      {newestFirst(props.past).map((job) => (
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
            <JobNo job={job} />
            <span className="pmb-past-text" title={job.text}>
              {job.text}
            </span>
            <span className="pmb-past-count">
              {job.items.length === 0
                ? t('pmBoard.finished.empty')
                : summaryWords(t, jobCounts(job, props.waiting)).map((w, i) => (
                    <React.Fragment key={w.text}>
                      {i > 0 && t('pmBoard.row.join')}
                      <span data-tone={w.tone}>{w.text}</span>
                    </React.Fragment>
                  ))}
              {shown !== job.id && leftSome(job, cards) && (
                <>
                  {t('pmBoard.row.join')}
                  <span data-pm-past-left>{t('pmBoard.finished.left')}</span>
                </>
              )}
            </span>
            <span className="pmb-past-when">{time(job.finishedAt, props.now)}</span>
          </button>
          {shown === job.id && (
            <div className="pmb-past-board">
              <Instruction job={job} />
              <JobFacts job={job} />
              {job.items.length > 0 && props.children(job)}
              <LeftOpen jobs={[job]} />
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

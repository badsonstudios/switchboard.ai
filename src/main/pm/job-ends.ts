// What follows an ending (issue 2147): the finish command, closing what the
// item leaves by the settings, the wrap-up command, and the final report.
//
// THE ORDER IS THE POINT. An item is recorded as ended FIRST, then its finish
// command runs, and only when that is over is anything closed. A job's report
// is asked for once every item has ended and none of them is still at its
// finish command, or stuck on it. Every step is in the record before it is
// taken, so an app that is quit half way knows where it was.
import { errorText } from '../../shared/error-text';
import {
  allJobs,
  currentJobs,
  lineOf,
  openJobs,
  ruleFor,
  workerOf,
  type ItemAfter,
  type Job,
  type JobItem,
  type JobPolicy,
  type PmRecord,
  type ReportStep,
} from '../../shared/pm';
import { ITEM_REASON_MAX, reportAsk, type ItemEndingKind } from '../../shared/pm-tools';
import { isMidTurn, type SessionStatus } from '../../shared/sessions';
import type { Logger } from '../log/logger';
import type { NoticeText } from '../sessions/started-sessions';
import { ItemCloser, afterFor, type ItemRef } from './item-close';
import type { HookResult, PmHooks } from './job-hooks';
import { jobName } from './prompts';

/** The job records, as the parts of a PM session's life read and change them. */
export interface JobBook {
  /** every card with a record or the role */
  cards(): string[];
  record(cardId: string): PmRecord;
  /** change one job, the current one or a past one; undefined from `f` = leave it */
  change(cardId: string, jobId: string, f: (job: Job) => Job | undefined): Job | undefined;
}

export interface JobEndsDeps {
  book: JobBook;
  closer: ItemCloser;
  hooks?: PmHooks;
  policy(job: Job): Pick<JobPolicy, 'whenDone' | 'whenFailed'>;
  /** a prompt for a session, now or when it is ready; false when it is not running */
  tell(cardId: string, text: NoticeText, onSent?: () => void, onLost?: () => void): boolean;
  /** is the PM in a turn now, or still starting (`pmInTurn`)? */
  inTurn(cardId: string): boolean;
  /** the user made it a plain session (issue 2352): what it owes waits until it is a PM again */
  isPlain(cardId: string): boolean;
  /** worker sessions the user closed that this PM session has not been told of (issue 2223) */
  closed?(cardId: string): { names: string[]; said(): void } | undefined;
  /** what this PM signs a report with: its name, when its project has other PMs */
  signs?(cardId: string): string | undefined;
  stamp(): string;
  log: Logger;
  recoverMs?: number;
}

/** After the app has opened, before the closing that was left over is taken up again. */
const RECOVER_MS = 30_000;
/** its turn is over, or it has just opened */
const READY: ReadonlySet<SessionStatus> = new Set<SessionStatus>(['idle', 'done']);

/**
 * May nothing be put to this PM as a turn of its own yet? One that is still starting
 * counts: what it is told now waits, and goes in with the first status it reports,
 * which would be taken for the end of that turn.
 */
export const pmInTurn = (status: SessionStatus | undefined): boolean =>
  isMidTurn(status) || status === 'needs-input' || status === 'starting';

const itemWith = (job: Job, itemId: string, change: (i: JobItem) => JobItem): Job => ({
  ...job,
  items: job.items.map((i) => (i.id === itemId ? change(i) : i)),
});
const withAfter = (item: JobItem, after: ItemAfter | undefined): JobItem => {
  const next = { ...item, ...(after ? { after } : {}) };
  if (!after) delete next.after;
  return next;
};
const withReport = (job: Job, report: ReportStep | undefined): Job => {
  const next = { ...job, ...(report ? { report } : {}) };
  if (!report) delete next.report;
  return next;
};
const withNote = (job: Job, note: string): Job => {
  const next = { ...job, ...(note ? { reportNote: note } : {}) };
  if (!note) delete next.reportNote;
  return next;
};

/** Nothing is left to come of this job: its report is written, and no finish command of an item is at work or stuck. */
export function isOver(job: Job): boolean {
  return (
    job.state === 'finished' &&
    (job.report === undefined || job.report === 'written') &&
    !job.items.some((i) => i.after?.step === 'finish' || i.after?.step === 'stuck')
  );
}

/**
 * An item of a job that is a past one: the PM can no longer change it, so one
 * that is stuck on its finish command would wait for ever and hold its folder.
 * Its sessions and its worktree are left for the user.
 */
export function leftAsItIs(job: Job): Job {
  return { ...job, items: job.items.map((i) => (i.after?.step === 'stuck' ? { ...i, after: { step: 'over', rule: 'keep', left: [] } } : i)) };
}

export class JobEnds {
  /** jobs whose report has been put to a session that has not taken it yet */
  private readonly asking = new Set<string>();
  /** the wrap-up run each job is waiting for: a job that was reopened and finished again has a newer one */
  private readonly wrapping = new Map<string, object>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private stopped = false;

  constructor(private readonly deps: JobEndsDeps) {}

  /** The first step of an ending, to be saved together with it. */
  first(job: Job, kind: ItemEndingKind): ItemAfter | undefined {
    return afterFor(ruleFor(this.deps.policy(job), kind), kind === 'done' && !!this.deps.hooks?.finishItem);
  }

  /** An item has ended and that is saved: take it from there. `now`: the caller itself is to write the report. */
  ended(ref: ItemRef): 'now' | 'later' | undefined {
    const at = this.at(ref);
    if (!at) return undefined;
    if (at.item.after?.step === 'finish') {
      const run = this.start(() =>
        this.deps.hooks?.finishItem?.({ pmCard: ref.pmCard, job: at.job, item: at.item, ...one('worker', workerOf(at.item)) })
      );
      if (run) void run.then((r) => this.finishOver(ref, r));
      else this.carryOn(ref);
    } else if (at.item.after?.step === 'close') void this.deps.closer.run(ref);
    return this.report(ref.pmCard, ref.jobId, true);
  }

  /**
   * The user closed the item's worker session, and the item ended with it (issue
   * 2223): no command of the project runs, and what is left of it is closed once
   * that card is gone. All there is to do here is a job that is finished by it.
   */
  endedByClose(ref: ItemRef): void {
    this.report(ref.pmCard, ref.jobId, false);
  }

  /** The PM session changed an item: one that was stuck and no longer needs the user goes on. */
  updated(ref: ItemRef): void {
    const at = this.at(ref);
    if (at?.item.after?.step !== 'stuck' || at.item.needsYou) return;
    this.carryOn(ref);
    this.report(ref.pmCard, ref.jobId, false);
  }

  /** The app has opened: what was under way when it closed. */
  recover(): void {
    for (const cardId of this.deps.book.cards()) {
      const r = this.deps.book.record(cardId);
      for (const job of allJobs(r)) {
        for (const item of job.items) {
          const ref = { pmCard: cardId, jobId: job.id, itemId: item.id };
          if (item.after?.step === 'finish') {
            this.stuck(ref, 'switchboard was closed while the finish command was running, so nothing was closed. See whether it got through');
          } else if (item.after?.step === 'close') this.later(() => this.deps.closer.moved(ref));
        }
        // that turn is long over: what the session says next is something else
        if (job.report === 'written') this.mark(cardId, job.id, undefined);
        if (!currentJobs(r).includes(job)) continue;
        // a command that was cut off is over, and the report has to say so
        if (job.report === 'wrap-up') this.deps.book.change(cardId, job.id, (j) => withNote(withReport(j, 'owed'), CUT_OFF));
        // a turn that was cut off has not written it
        else if (job.report === 'asked') this.mark(cardId, job.id, 'owed');
      }
    }
  }

  /** A session moved. `cardId` may be a PM session's or a worker session's. */
  moved(cardId: string, to: SessionStatus): void {
    // quitting: a turn that ends now is cut off, and a report in it was not written
    if (this.stopped) return;
    const r = this.deps.book.record(cardId);
    const jobs = currentJobs(r);
    // the report is said, and its job has left the board; what the session says from here on is something else
    if (to === 'working') for (const job of allJobs(r)) if (job.report === 'written') this.mark(cardId, job.id, undefined);
    // what this turn was about first: asking for the next report begins another one
    if (READY.has(to)) for (const job of jobs) if (job.report === 'asked') this.mark(cardId, job.id, 'written');
    if (READY.has(to)) for (const job of jobs) if (job.report === 'owed') this.report(cardId, job.id, false);
  }

  /** A plain session is a PM again: the reports it owes are asked for now, or when it is ready. */
  back(cardId: string): void {
    for (const job of currentJobs(this.deps.book.record(cardId))) if (job.report === 'owed') this.report(cardId, job.id, false);
  }

  /** A PM session's process is gone: a report it was in the middle of was not written. */
  gone(cardId: string): void {
    if (this.stopped) return;
    for (const job of currentJobs(this.deps.book.record(cardId))) if (job.report === 'asked') this.mark(cardId, job.id, 'owed');
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.deps.closer.stop();
  }

  // ── an item's finish command ──────────────────────────────────────────────

  private finishOver(ref: ItemRef, r: HookResult): void {
    // cut off by the quit: `recover` says so when the app is back
    if (this.stopped || this.at(ref)?.item.after?.step !== 'finish') return;
    if (r.ok) this.carryOn(ref);
    else {
      const why = lineOf(r.needsYou, ITEM_REASON_MAX) || 'the finish command did not go through';
      this.stuck(ref, why);
      this.deps.tell(
        ref.pmCard,
        `[switchboard: item "${ref.itemId}" is done, but the project's finish command did not go through, so nothing was ` +
          `closed. It says: ${why}. The item is marked as needing the user. Tell them. Once they have told you here that it is ` +
          'put right, clear needs_you on the item with update_item, and switchboard closes its sessions the way the settings ' +
          'say. Before they have written to you, that is refused.]'
      );
    }
    this.report(ref.pmCard, ref.jobId, false);
  }

  private stuck(ref: ItemRef, reason: string): void {
    this.change(ref, (i) => ({
      ...i,
      needsYou: { reason, at: this.deps.stamp() },
      after: { step: 'stuck', rule: i.after?.rule ?? 'keep', left: [] },
    }));
    // nobody can put that right in a job that is over
    if (!this.current(ref.pmCard, ref.jobId)) this.deps.book.change(ref.pmCard, ref.jobId, leftAsItIs);
  }

  /** The finish command is over, or there was none: now what the setting says. */
  private carryOn(ref: ItemRef): void {
    const rule = this.at(ref)?.item.after?.rule;
    if (!rule) return;
    this.change(ref, (i) => withAfter(i, afterFor(rule, false)));
    void this.deps.closer.run(ref);
  }

  // ── the wrap-up command and the final report ──────────────────────────────

  private report(cardId: string, jobId: string, inCall: boolean): 'now' | 'later' | undefined {
    const job = this.current(cardId, jobId);
    // a job that is a past one by now is over for its PM too
    if (this.stopped || job?.state !== 'finished' || job.items.length === 0) return undefined;
    if (job.items.some((i) => i.after?.step === 'finish' || i.after?.step === 'stuck')) return 'later';
    if (job.report === 'wrap-up') return 'later';
    if (job.report !== undefined && job.report !== 'owed') return undefined;
    if (job.report === undefined && this.deps.hooks?.wrapUpJob) {
      this.mark(cardId, jobId, 'wrap-up');
      const mine = {};
      this.wrapping.set(jobId, mine);
      const wanted = (): boolean => {
        return !this.stopped && this.wrapping.get(jobId) === mine && this.current(cardId, jobId)?.report === 'wrap-up';
      };
      const run = this.start(() => this.deps.hooks?.wrapUpJob?.({ pmCard: cardId, job, wanted }));
      if (run) {
        void run.then((r) => {
          if (!wanted()) return;
          this.wrapping.delete(jobId);
          // with the job, not in memory: the PM session may not be there to hear it before the app is closed
          this.deps.book.change(cardId, jobId, (j) => withNote(withReport(j, 'owed'), wrapUpNote(r)));
          this.ask(cardId, jobId);
        });
        return 'later';
      }
    }
    if (inCall) {
      this.mark(cardId, jobId, 'asked');
      return 'now';
    }
    this.mark(cardId, jobId, 'owed');
    this.ask(cardId, jobId);
    return 'later';
  }

  /**
   * Ask for the report by a prompt. Not running, or in a turn: it stays owed, and
   * is asked for when the session is ready (`moved`). The turn that ends next is
   * then the report's own, and not one that was about another job.
   */
  private ask(cardId: string, jobId: string): void {
    if (this.asking.has(jobId) || this.deps.inTurn(cardId) || this.deps.isPlain(cardId)) return;
    const job = this.current(cardId, jobId);
    if (!job) return;
    this.asking.add(jobId);
    const note = job.reportNote;
    const closed = this.deps.closed?.(cardId);
    const words = `[switchboard: ${closed?.names.length ? closedNote(closed.names) : ''}${this.asks(cardId, job)}${note ? ` ${note}` : ''}]`;
    const told = this.deps.tell(
      cardId,
      // it may have waited behind the user's own first words after a start
      () => (this.deps.inTurn(cardId) || this.deps.isPlain(cardId) ? undefined : words),
      () => {
        this.asking.delete(jobId);
        closed?.said();
        this.deps.book.change(cardId, jobId, (j) => (j.report === 'owed' ? withNote(withReport(j, 'asked'), '') : undefined));
      },
      () => this.asking.delete(jobId)
    );
    if (!told) this.asking.delete(jobId);
  }

  /** What asks for the report on this job. */
  asks(cardId: string, job: Job): string {
    return reportAsk(jobName(job), openJobs(this.deps.book.record(cardId)).some((j) => j.id !== job.id), this.deps.signs?.(cardId));
  }

  // ── small things ──────────────────────────────────────────────────────────

  private current(cardId: string, jobId: string): Job | undefined {
    return currentJobs(this.deps.book.record(cardId)).find((j) => j.id === jobId);
  }

  /** A hook's run, never rejecting; undefined when there is nothing to wait for. */
  private start(run: () => Promise<HookResult> | undefined): Promise<HookResult> | undefined {
    const wrong = (err: unknown): HookResult => {
      this.deps.log.error('pm: a project command threw', { error: errorText(err) });
      return { ok: false, needsYou: `the command could not be run: ${errorText(err)}` };
    };
    try {
      return run()?.catch(wrong);
    } catch (err) {
      return Promise.resolve(wrong(err));
    }
  }

  private at(ref: ItemRef): { job: Job; item: JobItem } | undefined {
    const job = allJobs(this.deps.book.record(ref.pmCard)).find((j) => j.id === ref.jobId);
    const item = job?.items.find((i) => i.id === ref.itemId);
    return job && item?.ending ? { job, item } : undefined;
  }

  private change(ref: ItemRef, f: (i: JobItem) => JobItem): void {
    this.deps.book.change(ref.pmCard, ref.jobId, (j) => itemWith(j, ref.itemId, f));
  }

  private mark(cardId: string, jobId: string, report: ReportStep | undefined): void {
    this.deps.book.change(cardId, jobId, (j) => (j.report === report ? undefined : withReport(j, report)));
  }

  private later(run: () => void): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      run();
    }, this.deps.recoverMs ?? RECOVER_MS);
    t.unref?.();
    this.timers.add(t);
  }
}

/** The app was closed while the wrap-up command waited for its turn, or ran: nobody knows how far it got. */
const CUT_OFF =
  "Switchboard was closed before the project's wrap-up command was over, and does not run it again. Say so in the report, as " +
  'something that waits for the user, with what you can see of it that did and did not get done.';

/** Why the job is over, when the PM session was not there to hear it (issue 2223). */
function closedNote(names: readonly string[]): string {
  const one = names.length === 1;
  return (
    `The user closed ${one ? 'this worker session' : 'these worker sessions'} before a report was made: ` +
    `${names.map((n) => `"${n}"`).join(', ')}. An item that was still open ended as cancelled with that. Say so in the report, ` +
    'and do not start that work again unless the user asks. '
  );
}

function wrapUpNote(r: HookResult): string {
  const said = lineOf(r.ok ? (r.note ?? '') : r.needsYou, ITEM_REASON_MAX);
  if (r.ok) return said && `${said}.`;
  return `The project's wrap-up command did not go through; say so in the report, as something that waits for the user. It says: ${said}.`;
}

function one<K extends string, V>(key: K, value: V | undefined): { [k in K]?: V } {
  return value === undefined ? {} : ({ [key]: value } as { [k in K]?: V });
}

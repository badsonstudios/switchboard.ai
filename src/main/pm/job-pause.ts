// Pause, Resume and Stop, and the pause a job takes by itself when the user's
// week is nearly used up (issue 2147).
//
//  * PAUSE is a state and nothing else: nobody is told. The PM session finds
//    out when it next asks for a start, which costs no turn.
//  * STOP is a pause that also asks the worker sessions to wrap up. It never
//    ends one: a session that is cut off half way loses what it was doing.
//  * THE WEEK is read from what the sessions already report. Not knowing never
//    pauses a job, and never resumes one either: only the reset passing, the
//    setting changing, or the user does.
import { type PlanLimitReport, weekOver } from '../../shared/plan-limit';
import type { ItemSession, Job, JobControl, JobPause, PmAnswer, PmRefusal, SlowDown } from '../../shared/pm';
import type { Logger } from '../log/logger';
import { endEmptyJob, pauseJob, resumeJob, setFlag } from './job-record';
import type { JobBook } from './job-ends';

export interface JobPausesDeps {
  book: JobBook;
  slowDown(): SlowDown;
  limits(): Iterable<PlanLimitReport>;
  isRunning(cardId: string): boolean;
  /** what a worker session is doing, in a word (`startedStateOf`) */
  stateOf(cardId: string): string;
  /** `wanted`: asked again when a message that had to wait goes out; false drops it */
  tell(cardId: string, text: string, onSent?: () => void, onLost?: () => void, wanted?: () => boolean): boolean;
  /**
   * The app was closed since this job was paused, and nothing of it has been
   * opened again (issue 2148).
   */
  isAsleep?(cardId: string): boolean;
  /**
   * Open what the job needs, its PM session included, and tell that one
   * everything in one message; `head` says why the job goes on.
   */
  pickUp?(cardId: string, head: string): void;
  /** its job is being picked up just now, and the message with everything is still to come */
  isPickingUp?(cardId: string): boolean;
  now(): number;
  log: Logger;
}

/** Two sessions may name the same reset some minutes apart. */
const SAME_RESET_MS = 60 * 60_000;
/** The longest single wait: a laptop that slept must not wait out what it slept through. */
const WEEK_CHECK_MS = 10 * 60_000;

const no = (reason: PmRefusal, message: string): { ok: false; reason: PmRefusal; message: string } => ({ ok: false, reason, message });

const WRAP_UP =
  '[switchboard: the user has stopped this job. Bring what you are doing to a safe point and save it (in a repository: ' +
  "commit it to this item's own branch; if it has none yet, commit nothing and say which files you changed). Start nothing " +
  'new. Then call report_to_orchestrator once, with what is done and what is left: ' +
  'outcome "done" only if the item really is finished, "blocked" if it is not.]';

const GO_ON =
  'Nothing was started meanwhile. Read the job record with read_job, take in what the worker sessions reported, and carry on ' +
  'from where the job stands.]';

export class JobPauses {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(private readonly deps: JobPausesDeps) {}

  control(cardId: string, what: JobControl): PmAnswer<{ asked?: number }> {
    const job = this.deps.book.record(cardId).job;
    if (!job) return no('no-job', 'This PM session has no job.');
    if (job.state === 'finished') return no('job-finished', 'This job has finished.');
    if (what === 'resume') return this.resume(cardId, job);
    if (what === 'pause') {
      if (job.paused?.why !== 'stop') this.pause(cardId, job, { why: 'user', at: this.stamp() });
      return { ok: true };
    }
    return this.stopJob(cardId, job);
  }

  private stopJob(cardId: string, job: Job): PmAnswer<{ asked?: number }> {
    if (job.paused?.why === 'stop') return { ok: true, asked: 0 };
    if (job.items.length === 0) {
      this.deps.book.change(cardId, job.id, (j) => endEmptyJob(j, this.stamp()));
      this.deps.tell(
        cardId,
        '[switchboard: the user has stopped this job before it had any items, so it is over. Start nothing and add nothing. ' +
          'Say so in one line, and wait for what they ask next.]'
      );
      return { ok: true, asked: 0 };
    }
    const at = this.stamp();
    this.pause(cardId, job, { why: 'stop', at });
    const running = job.items
      .filter((i) => !i.ending)
      .flatMap((i) => i.sessions)
      .filter((s) => this.unreported(s));
    const asked = running.filter((s) => this.askToWrapUp(cardId, job.id, at, s.cardId)).length;
    this.deps.tell(
      cardId,
      `[switchboard: the user has stopped this job. Nothing new is started. ${
        asked === 0
          ? 'No worker session is running.'
          : `The ${asked} worker session${asked === 1 ? '' : 's'} still running ${asked === 1 ? 'was' : 'were'} asked to save ` +
            'the work, stop and report; wait for that, and send no more work.'
      } Then tell the user in a few lines where every item stands. The open items stay open, so the user can resume the job. If ` +
        'they say to drop what is left, end those items as cancelled.]'
    );
    this.deps.log.info('pm: a job was stopped', { cardId, jobId: job.id, asked });
    return { ok: true, asked };
  }

  /** A worker session that was already on its way when the user pressed Stop. */
  began(cardId: string, job: Job, workerCard: string): void {
    if (job.paused?.why === 'stop') this.askToWrapUp(cardId, job.id, job.paused.at, workerCard);
  }

  /**
   * One that is waiting for the user cannot be told yet. When it can, the user
   * may have resumed the job, and then it must not be told to stop.
   */
  private askToWrapUp(cardId: string, jobId: string, at: string, workerCard: string): boolean {
    return this.deps.tell(
      workerCard,
      WRAP_UP,
      () => void this.deps.book.change(cardId, jobId, (j) => setFlag(j, workerCard, 'wrapUp', true)),
      undefined,
      () => {
        const job = this.deps.book.record(cardId).job;
        return job?.id === jobId && job.paused?.why === 'stop' && job.paused.at === at;
      }
    );
  }

  private resume(cardId: string, job: Job): PmAnswer<{ asked?: number }> {
    if (job.state !== 'paused') return { ok: true };
    const asleep = this.deps.isAsleep?.(cardId) === true;
    // on its way, and it is told where everything stands once it is there
    const coming = !asleep && !this.deps.isRunning(cardId) && this.deps.isPickingUp?.(cardId) === true;
    // closed while the app stayed open: Resume is in its menu, and opens it (issue 2172)
    const closed = !asleep && !coming && !this.deps.isRunning(cardId);
    if (closed && !this.deps.pickUp) {
      return no('not-running', 'This PM session is not running, so it could not carry on. Start the session again first.');
    }
    this.go(cardId, job, this.over()?.resetsAt ?? aheadOf(job.paused?.resetsAt, this.deps.now()));
    if (asleep) {
      this.deps.pickUp?.(cardId, 'the user has resumed this job.');
      return { ok: true };
    }
    if (coming) return { ok: true };
    const stopping = job.items
      .filter((i) => !i.ending)
      .flatMap((i) => i.sessions)
      .filter((s) => s.wrapUp && this.unreported(s));
    const still =
      stopping.length === 0
        ? ''
        : `${stopping.map((s) => `"${s.name}"`).join(', ')} had been asked to save the work, stop and report, and still will: ` +
          'when that report is in, send the session a message to go on with its item. ';
    if (closed) {
      this.deps.pickUp?.(cardId, `the user has resumed this job. ${still}`.trimEnd());
      return { ok: true };
    }
    this.deps.tell(cardId, `[switchboard: the user has resumed this job. ${still}${GO_ON}`);
    return { ok: true };
  }

  // ── the week ──────────────────────────────────────────────────────────────

  /** Pause and resume by the week, for every job or for one PM session's. */
  week(only?: string): void {
    if (this.stopped) return;
    const over = this.over();
    for (const cardId of only === undefined ? this.deps.book.cards() : [only]) {
      const job = this.deps.book.record(cardId).job;
      if (!job || job.state === 'finished') continue;
      if (job.state === 'paused' && (job.paused?.why !== 'week' || !this.weekGone(job.paused))) continue;
      if (over && !(job.weekOk && over.resetsAt <= Date.parse(job.weekOk) + SAME_RESET_MS)) {
        this.pause(cardId, job, { why: 'week', at: this.stamp(), percent: over.percent, resetsAt: iso(over.resetsAt) });
      } else if (job.state === 'paused' && this.deps.isAsleep?.(cardId)) {
        this.go(cardId, job);
        this.deps.pickUp?.(cardId, 'the weekly usage limit no longer holds this job up, so it goes on.');
      } else if (job.state === 'paused' && this.deps.isRunning(cardId)) {
        // one that is not running goes on when it is: a job without its PM session is not running
        this.go(cardId, job);
        this.deps.tell(cardId, `[switchboard: the weekly usage limit no longer holds this job up, so it goes on. ${GO_ON}`);
      }
    }
    this.arm();
  }

  /** Nothing holds a job that paused for the week any more. A limit nobody has reported since says nothing. */
  private weekGone(p: JobPause): boolean {
    const slow = this.deps.slowDown();
    return (
      !slow.on ||
      (p.percent !== undefined && p.percent < slow.percent) ||
      (p.resetsAt !== undefined && Date.parse(p.resetsAt) <= this.deps.now())
    );
  }

  private over(): { percent: number; resetsAt: number } | null {
    const slow = this.deps.slowDown();
    return slow.on ? weekOver(this.deps.limits(), slow.percent, this.deps.now()) : null;
  }

  private arm(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const now = this.deps.now();
    const waits = this.deps.book.cards().flatMap((c) => {
      const p = this.deps.book.record(c).job?.paused;
      if (p?.why !== 'week') return [];
      const ahead = aheadOf(p.resetsAt, now);
      return [ahead === undefined ? WEEK_CHECK_MS : Math.min(ahead - now + 1_000, WEEK_CHECK_MS)];
    });
    if (waits.length === 0 || this.stopped) return;
    this.timer = setTimeout(() => this.week(), Math.min(...waits));
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  // ── small things ──────────────────────────────────────────────────────────

  private pause(cardId: string, job: Job, pause: JobPause): void {
    this.deps.book.change(cardId, job.id, (j) => pauseJob(j, pause));
    this.deps.log.info('pm: a job was paused', { cardId, jobId: job.id, why: pause.why, percent: pause.percent });
  }

  private go(cardId: string, job: Job, weekOk?: number): void {
    this.deps.book.change(cardId, job.id, (j) => resumeJob(j, weekOk === undefined ? undefined : iso(weekOk)));
    this.deps.log.info('pm: a job goes on', { cardId, jobId: job.id, was: job.paused?.why });
  }

  private unreported(s: ItemSession): boolean {
    return ['working', 'waiting', 'idle'].includes(this.deps.stateOf(s.cardId));
  }

  private stamp(): string {
    return iso(this.deps.now());
  }
}

const iso = (ms: number): string => new Date(ms).toISOString();

function aheadOf(resetsAt: string | undefined, now: number): number | undefined {
  const at = resetsAt === undefined ? NaN : Date.parse(resetsAt);
  return at > now ? at : undefined;
}

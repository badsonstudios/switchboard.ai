// Pause, Resume and Stop, and the pause the work takes by itself when the user's
// week is nearly used up (issue 2147).
//
//  * ALL OF IT IS ONE PM'S (issues 2254 and 2353): one pause for every open job, and
//    one message about it. `boardJob` is those jobs as one. A job that opens
//    while the work is paused is paused too (`PmSessions`), so they never differ.
//  * ALL PMS OF A PROJECT AT ONCE (`forAll`) is the same, PM by PM. A pause that
//    came that way says so (`JobPause.all`), because Resume all must leave a PM the
//    user had paused by itself, whatever has been said to all of them since.
//  * PAUSE is a state and nothing else: nobody is told. The PM session finds
//    out when it next asks for a start, which costs no turn.
//  * STOP is a pause that also asks the worker sessions to wrap up. It never
//    ends one: a session that is cut off half way loses what it was doing.
//  * THE WEEK is read from what the sessions already report. Not knowing never
//    pauses a job, and never resumes one either: only the reset passing, the
//    setting changing, the AI not being in use any more, or the user does.
//  * WHOSE WEEK (issue 2345): each AI has its own. Those in use on a PM's board
//    pause it: the AI it runs on, and those its open worker sessions run on.
//    Work for any other AI whose week is nearly used up is refused by itself
//    (`weekOf`), and Resume goes past the week it was pressed for, no other.
import { type PlanLimitReport, weekOver } from '../../shared/plan-limit';
import { CLAUDE_AI_ID } from '../../shared/ais';
import { currentJobs, openJobs, pausedAlone, pausedWeeks, type ItemSession, type Job, type JobControl, type JobControlled, type JobPause, type PmAnswer, type PmRefusal, type SlowDown, type WeekHeld } from '../../shared/pm';
import type { Logger } from '../log/logger';
import { boardJob, endEmptyJob, pauseJob, resumeJob, setFlag, weekOkOf, weeksWith } from './job-record';
import type { JobBook } from './job-ends';

export type PmOpened = 'open' | 'no-folder' | 'failed';

export interface JobPausesDeps {
  book: JobBook;
  slowDown(): SlowDown;
  /** what the plan with this AI says, by its id; nothing when it cannot be read */
  limits(ai: string): Iterable<PlanLimitReport>;
  /** the AIs in use on this PM's board (`aisInUse`): their weeks pause its work, and no others (issue 2345) */
  uses(cardId: string): readonly string[];
  /** what an AI is called */
  nameOf: (ai: string) => string;
  isRunning(cardId: string): boolean;
  /** what a worker session is doing, in a word (`startedStateOf`) */
  stateOf(cardId: string): string;
  /** only the user may write to this worker session now (`HeldWorkers`, issue 2344): it cannot be asked anything */
  isHeld?(cardId: string): boolean;
  /** `wanted`: asked again when a message that had to wait goes out; false drops it */
  tell(cardId: string, text: string, onSent?: () => void, onLost?: () => void, wanted?: () => boolean): boolean;
  /**
   * The app was closed since this job was paused, and nothing of it has been
   * opened again (issue 2148).
   */
  isAsleep?(cardId: string): boolean;
  /** The user closed this PM session: its pause for the week lasts until they open it again (issue 2432). */
  isShut?(cardId: string): boolean;
  /** ...and that is over: only the user is missing. It may be said more than once. */
  weekOverWhileShut?(cardId: string): void;
  /** Open the PM session, and nothing else. Never rejects. */
  open?(cardId: string): Promise<PmOpened>;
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

interface WeekOver {
  ai: string;
  percent: number;
  resetsAt: number;
}

/** Two sessions may name the same reset some minutes apart. */
const SAME_RESET_MS = 60 * 60_000;
/** The longest single wait: a laptop that slept must not wait out what it slept through. */
const WEEK_CHECK_MS = 10 * 60_000;

const no = (reason: PmRefusal, message: string): { ok: false; reason: PmRefusal; message: string } => ({ ok: false, reason, message });

const WRAP_UP =
  '[switchboard: the user has stopped the work you are part of. Bring what you are doing to a safe point and save it (in a repository: ' +
  "commit it to this item's own branch; if it has none yet, commit nothing and say which files you changed). Start nothing " +
  'new. Then call report_to_pm once, with what is done and what is left: ' +
  'outcome "done" only if the item really is finished, "blocked" if it is not.]';

const GO_ON =
  'Nothing was started meanwhile. Read the board with read_job, take in what the worker sessions reported, and carry on ' +
  'from where it stands.]';

type ControlAnswer = PmAnswer<JobControlled>;
interface Opening {
  /** the pause that Resume is to end */
  pause: JobPause | undefined;
  /** its PM session was on its way already, so the job went on at once */
  coming: boolean;
  answer: Promise<ControlAnswer>;
}

export class JobPauses {
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** PM sessions that Resume is opening */
  private readonly opening = new Map<string, Opening>();
  private stopped = false;

  constructor(private readonly deps: JobPausesDeps) {}

  control(cardId: string, what: JobControl): ControlAnswer | Promise<ControlAnswer> {
    const job = this.board(cardId);
    if (!job) {
      return currentJobs(this.deps.book.record(cardId)).length > 0
        ? no('job-finished', 'This job has finished.')
        : no('no-job', 'This PM has no job.');
    }
    if (what === 'resume') return this.resume(cardId, job);
    if (what === 'pause') {
      if (job.paused?.why !== 'stop') this.pause(cardId, job, { why: 'user', at: this.stamp() });
      return { ok: true };
    }
    return this.stopJob(cardId, job);
  }

  /**
   * The same, said to every PM of a project (issue 2353). `nothing`: this one has
   * nothing to pause, stop or resume. `left`: the user had paused it by itself.
   */
  forAll(cardId: string, what: JobControl): 'nothing' | 'left' | ControlAnswer | Promise<ControlAnswer> {
    const job = this.board(cardId);
    if (!job) return 'nothing';
    const p = job.state === 'paused' ? job.paused : undefined;
    // one that Resume is opening just now goes on: that pause is as good as over
    const ending = p !== undefined && this.opening.get(cardId)?.pause?.at === p.at;
    const alone = pausedAlone(p) && !ending;
    if (what === 'resume') {
      if (!p || ending) return 'nothing';
      return alone ? 'left' : this.resume(cardId, job);
    }
    if (what === 'stop') return p?.why === 'stop' && !ending ? 'nothing' : this.stopJob(cardId, job, !alone);
    // paused already, and not for the week, which ends by itself
    if (p && p.why !== 'week' && !ending) return 'nothing';
    this.pause(cardId, job, { why: 'user', at: this.stamp(), all: true });
    return { ok: true };
  }

  /** Resume is opening this PM session, and tells it everything once it is there. */
  isOpening(cardId: string): boolean {
    return this.opening.has(cardId);
  }

  /** `all`: every PM of the project was stopped, and this one was not paused by itself before. */
  private stopJob(cardId: string, job: Job, all = false): ControlAnswer {
    if (job.paused?.why === 'stop') return { ok: true, asked: 0 };
    // one with no items has nothing to come back to: it is over, whatever else is open
    this.each(cardId, (j) => (j.items.length === 0 ? endEmptyJob(j, this.stamp()) : undefined));
    if (job.items.length === 0) {
      this.deps.tell(
        cardId,
        '[switchboard: the user has stopped this job before it had any items, so it is over. Start nothing and add nothing. ' +
          'Say so in one line, and wait for what they ask next.]'
      );
      return { ok: true, asked: 0 };
    }
    const at = this.stamp();
    this.pause(cardId, job, { why: 'stop', at, ...(all ? { all: true as const } : {}) });
    const running = job.items
      .filter((i) => !i.ending)
      .flatMap((i) => i.sessions)
      .filter((s) => this.unreported(s));
    const held = running.filter((s) => this.deps.isHeld?.(s.cardId)).map((s) => s.name);
    const asked = running.filter((s) => this.askToWrapUp(cardId, at, s.cardId)).length;
    const one = held.length === 1;
    this.deps.tell(
      cardId,
      `[switchboard: the user has stopped your work on this project, all of your open jobs. Nothing new is started.${
        asked > 0
          ? ` ${asked} worker session${asked === 1 ? '' : 's'} still running ${asked === 1 ? 'was' : 'were'} asked to save ` +
            'the work, stop and report; wait for that, and send no more work.'
          : held.length === 0
            ? ' No worker session is running.'
            : ''
      }${
        held.length === 0
          ? ''
          : ` ${held.map((n) => `"${n}"`).join(', ')} ${one ? 'was' : 'were'} NOT asked: switchboard cannot limit what the AI of ` +
            `${one ? 'that session' : 'those sessions'} does, and you are not in full-auto, so only the user can write to ${one ? 'it' : 'them'}. ` +
            `Do not wait for a report from ${one ? 'it' : 'them'}, and tell the user that ${one ? 'it is' : 'they are'} still open.`
      } Then tell the user in a few lines where every item stands. The open items stay open, so the user can resume the work. If ` +
        'they say to drop what is left, end those items as cancelled.]'
    );
    this.deps.log.info('pm: a job was stopped', { cardId, jobId: job.id, asked, held: held.length });
    return { ok: true, asked, ...(held.length > 0 ? { held } : {}) };
  }

  /** A worker session that was already on its way when the user pressed Stop. */
  began(cardId: string, job: Job, workerCard: string): void {
    if (job.paused?.why === 'stop') this.askToWrapUp(cardId, job.paused.at, workerCard);
  }

  /**
   * One that is waiting for the user cannot be told yet. When it can, the user
   * may have resumed the work, and then it must not be told to stop.
   *
   * One that only the user may write to is not asked at all: `tell` would queue it
   * and answer true, and nobody would ever hear it.
   */
  private askToWrapUp(cardId: string, at: string, workerCard: string): boolean {
    if (this.deps.isHeld?.(workerCard)) return false;
    return this.deps.tell(
      workerCard,
      WRAP_UP,
      () => this.each(cardId, (j) => setFlag(j, workerCard, 'wrapUp', true)),
      undefined,
      () => {
        const paused = this.board(cardId)?.paused;
        return paused?.why === 'stop' && paused.at === at;
      }
    );
  }

  /**
   * A PM session that is not running is opened FIRST, and the job goes on once
   * it is there (issue 2172). One that cannot be opened leaves the job paused,
   * and the user is told why: "running" would be a job that nobody runs.
   */
  private resume(cardId: string, job: Job): ControlAnswer | Promise<ControlAnswer> {
    const held = this.opening.get(cardId);
    if (held) {
      // pressed again after a Pause: what counts is the last one
      if (job.paused) {
        held.pause = job.paused;
        if (held.coming) this.go(cardId, job);
      }
      return held.answer;
    }
    if (job.state !== 'paused') return { ok: true };
    if (this.deps.isRunning(cardId)) {
      this.goOn(cardId, job, this.deps.isAsleep?.(cardId) === true);
      return { ok: true };
    }
    if (!this.deps.open || !this.deps.pickUp) {
      return no('not-running', 'This PM is not running, so it could not carry on. Start its session again first.');
    }
    // it was being picked up when it was paused: it goes on with that at once, and is told where everything stands
    const coming = this.deps.isAsleep?.(cardId) !== true && this.deps.isPickingUp?.(cardId) === true;
    if (coming) this.go(cardId, job);
    const opening: Opening = { pause: job.paused, coming, answer: Promise.resolve({ ok: true }) };
    this.opening.set(cardId, opening);
    opening.answer = this.opened(cardId, opening).finally(() => this.opening.delete(cardId));
    return opening.answer;
  }

  private async opened(cardId: string, opening: Opening): Promise<ControlAnswer> {
    const how = (await this.deps.open?.(cardId)) ?? 'failed';
    const job = this.board(cardId);
    const { pause, coming } = opening;
    if (!job) return no('job-finished', 'This job has finished.');
    if (how !== 'open') {
      // a quit answers "not opened" too, and the job then goes on when the app is back
      if (coming && !this.stopped && job.state === 'running' && pause) this.pause(cardId, job, pause);
      this.deps.log.warn('pm: a job stays paused, because its PM session could not be opened', { cardId, how });
      return how === 'no-folder'
        ? no('folder-gone', 'The folder of this PM is not there any more, so the work is still paused.')
        : no('not-opened', 'This PM could not be opened, so the work is still paused.');
    }
    if (job.state === 'running') return { ok: true };
    if (coming || (job.paused?.why !== 'week' && job.paused?.at !== pause?.at)) {
      return no('paused-again', 'The work was paused again before its PM was open.');
    }
    this.goOn(cardId, job, true);
    return { ok: true };
  }

  /** Its PM session is there. `pickUp`: it has been away, so it is told everything it missed. */
  private goOn(cardId: string, job: Job, pickUp: boolean): void {
    this.go(cardId, job);
    const stopping = job.items
      .filter((i) => !i.ending)
      .flatMap((i) => i.sessions)
      .filter((s) => s.wrapUp && this.unreported(s));
    const still =
      stopping.length === 0
        ? ''
        : `${stopping.map((s) => `"${s.name}"`).join(', ')} had been asked to save the work, stop and report, and still will: ` +
          'when that report is in, send the session a message to go on with its item. ';
    if (pickUp) this.deps.pickUp?.(cardId, `the user has resumed your work on this project. ${still}`.trimEnd());
    else this.deps.tell(cardId, `[switchboard: the user has resumed your work on this project. ${still}${GO_ON}`);
  }

  // ── the week ──────────────────────────────────────────────────────────────

  /** Pause and resume by the week, for every job or for one PM session's. */
  week(only?: string): void {
    if (this.stopped) return;
    for (const cardId of only === undefined ? this.deps.book.cards() : [only]) {
      const job = this.board(cardId);
      if (!job) continue;
      if (job.state === 'paused' && job.paused?.why !== 'week') continue;
      const uses = this.deps.uses(cardId);
      const named = pausedWeeks(job.paused);
      const still = named.filter((w) => !this.weekGone(uses, w));
      const more = this.over(uses).filter((o) => !resumedPast(job, o) && !still.some((w) => w.ai === o.ai));
      if (job.state === 'paused' && still.length === named.length && more.length === 0) continue;
      const weeks = [...still, ...more.map((o) => ({ ai: o.ai, percent: o.percent, resetsAt: iso(o.resetsAt) }))]
        .sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0))
        .map(({ ai, ...w }) => (ai === CLAUDE_AI_ID ? w : { ...w, ai }));
      const gone = weeksWith(named, this.deps.nameOf);
      if (weeks.length > 0) {
        const at = still.length > 0 && job.paused ? job.paused.at : this.stamp();
        this.pause(cardId, job, { why: 'week', at, ...weeks[0], ...(weeks.length > 1 ? { also: weeks.slice(1) } : {}) });
      } else if (job.state === 'paused' && this.deps.isAsleep?.(cardId) && !this.deps.isShut?.(cardId)) {
        this.set(cardId, job);
        this.deps.pickUp?.(cardId, `the weekly usage limit ${gone} no longer holds the work up, so it goes on.`);
      } else if (job.state === 'paused' && this.deps.isRunning(cardId)) {
        // one that is not running goes on when it is: a job without its PM session is not running
        this.set(cardId, job);
        this.deps.tell(cardId, `[switchboard: the weekly usage limit ${gone} no longer holds the work up, so it goes on. ${GO_ON}`);
      } else if (job.state === 'paused' && this.deps.isShut?.(cardId)) this.deps.weekOverWhileShut?.(cardId);
    }
    this.arm();
  }

  /** It paused for the week, and goes on as soon as its PM session is open. */
  goesOnWhenOpen(cardId: string): boolean {
    const weeks = pausedWeeks(this.board(cardId)?.paused);
    if (weeks.length === 0) return false;
    const uses = this.deps.uses(cardId);
    return weeks.every((w) => this.weekGone(uses, w));
  }

  /**
   * Why no new work goes to this AI, for the PM: its week is nearly used up. The work as a
   * whole is not paused for it, as nothing on the board runs on it (issue 2345).
   */
  weekOf(cardId: string, ai: string): string | undefined {
    const over = this.over([ai])[0];
    const job = this.board(cardId);
    if (!over || !job || resumedPast(job, over)) return undefined;
    const name = this.deps.nameOf(ai);
    return (
      `no new work goes to ${name} now: ${over.percent}% of the user's weekly usage limit with ${name} is used, and it resets ` +
      `${iso(over.resetsAt)}. Only work on ${name} is held up. Go on with the rest, leave this item open, and tell the user which AI it ` +
      'waits for. They can say that it is to be done on another AI, or change the weekly limit in the settings of switchboard'
    );
  }

  /** This week holds the work up no more. A limit nobody has reported since says nothing. */
  private weekGone(uses: readonly string[], w: WeekHeld & { ai: string }): boolean {
    const slow = this.deps.slowDown();
    return (
      !slow.on ||
      // nothing on the board runs on that AI any more
      !uses.includes(w.ai) ||
      (w.percent !== undefined && w.percent < slow.percent) ||
      (w.resetsAt !== undefined && Date.parse(w.resetsAt) <= this.deps.now())
    );
  }

  /** The weeks of these AIs that are nearly used up. */
  private over(ais: readonly string[]): WeekOver[] {
    const slow = this.deps.slowDown();
    if (!slow.on) return [];
    return ais.flatMap((ai) => {
      const over = weekOver(this.deps.limits(ai), slow.percent, this.deps.now());
      return over ? [{ ai, ...over }] : [];
    });
  }

  private arm(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const now = this.deps.now();
    const waits = this.deps.book.cards().flatMap((c) => {
      return pausedWeeks(this.board(c)?.paused).map((w) => {
        const ahead = aheadOf(w.resetsAt, now);
        return ahead === undefined ? WEEK_CHECK_MS : Math.min(ahead - now + 1_000, WEEK_CHECK_MS);
      });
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

  /** The open jobs, as one. */
  private board(cardId: string): Job | undefined {
    return boardJob(this.deps.book.record(cardId));
  }

  /** Change every open job. */
  private each(cardId: string, f: (job: Job) => Job | undefined): void {
    for (const { id } of openJobs(this.deps.book.record(cardId))) this.deps.book.change(cardId, id, f);
  }

  private pause(cardId: string, job: Job, pause: JobPause): void {
    this.each(cardId, (j) => pauseJob(j, pause));
    this.deps.log.info('pm: a job was paused', { cardId, jobId: job.id, why: pause.why, percent: pause.percent, ...(pause.why === 'week' ? { ais: pausedWeeks(pause).map((w) => w.ai) } : {}) });
  }

  /**
   * The user says so: a week that is nearly used up does not pause it again before its reset.
   * That goes for the weeks the pause names, which is what they saw. A pause of their own
   * names none: then for those of the AIs in use. Never for another's (issue 2345).
   */
  private go(cardId: string, job: Job): void {
    const named = pausedWeeks(job.paused);
    const over = this.over(named.length > 0 ? named.map((w) => w.ai) : this.deps.uses(cardId));
    const ok: Record<string, string> = {};
    for (const w of named) {
      const ahead = aheadOf(w.resetsAt, this.deps.now());
      if (ahead !== undefined) ok[w.ai] = iso(ahead);
    }
    for (const o of over) ok[o.ai] = iso(o.resetsAt);
    this.set(cardId, job, ok);
  }

  private set(cardId: string, job: Job, ok?: Record<string, string>): void {
    this.each(cardId, (j) => (j.state === 'paused' ? resumeJob(j, ok) : undefined));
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

/** The user went on past this week. */
function resumedPast(job: Job, o: WeekOver): boolean {
  const until = weekOkOf(job, o.ai);
  return until !== undefined && o.resetsAt <= Date.parse(until) + SAME_RESET_MS;
}

function aheadOf(resetsAt: string | undefined, now: number): number | undefined {
  const at = resetsAt === undefined ? NaN : Date.parse(resetsAt);
  return at > now ? at : undefined;
}

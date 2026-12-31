// A PM session picks its job back up after a relaunch (issue 2148).
//
// WHO DOES WHAT. Switchboard finds out what became of every session that was at
// work, opens those again, tells the ones that were cut off to go on, and hands
// the PM session ONE message with all of it. The PM session decides: it moves
// the items, replaces what is lost, and starts what is waiting.
//
// WHAT THIS DOES WITH NO AI IN THE LOOP is only what puts things back as they
// were. It never starts a NEW session, never moves an item to another stage and
// never touches a worktree.
//
// WHAT IT MAY SPEND: a turn that was cut off is gone on with, and the PM session
// is told what it has not been told. Nothing else costs a turn (issue 1864).
//
//  * What was under way is written down as it happens (`ItemSession.working`,
//    `Job.turn`, `JobItem.starting`), so a crash, a quit and an update leave the
//    same record behind.
//  * A session is brought back ONCE per run of the app, and nothing here tries
//    again by itself. The one exception has a date: a turn that the plan's usage
//    limit refused is sent once more, after that limit has reset.
//  * A process that ends right after it was opened again has not had a go at its
//    item (`early`).
//  * A PM session THE USER CLOSED is opened by nobody but the user, whatever sets
//    this going: the restart, the week, a limit that has reset (issue 2432). Its
//    worker sessions go on as they do with the app open all along: a turn that was
//    cut off is ended, and what they say is kept until the PM session is opened.
import { errorText } from '../../shared/error-text';
import { YOU_CLOSED_IT, allJobs, currentJobs, openJobs, type ItemStart, type Job, type JobItem } from '../../shared/pm';
import type { StartedBy } from '../../shared/started-sessions';
import type { NoticeText } from '../sessions/started-sessions';
import type { Logger } from '../log/logger';
import type { Woken } from '../sessions/card-waker';
import type { FolderLook } from './folder-look';
import type { JobEditNews } from './job-edit-news';
import type { JobBook } from './job-ends';
import type { PmOpened } from './job-pause';
import { boardJob, itemOfSession, sessionIn, setFlag, setFolderGone, setStarting, setTurn, setWorking } from './job-record';
import { planResume, type Found, type ResumePlan, type SessionFacts } from './resume-plan';
import { GO_ON_AFTER_LIMIT, GO_ON_AFTER_RESTART, pausedReportsText, pickUpText, type ItemNow, type SessionNow } from './resume-words';

/** A session that ends this soon after it was opened again never came back. */
export const EARLY_MS = 60_000;
/** After a reset, for the clocks to agree. */
export const RESET_MARGIN_MS = 60_000;
/** The longest single wait: a laptop that slept must not wait out what it slept through. */
const LIMIT_CHECK_MS = 10 * 60_000;
/** The job is being picked up for another session just then. */
const BUSY_MS = 1000;
/** Folders looked at together. */
const LOOKS_AT_ONCE = 4;

/** Reports a PM session was never given, framed as it reads them. */
export interface OwedReports {
  texts: string[];
  /** there were more than fit in one message */
  more: number;
  /** they have gone in */
  said(): void;
}

/** What picking a job up needs of the sessions. */
export interface ResumeSessions {
  wake(cardId: string, onlyResume: boolean): Promise<Woken>;
  link(cardId: string): StartedBy | undefined;
  /** worker sessions that were closed without a report, and the PM session was never told */
  closedUntold(pmCard: string): { cardId: string; name: string; byUser?: true }[];
  /** ...the ones the user closed, to go into the message that asks for the final report */
  closedForReport(pmCard: string): { names: string[]; said(): void };
  /** ...and ones whose card is still there, with no process */
  stoppedUntold(pmCard: string): { cardId: string; name: string }[];
  /** it went quiet while its PM session was away, which that one has not been told */
  idleOwed(workerCard: string): boolean;
  /** the user restarted it or switched its AI, and it has not been at work since */
  restarted(workerCard: string): boolean;
  /** why nothing but the user may set it going, as the rest of a sentence (issue 2344); undefined when that is not so */
  held?(workerCard: string): string | undefined;
  /** this PM session's conversation was empty, and it has been given its job again */
  briefed(pmCard: string): void;
  reports(pmCard: string): OwedReports;
  /** the PM session has now been told this about a worker session */
  said(workerCard: string, pmCard: string, what: 'ended' | 'idle' | 'held'): void;
  look(folder: string): Promise<FolderLook>;
  /** its turn has ended, and nothing it started is still running */
  quiet(liveId: string): boolean;
  /** the plan's usage limit is what ended its turn: when that resets */
  limitedUntil(liveId: string): number | null;
}

export interface JobResumeDeps {
  book: JobBook;
  /** save without telling anybody: nobody reads these marks but this module */
  note(pmCard: string, jobId: string, f: (job: Job) => Job | undefined): void;
  sessions: ResumeSessions;
  isPm(cardId: string): boolean;
  /** the user had closed this PM session when the app closed (issue 2432) */
  keptClosed(cardId: string): boolean;
  /** what waits for a PM session the user closed is more, or less, than it was */
  waitsChanged(): void;
  /** its job paused for the week, and that is over: it goes on when the PM session is opened, and hears so */
  weekIsOver(pmCard: string): boolean;
  card(cardId: string): { folder: string; startedBy?: { cardId: string } } | undefined;
  jobOfSession(workerCard: string): { pmCard: string; job: Job } | undefined;
  runningFor(cardId: string): string | null;
  isFolder(folder: string): boolean;
  tell(cardId: string, text: NoticeText, onSent?: () => void, onLost?: () => void, wanted?: () => boolean): boolean;
  /** the board in words, for a PM whose conversation could not be opened again */
  briefing(pmCard: string): string;
  /** what the user changed on the job, and the PM session has not been told (issue 2194) */
  edits?: Pick<JobEditNews, 'owed' | 'release' | 'due'>;
  now(): number;
  log: Logger;
}

const AFTER_RELAUNCH = 'the app was closed while your work was under way, and is open again. Pick it up where it stands.';
const SINCE_THEN = 'this is what changed for your worker sessions while you were not running.';

interface Ask {
  /** the PM session is told, whatever is found: this is how the message begins */
  head?: string;
  /** its own session is open */
  open?: boolean;
}

export class JobResume {
  /** PM sessions with an open job that is left alone for now, and how its message is to begin once it is not */
  private readonly asleep = new Map<string, string | undefined>();
  private readonly under = new Set<string>();
  /** ...whose message has been put together: what happens from there is news of its own */
  private readonly composed = new Set<string>();
  /** PM sessions that had an open job when the app opened, and whose worker sessions have not been opened again yet */
  private readonly toRestore = new Set<string>();
  /** ...and the ones that have */
  private readonly taken = new Set<string>();
  /** PM sessions the user closed, and nobody has opened since: news alone does not open those */
  private readonly closedByUser = new Set<string>();
  /** how much the list was last told waits for one of those */
  private readonly waitsSaid = new Map<string, number>();
  /** cards the user ended in this run of the app: one that does not run is not put back */
  private readonly endedSince = new Set<string>();
  /** cards this opened, and when */
  private readonly opened = new Map<string, number>();
  /** cards whose turn began in this run of the app */
  private readonly seen = new Set<string>();
  /** cards that have had their second go after a limit, or wait for it */
  private readonly again = new Set<string>();
  /** ...the ones that wait for it, each for a reset of its own, and the PM session of each */
  private readonly forReset = new Map<string, string>();
  /** cards whose turn the limit refused, and when it can be sent again */
  private readonly refused = new Map<string, number>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly since: number;
  private stopped = false;

  constructor(private readonly deps: JobResumeDeps) {
    this.since = deps.now();
  }

  // ── what is written down as it happens ────────────────────────────────────

  turnBegan(cardId: string): void {
    this.seen.add(cardId);
    this.refused.delete(cardId);
    this.mark(cardId, true);
  }

  /** Its turn is over, or what it had running in the background is. */
  turnOver(cardId: string, liveId: string): void {
    if (!this.seen.has(cardId) || !this.deps.sessions.quiet(liveId)) return;
    const until = this.deps.sessions.limitedUntil(liveId);
    if (until === null) return this.mark(cardId, false);
    // refused, not finished: the mark stays, and this turn is still to come
    this.seen.delete(cardId);
    this.refused.set(cardId, until + RESET_MARGIN_MS);
    this.onceMore(cardId);
  }

  /** Its process is gone. `byUser`: the user closed or restarted it, and what it was doing is over. */
  ended(cardId: string, byUser: boolean): void {
    this.seen.delete(cardId);
    this.refused.delete(cardId);
    if (!byUser) return;
    this.endedSince.add(cardId);
    this.mark(cardId, false);
    // one with no job open too: worker sessions of a finished one may still be there
    if (!this.deps.book.cards().includes(cardId)) return;
    this.closedByUser.add(cardId);
    this.waitsMoved(cardId);
  }

  starting(pmCard: string, jobId: string, itemId: string, start: Omit<ItemStart, 'at'> | undefined): void {
    if (this.stopped) return;
    this.deps.note(pmCard, jobId, (j) => setStarting(j, itemId, start && { ...start, at: this.stamp() }));
  }

  private mark(cardId: string, on: boolean): void {
    // the app is closing: every turn that ends now is cut off
    if (this.stopped) return;
    if (this.isPmCard(cardId)) {
      for (const { id } of openJobs(this.deps.book.record(cardId))) this.deps.note(cardId, id, (j) => setTurn(j, on));
      return;
    }
    const at = this.deps.jobOfSession(cardId);
    if (at) this.deps.note(at.pmCard, at.job.id, (j) => setWorking(j, cardId, on));
  }

  private isPmCard(cardId: string): boolean {
    return currentJobs(this.deps.book.record(cardId)).length > 0;
  }

  // ── when a job is picked up ───────────────────────────────────────────────

  /** The app has opened. Before there is a window: what is opened again counts from this moment. */
  recover(): void {
    for (const pmCard of this.deps.book.cards()) {
      if (this.deps.keptClosed(pmCard)) this.closedByUser.add(pmCard);
      if (!this.board(pmCard)) continue;
      this.toRestore.add(pmCard);
      this.take(pmCard);
    }
  }

  /** A card's session has begun: a PM session whose job was left alone, opened by the user. */
  cardOpened(cardId: string): void {
    this.closedByUser.delete(cardId);
    this.waitsSaid.delete(cardId);
    if (this.asleep.has(cardId)) this.soon(() => this.asleep.has(cardId) && this.take(cardId, { open: true }));
  }

  /** There is news for a PM session that is not running. One the user closed stays closed, and hears it when it is opened. */
  news(pmCard: string): void {
    if (this.isShut(pmCard)) return this.waitsMoved(pmCard);
    if (this.asleep.has(pmCard) && !this.closedByUser.has(pmCard)) this.soon(() => this.asleep.has(pmCard) && this.take(pmCard));
  }

  /**
   * The user moved this PM session to another AI (issue 2345), and nothing of it runs yet. The turn
   * that was cut off with it is not coming back, so with work open it is told where everything
   * stands once it is there: `cardOpened` takes that from here. Paused work waits for its Resume.
   */
  aiMoved(pmCard: string, head: string): void {
    if (!this.board(pmCard)) return;
    this.asleep.set(pmCard, this.toRestore.has(pmCard) ? `${head} The app was closed since you last worked on it.` : head);
  }

  /** Its job was left alone when the app opened, so going on with it takes more than a message. */
  isAsleep(pmCard: string): boolean {
    return this.asleep.has(pmCard);
  }

  /** The user closed this PM session, or it was left closed when the app opened: nothing but them opens it. */
  isLeftClosed(pmCard: string): boolean {
    return (this.closedByUser.has(pmCard) || this.asleep.has(pmCard)) && this.deps.runningFor(pmCard) === null;
  }

  /** The user closed it, and has not opened it since. */
  isShut(pmCard: string): boolean {
    return this.closedByUser.has(pmCard) && this.deps.runningFor(pmCard) === null;
  }

  /**
   * Something happened to a worker session of this PM session, or to its pause. When the user
   * closed the PM session and more waits for it now, or less, the list is told: nothing else
   * draws that row again. A moment later: a process that ends is still there while this is called.
   */
  waitsMoved(pmCard: string): void {
    if (!this.closedByUser.has(pmCard)) return;
    this.soon(() => {
      const n = this.isShut(pmCard) ? this.waitsFor(pmCard) : undefined;
      if (n === undefined || this.waitsSaid.get(pmCard) === n) return;
      this.waitsSaid.set(pmCard, n);
      this.deps.waitsChanged();
    });
  }

  /**
   * How much waits for a PM session the user closed: its reports, or 1 for anything else it is to
   * be told. 0 for any other. Paused work counts too: it is told when that goes on.
   */
  waitsFor(pmCard: string): number {
    if (!this.isShut(pmCard)) return 0;
    const reports = this.deps.sessions.reports(pmCard);
    if (reports.texts.length > 0) return reports.texts.length + reports.more;
    const board = this.board(pmCard);
    if (!board) return 0;
    if (this.asleep.get(pmCard) !== undefined || this.deps.weekIsOver(pmCard)) return 1;
    const job: Job = { ...board, state: 'running' };
    const plan = this.planFor(pmCard, job, false);
    return plan.tell || this.strays(pmCard, job, plan).length > 0 ? 1 : 0;
  }

  /** Open its session for a Resume, before the job goes on. */
  async openPm(pmCard: string): Promise<PmOpened> {
    const own = this.deps.card(pmCard)?.folder;
    if (own !== undefined && !this.deps.isFolder(own)) return 'no-folder';
    return (await this.open(pmCard, false)).ok ? 'open' : 'failed';
  }

  /** Go on with a job that was left alone. `head` says why. */
  pickUp(pmCard: string, head: string): void {
    this.take(pmCard, { head: this.toRestore.has(pmCard) ? `${head} The app was closed since you last worked on it.` : head });
  }

  /** The PM session is ready and something may be owed to it. True when that is dealt with here. */
  catchUp(pmCard: string): boolean {
    const job = this.board(pmCard);
    if (!job || !this.deps.isPm(pmCard)) return false;
    // opened again by the user, with the app open all along: it is given what it missed. After a
    // relaunch a paused job costs nothing, and the reports wait for Resume
    if (job.state === 'paused' && !this.toRestore.has(pmCard)) {
      const owed = this.deps.sessions.reports(pmCard);
      if (owed.texts.length > 0) this.deps.tell(pmCard, pausedReportsText(owed.texts), () => owed.said());
    }
    this.take(pmCard);
    return true;
  }

  /** What happens to its worker sessions now goes into the one message, and needs none of its own. */
  isUnderWay(pmCard: string): boolean {
    // one whose own turn was refused hears of it all when it is sent on
    return (this.forReset.has(pmCard) && this.refused.has(pmCard)) || (this.under.has(pmCard) && !this.composed.has(pmCard));
  }

  /** One message with everything is on its way to it, or comes as soon as it is open. */
  willTell(pmCard: string): boolean {
    return this.isUnderWay(pmCard) || (this.asleep.has(pmCard) && this.runs(pmCard));
  }

  /** It ended before it was really back: that is no failure of the session's. */
  early(cardId: string): boolean {
    const at = this.opened.get(cardId);
    return at !== undefined && this.deps.now() - at < EARLY_MS;
  }

  /** The card is closing, or a new job began on it. */
  forget(cardId: string): void {
    this.asleep.delete(cardId);
    this.toRestore.delete(cardId);
    for (const [waits, pmCard] of this.forReset) if (waits === cardId || pmCard === cardId) this.forReset.delete(waits);
    this.closedByUser.delete(cardId);
    this.opened.delete(cardId);
    this.seen.delete(cardId);
    this.refused.delete(cardId);
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  // ── picking it up ─────────────────────────────────────────────────────────

  private take(pmCard: string, ask: Ask = {}): void {
    if (this.stopped || this.under.has(pmCard)) return;
    // at once, so that whoever resumes the job in the same breath finds it left alone, not under way
    if (this.board(pmCard)?.state === 'paused') {
      return void this.asleep.set(pmCard, ask.head ?? this.asleep.get(pmCard));
    }
    this.under.add(pmCard);
    void this.run(pmCard, ask)
      .catch((err: unknown) => this.deps.log.error('pm: picking a job up threw', { cardId: pmCard, error: errorText(err) }))
      .finally(() => {
        this.under.delete(pmCard);
        this.composed.delete(pmCard);
        this.waitsMoved(pmCard);
        // there may have been nothing else to say, or it was changed after that was put together
        this.deps.edits?.release(pmCard);
        this.deps.edits?.due(pmCard);
      });
  }

  /** What there is to put back and to say, by the record and by what the sessions are doing now. */
  private planFor(pmCard: string, job: Job, open: boolean): ResumePlan {
    const restore = this.toRestore.has(pmCard);
    // a turn that is written down and did not begin in this run was cut off; so was one the
    // limit refused, and that one can go on once the limit has reset
    const cutOff = (cardId: string): boolean => {
      const after = this.refused.get(cardId);
      return after !== undefined ? this.deps.now() >= after : restore && !this.seen.has(cardId);
    };
    return planResume({
      job,
      pmCut: job.turn === true && cutOff(pmCard),
      facts: (cardId) => this.facts(pmCard, job, cardId, !cutOff(cardId)),
      kept: new Set(this.deps.sessions.closedUntold(pmCard).map((k) => k.cardId)),
      owed: this.deps.sessions.reports(pmCard).texts.length > 0,
      restore,
      startCut: (s) => Date.parse(s.at) < this.since,
      open: open || this.deps.runningFor(pmCard) !== null,
    });
  }

  /** Everything up to the first `await` happens at once: the sessions on their way are counted before anybody can ask. */
  private async run(pmCard: string, ask: Ask): Promise<void> {
    // the open jobs as one: what is found out about their sessions is one message
    const job = this.board(pmCard);
    if (!job || !this.deps.isPm(pmCard)) return void this.asleep.delete(pmCard);
    const head = ask.head ?? this.asleep.get(pmCard);

    const restore = this.toRestore.has(pmCard);
    const plan = this.planFor(pmCard, job, ask.open === true);
    const begin = head ?? (restore ? AFTER_RELAUNCH : SINCE_THEN);
    // the user closed it: only a turn that was cut off is a reason to start anything
    const shut = this.isShut(pmCard);
    const own = this.deps.card(pmCard)?.folder;
    if (own !== undefined && !this.deps.isFolder(own)) {
      if (!plan.start) return void this.asleep.set(pmCard, head);
      for (const i of plan.items) this.each(pmCard, (j) => setFolderGone(j, i.itemId, [], own, this.stamp()));
      this.deps.log.warn('pm: the folder of a PM session is gone; its job was left alone', { cardId: pmCard });
      return void this.asleep.set(pmCard, head ?? AFTER_RELAUNCH);
    }
    const back = this.folders(pmCard, plan, own);
    // no reason to open a PM session, and still news for one that is open
    const strays = this.deps.runningFor(pmCard) !== null && this.strays(pmCard, job, plan).length > 0;
    if (shut && !plan.items.some((i) => i.sessions.some((s) => s.found === 'go-on'))) {
      return void this.asleep.set(pmCard, back ? begin : head);
    }
    if (!plan.start && head === undefined && !back) return void this.asleep.set(pmCard, undefined);
    this.asleep.delete(pmCard);
    this.toRestore.delete(pmCard);
    this.taken.add(pmCard);

    // ── the sessions ──
    const found = new Map<string, Found>();
    /** not sent on, because the job was held up when they came back */
    const held: string[] = [];
    const onward = (cardId: string): void => {
      const now = this.board(pmCard);
      // the user has written to it since this began: it is theirs
      if (now && sessionIn(now, cardId)?.youAt !== undefined) found.set(cardId, 'users');
      // its PM was made stricter while it came back: nothing would reach it, however `tell` answers
      else if (this.isHeld(cardId)) found.set(cardId, 'held');
      else if (!this.goOn(pmCard, cardId)) found.set(cardId, 'not-back');
    };
    const pm = shut ? undefined : this.open(pmCard, false);
    const cut = plan.items.flatMap((i) => i.sessions).filter((s) => s.wake || s.found === 'go-on');
    this.deps.log.info('pm: picking a job up', { cardId: pmCard, jobId: job.id, restore, sessions: cut.length, tell: plan.tell });
    await Promise.all(
      cut.map(async ({ session: { cardId }, found: was }) => {
        const r = await this.open(cardId, true);
        if (was === 'users') return;
        if (!r.ok) found.set(cardId, this.isHeld(cardId) ? 'held' : 'not-back');
        else if (!r.resumed) found.set(cardId, 'fresh');
        else if (was !== 'go-on') return;
        else if (!this.runs(pmCard)) held.push(cardId);
        else onward(cardId);
      })
    );
    // one that was shut may have been opened by the user meanwhile
    const opened = await (pm ?? (this.isShut(pmCard) ? { ok: false as const } : this.open(pmCard, false)));
    if (this.stopped) return;
    // held up meanwhile, or nobody is there to hear it: the next time does all of it, for whoever was not sent on
    const paused = this.board(pmCard)?.state === 'paused';
    // (with a PM session that is shut everybody was sent on, but for the ones that did not come back)
    if (restore && (paused || (!opened.ok && (!shut || found.size > 0)))) this.toRestore.add(pmCard);
    if (paused) return void this.asleep.set(pmCard, begin);
    // held up and resumed while the others were still coming back
    held.forEach(onward);
    const gone = plan.items
      .flatMap((i) => i.sessions)
      .some(({ session: { cardId }, found: f }) => this.stillSo(cardId, f) !== f && !this.deps.sessions.link(cardId)?.reported);
    const tell =
      head !== undefined ||
      plan.tell ||
      back ||
      strays ||
      // one the user closed while the others were coming back
      this.strays(pmCard, this.board(pmCard) ?? job, plan).length > 0 ||
      gone ||
      found.size > 0 ||
      (opened.ok && !opened.resumed) ||
      this.deps.sessions.reports(pmCard).texts.length > 0;
    if (!opened.ok) {
      if (!shut) this.deps.log.warn('pm: a PM session could not be opened again; its job waits for the user', { cardId: pmCard });
      return void this.asleep.set(pmCard, tell ? begin : undefined);
    }
    if (tell) await this.tellPm(pmCard, plan, found, begin, !opened.resumed);
  }

  private open(cardId: string, onlyResume: boolean): Promise<Woken> {
    if (this.deps.runningFor(cardId) === null) this.opened.set(cardId, this.deps.now());
    return this.deps.sessions.wake(cardId, onlyResume).then((r) => {
      // from here: how long it waited for its turn says nothing about it
      if (r.ok && this.opened.has(cardId)) this.opened.set(cardId, this.deps.now());
      return r;
    });
  }

  /** False when it is not there to be told. */
  private goOn(pmCard: string, cardId: string): boolean {
    const refused = this.refused.get(cardId);
    return this.deps.tell(
      cardId,
      refused === undefined ? GO_ON_AFTER_RESTART : GO_ON_AFTER_LIMIT,
      () => {
        this.sentOn(cardId, refused);
        this.each(pmCard, (j) => setFlag(j, cardId, 'wrapUp', false));
      },
      undefined,
      () => this.runs(pmCard) && !this.isHeld(cardId)
    );
  }

  private isHeld(cardId: string): boolean {
    return this.deps.sessions.held?.(cardId) !== undefined;
  }

  /** The turn that was refused has been sent again. One that is refused by now is another, and stays. */
  private sentOn(cardId: string, refused: number | undefined): void {
    if (refused !== undefined && this.refused.get(cardId) === refused) this.refused.delete(cardId);
  }

  /** Mark the items whose folder is gone. True when one is back that was gone: nobody has gone on with it. */
  private folders(pmCard: string, plan: ResumePlan, own: string | undefined): boolean {
    let back = false;
    for (const i of plan.items) {
      const all = [...i.sessions.flatMap((s) => (s.session.folder ? [s.session.folder] : [])), ...(own ? [own] : [])];
      const lost = i.sessions.find((s) => s.found === 'gone');
      const gone = lost && (lost.session.folder ?? this.deps.card(lost.session.cardId)?.folder);
      const changed = this.each(pmCard, (j) => setFolderGone(j, i.itemId, all, gone, this.stamp()));
      if (changed && gone === undefined) back = true;
    }
    return back;
  }

  private facts(pmCard: string, job: Job, cardId: string, seen: boolean): SessionFacts {
    const card = this.deps.card(cardId);
    const link = this.deps.sessions.link(cardId);
    const folder = sessionIn(job, cardId)?.folder ?? card?.folder;
    return {
      open: card?.startedBy?.cardId === pmCard,
      running: this.deps.runningFor(cardId) !== null,
      seen,
      folderThere: folder === undefined || this.deps.isFolder(folder),
      ...(link?.reported ? { reported: link.reported } : {}),
      ...(link?.untold !== undefined ? { owed: true } : {}),
      ...(link?.toldEnded ? { toldEnded: true } : {}),
      ...(link?.toldIdle ? { toldIdle: true } : {}),
      ...(this.isHeld(cardId) ? { held: true } : {}),
      ...(link?.toldHeld ? { toldHeld: true } : {}),
      ...(this.deps.sessions.idleOwed(cardId) ? { idleOwed: true } : {}),
      ...(this.deps.sessions.restarted(cardId) ? { restarted: true } : {}),
      ...(this.endedSince.has(cardId) ? { endedSince: true } : {}),
      ...(seen && this.refused.has(cardId) && this.forReset.has(cardId) ? { limited: true } : {}),
    };
  }

  /**
   * Sessions it started that no open item has: one from before the jobs, or one
   * that is no longer an item's last. An item that ended says it already, also
   * when its whole job has. An item that ended BECAUSE the user closed
   * its session covers nothing: that is the news (issue 2223).
   */
  private strays(pmCard: string, job: Job, plan: ResumePlan): { cardId: string; name: string; byUser?: true }[] {
    const ended = allJobs(this.deps.book.record(pmCard)).flatMap((j) => j.items.filter((i) => i.ending));
    const byClose = new Set(job.items.filter((i) => i.ending?.reason === YOU_CLOSED_IT).map((i) => i.id));
    const covered = new Set([
      ...plan.items.filter((i) => !byClose.has(i.itemId)).flatMap((i) => i.sessions.map((s) => s.session.cardId)),
      ...ended.filter((i) => i.ending?.reason !== YOU_CLOSED_IT).flatMap((i) => i.sessions.map((s) => s.cardId)),
    ]);
    const { sessions } = this.deps;
    return [...sessions.closedUntold(pmCard), ...sessions.stoppedUntold(pmCard)].filter((c) => !covered.has(c.cardId));
  }

  // ── the one message ───────────────────────────────────────────────────────

  private async tellPm(
    pmCard: string,
    plan: ResumePlan,
    changed: ReadonlyMap<string, Found>,
    head: string,
    fresh: boolean
  ): Promise<void> {
    const looks = await this.looks(plan);
    const job = this.board(pmCard);
    if (this.stopped || !job) return;
    if (job.state !== 'running') return void this.asleep.set(pmCard, head);

    this.composed.add(pmCard);
    const items: ItemNow[] = [];
    const sayers: (() => void)[] = [];
    for (const p of plan.items) {
      const item = job.items.find((i) => i.id === p.itemId);
      if (!item || item.ending) continue;
      const sessions = p.sessions.map((s): SessionNow => {
        const { cardId, folder, name, purpose } = s.session;
        const reported = this.deps.sessions.link(cardId)?.reported ?? s.reported;
        const found = reported ? 'reported' : this.stillSo(cardId, changed.get(cardId) ?? s.found);
        sayers.push(() => this.said(pmCard, cardId, found));
        const held = found === 'held' ? this.deps.sessions.held?.(cardId) : undefined;
        return {
          name,
          review: purpose === 'review',
          found,
          ...(held ? { held } : {}),
          ...(reported ? { reported } : {}),
          ...(folder ? { folder, ...(looks.has(folder) ? { look: looks.get(folder) } : {}) } : {}),
        };
      });
      items.push({ id: item.id, title: item.title, stage: item.stage, sessions, ...this.cutStart(p.starting, item) });
      if (p.starting) {
        const { at } = p.starting;
        sayers.push(() =>
          this.noteEach(pmCard, (j) =>
            j.items.find((i) => i.id === item.id)?.starting?.at === at ? setStarting(j, item.id, undefined) : undefined
          )
        );
      }
    }
    const reports = this.deps.sessions.reports(pmCard);
    const strays = this.strays(pmCard, job, plan);
    for (const { cardId } of strays) sayers.push(() => this.deps.sessions.said(cardId, pmCard, 'ended'));
    if (fresh) sayers.push(() => this.deps.sessions.briefed(pmCard));
    const edit = this.deps.edits?.owed(pmCard);
    if (edit) sayers.push(() => edit.said());
    // Put together when it goes in: it may wait behind a question for hours, and what it says
    // of the settings has to be so by then (issue 2194). What became of the worker sessions is
    // as it was found here: what they do from now on is news of its own (`composed`).
    const text = (): string | undefined => {
      const now = this.board(pmCard);
      if (!now) return undefined;
      const edited = edit?.words();
      return pickUpText({
        head,
        job: now,
        items,
        // a finished job too: one that is stuck stays on the board until it is put right
        stuck: currentJobs(this.deps.book.record(pmCard)).flatMap((j) => j.items).flatMap((i) =>
          i.ending && i.after?.step === 'stuck' && i.needsYou ? [{ id: i.id, title: i.title, reason: i.needsYou.reason }] : []
        ),
        strays: strays.filter((s) => !s.byUser).map((s) => s.name || 'a session with no name'),
        closed: strays.flatMap((s) => {
          if (!s.byUser) return [];
          const item = itemOfSession(now, s.cardId);
          return [{ name: s.name || 'a session with no name', ...(item?.ending?.reason === YOU_CLOSED_IT ? { item: item.id } : {}) }];
        }),
        reports: reports.texts,
        moreReports: reports.more,
        // one that is given the job from the start is given it as it is now
        ...(edited !== undefined && !fresh ? { edited } : {}),
        ...(fresh ? { briefing: this.deps.briefing(pmCard) } : {}),
      });
    };
    const refused = this.refused.get(pmCard);
    await new Promise<void>((resolve) => {
      // not said: it is still owed, and said when the PM session is next opened
      const lost = (): void => {
        this.asleep.set(pmCard, head);
        resolve();
      };
      const told = this.deps.tell(
        pmCard,
        text,
        () => {
          try {
            this.sentOn(pmCard, refused);
            for (const say of sayers) say();
            reports.said();
          } finally {
            resolve();
          }
        },
        lost,
        () => {
          const wanted = this.runs(pmCard);
          if (!wanted) lost();
          return wanted;
        }
      );
      if (!told) lost();
    });
  }

  private stillSo(cardId: string, found: Found): Found {
    const should = (['go-on', 'running', 'limited', 'idle', 'fresh'] as Found[]).includes(found);
    return should && this.deps.runningFor(cardId) === null ? 'not-back' : found;
  }

  private said(pmCard: string, cardId: string, found: Found): void {
    // a restarted one is no ending: it may be back by now, and what becomes of it then is news
    if (['died', 'ended', 'closed', 'user-closed', 'gone', 'not-back'].includes(found)) this.deps.sessions.said(cardId, pmCard, 'ended');
    else if (found === 'held') this.deps.sessions.said(cardId, pmCard, 'held');
    // one that waits for the limit is quiet too, and needs no notice of its own to say so
    else if (found === 'idle' || found === 'limited') this.deps.sessions.said(cardId, pmCard, 'idle');
    // it has nothing to go on with, and the PM session gives it its task again
    else if (found === 'fresh') this.noteEach(pmCard, (j) => setWorking(j, cardId, false));
  }

  private cutStart(starting: ItemStart | undefined, item: JobItem): Pick<ItemNow, 'starting'> {
    if (!starting || item.starting?.at !== starting.at) return {};
    const { name, folder, branch } = starting;
    return {
      starting: {
        name,
        ...(folder ? { folder } : {}),
        ...(branch ? { branch } : {}),
        folderThere: folder !== undefined && this.deps.isFolder(folder),
      },
    };
  }

  private async looks(plan: ResumePlan): Promise<Map<string, FolderLook>> {
    const folders = [
      ...new Set(plan.items.flatMap((i) => i.sessions).flatMap((s) => (s.session.folder && s.found !== 'gone' ? [s.session.folder] : []))),
    ];
    const out = new Map<string, FolderLook>();
    const next = async (): Promise<void> => {
      for (let f = folders.shift(); f !== undefined && !this.stopped; f = folders.shift()) {
        out.set(f, await this.deps.sessions.look(f).catch(() => ({})));
      }
    };
    await Promise.all(Array.from({ length: LOOKS_AT_ONCE }, next));
    return out;
  }

  // ── a limit that refused it ───────────────────────────────────────────────

  /** Every session waits for the reset it was given: two may name different ones. */
  private onceMore(cardId: string): void {
    const pmCard = this.isPmCard(cardId) ? cardId : this.deps.jobOfSession(cardId)?.pmCard;
    // only what picking the job up set going: a limit in the middle of a job is not this module's
    if (!pmCard || !this.taken.has(pmCard) || !this.opened.has(cardId) || this.again.has(cardId)) return;
    // the report and the project's commands are `JobEnds`'s, and it does not send them again
    if (!this.board(pmCard)) return;
    this.again.add(cardId);
    this.forReset.set(cardId, pmCard);
    this.deps.log.info('pm: the usage limit refused a session its turn; sent once more after the reset', { cardId });
    const wait = (): void => {
      // closed, or on another job by now
      if (!this.forReset.has(cardId)) return;
      const after = this.refused.get(cardId);
      // it is at work again, or was: somebody else sent it on
      if (after === undefined && cardId !== pmCard) return void this.forReset.delete(cardId);
      // ...and a PM session that went on by itself has still to hear what was kept for it (`isUnderWay`)
      const left = (after ?? 0) - this.deps.now();
      if (left > 0) return this.soon(wait, Math.min(left, LIMIT_CHECK_MS));
      if (this.under.has(pmCard)) return this.soon(wait, BUSY_MS);
      this.forReset.delete(cardId);
      this.take(pmCard);
    };
    wait();
  }

  // ── small things ──────────────────────────────────────────────────────────

  /** The open jobs, as one. */
  private board(pmCard: string): Job | undefined {
    return boardJob(this.deps.book.record(pmCard));
  }

  private runs(pmCard: string): boolean {
    return this.board(pmCard)?.state === 'running';
  }

  /** Change whichever open job this is about; true when one was. */
  private each(pmCard: string, f: (job: Job) => Job | undefined): boolean {
    return openJobs(this.deps.book.record(pmCard)).filter((j) => this.deps.book.change(pmCard, j.id, f)).length > 0;
  }

  private noteEach(pmCard: string, f: (job: Job) => Job | undefined): void {
    for (const { id } of openJobs(this.deps.book.record(pmCard))) this.deps.note(pmCard, id, f);
  }

  private soon(run: () => unknown, ms = 0): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (!this.stopped) run();
    }, ms);
    t.unref?.();
    this.timers.add(t);
  }

  private stamp(): string {
    return new Date(this.deps.now()).toISOString();
  }
}

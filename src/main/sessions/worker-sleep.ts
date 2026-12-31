// A finished worker session goes to sleep (issue 2377).
//
// A worker session that has reported waits for its item to end, often for hours,
// and holds an AI process and its helper programs all that time. After a quiet
// quarter of an hour its process is ended. The card and the conversation stay,
// and it is opened again when somebody has something for it.
//
// THIS MODULE DECIDES; IT ENDS AND STARTS NOTHING ITSELF. The process ends
// through the teardown every closed or restarted card goes through, and begins
// through `CardWaker`, which the pick-up after a relaunch uses.
//
// THE RULES
//
//  * Never lose work. It sleeps only when everything in `awakeBecause` is clear,
//    the window says that the card is not on screen and nothing is unsent in it,
//    and, asked once more in the same breath as the end, all of that still
//    holds. What nobody can say counts as a reason to stay awake.
//  * A sleeping card is started by `wake`, and by nothing else: not by being
//    shown, not by a restart of the app. `mayStart` is the gate.
//  * A message for a sleeping session is on its card, and on the disk, BEFORE
//    anything starts, and leaves it only when the session has taken it. It goes
//    in under an id of its own, and Claude Code runs a prompt with a known id
//    once, so sending it again after a crash is safe.
//  * Its report stays valid while it sleeps, and is opened again (`moreWork`) at
//    the moment new work really goes in.
//  * Nothing but the user sets it going when a new start would be refused
//    (`holdOf`): its work is paused, its item is over, its PM is closed or gone.
//    Asked before every wake, and again before each message goes in. What waits
//    stays on the card until that is over.
import crypto from 'crypto';
import { errorText } from '../../shared/error-text';
import type { StartedBy, TearDownWhy } from '../../shared/started-sessions';
import type { SessionIdentity, SessionStatus, SessionSummary } from '../../shared/sessions';
import { formatSiblingPrompt, markerRef } from '../../shared/sibling-message';
import {
  SLEEP_AFTER_MS,
  SLEEP_MAIL_CHARS,
  SLEEP_MAIL_MAX,
  type CardSleep,
  type SleepFailure,
  type SleepHold,
  type SleepMail,
  type WakeAnswer,
} from '../../shared/worker-sleep';
import type { Logger } from '../log/logger';
import type { Woken } from './card-waker';

/** How often it looks. */
export const SLEEP_LOOK_MS = 60_000;

/** What the window says of a card: nothing in the way, or what is. Null: it did not say. */
export type WindowSays = 'clear' | 'shown' | 'draft' | null;

export interface WorkerSleepDeps {
  /** the setting, and false while the workspace cannot be saved */
  on(): boolean;
  /** every card another session started */
  started(): readonly { cardId: string; startedBy: StartedBy }[];
  sleepOf(cardId: string): CardSleep | undefined;
  /** kept on disk before this returns; false when the card is gone */
  setSleep(cardId: string, sleep: CardSleep | undefined): boolean;
  /** the card a session is on */
  cardOf(liveId: string): string | null;
  /** the card's session, when its process is running */
  live(cardId: string): { liveId: string; status: SessionStatus } | null;
  isPm(cardId: string): boolean;
  /** `isAtWork` in `sleep-facts.ts` */
  atWork(liveId: string): boolean;
  /** why this worker session may not be set going without the user; undefined when it may */
  holdOf(cardId: string): SleepHold | undefined;
  /** all that is still to come is a timer or a schedule of its own (`onlyScheduled` in `sleep-facts.ts`) */
  scheduled(liveId: string): boolean;
  /** a question or an approval waits for the user, whatever the status says */
  isHeld(liveId: string): boolean;
  /** a question it asked that nobody has answered, a finish command at work, the user in it */
  kept(cardId: string): boolean;
  /** something is on its way: a queued message, a close, a start */
  underWay(cardId: string): boolean;
  /** its conversation can be opened again */
  canResume(cardId: string): boolean;
  window(cardId: string): Promise<WindowSays>;
  /** end its process, as a clean suspend does */
  end(cardId: string): void;
  /** open it again, in its own conversation only */
  open(cardId: string): Promise<Woken>;
  folderThere(cardId: string): boolean;
  /** when the usage limit that is reached now is over; null when none is */
  limitedUntil(): number | null;
  /** `ours`: not the user's own words */
  submit(liveId: string, text: string, promptId: string, ours: boolean): boolean;
  /** does its AI name the prompts it takes (`taken`)? One that does not has taken what was written to it */
  names(cardId: string): boolean;
  /** the user's "allow all" on a session: one that is only woken goes on as it was */
  allowsAll(liveId: string): boolean;
  allowAll(liveId: string): void;
  /** more work on an item it has reported: what to add, and what to do once it is in */
  moreWork(starterCard: string, workerCard: string): { note: string; sent(): void } | null;
  /** the user wrote to it, or the session that started it did */
  heard(cardId: string, from: 'user' | 'starter'): void;
  /** a message from switchboard for the session that started this one */
  tell(starterCard: string, text: string): void;
  nameOf(cardId: string): string;
  /** the list the window draws has changed */
  changed(): void;
  log: Logger;
  now?: () => number;
  afterMs?: number;
  lookMs?: number;
}

/** What became of a message for a sleeping session, in the time there was to wait. */
export type Mailed =
  /** it is in */
  | { got: 'in' }
  /** it is kept, and the session is still being opened */
  | { got: 'waking' }
  /** it is kept, and the session could not be opened */
  | { got: 'failed'; failed: SleepFailure }
  /** it is kept, and the session is not opened for it */
  | { got: 'held'; hold: SleepHold }
  /** it is not kept: too many wait already, or the card is gone */
  | { got: 'refused'; why: 'full' | 'gone' };

/** Why it was not woken, as the rest of a sentence. */
export function failureWords(f: SleepFailure): string {
  switch (f.why) {
    case 'folder':
      return 'the folder it works in is not there any more';
    case 'limit':
      return f.until === undefined
        ? "the plan's usage limit is reached"
        : `the plan's usage limit is reached until ${new Date(f.until).toLocaleString('en-US')}`;
    case 'start':
      return 'its AI did not start, or its conversation could not be opened again';
  }
}

/** Why it is not woken for a message, and what has to happen first. */
export function holdWords(hold: SleepHold): string {
  switch (hold) {
    case 'paused':
      return 'the work it is part of is paused, and goes on when the user resumes it';
    case 'closed':
      return 'the user closed its PM session, and it goes on when that is open again';
    case 'over':
      return 'its item has ended, and only the user can wake it now';
    case 'gone':
      return 'the session that started it is not a PM session any more, and only the user can wake it now';
    case 'held':
      return 'its AI cannot be used for it now, and the user has to move it to another one; its card says what else would help';
  }
}

/** A card, as far as the list of sessions needs it. */
export interface SleepRow {
  cardId: string;
  /** the session on it, running or ended */
  liveId: string | null;
  identity: SessionIdentity;
  asleep: boolean;
}

/**
 * The sessions another one can read or write to, the sleeping ones too: each as
 * one that is idle, under its card's id. What is left of the process a sleeping
 * one had is not a session of its own.
 */
export function withSleeping(live: readonly SessionSummary[], cards: readonly SleepRow[]): SessionSummary[] {
  const asleep = cards.filter((c) => c.asleep);
  if (asleep.length === 0) return [...live];
  const was = new Set(asleep.map((c) => c.liveId));
  return [
    ...live.filter((s) => !was.has(s.id)),
    ...asleep.map((c) => ({
      id: c.cardId,
      name: c.identity.title,
      folder: c.identity.folder,
      providerId: c.identity.providerId,
      status: 'idle' as const,
      exited: false,
      asleep: true as const,
      ...(c.identity.accentColor === undefined ? {} : { accentColor: c.identity.accentColor }),
    })),
  ];
}

/** Who a wake is for. */
type WakeFor = 'mail' | 'user' | 'command';

export class WorkerSleep {
  /** by card: since when nothing has happened in it */
  private readonly quiet = new Map<string, { liveId: string; since: number }>();
  /** the window is being asked about these */
  private readonly asking = new Set<string>();
  /** the sessions a card had before it slept: the ids its PM still knows it by */
  private readonly former = new Map<string, string>();
  /** the user restarted this one, or gave it another AI or conversation: it may start */
  private readonly allowed = new Set<string>();
  /** being opened, for whoever asked first */
  private readonly waking = new Map<string, { run: Promise<void>; by: WakeFor }>();
  /** something waits for these, and `holdOf` was in the way: tried again once it is not */
  private readonly heldBack = new Set<string>();
  /** the user stopped these before they had read what waits: that goes in with the next prompt, or when the work is resumed */
  private readonly halted = new Set<string>();
  /** the user opened these: what `holdOf` leaves to the user may go in */
  private readonly byUser = new Set<string>();
  /** what the window has read of a card that moves without a word: `drawn` */
  private readonly said = new Map<string, SleepHold | 'schedule' | undefined>();
  private lookSoon = false;
  /** by message: the live session it was written to, until that has taken it, and what follows then */
  private readonly sentTo = new Map<string, { liveId: string; then?: () => void }>();
  /** these slept with the user's "allow all" on; not kept over a restart, as no such grant is */
  private readonly allowedAll = new Set<string>();
  /** by card: how many senders are waiting to hear */
  private readonly listening = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopped = false;

  constructor(private readonly deps: WorkerSleepDeps) {}

  /** Begin to look. Messages the last run of the app did not get in are taken up. */
  start(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => this.look(), this.deps.lookMs ?? SLEEP_LOOK_MS);
    this.timer.unref?.();
    for (const c of this.cards()) {
      this.said.set(c.cardId, this.drawn(c.cardId));
      if (this.deps.sleepOf(c.cardId)?.mail) void this.wake(c.cardId);
    }
  }

  /** The app is quitting: nothing more is ended, opened or written. */
  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
  }

  isAsleep(cardId: string): boolean {
    return this.deps.sleepOf(cardId)?.at !== undefined;
  }

  /** The id a session is known by now: a PM goes on using the one it was given at the start. */
  refOf<T>(ref: T): T | string {
    if (typeof ref !== 'string') return ref;
    const id = ref.trim().replace(/^@/, '').trim();
    // a sleeping session is listed under its card's id, and has one of its own again once awake
    const cardId = this.former.get(id) ?? this.cards().find((c) => c.cardId === id)?.cardId;
    if (cardId === undefined) return ref;
    return this.deps.live(cardId)?.liveId ?? cardId;
  }

  // ── falling asleep ────────────────────────────────────────────────────────

  /**
   * Something happened in this session: the quarter of an hour begins again. A turn is
   * told here however short it is: `look` only sees what is true when it looks.
   */
  activity(cardId: string): void {
    this.quiet.delete(cardId);
    this.sayDrawn(cardId);
  }

  /** A PM's work changed (paused, resumed, an item ended): look at once, and not in a minute. */
  workChanged(): void {
    if (!this.timer || this.stopped || this.lookSoon) return;
    this.lookSoon = true;
    setImmediate(() => {
      this.lookSoon = false;
      this.look();
    });
  }

  look(): void {
    if (this.stopped) return;
    try {
      const now = this.now();
      const cards = this.cards();
      const there = new Set(cards.map((c) => c.cardId));
      for (const kept of [this.quiet, this.heldBack, this.halted, this.byUser, this.said]) {
        for (const id of kept.keys()) if (!there.has(id)) kept.delete(id);
      }
      for (const { cardId, startedBy } of cards) {
        const sleep = this.deps.sleepOf(cardId);
        if (sleep?.mail) this.goOn(cardId, sleep, now);
        this.sayDrawn(cardId);
        if (sleep?.at !== undefined) continue;
        const live = this.deps.live(cardId);
        if (!live || this.awakeBecause(cardId, startedBy, live)) {
          this.quiet.delete(cardId);
          continue;
        }
        const q = this.quiet.get(cardId);
        if (!q || q.liveId !== live.liveId) this.quiet.set(cardId, { liveId: live.liveId, since: now });
        else if (now - q.since >= (this.deps.afterMs ?? SLEEP_AFTER_MS)) void this.fallAsleep(cardId);
      }
    } catch (err) {
      this.deps.log.warn('worker-sleep: looking threw', { error: errorText(err) });
    }
  }

  /** Something waits for this one: see to it that it goes in as soon as it may. */
  private goOn(cardId: string, sleep: CardSleep, now: number): void {
    if (this.waking.has(cardId) || this.holdsBack(cardId)) return;
    const again = this.heldBack.delete(cardId);
    // resumed: a Stop from before that is over too
    if (again) this.halted.delete(cardId);
    const live = sleep.at === undefined ? this.deps.live(cardId) : null;
    if (live) return this.deliver(cardId, live.liveId);
    // the usage limit is over: what waited for that goes on by itself
    if (again || (sleep.failed?.why === 'limit' && now >= (sleep.failed.until ?? 0))) void this.begin(cardId, 'mail');
  }

  /** Is something in the way of what waits for this one? Then it is tried again once that is over. */
  private holdsBack(cardId: string): boolean {
    if (!this.deps.holdOf(cardId)) return false;
    this.heldBack.add(cardId);
    return true;
  }

  /** What the page of a sleeping one, and the row of one that is awake, say of the moment. */
  private drawn(cardId: string): SleepHold | 'schedule' | undefined {
    if (this.isAsleep(cardId)) return this.deps.holdOf(cardId);
    return this.awakeForSchedule(cardId) ? 'schedule' : undefined;
  }

  /** The window reads it when something else changes, so it is told when only this has. */
  private sayDrawn(cardId: string): void {
    const now = this.drawn(cardId);
    if (this.said.get(cardId) === now) return;
    this.said.set(cardId, now);
    this.deps.changed();
  }

  /** It would sleep, but for a timer or a schedule of its own. */
  awakeForSchedule(cardId: string): boolean {
    const live = this.deps.live(cardId);
    // asked for every card of the list, and hardly any has one
    if (!live || !this.deps.scheduled(live.liveId)) return false;
    const link = this.cards().find((c) => c.cardId === cardId)?.startedBy;
    return link !== undefined && this.awakeBecause(cardId, link, live, true) === undefined;
  }

  /** Everything main knows that keeps a session awake; undefined when nothing does. `butWork`: leave out what is still to come. */
  private awakeBecause(cardId: string, link: StartedBy, live: { liveId: string; status: SessionStatus }, butWork = false): string | undefined {
    if (!this.deps.on()) return 'off';
    if (this.deps.isPm(cardId)) return 'pm';
    // opened and given nothing to do: there is no conversation to come back to
    if (!link.reported || link.noTask) return 'not reported';
    if (link.yours) return 'the user';
    if (live.status !== 'idle' && live.status !== 'done') return live.status;
    // one that is held back does not go in by waiting: it is as well kept in a session that sleeps
    if (this.deps.sleepOf(cardId) && !this.deps.holdOf(cardId)) return 'a message';
    if (!butWork && this.deps.atWork(live.liveId)) return 'at work';
    if (this.deps.isHeld(live.liveId)) return 'a question';
    if (this.deps.kept(cardId)) return 'kept';
    if (this.deps.underWay(cardId) || this.waking.has(cardId)) return 'under way';
    if (!this.deps.canResume(cardId)) return 'no conversation';
    return undefined;
  }

  private async fallAsleep(cardId: string): Promise<void> {
    const q = this.quiet.get(cardId);
    if (!q || this.asking.has(cardId)) return;
    this.asking.add(cardId);
    try {
      const said = await this.deps.window(cardId);
      if (this.stopped) return;
      if (said !== 'clear') {
        // looked at, or half written: it is a quarter of an hour from then
        this.quiet.delete(cardId);
        return;
      }
      // the same facts again, with nothing awaited from here to the end of the process
      const link = this.cards().find((c) => c.cardId === cardId)?.startedBy;
      const live = this.deps.live(cardId);
      if (this.quiet.get(cardId) !== q || !link || !live || live.liveId !== q.liveId) return;
      if (this.awakeBecause(cardId, link, live)) return void this.quiet.delete(cardId);
      // on the card first: whoever hears of the end asks whether it sleeps
      const mail = this.deps.sleepOf(cardId)?.mail;
      if (!this.deps.setSleep(cardId, { at: new Date(this.now()).toISOString(), ...(mail ? { mail } : {}) })) return;
      this.quiet.delete(cardId);
      this.byUser.delete(cardId);
      this.former.set(live.liveId, cardId);
      if (this.deps.allowsAll(live.liveId)) this.allowedAll.add(cardId);
      else this.allowedAll.delete(cardId);
      this.deps.end(cardId);
      this.deps.log.info('a finished worker session went to sleep', { cardId, sessionId: live.liveId });
      this.said.set(cardId, this.drawn(cardId));
      this.deps.changed();
    } catch (err) {
      this.deps.log.warn('worker-sleep: putting a session to sleep threw', { cardId, error: errorText(err) });
    } finally {
      this.asking.delete(cardId);
    }
  }

  // ── waking ────────────────────────────────────────────────────────────────

  /** May `sessions:create` start this card? A sleeping one only when it is being woken. */
  mayStart(cardId: string): boolean {
    return !this.isAsleep(cardId) || this.waking.has(cardId) || this.allowed.has(cardId);
  }

  /** The user restarted it, moved it to another AI or picked another conversation for it. */
  allow(cardId: string): void {
    if (!this.deps.sleepOf(cardId)) return;
    this.byUser.add(cardId);
    if (this.isAsleep(cardId)) this.allowed.add(cardId);
  }

  /** A start of this card has been answered. One that failed leaves nothing behind: only the next Restart may try again. */
  startAnswered(cardId: string): void {
    this.allowed.delete(cardId);
  }

  /**
   * Open it again. One at a time for a card; never rejects. For what waits on its
   * card, unless `by` says otherwise: the user, who may do so at any time, or a
   * command of the project's own, which has rules of its own for when it runs.
   */
  wake(cardId: string, by: WakeFor = 'mail'): Promise<void> {
    const held = this.waking.get(cardId);
    if (held) {
      if (by === 'mail' || held.by === 'user') return held.run;
      // that one may stop where the user, or the command, may go on
      return held.run.then(() => (this.isAsleep(cardId) ? this.wake(cardId, by) : undefined));
    }
    // one with a process is not started by this, and `deliver` knows what may go in
    if (by === 'mail' && (this.isAsleep(cardId) || !this.deps.live(cardId)) && this.holdsBack(cardId)) return Promise.resolve();
    return this.begin(cardId, by);
  }

  private begin(cardId: string, by: WakeFor): Promise<void> {
    // from the next tick, so that it is on the list before anything can ask `mayStart`
    const run = Promise.resolve()
      .then(() => this.open(cardId, by))
      .catch((err: unknown) => this.deps.log.warn('worker-sleep: waking a session threw', { cardId, error: errorText(err) }))
      .finally(() => {
        this.waking.delete(cardId);
      });
    this.waking.set(cardId, { run, by });
    return run;
  }

  private async open(cardId: string, by: WakeFor): Promise<void> {
    const sleep = this.deps.sleepOf(cardId);
    if (!sleep || this.stopped) return;
    // open already, and it only has not taken all of it yet
    const running = sleep.at === undefined ? this.deps.live(cardId) : null;
    if (running) return this.deliver(cardId, running.liveId);
    const until = this.deps.limitedUntil();
    // its first turn would only be refused. The user may open it all the same
    if (by !== 'user' && sleep.mail && until !== null && until > this.now()) return this.failed(cardId, { why: 'limit', until });
    if (!this.deps.folderThere(cardId)) return this.failed(cardId, { why: 'folder' });
    if (sleep.failed) {
      this.deps.setSleep(cardId, { ...sleep, failed: undefined });
      this.deps.changed();
    }
    const r = await this.deps.open(cardId);
    if (this.stopped) return;
    const live = this.deps.live(cardId);
    if (!r.ok || !live) return void this.failed(cardId, { why: this.deps.folderThere(cardId) ? 'start' : 'folder' });
    // it was running all along (nothing called `opened` for it)
    this.opened(cardId, live.liveId);
  }

  /** A card's session has begun, whoever asked for it. */
  opened(cardId: string, liveId: string): void {
    try {
      this.allowed.delete(cardId);
      const sleep = this.deps.sleepOf(cardId);
      if (!sleep) return;
      if (sleep.at !== undefined) {
        this.deps.setSleep(cardId, sleep.mail ? { mail: sleep.mail } : undefined);
        this.deps.log.info('a sleeping worker session was woken', { cardId, sessionId: liveId, messages: sleep.mail?.length ?? 0 });
        this.deps.changed();
      }
      this.activity(cardId);
      const starter = this.cards().find((c) => c.cardId === cardId)?.startedBy.cardId;
      const by = starter === undefined ? null : this.deps.live(starter);
      // it had this from its starter, and keeps it only while that one still does (issue 1824)
      if (this.allowedAll.delete(cardId) && by && this.deps.allowsAll(by.liveId)) this.deps.allowAll(liveId);
      this.deliver(cardId, liveId);
    } catch (err) {
      this.deps.log.warn('worker-sleep: a session that began threw', { cardId, error: errorText(err) });
    }
  }

  /** Write what waits to the session, in the order it came. It stays on the card until `taken`. */
  private deliver(cardId: string, liveId: string): void {
    if (this.halted.has(cardId)) return;
    const link = this.cards().find((c) => c.cardId === cardId)?.startedBy;
    const starter = link?.cardId;
    const hold = this.deps.holdOf(cardId);
    // the user opened it, or was the last to write to it: all but a pause of theirs is over with that.
    // `yours` is on the card, so it holds after a restart too, for what was written and not taken
    const held = hold !== undefined && (hold === 'paused' || hold === 'held' || !(this.byUser.has(cardId) || link?.yours));
    for (const m of this.deps.sleepOf(cardId)?.mail ?? []) {
      if (this.sentTo.get(m.id)?.liveId === liveId) continue;
      // the user's own words are never held up
      if (held && m.from) {
        this.heldBack.add(cardId);
        continue;
      }
      const more = m.from?.starter && starter !== undefined ? this.deps.moreWork(starter, cardId) : null;
      const text = m.from
        ? formatSiblingPrompt(m.from, more ? `${m.text}\n\n${more.note}` : m.text, 'automatic', markerRef(m.id))
        : m.text;
      // the order is kept: the next one waits for this one
      if (!this.deps.submit(liveId, text, m.id, m.from !== undefined)) return;
      this.sentTo.set(m.id, { liveId, ...(more ? { then: () => more.sent() } : {}) });
      if (!m.from) this.deps.heard(cardId, 'user');
      else if (m.from.starter) this.deps.heard(cardId, 'starter');
      if (!this.deps.names(cardId)) this.taken(liveId, m.id);
    }
  }

  /** The session says it has taken the prompt with this id. */
  taken(liveId: string, promptId: string): void {
    // asked for every prompt of every session
    const sent = this.sentTo.get(promptId);
    if (sent?.liveId !== liveId) return;
    this.sentTo.delete(promptId);
    const cardId = this.deps.cardOf(liveId);
    const sleep = cardId === null ? undefined : this.deps.sleepOf(cardId);
    if (cardId === null || !sleep) return;
    this.keep(cardId, sleep, (sleep.mail ?? []).filter((m) => m.id !== promptId));
    sent.then?.();
  }

  /** A prompt went in, whoever sent it: the user's Stop is over, and what they stopped goes in after it. */
  promptSent(liveId: string): void {
    if (this.halted.size === 0) return;
    const cardId = this.deps.cardOf(liveId);
    if (cardId !== null && this.halted.delete(cardId)) this.deliver(cardId, liveId);
  }

  /**
   * Prompts with these ids were accepted for the session and never written.
   * `stopped`: the user pressed Stop while they waited for a setting. Their own
   * words go, as those of every prompt they stop. What another session sent stays
   * on the card, and its PM is told.
   */
  dropped(liveId: string, promptIds: readonly string[], stopped: boolean): void {
    try {
      const ids = promptIds.filter((id) => this.sentTo.get(id)?.liveId === liveId);
      const cardId = ids.length > 0 ? this.deps.cardOf(liveId) : null;
      const sleep = cardId === null ? undefined : this.deps.sleepOf(cardId);
      for (const id of ids) this.sentTo.delete(id);
      if (cardId === null || !sleep?.mail || !stopped) return;
      this.halted.add(cardId);
      const left = sleep.mail.filter((m) => m.from || !ids.includes(m.id));
      if (left.length < sleep.mail.length) this.keep(cardId, sleep, left);
      const starter = this.cards().find((c) => c.cardId === cardId)?.startedBy.cardId;
      if (starter === undefined || !left.some((m) => m.from?.starter && ids.includes(m.id))) return;
      this.deps.tell(
        starter,
        `[switchboard: the user stopped the session "${this.deps.nameOf(cardId)}" as it woke, before it had read what you sent it. ` +
          'That is kept, and goes in when the user writes to that session or resumes your work. Do not send it again.]'
      );
    } catch (err) {
      this.deps.log.warn('worker-sleep: prompts that were dropped threw', { sessionId: liveId, error: errorText(err) });
    }
  }

  /**
   * A session's process is gone. `why`: the app ended it, and it goes on some
   * other time with what still waits. One that ended by itself before it had
   * taken what it was woken for did not wake: it sleeps again, and says so. One in
   * which all that waits was held back had been awake (issue 2432): that goes in when
   * the hold is over, as it would have.
   */
  ended(liveId: string, why?: TearDownWhy): void {
    try {
      const cardId = this.deps.cardOf(liveId);
      if (cardId === null) return;
      // the end of a process it had before, heard late
      const now = this.deps.live(cardId);
      if (now && now.liveId !== liveId) return;
      this.quiet.delete(cardId);
      this.halted.delete(cardId);
      const sleep = this.deps.sleepOf(cardId);
      if (this.stopped || !sleep?.mail || sleep.at !== undefined) return;
      const tried = sleep.mail.filter((m) => this.sentTo.delete(m.id)).length > 0;
      if (why !== undefined || (!tried && this.holdsBack(cardId))) return;
      this.former.set(liveId, cardId);
      this.failed(cardId, { why: 'start' });
    } catch (err) {
      this.deps.log.warn('worker-sleep: a session that ended threw', { sessionId: liveId, error: errorText(err) });
    }
  }

  private failed(cardId: string, failed: SleepFailure): void {
    const sleep = this.deps.sleepOf(cardId);
    const card = this.cards().find((c) => c.cardId === cardId);
    if (!sleep || !card) return;
    this.deps.setSleep(cardId, { ...sleep, at: sleep.at ?? new Date(this.now()).toISOString(), failed });
    this.said.set(cardId, this.drawn(cardId));
    this.deps.log.warn('a sleeping worker session could not be woken', { cardId, why: failed.why, messages: sleep.mail?.length ?? 0 });
    this.deps.changed();
    // a sender that is still waiting is told in its answer
    if (!sleep.mail?.some((m) => m.from) || (this.listening.get(cardId) ?? 0) > 0) return;
    this.deps.tell(
      card.startedBy.cardId,
      `[switchboard: the session "${this.deps.nameOf(cardId)}", which was asleep, could not be woken: ${failureWords(failed)}. ` +
        `What you sent it is kept and goes in when it wakes${failed.why === 'limit' ? ', which switchboard tries again then' : '. The user sees this on its row'}. ` +
        'Do not send it again.]'
    );
  }

  // ── messages ──────────────────────────────────────────────────────────────

  /** A message from another session for this sleeping one, waiting at most `waitMs` to say what became of it. */
  async send(cardId: string, from: NonNullable<SleepMail['from']>, text: string, waitMs: number): Promise<Mailed> {
    const id = this.put(cardId, { text, from });
    if (typeof id !== 'string') return id;
    this.listening.set(cardId, (this.listening.get(cardId) ?? 0) + 1);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const late = new Promise<'late'>((resolve) => {
        timer = setTimeout(() => resolve('late'), waitMs);
      });
      const r = await Promise.race([this.wake(cardId), late]);
      if (!this.cards().some((c) => c.cardId === cardId)) return { got: 'refused', why: 'gone' };
      const sleep = this.deps.sleepOf(cardId);
      // gone from the card, or written and only not confirmed yet
      if (!sleep?.mail?.some((m) => m.id === id) || this.sentTo.has(id)) return { got: 'in' };
      const hold = this.deps.holdOf(cardId);
      if (hold) return { got: 'held', hold };
      return r !== 'late' && sleep.failed ? { got: 'failed', failed: sleep.failed } : { got: 'waking' };
    } finally {
      clearTimeout(timer);
      const left = (this.listening.get(cardId) ?? 1) - 1;
      if (left > 0) this.listening.set(cardId, left);
      else this.listening.delete(cardId);
    }
  }

  /**
   * The user opens it, with a message or only to look. A message is answered as
   * soon as it is kept: the box it stood in has to be empty before the woken
   * session's own box is there, which shows the same draft.
   */
  async wakeByUser(cardId: string, text: string | undefined): Promise<WakeAnswer> {
    const said = text?.trim() ? text : undefined;
    // it would only be refused its start, and what was typed stays in the box
    if (this.isAsleep(cardId) && this.deps.holdOf(cardId) === 'held') return { ok: false };
    this.byUser.add(cardId);
    if (!this.isAsleep(cardId)) {
      // it woke a moment ago: the message goes in as any other
      const live = this.deps.live(cardId);
      if (!live || said === undefined) return { ok: live !== null };
      const ok = this.deps.submit(live.liveId, said, crypto.randomUUID(), false);
      if (ok) this.deps.heard(cardId, 'user');
      return ok ? { ok, kept: true } : { ok };
    }
    if (said !== undefined && typeof this.put(cardId, { text: said }) !== 'string') return { ok: false };
    const woken = this.wake(cardId, 'user');
    if (said !== undefined) return { ok: true, kept: true };
    await woken;
    return { ok: !this.isAsleep(cardId) };
  }

  private put(cardId: string, m: Omit<SleepMail, 'id'>): string | Extract<Mailed, { got: 'refused' }> {
    const sleep = this.deps.sleepOf(cardId);
    if (!sleep) return { got: 'refused', why: 'gone' };
    const mail = sleep.mail ?? [];
    const full = m.from !== undefined && mail.filter((x) => x.from).length >= SLEEP_MAIL_MAX;
    if (full || m.text.length > SLEEP_MAIL_CHARS) return { got: 'refused', why: 'full' };
    const id = crypto.randomUUID();
    return this.keep(cardId, sleep, [...mail, { id, ...m }]) ? id : { got: 'refused', why: 'gone' };
  }

  private keep(cardId: string, sleep: CardSleep, mail: SleepMail[]): boolean {
    const next: CardSleep = { ...sleep, mail };
    if (mail.length === 0) delete next.mail;
    const ok = this.deps.setSleep(cardId, next.at === undefined && !next.mail ? undefined : next);
    this.deps.changed();
    return ok;
  }

  private cards(): readonly { cardId: string; startedBy: StartedBy }[] {
    return this.deps.started();
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}

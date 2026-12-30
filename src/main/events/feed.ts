// Event feed v1 (P1-E4-01, §5.12): the user-facing projection of session
// status changes. Only attention-worthy transitions become feed events —
// the feed answers "what needs me / what finished", not "what happened".
//
// ── AND, SINCE P2-E13-05, ONE KIND THAT IS NOT A STATUS ─────────────────────
//
// §5.12's event table has always named rows that belong to no session status —
// "Subagent started/finished", "Context handoff A → B transfer occurred", "Git:
// commit created", "Service status". `dispatch-result` is the first of them to
// be built, and building it is what forced the rule below to be stated properly
// rather than assumed.
import { StatusChange } from '../sessions/session-manager';
import type { DispatchResultDto } from '../../shared/dispatch-result';
import type { LoopingDto } from '../../shared/repeated-failure';

/**
 * The kinds a row can be.
 *
 * The first five are session STATUSES (plus `ready`, which is a `done` that has
 * been looked at). `dispatch-result` is not: it is a thing that happened to
 * ANOTHER session, reported on this one's row.
 */
export type FeedKind =
  | 'done'
  | 'ready'
  | 'needs-input'
  | 'needs-permission'
  | 'crashed'
  | 'dispatch-result'
  | 'looping';

/**
 * Kinds that describe THIS session's latest attention state.
 *
 * ⚠️ THE ONE-ITEM-PER-SESSION RULE IS SCOPED TO THESE, and stating that scope is
 * the whole of what P2-E13-05 changed here. §5.12's rule reads *"one item per
 * session: the session's LATEST ATTENTION STATE. A new event from a session
 * replaces its previous one"* — and every word of it is about state. A
 * dispatch-result is not a state of the session it is filed under; it is a
 * report about a session the author dispatched. Letting the author's own next
 * status change replace it would mean the findings vanished the moment the
 * author typed anything, which is precisely when a user is most likely to type.
 *
 * So a session can carry at most one STATUS row and any number of
 * dispatch-result rows (one per dispatched session), and the two families never
 * displace each other.
 */
const STATUS_KINDS: ReadonlySet<FeedKind> = new Set<FeedKind>([
  'done',
  'ready',
  'needs-input',
  'needs-permission',
  'crashed',
]);

export interface FeedEvent {
  id: number;
  /**
   * Whose ROW this is.
   *
   * For a status kind, the session the status belongs to. For a
   * `dispatch-result`, **the AUTHOR** — #950's first done-when bullet, and the
   * point of the whole surface: a review comes back to the person who asked for
   * it, not to the card that produced it. The reviewer's own `done` is a
   * separate, ordinary row on its own card.
   */
  sessionId: string;
  kind: FeedKind;
  at: string;
  /** set on, and only on, `kind === 'dispatch-result'` */
  dispatch?: DispatchResultDto;
  /** set on, and only on, `kind === 'looping'` (#1668) */
  looping?: LoopingDto;
  /**
   * The user said "seen" to a crash, a loop or a returned review (issue 2334):
   * the row stays, since the card still offers what can be done about it, and
   * nothing counts it any more. What `ready` is to a `done`.
   */
  seen?: true;
  /**
   * On a `done` only: the session's AI set itself a wakeup that is due at this
   * time (epoch ms), so the work goes on by itself (issue 2200). The window
   * does not bring the session forward for such a row; nothing displays it.
   */
  wakeAt?: number;
}

const ATTENTION: ReadonlySet<string> = new Set<FeedKind>([
  'done',
  'needs-input',
  'needs-permission',
  'crashed',
]);

/** The rows a card draws a notice for, with a "Got it" of its own (issue 2334). */
const NOTICE_KINDS: ReadonlySet<FeedKind> = new Set<FeedKind>(['dispatch-result', 'looping']);
/** The rows "Mark as seen" takes out of the counts, beside finished work. */
const SEEN_KINDS: ReadonlySet<FeedKind> = new Set<FeedKind>(['crashed', ...NOTICE_KINDS]);

export class EventFeed {
  private events: FeedEvent[] = [];
  private nextId = 1;
  private listeners = new Set<(e: FeedEvent | null) => void>();

  private heldRequestProbe: ((sessionId: string) => boolean) | null = null;
  /** the change `ingest` declined for a session whose demand is still held;
   *  see `releaseHeld` */
  private readonly parked = new Map<string, StatusChange>();

  private wakeupProbe: ((sessionId: string) => number | undefined) | null = null;

  constructor(private readonly maxEvents = 500) {}

  /** Teach the feed when a session's pending wakeup is due (issue 2200): see `FeedEvent.wakeAt`. */
  setWakeupProbe(fn: (sessionId: string) => number | undefined): void {
    this.wakeupProbe = fn;
  }

  /** Fails open: a probe that throws files the row as it always was. */
  private wakeAtFor(body: Pick<FeedEvent, 'kind' | 'sessionId'>): number | undefined {
    if (body.kind !== 'done') return undefined;
    try {
      return this.wakeupProbe?.(body.sessionId);
    } catch {
      return undefined;
    }
  }

  /**
   * Teach the feed whether main is still holding a request for a session
   * (#1258). See `ingest` for what it is used for and why it is asked here as
   * well as in the status machine.
   */
  setHeldRequestProbe(fn: (sessionId: string) => boolean): void {
    this.heldRequestProbe = fn;
  }

  /**
   * Is this session's row a DEMAND that main is still holding a request for?
   *
   * Both halves matter. The probe alone would keep a `done` row alive for a
   * session that happened to ask again; the row alone is the old behaviour.
   * Fails open to that old behaviour: a probe that throws must not be the
   * reason a row can never leave.
   */
  private demandStillHeld(sessionId: string): boolean {
    if (!this.heldRequestProbe) return false;
    const row = this.events.find((e) => e.sessionId === sessionId && STATUS_KINDS.has(e.kind));
    if (!row || (row.kind !== 'needs-permission' && row.kind !== 'needs-input')) return false;
    try {
      return this.heldRequestProbe(sessionId) === true;
    } catch {
      return false;
    }
  }

  /**
   * Wire to SessionManager.onStatusChange. Returns the feed event, if any.
   *
   * Semantics (Dan, 2026-07-22): ONE event per session — the session's
   * latest attention state. Any new status change REPLACES that session's
   * prior event; a non-attention change (e.g. needs-permission → working
   * after an approval) simply clears it. A `done` stays visible until the
   * session produces something newer.
   *
   * "That session's prior event" means its prior STATUS event — see
   * `STATUS_KINDS`.
   */
  ingest(change: StatusChange): FeedEvent | null {
    // A DEMAND MAIN IS STILL HOLDING DOES NOT LEAVE BECAUSE THE STATUS MOVED
    // (#1258).
    //
    // Every "N need you" readout counts this list: the Sessions list's
    // total, each group's own line, the strip's chip, the lit row and pill,
    // the queue. So "cleared without a replacement" below was the
    // line that took an approval off every one of them at once, the moment
    // the CLI streamed its next frame and the status read `working` again:
    // 51 of 305 held requests in the owner's log, with the approval bar the
    // only thing left that knew, and only if its card was on screen.
    //
    // The status machine no longer makes that move (`transition`'s `held`).
    // This is the second lock on the same door, and it is here on purpose:
    // the request being held is the FACT, the status is a report of it, and
    // a list people act on should not depend on every future writer of a
    // status getting that right.
    //
    // ONLY a move to a non-attention state is refused. `done` and `crashed`
    // still replace the row: a turn that ended, or a session that died, is
    // not waiting on an answer any more, whatever is left in the router.
    if (!ATTENTION.has(change.to) && this.demandStillHeld(change.sessionId)) {
      // remembered, so the row can leave when the request does: see `releaseHeld`
      this.parked.set(change.sessionId, change);
      return null;
    }
    this.parked.delete(change.sessionId);
    const removed = this.dropStatusFor(change.sessionId);
    if (!ATTENTION.has(change.to)) {
      // cleared without a replacement (e.g. permission granted) — tell
      // subscribers the list changed, so the window drops the stale item
      if (removed) this.notify(null);
      return null;
    }
    return this.add({
      sessionId: change.sessionId,
      kind: change.to as FeedKind,
      at: change.at,
    });
  }

  /**
   * A dispatched session finished — report it on the AUTHOR's row (P2-E13-05).
   *
   * One row per dispatched session: a second result from the same reviewer
   * replaces the first, because there is only ever one report being held for it
   * (`DispatchResults` spends the link on the first completion). Two different
   * reviewers reporting to one author are two rows, which is the honest count —
   * they are two findings to read and two injects to decide about.
   */
  dispatchResult(authorSessionId: string, dispatch: DispatchResultDto): FeedEvent {
    // No notification for the removal half: `add` below fires one, and `ingest`
    // makes the same choice for the same reason — a replacement is one change.
    this.dropResult(authorSessionId, dispatch.reviewer);
    return this.add({
      sessionId: authorSessionId,
      kind: 'dispatch-result',
      at: new Date().toISOString(),
      dispatch,
    });
  }

  /**
   * The row this result already has, if any — keyed by BOTH ends so a replacement
   * cannot take a different author's row for the same reviewer. (Impossible
   * today, since there is one link per dispatched session; free to make
   * impossible by construction.)
   */
  private dropResult(authorSessionId: string, reviewer: string): boolean {
    return this.drop(
      (e) =>
        e.kind === 'dispatch-result' &&
        e.sessionId === authorSessionId &&
        e.dispatch?.reviewer === reviewer
    );
  }

  /**
   * The session keeps hitting the same failure (#1668): file its `looping` row.
   *
   * ITS OWN FAMILY, like `dispatch-result`: not a status, so a status change
   * neither replaces nor clears it (a permission asked mid-loop must not take
   * it away), and it never displaces the session's status row. One per
   * session: a second episode replaces the first. The detector
   * (`repeated-failure.ts`) decides when one starts and ends; this only keeps
   * the row.
   *
   * QUIET BY CONSTRUCTION: `notifier.ts` leaves the kind out of `isAttention`,
   * so it makes no sound, toast, flash or rule match, and `RAISE_EVENT_KINDS`
   * leaves it out, so it raises no window. Like a returned review, it is on
   * the list and in the queue, and its session counts as "needs you" (the
   * Sessions list's lit row, the counts, the app icon's number).
   */
  fileLooping(sessionId: string, looping: LoopingDto): FeedEvent {
    this.drop((e) => e.sessionId === sessionId && e.kind === 'looping');
    return this.add({ sessionId, kind: 'looping', at: new Date().toISOString(), looping });
  }

  /**
   * The same episode went on: the row's count and Peek target move, IN PLACE.
   * Same id, so nothing that acts once per row acts again, and a row marked
   * seen stays seen. Does nothing when the row is not there (the user put it
   * away): that episode stays away. True when a row was updated.
   */
  updateLooping(sessionId: string, looping: LoopingDto): boolean {
    const i = this.events.findIndex((e) => e.sessionId === sessionId && e.kind === 'looping');
    if (i < 0) return false;
    this.events[i] = { ...this.events[i], looping };
    // null: a change to the list, and nothing new to announce
    this.notify(null);
    return true;
  }

  /** The episode ended (the command worked, the turn ended): the row goes. */
  clearLooping(sessionId: string): void {
    if (this.drop((e) => e.sessionId === sessionId && e.kind === 'looping')) this.notify(null);
  }

  /**
   * A held request was answered, timed out or cancelled: apply any change
   * `ingest` declined while it was held (#1258).
   *
   * Without this the second lock could close and never open. A declined
   * move to `working` is not repeated by anyone: when the request is finally
   * answered the status is ALREADY `working`, no change is raised, and the row
   * would have sat there until the turn ended. Unreachable while the status
   * machine holds the line itself, which is exactly when a lock nobody
   * exercises goes wrong unnoticed. Found in review.
   */
  releaseHeld(): void {
    for (const [sessionId, change] of [...this.parked]) {
      if (this.demandStillHeld(sessionId)) continue; // another one is still waiting
      this.parked.delete(sessionId);
      this.ingest(change);
    }
  }

  /** A session was closed/removed — its event goes with it. */
  forget(sessionId: string): void {
    this.parked.delete(sessionId);
    // EVERY row filed under it, both families: the card is gone, so there is
    // nowhere for a dispatch-result on it to be read or injected either. The
    // report itself is dropped on the same teardown by `DispatchResults.forget`.
    if (this.drop((e) => e.sessionId === sessionId)) this.notify(null);
  }

  /**
   * Is a review that came back to this session still listed, and not sent on (issue
   * 2377)? One that is marked as seen is: its notice stays until "Got it", and what
   * it offers goes with the session (issue 2334).
   */
  resultIsUp(authorSessionId: string, reviewer: string): boolean {
    return this.events.some(
      (e) =>
        e.kind === 'dispatch-result' &&
        e.sessionId === authorSessionId &&
        e.dispatch?.reviewer === reviewer &&
        e.dispatch.outcome !== 'delivered'
    );
  }

  /**
   * The user looked at a finished session (clicked its event / focused it):
   * "Done." relaxes to "Ready" — still listed, no longer calling for eyes
   * (Dan 2026-07-22). Other kinds are unaffected; answering/fixing them
   * clears the item through normal status flow.
   */
  acknowledge(sessionId: string): void {
    // THE SESSION'S STATUS ROW, not whichever of its rows comes first. With a
    // dispatch-result in the list, a plain `find` by session could land on that
    // one, see a kind that is not `done`, and return — leaving a finished
    // session calling for eyes for as long as the result sat beside it.
    const e = this.events.find((x) => x.sessionId === sessionId && STATUS_KINDS.has(x.kind));
    if (!e || e.kind !== 'done') return;
    const ready: FeedEvent = { id: this.nextId++, sessionId, kind: 'ready', at: e.at };
    this.events[this.events.indexOf(e)] = ready;
    this.notify(ready);
  }

  /**
   * File this session's `done` row again, under a NEW id (#1764), and tell the
   * listeners as for any new row. For a turn whose announcement was held while
   * a background job ran (`BackgroundDoneHold`): the row is the same fact, but
   * nothing has announced it yet, and a new id is what makes the notifier and
   * the window (which acts once per id) both treat it as news. Null when the
   * session has no `done` row: it was looked at (`ready`), dismissed or forgotten.
   */
  refileDone(sessionId: string): FeedEvent | null {
    const e = this.events.find((x) => x.sessionId === sessionId && x.kind === 'done');
    if (!e) return null;
    this.drop((x) => x === e);
    return this.add({ sessionId, kind: 'done', at: new Date().toISOString() });
  }

  /**
   * The user has SEEN one crash, loop or returned review ("Mark as seen", issue
   * 2334): the row stays, out of every count and out of the queue.
   *
   * An approval or a question is refused: it is over when it is answered, and
   * no "seen" makes that untrue. Finished work has `acknowledge`.
   */
  markSeen(eventId: number): void {
    const i = this.events.findIndex((e) => e.id === eventId);
    if (i < 0 || this.events[i].seen || !SEEN_KINDS.has(this.events[i].kind)) return;
    this.events[i] = { ...this.events[i], seen: true };
    // null: a change to the list, and nothing new to announce
    this.notify(null);
  }

  /**
   * The user put ONE notice away: "Got it" on a loop or a returned review
   * (P2-E13-05, issue 2334).
   *
   * By event id, because a session can own more than one row. Only the two
   * kinds that ARE a notice on a card: a session's own state is not something
   * to put away, so an approval can never leave this way.
   */
  dismiss(eventId: number): void {
    if (this.drop((e) => e.id === eventId && NOTICE_KINDS.has(e.kind))) this.notify(null);
  }

  private add(body: Omit<FeedEvent, 'id'>): FeedEvent {
    const wakeAt = this.wakeAtFor(body);
    const e: FeedEvent = { id: this.nextId++, ...body, ...(wakeAt === undefined ? {} : { wakeAt }) };
    this.events.push(e);
    if (this.events.length > this.maxEvents) {
      this.events.splice(0, this.events.length - this.maxEvents);
    }
    this.notify(e);
    return e;
  }

  /** This session's STATUS row, if it had one. See `STATUS_KINDS`. */
  private dropStatusFor(sessionId: string): boolean {
    return this.drop((e) => e.sessionId === sessionId && STATUS_KINDS.has(e.kind));
  }

  private drop(match: (e: FeedEvent) => boolean): boolean {
    const before = this.events.length;
    this.events = this.events.filter((e) => !match(e));
    return this.events.length !== before;
  }

  private notify(e: FeedEvent | null): void {
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        /* a broken subscriber never breaks the feed (fail-open) */
      }
    }
  }

  list(): FeedEvent[] {
    return [...this.events];
  }

  /** Fires on ANY list change; the event is null for pure removals. */
  onEvent(l: (e: FeedEvent | null) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

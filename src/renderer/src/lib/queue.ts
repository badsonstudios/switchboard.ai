// The attention queue (P2-E9-03, DESIGN §5.8 + §5.12).
//
// §5.12 draws the line: "the feed is the log, the queue is the to-do list".
// The main-process EventFeed already keeps ONE item per session (its latest
// attention state); this module is the ORDERING over that list, and it is the
// single authority — the Events panel renders this order and Ctrl+Space walks
// it, so the eye and the keyboard can never disagree about what's next.
//
// Pure by construction (no React, no DOM, no IPC) so every rule below is a
// unit test rather than an e2e guess.
import { outcomeNeedsYou, type DispatchOutcome } from '../../../shared/dispatch-result';
import { SESSION_CALLS, type SessionCall } from '../../../shared/pm-board';

/** The subset of a feed event the queue orders on. */
export interface AttentionEvent {
  /** minted fresh by EventFeed on EVERY ingest — see visited-id note below */
  id: number;
  sessionId: string;
  kind: 'done' | 'ready' | 'needs-input' | 'needs-permission' | 'crashed' | 'dispatch-result' | 'looping';
  /** ISO timestamp of the status change */
  at: string;
  /**
   * THE ONE PAYLOAD THIS MODULE READS, and only for one question.
   *
   * `dispatch-result` is the only kind whose "does this still need a human"
   * answer is not settled by the kind alone: a report that has been injected is
   * a record, not a demand. That is `ready`'s relationship to `done` one family
   * over, and `ready` gets to be a KIND because `EventFeed` mints it; a delivered
   * report keeps its own kind because the row still has to say what it was.
   *
   * Structural and optional, so the queue's tests still hand it plain objects.
   */
  dispatch?: { outcome: DispatchOutcome };
}

/**
 * Priority order, straight from the plan (§5.8): a blocked agent outranks a
 * waiting one, a waiting one outranks a dead one, and finished-but-unreviewed
 * work is the tail. Lower sorts first.
 *
 * `ready` is absent on purpose and that absence is the whole
 * completed-unreviewed contract: `done` means "finished, nobody has looked",
 * and acknowledging it (EventFeed.acknowledge) rewrites it to `ready`, which
 * keeps it visible in the panel but takes it out of the to-do list.
 *
 * `dispatch-result` sits just ABOVE `done` (P2-E13-05), and the half-step is
 * argued rather than arbitrary: both are finished work nobody has looked at, but
 * a returned review has a BUTTON on it — something the user can do from the row
 * itself — while a `done` is only an invitation to go and look. §5.8 orders the
 * queue by what it costs to leave a row alone, and leaving an un-injected
 * finding alone costs the author the whole point of having dispatched.
 *
 * ⚠️ IT IS QUEUEABLE HERE AND DELIBERATELY NOT AUDIBLE. `main/events/notifier.ts`
 * leaves it out of `isAttention`, so it beeps and toasts nothing — the reviewer's
 * own `done` fired the local signal a moment earlier, on its own card, and a
 * second one for the same fact is the duplicate #948's review argued against.
 * That split is §5.12's own line: the feed is the log, the queue is the to-do
 * list, and the beep is neither.
 */
const PRIORITY: Readonly<Record<AttentionEvent['kind'], number>> = {
  'needs-permission': 0,
  'needs-input': 1,
  crashed: 2,
  'dispatch-result': 3,
  // A session hitting the same failure again and again (#1668): in the same
  // band as a returned review and for its reason, a row with buttons on it
  // (Peek, Stop) and nothing blocked. Quiet, like it: `notifier.ts` leaves it
  // out of `isAttention`, so it beeps, toasts and raises nothing.
  looping: 3,
  done: 4,
  ready: -1, // never queued; see queueable()
};

/**
 * Is this event an OUTSTANDING DEMAND — something still waiting on a human?
 *
 * Exported since #621, because it is also the rule the counters read
 * (see `callingCards`). One predicate, so the queue, the panel's reviewed
 * tail and every counter cannot disagree about what "still needs me" means.
 */
export function queueable(e: AttentionEvent): boolean {
  // A DELIVERED REPORT IS NOT A DEMAND. Its row stays — it is how the user knows
  // where the findings went — but there is nothing left to do from it, which is
  // exactly what `ready` means for a `done`. Consulted through
  // `outcomeNeedsYou` rather than compared here, so the queue and the row's own
  // copy cannot drift.
  if (e.kind === 'dispatch-result' && e.dispatch && !outcomeNeedsYou(e.dispatch.outcome)) {
    return false;
  }
  return (PRIORITY[e.kind] ?? -1) >= 0;
}

/**
 * Why an outstanding event calls the user, in the word that is said of it (issue
 * 2341): only an approval and a question are "needs you". A crash and a loop
 * keep words of their own, and a returned review is "waiting for you". Finished
 * work is not here: it has a count of its own (`finishedCards`).
 */
const CALL_OF: Readonly<Partial<Record<AttentionEvent['kind'], SessionCall>>> = {
  'needs-permission': 'needs',
  'needs-input': 'needs',
  crashed: 'crashed',
  looping: 'looping',
  'dispatch-result': 'waiting',
};

export function callOf(e: AttentionEvent): SessionCall | undefined {
  return queueable(e) ? CALL_OF[e.kind] : undefined;
}

/** Card -> why it calls. The one map every row, mark and count reads. */
export type CallingCards = ReadonlyMap<string, SessionCall>;
/** Nothing calls: one stable map. */
export const NO_CALLS: CallingCards = new Map();

/**
 * The CARDS that call the user, and why (#621, issue 2341): THE ONE DERIVATION
 * behind every count of them. A card with two outstanding events is in it once,
 * for the more urgent one.
 *
 * ── WHY THE FEED AND NOT THE STATUS ─────────────────────────────────────────
 *
 * The counters used to read the sessions' status, which asks a different
 * question from the one the Events window answers, and the two disagreed the
 * moment the user acted: dismissing an event calls `EventFeed.forget` and
 * acknowledging a finished one rewrites `done` -> `ready`, and neither moves the
 * session's STATUS, because neither is a thing the session did. So "3 need you"
 * sat there over an empty Events list.
 *
 * The feed is the authority for "is this still calling for eyes": it is the
 * list the user is looking at when they dismiss, `ready` is a kind that exists
 * only in it, and "resolved means gone" (§5.12) is already how a granted
 * permission leaves. Dismissal decrements the counts by construction rather than
 * by a second rule that has to be kept in step.
 *
 * ── THE ROWS READ THIS TOO, SINCE #1137 ─────────────────────────────────────
 *
 * A lit row is lit for a count (`rail-view`'s `attentionPaint`), so a count of N
 * is N rows you can find.
 *
 * ── AN OPEN APPROVAL OR QUESTION IS COUNTED, DISMISSED OR NOT (issue 2341) ─────
 *
 * `asking`: the cards whose session holds one right now, by its status. The board
 * and the Jobs strip read that, and it is what "needs you" means, so dismissing
 * its entry empties the Events window and no count. What is counted by the feed
 * alone is a crash, a loop and a returned review.
 *
 * The one word that comes from here is a returned review's, which is filed on
 * its author, who is usually idle: that row says "waiting for you" as well
 * (`shownStatus`).
 *
 * Keyed by CARD, not by live session: the counters count rail rows, and a card
 * outlives the live sessions bound to it. `cardIdFor` is the store's map.
 */
export function callingCards(
  events: readonly AttentionEvent[],
  cardIdFor: (sessionId: string) => string,
  asking: Iterable<string> = []
): CallingCards {
  const cards = new Map<string, SessionCall>();
  // the first of `SESSION_CALLS`: nothing below takes its place
  for (const card of asking) cards.set(card, 'needs');
  for (const e of events) {
    const call = callOf(e);
    if (!call) continue;
    const card = cardIdFor(e.sessionId);
    const had = cards.get(card);
    if (!had || SESSION_CALLS.indexOf(call) < SESSION_CALLS.indexOf(had)) cards.set(card, call);
  }
  return cards;
}

/**
 * The CARDS with finished work nobody has looked at (#1219): what every
 * "N finished" readout counts.
 *
 * THE OWNER, of a session that had finished and was showing its summary: "It's
 * kind of waiting for anything, but it doesn't really need me." So finished work
 * has a count of its own beside the calls, and a card is in AT MOST ONE of the
 * two: a call wins. A session can own two rows in the feed (its own `done` and a
 * returned review filed on it), and counted twice it would make the numbers add
 * up to more rows than are lit.
 *
 * It leaves this set the way it always left the count: the `done` is
 * acknowledged and becomes `ready` (looked at), or dismissed.
 */
export function finishedCards(
  events: readonly AttentionEvent[],
  cardIdFor: (sessionId: string) => string,
  asking: Iterable<string> = []
): ReadonlySet<string> {
  const calling = callingCards(events, cardIdFor, asking);
  const cards = new Set<string>();
  for (const e of events) {
    if (e.kind !== 'done') continue;
    const card = cardIdFor(e.sessionId);
    if (!calling.has(card)) cards.add(card);
  }
  return cards;
}

/**
 * The feed minus the finished rows of sessions that are not finished yet
 * (#1773): a turn that ended with a background job still running.
 *
 * Main's feed files that turn's `done` like any other, because main needs the
 * row (`BackgroundDoneHold` holds it back from the notifier and refiles it when
 * the job ends without a wake turn). So the window has to leave it out itself,
 * or the Events panel lists "waiting for you" and Ctrl+Space walks to a session
 * the rail calls "background". Applied before the queue is built, so the list,
 * the next-up marker, the hotkey and every count read off the queue agree.
 *
 * `ready` goes too: it is the same finished turn after someone looked at it,
 * and it reads "calm", which a session with a job running is not either. A
 * `dispatch-result` stays: it is about another session, not this one's state.
 * The row comes back on its own when the job ends: the list empties, or the
 * status moves and the feed replaces it.
 *
 * Returns the SAME ARRAY when nothing is left out, like `attentionEvents`: the
 * store publishes derived values by identity.
 */
export function withoutBackground<T extends AttentionEvent>(
  events: readonly T[],
  inBackground: (sessionId: string) => boolean
): readonly T[] {
  const hidden = (e: T): boolean => (e.kind === 'done' || e.kind === 'ready') && inBackground(e.sessionId);
  if (!events.some(hidden)) return events;
  return events.filter((e) => !hidden(e));
}

/**
 * The ordered work list: attention-worthy events by priority, and within a
 * priority band OLDEST FIRST — the session that has been blocked longest is
 * the one you owe an answer to. (The Events panel used to render newest-first;
 * that is a log's order, not a queue's.)
 *
 * Ties on an identical timestamp fall back to event id, so the order is total
 * and stable rather than dependent on the input array's order.
 */
export function attentionQueue<T extends AttentionEvent>(events: readonly T[]): T[] {
  return events
    .filter(queueable)
    .slice()
    .sort((a, b) => {
      const p = PRIORITY[a.kind] - PRIORITY[b.kind];
      if (p !== 0) return p;
      const t = Date.parse(a.at) - Date.parse(b.at);
      // an unparseable timestamp must not poison the sort into NaN
      if (t) return t;
      return a.id - b.id;
    });
}

export interface NextResult<T extends AttentionEvent = AttentionEvent> {
  /** where Ctrl+Space goes, or null when nothing needs a human */
  next: T | null;
  /** visited set to carry forward — replaced wholesale on a wrap */
  visited: ReadonlySet<number>;
  /** true when the walk ran off the end and started over (E9-04 may flash it) */
  wrapped: boolean;
}

/**
 * Advance the walk: the highest-priority item you have not already been sent
 * to. When every queued item has been visited, WRAP — forget the visits and
 * return to the head — so the hotkey is a round-trip through the list rather
 * than a dead end (the item's spec: "wraps at the end").
 *
 * VISITED IS KEYED BY EVENT ID, NOT SESSION ID, and that is load-bearing.
 * EventFeed mints a new id on every ingest, so a session that goes quiet and
 * then calls again arrives as an id nobody has visited and re-enters the walk
 * on its own. Keying by session would suppress the second call for as long as
 * the app ran.
 *
 * This exists because acknowledging is not enough on its own: EventFeed's
 * acknowledge() only relaxes `done` -> `ready`. A held permission stays held
 * until the human answers it, so without a visited set the walk would hand you
 * the same blocked session forever and "three sessions clear in priority order
 * under repeated Ctrl+Space" would be impossible.
 */
export function nextInQueue<T extends AttentionEvent>(
  events: readonly T[],
  visited: ReadonlySet<number>,
): NextResult<T> {
  const queue = attentionQueue(events);
  if (queue.length === 0) return { next: null, visited: new Set(), wrapped: false };

  const unvisited = queue.find((e) => !visited.has(e.id));
  if (unvisited) {
    return { next: unvisited, visited: withVisit(visited, events, unvisited.id), wrapped: false };
  }

  // every item seen — start the round again from the top
  const head = queue[0];
  return { next: head, visited: new Set([head.id]), wrapped: true };
}

/**
 * Record a visit, dropping ids that are no longer queued. Both entry points go
 * through here — the hotkey walk and the panel's click-is-a-visit — so the
 * prune rule cannot drift between them.
 *
 * Without the prune the set would grow for the life of the process and, worse,
 * an id that left and came back (a feed replay after a reconnect) would arrive
 * pre-visited and be silently skipped.
 */
export function withVisit(
  visited: ReadonlySet<number>,
  events: readonly AttentionEvent[],
  id: number,
): ReadonlySet<number> {
  const live = new Set(attentionQueue(events).map((e) => e.id));
  const next = new Set<number>();
  for (const v of visited) if (live.has(v)) next.add(v);
  next.add(id);
  return next;
}

/**
 * Panel order: the queue first, then the reviewed/`ready` tail it excludes —
 * so the panel still shows everything the feed holds while the top of the list
 * is exactly what Ctrl+Space will walk.
 */
export function panelOrder<T extends AttentionEvent>(events: readonly T[]): T[] {
  const queued = attentionQueue(events);
  const rest = events.filter((e) => !queueable(e)).slice();
  // newest first among the already-reviewed: they are a log again down there
  rest.sort((a, b) => {
    const t = Date.parse(b.at) - Date.parse(a.at);
    if (t) return t; // same guard as attentionQueue: an unparseable date is not NaN-poison
    return b.id - a.id;
  });
  return [...queued, ...rest];
}

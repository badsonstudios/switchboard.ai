// What `worker-sleep.ts` is told of a session, put together from the parts of the
// app that know it (issue 2377). `index.ts` has no tests, so nothing is decided there.
import type { CardSleep } from '../../shared/worker-sleep';
import type { WindowSays } from './worker-sleep';

export interface WorkFacts {
  /** what its AI runs in the background */
  background(liveId: string): readonly unknown[];
  /** its subagents */
  workers(liveId: string): readonly { state: string }[];
  /** the wake-up it set itself, when one is to come */
  wakeupDue(liveId: string): number | undefined;
  /** a schedule of its own is still set: it ends with the process */
  scheduled(liveId: string): boolean;
  /** a message that goes out when the usage limit resets */
  continues(liveId: string): unknown;
  /** a review it asked for is out, or is back and the user has not dealt with it */
  owedReview(liveId: string): boolean;
}

const OVER: ReadonlySet<string> = new Set(['done', 'failed', 'stopped']);

/** Is something of this session's still to come, although its turn is over? */
export function isAtWork(liveId: string, f: WorkFacts): boolean {
  return (
    f.background(liveId).length > 0 ||
    f.workers(liveId).some((w) => !OVER.has(w.state)) ||
    f.wakeupDue(liveId) !== undefined ||
    f.scheduled(liveId) ||
    f.continues(liveId) != null ||
    f.owedReview(liveId)
  );
}

/** Is a timer or a schedule of its own all that is still to come? The row says so then (issue 2432). */
export function onlyScheduled(liveId: string, f: WorkFacts): boolean {
  if (!f.scheduled(liveId) && f.wakeupDue(liveId) === undefined) return false;
  return !isAtWork(liveId, { ...f, scheduled: () => false, wakeupDue: () => undefined });
}

/** The window's answer about a card. On screen comes first; no answer is not a clear one. */
export function windowSaysOf(said: { shown: boolean; unsent: boolean } | null): WindowSays {
  if (!said) return null;
  if (said.shown) return 'shown';
  return said.unsent ? 'draft' : 'clear';
}

/** Keep a card's sleep, on the disk before this returns: a message must not be lost with the app. */
export function keepSleep(
  store: { setCardSleep(cardId: string, sleep: CardSleep | undefined): boolean; save(): void },
  cardId: string,
  sleep: CardSleep | undefined
): boolean {
  const kept = store.setCardSleep(cardId, sleep);
  if (kept) store.save();
  return kept;
}

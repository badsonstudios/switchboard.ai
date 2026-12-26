// Two kinds of start main can be holding for a card, asked as one (issue 2143):
// a session another session started, and a PM that its first message starts.
// `sessions:create` needs the same things of both (the first prompt, the model
// and effort, the mode) and must not know which it is.
import type { TearDownWhy } from '../../shared/started-sessions';
import type { CardWaker } from '../sessions/card-waker';
import type { StartedSessions } from '../sessions/started-sessions';
import type { CardStart, PmSessions } from './pm-sessions';

/** What `sessions:create` and a session's life ask of a held start. */
export interface StartedCards extends Pick<StartedSessions, 'claim' | 'began' | 'statusChanged'> {
  /** a card's session has begun, new or not; `resumed`: in the conversation it had (issue 2148) */
  opened?(cardId: string, liveId: string, resumed: boolean): void;
  /** `why`: the app ended it (a close, a restart). Absent: it ended by itself */
  ended(liveId: string, why?: TearDownWhy): void;
  peek(startId: unknown, folder?: unknown, cardId?: unknown): CardStart | undefined;
  /** `sessions:create` with this start has been answered, whether or not a session came of it */
  startAnswered?(startId: string): void;
  /** a PM nobody has written to: only a message starts it (issue 2254) */
  isIdlePm?(cardId: string): boolean;
  /** what a PM is told in its system prompt, at every start of it */
  pmStanding?(cardId: string): string | undefined;
}

type Started = StartedCards & Pick<StartedSessions, 'onBuildClaim'> & { cardClosing(cardId: string): void };

export function withPmStarts(
  started: Omit<StartedCards, 'opened' | 'peek'> & Pick<StartedSessions, 'onBuildClaim' | 'cardClosing' | 'askedToClose' | 'opened' | 'peek'>,
  pm: Pick<PmSessions, 'peek' | 'claim' | 'startAnswered' | 'began' | 'cardClosing' | 'itemClosedWith' | 'itemMovedOn' | 'statusChanged' | 'ended' | 'cardOpened' | 'phoneNameOfStart' | 'isIdle' | 'standingFor'>,
  waker?: Pick<CardWaker, 'started'>
): Started {
  return {
    opened: (cardId, liveId, resumed) => {
      waker?.started(cardId, liveId, resumed);
      started.opened(cardId, liveId);
      pm.cardOpened(cardId, resumed);
    },
    startAnswered: (startId) => pm.startAnswered(startId),
    isIdlePm: (cardId) => pm.isIdle(cardId),
    pmStanding: (cardId) => pm.standingFor(cardId),
    peek: (startId, folder, cardId) => {
      const held = started.peek(startId, folder, cardId) ?? pm.peek(startId, folder, cardId);
      const phoneName = held && pm.phoneNameOfStart(held);
      return held && phoneName ? { ...held, phoneName } : held;
    },
    claim: (startId) => {
      if (!pm.claim(startId)) started.claim(startId);
    },
    began: (startId, cardId, liveId, sent, problems, ...rest) => {
      if (!pm.began(startId, cardId, sent, problems ?? [])) started.began(startId, cardId, liveId, sent, problems, ...rest);
    },
    statusChanged: (liveId, to) => {
      started.statusChanged(liveId, to);
      pm.statusChanged(liveId, to);
    },
    ended: (liveId, why) => {
      started.ended(liveId, why);
      pm.ended(liveId, why !== undefined);
    },
    cardClosing: (cardId) => {
      // its starter asked for this close, or the user is closing it (issue 2223)
      const byUser = !started.askedToClose(cardId);
      // the news its starter is owed first, so that a job this finishes asks for its
      // report after it; a PM session's own record goes with the card
      started.cardClosing(cardId, byUser ? pm.itemClosedWith(cardId) : undefined, pm.itemMovedOn(cardId));
      pm.cardClosing(cardId, byUser);
    },
    onBuildClaim: (cb) => started.onBuildClaim(cb),
  };
}

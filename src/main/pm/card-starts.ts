// Two kinds of start main can be holding for a new card, asked as one (issue
// 2143): a session another session started, and a PM session the user is
// starting with a job. `sessions:create` needs the same things of both (the
// first prompt, the model and effort, the mode) and must not know which it is.
import type { CardWaker } from '../sessions/card-waker';
import type { StartedSessions } from '../sessions/started-sessions';
import type { CardStart, PmSessions } from './pm-sessions';

/** What `sessions:create` and a session's life ask of a held start. */
export interface StartedCards extends Pick<StartedSessions, 'claim' | 'began' | 'statusChanged'> {
  /** a card's session has begun, new or not; `resumed`: in the conversation it had (issue 2148) */
  opened?(cardId: string, liveId: string, resumed: boolean): void;
  /** `tornDown`: the app ended it for the user (a close, a restart), it did not end by itself */
  ended(liveId: string, tornDown?: boolean): void;
  peek(startId: unknown, folder?: unknown, cardId?: unknown): CardStart | undefined;
}

type Started = StartedCards & Pick<StartedSessions, 'cardClosing' | 'onBuildClaim'>;

export function withPmStarts(
  started: Started,
  pm: Pick<PmSessions, 'peek' | 'claim' | 'began' | 'cardClosing' | 'statusChanged' | 'ended' | 'cardOpened'>,
  waker?: Pick<CardWaker, 'started'>
): Started {
  return {
    opened: (cardId, liveId, resumed) => {
      waker?.started(cardId, liveId, resumed);
      pm.cardOpened(cardId);
    },
    peek: (startId, folder, cardId) => started.peek(startId, folder, cardId) ?? pm.peek(startId, folder, cardId),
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
    ended: (liveId, tornDown) => {
      started.ended(liveId);
      pm.ended(liveId, tornDown);
    },
    cardClosing: (cardId) => {
      // the news its starter is owed first; a PM session's own record goes with the card
      started.cardClosing(cardId);
      pm.cardClosing(cardId);
    },
    onBuildClaim: (cb) => started.onBuildClaim(cb),
  };
}

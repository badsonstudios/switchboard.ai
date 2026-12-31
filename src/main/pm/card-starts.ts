// Two kinds of start main can be holding for a card, asked as one (issue 2143):
// a session another session started, and a PM that its first message starts.
// `sessions:create` needs the same things of both (the first prompt, the model
// and effort, the mode) and must not know which it is.
import type { TearDownWhy } from '../../shared/started-sessions';
import type { SleepHold } from '../../shared/worker-sleep';
import type { AutonomyMode } from '../../shared/sessions';
import type { PmAiNo } from '../../shared/pm-ai';
import type { CardWaker } from '../sessions/card-waker';
import type { Held, HeldWorkers } from '../sessions/held-workers';
import type { StartedModes } from '../sessions/started-modes';
import type { StartedSessions } from '../sessions/started-sessions';
import type { StreamSchedules } from '../sessions/stream-schedules';
import type { WorkerAis } from '../sessions/worker-ais';
import type { WorkerRefusals } from '../sessions/worker-refusals';
import type { WorkerSleep } from '../sessions/worker-sleep';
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
  /** is this card a PM, whichever AI it is on (issue 2345)? */
  isPmCard?(cardId: string): boolean;
  /** what stands in the way of moving a PM to this AI; undefined = nothing */
  noPmOn?(ai: string): Promise<PmAiNo | undefined>;
  /** the user has moved this PM from that AI; `back`: to a conversation it had */
  pmMoved?(cardId: string, from: string, back: boolean): void;
  /** how much waits for a PM the user closed, 0 for any other card (issue 2432) */
  waitsFor?(cardId: string): number;
  /** a finished worker session that sleeps, and that nobody is waking (issue 2377) */
  staysAsleep?(cardId: string): boolean;
  /** a finished worker session that is awake only because a timer or a schedule of its own is set (issue 2432) */
  awakeForSchedule?(cardId: string): boolean;
  /** the user restarts it, or moves it to another AI or conversation: it may start */
  letStart?(cardId: string): void;
  /** `sessions:create` for this card has been answered, whether or not a session came of it */
  cardAnswered?(cardId: string): void;
  /** what is in the way of waking a sleeping one for a message, for its page */
  sleepHold?(cardId: string): SleepHold | undefined;
  /** the mode a session that this PM started gets, when `want` is asked for (issue 2430) */
  workerMode?(pmCard: string, want: AutonomyMode | undefined): AutonomyMode;
  /** can a session on this AI be held to its PM's mode (issue 2344)? */
  limited?(ai: string): boolean;
  /** why nothing but the user may set this one going, if that is so (issue 2344) */
  held?(cardId: string): Held | undefined;
  /** the user picked a mode for this card, which may be a PM that is not running */
  modePicked?(cardId: string): void;
  /** what a PM is told in its system prompt, at every start of it */
  pmStanding?(cardId: string): string | undefined;
  /** what a worker session is told that the user has moved to this AI (issue 2344), by the words on its card; undefined for any other card */
  movedWords?(cardId: string, ai: string, had?: string): string | undefined;
}

type Started = StartedCards & Pick<StartedSessions, 'onBuildClaim'> & { cardClosing(cardId: string): void };

export function withPmStarts(
  started: Omit<StartedCards, 'opened' | 'peek'> & Pick<StartedSessions, 'onBuildClaim' | 'cardClosing' | 'askedToClose' | 'opened' | 'peek'>,
  pm: Pick<PmSessions, 'peek' | 'claim' | 'startAnswered' | 'began' | 'cardClosing' | 'itemClosedWith' | 'itemMovedOn' | 'statusChanged' | 'ended' | 'cardOpened' | 'phoneNameOfStart' | 'isIdle' | 'standingFor' | 'movedWords' | 'holdOn' | 'waitsFor' | 'isPm' | 'noPmOn' | 'aiMoved'>,
  waker?: Pick<CardWaker, 'started'>,
  sleep?: Pick<WorkerSleep, 'opened' | 'ended' | 'mayStart' | 'allow' | 'startAnswered' | 'awakeForSchedule'>,
  schedules?: Pick<StreamSchedules, 'opened'>,
  /** what a no and a mode mean for a worker on another AI (issue 2430) */
  other?: {
    refusals: Pick<WorkerRefusals, 'opened'>;
    modes: Pick<StartedModes, 'cap' | 'moved' | 'picked'>;
    ais: Pick<WorkerAis, 'words' | 'limited'>;
    held: Pick<HeldWorkers, 'held' | 'look'>;
  }
): Started {
  return {
    ...(other
      ? {
          workerMode: (pmCard: string, want: AutonomyMode | undefined) => other.modes.cap(pmCard, want),
          limited: (ai: string) => other.ais.limited(ai),
          held: (cardId: string) => other.held.held(cardId),
          modePicked: (cardId: string) => {
            other.modes.picked(cardId);
            other.held.look();
          },
        }
      : {}),
    opened: (cardId, liveId, resumed) => {
      waker?.started(cardId, liveId, resumed);
      schedules?.opened(liveId, resumed);
      started.opened(cardId, liveId);
      pm.cardOpened(cardId, resumed);
      other?.refusals.opened(cardId, resumed);
      other?.modes.moved(cardId);
      other?.held.look();
      // last: what it was woken for goes in here
      sleep?.opened(cardId, liveId);
    },
    staysAsleep: (cardId) => sleep?.mayStart(cardId) === false,
    awakeForSchedule: (cardId) => sleep?.awakeForSchedule(cardId) === true,
    letStart: (cardId) => sleep?.allow(cardId),
    cardAnswered: (cardId) => sleep?.startAnswered(cardId),
    sleepHold: (cardId) => (other?.held.held(cardId) ? 'held' : pm.holdOn(cardId)),
    startAnswered: (startId) => pm.startAnswered(startId),
    isIdlePm: (cardId) => pm.isIdle(cardId),
    isPmCard: (cardId) => pm.isPm(cardId),
    noPmOn: (ai) => pm.noPmOn(ai),
    pmMoved: (cardId, from, back) => pm.aiMoved(cardId, from, back),
    waitsFor: (cardId) => pm.waitsFor(cardId),
    pmStanding: (cardId) => pm.standingFor(cardId),
    movedWords: (cardId, ai, had) => pm.movedWords(cardId, other?.ais.words(ai), had),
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
      sleep?.ended(liveId, why);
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

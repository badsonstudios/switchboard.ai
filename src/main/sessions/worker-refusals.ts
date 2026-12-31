// What becomes of a started session whose turn ended because of a no (issue 2430).
//
// WHY. Claude is told that a call was refused and goes on. Codex ends its turn
// there, the same way it ends for a Stop: the worker sits idle, its PM hears
// nothing but that it went quiet, and the user has to go and look. The no is
// anything the APP passed on, the user's or the one it gives when nobody answers
// in time (`TurnEndEvent.refused`, which only the engine can tell from a Stop).
//
//  * The first no: the session is told so, and to go on without it or to report.
//  * The next one IN A ROW: its PM is told what was refused, and the session is
//    sent nothing more. A turn that ended by itself begins the count again. What the
//    user allowed in between does not.
//
// NOTHING IS SENT in a session no PM started, in one that has reported, in one the
// user has taken over, after a Stop, when another message is waiting for it
// already, or while the work is paused: then it stays owed, and goes when the
// pause is over, unless somebody has written to the session by then. The PM is not
// told while its work is paused either. And nothing at all once its item has ended,
// however that came about: it has nothing to go on with, and its PM is done with it.
//
// WHAT IS OWED IS ON THE CARD (`StartedBy.refused`), and it is taken off BEFORE it
// is sent. So a restart in between can lose a message and can never send it twice.
//
// THE SESSION DOES NOT GO IDLE IN BETWEEN: `SessionManager` asks `takes` before it
// lets the turn's end reach the status, and calls `send` right after everybody
// has seen the end.
import { errorText } from '../../shared/error-text';
import type { SessionStatus } from '../../shared/sessions';
import { cleanSenderName } from '../../shared/sibling-message';
import { REFUSED_TEXT_MAX, type StartedBy, type WorkerRefused } from '../../shared/started-sessions';
import type { Logger } from '../log/logger';
import type { TurnEndEvent } from './engine-events';

type Refused = NonNullable<TurnEndEvent['refused']>;

/** How often what could not be said yet is looked at again. */
export const REFUSED_AGAIN_MS = 15_000;

export interface WorkerRefusalsDeps {
  cardIdFor(liveId: string): string | null;
  liveIdFor(cardId: string): string | null;
  statusOf(liveId: string): SessionStatus | undefined;
  /** the user pressed Stop in the turn that has just ended */
  wasStopped(liveId: string): boolean;
  linkOf(cardId: string): StartedBy | undefined;
  setLink(cardId: string, link: StartedBy): void;
  startedCards(): readonly { cardId: string; startedBy: StartedBy; title?: string }[];
  /** why the PM's work is held up, if it is */
  onHold(pmCard: string): string | undefined;
  /** the item it was started for has ended (issue 2344) */
  itemOver(cardId: string): boolean;
  /** nothing but the user may set it going now (`HeldWorkers`, issue 2344) */
  isHeld(cardId: string): boolean;
  /** this PM's sessions are being opened again after a restart, and are told what they need */
  isPickingUp(pmCard: string): boolean;
  /** something of the app's is on its way to this card, or it is being closed */
  hasComing(cardId: string): boolean;
  submit(liveId: string, text: string): boolean;
  /** put a notice in front of a PM; false when it is not running */
  tell(pmCard: string, text: string, onSent: () => void, onLost: () => void, wanted: () => boolean): boolean;
  log: Logger;
  againMs?: number;
}

const READY: ReadonlySet<SessionStatus> = new Set(['done', 'idle']);

/** What happened, for the session it happened to. */
export function refusedNo(r: Pick<WorkerRefused, 'what' | 'by' | 'reason'>): string {
  const no =
    r.by === 'user'
      ? `the user said no to ${quoted(r.what)}, and that ended your turn.`
      : `nobody answered your question about ${quoted(r.what)} in time, so it was declined, and that ended your turn.`;
  return `${no}${r.reason ? ` The user's reason, in their own words: "${r.reason}".` : ''}`;
}

/** What the session itself is told. */
export function refusedWords(r: Pick<WorkerRefused, 'what' | 'by' | 'reason'>): string {
  return `[switchboard: ${refusedNo(r)} Go on without it, or report. Do not try to get the same thing done another way.]`;
}

/** The AI wrote it, and it goes into another session's prompt: it must not read as ours. */
const quoted = (what: string): string => cleanSenderName(what).replace(/\[/g, '(').replace(/\]/g, ')');

/** What the PM is told after a second no in a row. */
export function refusedTwiceWords(title: string | undefined, r: WorkerRefused): string {
  const one = ({ what, by, reason }: Pick<WorkerRefused, 'what' | 'by' | 'reason'>): string =>
    by === 'user'
      ? `the user said no to ${quoted(what)}${reason ? ` (the user's reason, in their own words: "${reason}")` : ''}`
      : `nobody answered its question about ${quoted(what)} in time`;
  const first = r.before ? `${one(r.before)}, and then ` : '';
  return (
    `[switchboard: ${title ? `"${quoted(title)}"` : 'a session'}, which you started, was refused something twice in a row: ` +
    `${first}${one(r)}. Each no ends its turn. It has NOT reported, and switchboard sends it nothing more: it is open and ` +
    'idle. You cannot answer for the user. Read its output with get_session_output, then send it what to do instead with ' +
    'send_to_session, or treat its work as unfinished and tell the user what it was refused.]'
  );
}

export class WorkerRefusals {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  /** PM notices that wait in the PM's queue: worker cards */
  private readonly telling = new Set<string>();

  constructor(private readonly deps: WorkerRefusalsDeps) {}

  /** Will the app answer this one itself, right away? Asked before the turn's end is shown. Changes nothing. */
  takes(liveId: string, refused: Refused): boolean {
    try {
      const at = this.at(liveId);
      return !!at && !refused.next && (at.link.refused?.n ?? 0) === 0 && this.free(at.cardId, at.link);
    } catch (err) {
      this.deps.log.warn('worker-refusals: a refused turn could not be looked at', { error: errorText(err) });
      return false;
    }
  }

  /** A turn has ended. Every session's come here; most are nothing to it. */
  turnEnded(liveId: string, ev: TurnEndEvent): void {
    try {
      const cardId = this.deps.cardIdFor(liveId);
      const link = cardId ? this.deps.linkOf(cardId) : undefined;
      if (!cardId || !link) return;
      if (!ev.refused) {
        // it ended by itself: whatever was refused before is behind it
        if (link.refused && !ev.failed && !this.deps.wasStopped(liveId)) this.write(cardId, undefined);
        return;
      }
      // the user is in it and sees it end; a report, and an item that has ended, are past all this
      if (this.isPast(cardId, link)) return;
      const { what, by, reason, next } = ev.refused;
      const last = link.refused;
      const n = Math.min((last?.n ?? 0) + 1, 2);
      this.write(cardId, {
        n,
        what: what.slice(0, REFUSED_TEXT_MAX),
        by,
        ...(reason ? { reason } : {}),
        ...(n > 1 && last ? { before: { what: last.what, by: last.by, ...(last.reason ? { reason: last.reason } : {}) } } : {}),
        // another message goes in by itself, and says what to do now
        ...(next ? {} : { owed: n > 1 ? ('pm' as const) : ('worker' as const) }),
      });
      this.deps.log.info('a started session was refused something, which ended its turn', { cardId, by, inARow: n });
      if (n > 1 && !next) this.tellPm(cardId);
      this.again();
    } catch (err) {
      this.deps.log.warn('worker-refusals: a turn end threw', { sessionId: liveId, error: errorText(err) });
    }
  }

  /** Tell the session what `turnEnded` wrote down. False when nothing went in. */
  send(liveId: string): boolean {
    try {
      const at = this.at(liveId);
      const owed = at?.link.refused;
      if (!at || owed?.owed !== 'worker' || !this.free(at.cardId, at.link)) return false;
      const rest = { ...owed };
      delete rest.owed;
      // first off the card, then sent: see the top of this file
      this.write(at.cardId, rest);
      if (this.deps.submit(liveId, refusedWords(owed))) return true;
      this.write(at.cardId, owed);
      this.again();
      return false;
    } catch (err) {
      this.deps.log.warn('worker-refusals: telling a session of a refusal threw', { sessionId: liveId, error: errorText(err) });
      return false;
    }
  }

  /** A message went into this session, from anybody: that is what it goes by now. */
  promptSent(liveId: string): void {
    try {
      const cardId = this.deps.cardIdFor(liveId);
      const refused = cardId ? this.deps.linkOf(cardId)?.refused : undefined;
      if (!cardId || !refused?.owed) return;
      const rest = { ...refused };
      delete rest.owed;
      this.write(cardId, rest);
    } catch (err) {
      this.deps.log.warn('worker-refusals: a prompt threw', { sessionId: liveId, error: errorText(err) });
    }
  }

  /** A card's session has begun again, `resumed` in the conversation it had. A worker's, or a PM's. */
  opened(cardId: string, resumed: boolean): void {
    try {
      // a new conversation was never refused anything
      if (!resumed && this.deps.linkOf(cardId)?.refused) this.write(cardId, undefined);
      this.again();
    } catch (err) {
      this.deps.log.warn('worker-refusals: a session that began again threw', { cardId, error: errorText(err) });
    }
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** A started session that has not reported. */
  private at(liveId: string): { cardId: string; link: StartedBy } | undefined {
    const cardId = this.deps.cardIdFor(liveId);
    const link = cardId ? this.deps.linkOf(cardId) : undefined;
    return cardId && link && !link.reported ? { cardId, link } : undefined;
  }

  /** Nothing is said about it any more, to it or to its PM. */
  private isPast(cardId: string, link: StartedBy): boolean {
    return link.reported !== undefined || link.yours === true || this.deps.itemOver(cardId);
  }

  /** May the app write to it now? */
  private free(cardId: string, link: StartedBy): boolean {
    return (
      !this.stopped &&
      !this.isPast(cardId, link) &&
      !this.deps.isHeld(cardId) &&
      !this.deps.hasComing(cardId) &&
      !this.deps.isPickingUp(link.cardId) &&
      this.deps.onHold(link.cardId) === undefined
    );
  }

  private tellPm(cardId: string): void {
    const link = this.deps.linkOf(cardId);
    if (link?.refused?.owed !== 'pm' || this.isPast(cardId, link) || this.telling.has(cardId)) return;
    // what `again` tries later
    const waits = (): boolean => this.deps.isPickingUp(link.cardId) || this.deps.onHold(link.cardId) !== undefined;
    if (waits()) return;
    const owes = (): boolean => {
      const now = this.deps.linkOf(cardId);
      return now?.refused?.owed === 'pm' && !this.isPast(cardId, now) && !waits();
    };
    this.telling.add(cardId);
    const title = this.deps.startedCards().find((c) => c.cardId === cardId)?.title;
    const queued = this.deps.tell(
      link.cardId,
      refusedTwiceWords(title, link.refused),
      () => {
        this.telling.delete(cardId);
        const now = this.deps.linkOf(cardId);
        if (!now?.refused) return;
        const rest = { ...now.refused };
        delete rest.owed;
        // that it is idle was said with it: no second message for that
        this.deps.setLink(cardId, { ...now, refused: rest, toldIdle: true });
      },
      () => void this.telling.delete(cardId),
      () => {
        const still = owes();
        if (!still) this.telling.delete(cardId);
        return still;
      }
    );
    if (!queued) this.telling.delete(cardId);
  }

  /** Look again in a while, as long as something is owed to a session that is running. */
  private again(): void {
    if (this.stopped || this.timer || !this.owing().length) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      for (const { cardId, live, link } of this.owing()) {
        if (link.refused?.owed === 'pm') this.tellPm(cardId);
        else if (READY.has(this.deps.statusOf(live) as SessionStatus)) this.send(live);
      }
      this.again();
    }, this.deps.againMs ?? REFUSED_AGAIN_MS);
    this.timer.unref?.();
  }

  private owing(): { cardId: string; live: string; link: StartedBy }[] {
    return this.deps.startedCards().flatMap(({ cardId, startedBy: link }) => {
      if (!link.refused?.owed || this.isPast(cardId, link)) return [];
      const live = this.deps.liveIdFor(link.refused.owed === 'pm' ? link.cardId : cardId);
      return live ? [{ cardId, live, link }] : [];
    });
  }

  private write(cardId: string, refused: WorkerRefused | undefined): void {
    const link = this.deps.linkOf(cardId);
    if (!link) return;
    const next = { ...link };
    if (refused) next.refused = refused;
    else delete next.refused;
    this.deps.setLink(cardId, next);
  }
}

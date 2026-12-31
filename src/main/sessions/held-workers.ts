// A worker session that nothing but the user may set going (issue 2344).
//
// WHY. Switchboard cannot limit what an AI without a table of modes does without
// asking (`StartedModes`), so a PM may start a session on one only while it is in
// full-auto. That has to hold later too: the user makes the PM stricter, or
// restarts the app, and the session is still there. And an AI that was taken away
// in Settings must not be exchanged for another one without a word.
//
//  * `limit`: its AI has no table, and its PM is not in full-auto NOW. It is not
//    started again, and nothing the PM or the app says goes in. A turn that is
//    running is finished; a message that waits behind it is not sent.
//  * `missing`: its AI is not set up here any more. It cannot be started, and says
//    which AI it was.
//
// THE USER IS NOT HELD UP: what they write to one that runs goes in, and moving
// it to such an AI themselves starts it there that once.
//
// Its PM is told of a `limit` ONCE (`StartedBy.toldHeld`, on the card, so a restart
// tells it no second time), and once more when it can go on. A moment after it
// began: a user who steps through the modes passes the strict ones.
import { errorText } from '../../shared/error-text';
import { cleanSenderName } from '../../shared/sibling-message';
import type { StartedBy } from '../../shared/started-sessions';
import type { Logger } from '../log/logger';
import { CLAUDE_PROVIDER_ID } from '../../shared/claude-extra-args';

export interface Held {
  why: 'limit' | 'missing';
  /** what its AI is called */
  ai: string;
  /** `limit`: the session that started it is not in the list any more, so no mode of its can end this */
  pmGone?: true;
  /** `limit`: its PM takes a mode that is picked while it runs, as no session on Claude does (issue 2345) */
  pmLive?: true;
}

export interface HeldWorkersDeps {
  /** every card a session started, and the AI it is on */
  cards(): readonly { cardId: string; ai: string; startedBy: StartedBy; title?: string }[];
  cardIdFor(liveId: string): string | null;
  setLink(cardId: string, link: StartedBy): void;
  running(cardId: string): boolean;
  registered(ai: string): boolean;
  /** can a session on this AI be held to its PM's mode? */
  limited(ai: string): boolean;
  nameOf(ai: string): string;
  /** is this PM in full-auto now, or would it start in it? False when that cannot be read */
  inFullAuto(pmCard: string): boolean;
  /** does this PM take a mode while it runs? Absent: no, as on Claude */
  takesModes?(pmCard: string): boolean;
  /** its card is in the list, running or closed for now */
  pmThere(pmCard: string): boolean;
  /** the PM is not told now: its work is held up, or it is being told of everything after a restart */
  waits(pmCard: string): boolean;
  itemOver(cardId: string): boolean;
  tell(pmCard: string, text: string, onSent: () => void, onLost: () => void, wanted: () => boolean): boolean;
  /** what a card says of it has changed */
  changed(): void;
  /** one of them may be written to again */
  freed(): void;
  log: Logger;
  tellAfterMs?: number;
}

export const HELD_TELL_AFTER_MS = 5_000;

/** The way out by the PM, as a clause. Claude takes a mode that is picked only when it starts, so the chip alone frees nobody. */
export const PM_BACK_TO_FULL_AUTO = 'put you back in full-auto and start you again, because you take a new mode only when you start';

const backToFullAuto = (live: boolean | undefined): string => (live ? 'put you back in full-auto' : PM_BACK_TO_FULL_AUTO);

/** Why, as the rest of a sentence about the session, for its PM. */
export function heldWords({ why, ai }: Held): string {
  return why === 'missing'
    ? `runs on ${ai}, which is not set up on this computer any more`
    : `runs on ${ai}, and switchboard cannot limit what that AI does without asking, so it goes on only while you are in full-auto`;
}

/** What a PM that writes to one reads. */
export function heldRefusal(held: Held): string {
  return (
    `that session ${heldWords(held)}. Nothing was sent to it. Tell the user: they can move it to another AI with its AI chip` +
    `${held.why === 'limit' ? `, or ${backToFullAuto(held.pmLive)}` : ''}. Start nothing in its place unless they ask`
  );
}

const names = (all: readonly { cardId: string; title?: string }[]): string =>
  all.map((c) => `"${cleanSenderName(c.title ?? '').replace(/\[/g, '(').replace(/\]/g, ')') || 'a session'}"`).join(', ');

export class HeldWorkers {
  /** what the window was last told, by card */
  private readonly said = new Map<string, string>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** a notice for this PM waits in its queue */
  private readonly telling = new Set<string>();
  private stopped = false;

  constructor(private readonly deps: HeldWorkersDeps) {}

  /** Why nothing but the user may set this card's session going; undefined when that is not so. */
  held(cardId: string): Held | undefined {
    const card = this.deps.cards().find((c) => c.cardId === cardId);
    return card && this.of(card);
  }

  /** May the app, or another session, write to this live session? */
  mayWrite(liveId: string): boolean {
    const cardId = this.deps.cardIdFor(liveId);
    return cardId === null || this.held(cardId) === undefined;
  }

  /** A mode, an AI or a card is not what it was. */
  look(): void {
    if (this.stopped) return;
    try {
      const cards = this.deps.cards();
      const now = new Map(cards.flatMap((c) => {
        const h = this.of(c);
        return h ? [[c.cardId, h.pmGone ? `${h.why}, PM gone` : h.why] as const] : [];
      }));
      const freed = [...this.said.keys()].some((id) => !now.has(id));
      const same = !freed && now.size === this.said.size && [...now].every(([id, why]) => this.said.get(id) === why);
      this.said.clear();
      for (const [id, why] of now) this.said.set(id, why);
      for (const c of cards) {
        // its AI's name goes with the AI: kept while there is one to ask
        if (c.ai !== CLAUDE_PROVIDER_ID && this.deps.registered(c.ai)) this.keepName(c.cardId, c.ai);
        if (this.owesWord(c)) this.soon(c.startedBy.cardId);
      }
      if (!same) this.deps.changed();
      if (freed) this.deps.freed();
    } catch (err) {
      this.deps.log.warn('held-workers: looking threw', { error: errorText(err) });
    }
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  private of(c: { cardId: string; ai: string; startedBy: StartedBy }): Held | undefined {
    const { ai, startedBy: link } = c;
    // a card that never started has no AI yet
    if (ai === '' || ai === CLAUDE_PROVIDER_ID) return undefined;
    const there = this.deps.registered(ai);
    const name = !there && link.ai?.id === ai ? link.ai.name : this.deps.nameOf(ai);
    // one that runs goes on when its AI is taken out of the settings
    if (!there && !this.deps.running(c.cardId)) return { why: 'missing', ai: name };
    if (this.deps.limited(ai) || this.deps.inFullAuto(link.cardId)) return undefined;
    if (!this.deps.pmThere(link.cardId)) return { why: 'limit', ai: name, pmGone: true };
    return { why: 'limit', ai: name, ...(this.deps.takesModes?.(link.cardId) ? { pmLive: true as const } : {}) };
  }

  private keepName(cardId: string, ai: string): void {
    const link = this.linkOf(cardId);
    const name = this.deps.nameOf(ai);
    if (link && (link.ai?.id !== ai || link.ai.name !== name)) this.deps.setLink(cardId, { ...link, ai: { id: ai, name } });
  }

  private linkOf(cardId: string): StartedBy | undefined {
    return this.deps.cards().find((c) => c.cardId === cardId)?.startedBy;
  }

  /** Its PM has not heard that it is held, or that it no longer is. */
  private owesWord(c: { cardId: string; ai: string; startedBy: StartedBy }): boolean {
    const why = this.of(c)?.why;
    if (why === 'missing' || (why === 'limit') === (c.startedBy.toldHeld === true)) return false;
    return why === undefined || !this.isPast(c);
  }

  /** It has reported, or its item has ended: not worth a turn of the PM's. */
  private isPast(c: { cardId: string; startedBy: StartedBy }): boolean {
    return c.startedBy.reported !== undefined || this.deps.itemOver(c.cardId);
  }

  private soon(pmCard: string): void {
    if (this.stopped || this.timers.has(pmCard)) return;
    const t = setTimeout(() => {
      this.timers.delete(pmCard);
      try {
        this.tellPm(pmCard);
      } catch (err) {
        this.deps.log.warn('held-workers: telling a PM threw', { cardId: pmCard, error: errorText(err) });
      }
    }, this.deps.tellAfterMs ?? HELD_TELL_AFTER_MS);
    t.unref?.();
    this.timers.set(pmCard, t);
  }

  private tellPm(pmCard: string): void {
    // what waits is told by a later `look`
    if (this.stopped || this.telling.has(pmCard) || this.deps.waits(pmCard)) return;
    const owed = this.deps.cards().filter((c) => c.startedBy.cardId === pmCard && this.owesWord(c));
    const held = owed.filter((c) => this.of(c));
    const free = owed.filter((c) => !this.of(c));
    // one the user has moved to another AI goes on there by itself
    const quiet = free.filter((c) => this.isPast(c) || this.deps.limited(c.ai));
    for (const c of quiet) this.mark(c.cardId, false);
    const back = free.filter((c) => !quiet.includes(c));
    const parts: string[] = [];
    if (held.length > 0) {
      const ais = [...new Set(held.map((c) => this.deps.nameOf(c.ai)))].join(' and ');
      parts.push(
        `[switchboard: you are not in full-auto any more, and switchboard cannot limit what ${ais} does without asking. So these ` +
          `sessions you started there are held: ${names(held)}. A turn that is running is finished. After that they get no message ` +
          'from you or from switchboard, also none that was waiting, and they are not started again. Tell the user, who can move one ' +
          `to another AI with its AI chip, or ${backToFullAuto(this.deps.takesModes?.(pmCard))}. Do not start their work again unless the user asks.]`
      );
    }
    if (back.length > 0) {
      parts.push(
        `[switchboard: these sessions you started may go on again: ${names(back)}. Nothing you sent while they were held went in. ` +
          'Look at each with list_sessions and get_session_output, and send it what it still needs. One that is not running is started ' +
          'by the user, on its card.]'
      );
    }
    if (parts.length === 0) return;
    const ids = held.concat(back).map((c) => c.cardId);
    this.telling.add(pmCard);
    const queued = this.deps.tell(
      pmCard,
      parts.join('\n\n'),
      () => {
        this.telling.delete(pmCard);
        for (const c of held) this.mark(c.cardId, true);
        for (const c of back) this.mark(c.cardId, false);
        this.look();
      },
      () => void this.telling.delete(pmCard),
      () => {
        // stepped back in the time it waited: what is so then is told instead
        const now = this.deps.cards().filter((c) => ids.includes(c.cardId));
        const still = now.length > 0 && now.every((c) => this.owesWord(c));
        if (!still) {
          this.telling.delete(pmCard);
          this.soon(pmCard);
        }
        return still;
      }
    );
    if (!queued) this.telling.delete(pmCard);
  }

  private mark(cardId: string, on: boolean): void {
    const link = this.linkOf(cardId);
    if (!link) return;
    const next = { ...link };
    if (on) {
      next.toldHeld = true;
      // that nothing more comes of it was said with it
      next.toldIdle = true;
    } else {
      delete next.toldHeld;
    }
    this.deps.setLink(cardId, next);
  }
}

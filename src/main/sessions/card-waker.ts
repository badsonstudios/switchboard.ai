// Opening a card's session with nobody looking at it (issue 2148).
//
// After a relaunch a card starts its session when it is first SHOWN, so a
// session behind a tab, hidden or never opened stays closed until somebody
// clicks it. A PM session whose job was running has to come back by itself, and
// so do its worker sessions. The window owns cards and makes every start
// (`sessions:create`), so it is asked; a second ask for a card that is running
// adopts it, so nothing can be started twice.
//
// IT STARTS A PROCESS AND SENDS NOTHING: opening a conversation costs no turn.
//
// A card counts as on its way from the moment it is asked for until it is there
// or has failed. Whoever counts running sessions asks `isWaking` too.
import { errorText } from '../../shared/error-text';
import type { WakeCardRequest } from '../../shared/started-sessions';
import type { Logger } from '../log/logger';

export type Woken =
  /** `resumed` false: its conversation could not be found, and it knows nothing */
  { ok: true; resumed: boolean } | { ok: false };

export interface CardWakerDeps {
  card(cardId: string): { folder: string; title: string } | undefined;
  /** the card's session, when its process is running */
  runningFor(cardId: string): string | null;
  /** ask the window; false when there is none to ask */
  push(req: WakeCardRequest): boolean;
  log: Logger;
  waitMs?: number;
}

/** From the moment the window has been asked. They start a few at a time (issue 2040), so this is long. */
export const WAKE_WAIT_MS = 120_000;

interface Waiting {
  req: WakeCardRequest;
  settle(r: Woken): void;
  promise: Promise<Woken>;
  timer?: ReturnType<typeof setTimeout>;
}

export class CardWaker {
  private readonly waiting = new Map<string, Waiting>();
  /** live sessions that began with an empty conversation */
  private readonly fresh = new Set<string>();
  /** a window has said that it can start cards */
  private ready = false;
  private stopped = false;

  constructor(private readonly deps: CardWakerDeps) {}

  isWaking(cardId: string): boolean {
    return this.waiting.has(cardId);
  }

  /** `onlyResume`: not when its conversation cannot be opened again. Never rejects. */
  wake(cardId: string, onlyResume: boolean): Promise<Woken> {
    const live = this.deps.runningFor(cardId);
    if (live) return Promise.resolve({ ok: true, resumed: !this.fresh.has(live) });
    const held = this.waiting.get(cardId);
    if (held) return held.promise;
    const card = this.deps.card(cardId);
    if (!card || this.stopped) return Promise.resolve({ ok: false });
    let settle: (r: Woken) => void = () => {};
    const promise = new Promise<Woken>((resolve) => {
      settle = (r) => {
        clearTimeout(this.waiting.get(cardId)?.timer);
        this.waiting.delete(cardId);
        resolve(r);
      };
    });
    const w: Waiting = { req: { cardId, folder: card.folder, title: card.title, onlyResume }, settle, promise };
    this.waiting.set(cardId, w);
    if (this.ready) this.ask(w);
    return promise;
  }

  /** The window can start cards: it has just opened, or was loaded again. The ones it is to start. */
  windowReady(): WakeCardRequest[] {
    this.ready = true;
    for (const w of this.waiting.values()) this.arm(w);
    return [...this.waiting.values()].map((w) => w.req);
  }

  /** `sessions:create` has started this card, for whoever asked. */
  started(cardId: string, liveId: string, resumed: boolean): void {
    if (!resumed) this.fresh.add(liveId);
    this.waiting.get(cardId)?.settle({ ok: true, resumed });
  }

  /** Its session has been given what an empty conversation lacked. */
  briefed(cardId: string): void {
    const live = this.deps.runningFor(cardId);
    if (live) this.fresh.delete(live);
  }

  /** The window has done what it was asked. A card without a session by now did not start. */
  done(cardId: string): void {
    const w = this.waiting.get(cardId);
    if (!w) return;
    const live = this.deps.runningFor(cardId);
    if (!live) this.deps.log.warn('a card could not be started again', { cardId });
    w.settle(live ? { ok: true, resumed: !this.fresh.has(live) } : { ok: false });
  }

  stop(): void {
    this.stopped = true;
    for (const w of [...this.waiting.values()]) w.settle({ ok: false });
  }

  private ask(w: Waiting): void {
    this.arm(w);
    try {
      // no window now: the next one asks for the list
      if (!this.deps.push(w.req)) this.deps.log.info('no window to start a card in yet', { cardId: w.req.cardId });
    } catch (err) {
      this.deps.log.warn('asking the window to start a card threw', { cardId: w.req.cardId, error: errorText(err) });
    }
  }

  private arm(w: Waiting): void {
    if (w.timer) return;
    w.timer = setTimeout(() => {
      this.deps.log.warn('a card was not started again in time', { cardId: w.req.cardId });
      this.done(w.req.cardId);
    }, this.deps.waitMs ?? WAKE_WAIT_MS);
    w.timer.unref?.();
  }
}

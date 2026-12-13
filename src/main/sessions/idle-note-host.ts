// The automatic idle note's host (#1618): the sweep that finds idle cards, the
// side call that writes their note, and the landing that stores it.
//
// The RULES are `idle-note.ts`; this file gathers the facts they need and acts
// on the answer. Everything the outside world provides is injected, so the
// tests drive it with a fake clock, a fake store and a fake side call.
//
// ── WHY A TIMER, WHEN THE LABELER REFUSES ONE ──────────────────────────────
//
// `ai-label.ts` triggers on a turn ending precisely so an idle session costs
// nothing. This feature is ABOUT idle sessions, so something has to notice an
// hour passing. The sweep is a minute's timer that, for each listed card,
// compares a few numbers and stats one file; it spends nothing unless a card
// has crossed the line, and then at most one side call is out at a time,
// app-wide. A restart with twenty long-idle cards writes one note a minute,
// not twenty at once.
//
// ── FAIL-OPEN (P6) ──────────────────────────────────────────────────────────
//
// A failed, slow or unreadable side call is one log line and no note. The
// stretch is spent BEFORE the call goes out, so nothing retries it in a loop;
// the next chance is the next idle stretch. Nothing here touches a session.
import fs from 'fs';
import { errorText } from '../../shared/error-text';
import type { CardStatus } from '../../shared/sessions';
import type { IdleNoteSettings, SessionNote } from '../../shared/session-note';
import { DISPLAY_CAPS, type FeedBlock } from '../feed/blocks';
import { readTranscriptWindow } from '../feed/history';
import type { OneShotRequest, OneShotResult, OneShotUsage } from '../extensibility/contributions';
import type { Logger } from '../log/logger';
import { buildIdleNoteExcerpt, buildIdleNotePrompt, cleanIdleNote, shouldWriteIdleNote } from './idle-note';
import { blocksFrom } from './transcript-blocks';

/** What the host needs to know about a card in the sessions list. */
export interface IdleCard {
  id: string;
  folder: string;
  providerId: string;
  /** the conversation the card is on; a note about another one must not land */
  nativeSessionId?: string;
}

export interface IdleNoteHostDeps {
  log: Logger;
  settings: () => IdleNoteSettings;
  /** every card in the sessions list, and only those */
  cards: () => readonly IdleCard[];
  /** the card's status: a live session's, else `suspended` / `ended` */
  statusOf: (cardId: string) => CardStatus;
  /** the card's transcript file, or null when it has none (yet) */
  transcriptFor: (card: IdleCard) => string | null;
  /** the card's own AI's contained one-shot, or undefined when it has none */
  runnerFor: (providerId: string) => ((req: OneShotRequest) => Promise<OneShotResult>) | undefined;
  /** how the AI's replies are named in the excerpt (`Claude`) */
  speakerFor: (providerId: string) => string;
  notes: {
    cardNote(cardId: string): SessionNote | undefined;
    cardWaitingNote(cardId: string): SessionNote | undefined;
    /** store it and tell the window; the same quiet push a typed note sends */
    write(cardId: string, note: SessionNote): void;
  };
  stretch: {
    get(cardId: string): number | undefined;
    set(cardId: string, at: number): void;
  };
  /** what a side call spent, for the usage total */
  onUsage?: (usage: OneShotUsage, providerId: string) => void;
  /** injectable for tests */
  now?: () => number;
  /** the file's last write, epoch ms; injectable for tests */
  mtimeOf?: (file: string) => number | undefined;
  /** the newest prompt or reply in the file, epoch ms; injectable for tests */
  lastTurnOf?: (file: string) => number | undefined;
  /** the file's blocks; injectable for tests */
  readBlocks?: (file: string) => FeedBlock[];
}

/** How far back the side call's reader looks. A dozen turns, with room for tool output between them. */
export const IDLE_NOTE_READ_BYTES = 1024 * 1024;
export const IDLE_NOTE_SWEEP_MS = 60_000;

function defaultMtime(file: string): number | undefined {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return undefined;
  }
}

/** How much of a transcript's end is read for its newest turn. */
export const LAST_TURN_READ_BYTES = 256 * 1024;

/**
 * When the conversation last MOVED: the newest `user` or `assistant` entry's
 * own timestamp. NOT the file's last write, because the CLI appends
 * bookkeeping after the last turn (`cost-state`, `last-prompt`,
 * `session-owner`, `api-request-route`: seen at the end of real transcripts
 * on this machine, 2026-12-12), apparently as it exits. The file's mtime
 * would therefore move every time the app quits or a card is resumed, and
 * every card would start a new idle stretch on each restart.
 */
export function lastTurnIn(entries: readonly Record<string, unknown>[]): number | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e?.type !== 'user' && e?.type !== 'assistant') continue;
    const at = typeof e.timestamp === 'string' ? Date.parse(e.timestamp) : NaN;
    if (Number.isFinite(at)) return at;
  }
  return undefined;
}

function defaultLastTurn(file: string): number | undefined {
  return lastTurnIn(readTranscriptWindow(file, LAST_TURN_READ_BYTES).entries);
}

function defaultBlocks(file: string): FeedBlock[] {
  return blocksFrom(readTranscriptWindow(file, IDLE_NOTE_READ_BYTES).entries, DISPLAY_CAPS);
}

export class IdleNoteHost {
  /** card -> the newest activity seen this run (a prompt, an answer, a busy change) */
  private readonly activityAt = new Map<string, number>();
  /** the card whose side call is out, if any */
  private inFlight: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly now: () => number;
  private readonly mtimeOf: (file: string) => number | undefined;
  private readonly lastTurnOf: (file: string) => number | undefined;
  private readonly readBlocks: (file: string) => FeedBlock[];
  /** file -> its newest turn, read again only when the file has been written */
  private readonly turnCache = new Map<string, { mtime: number; turn: number | undefined }>();

  constructor(private readonly deps: IdleNoteHostDeps) {
    this.now = deps.now ?? Date.now;
    this.mtimeOf = deps.mtimeOf ?? defaultMtime;
    this.lastTurnOf = deps.lastTurnOf ?? defaultLastTurn;
    this.readBlocks = deps.readBlocks ?? defaultBlocks;
  }

  /** Something happened on this card: a new idle stretch starts from now. */
  activity(cardId: string, at: number = this.now()): void {
    const prev = this.activityAt.get(cardId);
    if (prev === undefined || at > prev) this.activityAt.set(cardId, at);
  }

  start(intervalMs: number = IDLE_NOTE_SWEEP_MS): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.sweep();
    }, intervalMs);
    // never the thing that keeps the app alive
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** The card's last activity: what we saw this run, or its conversation's newest turn. */
  lastActivityOf(card: IdleCard): number | undefined {
    const seen = this.activityAt.get(card.id);
    let file: string | null = null;
    try {
      file = this.deps.transcriptFor(card);
    } catch {
      file = null;
    }
    const turned = file ? this.turnOf(file) : undefined;
    if (seen === undefined) return turned;
    if (turned === undefined) return seen;
    return Math.max(seen, turned);
  }

  /** The file's newest turn, from the cache while the file has not been written. */
  private turnOf(file: string): number | undefined {
    const mtime = this.mtimeOf(file);
    if (mtime === undefined) {
      this.turnCache.delete(file);
      return undefined;
    }
    const hit = this.turnCache.get(file);
    if (hit && hit.mtime === mtime) return hit.turn;
    let turn: number | undefined;
    try {
      turn = this.lastTurnOf(file);
    } catch {
      turn = undefined;
    }
    this.turnCache.set(file, { mtime, turn });
    return turn;
  }

  /**
   * One pass over the sessions list. Starts at most ONE side call, and
   * resolves when that call has landed (or at once, when none started), so a
   * test can await the whole of it. Never rejects.
   */
  async sweep(): Promise<void> {
    let settings: IdleNoteSettings;
    try {
      settings = this.deps.settings();
    } catch {
      return;
    }
    if (!settings.on || this.inFlight) return;
    let cards: readonly IdleCard[];
    try {
      cards = this.deps.cards();
    } catch (err) {
      this.deps.log.warn('idle note sweep skipped: could not list the cards', { error: errorText(err) });
      return;
    }
    // a closed card is forgotten, so this map holds only the list's cards
    const listed = new Set(cards.map((c) => c.id));
    for (const id of [...this.activityAt.keys()]) if (!listed.has(id)) this.activityAt.delete(id);
    for (const card of cards) {
      try {
        const started = this.consider(card, settings);
        if (started) {
          await started;
          return;
        }
      } catch (err) {
        // one ragged card must not stop the sweep for the rest
        this.deps.log.warn('idle note check failed', { cardId: card.id, error: errorText(err) });
      }
    }
  }

  /** Decide for one card; answers the landing promise when a side call started. */
  private consider(card: IdleCard, settings: IdleNoteSettings): Promise<void> | null {
    const lastActivityAt = this.lastActivityOf(card);
    const verdict = shouldWriteIdleNote({
      settings,
      now: this.now(),
      lastActivityAt,
      status: this.deps.statusOf(card.id),
      hasNote: !!this.deps.notes.cardNote(card.id),
      hasWaitingNote: !!this.deps.notes.cardWaitingNote(card.id),
      spentStretch: this.deps.stretch.get(card.id),
      inFlight: this.inFlight !== null,
    });
    if (!verdict.run) {
      if (verdict.spend && lastActivityAt !== undefined) {
        this.deps.stretch.set(card.id, lastActivityAt);
        this.deps.log.debug('idle note not needed for this idle spell', {
          cardId: card.id,
          reason: verdict.reason,
        });
      }
      return null;
    }
    // From here on the stretch is SPENT, whatever happens: fail-open means no
    // retry loop, and the next chance is the next idle stretch.
    const stretchAt = lastActivityAt as number;
    this.deps.stretch.set(card.id, stretchAt);

    const runner = this.runnerOf(card.providerId);
    if (!runner) {
      this.deps.log.debug('idle note skipped: this AI cannot write one', { cardId: card.id, providerId: card.providerId });
      return null;
    }
    const file = this.deps.transcriptFor(card);
    const excerpt = file ? buildIdleNoteExcerpt(this.readBlocks(file), this.deps.speakerFor(card.providerId)) : '';
    if (!excerpt) {
      this.deps.log.debug('idle note skipped: nothing in the conversation to sum up', { cardId: card.id });
      return null;
    }
    this.inFlight = card.id;
    return this.run(card, runner, excerpt, stretchAt, settings).finally(() => {
      this.inFlight = null;
    });
  }

  private runnerOf(providerId: string): ((req: OneShotRequest) => Promise<OneShotResult>) | undefined {
    try {
      return this.deps.runnerFor(providerId);
    } catch (err) {
      this.deps.log.warn('idle note skipped: could not ask the AI for a side call', { providerId, error: errorText(err) });
      return undefined;
    }
  }

  private async run(
    card: IdleCard,
    runner: (req: OneShotRequest) => Promise<OneShotResult>,
    excerpt: string,
    stretchAt: number,
    settings: IdleNoteSettings
  ): Promise<void> {
    let res: OneShotResult;
    try {
      res = await runner({ prompt: buildIdleNotePrompt(excerpt), cwd: card.folder, usage: true });
    } catch (err) {
      res = { ok: false, failure: 'spawn-failed', ms: 0, detail: errorText(err) };
    }
    if (!res.ok) {
      // ONE line, no retry: the side call is a nicety and its absence costs nothing
      this.deps.log.warn('idle note not written: the side call failed', {
        cardId: card.id,
        failure: res.failure,
        ms: res.ms,
      });
      return;
    }
    if (res.usage) {
      try {
        this.deps.onUsage?.(res.usage, card.providerId);
      } catch (err) {
        this.deps.log.warn('idle note usage could not be counted', { error: errorText(err) });
      }
    }
    try {
      this.land(card, res.text, stretchAt, res.ms, settings.minutes);
    } catch (err) {
      this.deps.log.error('idle note could not be saved', { cardId: card.id, error: errorText(err) });
    }
  }

  /**
   * The re-check at the landing, because the run took seconds and anything
   * may have changed: the note is written only if all of it still holds.
   */
  private land(card: IdleCard, raw: string, stretchAt: number, ms: number, idleMinutes: number): void {
    const why = this.refusal(card, stretchAt);
    if (why) {
      this.deps.log.info('idle note dropped', { cardId: card.id, why });
      return;
    }
    const text = cleanIdleNote(raw);
    if (!text) {
      this.deps.log.info('idle note dropped', { cardId: card.id, why: 'the answer was not usable as a note' });
      return;
    }
    this.deps.notes.write(card.id, {
      text,
      by: 'ai',
      at: new Date(this.now()).toISOString(),
      // the threshold the card was judged by, which is what the marker says
      auto: { idleMinutes },
    });
    // without the text: it is drawn from the user's conversation, and the log is attached to bug reports
    this.deps.log.info('idle note written', { cardId: card.id, chars: text.length, ms });
  }

  private refusal(card: IdleCard, stretchAt: number): string | null {
    if (!this.deps.settings().on) return 'switched off while the side call ran';
    const now = this.deps.cards().find((c) => c.id === card.id);
    if (!now) return 'the card was closed';
    if (now.nativeSessionId !== card.nativeSessionId) return 'the card moved to another conversation';
    if (this.deps.notes.cardNote(card.id)) return 'a note was written meanwhile';
    if (this.deps.notes.cardWaitingNote(card.id)) return 'a waiting note was left meanwhile';
    const last = this.lastActivityOf(now);
    if (last !== undefined && last > stretchAt) return 'the session was used meanwhile';
    return null;
  }
}

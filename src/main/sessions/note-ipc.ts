// The window's side of a card's sticky note (#1544, §5.11).
//
//   sessions:note          IN   read a card's note
//   sessions:setNote       IN   write it (empty text deletes it)
//   sessions:noteChanged   OUT  a card's note moved — carries the new value
//   sessions:askForNote    IN   "Let Claude write it": ask the session's AI to set it
//
// A note the AI wrote goes when the next prompt is sent, and is pushed on
// `noteChanged`; the user's stays (issue 1987, `aiNoteClearer`).
//
// and the automatic WAITING note (#1544 part 4), a separate note per card:
//
//   sessions:waitingNote            IN   read a card's waiting note
//   sessions:dismissWaitingNote     IN   × : delete it
//   sessions:waitingNoteChanged     OUT  it moved (set by the AI, dismissed, or
//                                        cleared: a prompt was sent, or the
//                                        user answered inside the turn, #1717)
//   settings:getWaitingNotes /
//   settings:setWaitingNotes        IN   the on/off switch
//
// and the automatic IDLE note's setting (#1618; the note itself is an ordinary
// session note, written by `idle-note-host.ts` and pushed on `noteChanged`):
//
//   settings:getIdleNotes /
//   settings:setIdleNotes           IN   { on, minutes }
//
// Same read/write-answering-the-truth shape as `delivery-ipc.ts`: a refused
// write resolves what the store holds, so the card shows the truth rather than
// what was typed.
//
// The push exists for the readers that did not make the change: the sessions
// rail, and (in a later part of #1544) a note the session's AI sets through the
// MCP tool. It carries the VALUE, for the reason `sessions:taskLabel` does —
// every reader holds the note in local state and has nothing to re-read.
//
// FAIL-OPEN: nothing here touches a session. A refused or failed write is a
// log line and an unchanged note, and the conversation never hears of it.
import { IpcBroker } from '../ipc/broker';
import { errorText } from '../../shared/error-text';
import { LogFields, Logger } from '../log/logger';
import {
  cleanNoteText,
  IDLE_NOTE_DEFAULTS,
  idleNoteSettingsOf,
  noteWouldBeCut,
  type IdleNoteSettings,
  type SessionNote,
  type SessionNoteChange,
} from '../../shared/session-note';
import type { BusNotes } from '../bus/host-channel';

/**
 * What "Let Claude write it" sends the session (#1544). An ordinary prompt,
 * deliberately: the session already knows what it is waiting on, so asking
 * IT costs one short turn, where a separate request would have to rebuild
 * the whole context. It shows in the conversation, which is honest about
 * what happened. English on purpose: it is read by the AI, not shown as UI.
 */
/**
 * What each prompt's `UserPromptSubmit` hook adds while waiting notes are on
 * (#1544 part 4). Context for the AI, not text the user sees in the
 * conversation, and short: it rides on every prompt.
 *
 * "The last thing before you stop" and the in-turn sentence are #1717: a note
 * set for a question asked INSIDE the turn outlived the answer. switchboard
 * clears it when the answer comes (`waitingNoteClearer`); this asks the AI not
 * to set one in the first place.
 */
export const WAITING_NOTE_CONTEXT =
  'switchboard: waiting notes are on for this session. If you end this turn needing something ' +
  'from the user (an answer, a decision, a review, an approval), call the switchboard tool ' +
  'set_waiting_note as the last thing before you stop, with one line saying what you need and, ' +
  'briefly, what is done. If you ask inside the turn (a question prompt, an approval), do not set ' +
  'a note for it; switchboard already shows that it is waiting. If you need nothing, do not call ' +
  'it. Do not mention the note in your reply.';

export const NOTE_REQUEST_PROMPT =
  'Please use the switchboard tool set_session_note to leave a one-line note on this session ' +
  '(under 200 characters) saying what you are waiting on, or where things stand right now. ' +
  'That is all: do not change anything else.';

export interface NoteIpcDeps {
  broker: IpcBroker;
  log: Logger;
  store: {
    cardNote(cardId: string): SessionNote | undefined;
    setCardNote(cardId: string, note: SessionNote | undefined): SessionNote | undefined;
  };
  knownCard: (cardId: string) => boolean;
  /** tell the window a card's note changed */
  push: (change: SessionNoteChange) => void;
  /** injectable for tests */
  now?: () => Date;
  /**
   * "Let Claude write it" (#1544): the live session's card, whether its AI
   * can reach the switchboard tools at all, and how to send it a prompt.
   * Absent = the button's channel refuses every call.
   */
  /** The waiting note's half (#1544 part 4). Absent = its channels answer "none". */
  waiting?: WaitingNoteDeps;
  /**
   * The idle note's switch and threshold (#1618). Absent = its channels answer
   * the defaults and refuse to move them.
   */
  idle?: {
    get: () => IdleNoteSettings;
    set: (next: Partial<IdleNoteSettings>) => IdleNoteSettings;
  };
  ask?: {
    cardFor: (liveId: string) => string | null;
    hasBus: (liveId: string) => boolean;
    submit: (liveId: string, text: string) => Promise<boolean>;
  };
}

export interface WaitingNoteDeps {
  /** is the workspace's waiting-notes switch on */
  on: () => boolean;
  setOn: (on: boolean) => void;
  store: {
    cardWaitingNote(cardId: string): SessionNote | undefined;
    setCardWaitingNote(cardId: string, note: SessionNote | undefined): SessionNote | undefined;
  };
  push: (change: SessionNoteChange) => void;
}

/**
 * Clear a card's waiting note because a prompt was sent to it (#1544 part 4):
 * "it goes away when you type another prompt". Quiet when there was none.
 * Answers whether there was one to clear.
 */
export function clearWaitingNote(waiting: WaitingNoteDeps, cardId: string): boolean {
  if (!waiting.store.cardWaitingNote(cardId)) return false;
  waiting.store.setCardWaitingNote(cardId, undefined);
  waiting.push({ cardId });
  return true;
}

/** Why a waiting note was cleared: the `source` on its log line. */
export type WaitingClearSource =
  | 'prompt-sent'
  | 'prompt-started'
  | 'question-answered'
  | 'permission-answered'
  | 'turn-ended';

/**
 * Everything that takes a waiting note down on its own (#1544 part 4, #1717).
 *
 *  - `clear`: a new prompt (sent, or its hook saw the turn start). As before.
 *  - `answered`: the user answered something INSIDE the turn: the CLI's
 *    question (`AskUserQuestion`) or a permission, Allow or Deny. No prompt is
 *    sent for those, so before #1717 nothing cleared a note the AI had set for
 *    that question, and it outlived the answer.
 *  - `turnEnded`: the turn finished. A note set at or before the turn's last
 *    answer is stale by definition (the turn went past it) and goes; a note set
 *    AFTER it is the real end-of-turn ask and stays until the next prompt.
 *    `answered` normally clears it first; this is the backstop for a note it
 *    did not catch.
 *
 * An answer is an answer whenever it comes: one to a background helper that
 * asked after its parent turn ended also takes the note down. Erring that way
 * is deliberate, because a note that shows a question already answered is the
 * bug (#1717), and a note gone too early costs a glance at the conversation.
 *
 * Keyed by CARD, like the note. FAIL-OPEN: a failed clear is a log line and a
 * note left up, never a throw into the caller (the permission router, the
 * hook listener, the status pump).
 */
export interface WaitingNoteClearer {
  clear(liveId: string, source: 'prompt-sent' | 'prompt-started'): void;
  answered(liveId: string, kind: 'question' | 'permission'): void;
  turnEnded(liveId: string): void;
}

export function waitingNoteClearer(deps: {
  waiting: WaitingNoteDeps;
  cardFor: (liveId: string) => string | null;
  log: Logger;
  /** injectable for tests; the same clock `busNotes` stamps the note with */
  now?: () => Date;
}): WaitingNoteClearer {
  /** card -> when the user last answered inside the running turn (ms) */
  const lastAnswer = new Map<string, number>();
  const now = (): number => (deps.now?.() ?? new Date()).getTime();

  const clearCard = (cardId: string, source: WaitingClearSource): void => {
    try {
      if (clearWaitingNote(deps.waiting, cardId)) deps.log.info('waiting note cleared', { cardId, source });
    } catch (err) {
      deps.log.error('waiting note could not be cleared', { cardId, source, error: errorText(err) });
    }
  };
  // Logged both ways (#1600): a note that stayed up could not otherwise be
  // told apart from a session with no card to clear.
  const cardOf = (liveId: string, source: WaitingClearSource): string | null => {
    const cardId = deps.cardFor(liveId);
    if (!cardId) deps.log.info('waiting note not cleared: no card for the session', { liveId, source });
    return cardId;
  };

  return {
    clear(liveId, source) {
      const cardId = cardOf(liveId, source);
      if (!cardId) return;
      lastAnswer.delete(cardId); // a new turn: the last one's answers are history
      clearCard(cardId, source);
    },
    answered(liveId, kind) {
      const source = kind === 'question' ? 'question-answered' : 'permission-answered';
      const cardId = cardOf(liveId, source);
      if (!cardId) return;
      lastAnswer.set(cardId, now());
      clearCard(cardId, source);
    },
    turnEnded(liveId) {
      try {
        const cardId = deps.cardFor(liveId);
        if (!cardId) return;
        const answeredAt = lastAnswer.get(cardId);
        lastAnswer.delete(cardId);
        // nothing was answered this turn: whatever note is up is the turn's own last word
        if (answeredAt === undefined) return;
        const note = deps.waiting.store.cardWaitingNote(cardId);
        if (!note) return;
        // set at or before the last answer (or no readable stamp): stale
        if (!(Date.parse(note.at) > answeredAt)) clearCard(cardId, 'turn-ended');
        // logged both ways (#1600): kept, and why
        else deps.log.info('waiting note kept at the end of the turn: set after the last answer', { cardId });
      } catch (err) {
        deps.log.error('waiting note could not be checked at the end of the turn', {
          liveId,
          error: errorText(err),
        });
      }
    },
  };
}

/**
 * The sticky note's half of "a prompt clears it" (issue 1987): a note the
 * session's AI wrote (`by: 'ai'`, which includes the automatic idle note)
 * described the turn it was written in, so the next prompt takes it down.
 * A note the user wrote, or an AI note the user then edited (`writeCardNote`
 * stamps every window write `'user'`), is never touched.
 *
 * The same two triggers as the waiting note, and fed by the same call in
 * `index.ts`: `onPromptSent` (any prompt the app sends: the composer, a
 * sibling's message, a dispatch) and the `UserPromptSubmit` hook (a turn that
 * started, which is the only signal for a prompt typed into a PTY terminal).
 *
 * Keyed by CARD, like the note. Quiet when there is no AI note; a session with
 * no card is already logged by `waitingNoteClearer`. FAIL-OPEN: a failed clear
 * is a log line and a note left up, never a throw into the prompt path.
 */
export interface AiNoteClearer {
  clear(liveId: string, source: 'prompt-sent' | 'prompt-started'): void;
}

export function aiNoteClearer(deps: {
  store: NoteIpcDeps['store'];
  push: NoteIpcDeps['push'];
  cardFor: (liveId: string) => string | null;
  log: Logger;
}): AiNoteClearer {
  return {
    clear(liveId, source) {
      let cardId: string | null = null;
      try {
        cardId = deps.cardFor(liveId);
        if (!cardId) return;
        if (deps.store.cardNote(cardId)?.by !== 'ai') return;
        const stored = deps.store.setCardNote(cardId, undefined);
        deps.push({ cardId, ...(stored ? { note: stored } : {}) });
        deps.log.info('AI session note cleared', { cardId, source });
      } catch (err) {
        deps.log.error('AI session note could not be cleared', {
          ...(cardId ? { cardId } : { liveId }),
          source,
          error: errorText(err),
        });
      }
    },
  };
}

/** What `sessions:askForNote` answers: sent, or why not. */
export type AskForNoteResult = { ok: true } | { ok: false; reason: 'no-session' | 'no-tools' | 'not-sent' };

/**
 * Write a card's note as `by`, or delete it when the cleaned text is empty.
 * Answers what the store holds afterwards. Shared by the IPC handler and (in a
 * later part of #1544) the MCP tool, so both apply the same cap and cleaning.
 */
export function writeCardNote(
  deps: Pick<NoteIpcDeps, 'store' | 'push' | 'now'>,
  cardId: string,
  raw: unknown,
  by: SessionNote['by']
): SessionNote | null {
  const text = cleanNoteText(raw);
  const next: SessionNote | undefined = text
    ? { text, by, at: (deps.now?.() ?? new Date()).toISOString() }
    : undefined;
  const stored = deps.store.setCardNote(cardId, next);
  deps.push({ cardId, ...(stored ? { note: stored } : {}) });
  return stored ?? null;
}

/**
 * `set_session_note`'s host side (#1544): the CALLER's live id comes from the
 * bus token, so a session can only ever write its own card's note. Same
 * cleaning and cap as the window's path (`writeCardNote`), written as `'ai'`.
 */
export function busNotes(
  deps: Pick<NoteIpcDeps, 'store' | 'push' | 'now' | 'log' | 'waiting'> & {
    cardFor: (liveId: string) => string | null;
  }
): BusNotes {
  return {
    setWaiting(callerLiveId, text) {
      const waiting = deps.waiting;
      // OFF means nothing was asked of the agent, so this is an old
      // instruction or a guess: refused, and told it need not try again
      if (!waiting || !waiting.on()) {
        return { ok: false, reason: 'waiting notes are turned off in switchboard; you do not need to leave one' };
      }
      if (typeof text !== 'string') return { ok: false, reason: 'text must be a string' };
      const cleaned = cleanNoteText(text);
      if (!cleaned) return { ok: false, reason: 'the note is empty; say what you are waiting on' };
      const cardId = deps.cardFor(callerLiveId);
      if (!cardId) return { ok: false, reason: 'this session has no card to put a note on' };
      try {
        const note: SessionNote = { text: cleaned, by: 'ai', at: (deps.now?.() ?? new Date()).toISOString() };
        const stored = waiting.store.setCardWaitingNote(cardId, note);
        waiting.push({ cardId, ...(stored ? { note: stored } : {}) });
        deps.log.info('waiting note left by the AI', { cardId, chars: cleaned.length });
        return { ok: true, value: { text: cleaned, ...(noteWouldBeCut(text) ? { truncated: true } : {}) } };
      } catch (err) {
        deps.log.error('set_waiting_note failed', { cardId, error: errorText(err) });
        return { ok: false, reason: 'switchboard could not save the waiting note' };
      }
    },
    set(callerLiveId, text) {
      if (typeof text !== 'string') return { ok: false, reason: 'text must be a string (use "" to clear the note)' };
      const cardId = deps.cardFor(callerLiveId);
      if (!cardId) return { ok: false, reason: 'this session has no card to put a note on' };
      try {
        const prior = deps.store.cardNote(cardId);
        const stored = writeCardNote(deps, cardId, text, 'ai');
        const truncated = !!stored && noteWouldBeCut(text);
        deps.log.info(stored ? 'session note set by the AI' : 'session note cleared by the AI', {
          cardId,
          ...(stored ? { chars: stored.text.length } : {}),
        });
        return {
          ok: true,
          value: {
            cleared: !stored,
            ...(stored ? { text: stored.text } : {}),
            ...(truncated ? { truncated: true } : {}),
            ...(prior ? { replaced: prior.by } : {}),
          },
        };
      } catch (err) {
        deps.log.error('set_session_note failed', { cardId, error: errorText(err) });
        return { ok: false, reason: 'switchboard could not save the note' };
      }
    },
  };
}

export function registerNoteIpc(deps: NoteIpcDeps): void {
  const { broker, log, store } = deps;

  const refuse = (channel: string, reason: string, fields: LogFields = {}): null => {
    log.warn(`${channel} refused: ${reason}`, fields);
    return null;
  };

  broker.handle('sessions:note', (_e, cardId: unknown): SessionNote | null => {
    if (typeof cardId !== 'string') return refuse('sessions:note', 'cardId must be a string');
    return store.cardNote(cardId) ?? null;
  });

  broker.handle('sessions:setNote', (_e, cardId: unknown, text: unknown): SessionNote | null => {
    if (typeof cardId !== 'string') return refuse('sessions:setNote', 'cardId must be a string');
    // §5.29: renderer input is untrusted. Anything but a string is refused,
    // not read as "delete" — a bug that sent a number must not wipe a note.
    if (typeof text !== 'string') return refuse('sessions:setNote', 'the text must be a string', { cardId });
    if (!deps.knownCard(cardId)) return refuse('sessions:setNote', 'unknown card', { cardId });
    try {
      const stored = writeCardNote(deps, cardId, text, 'user');
      // INFO, without the text: the note is the user's own words, and the log
      // is a file that gets attached to bug reports.
      log.info(stored ? 'session note set' : 'session note deleted', {
        cardId,
        ...(stored ? { chars: stored.text.length } : {}),
      });
      return stored;
    } catch (err) {
      log.error('sessions:setNote failed', { cardId, error: errorText(err) });
      return store.cardNote(cardId) ?? null;
    }
  });

  // ── the waiting note (#1544 part 4) ──────────────────────────────────────
  broker.handle('sessions:waitingNote', (_e, cardId: unknown): SessionNote | null => {
    if (typeof cardId !== 'string' || !deps.waiting) return null;
    return deps.waiting.store.cardWaitingNote(cardId) ?? null;
  });
  broker.handle('sessions:dismissWaitingNote', (_e, cardId: unknown): boolean => {
    if (typeof cardId !== 'string' || !deps.waiting || !deps.knownCard(cardId)) {
      log.warn('sessions:dismissWaitingNote refused: unknown card');
      return false;
    }
    try {
      clearWaitingNote(deps.waiting, cardId);
      log.info('waiting note dismissed', { cardId });
      return true;
    } catch (err) {
      log.error('sessions:dismissWaitingNote failed', { cardId, error: errorText(err) });
      return false;
    }
  });
  broker.handle('settings:getWaitingNotes', (): boolean => deps.waiting?.on() ?? false);
  broker.handle('settings:setWaitingNotes', (_e, on: unknown): boolean => {
    // only a real boolean moves it: it changes what the AI is asked to do
    if (typeof on !== 'boolean' || !deps.waiting) return deps.waiting?.on() ?? false;
    deps.waiting.setOn(on);
    log.info('waiting notes switched', { on });
    return deps.waiting.on();
  });

  // The idle note's setting (#1618). Main's, because main runs the sweep.
  broker.handle('settings:getIdleNotes', (): IdleNoteSettings => deps.idle?.get() ?? { ...IDLE_NOTE_DEFAULTS });
  broker.handle('settings:setIdleNotes', (_e, next: unknown): IdleNoteSettings => {
    if (!deps.idle) return { ...IDLE_NOTE_DEFAULTS };
    // §5.29: only an object moves it, and `idleNoteSettingsOf` keeps whatever
    // it does not name or cannot read
    if (!next || typeof next !== 'object') return deps.idle.get();
    const stored = deps.idle.set(idleNoteSettingsOf(next, deps.idle.get()));
    log.info('idle notes set', { on: stored.on, minutes: stored.minutes });
    return stored;
  });

  // "Let Claude write it" (#1544). The WINDOW decides whether to ask first
  // (it knows the session is mid-turn and owns the confirm box); this side
  // only refuses what cannot work. A prompt sent mid-turn queues behind the
  // running one, which is the CLI's own behaviour, not something added here.
  broker.handle('sessions:askForNote', async (_e, liveId: unknown): Promise<AskForNoteResult> => {
    const ask = deps.ask;
    if (typeof liveId !== 'string' || !ask || !ask.cardFor(liveId)) {
      log.warn('sessions:askForNote refused: no such session');
      return { ok: false, reason: 'no-session' };
    }
    if (!ask.hasBus(liveId)) {
      log.info('sessions:askForNote refused: this session cannot reach the switchboard tools', { liveId });
      return { ok: false, reason: 'no-tools' };
    }
    try {
      const sent = await ask.submit(liveId, NOTE_REQUEST_PROMPT);
      log.info(sent ? 'asked the AI to write the session note' : 'could not send the note request', { liveId });
      return sent ? { ok: true } : { ok: false, reason: 'not-sent' };
    } catch (err) {
      log.error('sessions:askForNote failed', { liveId, error: errorText(err) });
      return { ok: false, reason: 'not-sent' };
    }
  });
}

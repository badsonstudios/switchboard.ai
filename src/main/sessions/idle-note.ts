// The automatic idle note (#1618): WHEN a card that has sat idle gets a note
// written for it, and what the side call is given and may hand back.
//
// A pure module, beside `ai-label.ts` and for the same reason: every rule here
// is a decision, and a rule you can call in a test is the only kind you can
// prove. Nothing here spawns anything, reads a file or keeps a clock. The host
// (`idle-note-host.ts`) gathers the facts and acts on the verdict.
//
// THE OWNER'S DECISIONS (2026-11-17), restated because each one shapes a rule:
//   - Approach B: a SEPARATE side call over the tail of the transcript. The
//     session's own conversation is never prompted, so writing the note is not
//     activity and cannot reset the clock it was triggered by.
//   - Every card still in the sessions list, running or not. A card with no
//     process is idle from its transcript's last write or the last thing the
//     user did to it.
//   - Once per idle stretch; any activity starts a new one. Only when the card
//     has no note AND no waiting note. Calm: no attention, sound or toast.
import type { CardStatus } from '../../shared/sessions';
import { cleanNoteText, SESSION_NOTE_MAX, type IdleNoteSettings } from '../../shared/session-note';
import type { FeedBlock } from '../feed/blocks';
import { buildExcerpt, cleanAiLine, LABEL_PROMPT_OPENING } from './ai-label';
import { sliceTail } from './transcript-blocks';

/**
 * A card in one of these is not idle, whatever its clock says: it is doing
 * something, or waiting on an answer the user owes it. `starting` is here too,
 * because a session coming up is about to be used.
 */
const BUSY: ReadonlySet<CardStatus> = new Set<CardStatus>(['starting', 'working', 'needs-input', 'needs-permission']);

export function isBusy(status: CardStatus): boolean {
  return BUSY.has(status);
}

/**
 * The busy states that mean the session is being USED. `starting` is busy for
 * the decision (a card coming up is left alone) but is not activity: cards
 * resume on their own when the app opens (resume-on-focus), and counting that
 * would start a new idle stretch on every card at every launch, so a deleted
 * automatic note would come back an hour after each restart.
 */
const IN_USE: ReadonlySet<CardStatus> = new Set<CardStatus>(['working', 'needs-input', 'needs-permission']);

/**
 * Does this status change count as ACTIVITY (a new idle stretch starts)?
 *
 * Going into use is: a prompt started a turn, or a question or approval
 * arrived. Coming back OUT of use is too, because that is when the last output
 * landed. What does not count is a session starting up, or a change between
 * two restful states (`idle` to `done`, a crash after an hour of nothing),
 * which says nothing about anyone using the session.
 */
export function statusChangeIsActivity(from: CardStatus | undefined, to: CardStatus): boolean {
  return IN_USE.has(to) || (from !== undefined && IN_USE.has(from));
}

/** The facts the host has about one card at the moment of a sweep. */
export interface IdleNoteInput {
  settings: IdleNoteSettings;
  now: number;
  /** the card's last activity, epoch ms; undefined = none ever seen */
  lastActivityAt: number | undefined;
  status: CardStatus;
  hasNote: boolean;
  hasWaitingNote: boolean;
  /** the stretch already spent on this card (`idleNoteStretch`), epoch ms */
  spentStretch: number | undefined;
  /** a side call is out already (one at a time, app-wide) */
  inFlight: boolean;
}

export type IdleNoteVerdict =
  | { run: true }
  | {
      run: false;
      reason: 'off' | 'busy' | 'no-activity' | 'not-yet' | 'spent' | 'in-flight' | 'has-note' | 'has-waiting-note';
      /**
       * Mark this stretch spent. True when the threshold WAS reached and the
       * answer is still no (there is a note already), so the card is not
       * re-examined every minute for the rest of the stretch, and a note
       * deleted later in the stretch does not bring a fresh one straight back.
       */
      spend: boolean;
    };

/**
 * Should this card get an automatic note now?
 *
 * Cheapest first, and the order matters for `spend`: only a card that has
 * really reached the threshold in a stretch not already spent can spend it.
 * `in-flight` comes before the note checks so a card that has to wait its turn
 * keeps its stretch for the next sweep.
 */
export function shouldWriteIdleNote(input: IdleNoteInput): IdleNoteVerdict {
  const { settings, now, lastActivityAt, status, spentStretch } = input;
  if (!settings.on) return { run: false, reason: 'off', spend: false };
  if (isBusy(status)) return { run: false, reason: 'busy', spend: false };
  if (lastActivityAt === undefined) return { run: false, reason: 'no-activity', spend: false };
  if (now - lastActivityAt < settings.minutes * 60_000) return { run: false, reason: 'not-yet', spend: false };
  // the stretch this activity began has had its one look already
  if (spentStretch !== undefined && lastActivityAt <= spentStretch) return { run: false, reason: 'spent', spend: false };
  if (input.inFlight) return { run: false, reason: 'in-flight', spend: false };
  if (input.hasNote) return { run: false, reason: 'has-note', spend: true };
  if (input.hasWaitingNote) return { run: false, reason: 'has-waiting-note', spend: true };
  return { run: true };
}

/** How many of the newest prompts and replies the side call reads. */
export const IDLE_NOTE_TURNS = 12;
/** One long reply must not crowd out the rest: its END is kept. */
export const IDLE_NOTE_PIECE_CHARS = 1_500;
/** The capped input size the issue asks for. A note needs far less than a label. */
export const IDLE_NOTE_EXCERPT_CHARS = 8_000;

/**
 * The last few user prompts and replies, oldest first, as `User:` / `<AI>:`
 * lines. Tool calls, thinking and subagent turns are left out: the note says
 * where the CONVERSATION left off, and those are the bulk of a transcript
 * without being any of that. Empty when there is not at least one prompt and
 * one reply, which is "nothing to say" rather than a thin guess.
 */
export function buildIdleNoteExcerpt(blocks: readonly FeedBlock[], assistant: string): string {
  const said = blocks.filter(
    (b) => !b.sidechain && !b.notSent && (b.kind === 'user' || b.kind === 'assistant') && typeof b.text === 'string' && b.text.trim()
  );
  if (!said.some((b) => b.kind === 'user') || !said.some((b) => b.kind === 'assistant')) return '';
  const pieces = said
    .slice(-IDLE_NOTE_TURNS)
    .map((b) => `${b.kind === 'user' ? 'User' : assistant}: ${sliceTail((b.text ?? '').trim(), IDLE_NOTE_PIECE_CHARS)}`);
  return buildExcerpt(pieces, IDLE_NOTE_EXCERPT_CHARS);
}

/**
 * The prompt. Shaped like the label prompt and for the same reason
 * (`buildLabelPrompt`'s note): the excerpt first as quoted material, then a
 * plain request, and nothing telling the model to ignore anything, because a
 * prompt that reads like an injection gets refused.
 *
 * It OPENS WITH THE LABEL PROMPT'S SENTENCE on purpose: History hides any
 * conversation that starts with it (issue 1088). These runs are never saved
 * (`--no-session-persistence`), so that is a second line of defence, not the
 * first.
 */
export function buildIdleNotePrompt(excerpt: string): string {
  return [
    LABEL_PROMPT_OPENING,
    '',
    excerpt,
    '',
    'The session has been idle for a while. In one short sentence (at most 25 words), say where it was left off:',
    'what was last done, and what is next or what it is waiting on.',
    'Answer with the sentence only: no quotes, no heading and no explanation.',
  ].join('\n');
}

/**
 * The model's answer, made into note text, or null. UNTRUSTED: the same
 * boundary as an AI label (one line, control and reordering characters gone,
 * anything opening like markup refused), then the note's own cleaning and its
 * 200-character cap.
 */
export function cleanIdleNote(raw: string | undefined): string | null {
  const line = cleanAiLine(raw, SESSION_NOTE_MAX);
  const text = line ? cleanNoteText(line) : '';
  return text ? text : null;
}

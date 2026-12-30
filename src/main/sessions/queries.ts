// The questions one session asks ABOUT ANOTHER (P2-E11-01, §5.4).
//
// WHY THIS IS ITS OWN MODULE, BELOW EVERY TRANSPORT
// -------------------------------------------------
// Two consumers want the same three answers, and they arrive months apart:
// the Session Bus MCP server (#764, over stdio, in a child process) and the
// composer's `@session` references (#768-era, in the renderer, over IPC).
// Whichever ships first would otherwise own the answer, and the second would
// reimplement it — which is how one question grows two answers that drift.
//
// So this module is deliberately TRANSPORT-FREE: it imports no MCP, no IPC, no
// Electron. `queries.test.ts` asserts that against the source text rather than
// trusting the comment, because the value here is not that it is true today but
// that it stays true after everyone stops looking.
//
// It also adds NO SOURCE OF TRUTH. Sessions come from the manager, output from
// the transcript on disk, diffs from `GitService`. Every call is computed fresh;
// there is no cache to invalidate and no state to disagree with the app's.
//
// ── WHY THE TRANSCRIPT AND NOT A LIVE FEED BUFFER ───────────────────────────
//
// There are TWO `FeedBuffer` owners — `StreamFeed` for Direct sessions and
// `TranscriptWatcher` for PTY ones — and no registry over them. Reading the
// file works uniformly for both transports, is already fail-open, and is what
// §5.4 specifies ("recent transcript tail of a sibling"). Two costs, named
// rather than hidden: a Direct session's newest tokens may not be flushed yet,
// so a sibling asked mid-sentence can answer a beat behind; and we read exactly
// the ONE path `transcriptFor` returns, where the Feed also follows subagent
// files. A subagent's own transcript is therefore not visible here — only the
// sidechain lines the CLI writes into the main file.
//
// THAT HOLDS FOR AN AI THAT WRITES SUCH A FILE. One that keeps its conversations
// to itself (Codex, and every AI spoken to over ACP) has none, and until issue
// 2347 these answers read that as "it did nothing". For those, and only where
// `transcriptFor` has no file, the Feed's blocks are read (`feedOf`): the same
// blocks the user has on the card, filled again by the engine when it reopens a
// conversation. They are normalised by what the AI switch uses
// (`materialFromBlocks`), so there is still one builder and one rendering.
//
// ── FAIL-OPEN, EVERYWHERE (P6) ──────────────────────────────────────────────
//
// A sibling with no transcript, or one sitting in a folder that is not a repo,
// are NORMAL STATES, not errors. They answer empty. So does a dependency that
// throws: this module's never-throw guarantee is about THIS file, and it cannot
// be honoured by trusting three implementations it does not own.
//
// What does NOT answer empty is a bad session REFERENCE: one that names no
// session, names two, or is not even a string. Those refuse with a reason,
// because an agent told "no such session" or "ambiguous: 2 matches" retries
// usefully, while one handed `[]` concludes its sibling did nothing and moves
// on believing it.
import { errorText } from '../../shared/error-text';
import { clipCodeUnits } from '../../shared/clip-text';
import { DISPLAY_CAPS, type FeedBlock, type FeedRead } from '../feed/blocks';
import { blocksFrom, sliceTail } from './transcript-blocks';
import { CLAUDE_AI_ID } from '../../shared/ais';
import { cleanSenderName } from '../../shared/sibling-message';
import {
  HISTORY_MAX_LINES,
  HISTORY_TAIL_BYTES,
  readTranscriptHead,
  readTranscriptWindow,
  type TranscriptWindow,
} from '../feed/history';
import {
  buildPackageFrom,
  isCompactSummaryEntry,
  materialFromEntries,
  materialFromFeed,
  PACKAGE_CAPS,
  ownWordsIn,
  promptText,
  renderForReader,
  spokenIn,
  type ContextPackage,
} from './context-package';
// #800's one new dependency, and it adds no transport: `context-drop.ts` is the
// module that already turns ONE package build into the three things §5.5 offers,
// for the drop dialog. The agent-pulled tool wants exactly the same three, so it
// selects from the same builder rather than rendering a fourth view of a package.
//
// NO RUNTIME CYCLE, and it is worth stating because the graph looks like one:
// `context-drop` imports `context-package`, which imports this module — TYPE-ONLY
// (see its comment), which is erased. A value import there would close it.
import { buildContextOffer } from './context-drop';
import {
  CONTEXT_FIDELITIES,
  DEFAULT_FIDELITY,
  isContextFidelity,
  type ContextFidelity,
} from '../../shared/context-drop';
import type { SessionIdentity, SessionStatus, SessionSummary } from '../../shared/sessions';

/**
 * How much rendered output one query may return, in characters.
 *
 * THE CAP IS THE POINT, and it lives here rather than at either call site so
 * both get it. §5.5's whole argument for summaries over raw transcripts is that
 * a full conversation runs 100k+ tokens and would consume the ASKING session's
 * context window — so a bus tool that faithfully returns everything is a bus
 * tool that costs its caller the ability to act on the answer.
 */
export const OUTPUT_CHAR_CAP = 20_000;

/** How much unified diff one query may return, in characters. Same argument. */
export const DIFF_CHAR_CAP = 20_000;

/** Blocks returned when the caller does not say. */
export const DEFAULT_LAST_N = 20;

/** The most blocks any single call may ask for, whatever it passes. */
export const MAX_LAST_N = 200;

/** Marks output cut at the front, so a model knows it holds a fragment. */
export const TRIM_MARKER = '…[earlier output trimmed]';

/**
 * The first transcript window `sessionOutput` reads, in bytes (#772).
 *
 * THE CAPS ABOVE BOUND THE ANSWER; THIS BOUNDS THE WORK. The read used to be
 * `readTranscriptTail`'s default — the whole 4 MB the Feed needs to hydrate
 * 1,000 blocks — to hand back twenty. That path is SYNCHRONOUS on Electron's
 * main thread, so its cost is the user's UI stalling, and #772's probe put a
 * number on it: 12–17 ms per call for any transcript past 4 MB on a fast
 * desktop (i9-13900K), dominated by `JSON.parse`, not the disk. Sixteen calls
 * landing together froze the host's loop for 186 ms in ONE stall.
 *
 * So the read starts here, and when this has not produced the blocks asked for
 * it reads ONCE more, at the old budget (`HISTORY_TAIL_BYTES`). 256 KB answered
 * the default twenty on every real transcript the probe tried, in ~1.2 ms; the
 * worst case is the old read plus this one, about a millisecond more than
 * before #772 and never several times it.
 *
 * TWO READS, NOT A LADDER — and the probe is why. A fixed 256 KB → 1 MB → 4 MB
 * ladder made `lastN: 200` SLOWER than before (13–17 ms → 17–21 ms), paying
 * for every rung on the way up. An estimate from blocks-per-byte seen was
 * better on average and WORSE on the largest real transcript (13 → 29 ms):
 * its older entries were denser than its newest, the estimate undershot, and
 * it took three reads. Only "small, then the old budget" has a worst case you
 * can state.
 *
 * Growing CANNOT change what comes back: derivation is per entry and a tool
 * result only ever attaches to an EARLIER call, so the newest `want` blocks of
 * a window holding at least `want` are the newest `want` of any larger one.
 */
export const OUTPUT_FIRST_WINDOW = 256 * 1024;

/**
 * One session, as a sibling sees it (§5.4 `list_sessions`).
 *
 * DECLARED IN `shared/sessions.ts` since #797 (the composer's `@` popup needs
 * it in the renderer) and re-exported here, TYPE-ONLY, so every main-side
 * import of it from this module is unchanged — and so this adds no runtime
 * import (see `context-package.ts` on why that matters for this module).
 */
export type { SessionSummary } from '../../shared/sessions';

/**
 * Every answer is this or a refusal — never a bare value and never a throw.
 *
 * A discriminated union rather than exceptions because BOTH consumers cross a
 * boundary where a throw becomes something unhelpful: over MCP it is a protocol
 * error the agent cannot read, over IPC it is a rejected promise the renderer
 * turns into a toast. A refusal carries a reason the caller can act on.
 */
export type QueryResult<T> =
  | { ok: true; value: T }
  // `code` is set only where a caller has to tell refusals apart without
  // reading English. `'ambiguous'` is the one the composer needs (#798): it
  // stops a send, where "no session by that name" leaves the `@` as typed.
  | { ok: false; reason: string; code?: 'ambiguous' };

export interface SessionOutput {
  session: SessionSummary;
  /** rendered text, oldest first, capped */
  text: string;
  /** how many blocks actually contributed text */
  blocks: number;
  /**
   * Something was dropped — `lastN`, the character cap, the transcript
   * reader's own line budget, or its byte window stopping short of the start
   * of the file (#772: that last one used to go unreported, so a transcript
   * whose final 4 MB held fewer blocks than asked for came back as complete).
   * It errs toward "something was dropped": the unread bytes might hold only
   * lines that render nothing (metadata, snapshots), and it still says so —
   * the cheap direction to be wrong in, where the other one tells a model it
   * has the whole story.
   *
   * ⚠️ NOT a promise that everything else is whole. `DISPLAY_CAPS` bounds each
   * prose block at 20k chars and each tool result at 4k INSIDE the derivation,
   * and those cuts are invisible here. A 200 KB test failure arrives as its
   * first 4k characters with `truncated` unset by that fact alone. #764 must
   * not promise a model more than this says.
   */
  truncated: boolean;
  /**
   * Nothing could be read, so an empty `text` says nothing about what the
   * session did (issue 2347): its AI is still reopening the conversation, or
   * there is no record of it the app can read, or the read of it failed.
   */
  unreadable?: true;
  /** ...and it can be read in a moment: its AI is still reopening the conversation */
  opening?: true;
  /** the session's AI did not open, and will not by itself: why, in the words its card shows */
  notOpened?: string;
  /** the session sleeps (issue 2377), and there is no conversation file: it can be read once it is awake */
  asleep?: true;
}

/** The Feed of a session with no conversation file, or why there is none to read (`SessionOutput`). */
interface FeedAnswer extends Pick<SessionOutput, 'opening' | 'notOpened' | 'asleep'> {
  feed: FeedRead | null;
}

/**
 * A sibling's handoff, at one chosen fidelity (§5.5 `get_session_context`).
 *
 * `text` is the WHOLE answer — the rendered document, coverage statement and
 * all. The fields beside it are COPIED off the option that was chosen; nothing
 * here recomputes them.
 *
 * ⚠️ `tokens` IS THE CHOSEN OPTION'S ESTIMATE, NOT ALWAYS THE PACKAGE'S — the
 * whole document at `package`, and the SECTION's estimate at `state` and
 * `excerpt` (review measured 14 / 0 / 8 off one build). An earlier version of
 * this comment said "the package's own estimate" flatly, which would send a
 * reader comparing it against `ContextPackage.tokens` and concluding the
 * document had been truncated. Still an estimate, never a count.
 *
 * ⚠️ `tokens` DOES NOT REACH THE AGENT. `renderContext` deliberately prints no
 * size line — the drop dialog needs numbers to choose BETWEEN options, and an
 * agent that has already chosen does not. It is carried for the IPC callers that
 * do compare, and so the bus edge does not have to build a second answer if one
 * ever wants it. `empty` is different and IS read: it is how the answer says
 * "there was nothing at this level" without a reader inferring it from length.
 */
export interface SessionContextAnswer {
  session: SessionSummary;
  /** #766's coverage, carried beside the text that already states it. */
  coverage: ContextPackage['coverage'];
  /** The level that was actually used — the default, when none was asked for. */
  level: ContextFidelity;
  text: string;
  tokens: number;
  empty: boolean;
}

/**
 * What a session was ASKED to do — its opening prompt, and nothing else (#947).
 *
 * The one fact a clean-room dispatch needs from a transcript, and the reason it
 * is a query of its own rather than a field on the package: clean-room is
 * defined by what it WITHHOLDS, so it must not be handed a builder whose whole
 * job is carrying the author's reasoning forward. This answer can only ever be
 * something the user typed — see `SessionQueries.taskStatement`.
 */
export interface SessionTaskStatement {
  session: SessionSummary;
  /**
   * The opening prompt, or `undefined` when there is not one to report.
   *
   * ONE value for two situations, deliberately: a session that has not been
   * asked anything yet, and a head window that could not be read. Both mean "we
   * cannot tell you what this was asked", and the sentence the bundle prints
   * says exactly that — where #766's package distinguishes them, it does so to
   * avoid claiming a session did no WORK, a claim this answer never makes.
   */
  text?: string;
}

export interface SessionDiff {
  session: SessionSummary;
  isRepo: boolean;
  /** unified diff text, capped; empty when the tree is clean or not a repo */
  diff: string;
  truncated: boolean;
}

/** Just enough of `GitService` to be callable with a test double. */
export interface DiffSource {
  diff(folder: string): Promise<{ isRepo: boolean; text: string }>;
}

/**
 * What this module needs, injected.
 *
 * `list` MUST answer for every session a sibling could name. If it is wired to
 * live records only, an unstarted card is invisible and `resolve` refuses it as
 * unknown — which is a defensible answer, but it is a DIFFERENT one from "it
 * exists and has produced nothing", and the consumer's error text depends on
 * which. Wire it deliberately.
 *
 * `transcriptFor` is the HOST's answer, not one derived here — the same rule
 * #432 established for `resume`: the adapter says where conversations live, the
 * host resolves the path, and deriving a second one in here would make one
 * contract into two independent declarations that can disagree. `null` means
 * "this session has no transcript we can read", which is a normal state.
 */
export interface SessionQueryDeps {
  list(): readonly SessionSummary[];
  transcriptFor(sessionId: string): string | null;
  /**
   * The session's Feed, for one `transcriptFor` has no file for (issue 2347).
   * `null` when there is no record of it at all, which is not an empty one.
   * Optional: without it, no file means nothing was said.
   */
  feedOf?(sessionId: string): FeedRead | null;
  git: DiffSource;
  /**
   * The display name of the AI a provider id runs (#1365), from the AI
   * catalog, for the label on that AI's replies in `getOutput`. Optional, and
   * `undefined` for an id nobody can name: the label then stays `Claude`, the
   * pre-#1365 text, rather than a raw provider id.
   */
  aiNameFor?(providerId: string): string | undefined;
  /**
   * Every card, with the live session running under it or `null` (issue
   * 2002). Optional: absent, `listTargets` and `resolveTarget` are `list` and
   * `resolve`. See `listTargets` for who reads it and why the others do not.
   */
  cards?(): readonly CardRow[];
}

/** A card as the bus's send path sees it (issue 2002). */
export interface CardRow {
  cardId: string;
  /** the session running under the card, or `null` when none is */
  liveId: string | null;
  identity: SessionIdentity;
  /** something was said on this card with another AI too (`saidWithOtherAi`, issue 2347) */
  oneAi?: boolean;
}

/**
 * The rows for cards with NO session running under them (issue 2002): a card
 * whose session ended before an app restart, or one suspended in this run.
 *
 * A card bound to a live id the list does not hold is counted as not running
 * too: there is nothing a message could reach but the card.
 *
 * `status: 'done'` with `exited: true`, the same pair a session that exited
 * cleanly in this run carries, so `list_sessions` says one thing about both.
 */
export function cardRowsWithoutSession(
  cards: readonly CardRow[],
  live: readonly SessionSummary[]
): SessionSummary[] {
  const liveIds = new Set(live.map((s) => s.id));
  return cards
    .filter((c) => c.liveId === null || !liveIds.has(c.liveId))
    .map((c) => ({
      id: c.cardId,
      name: c.identity.title,
      folder: c.identity.folder,
      providerId: c.identity.providerId,
      status: 'done' as const,
      exited: true,
      suspended: true as const,
      ...(c.identity.accentColor === undefined ? {} : { accentColor: c.identity.accentColor }),
    }));
}

/**
 * The label on a session's replies in text another session reads (#1365).
 * Claude's stay `Claude:` byte-for-byte, as do those of an AI with no name to
 * give; any other AI's carry its own name, so a Codex reply handed to a
 * sibling is not attributed to Claude. Flattened like every name that lands
 * inside a prompt (`cleanSenderName`).
 */
export function assistantLabelFor(providerId: string, name: string | undefined): string {
  if (providerId === CLAUDE_AI_ID) return 'Claude';
  const flat = name ? cleanSenderName(name).trim() : '';
  return flat && flat !== '(unnamed)' ? flat : 'Claude';
}

/**
 * How much of a transcript's TAIL a context package reads (#766).
 *
 * Measured rather than chosen — the table is on `SessionQueries.sessionContext`,
 * which is also where the argument for reading two windows lives.
 */
export const PACKAGE_TAIL_BYTES = 2 * 1024 * 1024;

/**
 * How much of a transcript's HEAD is read to find the opening prompt (#766).
 *
 * 128 KB, against a first user line that starts at byte 278 in this repo's real
 * fixture and costs 0.7 ms to reach. The headroom is not for a longer prompt but
 * for what can precede one: a conversation that opens with a pasted screenshot
 * or a dropped PDF carries that attachment as base64 on a line of its own, and
 * a budget sized to the prompt would land inside it and find nothing.
 */
export const PACKAGE_HEAD_BYTES = 128 * 1024;

/**
 * The conversation's opening prompt, read from the START of the file (#766).
 *
 * Derives blocks rather than picking the first `user` line out of the JSONL,
 * because "the first line that is a prompt" and "the first line whose type is
 * user" are not the same line: `isMeta` system lines, `<local-command-*>`
 * plumbing and `tool_result` carriers all arrive as `type: 'user'`, and the CLI
 * writes several of them before a real conversation starts. `deriveIntents`
 * already knows which is which, and having it decide here is the difference
 * between a goal section that reads like a task and one that opens with a
 * caveat preamble.
 *
 * `undefined` when the head window held no prompt at all — a normal state for a
 * session that has not been asked anything, and one the package renders as its
 * own sentence rather than as a blank heading.
 */
export function firstPrompt(file: string): string | undefined {
  const head = readTranscriptHead(file, PACKAGE_HEAD_BYTES);
  // ⚠️ COMPACTION SUMMARIES ARE DROPPED BEFORE DERIVATION (#947). The CLI writes
  // one as an ordinary non-meta, non-sidechain `type: 'user'` line, so every
  // filter `promptText` applies lets it through — and it is MODEL-WRITTEN PROSE
  // summarising the author's whole conversation. Returned as "the opening
  // prompt" it is wrong twice over: the package prints it under **Goal**, and
  // #947's clean-room bundle prints it under **What it was asked to do**, which
  // makes it the author's reasoning arriving inside the one document whose
  // entire purpose is to withhold it.
  //
  // FILTERED HERE, AT THE READ, rather than inside `promptText`: the predicate
  // takes a derived block and the flag lives on the entry, and pushing it into
  // the derivation would decide the question for the FEED as well — where the
  // right answer is the opposite one, because a user watching their own session
  // should see that a compaction happened.
  const entries = head.entries.filter((e) => !isCompactSummaryEntry(e));
  for (const block of blocksFrom(entries, PACKAGE_CAPS)) {
    // `promptText`, SHARED with the package's own `userTexts`, and shared
    // because this loop used to be a second copy of that rule that disagreed
    // with it about attachment-only turns — so a session opening with a pasted
    // screenshot had its SECOND prompt returned here and printed as the goal.
    // It also carries the subagent guard: a `Task` brief lands in this file as
    // a sidechain `user` line and can precede the human's own.
    const text = promptText(block);
    if (text !== undefined) return text;
  }
  return undefined;
}

/**
 * A rejected `detail_level`, rendered short enough to sit inside a sentence.
 *
 * The value is JSON a language model wrote, so it is not necessarily a string
 * and not necessarily small. A type name for a non-string is more use to the
 * caller than `[object Object]`, and 40 characters is enough to show a
 * misspelling — which is the mistake this refusal actually exists for.
 */
function describeLevel(v: unknown): string {
  if (typeof v === 'string') return JSON.stringify(v.length > 40 ? clipCodeUnits(v, 40) + '…' : v);
  // `typeof {}` and `typeof []` are both `object`, and "(a object)" is our own
  // grammar mistake sitting in front of a language model. Cheap to get right.
  const kind = v === null ? 'null' : typeof v;
  return `(${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind})`;
}

/** What `feedOf` asks of the app: the two owners of a Feed, and which one a session has. */
export interface FeedOwners {
  transportOf(sessionId: string): string | undefined;
  stream: { read(sessionId: string): FeedRead };
  terminal: { blocks(sessionId: string): FeedBlock[] };
  /** does the AI of this session write its conversations to files we can read? */
  keepsFiles(sessionId: string): boolean;
}

/**
 * `SessionQueryDeps.feedOf` over the app's two Feeds, by the transport rule
 * every reader of blocks has. A Terminal session's blocks come out of its file,
 * so for an AI that writes none there is no record: `null`, not "nothing yet".
 */
export function feedOf(sessionId: string, from: FeedOwners): FeedRead | null {
  const transport = from.transportOf(sessionId);
  if (transport === undefined) return null;
  if (transport === 'stream') return from.stream.read(sessionId);
  return from.keepsFiles(sessionId) ? { blocks: from.terminal.blocks(sessionId) } : null;
}

/** Run an injected dependency, treating a throw as its empty answer (P6). */
function attempt<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/** The slice of `SessionManager` the bus wiring reads. */
export interface SummarySource {
  list(): { id: string; identity: SessionIdentity; status: SessionStatus; exitCode: number | null }[];
}

/**
 * Live session records → the summaries a sibling can address (#763).
 *
 * EXTRACTED FROM `main/index.ts` BECAUSE THAT FILE HAS NO TESTS. Review of #763
 * pointed out that every mutation of this mapping survived the suite — swapping
 * `folder` for `providerId`, hardcoding a status, returning `[]` — because the
 * only copy of it lived inside a 2,000-line bootstrap nothing unit-tests. It is
 * the one place the live-session id space and the card's display name meet, so
 * it is exactly the wrong thing to leave unpinned.
 *
 * ⚠️ **INCLUDES EXITED SESSIONS, and that is deliberate.** A self-exited session
 * KEEPS its record until the reap (#187), so it appears here with
 * `status: 'exited'`. An earlier comment claimed this list was "live sessions"
 * in the sense of "running", which review correctly called out as not what the
 * wiring delivers. Listing them is the honest answer — "what did the session I
 * was watching finish doing?" is a real question, and #764's read tools can
 * still answer it from the transcript. What a consumer must NOT do is assume a
 * row here can receive anything: #765's `send_to_session` needs a running
 * session and checks `exited` rather than trusting membership. (This comment
 * used to say "check `status`", and #765 found that wrong too: a clean exit is
 * `status: 'done'`, indistinguishable from a finished turn. See `exited`.)
 *
 * What it excludes is CARDS. A suspended card has no live id at all, and the
 * bus addresses sessions by live id (`callerId` is one, the token map is keyed
 * by one). Merging the two id spaces would hand a model one namespace that
 * silently contains two. (`SessionQueries.listTargets` does add card rows for
 * `list_sessions` since issue 2002 — not silently: each is marked `suspended`,
 * and only the send path resolves one.)
 */
export function summariesFrom(manager: SummarySource): SessionSummary[] {
  return manager.list().map((r) => ({
    id: r.id,
    // The card's title — what the rail shows and what a user would type after
    // `@`. Carried on `SessionIdentity`, so this needs no reverse lookup
    // through the live↔card binding, which lives inside `sessions/ipc.ts`.
    name: r.identity.title,
    folder: r.identity.folder,
    providerId: r.identity.providerId,
    status: r.status,
    exited: r.exitCode !== null,
    // Copied straight through, still optional (#797): absent stays absent, and
    // the row that paints it resolves the backstop (`?? 'var(--faint)'`), like
    // every other surface that paints a session. See `SessionSummary.accentColor`.
    ...(r.identity.accentColor === undefined ? {} : { accentColor: r.identity.accentColor }),
  }));
}

export class SessionQueries {
  constructor(private readonly deps: SessionQueryDeps) {}

  /** Every session a sibling could address (§5.4 `list_sessions`). */
  listSessions(): QueryResult<SessionSummary[]> {
    // A union like every other answer, so a consumer has ONE handling shape
    // rather than a discriminant check for two methods and a try/catch for the
    // third.
    const list = attempt(() => this.deps.list(), null);
    if (!list) return { ok: false, reason: 'the session list is unavailable' };
    return { ok: true, value: [...list] };
  }

  /**
   * Resolve `@name` — or an id — to exactly one session.
   *
   * REFUSES AN AMBIGUOUS NAME rather than picking. Two cards can carry the same
   * title (two checkouts of one repo is the ordinary way to get there), and
   * silently handing back the wrong sibling's transcript is a wrong answer
   * delivered with total confidence. Ids are matched first and exactly, so an
   * unambiguous caller always has a way through.
   */
  resolve(ref: string): QueryResult<SessionSummary> {
    // A TYPE GUARD, not a formality. Both consumers cross a boundary where
    // types are not enforced — MCP tool arguments are JSON a model wrote, IPC
    // arguments come from the renderer — so `ref` really can be a number, null,
    // or an object, and `.trim()` on one throws straight out of the module past
    // the never-throw contract three lines of header promise.
    if (typeof ref !== 'string') {
      return { ok: false, reason: 'session reference must be a string' };
    }
    const needle = ref.trim().replace(/^@/, '').trim();
    if (!needle) return { ok: false, reason: 'no session named' };
    const all = attempt(() => this.deps.list(), null);
    if (!all) return { ok: false, reason: 'the session list is unavailable' };

    const byId = all.find((s) => s.id === needle);
    if (byId) return { ok: true, value: byId };

    const found = this.byName(all, needle);
    if (found.ok || found.code === 'ambiguous') return found;
    // A CARD WITH NO SESSION RUNNING (issue 2002). `list_sessions` names it, so
    // "no session named" would contradict the list the caller just read. Still
    // a refusal: there is no live session here to read from, and these readers
    // (output, diff, context, `@` mentions, dispatch, start and close) are
    // about one. Only `resolveTarget` hands a card row back.
    const ended = this.endedCards(all);
    const named = this.byName(ended, needle);
    if (ended.some((s) => s.id === needle) || named.ok || named.code === 'ambiguous') {
      return {
        ok: false,
        // NEUTRAL on purpose: start, close and dispatch read this too, and
        // a sentence about messages would not apply to them.
        reason: `"${needle}" is not running — it has ended, and the user would have to open it again first.`,
      };
    }
    return found;
  }

  /**
   * The session list the bus's `list_sessions` answers (issue 2002): every
   * live session, then one row per card with NO session running under it
   * (`cardRowsWithoutSession`), addressed by the card's own id.
   *
   * A SEPARATE METHOD, NOT `listSessions`, because that one has readers this
   * must not reach: the blackboard and "who is already running in this
   * folder" (`StartedSessions`) are about running sessions, and a card row
   * there would be a session that is not one. The card rows exist so a
   * message has somewhere to wait, which is `send_to_session`'s business.
   */
  listTargets(): QueryResult<SessionSummary[]> {
    const live = this.listSessions();
    if (!live.ok) return live;
    return { ok: true, value: [...live.value, ...this.endedCards(live.value)] };
  }

  /**
   * `send_to_session`'s resolver (issue 2002): `resolve`, over `listTargets`.
   *
   * Ids first and exactly: a live id; then a CARD id, which is the stable one
   * a card keeps across restarts — the session running under it when there is
   * one, else the card's row. Then the name, across live sessions AND card
   * rows together, so a live "api" and an ended card "api" are ambiguous
   * rather than one of them being picked.
   */
  resolveTarget(ref: string): QueryResult<SessionSummary> {
    if (!this.deps.cards) return this.resolve(ref);
    if (typeof ref !== 'string') return { ok: false, reason: 'session reference must be a string' };
    const needle = ref.trim().replace(/^@/, '').trim();
    if (!needle) return { ok: false, reason: 'no session named' };
    const live = attempt(() => this.deps.list(), null);
    if (!live) return { ok: false, reason: 'the session list is unavailable' };

    const byId = live.find((s) => s.id === needle);
    if (byId) return { ok: true, value: byId };
    const cards = attempt(() => this.deps.cards?.() ?? [], [] as readonly CardRow[]);
    const card = cards.find((c) => c.cardId === needle);
    if (card) {
      const running = card.liveId === null ? undefined : live.find((s) => s.id === card.liveId);
      if (running) return { ok: true, value: running };
      const [row] = attempt(() => cardRowsWithoutSession([card], live), []);
      if (row) return { ok: true, value: row };
    }
    return this.byName([...live, ...attempt(() => cardRowsWithoutSession(cards, live), [])], needle);
  }

  /** Card rows with no session running, or none if the card list fails (P6). */
  private endedCards(live: readonly SessionSummary[]): SessionSummary[] {
    const cards = attempt(() => this.deps.cards?.() ?? [], [] as readonly CardRow[]);
    return attempt(() => cardRowsWithoutSession(cards, live), []);
  }

  /**
   * The name half of `resolve`: exact, then case-insensitive; one match or a
   * refusal. AMBIGUOUS IS REFUSED rather than picked — see `resolve`. The
   * "running sessions" a miss names are the LIVE ones only, so a card row in
   * `all` is never described as running.
   */
  private byName(all: readonly SessionSummary[], needle: string): QueryResult<SessionSummary> {
    const exact = all.filter((s) => s.name === needle);
    const matches =
      exact.length > 0
        ? exact
        : all.filter((s) => s.name.toLowerCase() === needle.toLowerCase());

    if (matches.length === 1) return { ok: true, value: matches[0] };
    if (matches.length === 0) {
      const known = all
        .filter((s) => s.suspended !== true)
        .map((s) => s.name)
        .join(', ');
      return {
        ok: false,
        reason: known
          ? `no session named "${needle}" — running sessions: ${known}`
          : `no session named "${needle}" — no sessions are running`,
      };
    }
    return {
      ok: false,
      code: 'ambiguous',
      // The FOLDER is in here because the documented way to reach this state is
      // two checkouts of one repo, where it is the only human-meaningful
      // difference between the candidates.
      reason: `"${needle}" is ambiguous — ${matches.length} sessions share that name: ${matches
        .map((s) => `${s.name} (${s.id}, ${s.folder})`)
        .join('; ')}. Use the session id.`,
    };
  }

  /**
   * The Feed of a session with no conversation file (issue 2347), or `null`
   * when nothing can be read from it: no record, a read that failed, or an
   * engine that was to send the conversation again and has not yet, or never
   * will because it did not open. The blocks so far would pass a part off as
   * the whole.
   *
   * ...and of one that SLEEPS (issue 2377): its Feed went with its process.
   */
  private feedFor({ id: sessionId, asleep }: SessionSummary): FeedAnswer {
    if (asleep) return { feed: null, asleep };
    if (!this.deps.feedOf) return { feed: { blocks: [] } };
    const feed = attempt(() => this.deps.feedOf?.(sessionId) ?? null, null);
    const missing = feed?.earlier === 'opening' || feed?.earlier === 'unopened';
    return {
      feed: missing ? null : feed,
      ...(feed?.earlier === 'opening' ? { opening: true as const } : {}),
      ...(feed?.notOpened !== undefined ? { notOpened: feed.notOpened } : {}),
    };
  }

  /** Is the conversation the session is in only one of the card's (issue 2347)? */
  private oneAi(sessionId: string): boolean {
    return attempt(() => this.deps.cards?.().some((c) => c.liveId === sessionId && c.oneAi === true) ?? false, false);
  }

  /** The name another session reads this one's replies under. */
  private labelOf(session: SessionSummary): string {
    return assistantLabelFor(session.providerId, attempt(() => this.deps.aiNameFor?.(session.providerId), undefined));
  }

  /**
   * A sibling's recent output as text (§5.4 `get_session_output`).
   *
   * An empty answer means the session has produced nothing readable yet — a
   * card that has not started, or whose CLI has not written a transcript. That
   * is a normal state and answers `ok` with empty text, NOT a refusal: only a
   * bad reference refuses.
   */
  sessionOutput(
    ref: string,
    lastN?: number,
    opts: {
      /**
       * Each tool call as ONE line — its name and target — WITHOUT what it
       * printed (#1092). For a reader that wants what was SAID: a tool result
       * is up to 4k characters of something it can usually read for itself,
       * and five of them fill the whole answer. `get_session_output` leaves
       * this off, because an agent asking for output wants the output.
       */
      compactTools?: boolean;
    } = {}
  ): QueryResult<SessionOutput> {
    const found = this.resolve(ref);
    if (!found.ok) return found;
    const session = found.value;

    // Says what it means, rather than leaning on `||` to catch both 0 and NaN —
    // which it did, but asymmetrically (0 became the default, -1 became 1).
    // A caller asking for a million blocks gets `MAX_LAST_N`, not a refusal:
    // clamping keeps a clumsy agent working instead of teaching it to retry.
    const n = Number(lastN);
    const want =
      Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), MAX_LAST_N) : DEFAULT_LAST_N;

    const file = attempt(() => this.deps.transcriptFor(session.id), null);
    if (!file) {
      const { feed, ...state } = this.feedFor(session);
      if (!feed) return { ok: true, value: { session, text: '', blocks: 0, truncated: true, unreadable: true, ...state } };
      const { cut, sinceStart } = materialFromFeed(feed);
      return {
        ok: true,
        value: { ...this.outputOf(session, spokenIn(feed.blocks), want, cut || sinceStart, opts.compactTools), ...state },
      };
    }
    // Small window first; see `OUTPUT_FIRST_WINDOW` for why, and why only one
    // more read.
    const readAt = (bytes: number): TranscriptWindow =>
      attempt(() => readTranscriptWindow(file, bytes), { entries: [], cut: false, read: false });
    let read = readAt(OUTPUT_FIRST_WINDOW);
    let all = blocksFrom(read.entries, DISPLAY_CAPS);
    // Short of blocks, with more of the file behind the window — and not
    // because the LINE budget cut, which a bigger byte window cannot lift.
    if (all.length < want && read.cut && read.entries.length < HISTORY_MAX_LINES) {
      read = readAt(HISTORY_TAIL_BYTES);
      all = blocksFrom(read.entries, DISPLAY_CAPS);
    }
    // THE SAME LIE #766 FOUND ONE LAYER UP, fixed here while the signal is in
    // hand. `transcriptFor` named a file and the read of it failed — gone since
    // the path was resolved, locked, a share that dropped — and every other
    // field then says the sibling has produced nothing. A model told `{text:
    // '', truncated: false}` concludes its sibling did nothing and acts on it.
    // `read` is `true` for a file that is genuinely empty, so a brand-new
    // session still answers honestly empty.
    const missed = read.cut || read.entries.length >= HISTORY_MAX_LINES || !read.read;
    const value = this.outputOf(session, all, want, missed, opts.compactTools);
    return { ok: true, value: read.read ? value : { ...value, unreadable: true } };
  }

  /** The newest `want` blocks as text. `missed`: there is something before `all` that is not in it. */
  private outputOf(
    session: SessionSummary,
    all: readonly FeedBlock[],
    want: number,
    missed: boolean,
    compactTools = false
  ): SessionOutput {
    const taken = all.slice(-want);
    const shown = compactTools
      ? taken.map((b) => (b.kind === 'tool' && b.tool ? { ...b, tool: { ...b.tool, out: undefined } } : b))
      : taken;
    const label = this.labelOf(session);
    const pieces = shown.map((b) => renderForReader(b, label)).filter((s) => s !== '');
    const rendered = pieces.join('\n\n');

    // CUT FROM THE FRONT, keeping the NEWEST text. `taken` selects the newest
    // window and then this used to `slice(0, CAP)` it, which handed back the
    // START of that window — the exact opposite of "what is my sibling doing
    // now", and reachable on the default path (five 4k tool results inside 20
    // blocks). The marker is in-band so the model knows it holds a fragment.
    const overflow = rendered.length > OUTPUT_CHAR_CAP;
    const text = overflow
      ? TRIM_MARKER + '\n\n' + sliceTail(rendered, OUTPUT_CHAR_CAP - TRIM_MARKER.length - 2)
      : rendered;

    return {
      session,
      text,
      // What actually contributed text — a block that renders to nothing is
      // not output, and counting it produces `{blocks: 20, text: ''}`.
      blocks: pieces.length,
      truncated: taken.length < all.length || overflow || missed,
    };
  }

  /**
   * A sibling's work as a Level-2 handoff package (§5.5, #766).
   *
   * ── TWO WINDOWS, BECAUSE THE GOAL IS AT THE WRONG END OF THE FILE ────────
   *
   * Every other read in this file wants the newest lines. A handoff wants one
   * thing that is at the very START of the conversation — the task statement —
   * and on any session worth handing off that line is megabytes behind the
   * tail. Reading only the tail would report whatever the user happened to say
   * four hundred turns in AS THE GOAL, and nothing about the answer would look
   * wrong.
   *
   * So: the tail, always. Then, only when the tail did not reach byte 0, a
   * small head read — and **only the opening prompt is taken from it**.
   *
   * That rule is half of what makes the two windows safe to combine without
   * knowing whether they overlap; it stops a file or a tool call being counted
   * twice. The other half is in `buildContextPackage`, which decides whether a
   * prompt is "later" by comparing it to the goal TEXT rather than by asking
   * which window the goal came from — because a transcript sized just past the
   * tail budget has a tail that is cut and that still contains the file's first
   * line, so the two windows really can both hold the opening prompt.
   *
   * And when the head read finds no prompt at all — 128 KB of a conversation
   * that opens with a pasted screenshot is all base64 — the package reports the
   * goal as unknown rather than falling back to the tail's oldest prompt. That
   * fallback is the original defect wearing a disguise.
   *
   * ── THE BUDGETS ARE MEASURED, NOT GUESSED (#772's standing lesson) ───────
   *
   * Against this repo's 7.37 MB transcript fixture on an i9-13900K:
   *
   * | tail budget | ms   | entries | files seen | newest todo list found |
   * |-------------|------|---------|------------|------------------------|
   * | 256 KB      |  1.2 |     179 |          7 | no                     |
   * | 512 KB      |  1.8 |     306 |          8 | no                     |
   * | 1 MB        |  4.8 |     510 |         17 | no                     |
   * | **2 MB**    | 11.7 |    1113 |         37 | **yes**                |
   * | 4 MB        | 14.0 |    2282 |         53 | yes                    |
   *
   * 2 MB is the first budget that reaches this session's most recent
   * `TodoWrite`, and the plan is a whole SECTION of the package — a handoff
   * that reports "this session kept no todo list" about a session that kept one
   * is the kind of confident wrong answer §5.5's honesty rule exists to stop.
   * The head read costs 0.7 ms and finds an opening prompt that sits at byte
   * 278 with room to spare for one preceded by a large pasted attachment.
   *
   * THE WHOLE CALL, not just the read, measures **9–11 ms median** across runs
   * on that fixture (8.0–12.7 over seven-run batches) — derivation adds almost
   * nothing on top of the parse, which is worth knowing because
   * `PACKAGE_CAPS.detail` was the obvious suspect. The package it produces
   * estimates **~3,100 tokens** out of a 7.37 MB conversation, which is §5.5's
   * entire argument for a handoff over a transcript, stated as a number.
   *
   * NO LADDER, deliberately: #772 measured a 256 KB → 1 MB → 4 MB growth
   * sequence and found it paid for every rung on the way up, making the large
   * answer SLOWER than a single large read. This is one flat read, and the
   * second one happens only for the goal.
   *
   * ⚠️ 11.7 ms is a synchronous cost on Electron's main thread, and #772's
   * measurements are why that sentence is here rather than in a commit message:
   * sixteen 12 ms reads landing in one poll phase froze the host for 184 ms in a
   * single block. A package is generated by a deliberate gesture — a user
   * dragging a context chip, or one agent asking once — so this is not that
   * shape of traffic. Any caller that could make it that shape belongs behind
   * the bus's per-endpoint in-flight bound, which is where #E11-11 will put it.
   */
  sessionContext(ref: string): QueryResult<ContextPackage> {
    const found = this.resolve(ref);
    if (!found.ok) return found;
    const session = found.value;

    // `undefined` for a THROW, `null` for "this session has no transcript", and
    // the two must not collapse: `attempt(…, null)` mapped a throw onto the
    // no-transcript branch, which returns `coverage: 'whole'` — so a dependency
    // that blew up produced a document saying the session had done nothing, over
    // the claim that this covered all of it. Defensive today (`transcriptFor` is
    // a Map lookup) and the `attempt` wrapper exists precisely because someone
    // thought it might not stay one.
    let file: string | null | undefined;
    try {
      file = this.deps.transcriptFor(session.id);
    } catch {
      file = undefined;
    }
    if (!file) {
      // NO FILE: the Feed is the record, when there is one (issue 2347). A
      // session that has said nothing yet STILL GETS A PACKAGE, empty but
      // whole — a card that has just started is a normal state, not an error.
      const { feed, notOpened, asleep }: FeedAnswer = file === undefined ? { feed: null } : this.feedFor(session);
      const about = { session, assistantLabel: this.labelOf(session), oneAi: this.oneAi(session.id), notOpened, asleep };
      return {
        ok: true,
        value: buildPackageFrom(
          feed
            ? { ...about, ...materialFromFeed(feed) }
            : { ...about, ...materialFromFeed({ blocks: [] }), unreadable: true }
        ),
      };
    }

    const tail = attempt(() => readTranscriptWindow(file, PACKAGE_TAIL_BYTES), {
      entries: [],
      cut: false,
      read: false,
    });
    // The head read is skipped entirely when the tail already reached byte 0:
    // the first prompt is then in `entries` and `buildContextPackage` takes it
    // from there.
    const goalFromHead = tail.cut ? attempt(() => firstPrompt(file), undefined) : undefined;
    // The BYTE window is one of two ways to miss history and the line
    // budget is the other, so both feed the package's coverage claim.
    const cut = tail.cut || tail.entries.length >= HISTORY_MAX_LINES;
    const ownFromHead = cut
      ? attempt(() => ownWordsIn(readTranscriptHead(file, PACKAGE_HEAD_BYTES).entries), undefined)
      : undefined;

    return {
      ok: true,
      value: buildPackageFrom({
        session,
        material: materialFromEntries(tail.entries),
        assistantLabel: this.labelOf(session),
        oneAi: this.oneAi(session.id),
        goalFromHead,
        ownFromHead,
        cut,
        // A THIRD way, and the one that used to be invisible: the session HAS a
        // transcript (`transcriptFor` named one) and the read of it failed. An
        // unread file and an empty one are the same `entries: []` here, so
        // without `read` the package reported "this covers the whole
        // conversation" over a document asserting the session had done nothing.
        unreadable: !tail.read,
      }),
    };
  }

  /**
   * A sibling's handoff at a chosen fidelity (#800, §5.5's agent-pulled variant).
   *
   * THIN BY CONSTRUCTION, and the thinness is the requirement rather than the
   * taste: `sessionContext` above builds the package and `buildContextOffer`
   * already renders the three fidelities §5.5 names, so this method selects. It
   * reads nothing, caps nothing and estimates nothing — every number it returns
   * is a field copied off the option it chose.
   *
   * ── WHY THE LEVEL IS CHECKED BEFORE THE SESSION IS RESOLVED ───────────────
   *
   * Every other refusal in this file resolves first, because `ref` is the
   * argument most likely to be wrong. This one goes the other way round, for a
   * reason that is about cost rather than about ordering taste: the level is a
   * free local comparison against three words, and resolving first would read up
   * to 2 MB of transcript, on Electron's main thread, to answer a call that
   * cannot succeed whatever the file says. An agent that got BOTH arguments
   * wrong pays one extra round trip either way.
   *
   * ── THE VOCABULARY IS NOT DECLARED HERE ───────────────────────────────────
   *
   * It is `CONTEXT_FIDELITIES`, which the drop dialog (#799) already speaks. The
   * agent-pulled and user-dragged variants are the same three choices over the
   * same package, so they read one constant — a second list for the agent would
   * be a second declaration of one contract, and the day either moved, a tool
   * would start refusing a level the dialog still offered.
   */
  sessionContextFor(ref: string, level?: unknown): QueryResult<SessionContextAnswer> {
    // ABSENT TAKES THE DEFAULT; PRESENT-BUT-WRONG IS REFUSED. Not the same
    // thing, and collapsing them is the silent fallback the done-when forbids:
    // an agent that asked for "full" and was handed the default would be told
    // nothing, and would go on believing "full" is a level this tool has.
    const chosen = level === undefined ? DEFAULT_FIDELITY : level;
    if (!isContextFidelity(chosen)) {
      return {
        ok: false,
        // The bad value is ECHOED BACK BOUNDED. It is JSON a model composed, so
        // it can be an object or a 10 KB string, and a reason that pasted one
        // whole would be a refusal the agent has to scroll. A misspelling is
        // the case worth showing, and 40 characters shows it.
        reason:
          `unknown detail level ${describeLevel(chosen)} — valid levels are ` +
          `${CONTEXT_FIDELITIES.join(', ')} (leave it out for "${DEFAULT_FIDELITY}")`,
      };
    }
    const built = this.sessionContext(ref);
    if (!built.ok) return built;
    const pkg = built.value;
    const option = buildContextOffer(pkg).options.find((o) => o.id === chosen);
    if (!option) {
      // Unreachable: `buildContextOffer` maps over `CONTEXT_FIDELITIES` and is
      // total over it by construction, which is the same property the `Exclude`
      // in its `SECTION_FOR` key type exists to keep. Kept because the reachable
      // version of this is a fourth fidelity added there and not handled, and
      // saying so beats handing back another level's document.
      return { ok: false, reason: `switchboard could not build the "${chosen}" handoff` };
    }
    return {
      ok: true,
      value: {
        session: pkg.session,
        coverage: pkg.coverage,
        level: chosen,
        text: option.text,
        tokens: option.tokens,
        empty: option.empty,
      },
    };
  }

  /**
   * The conversation's opening prompt — the task statement (#947, §5.15).
   *
   * A METHOD RATHER THAN A SECOND EXTRACTOR, which is the only decision in it.
   * `firstPrompt` below already reads this fact from the head window for #766's
   * package, and "what was this session asked to do" is precisely the kind of
   * question that grows two answers that drift — this module's header names that
   * as the reason it exists at all. Clean-room dispatch reads it here; the
   * package reads it inline; both are the same window and the same predicate.
   *
   * ⚠️ IT CAN ONLY EVER RETURN WHAT THE USER TYPED, and that takes TWO filters,
   * not one. `promptText` rejects assistant blocks, sidechain (subagent) turns
   * and `<local-command-*>` plumbing. It does NOT reject a **compaction
   * summary** — model-written prose the CLI writes onto an ordinary
   * non-meta, non-sidechain `user` line — so `firstPrompt` drops those at the
   * entry level before derivation; see `isCompactSummaryEntry`, and note that
   * this repo's own fixture contains one 14,452 characters long.
   *
   * That guarantee is load-bearing for the clean-room bundle, which is defined
   * by withholding exactly this, so it is asserted in `dispatch-context.test.ts`
   * against a transcript that opens with a compaction summary — rather than left
   * as a property of the call chain.
   *
   * Fail-open like every other read here: a session with no transcript, and one
   * whose head window will not read, both answer with no text rather than
   * refusing. A bad session REFERENCE still refuses — see the header.
   */
  taskStatement(ref: string): QueryResult<SessionTaskStatement> {
    const found = this.resolve(ref);
    if (!found.ok) return found;
    const session = found.value;
    const file = attempt(() => this.deps.transcriptFor(session.id), null);
    const text = attempt(() => (file ? firstPrompt(file) : this.firstPromptInFeed(session)), undefined);
    return { ok: true, value: text === undefined ? { session } : { session, text } };
  }

  /** `firstPrompt` for a session with no file. Only of a Feed that has the conversation's start (issue 2347). */
  private firstPromptInFeed(session: SessionSummary): string | undefined {
    const { feed } = this.feedFor(session);
    if (!feed) return undefined;
    const { material, cut, sinceStart } = materialFromFeed(feed);
    if (cut || sinceStart || material.compacted) return undefined;
    return material.blocks.map(promptText).find((text) => text !== undefined);
  }

  /**
   * A sibling's uncommitted changes as a unified diff (§5.4 `get_session_diff`).
   *
   * Text, because the consumer is a language model. `GitService.fileVersions`
   * exists for Monaco and returns two whole file contents, which is the wrong
   * shape and the wrong size for this.
   */
  async sessionDiff(ref: string): Promise<QueryResult<SessionDiff>> {
    const found = this.resolve(ref);
    if (!found.ok) return found;
    const session = found.value;
    let got: { isRepo: boolean; text: string };
    try {
      got = await this.deps.git.diff(session.folder);
    } catch (err) {
      // A REFUSAL, not `{isRepo:false}`. Reporting a crashed git as "not a
      // repository" is the same confident lie the ambiguity refusal exists to
      // avoid: the caller would conclude there is nothing to see.
      //
      // `.message`, not `errorText(err)` (#785 review): these are written as
      // sentences for a reader now — "could not read the diff: Error: that
      // folder no longer exists" put a stack-trace word in the middle of one.
      const why = err instanceof Error ? err.message : errorText(err);
      return { ok: false, reason: `could not read the diff: ${why}` };
    }
    const overflow = got.text.length > DIFF_CHAR_CAP;
    // Cut at a line boundary: a diff sliced mid-hunk still LOOKS like a valid
    // patch, which is worse than one that is visibly incomplete.
    let diff = clipCodeUnits(got.text, DIFF_CHAR_CAP);
    if (overflow) {
      const nl = diff.lastIndexOf('\n');
      diff = (nl > 0 ? diff.slice(0, nl) : diff) + '\n… [diff truncated]';
    }
    return { ok: true, value: { session, isRepo: got.isRepo, diff, truncated: overflow } };
  }
}

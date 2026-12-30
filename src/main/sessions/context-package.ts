// The Level-2 context package (P2-E11-09, §5.5) — built by reading, not by asking.
//
// WHAT §5.5 ASKS FOR: a structured handoff — goal, decisions, files touched,
// current state, key snippets — that gets injected into another session under a
// `Context from "A" (session)` header, so B can pick up A's work without B's
// user copying
// anything across. (§5.5 said `@A`; #832 took the `@` out — see `renderPackage`.)
//
// ── WHY THE MECHANICAL VARIANT IS THE ONE BUILT FIRST ───────────────────────
//
// §5.5 lists three generators and calls this one the fallback: (a) mechanical
// extraction from the JSONL, (b) a headless `claude -p` pass, (c) ask A's own
// agent. It is built first for two reasons that outlive the ordering.
//
//   1. THE CANONICAL TRIGGER IS THE RATE-LIMIT CASE — "my five-hour window
//      drained mid-task, hand this off" — and that is precisely the moment both
//      of the other two generators are unavailable. The fallback is the only
//      rung that is there when the ladder is actually needed.
//   2. IT IS THE ONLY VARIANT THAT CAN BE TESTED. The same transcript produces
//      the same package, byte for byte, for ever; an LLM-written one is a
//      different document every time and "is it correct" stops being a question
//      a suite can answer.
//
// And a third, from #760's findings note: a headless `claude -p` probe run in a
// temp cwd with `--permission-mode bypassPermissions` went and enumerated the
// machine's other live sessions, read the user's transcripts, and sent messages
// to six sessions across four unrelated projects. A CWD IS NOT A SANDBOX. This
// module sidesteps that entirely by invoking nothing — see `NO MODEL RUNS HERE`
// below, which is asserted rather than promised.
//
// ── WHAT IT WILL AND WILL NOT CLAIM ─────────────────────────────────────────
//
// Four of §5.5's five sections are honestly mechanical: the task statement, the
// todo/plan state, the files touched, and the recent activity are all facts
// sitting in the file. **"Decisions" is not.** Recovering "we decided to use a
// named pipe because HTTP would re-admit the localhost class" from prose is the
// job of a language model, and a mechanical extractor that emitted a section
// titled "Decisions" would be putting a confident label on the nearest thing it
// could find. So the nearest thing it can find ships under its own name — the
// user's own later instructions, which is where a course correction is actually
// recorded — and §5.5's honesty rule ("a briefed continuation, never a
// resumption") is applied to the package's own headings, not just to the UI.
//
// ── NO MODEL RUNS HERE, AND THAT IS A TESTED PROPERTY ───────────────────────
//
// The done-when is "no LLM is invoked on the default path. Assert it." This
// module therefore takes no dependency that could invoke one: it is a pure
// function of entries in and text out, it spawns nothing, it opens no socket,
// and `context-package.test.ts` asserts all of that against the source text the
// way `queries.test.ts` asserts transport-freedom. A summarizer that quietly
// spent the user's subscription tokens on chrome is the P7 violation §5.11
// already refused once.
//
// ── BYTE-STABILITY IS A CONSTRAINT ON THE CODE, NOT JUST A TEST ─────────────
//
// "The same transcript yields the same package" rules out more than it sounds
// like. No `Date.now()` (a generated-at stamp would break it on the second
// run), no `Math.random()`, no iteration over a plain object's keys or a `Set`
// where insertion order is not the intended order, and — the one that is easy
// to miss — **no `toLocaleString`/`Intl`**: a thousands separator is a property
// of the machine's locale, so `1,234` here and `1.234` there is the same
// package rendering differently on two of the user's computers. Numbers are
// formatted by hand. Timestamps that appear in the output come FROM THE
// TRANSCRIPT, which is stable by construction.
import { BLOCK_CAP, DerivationCaps, DISPLAY_CAPS, FeedBlock, FeedRead, TEXT_CAP, touchedPath } from '../feed/blocks';
import { isClipped, promptParts } from '../feed/last-prompt';
import { isCommandPlumbing } from '../../shared/command-invocation';
import { clipCodeUnits, clipOutput } from '../../shared/clip-text';
import { toolFiles } from '../../shared/tool-files';
import { pathKey } from '../../shared/projects';
import type { ContextCoverage } from '../../shared/context-drop';
import { ASLEEP_UNREAD } from '../../shared/worker-sleep';
import { saidWithOtherAi } from '../../shared/ai-switch';
import { cleanSenderName } from '../../shared/sibling-message';
import { mentionLabel } from '../../shared/mention-prompt';
import { blocksFrom, renderBlockAs, sliceTail } from './transcript-blocks';
// TYPE-ONLY, and it has to stay that way: `queries.ts` imports this module for
// `sessionContext`, so a VALUE import here would close a runtime cycle between
// them. A type import is erased.
import type { SessionSummary } from './queries';

/**
 * How much of each field the package's derivation keeps.
 *
 * A profile of its own rather than `DISPLAY_CAPS`, because a handoff document
 * and a scrolling view want different things from the same line, and
 * `DerivationCaps` exists precisely so that wanting different things does not
 * mean writing a second extractor (see `providers/claude-transcript.ts`).
 *
 *  - `summary: 200` against the Feed's 120. The summary of a `Bash` block is
 *    the command, and 120 characters truncates a real one mid-flag — on screen
 *    that is fine because the row can be opened, but a handoff has no rows to
 *    open.
 *  - `detail: 600` against the Feed's 4000. A tool's OUTPUT is the single
 *    largest thing in a transcript and almost none of it briefs anybody; what
 *    is worth carrying is the shape of the result ("2 files changed", the first
 *    line of a stack trace). 0 would have been cheaper still and was rejected:
 *    it would silently blank the `-> …` half of every tool line in the recent
 *    activity section, which is where a failure announces itself.
 *  - `todos: 100` against the Feed's 30. The plan is a whole SECTION here, and
 *    a checklist quietly cut at 30 items would hand the next session a plan
 *    whose remaining work had been removed from it.
 *  - `edit: 0`. `oldString`/`newString` exist for the inline diff preview the
 *    renderer draws. Nothing in this file reads them, and building them would
 *    copy up to 1500 characters per edit for no reader.
 */
export const PACKAGE_CAPS: DerivationCaps = {
  text: TEXT_CAP,
  detail: 600,
  summary: 200,
  edit: 0,
  todos: 100,
};

/**
 * The task statement's budget — a long opening brief is worth carrying whole.
 *
 * ⚠️ IT NOW GOVERNS TWO DOCUMENTS. #947's clean-room bundle caps its own "What
 * it was asked to do" section with this constant, because it is the same fact
 * under a different heading and two numbers for one budget is how two surfaces
 * start disagreeing about the same prompt. So tuning it here for package reasons
 * moves the clean-room briefing with it — which is the intent, and is stated at
 * the constant rather than only at the consumer, because whoever changes this
 * line is the one who needs to know.
 */
export const GOAL_CHAR_CAP = 2_000;

/** Each later instruction, individually. */
export const INSTRUCTION_CHAR_CAP = 600;

/** How many later instructions are carried, newest last. */
export const MAX_INSTRUCTIONS = 6;

/**
 * One todo item's budget, and the section's.
 *
 * `PACKAGE_CAPS.todos` bounds how MANY items the derivation keeps and nothing
 * bounds how long one is — `asDisplayString` does not cap the content. Review
 * measured the hole: 100 items of 10 KB each produced a **1,001,520-character**
 * plan section, ~250,000 estimated tokens, from a single `TodoWrite`. Every
 * other section is bounded; a handoff that can outweigh the transcript it
 * summarises defeats §5.5's entire premise, so this one is bounded twice —
 * per item, so one pathological entry cannot eat the list, and overall.
 */
export const TODO_ITEM_CHAR_CAP = 300;
export const PLAN_CHAR_CAP = 4_000;

/** How many files are listed before the rest becomes a count. */
export const MAX_FILES = 60;

/** The recent-activity section's budget, cut from the front. */
export const SNIPPET_CHAR_CAP = 6_000;

/** How many blocks the recent-activity section draws from. */
export const SNIPPET_BLOCKS = 24;

/** Marks recent activity cut at the front, so a reader knows it holds a tail. */
export const ACTIVITY_TRIM_MARKER = '…[earlier activity trimmed]';

/** "Where it left off" — the last thing the assistant actually said. */
export const STATE_CHAR_CAP = 2_000;

/**
 * Characters per token, for the ESTIMATE this module reports.
 *
 * FOUR is the standard rule of thumb for English prose under a BPE tokenizer
 * and it is wrong in both directions here: source code and file paths tokenize
 * worse than prose (nearer 3), long natural-language passages better (nearer
 * 4.5). It is used anyway, and called an estimate everywhere it surfaces,
 * because the alternative is shipping a tokenizer — a dependency, a model
 * version to track, and a number that would still be an approximation of what
 * the *target* model does with the text.
 *
 * WHAT THE NUMBER IS FOR: §5.5's drop dialog offers "last response | summary
 * handoff | full excerpt" with sizes shown per option, so the user can see that
 * one of them will eat a third of the session they are dropping it into. An
 * order of magnitude is the whole job; two significant figures are not.
 */
export const CHARS_PER_TOKEN = 4;

/** An order-of-magnitude size for a piece of text. Never a token COUNT. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** The sections a package carries, in the order they are rendered. */
export type SectionId = 'goal' | 'instructions' | 'plan' | 'files' | 'activity' | 'state';

export interface PackageSection {
  id: SectionId;
  /** The heading, written to say what the content actually IS (see header). */
  title: string;
  /** The rendered body. Empty when the transcript held nothing for it. */
  text: string;
  /** An estimate of `text`, never a count. */
  tokens: number;
  /**
   * THIS SECTION dropped something it had — too many files, too many
   * instructions, a body over its cap. It does NOT mean the window was short:
   * that is `ContextPackage.coverage`, and conflating the two would let a
   * package report "complete" because each of its sections fitted.
   */
  truncated: boolean;
}

export interface ContextPackage {
  session: SessionSummary;
  /**
   * How much of the conversation this package actually saw.
   *
   * #772's lesson, applied before it can be made again: a read that stopped
   * short used to come back looking complete, and a handoff is the worst place
   * for that — the next session is being told this is the state of the work.
   * Rendered into the document itself, not just carried on the object, because
   * the reader that most needs it is a model that will never see this field.
   *
   *  - `'whole'` — the read reached the start of the file.
   *  - `'recent'` — it did not; there is older history this does not cover.
   *  - `'unreadable'` — the session HAS a transcript and it could not be read
   *    (gone since the path was resolved, locked, a share that dropped). Its
   *    own value rather than `'recent'`, because "here is the recent part" is
   *    as false as "here is all of it" when the answer is "here is none of it":
   *    every section would read as "the session has done nothing", which is a
   *    statement about the work rather than about the read. A session that has
   *    no transcript AT ALL is a different and normal state, and is `'whole'` —
   *    there is genuinely nothing to have missed.
   *  - `'since-start'` (issue 2347) — an AI that keeps no conversation we can
   *    reopen: everything since the session was last started, nothing before.
   *  - `'one-ai'` (issue 2347) — all of what was said with one AI, on a card
   *    that has run on another one too. That part is another conversation.
   */
  coverage: ContextCoverage;
  sections: PackageSection[];
  /**
   * What the window held and the document does not, in words ("3 earlier
   * instructions"). `coverage` is about the READ, and a read of all of it
   * still leaves things out: the document must not then say it covers the whole
   * conversation (issue 2259).
   */
  leftOut?: readonly string[];
  /** its AI did not open, and why, in the words its card shows (issue 2347) */
  notOpened?: string;
  /** it sleeps, and can only be read once it is awake (`SessionOutput.asleep`) */
  asleep?: true;
  /** The user's own words, uncut: for a document that is sent as theirs (`pm/hand-over.ts`). */
  own?: OwnWords;
  /**
   * The sum of the section estimates — the CONTENT, not the document.
   *
   * `renderPackage` adds headings, a preamble and the session's own details on
   * top of this, so the rendered string estimates a few hundred tokens higher.
   * Stated rather than quietly fixed up, because the two numbers answer
   * different questions: this one is what the drop dialog compares against the
   * other fidelity options (§5.5), and `estimateTokens(renderPackage(pkg))` is
   * what actually lands in the target's context window.
   */
  tokens: number;
}

/** Everything the builder needs. No file handles, no clock, no network. */
export interface PackageSource {
  session: SessionSummary;
  /** The read window's entries, oldest first. */
  entries: readonly Record<string, unknown>[];
  /**
   * The conversation's opening prompt, when the window did not reach it.
   *
   * The task statement is the one fact that lives at the START of the file, and
   * on a long session the tail window is nowhere near it. The caller reads a
   * small head window for this and passes ONLY this — see
   * `SessionQueries.sessionContext`, where taking anything else from that window
   * would risk double-counting against an overlapping tail.
   */
  goalFromHead?: string;
  /** the user's own words there (`ownWordsIn`), for a read that was cut */
  ownFromHead?: Pick<OwnWords, 'later' | 'typed'>;
  /** The window began after the file's start — there is older history unread. */
  cut: boolean;
  /**
   * The session has a transcript and it could not be read at all.
   *
   * Distinct from `entries: []`, which is also what a brand-new session looks
   * like. See `ContextPackage.coverage`.
   */
  unreadable?: boolean;
}

/** Which verbs a tool implies for the file it names. */
function verbFor(tool: string): string {
  if (tool === 'Edit' || tool === 'NotebookEdit' || tool === 'MultiEdit') return 'edited';
  if (tool === 'Write') return 'wrote';
  if (tool === 'Read' || tool === 'NotebookRead') return 'read';
  // Glob, LS, Grep and anything else that names a `path`: it was looked at, and
  // claiming more than that would be inventing an edit that never happened.
  return 'looked at';
}

/**
 * Verbs in a FIXED order, not the order they happened.
 *
 * Byte-stability is the reason, and it is not hypothetical: a file read then
 * edited and a file edited then read are the same file in the same state, and
 * rendering them as "read, edited" and "edited, read" would make the package
 * depend on the order the agent happened to work in — which changes between two
 * runs over two transcripts of the same task, and looks like a diff in the
 * handoff when nothing about the work differs.
 */
const VERB_ORDER = ['wrote', 'edited', 'read', 'looked at'] as const;

export interface FileTouch {
  verbs: Set<string>;
  calls: number;
  /**
   * The ordinal of this file's MOST RECENT touch.
   *
   * The map is keyed by FIRST touch, so its own order cannot answer "what has
   * this session been working on lately" — a file opened at turn 1 and edited
   * again at turn 500 sits at the very front of it. Selecting by map position
   * therefore dropped exactly the file the work had been ABOUT, in favour of
   * sixty files glanced at once near the end. Measured in review.
   */
  lastSeen: number;
}

/**
 * Files touched, from the tool calls themselves.
 *
 * Walks the raw entries rather than the derived blocks, because `FeedBlock.tool`
 * carries `filePath` for `file_path` ONLY — deliberately, since the renderer
 * keys its inline diff off that field and must not be offered one for a `Glob`.
 * The rule for "which key names a file" is `touchedPath`, shared with the
 * watcher's `filesTouched` so the session card and this handoff cannot end up
 * describing the same session differently.
 *
 * Insertion-ordered: a `Map` preserves it, and first-touch order reads as the
 * shape of the work — where it started, what it spread to.
 */
function filesTouched(entries: readonly Record<string, unknown>[]): Map<string, FileTouch> {
  const files = new Map<string, FileTouch>();
  let seen = 0;
  for (const entry of entries) {
    // `isMeta` skipped, which is ONE DELIBERATE DIFFERENCE from the watcher's
    // otherwise-identical walk: `deriveIntents` drops meta lines, so the
    // package's prose sections never see them, and a files list built from
    // lines the rest of the document cannot mention would be internally
    // inconsistent. The rule for WHICH KEY names a file is shared
    // (`touchedPath`); which LINES count is each consumer's own question.
    if (entry.isMeta === true) continue;
    const message = entry.message as { content?: unknown } | undefined;
    const content = Array.isArray(message?.content) ? message.content : [];
    for (const c of content as Array<{
      type?: string;
      name?: unknown;
      input?: Record<string, unknown>;
    }>) {
      if (c?.type !== 'tool_use') continue;
      const path = touchedPath(c.input);
      if (path === undefined) continue;
      const existing = files.get(path);
      const touch = existing ?? { verbs: new Set<string>(), calls: 0, lastSeen: 0 };
      touch.verbs.add(verbFor(typeof c.name === 'string' ? c.name : ''));
      touch.calls += 1;
      touch.lastSeen = seen++;
      if (!existing) files.set(path, touch);
    }
  }
  return files;
}

/**
 * Did the DERIVATION cut anything out of this block before we ever saw it?
 *
 * `PACKAGE_CAPS` is applied inside `deriveIntents`, which trims a tool result to
 * `detail`, a tool's one-line summary to `summary` and prose to `text` — with no
 * marker, and invisibly to everything downstream. Review measured the
 * consequence: a 5,016-character tool result ending in the actual error message
 * came back as its first 600 characters with `truncated: false`, i.e. the
 * section swore it was complete while holding none of the thing worth handing
 * over. `queries.ts` documents exactly this trap for `SessionOutput` ("⚠️ NOT a
 * promise that everything else is whole") — the package inherited the trap
 * without the caveat, and unlike a "what is my sibling up to" read, a HANDOFF is
 * where "the output was cut" is the fact the next session most needs.
 *
 * `>=` rather than `>`: the cap is a `slice`, so a field that hit it lands
 * exactly ON it. That means a field whose true length is the cap to the
 * character reports truncated when it was not — the cheap direction to be
 * wrong in, and the same one `SessionOutput.truncated` already chooses.
 *
 * ⚠️ ONLY FIELDS THE DOCUMENT ACTUALLY CONTAINS. `tool.detail` — the
 * `JSON.stringify` of the tool's INPUT — is capped by the same number and is
 * rendered by nothing here, and counting it made this fire on **435 of the
 * 1,172 tool blocks (37%)** in the real fixture. A warning that true on a third
 * of calls, about text the reader will never see, is not a warning; it is a
 * constant, and it would have drained the flag of the meaning the rest of this
 * function gives it. Measured in review, not reasoned about.
 *
 * `todos` IS counted, because `renderBlock` draws a checklist into the activity
 * section: a 120-item `TodoWrite` arrives here as 100 items, and the section
 * used to report itself complete while holding five sixths of the list.
 * (`edit` is genuinely irrelevant — `PACKAGE_CAPS.edit` is 0 and nothing reads
 * `oldString`/`newString`.)
 */
function derivationCut(block: FeedBlock): boolean {
  if (atCap(block.text?.length ?? 0, PACKAGE_CAPS.text)) return true;
  // `notice.summary` (#704) — the SUMMARY, not `notice.raw`, and review caught
  // the first version getting this exactly backwards. `renderBlock` draws a
  // notification as its summary line; `raw` is never printed. Flagging on `raw`
  // would repeat the `tool.detail` mistake this function's own rule above was
  // written about: a monitor emitting a long `<event>` body would report the
  // whole section truncated over text no reader ever sees.
  if (atCap(block.notice?.summary.length ?? 0, PACKAGE_CAPS.summary)) return true;
  if ((block.todos?.length ?? 0) >= PACKAGE_CAPS.todos) return true;
  const tool = block.tool;
  if (!tool) return false;
  return atCap(tool.out?.length ?? 0, PACKAGE_CAPS.detail) || atCap(tool.summary.length, PACKAGE_CAPS.summary);
}

/**
 * Could the derivation's cap have cut a text field this long?
 *
 * ONE SHORT OF THE CAP COUNTS (#1715). The derivation cuts with
 * `clipCodeUnits`, which stops one unit early rather than split an emoji that
 * straddles the cap, so a field cut there comes out at `cap - 1`. Calling that
 * "complete" would be the very lie this function exists to stop; calling an
 * uncut field of exactly `cap - 1` "truncated" errs to the safe side.
 */
function atCap(length: number, cap: number): boolean {
  return length >= cap - 1;
}

/**
 * `truncate` that says so in-band, so a model knows it holds a fragment.
 *
 * Re-exported as `capText` (below) because #947's clean-room bundle caps its own
 * task statement and criteria, and a second truncation helper would be a second
 * spelling of `…[truncated]` — the marker a reader learns once and should then
 * recognise in every document this app produces.
 */
function cap(text: string, limit: number): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  // A `slice` counts UTF-16 code units, so it can land between the halves of an
  // astral character (an emoji, most CJK extension blocks) and leave a lone
  // high surrogate at the end — which encodes as U+FFFD in the document a model
  // reads. Deterministic, so byte-stability is untouched either way; dropped
  // because a replacement character at a boundary is noise the reader has to
  // decide about.
  const kept = clipCodeUnits(text, limit);
  return { text: kept.trimEnd() + TRUNCATION_MARKER, truncated: true };
}

/**
 * The marker `cap` appends, and the reason it is a named constant.
 *
 * ⚠️ **`cap(text, n)` CAN RETURN MORE THAN `n` CHARACTERS** — it slices to the
 * limit and then adds this. For every caller that is building a DOCUMENT that is
 * harmless: a `…[truncated]` overshoot inside a briefing is thirteen characters
 * nobody is counting. For a caller whose limit is a HARD one enforced somewhere
 * else, it is a bug, and #950's review found exactly that: a report capped at
 * `SIBLING_MESSAGE_CHAR_CAP` came out thirteen characters over it and
 * `delivery.ts` refused the send with a sentence about shortening text the user
 * had not written. Such a caller subtracts this length from its budget — see
 * `REPORT_CHAR_CAP`.
 *
 * `.length` is the UTF-16 count `cap` itself measures in, so the two agree even
 * though the ellipsis is one code unit and reads as three characters.
 */
export const TRUNCATION_MARKER = ' …[truncated]';
export const TRUNCATION_MARKER_LEN = TRUNCATION_MARKER.length;

export { cap as capText };

/**
 * What the USER said in this block, if this block is the user saying something.
 *
 * ── ONE RULE, TWO CALLERS, AND THE SECOND ONE IS IN ANOTHER FILE ────────────
 *
 * `userTexts` below reads the tail window; `SessionQueries.firstPrompt` reads
 * the head window for the same fact — the conversation's opening prompt. They
 * were two copies of this predicate, and the copies disagreed about one case,
 * which is precisely the case that matters:
 *
 * **An attachment-only turn.** "look at this" typed into nothing but a pasted
 * screenshot sends NO text block at all (#491), so a filter on text alone skips
 * it. `userTexts` handled that and `firstPrompt` did not — so a session that
 * OPENED with a screenshot had its second prompt returned as the goal, printed
 * under that heading with total confidence. That is the round-1 blocker exactly,
 * reached through the fix for it. Review found it; two copies of a rule found it
 * for us, as `touchedPath` in `feed/blocks.ts` predicted they would.
 *
 * It cannot say what the picture showed. It can say a prompt happened and what
 * rode with it, which is the difference between a gap and an unexplained gap.
 *
 * `undefined` means "this block is not the user speaking" — including a
 * SUBAGENT's turn, which lands in the same file as a sidechain `user` line. A
 * `Task` brief reported as something the human asked for is a misattribution
 * the reader cannot detect.
 */
export function promptText(block: FeedBlock): string | undefined {
  // A PROMPT THAT NEVER WENT OUT was not said to the session (issue 2155): it is
  // no goal and no instruction. The recent activity still has it, marked.
  if (block.kind !== 'user' || block.sidechain || block.notSent) return undefined;
  const text = (block.text ?? '').trim();
  // A SLASH COMMAND IS NOT PROSE (#846). The CLI writes `/clear` as an ordinary
  // user line whose text is `<command-name>…</command-name>` markup, and it
  // opens 5 of the 40 newest transcripts here (39 of the newest 400 — method in
  // `shared/command-invocation.ts`) — so every reader of this function could
  // show markup where it meant to show what the user asked. The history picker
  // did, which is how it was reported; the context package would have offered it
  // as the session's GOAL.
  //
  // Skipped rather than rendered, because that is what this function is for:
  // its callers all want the words a person typed. A caller that wants to SHOW
  // the command (the Feed, and the history row that has nothing else to show)
  // reads `commandInvocation` instead — same module, so the two answers cannot
  // drift.
  if (text && isCommandPlumbing(text)) return undefined;
  // AN AI-SWITCH BRIEFING IS NOT PROSE EITHER (#1295). It goes in as the new
  // AI's first prompt, so it lands on a `user` line in that AI's transcript and
  // Feed — but the app wrote it, from another conversation. Read as the
  // person's words it would become the next package's GOAL and its "last
  // request", and a second switch would brief a summary of a summary: #947's
  // compaction mistake (generated text attributed to the user) by a new door.
  if (text && isBriefingText(text)) return undefined;
  if (text) return text;
  const a = block.attachments;
  if (!a) return undefined;
  const parts: string[] = [];
  if (a.images) parts.push(`${a.images} image${a.images === 1 ? '' : 's'}`);
  if (a.documents) parts.push(`${a.documents} document${a.documents === 1 ? '' : 's'}`);
  return parts.length ? `[the user sent ${parts.join(' and ')} with no text]` : undefined;
}

/**
 * The first line of every AI-switch briefing (#1295), up to the names. Here,
 * not in `ai-briefing.ts`, because `promptText` needs it and that module
 * imports this one.
 */
export const BRIEFING_HEADING = '# Briefed continuation';

/** What the recent activity says where a briefing was sent, instead of the briefing itself. */
export const BRIEFING_IN_ACTIVITY =
  '[switchboard briefed this AI here with a summary of an earlier conversation — not repeated]';

/** Is this prompt an AI-switch briefing the app sent, rather than the user's words? */
export function isBriefingText(text: string): boolean {
  return text.startsWith(BRIEFING_HEADING + ' from ');
}

/**
 * Is this transcript ENTRY the CLI's own compaction summary? (#947)
 *
 * ⚠️ **A COMPACTION SUMMARY IS MODEL-WRITTEN PROSE ON A `user` LINE.** When a
 * conversation runs out of context the CLI writes the continuation as an
 * ordinary `type: 'user'` entry — not `isMeta`, not a sidechain, not
 * `<local-command-*>` plumbing — whose content opens *"This session is being
 * continued from a previous conversation that ran out of context… Summary:"*.
 * Every filter `promptText` applies is a filter this line passes, so it arrives
 * as a plain `kind: 'user'` block and reads as something a person typed.
 *
 * MEASURED, not reasoned about: this repo's own fixture holds one, at line 3,885
 * of `session-transcript.jsonl`, 14,452 characters long. It escaped notice only
 * because it sits far past the head window that looks for an opening prompt.
 *
 * ENTRY-LEVEL RATHER THAN BLOCK-LEVEL, because `FeedBlock` does not carry the
 * flag (`transcripts/schema.ts` lists `isCompactSummary` among the root keys it
 * ignores) and giving it one would mean deciding what the FEED does with it —
 * and the answer there is "show it", since the user watching their own session
 * should see that a compaction happened. The question is only ever wrong for a
 * reader asking *what did the user ask for*.
 */
export function isCompactSummaryEntry(entry: Record<string, unknown>): boolean {
  return entry.isCompactSummary === true;
}

/** What the user themselves asked for (issue 2259), and what other sessions said there. */
export interface OwnWords {
  /** the first thing they asked; absent when there is none, or it is not in what was read */
  first?: string;
  /** everything after it, uncut, oldest first */
  later: readonly string[];
  /** did they type any of it? A picture alone is a prompt, but says no words */
  typed: boolean;
  /** all they typed is from the beginning of a read that was cut: between there and the end can be more */
  fromStart?: true;
  /** how many turns there were cut to the Feed's limit: what they typed can have stood behind the cut (issue 2347) */
  clipped?: number;
  /** messages of other sessions, oldest first */
  messages: readonly { from: string; text: string }[];
}

/**
 * The user's own words, block by block. Stricter than `promptText`, which the
 * document's sections use and which takes a whole turn as it stands: for a
 * reader that is told "this is what I asked for", a message of another session
 * or its attached work must not pass for that.
 */
function ownWordsOf(blocks: readonly FeedBlock[]): Omit<OwnWords, 'first'> {
  const later: string[] = [];
  const messages: OwnWords['messages'][number][] = [];
  let typed = false;
  for (const b of blocks) {
    const parts = promptParts(b);
    if (!parts || isBriefingText(parts.typed)) continue;
    messages.push(...parts.messages);
    // `/clear` and the like steer the session, and ask for nothing
    if (parts.bareCommand) continue;
    if (parts.typed) {
      typed = true;
      later.push(parts.typed);
    } else if (b.attachments && parts.messages.length === 0) {
      const sent = promptText({ ...b, text: '' });
      if (sent !== undefined) later.push(sent);
    }
  }
  return { later, typed, messages };
}

/**
 * The turns of the user with nothing cut off: what stands in front of their
 * words can be longer than `PACKAGE_CAPS` keeps, and their words would be gone.
 * The read itself bounds it.
 */
const WHOLE_TURNS: DerivationCaps = { text: Number.MAX_SAFE_INTEGER, detail: 0, summary: 0, edit: 0, todos: 0 };
const wholeTurns = (entries: readonly Record<string, unknown>[]): FeedBlock[] =>
  blocksFrom(entries.filter((e) => e.type === 'user' && !isCompactSummaryEntry(e)), WHOLE_TURNS);

/** What the user themselves asked for in these entries, all of it in `later`. */
export function ownWordsIn(entries: readonly Record<string, unknown>[]): Omit<OwnWords, 'first'> {
  return ownWordsOf(wholeTurns(entries));
}

/** Prose the user actually typed, oldest first. */
function userTexts(blocks: readonly FeedBlock[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    const text = promptText(b);
    if (text !== undefined) out.push(text);
  }
  return out;
}

function section(
  id: SectionId,
  title: string,
  body: { text: string; truncated: boolean }
): PackageSection {
  return { id, title, text: body.text, tokens: estimateTokens(body.text), truncated: body.truncated };
}

/**
 * Build the package. Pure: same input, same output, for ever.
 *
 * Every section is produced even when it is empty — an absent section and an
 * empty one are different claims, and "no file was touched" is a real and
 * useful thing to tell the next session. The done-when "a transcript with no
 * tool calls still yields a usable package" is exactly this property: a
 * planning-only session is a real session.
 */
export function buildContextPackage(src: PackageSource): ContextPackage {
  return buildPackageFrom({
    session: src.session,
    material: materialFromEntries(src.entries),
    goalFromHead: src.goalFromHead,
    ownFromHead: src.ownFromHead,
    cut: src.cut,
    unreadable: src.unreadable,
  });
}

/**
 * What every source is NORMALISED INTO before a package is built (#1295).
 *
 * The package was written against one source, a Claude JSONL, and almost all
 * of it already worked on derived Feed blocks — only "files touched" read the
 * raw entries. The AI-switch briefing has a second source with no JSONL at all
 * (an ACP agent's conversation, which exists only as the Feed's own blocks), so
 * the two meet here: blocks, the files they touched, and whether a compaction
 * was dropped. Everything after this point is tested once, for both.
 */
export interface PackageMaterial {
  blocks: readonly FeedBlock[];
  files: Map<string, FileTouch>;
  /** a compaction summary was dropped — evidence of older history (see below) */
  compacted: boolean;
  /** the user's turns uncut, where the source has them (`ownWordsOf`) */
  turns?: readonly FeedBlock[];
  /** how many items of a plan the source keeps; absent = `PACKAGE_CAPS.todos` */
  todosCap?: number;
}

/** A Claude-shaped transcript's entries, normalised. */
export function materialFromEntries(all: readonly Record<string, unknown>[]): PackageMaterial {
  // ⚠️ COMPACTION SUMMARIES ARE DROPPED AT THE ENTRY BOUNDARY (#947), and this
  // is the SECOND half of that fix — the first filtered only `firstPrompt`,
  // which `sessionContext` calls **only when the tail window was cut**. On an
  // uncut transcript the goal falls back to `prompts[0]` off this list, so the
  // filter reached the big transcripts and missed the small ones: "resumed after
  // a compaction, then ran six turns" is small, and is exactly the shape that
  // OPENS with a summary. One rule with two answers, measured in review.
  //
  // What it costs: a compaction summary no longer appears in Recent activity
  // either. That is the right trade — the package has no heading that says
  // "the CLI's own summary of earlier turns", so wherever it surfaced it was
  // attributed to somebody who did not write it. Under **Goal** it was the
  // model's summary printed as the task; under "What the user asked for along
  // the way" it was the model's summary printed as the user's instruction,
  // which is the misattribution `promptText`'s docstring refuses for subagent
  // briefs. `coverage` already tells the reader the window may be partial.
  const entries = all.filter((e) => !isCompactSummaryEntry(e));
  // ⚠️ AND A COMPACTION IS ITSELF EVIDENCE THE CONVERSATION RUNS BACK FURTHER.
  // Dropping the summary without saying so produced a document headed "Covers:
  // the whole conversation" over a Goal section reading "this session has not
  // been given a prompt yet" — which is FALSE: it was given one, and the
  // compaction is what removed it. That is the unhedged branch `emptySection`'s
  // own header calls a confident wrong answer, reached through the fix for a
  // different confident wrong answer. Measured in review.
  //
  // Positive evidence, not an inference from emptiness, so it is right in every
  // compacted case rather than only the one where the goal came out blank.
  const compacted = entries.length !== all.length;
  // ── Files touched ─────────────────────────────────────────────────────────
  // `entries`, not `all` — the filtered list, for `filesTouched`'s own stated
  // rule: it skips `isMeta` so that the files list never names a line the
  // document's prose sections cannot mention. A compaction summary carries no
  // tool calls today, so this changes nothing; it is written this way so that a
  // list built from lines the rest of the document has dropped stays impossible
  // rather than merely unlikely.
  return { blocks: blocksFrom(entries, PACKAGE_CAPS), files: filesTouched(entries), compacted, turns: wholeTurns(entries) };
}

/**
 * Feed blocks, normalised — the source for an AI that writes no transcript we
 * can read (an ACP agent, #1295). The blocks are the Feed's own, derived under
 * the Feed's caps rather than `PACKAGE_CAPS`; what a tool printed is cut to
 * the package's here, or one long result would fill the recent activity on this
 * path and not on the other. The sections' own caps bound the rest.
 *
 * THE END of it, as the Feed keeps (`clipOutput`): a command says there how it
 * went.
 *
 * FILES are the ones the call names (`toolFiles`): one, or every file of a patch.
 * A known Claude tool name keeps its verb; for any other the call's own class
 * says whether it changed or read them, and the rest were looked at — never more
 * than the block says. ON WINDOWS one file can be written in several ways
 * (`C:\r\a.ts`, `c:/r/a.ts`): it is listed once, as it was written first.
 */
export function materialFromBlocks(blocks: readonly FeedBlock[], windows = process.platform === 'win32'): PackageMaterial {
  const writtenAs = new Map<string, string>();
  const asFirst = (p: string): string => {
    if (!windows) return p;
    const key = pathKey(p);
    if (!writtenAs.has(key)) writtenAs.set(key, p);
    return writtenAs.get(key)!;
  };
  const files = new Map<string, FileTouch>();
  let seen = 0;
  for (const b of blocks) {
    // a subagent's calls count, as they do in `filesTouched`: it worked in the same
    // folder, and the two sources must not disagree about which files were touched
    const tool = b.kind === 'tool' ? b.tool : undefined;
    if (!tool) continue;
    const named = verbFor(tool.name);
    const byClass = tool.category === 'edit' || tool.editPath ? 'edited' : tool.category === 'read' && tool.files ? 'read' : named;
    for (const path of new Set(toolFiles(tool).map(asFirst))) {
      const existing = files.get(path);
      const touch = existing ?? { verbs: new Set<string>(), calls: 0, lastSeen: 0 };
      touch.verbs.add(named === 'looked at' ? byClass : named);
      touch.calls += 1;
      touch.lastSeen = seen++;
      if (!existing) files.set(path, touch);
    }
  }
  // A COMPACTION DIVIDER IS THE SAME EVIDENCE `materialFromEntries` reads off
  // a dropped summary (#1374): the conversation runs back further than these
  // blocks, so the package must not say it covers the whole of it. Positive
  // evidence, never inferred from emptiness. Hard-coded `false` until #1259
  // gave the Feed a compaction block to see.
  const compacted = blocks.some((b) => b.kind === 'compaction');
  const kept = blocks.map((b) =>
    b.tool?.out !== undefined && b.tool.out.length > PACKAGE_CAPS.detail
      ? { ...b, tool: { ...b.tool, out: clipOutput(b.tool.out, PACKAGE_CAPS.detail) } }
      : b
  );
  return { blocks: kept, files, compacted, todosCap: DISPLAY_CAPS.todos };
}

/**
 * What was said and done in a Feed: without the app's own notes to the user.
 * WHY A TURN FAILED STAYS: without it a session that ran into its usage limit
 * looks like one that has finished. `renderForReader` says whose line it is.
 */
export function spokenIn(blocks: readonly FeedBlock[]): FeedBlock[] {
  return blocks.filter((b) => b.fromApp !== 'note');
}

/**
 * A Feed read as a conversation (issue 2347), and how far back it goes. The
 * Feed keeps its newest `BLOCK_CAP` blocks: a full one has lost older ones.
 */
export function materialFromFeed(feed: FeedRead): { material: PackageMaterial; cut: boolean; sinceStart: boolean } {
  return {
    material: materialFromBlocks(spokenIn(feed.blocks)),
    cut: feed.blocks.length >= BLOCK_CAP || feed.earlier === 'cut',
    sinceStart: feed.earlier === 'lost',
  };
}

/** An AI-switch briefing the app sent, in the turn of the AI it was sent to. */
const isBriefing = (b: FeedBlock): boolean => b.kind === 'user' && !b.sidechain && isBriefingText((b.text ?? '').trim());

/** Stands behind a reply that was read while it was being written. A file holds only finished ones. */
export const STILL_ANSWERING = ' …[still answering]';
const isUnfinished = (b: FeedBlock): boolean => b.kind === 'assistant' && b.streaming === true && (b.text ?? '').trim() !== '';

/** The most of an error another session is handed (issue 2430). One can hold the whole command that failed. */
export const FAILURE_MAX = 1_000;

/** Why a turn failed, as the app's words about the session and on one line (`AppLine`). */
const failureLine = (b: FeedBlock): string => {
  const why = (b.text ?? '').replace(/\s+/g, ' ').trim();
  const shown = why.length > FAILURE_MAX ? `${why.slice(0, FAILURE_MAX)} …[the rest of the error is left out]` : why;
  return `[Switchboard, not the AI: a turn failed] ${shown}`;
};

/** What only comes when the session went on after a failed turn. A prompt alone has got nowhere yet. */
const WENT_ON: ReadonlySet<FeedBlock['kind']> = new Set(['assistant', 'thinking', 'tool', 'todos']);

/** The failed turn a session stands at, if it does. */
function standingFailure(blocks: readonly FeedBlock[]): FeedBlock | undefined {
  const last = blocks.findLast((b) => !b.sidechain && WENT_ON.has(b.kind));
  return last?.fromApp === 'turn-failed' ? last : undefined;
}

/**
 * One block as another session reads it. A BRIEFING IS NAMED, NOT COPIED
 * (#1295): copying it would hand the next reader a summary of a summary, under
 * "User:".
 */
export function renderForReader(b: FeedBlock, assistant: string): string {
  if (isBriefing(b)) return BRIEFING_IN_ACTIVITY;
  if (b.fromApp) return failureLine(b);
  const text = renderBlockAs(b, assistant);
  return isUnfinished(b) ? text.trimEnd() + STILL_ANSWERING : text;
}

/**
 * Did this card run on another AI too (issue 2347)? The divider of the switch
 * says so in a Feed, and the briefing the app sent says so in either source.
 */
function ranOnAnotherAi(blocks: readonly FeedBlock[]): boolean {
  return blocks.some((b) => isBriefing(b) || (b.aiSwitch !== undefined && saidWithOtherAi([b.aiSwitch])));
}

/** Everything `buildPackageFrom` needs: the normalised material and the read's reach. */
export interface MaterialSource {
  session: SessionSummary;
  material: PackageMaterial;
  goalFromHead?: string;
  /** the user's own words there (`ownWordsIn`), for a read that was cut */
  ownFromHead?: Pick<OwnWords, 'later' | 'typed'>;
  cut: boolean;
  /** the material begins at the session's last start, and what was before is gone (issue 2347) */
  sinceStart?: boolean;
  /** the card is known to have run on another AI too: what was said there is not in this */
  oneAi?: boolean;
  unreadable?: boolean;
  /** its AI did not open, and why (`FeedRead.notOpened`) */
  notOpened?: string;
  /** `SessionOutput.asleep` */
  asleep?: true;
  /** whose prose the recent activity names; absent = `Claude`, as before (#1295) */
  assistantLabel?: string;
}

/** How many of the user's turns the source had to cut. None where it has them whole. */
function clippedTurns(m: PackageMaterial): number {
  return m.turns ? 0 : m.blocks.filter((b) => b.kind === 'user' && !b.sidechain && !b.notSent && isClipped(b)).length;
}

/**
 * `OwnWords` of the whole conversation: the first of them is not in a read that
 * was cut, as with the Goal below. Nor need any other be: one prompt and hours
 * of work is an ordinary session. Then the ones at the beginning are the last
 * that are known.
 */
function ownWords(src: MaterialSource): OwnWords {
  const clipped = clippedTurns(src.material);
  const said = { ...ownWordsOf(src.material.turns ?? src.material.blocks), ...(clipped > 0 ? { clipped } : {}) };
  const head = src.ownFromHead;
  const first = head?.later[0] ?? (src.cut || src.sinceStart ? undefined : said.later[0]);
  if (head?.typed && !said.typed) {
    return { ...said, first, later: [...head.later.slice(1), ...said.later], typed: true, fromStart: true };
  }
  if (first === undefined) return said;
  return { ...said, first, later: said.later[0] === first ? said.later.slice(1) : said.later };
}

/** Build a package from normalised material. Pure: same input, same output. */
export function buildPackageFrom(src: MaterialSource): ContextPackage {
  const { blocks, files, compacted } = src.material;
  const prompts = userTexts(blocks);

  // ── Goal ────────────────────────────────────────────────────────────────
  //
  // THERE IS NO FALLBACK TO `prompts[0]` WHEN THE WINDOW IS CUT, and that
  // absence is the whole point. `prompts[0]` is the conversation's opening
  // prompt only when the window reached the start of the file; on a cut window
  // it is merely the oldest prompt that survived the byte budget, and printing
  // that under the heading "Goal" is the exact failure the two-window read
  // exists to prevent — stated in this module's header, in `sessionContext`'s,
  // and in DESIGN.md §5.5.
  //
  // The head read can legitimately come back empty: 128 KB of a conversation
  // that opens with a pasted screenshot is all base64, and `firstPrompt` is
  // fail-open so a read error lands here as `undefined` too. In that state the
  // honest answer is that we do not know the goal, which is what
  // `emptySection('goal', …)` says. A fallback would make that sentence
  // unreachable and replace it with a confident wrong answer.
  // The same after a restart that could not reopen the conversation: the first
  // prompt there is only the first one since.
  const known = src.goalFromHead ?? (src.cut || src.sinceStart ? undefined : prompts[0]);
  const goal = cap((known ?? '').trim(), GOAL_CHAR_CAP);

  // ── Later instructions (the honest stand-in for "decisions") ────────────
  //
  // Everything the user said AFTER the opening brief, and the condition is
  // "is this prompt the goal" rather than "did the goal come from the other
  // window" — WHICH IS NOT THE SAME TEST, and the difference is reachable.
  //
  // The two windows are usually disjoint: the caller only reads the head when
  // the tail stopped short of byte 0. But a transcript sized just past the tail
  // budget has a tail that is *cut* and that can still reach the opening
  // PROMPT. (Not the first LINE — `readTranscriptWindow` discards everything up
  // to the first newline whenever it starts past byte 0, so line 1 is never in
  // a cut tail. The band opens when `isMeta` lines and `<local-command-*>`
  // plumbing precede the prompt, which is the ordinary shape of a real
  // transcript.) Keying off `goalFromHead !== undefined` there would open the
  // handoff with the task statement and then repeat it verbatim as the user's
  // first "later instruction". Comparing the text closes the band for one
  // comparison.
  //
  // When the goal is unknown (above), NOTHING is dropped: every prompt in the
  // window is a later instruction, because none of them has been claimed as the
  // task statement.
  const goalIsFirstPrompt = known !== undefined && prompts[0] === known;
  const later = goalIsFirstPrompt ? prompts.slice(1) : prompts;
  const keptInstructions = later.slice(-MAX_INSTRUCTIONS);
  const instructionBodies = keptInstructions.map((t) => {
    const c = cap(t, INSTRUCTION_CHAR_CAP);
    return { line: '- ' + c.text.replace(/\n/g, '\n  '), truncated: c.truncated };
  });
  const instructions = {
    text: instructionBodies.map((b) => b.line).join('\n'),
    truncated: keptInstructions.length < later.length || instructionBodies.some((b) => b.truncated),
  };

  // ── Plan / todo state ───────────────────────────────────────────────────
  // The NEWEST checklist, not a merge of all of them: `TodoWrite` rewrites the
  // whole list every call, so the last one is the state and any earlier one is
  // a superseded draft.
  //
  // THE PREDICATE IS `kind === 'todos'`, NOT "a todos block with items in it",
  // and the difference is a bug the second version has: a `TodoWrite` that
  // CLEARS the list (`todos: []`) is a real call the CLI writes, and skipping
  // it resurrects the previous checklist and presents finished work to the next
  // session as still pending. The newest call is the state, empty or not.
  //
  // `!sidechain` for the same reason `lastProse` and `lastTool` carry it, and
  // it was missing here: a `Task` SUBAGENT writes its own `TodoWrite` into this
  // same file, so any session whose last delegation kept a checklist handed the
  // next session the subagent's scratch list AS ITS PLAN, with the main
  // conversation's real plan dropped.
  const lastTodos = [...blocks].reverse().find((b) => b.kind === 'todos' && !b.sidechain);
  const todos = lastTodos?.todos ?? [];
  const done = todos.filter((t) => t.status === 'completed').length;
  const active = todos.filter((t) => t.status === 'in_progress').length;
  const todosCap = src.material.todosCap ?? PACKAGE_CAPS.todos;
  const planItems = todos.map((t) => cap(`- [${t.status}] ${t.content}`, TODO_ITEM_CHAR_CAP));
  const planBody = todos.length
    ? `${done} of ${todos.length} done, ${active} in progress.\n\n` +
      planItems.map((i) => i.text).join('\n') +
      (todos.length >= todosCap ? `\n\nOnly the first ${todosCap} items are kept here; the list may be longer.` : '')
    : // Not the same claim as "kept no todo list", and `emptySection` cannot
      // tell them apart — an emptied list is a fact worth carrying, because it
      // usually means the work it held is finished.
      lastTodos
      ? 'The todo list was emptied.'
      : '';
  const planCapped = cap(planBody, PLAN_CHAR_CAP);
  const plan = {
    text: planCapped.text,
    // Three independent ways this section can have lost something, and only one
    // of them is measurable here: `PACKAGE_CAPS.todos` cuts the COUNT inside the
    // derivation where this cannot see it, so it is inferred from the one
    // condition that implies it.
    truncated:
      planCapped.truncated || planItems.some((i) => i.truncated) || todos.length >= todosCap,
  };

  // ── Files touched (from the material — see `materialFromEntries`) ────────
  // ── SELECT BY LAST TOUCH, RENDER BY FIRST ────────────────────────────────
  //
  // Two different orders, and conflating them has now been wrong in both
  // directions. `slice(0, N)` kept where the work STARTED and dropped where it
  // got to; `slice(-N)` on a map keyed by FIRST touch kept the sixty files most
  // recently *discovered* and dropped the one edited at turn 1 and again at
  // turn 500 — the file the session had been working on the whole time.
  //
  // So selection is by `lastSeen` (recency of actual work) and rendering keeps
  // the map's insertion order (the shape of the work: where it began, what it
  // spread to). Byte-stable: `lastSeen` is a unique ordinal, so the sort has no
  // ties to break, and the render order is the Map's, which is insertion.
  const all = [...files.entries()];
  const keep = new Set(
    [...all]
      .sort((a, b) => b[1].lastSeen - a[1].lastSeen)
      .slice(0, MAX_FILES)
      .map(([path]) => path)
  );
  const shown = all.filter(([path]) => keep.has(path));
  const hidden = files.size - shown.length;
  const fileLines = shown.map(([path, touch]) => {
    const verbs = VERB_ORDER.filter((v) => touch.verbs.has(v)).join(', ');
    const calls = touch.calls === 1 ? '1 call' : `${touch.calls} calls`;
    return `- ${path} — ${verbs} (${calls})`;
  });
  const files_ = {
    // The marker says WHY these are the ones missing, because after the change
    // above the dropped files are not "the earlier ones" — they are the ones
    // this session stopped touching soonest, which can include the very first
    // file it opened.
    text:
      (hidden > 0 ? `- …and ${hidden} more, not touched as recently\n` : '') +
      fileLines.join('\n'),
    truncated: hidden > 0,
  };

  // ── Recent activity ─────────────────────────────────────────────────────
  const tail = blocks.slice(-SNIPPET_BLOCKS);
  const rendered = tail
    .map((b) => renderForReader(b, src.assistantLabel ?? 'Claude'))
    .filter((s) => s !== '')
    .join('\n\n');
  // CUT FROM THE FRONT, keeping the newest — `sessionOutput`'s lesson, for the
  // same reason: the front of the recent window is the least recent thing in
  // it, and "what is happening now" is the whole point of the section.
  const activityOverflow = rendered.length > SNIPPET_CHAR_CAP;
  const activity = {
    text: activityOverflow
      ? ACTIVITY_TRIM_MARKER +
        '\n\n' +
        sliceTail(rendered, SNIPPET_CHAR_CAP - ACTIVITY_TRIM_MARKER.length - 2)
      : rendered,
    truncated: activityOverflow || tail.length < blocks.length || tail.some(derivationCut),
  };

  // ── Where it left off ───────────────────────────────────────────────────
  const lastProse = [...blocks]
    .reverse()
    .find((b) => b.kind === 'assistant' && !b.sidechain && !b.fromApp && (b.text ?? '').trim());
  // A turn that failed is where it stands now; the reply is from before that.
  const failure = standingFailure(blocks);
  // `!sidechain` on both: a subagent's closing sentence is not what THIS
  // session last said, and its last tool call is not what this session last
  // did. `renderBlock` marks a subagent line in the activity section; a bare
  // "Last action:" here has nowhere to carry that mark, so the honest move is
  // to answer about the main conversation only.
  const lastTool = [...blocks]
    .reverse()
    .find((b) => b.kind === 'tool' && b.tool && !b.sidechain);
  // THE PROSE IS CAPPED, THE ACTION IS NOT, and the order matters: capping the
  // joined string would let a long closing paragraph push "Last action:" off
  // the end entirely. The action is one short line and is the more actionable
  // of the two — "it was editing X when it stopped" is what the next session
  // needs to know — so it is the one that always survives.
  const stateParts: string[] = [];
  const failed = cap(failure ? failureLine(failure) : '', STATE_CHAR_CAP);
  if (failed.text) stateParts.push(failed.text);
  const prose = cap((lastProse?.text ?? '').trim(), STATE_CHAR_CAP);
  if (prose.text && failed.text) stateParts.push('What the AI said last, before that:');
  if (prose.text) stateParts.push(prose.text + (lastProse && isUnfinished(lastProse) ? STILL_ANSWERING : ''));
  if (lastTool?.tool) {
    stateParts.push(`Last action: ${lastTool.tool.name} ${lastTool.tool.summary}`.trimEnd());
  }
  const state = {
    text: stateParts.join('\n\n'),
    // `derivationCut` on both: a closing message long enough to hit
    // `PACKAGE_CAPS.text`, or a last action whose summary hit `summary`, was
    // cut before this function ever saw it.
    truncated:
      failed.truncated ||
      prose.truncated ||
      (lastProse !== undefined && derivationCut(lastProse)) ||
      (lastTool !== undefined && derivationCut(lastTool)),
  };

  const sections: PackageSection[] = [
    section('goal', 'Goal', goal),
    section('instructions', 'What the user asked for along the way', instructions),
    section('plan', 'Plan / todo state', plan),
    section('files', 'Files touched', files_),
    section('activity', 'Recent activity', activity),
    section('state', 'Where it left off', state),
  ];

  const own = ownWords(src);
  // `compacted` counts as `recent` for the reason above: the CLI compacted
  // this conversation, so there IS older history not included here — which is
  // exactly what `COVERAGE_LINE.recent` says, and it also switches every
  // section's empty sentence to its hedged form, which is where the lie was.
  const older = src.cut || compacted ? 'recent' : src.sinceStart ? 'since-start' : undefined;
  const otherAi = src.oneAi === true || ranOnAnotherAi(blocks);
  const leftOut = [
    // two things are missing then, and the coverage names only the one
    ...(older && otherAi ? [WITH_ANOTHER_AI] : []),
    ...(later.length > keptInstructions.length ? [earlierInstructions(later.length - keptInstructions.length)] : []),
    ...(own.clipped ? [longMessageEnds(own.clipped)] : []),
  ];

  return {
    session: src.session,
    coverage: src.unreadable ? 'unreadable' : (older ?? (otherAi ? 'one-ai' : 'whole')),
    sections,
    ...(leftOut.length > 0 ? { leftOut } : {}),
    ...(src.notOpened !== undefined ? { notOpened: src.notOpened } : {}),
    ...(src.asleep ? { asleep: src.asleep } : {}),
    own,
    tokens: sections.reduce((n, s) => n + s.tokens, 0),
  };
}

/**
 * What a section says when the transcript held nothing for it.
 *
 * A SENTENCE RATHER THAN A BLANK, on every section, because the reader is a
 * model about to act: "no file was read or changed" is a fact it can use, and
 * an empty heading is an ambiguity it will resolve by guessing. This is also
 * what makes "a transcript with no tool calls still yields a usable package"
 * true of the rendered document and not just of the object.
 *
 * `coverage` changes two of them, and the distinction is the point: a package
 * that read the WHOLE conversation and found no opening prompt is describing a
 * session that has not been asked anything yet, while one that read only the
 * recent end is describing its own blind spot. Printing the second sentence in
 * the first case would invent a missing history that does not exist.
 */
export function emptySection(id: SectionId, coverage: ContextPackage['coverage']): string {
  // EVERY coverage-sensitive section branches, and the review that found two of
  // them unhedged is why this is one predicate rather than a per-case judgement
  // call: `plan` and `state` each read as a fact about the SESSION ("kept no
  // todo list", "has not said anything yet") when all they knew was how far
  // back the read went. `sessionContext`'s doc justifies the entire 2 MB budget
  // by calling exactly that sentence a confident wrong answer, so leaving the
  // sentence itself unhedged made the budget the only thing standing between
  // the package and the lie.
  // "…in the part of the conversation this covers" is vacuous under a `Covers:
  // nothing` header — it reads as though something WAS covered. The preamble
  // carries the weight, but six sections quietly implying otherwise undercut it.
  if (coverage === 'unreadable') return '_Not known — the transcript could not be read._';
  const partial = coverage !== 'whole';
  switch (id) {
    case 'goal':
      return partial
        ? '_The opening prompt is not in the part of the conversation this covers._'
        : '_This session has not been given a prompt yet._';
    case 'instructions':
      return partial
        ? '_No further instructions in the part of the conversation this covers._'
        : '_The user has given no instructions beyond the opening prompt._';
    case 'plan':
      return partial
        ? '_No todo list in the part of the conversation this covers._'
        : '_This session kept no todo list._';
    case 'files':
      return partial
        ? '_No file was read or changed in the part of the conversation this covers._'
        : '_No file has been read or changed._';
    case 'activity':
      return partial
        ? '_Nothing readable in the part of the conversation this covers._'
        : '_This session has produced no readable output._';
    case 'state':
      return partial
        ? '_Nothing in the part of the conversation this covers says where it left off._'
        : '_The session has not said anything yet._';
  }
}

/**
 * What the document says about its own reach.
 *
 * The `unreadable` line is deliberately blunt. Every section below it will read
 * as "the session has done nothing", and a model handed that WITHOUT this line
 * would conclude something false about the work rather than something true
 * about the read.
 */
export const COVERAGE_LINE: Record<ContextPackage['coverage'], string> = {
  whole: 'the whole conversation',
  recent:
    'the most recent part of the conversation — there is older history not included here',
  'since-start':
    'only what was said since the app was last started, or this session was last started in it — ' +
    'its AI could not reopen the earlier conversation, so anything said before that is not included here',
  'one-ai':
    'what was said with one AI — this session has run on another AI too, and that part is not included here',
  unreadable:
    '**nothing — this session\'s transcript could not be read.** The empty sections below ' +
    'say what this handoff could not see, NOT what the session did. Do not conclude from ' +
    'them that no work was done.',
};

/** How `leftOut` names the instructions that are not in the document. */
export const earlierInstructions = (n: number): string => `${n} earlier instruction${n === 1 ? '' : 's'}`;

/** ...and the user's messages that are in it without their end. */
export const longMessageEnds = (n: number): string => `the end of ${n} very long message${n === 1 ? '' : 's'}`;

/** ...and the part of a card that is another conversation, where the coverage does not say it. */
export const WITH_ANOTHER_AI = 'what was said with another AI in this session';

/** `COVERAGE_LINE`, and the other AI: for a document that has not all of the package. */
export function shortCoverageLine(pkg: ContextPackage): string {
  const line = COVERAGE_LINE[pkg.coverage];
  return pkg.coverage !== 'unreadable' && pkg.leftOut?.includes(WITH_ANOTHER_AI) ? `${line}. Left out here: ${WITH_ANOTHER_AI}` : line;
}

/** The line of a document that says why the session's AI has nothing to show: it did not open, or it sleeps. */
export function notOpenedLines(pkg: ContextPackage): string[] {
  if (pkg.asleep) return [`- **It is asleep:** ${ASLEEP_UNREAD}`];
  return pkg.notOpened === undefined ? [] : [`- **Its AI did not open:** ${pkg.notOpened}`];
}

/** `COVERAGE_LINE`, and what is missing all the same. */
function coverageLine(pkg: ContextPackage): string {
  if (!pkg.leftOut?.length || pkg.coverage === 'unreadable') return COVERAGE_LINE[pkg.coverage];
  const read = pkg.coverage === 'whole' ? 'the conversation, but not all of it' : COVERAGE_LINE[pkg.coverage];
  return `${read}. Left out here: ${pkg.leftOut.join(', ')}`;
}

/**
 * Group a number without `toLocaleString` — see the header on byte-stability.
 *
 * `Intl` formats to the machine's locale, so the same package would render
 * `1,234` on one of the user's computers and `1.234` on another. This one
 * always groups with a comma because the document is English.
 */
function groupDigits(n: number): string {
  const s = String(Math.max(0, Math.floor(n)));
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ',';
    out += s[i];
  }
  return out;
}

/**
 * The package as the provider-neutral markdown handoff doc §5.5 asks for.
 *
 * MARKDOWN AND NOT JSON because of who reads it: this text is injected into
 * another session's conversation as a prompt, sometimes a *different vendor's*
 * (§5.5's cross-provider handoff), and prose with headings is the one format
 * every model handles natively. The structured object stays available for the
 * drop dialog, which needs the per-section sizes rather than the text.
 *
 * The preamble is not decoration. A model handed a document titled "Goal /
 * Plan / Files touched" will assume a person or a capable summarizer wrote it,
 * and will treat the "Plan" as reasoning rather than as a checklist copied out
 * of a file. Saying plainly that this was extracted mechanically is what makes
 * the rest of it safe to trust at the level it deserves — §5.5's honesty rule,
 * stated to the reader that actually consumes this.
 */
export function renderPackage(pkg: ContextPackage): string {
  const lines: string[] = [];
  // FLATTENED (#799 review). A card title is the user's, but it lands in the
  // heading of a document another model reads — and nothing on the rename paths
  // normalises whitespace, so a newline in a title would break the header. Same
  // helper, same reason, as the sibling message's own attribution line. It is
  // identity for every ordinary title, so byte-stability is untouched.
  // `mentionLabel`, not `@Name` (#832). The heading is part of a PROMPT, and
  // the CLI resolves `@word` in a prompt against the receiving session's folder
  // — a session titled after its project is very likely to name a real directory
  // there, so our own header was a live file mention that would list it. The
  // non-`@` form is the one #798 already chose for the user's own prose, for
  // this exact reason; DESIGN §5.5's "Context from @A" wording moved with it.
  lines.push(`# Context from ${mentionLabel(cleanSenderName(pkg.session.name))}`);
  lines.push('');
  lines.push(
    'This handoff was extracted mechanically from the session transcript — no model ' +
      'wrote it. It reports what the conversation *contains*, not what it meant, so ' +
      'treat it as notes rather than as a briefing.'
  );
  lines.push('');
  lines.push(`- **Session:** ${pkg.session.name} (${pkg.session.providerId})`);
  lines.push(`- **Folder:** ${pkg.session.folder}`);
  lines.push(`- **Covers:** ${coverageLine(pkg)}`);
  lines.push(...notOpenedLines(pkg));
  lines.push(`- **Estimated size:** ~${groupDigits(pkg.tokens)} tokens of content`);
  for (const s of pkg.sections) {
    lines.push('');
    lines.push(`## ${s.title}`);
    lines.push('');
    lines.push(s.text.trim() === '' ? emptySection(s.id, pkg.coverage) : s.text);
  }
  // A trailing newline, so appending this to a composer's draft never joins the
  // last line of the handoff to whatever the user types next.
  return lines.join('\n') + '\n';
}

// A folder's PAST CONVERSATIONS, described well enough to recognise (P2-E20-01,
// §5.33).
//
// switchboard can only open a conversation some card already points at — a
// handful of the 3,037 transcripts on the owner's machine. This module is the
// listing that makes the rest reachable: ids, when they were last active, and
// the one thing `listConversations` cannot answer, WHICH CONVERSATION IT IS.
//
// ── IT IS A DESCRIPTION LAYER, NOT A SECOND SCANNER ────────────────────────
//
// The ids, the mtimes and the 500-entry refusal are `listConversations`' and are
// used as they are. What is added here is a bounded read of each transcript's
// HEAD, and that is the whole cost of this feature — so the rules about what may
// be read are stated once, here, rather than per caller. #722's activity report
// wants the same scan over a date range and should grow from this module rather
// than starting a second one (§5.33 says so explicitly).
//
// ── WHAT ONE HEAD WINDOW CAN ANSWER, MEASURED ──────────────────────────────
//
// Probed 2026-09-16 over the 200 most recently written transcripts on the
// owner's machine (`spike/findings/e20-836-transcript-head.md`), reading only
// the first `PACKAGE_HEAD_BYTES`:
//
//   * `cwd`      — 200/200, first carried on average at line 2.0
//   * `ai-title` — 192/200, the LAST one never later than line 18, and not one
//                  transcript carried two
//   * a real first user prompt — 200/200
//   * neither a title nor a prompt — 0/200
//
// So one window answers both questions for every transcript sampled, and the
// title is at the very front rather than scattered — which is why there is no
// tail read here and no second pass. The three transcripts whose `ai-title` sits
// PAST the window (found by scanning those files whole) fall back to their first
// prompt, which is what the CLI's own picker shows anyway, so they are described
// rather than blank.
//
// `summary` is measured at 0/200 and is not a source — anything built on it
// would render blank for every conversation on this machine (§5.33).
//
// ── FAIL-OPEN (P6) ─────────────────────────────────────────────────────────
//
// A transcript that will not read is a row with no description, never a lost
// listing: the id, the folder and the last-active time are still true, and the
// user can still recognise a conversation by when they had it.
import { errorText } from '../../shared/error-text';
import { clipCodeUnits } from '../../shared/clip-text';
import fs from 'fs';
import path from 'path';
import {
  ConversationHistory,
  ConversationHistoryRequest,
  ConversationRow,
  MAX_HISTORY_ROWS,
} from '../../shared/session-history';
import { commandInvocation } from '../../shared/command-invocation';
import { blocksFrom } from '../sessions/transcript-blocks';
import { PACKAGE_CAPS, promptText } from '../sessions/context-package';
// The head budget belongs to the question "where does the opening prompt live",
// which `SessionQueries` asked first (#766) and sized against a real fixture.
// Imported rather than re-chosen: two budgets for one window is how the picker
// and the context package would come to disagree about which conversations have
// an opening prompt at all.
import { PACKAGE_HEAD_BYTES } from '../sessions/queries';
import { readTranscriptHead } from '../feed/history';
import { isConversationId, listConversations, MAX_LISTED_CONVERSATIONS, samePath, slugsForCwd } from './paths';
// `filedFolder` lives with the resume path's by-id lookup (#1664), so History
// and resume cannot disagree about where a conversation is filed
import { filedFolder } from './locate';
export { FILED_TAIL_BYTES } from './locate';
import { LABEL_PROMPT_OPENING } from '../sessions/ai-label';

/** What this module needs from the rest of the app, injected rather than imported. */
export interface HistoryDeps {
  /**
   * Where the provider writes transcripts — the host's already-resolved root.
   *
   * Passed in rather than read from the Claude adapter, for the reason
   * `start-plan.ts` resolves it once per session start (#432): a listing that
   * answered about a different directory than the resume path reads would offer
   * conversations that cannot be opened.
   */
  projectsRoot: string;
  /**
   * The provider's `titles` capability (§5.3), injected.
   *
   * NOT an import of `readAiTitle`. This module lives under `transcripts/` and
   * must not know which CLI wrote the file — an adapter is what knows that a
   * title is spelled `ai-title`, and importing the Claude adapter here would
   * invert exactly the seam `paths.ts` was split out to establish. A provider
   * with no titles simply has every row described by its first prompt.
   */
  readTitle?: (line: Record<string, unknown>) => string | undefined;
  /**
   * Every conversation id a card already holds — heads, ancestors and ceded
   * ids alike.
   *
   * A picked conversation that another card is in must not be opened twice:
   * plain `--resume` APPENDS to the transcript rather than forking it (measured
   * 2026-08-15, recorded in the Claude adapter), so two cards in one
   * conversation means two cards writing one file. The rows say which, and the
   * create path refuses it again — the UI's answer is a courtesy, not the
   * guard.
   */
  claimed: () => string[];
  /**
   * The asking card's own conversations (#1550): the one it is in, and the one
   * it left at its last history pick. Rows matching them say so, and the `left`
   * row is moved to the top — it is the way back, and it was there all along
   * looking exactly like its neighbours.
   */
  here?: { current?: string; left?: string };
  /**
   * The conversations the user pinned (issue 1657): id to when it was pinned.
   * Their rows say so, and a pinned conversation is listed EVEN PAST THE ROW
   * CAP: an old thread buried under weeks of newer ones is exactly what a pin
   * is for, so being among the newest `limit` cannot be the condition.
   */
  pinned?: ReadonlyMap<string, number>;
}

/**
 * How many project directories the all-projects scope will enumerate.
 *
 * The owner's root holds 3,037 transcripts across hundreds of directories, and
 * this runs on the main process. The cap is on DIRECTORIES rather than bytes
 * because enumerating one is a `readdir` plus a `stat` per entry, and the rows
 * that survive the newest-first sort come from a handful of them.
 */
export const MAX_HISTORY_DIRS = 400;

/** A described row, cached against the file identity it was derived from. */
interface Described {
  size: number;
  mtimeMs: number;
  /** where the conversation is FILED now: see `filedFolder` */
  folder: string;
  description: string;
  descriptionFrom: ConversationRow['descriptionFrom'];
}

/**
 * Descriptions, keyed by transcript path and invalidated on `(size, mtimeMs)`.
 *
 * The same shape and the same reason as the watcher's `headCache`: reopening
 * the picker on a folder nothing has written to is free, and a conversation
 * that HAS been written to is re-read because its title may have arrived since.
 * Cleared wholesale at the ceiling rather than evicted one by one — this is a
 * cache over a user's history, not a hot loop, and a simple bound is one fewer
 * thing to get wrong.
 */
const cache = new Map<string, Described>();
const CACHE_MAX = 1_000;

/** Drop the memoised descriptions. Exported for tests, which need to prove the
 *  cache is keyed on file identity rather than merely that it returns. */
export function clearHistoryCache(): void {
  cache.clear();
}

/**
 * The past conversations for a scope, newest first.
 *
 * Synchronous on purpose, and bounded by the two caps above rather than by
 * time: the caller (`transcripts:history`) is async and yields around it, which
 * is what keeps the UI responsive. Making the file reads async would interleave
 * them with the very `readdir`s they depend on for no measured gain.
 */
export function listHistory(req: ConversationHistoryRequest, deps: HistoryDeps): ConversationHistory {
  const limit = Math.max(1, Math.min(req.limit ?? MAX_HISTORY_ROWS, MAX_HISTORY_ROWS));
  const found =
    req.scope === 'all' ? everyProject(deps.projectsRoot) : oneFolder(deps.projectsRoot, req.folder);
  if (found.status !== 'ok') return found;
  // Newest first, then capped — so the cap takes the most recent conversations
  // rather than whichever directory was enumerated first.
  //
  // ⚠️ CAPPED BY ROWS KEPT, NOT BY FILES READ (#1088). This used to slice the
  // newest `limit` files and describe those — and on the owner's machine 60 of
  // the newest 70 were not conversations at all (see `notAConversation`), so
  // dropping them after the slice would have left a list a fifth the length
  // it claimed. The walk goes on until `limit` real rows are in hand.
  const sorted = found.files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const ctx = rowContext(req, deps);
  const pinned = ctx.pinned;
  const rows: ConversationRow[] = [];
  let visited = 0;
  let pinnedListed = 0;
  for (const f of sorted) {
    if (rows.length >= limit) break;
    visited += 1;
    const row = rowFor(f, ctx);
    if (!row) continue;
    rows.push(row);
    if (row.pinned) pinnedListed += 1;
  }
  // PINNED ROWS PAST THE CAP (issue 1657). Only the files the walk above never
  // reached, only the pinned ids among them, and only until every pin is found
  // or `limit` more rows are in: the pins are capped, so this describes a
  // handful of files, never the rest of the folder. The folder list is given
  // EVERY folder's pins too (issue 1787: a pin made under the main folder marks
  // its row in the worktree's own list), which costs a set lookup per file
  // left, and describes only the pinned ones.
  //
  // Marked `pinnedExtra` (issue 1748): they are not among the newest rows, and
  // the picker's "Showing the N most recent" must not count them as if they were.
  if (pinned.size > pinnedListed) {
    let extra = 0;
    for (const f of sorted.slice(visited)) {
      if (pinnedListed >= pinned.size || extra >= limit) break;
      if (!pinned.has(f.nativeId)) continue;
      const row = rowFor(f, ctx);
      if (!row) continue;
      rows.push({ ...row, pinnedExtra: true });
      pinnedListed += 1;
      extra += 1;
    }
  }
  // The way back goes FIRST (#1550). Only if the walk reached it: a left
  // conversation is usually among the newest (the card was just in it), and one
  // that was only looked at and is months old is not worth a second walk.
  const back = rows.findIndex((r) => r.here === 'left');
  if (back > 0) rows.unshift(...rows.splice(back, 1));
  return {
    status: 'ok',
    rows,
    truncated: found.truncated || sorted.length > visited,
    ...(found.truncated ? { projectsSkipped: true as const } : {}),
  };
}

/**
 * Rows for conversations PINNED IN `folder` that the CLI has since filed under
 * another folder (issue 1748): the agent moved into a worktree, and the CLI
 * moved the transcript with it (`spike/findings/1616-enter-worktree.md`).
 *
 * The caller found the files (by id, across every project directory: see
 * `findConversations`); this only describes them, the way the list's own rows
 * are described, and with the folder each is FILED under now, because that is
 * where it resumes. A file sitting in `folder`'s own directory is skipped: the
 * list has already looked at those and decided.
 *
 * Every row is pinned, `pinnedExtra` (it is not one of this folder's newest)
 * and `filedElsewhere` (its folder is not the one the list is about).
 */
export function pinnedRowsElsewhere(
  folder: string,
  files: readonly { nativeId: string; file: string; mtimeMs: number }[],
  deps: HistoryDeps
): ConversationRow[] {
  const ctx = rowContext({ scope: 'all' }, deps);
  const own = new Set(slugsForCwd(folder));
  const rows: ConversationRow[] = [];
  for (const f of files) {
    if (!ctx.pinned.has(f.nativeId)) continue;
    if (own.has(path.basename(path.dirname(f.file)).toLowerCase())) continue;
    // `scope: 'all'`: the row's folder is the one the file names, never the
    // asking folder; a file that names none is not one we can say where it lives
    const row = rowFor(f, ctx);
    if (!row) continue;
    rows.push({ ...row, pinnedExtra: true, ...(samePath(row.folder, folder) ? {} : { filedElsewhere: true as const }) });
  }
  return rows;
}

/** What `rowFor` needs, worked out once per answer. */
interface RowContext {
  req: ConversationHistoryRequest;
  deps: HistoryDeps;
  claimed: Set<string>;
  pinned: ReadonlyMap<string, number>;
}

function rowContext(req: ConversationHistoryRequest, deps: HistoryDeps): RowContext {
  return { req, deps, claimed: new Set(safely(deps.claimed, [])), pinned: deps.pinned ?? new Map<string, number>() };
}

function rowFor(f: Found['files'][number], { req, deps, claimed, pinned }: RowContext): ConversationRow | undefined {
  const d = describe(f.file, deps.readTitle);
  if (notAConversation(d)) return undefined;
  // The FOLDER-scoped answer knows its own folder and says so even when the
  // transcript's `cwd` could not be read — the caller named it, and a row
  // that cannot say where it belongs cannot be opened. The all-projects scope
  // has no such authority: a transcript whose `cwd` is unreadable is dropped
  // there rather than guessed at from the directory name, which is
  // `slugForCwd`'s output and not invertible.
  const folder = req.scope === 'all' ? d.folder : (req.folder ?? d.folder);
  if (!folder) return undefined;
  const isClaimed = claimed.has(f.nativeId);
  // ...but the caller's authority stops at a transcript that SAYS it ran
  // somewhere else (#1487): `my_app` and `my-app` share a directory, and a
  // sibling's row opened here would resume in the wrong working tree.
  if (req.scope !== 'all' && req.folder && d.folder && !samePath(d.folder, req.folder)) return undefined;
  const pinnedAt = pinned.get(f.nativeId);
  return {
    nativeId: f.nativeId,
    folder,
    description: d.description,
    descriptionFrom: d.descriptionFrom,
    lastActiveMs: f.mtimeMs,
    claimed: isClaimed,
    // A way back another card has taken since is no way back: it gets the
    // ordinary "already open" row, not a mark pointing at a door that is shut.
    ...(f.nativeId === deps.here?.current
      ? { here: 'current' as const }
      : f.nativeId === deps.here?.left && !isClaimed
        ? { here: 'left' as const }
        : {}),
    ...(pinnedAt !== undefined ? { pinned: true as const, pinnedAt } : {}),
  };
}

/**
 * Is this transcript something nobody would ever want to reopen? (#1088)
 *
 * The owner, on the history picker: *"It lists all sorts of crap in there."*
 * Measured on this repo's folder (`spike/probes/1088/`), 300 rows:
 *
 *   * the app's OWN task-label requests, each saved by the CLI as a
 *     conversation of its own — 60 of the 70 newest rows. They are not saved
 *     any more (`CONTAINED_ARGS`), but the ones already on disk are, and no
 *     one should have to scroll past last month's to reach their own work;
 *   * a conversation whose only content is `/clear` — what is left behind
 *     when a session is cleared and then never prompted. There is nothing in
 *     it to go back to.
 *
 * ⚠️ NARROW ON PURPOSE. Only a PROMPT-described row can match: a conversation
 * with a title is one the CLI itself thought worth naming. And only `/clear`
 * exactly — `/next-item 818` is a real thing somebody did, and #846 decided a
 * row should say so rather than be blank.
 */
function notAConversation(d: { description: string; descriptionFrom: ConversationRow['descriptionFrom'] }): boolean {
  if (d.descriptionFrom !== 'prompt') return false;
  const text = d.description.trim();
  return text.startsWith(LABEL_PROMPT_OPENING) || text === '/clear';
}

/** One folder, through the existing listing — including its refusals. */
function oneFolder(
  projectsRoot: string,
  folder: string | undefined
): Found | { status: 'unknown'; reason: string } {
  if (!folder) return { status: 'unknown', reason: 'no folder was named' };
  const listed = listConversations(projectsRoot, folder);
  // `unknown` is passed straight through — a directory we could not read, or one
  // past MAX_LISTED_CONVERSATIONS. §5.33: reported as unscannable, never
  // silently truncated.
  if (listed.status !== 'ok') return listed;
  return { status: 'ok', files: listed.conversations, truncated: false };
}

interface Found {
  status: 'ok';
  files: { nativeId: string; file: string; mtimeMs: number }[];
  truncated: boolean;
}

/**
 * Every project directory under the root.
 *
 * A directory past `MAX_LISTED_CONVERSATIONS` is SKIPPED here rather than
 * failing the whole answer, which is the one place this departs from
 * `listConversations`' all-or-nothing refusal — and deliberately: refusing to
 * show the user any history at all because one unrelated project has 6,000
 * conversations in it would be a worse answer than a complete list of the other
 * three hundred. It is not silent: `truncated` says so and the picker tells the
 * user, which is the property §5.33 actually asks for.
 */
function everyProject(projectsRoot: string): Found | { status: 'unknown'; reason: string } {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(projectsRoot, { withFileTypes: true });
  } catch (err) {
    // `unknown` even for ENOENT, for `conversationDirs`' reason: a missing root
    // is evidence we are not looking where the CLI writes, not evidence that the
    // user has no history.
    return { status: 'unknown', reason: `${projectsRoot}: ${errorText(err)}` };
  }
  const all = entries.filter((d) => d.isDirectory());
  let truncated = all.length > MAX_HISTORY_DIRS;
  // NEWEST PROJECTS FIRST, and that is the whole reason this costs a stat per
  // directory. The ROW cap is carefully newest-first, but a directory cap taken
  // in `readdir` order is filesystem order — unrelated to recency — so on a root
  // with more than `MAX_HISTORY_DIRS` projects the one dropped could be the one
  // worked in this morning, with only "some projects were skipped" to show for
  // it. A project directory's mtime moves when a conversation in it is created,
  // which is close enough to "recently used" for choosing what to look at.
  const dirs = all
    .map((d) => {
      const full = path.join(projectsRoot, d.name);
      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(full).mtimeMs;
      } catch {
        // Unreadable: sorts last rather than being dropped here, so it still
        // gets its turn if there is room, and still reports through `truncated`
        // if its listing fails below.
      }
      return { full, mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, MAX_HISTORY_DIRS);
  const files: Found['files'] = [];
  for (const { full: dir } of dirs) {
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      // One unreadable project directory is not a reason to refuse the rest.
      truncated = true;
      continue;
    }
    if (names.length > MAX_LISTED_CONVERSATIONS) {
      truncated = true;
      continue;
    }
    for (const name of names) {
      // `subagents/` never arrives here: a subagent transcript lives one
      // directory deeper (`<project>/subagents/agent-*.jsonl`), and this reads
      // only the direct children that end in `.jsonl`. Pinned by a test, because
      // the day this recurses is the day 68,997 sidechain files join the list.
      if (!name.toLowerCase().endsWith('.jsonl')) continue;
      const nativeId = name.slice(0, -'.jsonl'.length);
      if (!isConversationId(nativeId)) continue;
      const file = path.join(dir, name);
      try {
        const st = fs.statSync(file);
        if (st.isFile() && st.size > 0) files.push({ nativeId, file, mtimeMs: st.mtimeMs });
      } catch {
        // vanished or unreadable between the readdir and the stat — not in the
        // list, and not a reason to fail the other three hundred directories
      }
    }
  }
  return { status: 'ok', files, truncated };
}

/**
 * What one transcript IS, from a bounded read of its head.
 *
 * Two answers from one window (see the header's measurements): the `cwd` it was
 * recorded in, and a description — the provider's own title when it has one,
 * else the first user prompt.
 */
function describe(
  file: string,
  readTitle: HistoryDeps['readTitle']
): { folder: string; description: string; descriptionFrom: ConversationRow['descriptionFrom'] } {
  let id: { size: number; mtimeMs: number };
  try {
    const st = fs.statSync(file);
    id = { size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return { folder: '', description: '', descriptionFrom: 'none' };
  }
  const hit = cache.get(file);
  if (hit && hit.size === id.size && hit.mtimeMs === id.mtimeMs) {
    return { folder: hit.folder, description: hit.description, descriptionFrom: hit.descriptionFrom };
  }
  const head = readTranscriptHead(file, PACKAGE_HEAD_BYTES);
  let folder = '';
  let title: string | undefined;
  for (const entry of head.entries) {
    if (!folder && typeof entry.cwd === 'string' && entry.cwd) folder = entry.cwd;
    // The LAST title in the window wins. Measured: no sampled transcript carries
    // two, so this is about the contract rather than the data — a title the CLI
    // revised is a title it changed its mind about, and showing the earlier one
    // would describe the conversation as it was first understood.
    if (readTitle) {
      const t = safely(() => readTitle(entry), undefined);
      if (t) title = t;
    }
  }
  let description = title ?? '';
  let descriptionFrom: ConversationRow['descriptionFrom'] = title ? 'title' : 'none';
  if (!description) {
    // Only when there is no title — 8/200 of the sample, so the expensive path
    // is also the rare one. `promptText` rather than "the first line whose type
    // is user": it already excludes `isMeta` plumbing, `tool_result` carriers
    // and a subagent's sidechain brief, and renders an attachment-only opening
    // turn as words. A second first-prompt rule here would drift from the one
    // `SessionQueries` already uses.
    const first = safely(() => {
      // ONE pass, two answers. Prose wins: `promptText` skips slash-command
      // invocations (#846), so a conversation that opens with `/clear` and then
      // asks a real question is described by the question — the whole point.
      //
      // The command is remembered as we go rather than found by a second walk
      // over the same window: a second `blocksFrom` would re-parse 128 KB for
      // the 8-in-200 no-title rows, and two loops over one window is how the
      // two rules would eventually drift apart.
      let command: string | undefined;
      for (const block of blocksFrom(head.entries, PACKAGE_CAPS)) {
        const text = promptText(block);
        if (text !== undefined) return text;
        // NOTHING BUT COMMANDS is a real conversation shape, and this is the
        // difference between a useful row and a blank one. A row must say
        // something, so it says what the user actually ran — `/clear`,
        // `/next-item 818`. The context package deliberately does NOT do this:
        // a session goal of "/clear" is worse than admitting there is none.
        //
        // A LEADING `/clear` DOES NOT GET TO BE THE NAME (#1088) when a later
        // command can be. A session cleared and then driven by a skill —
        // `/clear`, then `/startup …` — is a real day's work, and it was
        // listed as "/clear", indistinguishable from a session that was
        // cleared and abandoned. The first command that is NOT `/clear`
        // wins; `/clear` is the answer only when it is all there is, and
        // `notAConversation` then leaves that row out.
        if ((!command || command === '/clear') && block.kind === 'user' && !block.sidechain) {
          command = commandInvocation(block.text ?? '') ?? command;
        }
      }
      return command;
    }, undefined);
    if (first) {
      description = first;
      descriptionFrom = 'prompt';
    }
  }
  // WHERE IT IS FILED, not only where it started (#1647): the CLI moves the
  // file when the agent enters a worktree, and a worktree removed while the
  // agent was still in it leaves the conversation filed under that worktree.
  if (folder) folder = filedFolder(file, folder) ?? folder;
  const described: Described = { ...id, folder, description: trim(description), descriptionFrom };
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(file, described);
  return {
    folder: described.folder,
    description: described.description,
    descriptionFrom: described.descriptionFrom,
  };
}

/**
 * A row's worth of words.
 *
 * Bounded HERE rather than in the renderer because it crosses IPC: a
 * conversation opening with a 40 KB pasted stack trace would otherwise send all
 * of it to draw one line of text, three hundred times over.
 */
const DESCRIPTION_CHARS = 200;

function trim(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > DESCRIPTION_CHARS ? `${clipCodeUnits(flat, DESCRIPTION_CHARS - 1)}…` : flat;
}

/** Run an injected dependency, treating a throw as its empty answer (P6) — the
 *  same guard `queries.ts` uses, and for the same reason: the never-throw
 *  promise this module makes cannot be kept by trusting code it does not own. */
function safely<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

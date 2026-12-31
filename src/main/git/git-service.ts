// GitService (P1-E5-01): status + diff via the system git binary, parsed
// models, graceful everywhere — a session folder that isn't a repo yields
// { isRepo: false }, never an error dialog.
//
// GRACEFUL IS NOT THE SAME AS SILENT (#785). "A machine without git" used to be
// in that sentence, alongside a damaged repository, a permission error and
// #776's deliberate refusal, and all of them came back as `{ isRepo: false }`
// and drew as "Not a git repository". `status()` now carries `unreadable` for
// the cases where we could not find out; only the folder that really is not a
// repository answers plainly.
import { ChildProcess, execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
// Shared with the one-shot CLI runner (#758) rather than copied into it — see
// that module's header for the second measured launcher case.
import { endTree, killTree } from '../transport/kill-tree';
import { noteGitStart, trackChild } from '../diagnostics/live-children';
import { CHECK_ATTR_ARGS, checkAttrInput, parseCheckAttr } from './git-attributes';
import {
  type GitCommit,
  type GitLogQuery,
  appliedPath,
  diffBaseFor,
  isRev,
  logArgs,
  parseLog,
} from './git-log';
import {
  type GitWriteResult,
  batchPaths,
  discardTrackedArgs,
  discardUntrackedArgs,
  planDiscard,
  refused,
  stageArgs,
  unstageArgs,
  writePaths,
} from './git-write';
import {
  type CommitOptions,
  COMMIT_BUDGET_MS,
  commitArgs,
  commitRefusal,
  emptyMessageRefusal,
  isCommittableMessage,
} from './git-commit';
import { type MergeHow, type MergeLosses, holdsBlob, listed } from './merge-keep';
import { type Hunk, applyArgs, hunkDiffArgs, isZeroContext, parseDiff } from './git-hunks';
import {
  type GitBudget,
  type GitDeadline,
  type GitLane,
  type Leave,
  asShown,
  asUserStep,
  gitBudget,
  gitDeadline,
  gitEach,
  gitGate,
  gitLane,
  statusLine,
} from './git-gate';
import { watchDeletion } from './still-deleting';
import { parseWorktreeList } from './worktree-list';
import {
  isAbsoluteLocal,
  parseBranchRefs,
  parseShortstat,
  pickDefaultBase,
  resolveBaseSetting,
  worktreeAddArgs,
} from './worktree-git';
import { pathKey, type ProjectBranches, type WorktreeInfo } from '../../shared/projects';
import { clipCodeUnits } from '../../shared/clip-text';
import {
  type DiffSkipReason,
  type FileVersions,
  MAX_DIFF_FILE_BYTES,
  looksBinary,
} from '../../shared/file-versions';
import { SNIFF_BYTES } from '../fs/read-file';
import { openRegularFile } from '../fs/open-regular-file';
import { decodeDiffSides } from '../fs/text-encoding';
import {
  NETWORK_BUDGET_MS,
  backgroundFetchEnv,
  checkoutArgs,
  createBranchArgs,
  fetchArgs,
  isBranchName,
  networkEnv,
  pullArgs,
  pushArgs,
  refusedBranch,
} from './git-remote';
import {
  type FileStats,
  type NumStat,
  mergeNumstats,
  numstatArgs,
  parseNumstat,
  pathspecBatches,
} from './git-numstat';
import { parseStatusV2 } from './git-status-parse';
import { foldSeparators } from './git-paths';
import { plainOrigin, repoMarkOf, type RepoMark } from '../../shared/moved-folder';
import { LS_TRACKED_ARGS, LS_UNTRACKED_ARGS, type LsFilesRun } from './git-ls-files';
import {
  type CommitFile,
  mergeCommitFiles,
  nameStatusArgs,
  parseNameStatus,
} from './git-commit-files';
import {
  CONFIG_LIST_SCOPED,
  EMPTY_TREE,
  type ScopedConfigEntry,
  configListForScope,
  filterGuardOverrides,
  gitlinkAt,
  gitlinkPaths,
  type GitlinkEntry,
  type GuardOpts,
  WHOLE_INDEX,
  guardArgs,
  overrideEnv,
  parseScopedConfig,
  parseUnscopedConfig,
} from './repo-config-guard';

export interface GitFileStatus {
  path: string;
  /** porcelain XY, e.g. "M.", ".M", "??" (untracked), "UU" (conflicted) */
  xy: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  /**
   * This file is in a merge conflict (E24 Git v2 item 6).
   *
   * ⚠️ **NEW, BECAUSE CONFLICTED FILES WERE NOT REPORTED AT ALL.** porcelain v2
   * puts an unmerged entry on its own `u ` line, and the parser matched only
   * `1 `, `2 ` and `? ` — so a file in a conflict was invisible in the Changes
   * tab and uncounted in the card header's badge, at the one moment a user most
   * needs to know which files are in trouble.
   *
   * Optional rather than required so no existing consumer has to change: both
   * `staged` and `unstaged` are `true` for a conflict, which is the honest answer
   * to each of those questions on its own.
   */
  conflicted?: boolean;
  /**
   * This row is a git SUBMODULE — a gitlink, not a file (issue 1615) — and what
   * porcelain v2 says about it: its checked-out commit moved, it has tracked
   * changes, it has untracked files. Absent on every ordinary file.
   *
   * Read from the status line git already printed, so a repository without
   * submodules pays nothing for it. What is INSIDE the submodule is a separate,
   * on-demand read: `GitService.submoduleChanges`.
   *
   * `conflict` is present only on a submodule in a merge conflict (issue
   * 2000): the commit each side records, `null` for a side that removed it.
   */
  submodule?: {
    commitChanged: boolean;
    modified: boolean;
    untracked: boolean;
    conflict?: { ours: string | null; theirs: string | null };
  };
}

export interface GitStatus {
  isRepo: boolean;
  /**
   * Why this answer is not a reading of the working tree (#785).
   *
   * ⚠️ **PRESENT ONLY WHEN WE COULD NOT FIND OUT.** Never on a successful read,
   * and never on an honest "this folder is not a repository".
   *
   * ⚠️ **BUT A CONSUMER READING `isRepo` ALONE IS NOW WRONG, AND THAT IS THE
   * POINT (#785 review).** This note used to claim the opposite — "every
   * consumer that has only ever read `isRepo` keeps exactly the meaning it had"
   * — which is false, deliberately, and by design: a damaged repository used to
   * answer `isRepo: false` and now answers `true`. `isRepo: false` still means
   * "not a repository" ONLY when `unreadable` is absent, and `isRepo: true`
   * with `unreadable` set is the exact shape of a clean checkout. Every reader
   * has to check. `GitContext` needed a new clause for precisely this, and the
   * comment asserting nobody did was the thing that would have hidden the next
   * one. Readers today: `lib/git-status`'s `gitPaneState`, `GitContext`, and
   * `SessionGrid`'s changed-file badge.
   *
   * Before this field, `status()` answered `{ isRepo: false, files: [] }` for
   * git missing, a damaged repository, a permission error, a `required` filter
   * that could not run and #776's deliberate refusal alike, and the pane drew
   * every one of them as **"Not a git repository"** — a confident wrong answer
   * about the user's project, which is the failure mode this codebase keeps
   * filing tickets about. `diff()` has thrown a reason since #764; this is
   * `status()` finally getting somewhere to put one.
   *
   * `isRepo` stays as honest as it can be beside it: `true` when `rev-parse`
   * had already answered `true` before the failure, `false` when we never got
   * that far. It is NOT a claim that the tree was read.
   *
   * The text is English and deliberately un-localized — half of these are git's
   * own message quoted back, and a translation invented for a sentence we are
   * quoting is a lie of a different kind. The renderer's one i18n string wraps
   * it; see `diff.unreadable`.
   */
  unreadable?: string;
  branch?: string;
  ahead?: number;
  behind?: number;
  files: GitFileStatus[];
  /**
   * Per-file `+/−`, keyed by the same path `files` uses (E24 Git v2 item 7).
   *
   * ⚠️ **PRESENT ONLY WHEN ASKED FOR, AND ABSENT IS NOT EMPTY.** `undefined` means
   * the caller did not pay for it; `{}` means it was asked and nothing has
   * changed. The sidebar needs the difference to tell "we have no numbers" from
   * "the numbers are zero" — which is the distinction this whole epic keeps being
   * corrected for.
   *
   * ⚠️ **AND IT RIDES ON `status()` RATHER THAN ON A CHANNEL OF ITS OWN, WHICH IS
   * THE WHOLE REASON IT IS HERE.** Two round trips would be two snapshots: the
   * file list from one moment and the numbers from another, drawn in the SAME ROW.
   * A row reading `+12 −3` beside a file that is no longer changed is exactly the
   * confident wrong answer this surface exists to stop giving. One call, one #776
   * guard, one moment.
   */
  stats?: Record<string, FileStats>;
}

// The diff's two sides, and the notice that replaces them when a side is too
// large or not text (#1655). The shape lives in `shared/` because the renderer
// draws the notice.
export type { FileVersions } from '../../shared/file-versions';

/**
 * One side of a diff: its text, or why it was not loaded (#1655).
 *
 * `absent` is a side that does not exist — a new file has no committed version,
 * a deleted one has nothing on disk — and is the EMPTY STRING Monaco needs to
 * draw an addition or a deletion. It is not a skip.
 *
 * `unreadable` is a disk side that EXISTS and could not be read (#1744), and is
 * deliberately not `absent`: an empty disk side draws as a deletion, and a file
 * another program has locked has not been deleted.
 */
type DiffSide =
  // BYTES, not text (issue 2022): the two sides are decoded together, so a
  // file saved in a legacy encoding reads the same way on both
  | { kind: 'text'; bytes: Uint8Array }
  | { kind: 'absent' }
  | { kind: 'skipped'; reason: Extract<DiffSkipReason, 'too-large' | 'binary'>; bytes: number }
  | { kind: 'unreadable'; reason: Extract<DiffSkipReason, 'unreadable' | 'not-a-file'> };

const EMPTY_BYTES = new Uint8Array(0);

/** Two sides into the wire shape: either side skipped skips the whole diff. */
function versionsOf(original: DiffSide, modified: DiffSide): FileVersions {
  // The disk / later side first: when both trip, the file as it is NOW is the
  // one the reader asked about, and the one the notice's button can open.
  // Only the disk side can be `unreadable` (#1744): a revision is read by git,
  // and a failed `git show` is an absence (see `blobSide`).
  if (modified.kind === 'unreadable') {
    return { original: '', modified: '', skipped: { reason: modified.reason, side: 'modified' } };
  }
  for (const [side, s] of [['modified', modified], ['original', original]] as const) {
    if (s.kind === 'skipped') {
      return { original: '', modified: '', skipped: { reason: s.reason, side, bytes: s.bytes } };
    }
  }
  const [before, after] = decodeDiffSides([
    original.kind === 'text' ? original.bytes : EMPTY_BYTES,
    modified.kind === 'text' ? modified.bytes : EMPTY_BYTES,
  ]);
  return { original: before, modified: after };
}

/**
 * `git log`'s answer (E24 Git v2 item 1, §5.7).
 *
 * Shaped like `GitStatus` and NOT like `diff()`: it answers a PANE, so it
 * reports a failure in a field rather than throwing. `diff()` throws because its
 * one consumer is a language model reading prose, where an empty string renders
 * as "has no uncommitted changes" — a confident wrong answer. The History tab
 * can draw "we could not read the history, because <git's reason>" and keep the
 * card alive, which is what fail-open asks for here.
 */
export interface GitLog {
  isRepo: boolean;
  /** why this is not a reading of the history — same discipline as `GitStatus` */
  unreadable?: string;
  /**
   * This repository has no commits yet.
   *
   * ⚠️ **A FACT, NOT A FAILURE, AND IT HAS TO BE SAID SEPARATELY.** `git log`
   * exits 128 on an unborn HEAD, and with an explicit `HEAD` argument — which
   * `logArgs` always passes — the message is `fatal: bad revision 'HEAD'`
   * (measured). That is byte-indistinguishable from a typo'd ref, so matching on
   * it would report a brand-new `git init` as a broken repository. The answer is
   * established POSITIVELY instead, by asking `rev-parse --verify -q HEAD` after
   * the failure.
   */
  unborn?: boolean;
  /**
   * The pathspec this reading was ACTUALLY filtered by, if any.
   *
   * ⚠️ **THE ANSWER CARRIES ITS OWN FILTER, AND IT HAS TO (found in review).** The
   * History tab drew its "showing only this file" chip off the REQUEST, so when
   * `safePath` refused a path the pane showed **the whole repository's history
   * under a chip naming one file** — the one shape worse than an empty list, and
   * the exact confident-wrong-answer this epic is a correction for. `safePath`'s
   * own comment justified its silent widening with *"nothing user-reachable
   * produces these shapes"*, and item 10 broke that premise: the path now comes
   * out of a repository's own `status` output and is clicked by a user. A filename
   * beginning with `:` is legal on macOS and Linux and is refused as pathspec
   * magic.
   *
   * Same discipline as `unreadable` above — what we could not do goes in a field,
   * so no reader can mistake a wider answer for the narrow one it asked for.
   */
  filteredBy?: string;
  /** a path WAS asked for and we would not pass it, so this is the whole history */
  pathRefused?: boolean;
  commits: GitCommit[];
}

/**
 * One file's diff, split into hunks (E24 Git v2 item 14).
 *
 * Shaped like `GitLog` and `GitStatus` rather than throwing: it answers a pane, so
 * a failure goes in a FIELD. And an EMPTY hunk list is a fact (nothing unstaged in
 * that file) rather than a failure — the distinction `historyPaneState` and
 * `gitPaneState` both exist to keep.
 */
export interface GitHunks {
  unreadable?: string;
  /** the `diff --git` / `---` / `+++` lines, verbatim — a patch needs them */
  header?: string[];
  hunks: Hunk[];
}

/**
 * How long `diff()` gives git — all three invocations together — before it
 * KILLS it (#772).
 *
 * Bounds the WORK, where `ANSWER_DEADLINE_MS` (12 s) only bounds how long the
 * bus waits for it. Before this, a `git` that never finished was abandoned by
 * the answer deadline and left running — and every retry started another. It
 * sits INSIDE that deadline on purpose: git dies first, so the refusal that
 * reaches the model says what really happened ("git did not finish") rather
 * than the host's generic "gave up waiting", and the bus's in-flight slot is
 * given back when the answer is. `bus-tools.test.ts` pins the ordering. For that
 * to hold, time in line for a place counts too (issue 2376, `gitDeadline`): a
 * `diff` that did not get one says that switchboard was busy.
 *
 * Killing is safe only because of the plumbing command below, which never
 * takes `.git/index.lock` — killed mid-write, porcelain `git diff` would have
 * left the lock behind and broken every git command in the sibling's repo.
 * And it is a kill of the whole TREE (`killTree`), because on Windows the
 * process we spawn is usually a launcher with the real git beneath it.
 *
 * Measured, #772: the largest diff that can be answered at all (just under the
 * 32 MB `maxBuffer`) takes ~2 s on a 20,000-file repository. Ten seconds is
 * five times that, and reached only by a filesystem that has stopped answering.
 */
export const DIFF_BUDGET_MS = 10_000;

/**
 * How long `log()` gets before it is KILLED (E24 Git v2 item 1).
 *
 * **BOUNDED, WHERE `status()` DELIBERATELY IS NOT, AND THE DIFFERENCE IS WHAT
 * THE TIMEOUT WOULD BE A LIE ABOUT.** Killing `status` would report a repository
 * that is merely slow as one switchboard could not read — a claim about the
 * user's project. Killing `log` says "we could not read the history within 15
 * seconds", which is true, specific, and leaves the rest of the card working.
 *
 * ⚠️ **GENEROUS BECAUSE `--shortstat` TURNED OUT TO COST FAR MORE THAN EXPECTED.**
 * Measured on this repository (941 commits, essay-length bodies, Windows 11 with
 * Defender): **100 commits with the stats took 1,331 ms and without them 64 ms**,
 * and the whole history with stats took 2,858 ms. That is ~13 ms per commit, and
 * it is why `DEFAULT_LOG_LIMIT` is 50 and why the stats are a query option at
 * all — see `STATS_FLAGS` in `git-log.ts` for the table. Fifteen seconds is five
 * times the slowest full-history read measured, and is reached by a disk that has
 * stopped answering rather than by a big repository.
 */
export const LOG_BUDGET_MS = 15_000;

/**
 * How long the #776 config guard gets on the `status` path, where there is no
 * outer deadline to sit inside.
 *
 * It bounds only OUR added work — reading config, listing the submodule git
 * directories — never `git status` itself, which is left unbounded because a
 * huge repository being slow must not be reported as not being a repository.
 * Generous because exceeding it refuses the read: this is the "something is
 * badly wrong" bound, not a latency target. The reads it covers measure at
 * ~12 ms each.
 */
export const GUARD_BUDGET_MS = 15_000;

/**
 * How long the two `--numstat` reads get, counted from when THEY start.
 *
 * Not a slice of the guard's budget: that one is set before the status read, which
 * is deliberately unbounded, so by the time the stats run there may be nothing
 * left of it. Generous because this is the "something is badly wrong" bound and
 * not a latency target — two diffs of a working tree are the same work `diff()`
 * budgets at 10 s.
 */
const STATS_BUDGET_MS = 10_000;

/**
 * How long a WRITE gets — all its invocations together.
 *
 * Longer than a read's because the work is different in kind: `add` hashes file
 * contents into the object store and `clean` deletes from disk, both of which can
 * be slow on a big batch or a slow volume, where a `status` is mostly reading an
 * index. Still bounded, for the reason every budget in this file is bounded: a git
 * that never finishes must not become a surface that never answers.
 */
export const WRITE_BUDGET_MS = 30_000;

/**
 * `git worktree add` checks out every file; a big repo takes a while (#1506). A
 * removal gets this long without anything going, however long it takes (issue 2184).
 */
export const WORKTREE_BUDGET_MS = 180_000;

/** How often in that time a removal is looked at, and how long each look gets at least. */
const STILL_LOOKS = 6;
const LOOK_MIN_MS = 2_000;

/**
 * Makes git take the skip-worktree mark off every path that is on disk (issue
 * 2181), as it does in a sparse checkout. For one command, through its environment.
 * Git does this from 2.36 on; an older one ignores it. The second one would switch
 * it off again.
 */
const PRESENT_FILES_COUNT: readonly [string, string][] = [
  ['core.sparseCheckout', 'true'],
  ['sparse.expectFilesOutsideOfPatterns', 'false'],
];

/** Is something there? A link counts as itself. Only a plain no is a no. */
async function onDisk(p: string): Promise<boolean> {
  try {
    await fs.promises.lstat(p);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

/**
 * The answer when a `--numstat` read did not succeed.
 *
 * Frozen and shared: a failure here costs the NUMBERS and never the file list
 * (see `status`'s own note), so this is reached on the fail-open path and must not
 * be something a caller could write into.
 */
const EMPTY_NUMSTATS: ReadonlyMap<string, never> = new Map<string, never>();

/** How many changed files `unstagedStatsAroundUnreadable` tries to open at once (#1757). */
const UNREADABLE_PROBE_BATCH = 16;

/**
 * How many characters of paths one retried `--numstat` names (#1757).
 *
 * Windows caps a whole command line at 32 767 characters, and the line also
 * carries git's own path, the guard's `core.hooksPath` and the flags. Half the
 * cap leaves room for all of that, and for the quoting a path with a space gets.
 */
const NUMSTAT_PATHSPEC_CHARS = 16_000;

/**
 * Would git be able to read this working file? `openRegularFile`'s answer: a
 * file that is gone or a folder where it was is fine (git does not open what
 * is not a file); a locked or denied file, or a pipe, is not.
 *
 * - A SYMLINK is fine whatever it points at: git hashes the link itself and
 *   never opens its target, so a link to a locked file, a pipe or nothing must
 *   not cost its numbers (found in review).
 * - ONE BYTE IS READ, not just the open: a byte-range lock on Windows lets the
 *   open succeed and fails git's read, and the `workingTreeSide` note names that
 *   case. A lock that starts further into the file is not caught; that file's
 *   numbers, and the others', are lost as before.
 */
async function wouldOpen(file: string): Promise<boolean> {
  try {
    if ((await fs.promises.lstat(file)).isSymbolicLink()) return true;
  } catch {
    // gone, or not even statable: `openRegularFile` below says which
  }
  const opened = await openRegularFile(file);
  if (!opened.ok) return opened.refusal === 'missing' || opened.refusal === 'directory';
  try {
    await opened.handle.read(Buffer.alloc(1), 0, 1, 0);
    return true;
  } catch {
    return false;
  } finally {
    await opened.handle.close().catch(() => undefined);
  }
}

/** A read with no time limit gives its place in the gate back after this long (issue 2376). It goes on running. */
export const UNLIMITED_HOLD_MS = 30_000;

/**
 * ...and it is killed after this long. Not a judgement on a slow repository, which
 * is done long before: a folder has two places for its `status` (`FolderLine`), and
 * two that hang for good would leave it without any until the app is restarted.
 */
export const UNLIMITED_KILL_MS = 5 * 60_000;

/** How long a git that was killed gets to be gone before it is given up on. */
export const KILLED_WAIT_MS = 1_000;

/** How much output one git invocation may produce before it is killed. */
const MAX_GIT_OUTPUT = 32 * 1024 * 1024;

/** `WHOLE_INDEX`: it takes a path of git's own kind, and in the biggest repositories (100 bytes a file) it is long. */
const WHOLE_INDEX_OPTS: GitOpts = { guard: { pathspecs: 'magic' }, maxOutput: 4 * MAX_GIT_OUTPUT };

/**
 * What "git" means to this service. Always the system git in production; a
 * seam so a test can put a process that never exits where git would be, which
 * is the only portable way to exercise the kill (#772).
 */
export interface GitCommand {
  file: string;
  prefixArgs: readonly string[];
}

const SYSTEM_GIT: GitCommand = { file: 'git', prefixArgs: [] };

/**
 * Why a git invocation did not succeed, when the difference matters.
 *
 * `no-exec` means git never ran at all — the spawn itself failed. ⚠️ **THAT IS
 * NOT THE SAME AS "git is not installed" (measured, #785).** A `cwd` that does
 * not exist produces the byte-identical `ENOENT`, down to `syscall: 'spawn
 * git'`, so a session folder that has been deleted or sits on a disconnected
 * drive looks exactly like a machine with no git. `spawnReason` is where that
 * is separated; the two are not distinguishable from the error alone.
 */
type GitFailure = 'timeout' | 'too-large' | 'failed' | 'no-exec';

interface GitRun {
  ok: boolean;
  out: string;
  /**
   * git's stderr — what it SAID about the failure, which until #785 was thrown
   * away. It is the only place git distinguishes "this folder is not a
   * repository" from "this repository is damaged" or "I refuse to touch a
   * repository owned by somebody else": both exit 128 (measured).
   */
  err: string;
  failure: GitFailure | null;
  /** stdout as bytes, only when the call asked for `GitOpts.bytes` (issue 2022) */
  bytes?: Buffer;
  /** with `GitOpts.moving`: it was stopped, and it is not certain that all of it has ended */
  running?: boolean;
}

/**
 * What one invocation needs beyond its arguments.
 *
 * An options object rather than two more positionals: `git(cmd, folder, args,
 * ms, env)` was already at the limit of what a reader can keep straight, and
 * `input` and `guard` are both things exactly one caller uses.
 */
interface GitOpts {
  /**
   * Written to git's stdin, then closed.
   *
   * ⚠️ **THIS IS HOW A COMMIT MESSAGE TRAVELS, AND THE DESIGN RECORD SAYS
   * SO FOR A MEASURED REASON** (§2.1): *"Commit messages go in on stdin
   * (`commit --file=-`), never `-m`. A multi-line body with quotes in it is a
   * Windows quoting bug waiting to happen."* Measured through this path: a body
   * containing double quotes, a `$`, a `%` and several lines arrives byte-exact.
   */
  input?: string;
  /** see `GuardOpts` — `{ hooks: 'allow' }` is for `commit` and nothing else */
  guard?: GuardOpts;
  /**
   * Keep stdout as BYTES, in `GitRun.bytes`, and leave `out` empty (issue 2022).
   *
   * For a blob's contents and nothing else: a file saved in Windows-1252 or
   * Shift_JIS is not UTF-8, and decoding it as UTF-8 here turns every
   * non-ASCII byte into U+FFFD before anyone could choose a better decoder.
   */
  bytes?: boolean;
  /** stop after this many bytes of output instead of `MAX_GIT_OUTPUT` */
  maxOutput?: number;
  /**
   * Has the work got on since this was last asked (issue 2184)? It gets
   * `withinMs` to answer. Given, the timeout is not how long git gets but how
   * long it may stand STILL, and a git that is stopped has ended, with all it
   * started, before the answer comes back (`GitRun.running` when that is not
   * certain).
   */
  moving?: (withinMs: number) => Promise<boolean>;
  /** It stands in the line of its folder first (`FolderLine`): `status` and nothing else. */
  folderLine?: boolean;
  /** The process is gone, which can be long after the answer (issue 2376). Also called when it never started. */
  gone?: Leave;
}

/**
 * What `network` can be told. `index`: another index than the folder's own, with `PRESENT_FILES_COUNT`.
 * `config`: settings that go before the repository's, for names `-c` cannot carry (a branch may have a `=`).
 */
interface NetworkOpts {
  network?: boolean;
  background?: boolean;
  moving?: GitOpts['moving'];
  index?: string;
  config?: ReadonlyArray<[string, string]>;
  /** asked for already, for the whole step (`Ready`) */
  guard?: Promise<GuardEnv>;
}

function git(
  command: GitCommand,
  folder: string,
  args: string[],
  timeoutMs = 0,
  env?: NodeJS.ProcessEnv,
  opts: GitOpts = {}
): Promise<GitRun> {
  return new Promise((resolve) => {
    // OUR timer, not `execFile`'s `timeout` — see `killTree` for why.
    let abandoned = false;
    let timer: NodeJS.Timeout | null = null;
    let grace: NodeJS.Timeout | null = null;
    let over = false;
    let ending: Promise<boolean> | null = null;
    let child: ChildProcess;
    const starting = performance.now();
    try {
      child = execFile(
        command.file,
        [...command.prefixArgs, ...guardArgs(opts.guard), ...args],
        {
          cwd: folder,
          encoding: opts.bytes ? 'buffer' : 'utf8',
          maxBuffer: opts.maxOutput ?? MAX_GIT_OUTPUT,
          windowsHide: true,
          // GIT_OPTIONAL_LOCKS=0 suppresses the index refresh `status` would
          // otherwise write — which is what fires `post-index-change`, and
          // which also took `.git/index.lock` in a folder another agent may be
          // `git add`-ing (#772 fixed that for `diff` and never for `status`).
          // Measured: status output is byte-identical with and without.
          //
          // LC_ALL/LANGUAGE (#785): git translates its messages through
          // gettext, and since #785 we READ one of them to tell "not a
          // repository" apart from "damaged repository" — both of which exit
          // 128. Under a translated git that match would fail and every
          // ordinary non-repo folder would be reported as unreadable. Nothing
          // we parse on stdout is localized (porcelain=v2, rev-parse,
          // `config --list -z`), so pinning the locale costs nothing and makes
          // the one message we read a constant. LANGUAGE is set too because
          // gettext consults it FIRST, and empty is how it is spelled "unset".
          env: { ...(env ?? process.env), GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', LANGUAGE: '' },
        },
        (err, stdout, stderr) => {
          over = true;
          // `endTree` answers for this one, once all of it is gone
          if (ending) return;
          if (timer) clearTimeout(timer);
          if (grace) clearTimeout(grace);
          // Abandoned means we closed the pipes ourselves, so whatever came
          // back may be cut short: a timeout, whatever the exit code said.
          const failure = abandoned ? 'timeout' : err ? failureOf(err) : null;
          const ok = !err && !abandoned;
          if (typeof stdout !== 'string' && stdout) {
            // the bytes mode (issue 2022): stderr is still git's words
            resolve({ ok, out: '', err: stderr ? stderr.toString() : '', failure, bytes: stdout });
            return;
          }
          resolve({ ok, out: stdout ?? '', err: typeof stderr === 'string' ? stderr : '', failure });
        }
      );
      if (opts.gone) {
        child.once('exit', opts.gone);
        child.once('error', opts.gone);
      }
      trackChild('git', child); // the #719 heartbeat's own-children count
      noteGitStart(performance.now() - starting); // ...and what starting it cost (issue 2376)
      /**
       * ⚠️ **THE MESSAGE GOES IN ON STDIN, AND THE PIPE IS CLOSED EVEN IF THE
       * WRITE FAILS.** `commit --file=-` reads until EOF, so a stdin left open is
       * a git that waits for ever — which our own budget would then kill and
       * report as a timeout, i.e. a bug that looks like a slow disk.
       *
       * `error` is swallowed deliberately: an EPIPE here means git has already
       * gone (it refused before reading, which is what an empty message does),
       * and that failure is reported through the exit code and stderr like every
       * other. An unhandled `error` on a stdin stream, by contrast, takes the
       * whole main process down.
       */
      if (opts.input !== undefined && child.stdin) {
        child.stdin.on('error', () => undefined);
        child.stdin.end(opts.input);
      }
    } catch {
      // ⚠️ **`execFile` CAN THROW RATHER THAN CALL BACK, AND LINUX IS WHERE IT
      // DOES (#785, found by CI).** Handing it a `cwd` that is a FILE raises
      // `spawn ENOTDIR` synchronously on Linux, where the same call on Windows
      // delivers `ENOENT` to the callback — so `status()` REJECTED instead of
      // returning a `GitStatus`, and the pane's `.then` never ran. That breaks
      // "our breakage never blocks a session" on a path whose whole subject is
      // folders that have gone wrong. Pre-existing; #785's new case is what
      // reached it. Every synchronous failure is the same fact — git never ran
      // — so it is the same `no-exec` the callback would have reported.
      opts.gone?.();
      resolve({ ok: false, out: '', err: '', failure: 'no-exec' });
      return;
    }
    // CLOSE OUR END OF ITS PIPES, which `execFile`'s own timeout does and a
    // bare kill does not (#772 review, round 2). The callback above waits for
    // stdout AND stderr to close, and anything git started — a hook, a filter,
    // an orphan that escaped the tree kill — can hold them open after git is
    // gone. Measured: a descendant holding the pipe for 3 s turned an 800 ms
    // budget into a 3.2 s wait; one that never exits would make it for ever.
    const abandon = (): void => {
      abandoned = true;
      child.stdout?.destroy();
      child.stderr?.destroy();
    };
    if (timeoutMs > 0 && opts.moving) {
      const moving = opts.moving;
      const every = Math.max(1, timeoutMs / STILL_LOOKS);
      void (async () => {
        for (let last = Date.now(); ; ) {
          await new Promise<void>((r) => {
            timer = setTimeout(r, every);
          });
          if (over) return;
          // Each look gets its full time, the last one before the limit too: a
          // removal is stopped only by a look that came back with nothing
          const seen = await moving(Math.max(LOOK_MIN_MS, every)).catch(() => false);
          if (over) return;
          if (seen) last = Date.now();
          if (Date.now() - last < timeoutMs) continue;
          // it has exited and its output is still draining: as below
          if (child.exitCode !== null || child.signalCode !== null) {
            grace = setTimeout(abandon, 250);
            return;
          }
          ending = endTree(child);
          const ended = await ending.catch(() => false);
          abandon();
          resolve({ ok: false, out: '', err: '', failure: 'timeout', ...(ended ? {} : { running: true }) });
          return;
        }
      })();
    } else if (timeoutMs > 0) {
      timer = setTimeout(() => {
        if (child.exitCode !== null || child.signalCode !== null) {
          // Git has EXITED and its output is still draining. Not a runaway —
          // so no kill (and on Windows a kill by PID of a process that is
          // gone could land on whatever reuses the number). A short grace for
          // the pipes to close on their own, then close them: a success that
          // lands inside it is still a success.
          grace = setTimeout(abandon, 250);
          return;
        }
        killTree(child);
        abandon();
        // The callback comes once git has ended, and one that hangs on a dead
        // drive may not end even now. Whoever asked, and the place it has in the
        // gate (issue 2376), do not wait for that.
        grace = setTimeout(() => resolve({ ok: false, out: '', err: '', failure: 'timeout' }), KILLED_WAIT_MS);
      }, timeoutMs);
    }
  });
}

function failureOf(err: unknown): GitFailure | null {
  if (!err) return null;
  const e = err as NodeJS.ErrnoException;
  if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'too-large';
  // `syscall` is what separates "the spawn failed" from "git ran and exited
  // non-zero": an exit-code error has no `syscall` and its `code` is the NUMBER
  // git exited with, while a spawn failure carries `spawn <file>` and an errno
  // string. Matching on `ENOENT` alone would also catch nothing else useful —
  // EACCES and EPERM are the same class of "git never ran".
  if (typeof e.syscall === 'string' && e.syscall.startsWith('spawn')) return 'no-exec';
  return 'failed';
}

/**
 * Git's own account of a failure, as a sentence fragment — or `null` when it
 * said nothing.
 *
 * The FIRST line only, and `fatal: ` taken off the front: git leads with the
 * thing that went wrong and then, for some failures, adds paragraphs of advice
 * ("To add an exception for this directory, call…") that belong in a terminal
 * and not in a 200px pane. `hint:` and `warning:` lines are dropped for the
 * same reason.
 */
function gitSaid(stderr: string): string | null {
  const line = stderr
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l !== '' && !l.startsWith('hint:') && !l.startsWith('warning:'));
  if (!line) return null;
  return clampReason(line.replace(/^fatal:\s*/, ''));
}

/**
 * ⚠️ **SOME OF THIS TEXT IS WRITTEN BY THE REPOSITORY (#785 review).** git
 * echoes a `.git` file's `gitdir:` line straight back into "not a git
 * repository: <path>", and a `.git` file is a plain text file a session — or,
 * per #776's threat model, a sibling agent — can write. The result goes two
 * places that both mind: a 200px pane, where a 4 KB line is a wall, and (via
 * `diff()`'s throw) another model's context as unfenced prose.
 *
 * So it is cut to a length a pane can hold and stripped of control characters,
 * which have no business in either destination.
 */
function clampReason(text: string): string {
  const clean = text.replace(CONTROL_CHARS, ' ').trim();
  return clean.length > REASON_CAP ? `${clipCodeUnits(clean, REASON_CAP)}…` : clean;
}

/** As much of git's sentence as a 200px pane can hold without becoming a wall. */
const REASON_CAP = 200;

/**
 * C0, DEL and C1 — BUILT FROM CODE POINTS, not typed into a literal.
 *
 * A control character typed into a regex literal lands in the source file as a
 * raw byte: the file becomes binary to every tool that reads it, and the change
 * is invisible in review. It happened while writing this very function.
 */
const CONTROL_CHARS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}-${String.fromCharCode(0x9f)}]`,
  'g'
);

/**
 * git's benign "I walked up from here and found no repository".
 *
 * ⚠️ **MEASURED, AND NARROWER THAN IT LOOKS (#785).** git says *"not a git
 * repository"* for a damaged repository too — a `.git` file pointing at a
 * directory that is not there answers `fatal: not a git repository:
 * /nonexistent/xyz`, exit 128, exactly like the ordinary folder that simply
 * is not one. So the match is on the PARENTHESIS, which only the two benign
 * variants carry (`(or any of the parent directories): .git` and `(or any
 * parent up to mount point …)`), and everything else is treated as a
 * repository we could not read.
 *
 * Getting this backwards is the whole bug: a folder that is genuinely not a
 * repository must keep saying so, plainly, because that is the common case and
 * it is not an error.
 *
 * ⚠️ **ANCHORED, BECAUSE PART OF THAT MESSAGE IS ATTACKER-WRITTEN (#785
 * review).** This took the whole of stderr and searched it, and the damaged-repo
 * message it exists to catch echoes the `.git` file's `gitdir:` line back
 * verbatim — a plain text file a session can write. `gitdir: ../not a git
 * repository (or any` would have reclassified a damaged repository as a benign
 * one and restored the original lie on demand. Taking `gitSaid`'s extracted
 * line and anchoring at position 0 puts the phrase somewhere the echoed text
 * can never reach.
 */
function saysNotARepo(said: string | null): boolean {
  return said !== null && /^not a git repository \(or any/i.test(said);
}

/**
 * Which of the two `ENOENT`s this was.
 *
 * Measured (#785): `execFile('git', …, { cwd })` with a `cwd` that does not
 * exist fails with `code: 'ENOENT'`, `syscall: 'spawn git'` — the same error,
 * field for field, as a machine with no git on its PATH. So the error cannot
 * answer it and the filesystem is asked instead. A folder deleted in the
 * microsecond between is reported as "git could not be started", which is the
 * vaguer of the two and therefore the right way to be wrong.
 *
 * ⚠️ **ASYNC, AND THAT IS NOT A STYLE CHOICE (#785 review).** This was
 * `fs.existsSync`, in the Electron MAIN process, on the code path whose headline
 * case is a disconnected network drive — where a synchronous stat is an SMB
 * timeout of seconds, with every session's IPC and every terminal write stalled
 * behind it. "Our breakage never blocks a session" is a hard constraint, and a
 * fail-open path that freezes the app is the worst shape a failure can take.
 *
 * It asks whether the folder is a DIRECTORY, not merely whether something is
 * there: a `cwd` pointing at a file fails the same way, and telling that user
 * git might not be installed is a third wrong answer in the same branch.
 */
async function spawnReason(folder: string): Promise<string> {
  try {
    const st = await fs.promises.stat(folder);
    if (!st.isDirectory()) return 'that path is not a folder, so there is nothing to run git in';
  } catch {
    return 'that folder no longer exists, or is not reachable';
  }
  return 'git could not be started — it may not be installed, or not on the PATH';
}

/** What `GitService.repoAt` found. */
export type RepoAt =
  | { kind: 'repo'; commonDir: string }
  | { kind: 'none' }
  | { kind: 'unread'; reason: string; command?: string };

/** `hash-object --stdin-paths` takes a name a line, and one that begins with a quote for a quoted one. */
const CAN_BE_A_LINE = (name: string): boolean => !/^"|[\r\n]/.test(name);

const NO_BRANCH = 'git could not say which branch is checked out there';

/** A tracked file that git was told not to look at; `assumed`: with `--assume-unchanged`, else `--skip-worktree`. */
interface MarkedFile {
  name: string;
  mode: string;
  oid: string;
  assumed: boolean;
}

/**
 * What git says about a checkout, asked once for all that one step needs: every start of a
 * git is dear on a computer with a slow antivirus (issue 2376). For one step, and never kept:
 * `git pull` itself reads the settings once and then fetches and merges by them.
 */
export interface Ready {
  /** the checkout's top folder */
  top: string;
  guard: Promise<GuardEnv>;
  marks: Promise<MarkedFile[] | null>;
  /** every setting that counts there. Null: this git cannot list them all */
  config: Promise<ScopedConfigEntry[] | null>;
}

/** Names on one command line, which Windows ends at 32,000 characters. */
const OVERWRITES_AT_ONCE = 100;

const fold = (n: string): string => n.normalize('NFC').toLowerCase();

/** What a name in this folder is, or null: there is nothing. One we may not look at is not nothing, and throws. */
async function lies(folder: string, rel: string): Promise<fs.BigIntStats | null> {
  try {
    return await fs.promises.lstat(path.join(folder, rel), { bigint: true });
  } catch (e) {
    if (['ENOENT', 'ENOTDIR', 'EINVAL', 'ENAMETOOLONG'].includes((e as NodeJS.ErrnoException).code ?? '')) return null;
    throw e;
  }
}

/** `readme.md` where the folder has it as `Readme.md`: what is there, in its own letters. `seen`: folders read already. */
async function asOnDisk(folder: string, rel: string, seen: Map<string, Promise<string[]>>): Promise<string> {
  let at = '';
  for (const part of rel.split('/')) {
    const listed = seen.get(at) ?? fs.promises.readdir(path.join(folder, at)).catch(() => [] as string[]);
    seen.set(at, listed);
    const names = await listed;
    const name = names.includes(part) ? part : (names.find((n) => fold(n) === fold(part)) ?? part);
    at = at ? `${at}/${name}` : name;
  }
  return at;
}

/** The branch in `refs/heads/<branch>`; null for a detached head. */
const branchIn = (ref: string): string | null => /^refs\/heads\/(.+)$/.exec(ref)?.[1] ?? null;

/**
 * Where a step is asked for (`placeOf`). `real`: that folder where git sees it, which a relative answer of git's
 * starts from: the one asked for can be a junction to it. `inside`: it is a subfolder of the checkout.
 */
interface Place {
  top: string;
  real: string;
  inside: boolean;
  rest: string[];
  all: boolean;
}

/** `<tag> <mode> <blob> <stage>`, a tab, the path. A small letter: assume-unchanged. S: skip-worktree. */
const MARKED_ARGS = ['ls-files', '-v', '-s', '-z', ...WHOLE_INDEX];

function markedIn(listing: string): MarkedFile[] {
  const out: MarkedFile[] = [];
  for (const l of listing.split('\0')) {
    const m = /^([a-zS]) (\d+) ([0-9a-f]+) \d\t([\s\S]+)$/.exec(l);
    if (m && m[2] !== '160000') out.push({ name: m[4], mode: m[2], oid: m[3], assumed: m[1] !== 'S' });
  }
  return out;
}

/** The same listing as `ls-files --stage` gives it, of the submodules: all that the guard asks it for. */
const withoutTags = (listing: string): string =>
  listing.split('\0').filter((l) => l.startsWith('160000', 2)).map((l) => `${l.slice(2)}\0`).join('');

/** What was asked before the guard. `top`: the checkout's top folder, as git says it in the folder the guard is for. */
interface Known {
  at?: readonly string[];
  top?: string;
  /** set on the way, when the guard could not be made for a reason of its own */
  why?: string;
}

/** The answer to `TREE_ARGS`: is this folder in a working tree, and which one is it? */
const TREE_ARGS = ['rev-parse', '--is-inside-work-tree', '--show-toplevel'];

/** `null`: git did not say. In a bare repository or inside a `.git` it says `false` and then fails, for there is no top. */
function treeOf(r: GitRun): { inside: boolean; top?: string } | null {
  const end = r.out.indexOf('\n');
  const inside = (end < 0 ? r.out : r.out.slice(0, end)).trim();
  if (!r.ok && !(inside === 'false' && r.failure === 'failed')) return null;
  // all the rest is the one name, but for the end of its line: a name can have a line break in it
  const top = end < 0 ? '' : r.out.slice(end + 1).replace(/\n$/, '');
  return { inside: inside === 'true', ...(r.ok && path.isAbsolute(top) ? { top } : {}) };
}

/** Is this a folder by that name here? Not `/cygdrive/c/x` or `/c/x`, as a git from Cygwin or MSYS2 writes `C:/x`. */
async function isHere(top: string): Promise<boolean> {
  return path.resolve(top) === path.normalize(top) && (await exists(top));
}

const OTHER_NAMES = 'this Git writes the names of folders in a way switchboard cannot follow here (Git for Windows does not)';

export class GitService {
  constructor(private readonly command: GitCommand = SYSTEM_GIT) {}

  /**
   * Every git this service starts, when the app's gate has a place for it
   * (`git-gate.ts`). `limit`: a function is asked when git starts, not when it is
   * put in line, and one that has a clock (`gitBudget`) has it stopped until then.
   */
  private run(
    folder: string,
    args: string[],
    limit: number | (() => number) | GitBudget | GitDeadline = 0,
    env?: NodeJS.ProcessEnv,
    opts?: GitOpts
  ): Promise<GitRun> {
    const lane = gitLane();
    if (!opts?.folderLine || lane === 'step') return this.inGate(lane, folder, args, limit, env, opts);
    // first the line of its folder and then the gate, never the other way round:
    // who has a place in the gate waits for nothing
    return new Promise((resolve) => {
      statusLine.enter(pathKey(folder), (gone) => {
        resolve(this.inGate(lane, folder, args, limit, env, { ...opts, gone }));
      });
    });
  }

  private inGate(
    lane: GitLane,
    folder: string,
    args: string[],
    limit: number | (() => number) | GitBudget | GitDeadline,
    env?: NodeJS.ProcessEnv,
    opts?: GitOpts
  ): Promise<GitRun> {
    const goOn = typeof limit === 'function' && 'pause' in limit ? limit.pause() : undefined;
    return new Promise((resolve) => {
      let started = false;
      let tooLate: NodeJS.Timeout | undefined = undefined;
      const outOfLine = gitGate.enter(lane, (leave) => {
        goOn?.();
        clearTimeout(tooLate);
        started = true;
        const timeoutMs = typeof limit === 'function' ? limit() : limit || UNLIMITED_KILL_MS;
        // A read with no limit of its own may take as long as it takes (`status`
        // says why), but not with a place that others are waiting for
        const hung = limit === 0 ? setTimeout(leave, UNLIMITED_HOLD_MS) : undefined;
        hung?.unref?.();
        resolve(
          git(this.command, folder, args, timeoutMs, env, opts).finally(() => {
            clearTimeout(hung);
            leave();
          })
        );
      });
      if (started || typeof limit !== 'function' || !('inLine' in limit)) return;
      tooLate = setTimeout(() => {
        outOfLine();
        limit.inLine = true;
        resolve({ ok: false, out: '', err: '', failure: 'timeout' });
      }, limit());
    });
  }

  /**
   * The environment that stops this repository's own config from executing a
   * command while we read its working tree (#776). Used by `status` and `diff`
   * — the two reads measured to run a repo-configured filter. `rev-parse` and
   * `git show HEAD:<path>` were measured NOT to, and get only the guards every
   * invocation carries.
   *
   * `left` is the shared deadline, not a per-call allowance: this makes several
   * git invocations, and handing each of them the same fixed number would turn
   * one 10 s budget into thirty-five of them.
   *
   * ⚠️ **A CONFIG WE COULD NOT READ MEANS WE DO NOT RUN THE READ.** "No
   * repo-authored driver" and "we could not find out" must never be the same
   * answer, and there is no partial guard to fall back to — see `EMPTY_TREE`
   * for why the attribute-level switch that used to sit here was not the
   * blanket it looked like. Reaching this means `git config --list` failed
   * twice on a repository `rev-parse` had already called a work tree, which is
   * a broken repository or a timeout; both are better refused than guessed at.
   *
   * It says WHICH refusal since #785. The two are different problems with
   * different answers — "this repository is damaged" versus "this git predates
   * the mechanism, upgrade it" — and lumping them was fine only while the one
   * consumer was a thrown string nobody had to act on.
   */
  private async guardEnv(folder: string, left?: () => number, known: Known = {}): Promise<GuardEnv> {
    const said = { ...known };
    const entries = await this.scopedConfig(folder, left, said);
    return entries || !said.why ? this.guardFrom(entries, folder, left) : { env: null, reason: said.why };
  }

  /** The guard for these settings: a repository's own and its submodules'. Null: they could not be read. */
  private async guardFrom(entries: readonly ScopedConfigEntry[] | null, folder: string, left?: () => number): Promise<GuardEnv> {
    if (!entries) return { env: null, reason: GUARD_CONFIG_UNREADABLE };
    const overrides = filterGuardOverrides(entries);
    // Nothing repo-authored: the common case, and it skips the check below.
    if (overrides.length === 0) return { env: overrideEnv(process.env, []) };
    const honoured = await this.honoursEnvOverrides(folder, left);
    // `null` is "the probe did not finish", not "this git is too old" — see
    // `honoursEnvOverrides`. Both refuse the read; only one blames the user's
    // git version, and saying that about a git that is fine is the confident
    // wrong answer #785 exists to stop.
    if (honoured === null) return { env: null, reason: GUARD_PROBE_UNFINISHED };
    if (!honoured) return { env: null, reason: GUARD_TOO_OLD };
    return { env: overrideEnv(process.env, overrides) };
  }

  /**
   * Does this git honour `GIT_CONFIG_KEY_<n>`? Asked once, of git itself.
   *
   * ⚠️ **THE WHOLE GUARD IS A NO-OP ON git < 2.31, WHICH IS NOT HYPOTHETICAL.**
   * `ownConfig` has a fallback branch precisely because Ubuntu 20.04 ships
   * 2.25.1 and Debian 11 ships 2.30.2 — and those gits do not know these
   * variables exist. They read the config, ignore our environment, and run the
   * driver, with nothing to show that anything was skipped. Round 1's
   * command-line overrides at least degraded to something.
   *
   * Asked BEHAVIOURALLY rather than by parsing `git --version`: what matters is
   * whether the override takes, not what number the binary reports. Memoised —
   * and only reached when there is actually something to guard, so a repository
   * with no driver of its own never pays for it.
   *
   * A `false` here refuses the read. The alternative — falling back to
   * `-c key=value` — is what round 1 did, and it cannot express a key
   * containing `=`, which is exactly the shape an attacker picks.
   *
   * ⚠️ **ONLY A DEFINITE ANSWER IS REMEMBERED (#785 review).** This used to
   * memoise `r.ok && …`, and `r.ok` is false for a probe that TIMED OUT or a
   * git that never started — neither of which is a fact about this git's
   * version. On the `status` path the guard's earlier reads share a 15 s budget
   * with this one, so a slow or network checkout with a repo-authored driver
   * (`git lfs install --local` writes one, which is the exact case the manual
   * documents) could spend the budget and leave `left()` clamped to 1 ms. The
   * cached `false` then sat on the app-wide service for the process lifetime
   * and told the user, for EVERY project including fast healthy ones, that
   * their git was too old and they should upgrade it — on git 2.51. #785 is
   * what made that sentence specific enough to be a lie worth stopping.
   *
   * So an indefinite outcome answers `null`, forgets itself, and the next read
   * asks again. `null` still refuses THIS read — a guard that cannot be checked
   * is not a guard — it just refuses with a different sentence.
   */
  private envOverridesHonoured: Promise<boolean | null> | null = null;
  private honoursEnvOverrides(folder: string, left?: () => number): Promise<boolean | null> {
    if (this.envOverridesHonoured) return this.envOverridesHonoured;
    // Annotated, and assigned BEFORE the `then` can run, so concurrent callers
    // still share one probe the way the old `??=` did.
    // As a step, so that it is in no line (issue 2376): it is one short git in the
    // life of the app, and a diff somebody waits for would stand in the line of the
    // figures that happened to ask first.
    const probe: Promise<boolean | null> = asUserStep(() =>
      this.run(
        folder,
        ['config', '--get', 'switchboard.guardprobe'],
        left,
        overrideEnv(process.env, [['switchboard.guardprobe', 'yes']])
      )
    ).then((r) => {
      if (r.failure === 'timeout' || r.failure === 'no-exec') {
        // Guarded against clobbering a later probe's answer, not just set to
        // null: another read may already have replaced this one.
        if (this.envOverridesHonoured === probe) this.envOverridesHonoured = null;
        return null;
      }
      return r.ok && r.out.trim() === 'yes';
    });
    this.envOverridesHonoured = probe;
    return probe;
  }

  /**
   * Every config entry that can name a filter driver for this read, with the
   * scope that set it — or `null` if we could not find out.
   *
   * **A SUBMODULE'S OWN CONFIG COUNTS (measured, #776).** Reading the
   * superproject recurses into each initialised submodule, and a driver defined
   * in `.git/modules/<name>/config` — a plain file an edit-only agent can write
   * in any repository that already has submodules — RAN during both `status`
   * and `diff-index`. The overrides themselves reach it (measured: the
   * `GIT_CONFIG_*` environment propagates to the child git, as does the
   * fsmonitor guard); what does not reach it is the *name*, which only that
   * config knows. So the names are collected from there too.
   *
   * `--ignore-submodules=all` would also have closed it and was rejected: it
   * drops a dirty submodule out of the answer entirely (measured, one changed
   * entry became zero), which is a confident wrong answer about somebody's
   * working tree rather than a slower one.
   *
   * `at`: git's own options that say where the repository is, for a folder that
   * has no `.git` to say it (issue 2184).
   */
  private async scopedConfig(
    folder: string,
    left?: () => number,
    known: Known = {}
  ): Promise<ScopedConfigEntry[] | null> {
    const own = await this.ownConfig(folder, left, known.at);
    if (!own) return null;
    const submodules = await this.submoduleConfig(folder, left, known);
    if (!submodules) return null;
    return [...own.entries, ...submodules];
  }

  /**
   * The guard, the files git was told not to look at and the settings of the checkout whose TOP folder this is
   * (a worktree's folder is one), in two gits for the three of them.
   */
  ready(top: string, limit: number | (() => number) = WRITE_BUDGET_MS): Ready {
    const deadline = Date.now() + (typeof limit === 'number' ? limit : 0);
    const left = typeof limit === 'function' ? limit : (): number => Math.max(1, deadline - Date.now());
    const own = this.ownConfig(top, left);
    const files = this.run(top, MARKED_ARGS, left, undefined, WHOLE_INDEX_OPTS);
    const guard = async (): Promise<GuardEnv> => {
      const [mine, r] = [await own, await files];
      const subs = mine && r.ok ? await this.submoduleConfig(top, left, { listing: withoutTags(r.out) }) : null;
      return this.guardFrom(mine && subs && [...mine.entries, ...subs], top, left);
    };
    return {
      top,
      guard: guard(),
      marks: files.then((r) => (r.ok ? markedIn(r.out) : null)),
      config: own.then((c) => (c?.all ? c.entries : null)),
    };
  }

  /** What a setting says there, the last one counts. Undefined: it is not set. Null: it has no value, or git could not say. */
  private async setting(folder: string, key: string, budgetMs: number, ready?: Ready): Promise<string | null | undefined> {
    const all = await ready?.config;
    if (all) return all.filter((e) => e.key.toLowerCase() === key).pop()?.value;
    const r = await this.run(folder, ['config', '--get', key], budgetMs);
    return r.ok ? r.out.trim() : r.failure === 'failed' ? undefined : null;
  }

  /**
   * This repository's own config, in the scopes git reports for it.
   *
   * ⚠️ **`--show-scope` IS git ≥ 2.26, AND UBUNTU 20.04 SHIPS 2.25.1.** That LTS
   * is supported to 2030, so "just require a modern git" would blank the git
   * pane there. The second attempt asks the two repo-writable scopes directly,
   * with options that have existed for ever. It cannot see the trusted value
   * behind a shadowed driver, so a driver named there is neutralised to empty
   * rather than restored; a globally-installed one is still never listed, and
   * so still never touched.
   */
  private async ownConfig(
    folder: string,
    left?: () => number,
    at: readonly string[] = []
  ): Promise<{ entries: ScopedConfigEntry[]; all: boolean } | null> {
    const scoped = await this.run(folder, [...at, ...CONFIG_LIST_SCOPED], left);
    if (scoped.ok) return { entries: parseScopedConfig(scoped.out), all: true };

    const local = await this.run(folder, [...at, ...configListForScope('local')], left);
    if (!local.ok) return null;
    // `--worktree` returns the local config verbatim when the extension is off
    // rather than failing, so this usually duplicates the entries above. Both
    // scopes are untrusted and `filterGuardOverrides` de-duplicates by key, so
    // the duplication is harmless; it is listed separately for the repository
    // that HAS `extensions.worktreeConfig` on, where the two really differ.
    const worktree = await this.run(folder, [...at, ...configListForScope('worktree')], left);
    const entries = [
      ...parseUnscopedConfig(local.out, 'local'),
      ...(worktree.ok ? parseUnscopedConfig(worktree.out, 'worktree') : []),
    ];
    return { entries, all: false };
  }

  /**
   * The config of every populated submodule, recursively.
   *
   * ⚠️ **ASK GIT WHERE THE SUBMODULE IS; DO NOT WORK IT OUT.** Two earlier
   * versions of this tried, and a repository walked around both:
   *
   * - Gating on `<folder>/.gitmodules` switched the whole thing off whenever the
   *   session folder was a subdirectory — measured, `git status` from a
   *   subdirectory still recurses and still runs the drivers.
   * - Opening `<gitdir>/modules/<name>` by name missed **a redirected git
   *   directory**: `sub/.git` is a plain text file an edit-only agent can
   *   repoint at any ordinary folder, and measured, the driver then RAN during
   *   both `status` and `diff-index` while `modules/` sat empty. (It also had to
   *   know that a linked worktree has two roots, `$GIT_DIR` and
   *   `$GIT_COMMON_DIR`, with submodules possible under either.)
   *
   * The index is the honest source — a gitlink is what git recurses into — and
   * `git -C <path> config` then resolves whatever `.git` file, `core.worktree`
   * or nesting git itself would use. That deletes all the guessing, and gives
   * real SCOPES for the submodule's own config, so a globally-installed driver
   * inside a submodule stays trusted rather than being neutralised.
   *
   * `--ignore-submodules=all` would also have closed this and was rejected: it
   * drops a dirty submodule out of the answer entirely (measured, one changed
   * entry became zero) — a confident wrong answer about somebody's working tree
   * rather than a slower one.
   *
   * The same answer in every folder of the checkout (`WHOLE_INDEX`). Asked in `folder` itself, for
   * git finds the repository from there. The names start at the top, so when there are any it matters
   * where that is: `known.top`, or git is asked.
   */
  private async submoduleConfig(
    folder: string,
    left?: () => number,
    known: Known & { listing?: string } = {},
    depth = 0,
    budget = { left: MAX_SUBMODULES }
  ): Promise<ScopedConfigEntry[] | null> {
    const at = known.at ?? [];
    const staged =
      known.listing === undefined
        ? await this.run(folder, [...at, 'ls-files', '--stage', '-z', ...WHOLE_INDEX], left, undefined, WHOLE_INDEX_OPTS)
        : { ok: true, out: known.listing };
    if (!staged.ok) return null;
    const paths = gitlinkPaths(staged.out);
    if (paths.length === 0) return [];
    let top = known.top;
    if (top === undefined) {
      const r = await this.run(folder, [...at, ...TREE_ARGS], left);
      const tree = treeOf(r);
      if (!tree) return null;
      // (a bare repository can have an index as well, and has no top)
      top = tree.top ?? (r.ok ? undefined : folder);
    }
    if (top === undefined) return null;
    if (!(await isHere(top))) {
      // nothing on the way up: git runs in the top folder, whatever it calls it
      const up = await this.run(folder, [...at, 'rev-parse', '--show-cdup'], left);
      if (!up.ok) return null;
      if (up.out.trim() !== '') {
        known.why = OTHER_NAMES;
        return null;
      }
      top = folder;
    }
    // Over the cap, or nested deeper than anyone nests, the answer stops being
    // "these are the drivers" and becomes "these are some of them" — which is
    // the one thing a guard may not be. The caller refuses.
    if (depth >= MAX_SUBMODULE_DEPTH) return null;

    const entries: ScopedConfigEntry[] = [];
    for (const p of paths) {
      const dir = path.resolve(top, p);
      // A submodule that was never checked out has no config, and git does not
      // recurse into it. `.git` is a file for a normal submodule and a
      // directory for an old-style embedded one; either answers "populated".
      if (!fs.existsSync(path.join(dir, '.git'))) continue;
      if (budget.left-- <= 0) return null;
      const own = await this.ownConfig(dir, left);
      if (!own) return null;
      entries.push(...own.entries);
      const nested = await this.submoduleConfig(dir, left, {}, depth + 1, budget);
      if (!nested) return null;
      entries.push(...nested);
    }
    return entries;
  }

  /**
   * repo toplevel for a folder, or null when not a repo / no git.
   *
   * `budgetMs` kills a git that has not answered by then (0 = no bound, which
   * is what this always was). The `@Name` brief passes one (#1098): it stops
   * WAITING after its own budget either way, and without this the git it had
   * stopped waiting for would be left running.
   */
  async root(folder: string, budgetMs = 0): Promise<string | null> {
    const r = await this.run(folder, ['rev-parse', '--show-toplevel'], budgetMs);
    const top = r.out.trim();
    return r.ok && top ? top : null;
  }

  /**
   * The repo's COMMON git directory, absolute, or null when not a repo / no
   * git (E42, #1637). The primary checkout and every linked worktree of one
   * repo answer the same path, which is what makes it a project's identity;
   * `root()` answers each checkout's own folder and so splits them.
   *
   * `--path-format=absolute` needs git 2.31 (2021). An older git answers a
   * relative path or an error; a relative answer is resolved against the folder
   * by the caller's `pathKey` comparison failing safe (no project match), never
   * by guessing here.
   */
  async commonDir(folder: string, budgetMs = 0): Promise<string | null> {
    const r = await this.run(
      folder,
      ['rev-parse', '--path-format=absolute', '--git-common-dir'],
      budgetMs
    );
    const dir = r.out.trim();
    return r.ok && dir && /^(?:[A-Za-z]:)?[\\/]/.test(dir) ? path.normalize(dir) : null;
  }

  /**
   * Every worktree git knows for this folder's repo (E42, #1637), primary
   * first, or null when git could not be read. Read-only: nothing here creates,
   * prunes or repairs a worktree.
   */
  async worktreeList(folder: string, budgetMs = 0): Promise<WorktreeInfo[] | null> {
    const r = await this.run(folder, ['worktree', 'list', '--porcelain'], budgetMs);
    if (!r.ok) return null;
    // git prints forward slashes on Windows too; a session started in one of
    // these folders should carry the same native path any picked folder does
    return parseWorktreeList(r.out).map((w) => ({ ...w, path: path.normalize(w.path) }));
  }

  // ── MAKING A WORKTREE (E42 step 2, #1506) ─────────────────────────────────
  //
  // Through `network(…, { network: false })` like `checkout`: every #776 guard
  // applies (so no repo hook runs on the checkout), and a refusal is git's own
  // words. See `worktree-git.ts` for why this is git and not the CLI's flag.

  /** Make a linked worktree at `target`: a new branch from `base`, or an existing branch. */
  async worktreeAdd(
    repo: string,
    opts: { target: string; branch: unknown; newBranch: boolean; base?: unknown },
    budgetMs = WORKTREE_BUDGET_MS
  ): Promise<GitWriteResult> {
    const args = worktreeAddArgs(opts);
    if (!args) return refusedBranch();
    return this.network(repo, args, budgetMs, { network: false });
  }

  /**
   * `git worktree remove --force`. ⚠️ **UNLINK SHARED FOLDERS FIRST** (#916):
   * a junction inside the folder must be gone before anything deletes it, or
   * the real folder it points at goes with it. `worktree-links.ts` owns that;
   * this is only ever called after it.
   */
  async worktreeRemoveForce(repo: string, target: string, budgetMs = WORKTREE_BUDGET_MS): Promise<GitWriteResult> {
    if (!isAbsoluteLocal(target)) return refused('switchboard will not remove that folder');
    return this.worktreeRemove(repo, target, true, budgetMs);
  }

  /** Delete a branch this app made a moment ago (a discarded build). */
  async deleteBranch(repo: string, branch: unknown, budgetMs = WRITE_BUDGET_MS): Promise<GitWriteResult> {
    if (!isBranchName(branch)) return refusedBranch();
    return this.network(repo, ['branch', '-D', branch], budgetMs, { network: false });
  }

  /**
   * The commit a rev names now, and what git calls it in the message of a merge, when it
   * is a branch. `on`: the branch that is checked out here, null for none. Null when the rev names no commit.
   */
  async namedCommit(
    folder: string,
    rev: unknown,
    budgetMs = WRITE_BUDGET_MS
  ): Promise<{ sha: string; called?: string; on: string | null } | null> {
    if (!isRev(rev)) return null;
    const r = await this.run(folder, ['rev-parse', `${rev}^{commit}`, '--symbolic-full-name', rev, 'HEAD'], budgetMs);
    const lines = r.out.trim().split(/\r?\n/);
    if (!r.ok || lines.length < 2 || !/^[0-9a-f]{40,64}$/.test(lines[0])) return null;
    // (git prints nothing for a rev that is no name)
    const m = lines.length === 3 ? /^refs\/(heads|remotes)\/(.+)$/.exec(lines[1]) : null;
    return {
      sha: lines[0],
      on: branchIn(lines[lines.length - 1]),
      ...(m ? { called: `${m[1] === 'heads' ? 'branch' : 'remote-tracking branch'} '${m[2]}'` } : {}),
    };
  }

  /** The commit a rev names, or null when it names none. */
  async revParse(folder: string, rev: unknown, budgetMs = WRITE_BUDGET_MS): Promise<string | null> {
    if (!isRev(rev)) return null;
    const r = await this.run(folder, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], budgetMs);
    const sha = r.out.trim();
    return r.ok && /^[0-9a-f]{40,64}$/.test(sha) ? sha : null;
  }

  /**
   * Does git ignore `rel` in this checkout? true / false, or null when git
   * could not say. A TRACKED folder is not ignored (git answers from the
   * index), which is the point: only ignored folders may be shared by link.
   */
  async isIgnored(folder: string, rel: string, budgetMs = WRITE_BUDGET_MS): Promise<boolean | null> {
    // Not `check-ignore`: it refuses the guard's `--literal-pathspecs` outright
    // ("pathspec magic not supported"). `ls-files --ignored --directory` takes
    // it, and lists an ignored folder as `rel/` — the WHOLE folder. A folder
    // that is only partly ignored lists its ignored files instead, which is
    // not the folder being ignored, so only an exact line counts.
    const r = await this.run(
      folder,
      ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory', '--', rel],
      budgetMs
    );
    if (!r.ok) return null;
    const want = rel.replace(/\\/g, '/').replace(/\/+$/, '');
    return r.out.split('\0').some((l) => l.replace(/\/+$/, '') === want);
  }

  /**
   * The files under `folder`, as git sees them (issue 2093): `git-ls-files.ts`
   * has the arguments and the parser. `null` when git could not say.
   *
   * A run that hit `maxOutput` (each has its own) or its budget answers with what
   * it had printed and `cut` set: part of a list, called part of one, beats none.
   *
   * No filter guard: `ls-files` compares nothing by content (`--deleted` is a
   * look-up, `--modified` is not asked), so no driver has a reason to run.
   */
  async lsFiles(folder: string, budgetMs: number, maxOutput: number): Promise<LsFilesRun | null> {
    const ask = async (args: readonly string[]): Promise<LsFilesRun | null> => {
      const r = await this.run(folder, [...args], budgetMs, undefined, { maxOutput });
      if (r.ok) return { out: r.out, cut: null };
      // up to the last whole name: the other run's output follows this one's
      const out = r.out.slice(0, r.out.lastIndexOf(String.fromCharCode(0)) + 1);
      if (r.failure === 'too-large') return { out, cut: 'count' };
      if (r.failure === 'timeout') return { out, cut: 'time' };
      return null;
    };
    const [tracked, untracked] = await Promise.all([ask(LS_TRACKED_ARGS), ask(LS_UNTRACKED_ARGS)]);
    if (!tracked || !untracked) return null;
    return { out: tracked.out + untracked.out, cut: tracked.cut ?? untracked.cut };
  }

  /**
   * Which of `paths` this repository marks generated in `.gitattributes`
   * (issue 1827): `linguist-generated`, or `-diff`. One `check-attr` for the
   * whole list, paths on stdin; see `git-attributes.ts`.
   *
   * `null` when git could not say — the caller folds by filename alone then,
   * and nothing else changes (fail-open). An empty list asks git nothing.
   */
  async generatedPaths(
    folder: string,
    paths: readonly string[],
    budgetMs = DIFF_BUDGET_MS
  ): Promise<string[] | null> {
    if (paths.length === 0) return [];
    const r = await asShown(() =>
      this.run(folder, [...CHECK_ATTR_ARGS], budgetMs, undefined, { input: checkAttrInput(paths) })
    );
    return r.ok ? parseCheckAttr(r.out) : null;
  }

  /**
   * The branches a new worktree can use or start from, the default base, and
   * the project's own base (#1709): `setting` (the project's "New worktrees
   * start from") as a ref that exists now, else null. A setting that is not a
   * branch (a tag, a sha) is kept when git says it names a commit.
   */
  async branches(folder: string, budgetMs = WRITE_BUDGET_MS, setting?: unknown): Promise<ProjectBranches | null> {
    const left = gitBudget(budgetMs);
    const refs = await this.run(folder, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'], left);
    if (!refs.ok) return null;
    const parsed = parseBranchRefs(refs.out);
    const originHead = await this.run(folder, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], left);
    const head = await this.run(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD'], left);
    const defaultBase = pickDefaultBase(
      parsed,
      originHead.ok ? originHead.out.trim() || null : null,
      head.ok ? head.out.trim() || null : null
    );
    let projectBase = resolveBaseSetting(parsed, setting);
    if (projectBase === null && isRev(setting) && setting.trim() === setting) {
      projectBase = (await this.revParse(folder, setting, left())) ? setting : null;
    }
    return { ...parsed, defaultBase, projectBase };
  }

  // ── FINISHING A WORKTREE (E42 step 3, #1638) ──────────────────────────────
  //
  // Reads that touch the working tree (`diff --shortstat`, the unmerged list)
  // go through the #776 guard env, like `status` and `diff`: these run in a
  // worktree folder that may hold no session at all, which is the "read a
  // repository unbidden" case the guard exists for. The writes go through
  // `network(…)` like `checkout`, so every guard applies and a refusal is git's
  // own words. Every call is bounded.

  /** A read through the #776 guard, or null when the guard (or git) refused. */
  private async guardedRead(folder: string, args: string[], limit: number | GitBudget): Promise<GitRun | null> {
    const left = typeof limit === 'number' ? gitBudget(limit) : limit;
    const guard = await this.guardEnv(folder, left);
    if (!guard.env) return null;
    const r = await this.run(folder, args, left, guard.env);
    return r.ok ? r : null;
  }

  /** Commits HEAD has that `base` lacks (ahead) and the reverse (behind). */
  async aheadBehind(
    folder: string,
    base: unknown,
    budgetMs = STATS_BUDGET_MS
  ): Promise<{ ahead: number; behind: number } | null> {
    if (!isRev(base)) return null;
    const r = await this.run(folder, ['rev-list', '--left-right', '--count', `${base}...HEAD`], budgetMs);
    if (!r.ok) return null;
    const m = /^(\d+)\s+(\d+)/.exec(r.out.trim());
    return m ? { behind: Number(m[1]), ahead: Number(m[2]) } : null;
  }

  /**
   * Where every local branch stands against its upstream (issue 1667, the
   * card's "not pushed" mark), as of the last fetch: no network, and ONE git
   * process per repository however many worktrees it has. Keyed by short
   * branch name: `none` = no upstream (never pushed), `gone` = its upstream was
   * deleted (typically after its PR merged), `set` = `ahead` commits are not
   * pushed. Null when git could not say.
   */
  async upstreams(
    folder: string,
    budgetMs = STATS_BUDGET_MS
  ): Promise<Map<string, { upstream: 'none' | 'gone' | 'set'; ahead: number }> | null> {
    const r = await this.run(
      folder,
      ['for-each-ref', '--format=%(refname) %(upstream) %(upstream:track)', 'refs/heads/'],
      budgetMs
    );
    if (!r.ok) return null;
    const out = new Map<string, { upstream: 'none' | 'gone' | 'set'; ahead: number }>();
    for (const line of r.out.split(/\r?\n/)) {
      // ref names cannot hold a space, so the three fields split cleanly
      const [ref = '', upstream = '', ...track] = line.split(' ');
      if (!ref.startsWith('refs/heads/')) continue;
      const branch = ref.slice('refs/heads/'.length);
      if (upstream === '') {
        out.set(branch, { upstream: 'none', ahead: 0 });
        continue;
      }
      const t = track.join(' ');
      if (/\bgone\b/.test(t)) {
        out.set(branch, { upstream: 'gone', ahead: 0 });
        continue;
      }
      const m = /ahead (\d+)/.exec(t);
      out.set(branch, { upstream: 'set', ahead: m ? Number(m[1]) : 0 });
    }
    return out;
  }

  /**
   * Lines this worktree changes against where it left `base` (the merge base),
   * committed or not: what the branch would bring, plus what is not committed
   * yet. Tracked files only (an untracked file has no "before").
   */
  async lineStats(
    folder: string,
    base: unknown,
    budgetMs = STATS_BUDGET_MS
  ): Promise<{ added: number; removed: number } | null> {
    if (!isRev(base)) return null;
    // Each its own (issue 2376): five of them, and where one takes two seconds a
    // limit they share would never let the last one finish
    const each = gitEach(budgetMs);
    const mb = await this.run(folder, ['merge-base', base, 'HEAD'], each);
    const sha = mb.out.trim();
    if (!mb.ok || !/^[0-9a-f]{40,64}$/.test(sha)) return null;
    const r = await this.guardedRead(
      folder,
      ['diff', '--shortstat', '--no-color', '--no-textconv', '--no-ext-diff', sha],
      each
    );
    if (!r) return null;
    return parseShortstat(r.out);
  }

  /** Is a merge stopped half-way in this checkout? null when git could not say. */
  async mergeInProgress(folder: string, budgetMs = WRITE_BUDGET_MS): Promise<boolean | null> {
    const r = await this.run(folder, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], budgetMs);
    if (r.failure === 'timeout' || r.failure === 'no-exec') return null;
    return r.ok && r.out.trim() !== '';
  }

  /** Files git left in conflict, or null when it could not say. */
  async unmergedFiles(folder: string, budgetMs = WRITE_BUDGET_MS): Promise<string[] | null> {
    const r = await this.guardedRead(folder, ['diff', '--name-only', '--diff-filter=U', '-z'], budgetMs);
    if (!r) return null;
    return [...new Set(r.out.split('\0').filter((l) => l !== ''))];
  }

  /**
   * Merge `ref` into this checkout's branch. Stops (and stays stopped) on conflicts.
   * `asNamed`: every file lands under the name it has on its own branch, whatever the
   * repository's settings say, for `mergeOverwrites` goes by those names. Git otherwise
   * moves what `ref` added in a folder that this branch renamed, and there it can write
   * over a file nobody looked for (issue 2355). `checked`: only the settings that `mergeOverwrites` cannot
   * follow do not count (`asNamedPins`). `called`: what `ref` was the tip of (`branch 'x'`), for the
   * merge's message; merging the commit that was checked, it would otherwise name that. `ready` and `branch`: what
   * was asked already, for the check, and the branch checked out here.
   */
  async mergeRef(
    folder: string,
    ref: unknown,
    opts: { noFf?: boolean; asNamed?: boolean; checked?: boolean; called?: string; ready?: Ready; branch?: string | null } = {},
    budgetMs = WRITE_BUDGET_MS
  ): Promise<GitWriteResult> {
    if (!isRev(ref)) return refusedBranch();
    // side by side: none of them needs another
    const guard = opts.ready?.guard ?? asUserStep(() => this.guardEnv(folder, () => budgetMs));
    const [said, pins] = await asUserStep(() =>
      Promise.all([
        opts.called === undefined ? null : this.mergeTitle(folder, ref, opts.called, budgetMs),
        opts.asNamed || opts.checked ? this.asNamedPins(folder, budgetMs, opts) : { args: [], config: [] },
      ])
    );
    if (!pins) return refused(NO_BRANCH);
    const args = ['--no-edit', ...(opts.noFf ? ['--no-ff'] : []), ...(said ? ['-m', said] : []), ref];
    const names = opts.asNamed ? ['-c', 'merge.directoryRenames=false'] : [];
    return this.network(folder, [...names, 'merge', ...pins.args, ...args], budgetMs, {
      network: false,
      config: pins.config,
      guard,
    });
  }

  /** What git itself would call the merge of that here: `Merge branch 'x' into y`. */
  private async mergeTitle(folder: string, sha: string, called: string, budgetMs: number): Promise<string> {
    const r = await this.run(folder, ['fmt-merge-msg', '--no-log'], budgetMs, undefined, {
      input: `${sha}\t\t${called} of .\n`,
    });
    return (r.ok && r.out.trim()) || `Merge ${called}`;
  }

  /**
   * Two more settings that put a merge's files under other names (measured, issue 2364):
   * `branch.<name>.mergeOptions`, with `-X subtree=<folder>`, and `pull.twohead`, which says how
   * to merge when nobody does. The first can also hold `--no-commit`: a merge git calls
   * done with nothing committed. Either can also make a merge commit of a fast-forward, `--ff-only`
   * or not (measured, issue 2399). Null when git could not say which branch it is.
   * `known`: what was asked already (`branch`: null for a detached head).
   */
  private async asNamedPins(
    folder: string,
    budgetMs: number,
    known: { ready?: Ready; branch?: string | null } = {}
  ): Promise<{ args: string[]; config: Array<[string, string]> } | null> {
    const [head, how] = await Promise.all([
      known.branch === undefined ? this.run(folder, ['symbolic-ref', '--quiet', 'HEAD'], budgetMs) : null,
      this.setting(folder, 'pull.twohead', budgetMs, known.ready),
    ]);
    if (head && !head.ok && head.failure !== 'failed') return null;
    const branch = head ? branchIn(head.out.trim()) : known.branch;
    // what could not be read counts as set
    const set = how === undefined ? 'ort' : (how ?? '');
    return {
      // (`ort` is what `merge-tree` goes by, and git's own choice since 2.34)
      args: set === 'ort' || set === 'recursive' ? [] : ['-s', 'ort'],
      config: branch ? [[`branch.${branch}.mergeOptions`, '']] : [],
    };
  }

  /**
   * The files that merging `ref` here makes, as a tree, without touching the folder (`git merge-tree
   * --write-tree`, git 2.38). With conflicts too: it is what git then leaves in the folder.
   * `asNamed`: as `mergeRef` with that does it, else as the user's settings say. No
   * `tree`: this git does not know how. Null when it could not say.
   */
  private async mergedTree(
    folder: string,
    ref: string,
    asNamed: boolean,
    env: NodeJS.ProcessEnv,
    budgetMs: number
  ): Promise<{ tree?: string; stops?: boolean } | null> {
    const r = await this.run(
      folder,
      [...(asNamed ? ['-c', 'merge.directoryRenames=false'] : []), 'merge-tree', '--write-tree', '--no-messages', 'HEAD', ref],
      budgetMs,
      env
    );
    if (!r.ok && r.failure !== 'failed') return null;
    // (conflicts are an exit code of 1, with the tree all the same)
    const tree = /^([0-9a-f]{40,64})\r?\n/.exec(r.out)?.[1];
    return tree ? { tree, stops: !r.ok } : {};
  }

  /**
   * What merging `ref` here, or going to that commit (`how`), would cost the user without a word (issues 2355,
   * 2364 and 2399): files it writes that this branch does not have, where the folder has
   * something by that name that git does not track. In a clean checkout that is a file
   * git ignores, and git counts those as expendable. Which file is ignored, and by what, is not
   * asked: no setting can make one of them look like nothing. In a folder with changes, which only
   * `exact` is for, also a new file, which git would refuse by itself. Null when git could not say.
   *
   * What it writes is what `mergedTree` has that HEAD has not. A git that cannot make that tree gets
   * `ref` itself instead, which has everything the merge can write and more: a file that
   * only this side removed since the branch was made is then refused as well.
   *
   * ⚠️ **ALL OF IT IN THE CHECKOUT'S TOP FOLDER**, wherever `asked` is in it: git names what it writes from there, and a
   * session can have a subfolder. So the names in the answer start at `top`.
   *
   * `within`: a submodule that git takes along (`submodule.recurse`), so those in it go along too.
   * `ready`: what the step itself needs as well; without it the top folder and the rest are asked here.
   */
  async mergeOverwrites(
    asked: string,
    ref: unknown,
    how: MergeHow = 'named',
    { budgetMs = WRITE_BUDGET_MS, within = false, ready }: { budgetMs?: number; within?: boolean; ready?: Ready } = {}
  ): Promise<MergeLosses | null> {
    if (!isRev(ref)) return null;
    const deadline = Date.now() + budgetMs;
    const left = (): number => Math.max(1, deadline - Date.now());
    const top = ready?.top ?? (await this.root(asked, left()));
    if (!top) return null;
    const folder = top;
    const at = ready ?? this.ready(top, left);
    const guarded = async (): Promise<NodeJS.ProcessEnv | null> => (await at.guard).env;
    const read = async (args: string[]): Promise<GitRun | null> => {
      const env = await guarded();
      const r = env && (await this.run(folder, args, left(), env));
      return r && r.ok ? r : null;
    };
    let made: { tree?: string; stops?: boolean } = { tree: ref, stops: false };
    if (how !== 'exact') {
      const env = await guarded();
      const m = env && (await this.mergedTree(folder, ref, how === 'named', env, left()));
      if (!m) return null;
      made = m;
    }
    const { tree } = made;
    const changes = async (from: string): Promise<GitRun> =>
      this.run(
        folder,
        ['diff-tree', '-r', '--raw', '--no-abbrev', '-z', '--no-renames', '--ignore-submodules=none', from, tree ?? ref, '--'],
        left()
      );
    let r = await changes('HEAD');
    if (r.failure === 'failed' && how === 'exact') {
      // a repository with no commit yet: everything is new
      const none = await this.emptyTreeIfUnborn(folder, left());
      if (none) r = await changes(none);
    }
    if (!r.ok) return null;
    // `:<mode> <mode> <blob> <blob> <letter>`, then the name
    const fields = r.out.split('\0');
    const changed = new Map<string, { how: string; was: string; mode: string; oid: string }>();
    const folders = new Set<string>();
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const [was, mode, , oid, how] = fields[i].split(' ');
      const parts = fields[i + 1].split('/');
      changed.set(fields[i + 1], { how, was: was.slice(1), mode, oid });
      for (let n = 1; n < parts.length; n++) folders.add(parts.slice(0, n).join('/'));
    }

    /** what lies where the merge writes; `oid`: a plain file, and the text that would replace it */
    const inTheWay = new Map<string, { dir: boolean; oid?: string }>();
    /** where a folder has to be: is there one, nothing, or something else, which is replaced */
    const above = new Map<string, 'folder' | 'nothing' | 'else'>();
    const lead = async (rel: string): Promise<'folder' | 'nothing' | 'else'> => {
      const known = above.get(rel);
      if (known) return known;
      const s = await lies(folder, rel);
      const is = !s ? 'nothing' : s.isDirectory() ? 'folder' : 'else';
      above.set(rel, is);
      return is;
    };
    for (const [file, { how, was, mode, oid }] of changed) {
      // Where one side has a file and the other a folder, or a link, git keeps both and
      // gives one of them such a name, and writes over what has it already. (The tree has them.)
      if (!tree && (how === 'T' || folders.has(file))) {
        for (const side of ['HEAD', ref.replace(/\//g, '_')]) {
          const s = await lies(folder, `${file}~${side}`);
          if (s) inTheWay.set(`${file}~${side}`, { dir: s.isDirectory() });
        }
      }
      if (how === 'D') continue;
      // a file, or a link, where a folder has to be is replaced as well: also where git has a folder that the user deleted
      const parts = file.split('/');
      let is: 'folder' | 'nothing' | 'else' = 'folder';
      for (let i = 1; i < parts.length && is === 'folder'; i++) {
        const rel = parts.slice(0, i).join('/');
        is = await lead(rel);
        if (is !== 'else') continue;
        // A junction in the place of a tracked folder is one to git, and it writes through it: no loss while the file it
        // changes is there. (A symbolic link, which is what the other systems have, it replaces: measured, issue 2399.)
        const there = how !== 'A' && process.platform === 'win32' ? await lies(folder, file) : null;
        if (there?.isDirectory() !== (was === '160000')) inTheWay.set(rel, { dir: false });
      }
      if (is !== 'folder' || how !== 'A') continue;
      const s = await lies(folder, file);
      if (s) inTheWay.set(file, { dir: s.isDirectory(), ...(s.isFile() && mode.startsWith('100') ? { oid } : {}) });
    }

    // What git tracks is no loss: it is in this branch. So a name that changed only its
    // letters, and a file that became a folder or the other way round, are left out. Asked by
    // the names on the disk: git compares letters, and one of the user's in others would be missed.
    const seen = new Map<string, Promise<string[]>>();
    const names = new Map<string, { dir: boolean; oid?: string }>();
    for (const [rel, what] of inTheWay) names.set(await asOnDisk(folder, rel, seen), what);
    const all = [...names.keys()];
    const files = new Set<string>();
    for (let i = 0; i < all.length; i += OVERWRITES_AT_ONCE) {
      const some = all.slice(i, i + OVERWRITES_AT_ONCE);
      const k = await read(['ls-files', '-z', '--', ...some]);
      if (!k) return null;
      const has = new Set(k.out.split('\0'));
      for (const f of some) if (!names.get(f)!.dir && !has.has(f)) files.add(f);
      // of a folder, what in it is not tracked; one that has nothing else is one name, not a list of 100,000
      const dirs = some.filter((f) => names.get(f)!.dir);
      if (dirs.length === 0) continue;
      const u = await read(['ls-files', '--others', '--directory', '--no-empty-directory', '-z', '--', ...dirs]);
      if (!u) return null;
      for (const f of u.out.split('\0')) if (f !== '') files.add(f.replace(/\/$/, ''));
    }

    // Git tracks `config/a` and the disk says `Config`: one file, whatever its letters
    if (files.size > 0 && process.platform !== 'linux') {
      const k = await read(['ls-files', '-z']);
      if (!k) return null;
      const byLetters = new Map(k.out.split('\0').map((n) => [fold(n), n]));
      for (const f of [...files]) {
        const tracked = byLetters.get(fold(f));
        if (tracked === undefined) continue;
        const [a, b] = [await lies(folder, tracked), await lies(folder, f)];
        if (a && b && a.ino === b.ino && a.dev === b.dev) files.delete(f);
      }
    }

    // The same text as the one that comes: nothing is written over
    const same: string[] = [];
    for (const f of [...files]) {
      const oid = names.get(f)?.oid;
      if (oid === undefined || !(await holdsBlob(folder, f, oid))) continue;
      files.delete(f);
      same.push(f);
    }
    // A merge that git refuses resets the ones marked `assume-unchanged`, not those marked `skip-worktree`
    const hiddenOnes = (await at.marks)?.filter((m) => changed.has(m.name) || (how !== 'exact' && m.assumed));
    if (!hiddenOnes) return null;
    let secret: string[] = [];
    if (hiddenOnes.length > 0) {
      const env = await guarded();
      const differ = env && (await this.changedOf(folder, hiddenOnes, [], env, left()));
      if (!differ) return null;
      secret = differ;
    }
    const hidden = secret.filter((f) => changed.has(f));
    const reset = secret.filter((f) => !changed.has(f));

    // A submodule that a file, or a link, takes the place of: git deletes its folder with all that is in it
    for (const [name, c] of changed) {
      if (c.was !== '160000' || c.how !== 'T') continue;
      const env = await guarded();
      const its = env && (await this.lostWith(path.join(folder, name), env, left));
      if (!its) return null;
      for (const f of its) files.add(f === '' ? name : `${name}/${f}`);
    }

    // One that git takes along to another commit has files of its own in the way
    let moved: string[] = [];
    if (how === 'exact') {
      const subs = [...changed].filter(([, c]) => c.mode === '160000' && c.how !== 'D').map(([name, c]) => ({ name, oid: c.oid }));
      const out = subs.filter((s) => fs.existsSync(path.join(folder, s.name, '.git')));
      if (out.length > 0 && (within || (await this.recursesInto(at, left())))) {
        moved = out.map((s) => s.name);
        for (const s of out) {
          const sub = path.join(folder, s.name);
          const its = await this.mergeOverwrites(sub, s.oid, 'exact', { budgetMs: left(), within: true, ready: this.ready(sub, left) });
          if (!its) return null;
          for (const f of its.files) files.add(`${s.name}/${f}`);
          hidden.push(...its.hidden.map((f) => `${s.name}/${f}`));
        }
      }
    }
    const found = { top, files: [...files].sort(), hidden, same, reset, moved, strays: [], ...(made.stops === undefined ? {} : { stops: made.stops }) };
    if (how !== 'named') return found;

    // Under the old name of a folder this side renamed: with the user's own settings they are not in that place
    let strays: string[] = [];
    const env = await guarded();
    const usual = tree ? env && (await this.mergedTree(folder, ref, false, env, left())) : made;
    if (!usual) return null;
    if (tree && usual.tree && usual.tree !== tree) {
      const d = await this.run(
        folder,
        ['diff-tree', '-r', '--name-only', '-z', '--no-renames', '--diff-filter=D', tree, usual.tree, '--'],
        left()
      );
      if (!d.ok) return null;
      strays = d.out.split('\0').filter((f) => f !== '');
    }
    return { ...found, strays };
  }

  /** The tree of nothing, when no commit has been made here; null when there is one, or git could not say. */
  private async emptyTreeIfUnborn(folder: string, budgetMs: number): Promise<string | null> {
    const head = await this.run(folder, ['rev-parse', '--verify', '--quiet', 'HEAD'], budgetMs);
    if (head.failure !== 'failed') return null;
    const none = await this.run(folder, ['hash-object', '-t', 'tree', '--stdin'], budgetMs, undefined, { input: '' });
    return none.ok ? none.out.trim() : null;
  }

  /** Do a checkout and a pull take submodules along here? What could not be read is a yes. */
  private async recursesInto(at: Ready, budgetMs: number): Promise<boolean> {
    const set = await this.setting(at.top, 'submodule.recurse', budgetMs, at);
    return set !== undefined && !/^(?:false|no|off|0*)$/i.test(set ?? 'true');
  }

  /**
   * What goes when this submodule's folder is deleted: whatever git has nowhere else (measured, issue 2399). Its commits are
   * in the repository's `.git`, unless its own `.git` is a folder. An empty name: all of it. Null when git could not say.
   */
  private async lostWith(dir: string, env: NodeJS.ProcessEnv, left: () => number): Promise<string[] | null> {
    const s = await lies(dir, '');
    if (!s) return [];
    const own = s.isDirectory() ? await lies(dir, '.git') : null;
    if (!own) return s.isDirectory() && (await fs.promises.readdir(dir)).length === 0 ? [] : [''];
    if (own.isDirectory()) return [''];
    const [st, hidden, staged] = await Promise.all([
      this.run(dir, ['status', '--porcelain', '-z', '--no-renames', '--ignored', '--untracked-files=normal'], left, env),
      this.changedHidden(dir, left()),
      this.run(dir, ['ls-files', '--stage', '-z'], left),
    ]);
    if (!st.ok || !hidden || !staged.ok) return null;
    const subs = gitlinkPaths(staged.out);
    const names = st.out.split('\0').map((l) => l.slice(3).replace(/\/$/, '')).filter((n) => n !== '' && !subs.includes(n));
    for (const sub of subs) {
      const its = await this.lostWith(path.join(dir, sub), env, left);
      if (!its) return null;
      names.push(...its.map((f) => (f === '' ? sub : `${sub}/${f}`)));
    }
    return [...new Set([...names, ...hidden])];
  }

  /**
   * Where in which checkout a step is asked for, and what else `rev-parse` can say in the same go: `more`, which
   * prints `lines` lines. `rest`: those, as far as it came; `all`: it could say them all. `no`: there is no checkout here.
   */
  private async placeOf(folder: string, more: readonly string[], lines: number, budgetMs: number): Promise<Place | { no: GitWriteResult }> {
    const r = await this.run(folder, ['rev-parse', '--show-toplevel', '--show-prefix', '--absolute-git-dir', ...more], budgetMs);
    if (r.failure === 'no-exec') return { no: refused('switchboard could not run git here') };
    const [top, prefix, gitDir, ...rest] = r.out.split(/\r?\n/);
    // (each line ends with a break, so there is an empty one after the last)
    if ((!r.ok && r.failure !== 'failed') || !path.isAbsolute(top) || (r.ok && rest.length !== lines + 1)) {
      return { no: refused(gitSaid(r.err) ?? 'git could not say where this repository is') };
    }
    // The step asks in the top folder what it then does in this one, so git has to find the same repository in both
    if (!samePath(top, folder)) {
      if (!(await isHere(top))) return { no: refused(OTHER_NAMES) };
      const there = await this.run(top, ['rev-parse', '--absolute-git-dir'], budgetMs);
      if (!there.ok || !samePath(there.out.replace(/\r?\n$/, ''), gitDir)) {
        return { no: refused('the settings of this repository put its files in another folder, so switchboard leaves this step to you') };
      }
    }
    return { top: path.normalize(top), real: path.join(top, prefix), inside: prefix !== '', rest, all: r.ok };
  }

  /**
   * `no`: going to that commit would write over something of the user's, or git could not say: the refusal, with the
   * names (issue 2399). `moved`: the submodules that go along.
   */
  private async lookAt(place: Place, ready: Ready, commit: string, budgetMs: number): Promise<{ no?: GitWriteResult; moved: string[] }> {
    // (a file that nobody may look at throws)
    const losses = await this.mergeOverwrites(place.top, commit, 'exact', { budgetMs, ready }).catch(() => null);
    if (!losses) return { no: refused('git could not say which files that would write over, so nothing was changed'), moved: [] };
    const hidden = losses.files.length === 0;
    const files = hidden ? losses.hidden : losses.files;
    if (files.length === 0) return { moved: losses.moved };
    return {
      no: {
        ...refused('it would write over files of yours that Git does not have, so nothing was changed'),
        inTheWay: { hidden, ...listed(files), ...(place.inside ? { from: place.top } : {}) },
      },
      moved: losses.moved,
    };
  }

  /**
   * Do these tracked files hold the text the index has (`true`), or another? One that is
   * not tracked holds another. A name that is not in the answer could not be looked at.
   */
  async holdCommitted(folder: string, names: readonly string[], budgetMs = WRITE_BUDGET_MS): Promise<Map<string, boolean> | null> {
    const guard = await this.guardEnv(folder, () => budgetMs);
    if (!guard.env) return null;
    const out = new Map<string, boolean>();
    const files: Array<{ name: string; oid: string }> = [];
    for (let i = 0; i < names.length; i += OVERWRITES_AT_ONCE) {
      const some = names.slice(i, i + OVERWRITES_AT_ONCE);
      const l = await this.run(folder, ['ls-files', '-s', '-z', '--', ...some], budgetMs, guard.env);
      if (!l.ok) return null;
      const has = new Map(l.out.split('\0').map((x) => [x.slice(x.indexOf('\t') + 1), x.split(' ')[1]]));
      for (const name of some) {
        const oid = has.get(name);
        if (oid === undefined) out.set(name, false);
        else if (CAN_BE_A_LINE(name)) files.push({ name, oid });
      }
    }
    const differ = await this.differing(folder, files, [], guard.env, budgetMs);
    if (!differ) return null;
    for (const { name } of files) out.set(name, !differ.includes(name));
    return out;
  }

  /** The files whose text is not that blob: as git would add it, and as it lies there. One committed with CRLF is only the same in the second. */
  private async differing(
    folder: string,
    files: Array<{ name: string; oid: string }>,
    at: readonly string[],
    env: NodeJS.ProcessEnv,
    budgetMs: number
  ): Promise<string[] | null> {
    let differ = files;
    for (const args of [['--stdin-paths'], ['--no-filters', '--stdin-paths']]) {
      if (differ.length === 0) break;
      const r = await this.run(folder, [...at, 'hash-object', ...args], budgetMs, env, {
        input: differ.map((f) => `${f.name}\n`).join(''),
      });
      if (!r.ok) return null;
      const ids = r.out.trim().split('\n');
      differ = differ.filter((f, i) => ids[i] !== f.oid);
    }
    return differ.map((f) => f.name);
  }

  /** Put a stopped merge back the way it was before it started. */
  async mergeAbort(folder: string, budgetMs = WRITE_BUDGET_MS): Promise<GitWriteResult> {
    return this.network(folder, ['merge', '--abort'], budgetMs, { network: false });
  }

  /** The repo's remotes (`origin`, …), or null when git could not say. */
  async remoteNames(folder: string, budgetMs = WRITE_BUDGET_MS): Promise<string[] | null> {
    const r = await this.run(folder, ['remote'], budgetMs);
    if (!r.ok) return null;
    return r.out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l !== '');
  }

  /** Did `branch` have the name `was` before (`git branch -m`), also some names ago? By git's own log of it; false when that does not say so. */
  async renamedFrom(folder: string, branch: string, was: string, budgetMs = WRITE_BUDGET_MS): Promise<boolean> {
    const ref = `refs/heads/${branch}`;
    if (!isRev(ref)) return false;
    const r = await this.run(folder, ['log', '-g', '--no-show-signature', '--format=%gs', ref, '--'], budgetMs);
    let name = ref;
    for (const line of r.ok ? r.out.split(/\r?\n/) : []) {
      const m = /^Branch: renamed (refs\/heads\/.+) to (refs\/heads\/.+)$/.exec(line);
      if (m?.[2] === name) name = m[1];
      if (name === `refs/heads/${was}`) return true;
    }
    return false;
  }

  /**
   * The hooks that look at a merge before it is made, and that a `git merge` typed in this top folder
   * would run (issue 2413). `mergeRef` runs none: see `guardArgs`. Our own `core.hooksPath`
   * is on this command too, as git's "command" scope. What cannot be read is not named.
   */
  async mergeHooks(top: string, budgetMs = WRITE_BUDGET_MS): Promise<string[]> {
    const [set, common] = await Promise.all([
      this.run(top, ['config', '--show-scope', '-z', '--type=path', '--get-all', 'core.hooksPath'], budgetMs),
      this.commonDir(top, budgetMs),
    ]);
    const said = set.ok ? set.out.split('\0') : [];
    const own = said.filter((_v, i) => i % 2 === 1 && said[i - 1] !== 'command').pop();
    const dir = own ? path.resolve(top, own) : common && path.join(common, 'hooks');
    if (!dir) return [];
    return ['pre-merge-commit', 'commit-msg'].filter((name) => {
      try {
        // git passes over one that is not executable, where files can be that
        fs.accessSync(path.join(dir, name), fs.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  }

  /** How many commits `rev` has that `base` does not; null when unknown. */
  async countNotOn(folder: string, rev: unknown, base: unknown, budgetMs = WRITE_BUDGET_MS): Promise<number | null> {
    if (!isRev(rev) || !isRev(base)) return null;
    const r = await this.run(folder, ['rev-list', '--count', `${base}..${rev}`], budgetMs);
    const n = Number(r.out.trim());
    return r.ok && Number.isInteger(n) ? n : null;
  }

  /** How many commits `rev` has that no branch, tag or remote has; null when unknown (issue 2147). */
  async countLoose(folder: string, rev: unknown, budgetMs = WRITE_BUDGET_MS): Promise<number | null> {
    if (!isRev(rev)) return null;
    const r = await this.run(folder, ['rev-list', '--count', rev, '--not', '--branches', '--tags', '--remotes'], budgetMs);
    const n = Number(r.out.trim());
    return r.ok && r.out.trim() !== '' && Number.isInteger(n) ? n : null;
  }

  /**
   * `git worktree remove` (with `--force` only when the user insisted on
   * removing uncommitted work). ⚠️ **UNLINK SHARED FOLDERS FIRST** (#916): the
   * caller goes through `worktree-links.removeWorktreeFolder`, never straight here.
   *
   * It is stopped only when nothing has gone for `stillMs` (issue 2184), and by
   * the time that comes back (`stopped`) nothing of it is deleting any more.
   *
   * `takenOut`: tracked paths that are missing because the caller took links out
   * (issue 2181). Git still makes its own check, right before it deletes, with a
   * COPY of the worktree's index in which those paths are marked as not being on
   * disk: anything else that is changed or new is refused as ever, and the real
   * index is not touched. Without a copy git refuses, which is the safe way round.
   *
   * ⚠️ **THE MARK ALONE HIDES WORK (measured, git 2.51).** A file written at one of
   * those paths after the links were taken out is one git does not look at, and
   * deletes. In a sparse checkout git takes the mark off every path that IS on
   * disk, so this one command runs as in one (`PRESENT_FILES_COUNT`).
   */
  async worktreeRemove(
    repo: string,
    target: string,
    force: boolean,
    stillMs = WORKTREE_BUDGET_MS,
    takenOut: readonly string[] = []
  ): Promise<GitWriteResult> {
    if (!isAbsoluteLocal(target)) return refused('switchboard will not remove that folder');
    if (!force && takenOut.length > 0 && (await this.countsPresentFiles(target)) === false) {
      // git itself would speak of changes, and there are none
      return refused('this Git is too old to remove a worktree that has links committed in it. Version 2.36 or newer is needed.');
    }
    const index = !force && takenOut.length > 0 ? await this.indexWithout(target, takenOut) : null;
    const watch = watchDeletion(target);
    try {
      return await this.network(repo, ['worktree', 'remove', ...(force ? ['--force'] : []), target], stillMs, {
        network: false,
        moving: (withinMs) => watch.moved(withinMs),
        ...(index ? { index: index.file } : {}),
      });
    } finally {
      watch.stop();
      await index?.drop();
    }
  }

  /** A copy of a worktree's index with `paths` marked skip-worktree; null when it could not be made. */
  private async indexWithout(
    folder: string,
    paths: readonly string[]
  ): Promise<{ file: string; drop: () => Promise<void> } | null> {
    if ((await this.countsPresentFiles(folder)) !== true) return null;
    const at = await this.run(folder, ['rev-parse', '--path-format=absolute', '--git-path', 'index'], WRITE_BUDGET_MS);
    const real = at.out.trim();
    if (!at.ok || !path.isAbsolute(real)) return null;
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sb-index-')).catch(() => null);
    if (!dir) return null;
    const file = path.join(dir, 'index');
    const drop = async (): Promise<void> => {
      for (const f of [file, `${file}.lock`]) await fs.promises.unlink(f).catch(() => undefined);
      await fs.promises.rmdir(dir).catch(() => undefined);
    };
    try {
      const { mtimeMs } = await fs.promises.stat(real);
      await fs.promises.copyFile(real, file);
      // Git trusts a file's time and size only when the file is OLDER than the
      // index, or an edit made in the same instant would go unseen. A copy may be
      // newer than what it is a copy of (Windows keeps the time, Linux does not),
      // so it is given the time back, and a bit.
      const then = Math.floor(mtimeMs / 1000) - 2;
      await fs.promises.utimes(file, then, then);
      const guard = await this.guardEnv(folder, () => WRITE_BUDGET_MS);
      const marked =
        guard.env &&
        (await this.run(
          folder,
          ['update-index', '--skip-worktree', '-z', '--stdin'],
          WRITE_BUDGET_MS,
          { ...guard.env, GIT_INDEX_FILE: file },
          { input: paths.map((p) => `${p}\0`).join('') }
        ));
      if (marked && marked.ok) return { file, drop };
    } catch {
      /* refused below, by git */
    }
    await drop();
    return null;
  }

  /** Does this git honour `PRESENT_FILES_COUNT`? Null when it could not be told; only a definite answer is remembered. */
  private presentFilesCount: boolean | null = null;
  private async countsPresentFiles(folder: string): Promise<boolean | null> {
    if (this.presentFilesCount === null) {
      const r = await this.run(folder, ['version'], WRITE_BUDGET_MS);
      const v = /git version (\d+)\.(\d+)/.exec(r.out);
      if (!r.ok || !v) return null;
      this.presentFilesCount = Number(v[1]) > 2 || (Number(v[1]) === 2 && Number(v[2]) >= 36);
    }
    return this.presentFilesCount;
  }

  /**
   * Tracked files that are not on disk, with the mode and the blob they are
   * committed as (issue 2181); null when git could not say.
   */
  async missingFiles(
    folder: string,
    budgetMs = WRITE_BUDGET_MS
  ): Promise<Array<{ path: string; mode: string; oid: string }> | null> {
    const guard = await this.guardEnv(folder, () => budgetMs);
    if (!guard.env) return null;
    const r = await this.run(folder, ['diff-files', '-z', '--no-renames', '--ignore-submodules=all'], budgetMs, guard.env);
    if (!r.ok) return null;
    const parts = r.out.split('\0');
    const missing: Array<{ path: string; mode: string; oid: string }> = [];
    // `:<mode> <mode now> <blob> <blob now> <status>`, then the path
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const [mode, , oid, , status] = parts[i].replace(/^:/, '').split(' ');
      if (status === 'D') missing.push({ path: parts[i + 1], mode, oid });
    }
    return missing;
  }

  /**
   * Files that are changed and that git does not speak of, because somebody told it
   * not to look (`update-index --assume-unchanged` or `--skip-worktree`; issue 2184).
   * A removal would take them without a word. One that is not on disk is no change:
   * in a sparse checkout most are not. Null when git could not say. `at`: as in
   * `guardEnv`.
   */
  async changedHidden(folder: string, budgetMs = WRITE_BUDGET_MS, at: readonly string[] = []): Promise<string[] | null> {
    const guard = await this.guardEnv(folder, () => budgetMs, { at });
    if (!guard.env) return null;
    const marks = await this.marked(folder, budgetMs, at, guard.env);
    return marks && this.changedOf(folder, marks, at, guard.env, budgetMs);
  }

  /** The files git was told not to look at, changed or not. Null when git could not say. */
  private async marked(
    folder: string,
    budgetMs: number,
    at: readonly string[] = [],
    env?: NodeJS.ProcessEnv
  ): Promise<MarkedFile[] | null> {
    const r = await this.run(folder, [...at, ...MARKED_ARGS], budgetMs, env, WHOLE_INDEX_OPTS);
    return r.ok ? markedIn(r.out) : null;
  }

  /** ...and the changed ones of these. */
  private async changedOf(
    folder: string,
    marks: readonly MarkedFile[],
    at: readonly string[],
    env: NodeJS.ProcessEnv,
    budgetMs: number
  ): Promise<string[] | null> {
    const blobs = async (args: string[], input: string): Promise<string[] | null> => {
      const r = await this.run(folder, [...at, 'hash-object', ...args], budgetMs, env, { input });
      return r.ok ? r.out.trim().split('\n') : null;
    };
    const changed: string[] = [];
    const files: Array<{ name: string; oid: string }> = [];
    for (const { name, mode, oid } of marks) {
      const p = path.join(folder, name);
      const now = await fs.promises.lstat(p).catch(() => null);
      if (!now) continue;
      if (now.isFile() && CAN_BE_A_LINE(name)) files.push({ name, oid });
      else if (mode === '120000' && now.isSymbolicLink()) {
        const target = await fs.promises.readlink(p).catch(() => '');
        const id = await blobs(['--stdin'], process.platform === 'win32' ? target.replace(/\\/g, '/') : target);
        if (id?.[0] !== oid) changed.push(name);
      } else changed.push(name);
    }
    const differ = await this.differing(folder, files, at, env, budgetMs);
    return differ && [...changed, ...differ];
  }

  /**
   * What is in a folder that git does not have, or has differently, for a
   * worktree whose `.git` is gone (issue 2184): git's record of it (`admin`)
   * still has the index. Files by name first, whole new folders after them. Null
   * when git could not say.
   *
   * What the user's settings leave out is asked for: new files, and submodules.
   * New files in a new folder are one entry, that folder: with `.gitignore` gone,
   * a `node_modules` would be a hundred thousand.
   */
  async changedInRest(admin: string, folder: string, budgetMs = WRITE_BUDGET_MS): Promise<string[] | null> {
    const at = [`--git-dir=${admin}`, `--work-tree=${folder}`];
    const guard = await this.guardEnv(folder, () => budgetMs, { at });
    if (!guard.env) return null;
    const [r, staged, hidden] = await Promise.all([
      this.run(
        folder,
        [...at, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=normal', '--ignore-submodules=none'],
        budgetMs,
        guard.env
      ),
      this.run(folder, [...at, 'ls-files', '--stage', '-z'], budgetMs, guard.env),
      this.changedHidden(folder, budgetMs, at),
    ]);
    if (!r.ok || !staged.ok || !hidden) return null;
    const own = new Set<string>(hidden);
    for (const l of r.out.split('\0').filter((x) => x !== '')) {
      const name = l.slice(3);
      // A file that is gone is what a removal makes; the rest is somebody's. Of a
      // conflict git says who deleted the file, not whether it is there
      const conflict = /^(?:.U|U.|AA|DD)/.test(l);
      if (!conflict && l[1] === 'D') continue;
      if ((conflict || l[0] === 'D') && !(await onDisk(path.join(folder, name)))) continue;
      own.add(name);
    }
    // a submodule whose own `.git` went with the rest: git takes it for one that was never filled
    for (const p of gitlinkPaths(staged.out)) {
      const dir = path.join(folder, p);
      const inIt = await fs.promises.readdir(dir).catch(() => []);
      if (inIt.length > 0 && !(await onDisk(path.join(dir, '.git')))) own.add(`${p}/`);
    }
    const all = [...own];
    return [...all.filter((n) => !n.endsWith('/')), ...all.filter((n) => n.endsWith('/'))];
  }

  /** Drop git's records of worktrees whose folders are gone. Deletes no folder. */
  async worktreePrune(repo: string, budgetMs = WRITE_BUDGET_MS): Promise<GitWriteResult> {
    return this.network(repo, ['worktree', 'prune'], budgetMs, { network: false });
  }

  /**
   * Which repository a folder is in, told apart from "none" and from "git could
   * not say" (issue 2190): a project must not be left behind in silence because
   * git refused to look. `command` is what git itself says to run about it.
   */
  async repoAt(folder: string, budgetMs = 5_000): Promise<RepoAt> {
    const r = await this.run(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir'], budgetMs);
    const dir = r.out.trim();
    if (r.ok && path.isAbsolute(dir)) return { kind: 'repo', commonDir: path.normalize(dir) };
    // with a path after it, it is a `.git` file whose repository is not there
    if (/not a git repository \(or any/i.test(r.err)) return { kind: 'none' };
    const lines = r.err.split(/\r?\n/).map((l) => l.trim());
    const command = lines.find((l) => /^git config --global --add safe\.directory \S/.test(l));
    return {
      kind: 'unread',
      reason:
        r.failure === 'timeout'
          ? `git did not answer within ${Math.round(budgetMs / 1000)} seconds`
          : r.failure === 'no-exec'
            ? 'git could not be started'
            : (lines.find((l) => l !== '') ?? 'git gave no reason').replace(/^fatal:\s*/, ''),
      ...(command ? { command } : {}),
    };
  }

  /**
   * Mend the links between a main folder and its worktrees after either was
   * moved (issue 2190, measured: `spike/findings/2190-moved-folder.md`). Run in
   * the main folder, with the places of the worktrees whose links are dead. It
   * writes `.git` link files and nothing else. Never for a COPY: git would take
   * the link away from the original.
   */
  async worktreeRepair(folder: string, moved: readonly string[] = [], budgetMs = WRITE_BUDGET_MS): Promise<GitWriteResult> {
    const at = moved.length > 0 ? ['--', ...moved] : [];
    return this.network(folder, ['worktree', 'repair', ...at], budgetMs, { network: false });
  }

  /**
   * Which repository this folder is (issue 2190). Each half is left out when
   * git could not say it; a shallow clone's first commits are not the
   * repository's, so they are left out too.
   */
  async repoMark(folder: string, budgetMs = 5_000): Promise<RepoMark | undefined> {
    const left = gitBudget(budgetMs);
    const ask = async (args: string[]): Promise<string | undefined> => {
      const r = await this.run(folder, args, left);
      return r.ok ? r.out.trim() : undefined;
    };
    const url = await ask(['config', '--get', 'remote.origin.url']);
    const origin = url ? plainOrigin(url) : undefined;
    const shallow = await ask(['rev-parse', '--is-shallow-repository']);
    // of every branch: a branch with a history of its own may be checked out
    const roots = shallow === 'false' ? await ask(['rev-list', '--max-parents=0', 'HEAD', '--branches']) : undefined;
    return repoMarkOf({ origin, first: roots?.split(/\r?\n/) });
  }

  /** `branch -d`: git deletes it only when it agrees the branch is merged. */
  async deleteMergedBranch(repo: string, branch: unknown, budgetMs = WRITE_BUDGET_MS): Promise<GitWriteResult> {
    if (!isBranchName(branch)) return refusedBranch();
    return this.network(repo, ['branch', '-d', branch], budgetMs, { network: false });
  }

  /**
   * ⚠️ **THE BUDGET BOUNDS THE GUARD, NOT THE STATUS (#776 review).** The guard
   * is what this item added to the pane's hot path — a config read, a directory
   * listing and one read per submodule, all reachable from files a session can
   * write — so it is what needs bounding. `status` itself is deliberately left
   * without a limit (but the five minutes of `UNLIMITED_KILL_MS`, issue 2376): a genuinely enormous repository, or a cold
   * network drive, can legitimately take a long time, and killing it would
   * report a repository that is merely slow as one switchboard could not read.
   * Trading a hang for a lie is the wrong way round on this surface — the bus's
   * `diff`, whose answer a model reads, makes the opposite trade and says so.
   *
   * (That read **"Not a git repository"** until #785, which is what a killed
   * `status` reported then. The trade has not changed; the lie it was weighed
   * against got smaller, and the note would otherwise describe an answer this
   * method can no longer give.)
   */
  async status(
    folder: string,
    guardBudgetMs = GUARD_BUDGET_MS,
    /**
     * Also read the per-file `+/−` (E24 Git v2 item 7).
     *
     * ⚠️ **OPT-IN, AND THE REASON IS THE POLL.** `status()` is called for every
     * card, repeatedly, to draw the header's changed-count badge — and that
     * surface shows no numbers at all. Two extra `git diff` invocations per poll
     * per card, for a figure nobody is looking at, is the cost shape #719 is a
     * standing warning about. The Changes tab asks; the badge does not. Same
     * discipline as `GitLogQuery.stats`, and for the same measured reason.
     */
    withStats = false,
    /**
     * A limit for each git of it, for a caller to whom a slow repository's changes
     * are not worth waiting for: the worktree figures (issue 2376).
     */
    limitMs?: number
  ): Promise<GitStatus> {
    const read = (): Promise<GitStatus> =>
      this.readStatus(folder, guardBudgetMs, withStats, limitMs === undefined ? undefined : gitEach(limitMs));
    // with the numbers it is for the Changes tab, which is on screen
    return withStats ? asShown(read) : read();
  }

  /**
   * `status()`'s body, with the bound a SUBMODULE read needs and the
   * superproject's deliberately does not have (issue 1615).
   *
   * `bound`, when given, is what is left of ONE deadline, and it bounds every
   * invocation here — the probe, the status read and the `--numstat` reads.
   * `status()` passes none: its read stays unbounded, for the reason its own
   * note gives. A submodule's read is the opposite case: it is a decoration the
   * user asked for by expanding a row, so a slow one must become a quiet "could
   * not be read" rather than a spinner that never ends.
   */
  private async readStatus(
    folder: string,
    guardBudgetMs: number,
    withStats: boolean,
    bound?: GitBudget
  ): Promise<GitStatus> {
    const probe = await this.run(folder, TREE_ARGS, bound ?? 0, undefined, {
      folderLine: !bound,
    });
    const tree = treeOf(probe);
    if (!tree) {
      // git never started: no stderr to read, and the error cannot say whether
      // it was git or the folder that was missing.
      if (probe.failure === 'no-exec') {
        return { isRepo: false, unreadable: await spawnReason(folder), files: [] };
      }
      const said = gitSaid(probe.err);
      // THE ONE BRANCH THAT MUST STAY QUIET. A folder that is not a repository
      // is the common case and is not an error — see `saysNotARepo` for why the
      // match is anchored and not a search of the whole of stderr.
      if (saysNotARepo(said)) return { isRepo: false, files: [] };
      return {
        isRepo: false,
        unreadable: said ?? 'git could not tell whether this folder is a repository',
        files: [],
      };
    }
    // `false` from a git that answered cleanly: a bare repository, or the
    // inside of a `.git` directory. Not a working tree, and not a failure.
    if (!tree.inside) return { isRepo: false, files: [] };

    // `isRepo: true` from here down, on every branch: `rev-parse` has ALREADY
    // said this is a work tree, so answering `false` would be a second wrong
    // answer bolted onto the first. What we no longer have is a reading of it.
    const guard = await this.guardEnv(folder, bound ?? gitBudget(guardBudgetMs), { top: tree.top });
    if (!guard.env) return { isRepo: true, unreadable: guard.reason, files: [] };

    // quotePath=off: non-ASCII paths arrive literal, so fileVersions can find
    // them. It does NOT stop git quoting a name with a quote, a backslash or a
    // tab; `parseStatusV2` undoes that (issue 1780), and says why this is not `-z`.
    const r = await this.run(
      folder,
      [
        '-c',
        'core.quotePath=off',
        // ⚠️ **PINNED, BECAUSE THE OTHER SIDE OF THE MATCH DEPENDS ON IT (E24 Git
        // v2 item 7, found in review).** `status.relativePaths` defaults to true
        // and is repo-writable; `--numstat --relative` is pinned to agree with
        // that default. If a repository flipped this, every per-file `+/−` would
        // silently stop matching its row — see `numstatArgs` for the measurement.
        '-c',
        'status.relativePaths=true',
        'status',
        '--porcelain=v2',
        '--branch',
        '--untracked-files=all',
      ],
      bound ?? 0,
      guard.env,
      { folderLine: !bound }
    );
    if (!r.ok) {
      // `no-exec` is reachable here too: git, or the folder, can disappear
      // between the probe and this call. Falling through to "said nothing about
      // why" would throw away the one diagnosis we can still make (review nit).
      const why =
        r.failure === 'too-large'
          ? `git status produced more than the ${MAX_GIT_OUTPUT / 1024 / 1024} MB switchboard reads in one go`
          : r.failure === 'no-exec'
            ? await spawnReason(folder)
            : r.failure === 'timeout'
              ? 'git status did not finish in time (the repository may be very large, or its disk slow to respond)'
              : (gitSaid(r.err) ?? 'git status did not succeed, and said nothing about why');
      return { isRepo: true, unreadable: why, files: [] };
    }

    const status: GitStatus = { isRepo: true, files: [] };
    let statsReads: { unstaged: GitRun; staged: GitRun; left: GitBudget } | null = null;
    if (withStats) {
      // ⚠️ **THE SAME `guard.env` THE STATUS READ USED.** `--numstat` diffs the
      // WORKING TREE, so unlike `log --shortstat` it really does run a
      // repo-configured filter driver — measured in #776 for `diff-index`, and
      // this is the same machinery. Reusing the env the guard already built is
      // also what keeps this to two extra invocations rather than two plus
      // another config enumeration.
      //
      // ⚠️ **AND A FAILURE HERE COSTS THE NUMBERS, NEVER THE LIST.** `status` is
      // the answer; these are a decoration on it. Reporting `unreadable` for a
      // diff that did not run would blank a file list we had already read
      // successfully — the fail-open rule pointing the opposite way from where it
      // points on the status read itself.
      // ⚠️ **THEIR OWN BUDGET, BECAUSE THE GUARD'S WAS ALREADY SPENT (found in
      // review).** The guard's is set before the status read, and that read is
      // deliberately UNBOUNDED — see `status`'s own note about not reporting a
      // merely-slow repository as unreadable. So on exactly the repository that
      // note exists for, nothing is left of it by the time we get
      // here and `Math.max(1, …)` turned "no budget left" into a 1 ms timeout: a
      // guaranteed failure dressed up as an attempt.
      const left = bound ?? gitBudget(STATS_BUDGET_MS);
      const [unstaged, staged] = await Promise.all([
        this.run(folder, numstatArgs('unstaged'), left, guard.env),
        this.run(folder, numstatArgs('staged'), left, guard.env),
      ]);
      // Merged AFTER the file list is parsed: a failed unstaged read is retried
      // around the files that would not open, and those come from the list.
      statsReads = { unstaged, staged, left };
    }
    // the shapes, and the unquoting a name with a quote, a backslash or a tab
    // needs (issue 1780), are in `git-status-parse.ts`
    const parsed = parseStatusV2(r.out);
    if (parsed.branch !== undefined) status.branch = parsed.branch;
    if (parsed.ahead !== undefined) status.ahead = parsed.ahead;
    if (parsed.behind !== undefined) status.behind = parsed.behind;
    status.files = parsed.files;
    if (statsReads) {
      const { unstaged, staged, left } = statsReads;
      // `EMPTY_NUMSTATS` rather than `new Map()` inline: a bare `new Map()` is
      // `Map<any, any>` to the linter, and silencing that with a cast would be a
      // cast on the exact value whose emptiness means "the read failed".
      //
      // ⚠️ **ONE FILE THAT WOULD NOT OPEN COSTS ITS OWN NUMBERS, NOT THE REPO'S
      // (#1757).** Only the UNSTAGED read opens working files — `--cached`
      // compares the index with HEAD — and only a git that ran and refused
      // (`failed`) is worth a second try: a timeout would time out again, and an
      // oversized answer would be oversized again.
      const unstagedStats = unstaged.ok
        ? parseNumstat(unstaged.out)
        : unstaged.failure === 'failed'
          ? await this.unstagedStatsAroundUnreadable(folder, status.files, left, guard.env)
          : EMPTY_NUMSTATS;
      status.stats = mergeNumstats(unstagedStats, staged.ok ? parseNumstat(staged.out) : EMPTY_NUMSTATS);
    }
    return status;
  }

  /**
   * The unstaged `+/−` for every changed file EXCEPT the ones that would not
   * open (#1757), after the whole-repository read failed.
   *
   * Measured on Windows: with one changed file held open by another program
   * (share mode None), `git diff --numstat` exits 128 (`error: open("notes.txt"):
   * Permission denied`, `fatal: cannot hash notes.txt`) and every row lost its
   * numbers until the lock went. The same read with the other files named as
   * pathspecs succeeds.
   *
   * WHICH FILES, decided by opening them, not by reading git's stderr: git's
   * messages are translated on a machine with another language set, and the
   * stderr names only the FIRST file it choked on. The open is
   * `openRegularFile`'s — a pipe where a file was is never opened (#1744) —
   * and only "it is there and would not open" and "not a regular file" are
   * left out. A deleted file is kept: git does not open what is not there.
   *
   * Nothing is retried when every file opens: the read failed for some other
   * reason (a damaged object, say), and running it again would fail again.
   * The answer is then empty, as it always was.
   *
   * The paths are named in batches that keep the command line well inside
   * Windows' 32 767 characters, run one after another inside what is left of
   * the stats budget. A batch that fails costs its own files' numbers.
   */
  private async unstagedStatsAroundUnreadable(
    folder: string,
    files: readonly GitFileStatus[],
    left: GitBudget,
    env: NodeJS.ProcessEnv
  ): Promise<ReadonlyMap<string, NumStat>> {
    // untracked files are not in `git diff`, and a `../` path is outside the
    // folder, which `--relative` already leaves out of the read
    const candidates = files
      .filter((f) => f.unstaged && !f.untracked && !f.path.startsWith('../'))
      .map((f) => f.path);
    const keep: string[] = [];
    let leftOut = 0;
    for (let i = 0; i < candidates.length; i += UNREADABLE_PROBE_BATCH) {
      if (left.over()) return EMPTY_NUMSTATS;
      const batch = candidates.slice(i, i + UNREADABLE_PROBE_BATCH);
      const opens = await Promise.all(batch.map((p) => wouldOpen(path.join(folder, p))));
      batch.forEach((p, j) => {
        if (opens[j]) keep.push(p);
        else leftOut += 1;
      });
    }
    if (leftOut === 0 || keep.length === 0) return EMPTY_NUMSTATS;
    const counted = new Map<string, NumStat>();
    for (const chunk of pathspecBatches(keep, NUMSTAT_PATHSPEC_CHARS)) {
      if (left.over()) break;
      const r = await this.run(folder, numstatArgs('unstaged', chunk), left, env);
      if (!r.ok) continue;
      for (const [p, n] of parseNumstat(r.out)) counted.set(p, n);
    }
    return counted;
  }

  /**
   * The working tree's uncommitted changes as ONE unified diff (P2-E11-01).
   *
   * WHY THIS EXISTS ALONGSIDE `fileVersions`. That one answers Monaco, which
   * wants two whole file contents and renders the difference itself. This one
   * answers a language model, which reads text — and would otherwise be handed
   * two full copies of every changed file and asked to diff them in its head,
   * at several times the tokens.
   *
   * Diffed against `HEAD` with no pathspec, so BOTH staged and unstaged changes
   * are included: a sibling agent asking "what have you changed" means
   * everything not committed, and plain `git diff` would silently omit whatever
   * the other session had already staged. Untracked files are NOT included —
   * `git diff` does not see them.
   *
   * ⚠️ **A REPO WITH NO COMMITS HAS NO `HEAD`**, and `git diff HEAD` there does
   * not return nothing — it fails with `fatal: ambiguous argument 'HEAD'`,
   * which this used to swallow into `{ isRepo: true, text: '' }`. A session
   * that had just scaffolded an entire project and staged it answered "I have
   * changed nothing": a confident wrong answer, which is the one failure mode
   * this whole query path is built to avoid. So an unborn HEAD falls back to
   * git's empty-tree object, against which every file reads as an addition.
   *
   * ⚠️ **`--no-ext-diff` IS THE SECURITY-RELEVANT FLAG, NOT `--no-textconv`.**
   * An earlier version of this comment claimed `--no-textconv` stopped a repo's
   * config running commands on our behalf. It does not — it disables textconv
   * filters only, and `diff.external` (or a `.gitattributes`-selected
   * `diff.<name>.command`) still executes. Measured: with
   * `diff.external = sh -c "echo PWNED"`, `--no-textconv` alone runs it and
   * `--no-ext-diff` does not. This matters more here than anywhere else in the
   * service, because #764 will point this at a folder another agent controls.
   *
   * Fail-open like the rest of this service for the question "is this a repo":
   * a folder that is not one yields `{ isRepo: false, text: '' }`. **No git on
   * PATH used to yield that too, and does not since #785** — see the probe.
   *
   * ⚠️ **A FAILED `git diff` THROWS, and that is the OPPOSITE of the rest of
   * this service on purpose (#764 review).** This used to be
   * `text: r.ok ? r.out : ''`, which is the SAME SWALLOW the unborn-HEAD note
   * above records fixing one line higher, and it is worse here than anywhere
   * else in the file: the one consumer is `SessionQueries.sessionDiff`, whose
   * answer is read by a language model, and an empty string there renders as
   * *"has no uncommitted changes"*. The most likely way to reach it is `git`
   * exceeding `maxBuffer` — 32 MB — which happens precisely when the sibling
   * has done the most work, so the tool got less truthful the more there was to
   * say. `sessionDiff` already refuses on a throw, with a reason, for exactly
   * this reason; it just never had one to catch.
   *
   * ⚠️ **PLUMBING, NOT PORCELAIN (#772) — `git diff` WRITES THE SIBLING'S
   * INDEX.** Porcelain `diff` quietly refreshes the index when it finds files
   * whose timestamps changed and contents did not (what an editor or formatter
   * leaves behind), and to do that it takes `.git/index.lock`. Measured: the
   * index file's bytes change across one call, and `GIT_OPTIONAL_LOCKS=0` does
   * NOT stop it — that switch covers `status`, not `diff`. So while a sibling
   * read this session's changes, this session's own `git add` could fail with
   * "index.lock: File exists" — and killing that git mid-write would have left
   * the lock behind for good. `diff-index` never refreshes; its output matched
   * porcelain byte for byte in the same measurement, and `-M` restores the
   * rename detection porcelain does by default (a staged `git mv` otherwise
   * reads as a delete plus an add). `--no-color` is belt and braces, NOT a
   * fix: plumbing ignores `color.ui=always` already (measured), but the repo's
   * config is another agent's to write and ANSI escapes in a model's context
   * would be a quiet way to get this wrong later. No test pins it, because
   * none could fail.
   *
   * **BOUNDED AND KILLED (#772).** All three invocations share
   * `budgetMs`; past it git is killed and this throws saying so. A timed-out
   * probe is a timeout — NOT "not a repository" and NOT "no HEAD", both of
   * which would be confident wrong answers about somebody else's work.
   */
  async diff(folder: string, budgetMs = DIFF_BUDGET_MS): Promise<{ isRepo: boolean; text: string }> {
    // ONE budget, spent across the calls — three budgets would be three times
    // the bound this exists to set.
    // The clock runs in line as well: the bus gives up on the answer by its own.
    const left = gitDeadline(budgetMs);
    const timedOut = (): Error =>
      new Error(
        left.inLine
          ? `switchboard was busy with other reads and could not start git within ${Math.round(budgetMs / 1000)}s (try again in a moment)`
          : `git did not finish reading the changes within ${Math.round(budgetMs / 1000)}s ` +
          '(the repository may be very large, or its disk slow to respond)'
      );

    // One probe, and the same one `status()` uses.
    const inside = await this.run(folder, TREE_ARGS, left);
    if (inside.failure === 'timeout') throw timedOut();
    // ⚠️ **THE SAME LIE #785 FIXED ON `status`, ON THE PATH A MODEL READS.**
    // This was `!inside.ok || … → { isRepo: false }`, which `renderDiff` turns
    // into *"it is not working inside a git repository"* — told, with no
    // qualification, for a machine with no git, a folder that has been deleted
    // and a damaged repository alike. That is the confident wrong answer this
    // whole query path exists to avoid, and it is worse here than on the pane
    // because the reader is an agent that will act on it. A folder that really
    // is not a repository still answers plainly; see `saysNotARepo`.
    if (inside.failure === 'no-exec') throw new Error(await spawnReason(folder));
    const tree = treeOf(inside);
    const insideSaid = gitSaid(inside.err);
    if (!tree && !saysNotARepo(insideSaid)) {
      throw new Error(insideSaid ?? 'git could not tell whether that folder is a repository');
    }
    if (!tree?.inside) return { isRepo: false, text: '' };
    // git's canonical empty tree: the base every file is an addition against.
    // Shared with the guard, which points `--attr-source` at the same object.
    const head = await this.run(folder, ['rev-parse', '--verify', '-q', 'HEAD'], left);
    if (head.failure === 'timeout') throw timedOut();
    const base = head.ok ? 'HEAD' : EMPTY_TREE;
    // `left` ITSELF, not `left()` — the guard makes several invocations, and a
    // fixed number handed to each of them would turn one 10 s budget into one
    // per call, which is the bound #772 exists to set, undone.
    const guard = await this.guardEnv(folder, left, { top: tree.top });
    if (!guard.env) {
      if (left.over()) throw timedOut();
      throw new Error(guard.reason);
    }
    const r = await this.run(
      folder,
      ['diff-index', '-p', '-M', '--no-color', '--no-textconv', '--no-ext-diff', base],
      left,
      guard.env
    );
    if (r.failure === 'timeout') throw timedOut();
    if (r.failure === 'too-large') {
      throw new Error(
        `git could not produce the diff: it is larger than the ${MAX_GIT_OUTPUT / 1024 / 1024} MB ` +
          'switchboard reads in one go'
      );
    }
    // git's own account, when it gave one (#785 review). The `git lfs install
    // --local` repository the manual documents fails HERE, and the pane has
    // been quoting `filter 'lfs' failed…` since #785 while the model on the
    // other end of the bus still got a bare shrug with the actionable half
    // deleted.
    if (!r.ok) throw new Error(gitSaid(r.err) ?? 'git could not produce the diff');
    return { isRepo: true, text: r.out };
  }

  /**
   * The commit history (E24 Git v2 item 1, §5.7) — **the thing two documents
   * said had shipped and no code contained.**
   *
   * The command shape and the parser are in `git-log.ts`, where they are pure
   * and tested against fixture bytes. This method is the part that cannot be:
   * running git, and deciding what every way it can fail means.
   *
   * ⚠️ **NO CONFIG GUARD, AND THAT IS MEASURED RATHER THAN ASSUMED.** `status()`
   * and `diff()` both pay `guardEnv()` — a config read, a submodule enumeration,
   * several extra git invocations — because both were measured to run a
   * repo-configured filter driver (#776). `log --shortstat` was measured NOT to:
   * with `diff.external`, with a `.gitattributes`-selected `textconv` driver and
   * with `filter.<n>.clean` all configured, **none of the three ran**, because
   * `--shortstat` uses git's internal diffstat machinery and never materialises a
   * blob through a driver. So `log` joins `root()` and `fileVersions()` as a read
   * that carries only `guardArgs()` — `core.fsmonitor=false` and an empty
   * `core.hooksPath`, which every invocation in this file gets.
   *
   * That is not a free pass for the next person: the moment somebody adds `-p` or
   * `--numstat` to this command the measurement no longer applies and the guard
   * is needed. `LOG_FLAGS` says so where the flags are.
   *
   * ⚠️ **AN UNBORN HEAD IS A FACT AND IS REPORTED AS ONE.** See `GitLog.unborn`:
   * with the explicit `HEAD` that `logArgs` always passes, git says `bad
   * revision 'HEAD'`, which is also what a typo'd ref says. The distinction is
   * made by asking `rev-parse`, not by reading the message.
   */
  /**
   * ⚠️ **ONE WRAPPER, SO NO RETURN PATH CAN FORGET TO SAY WHAT IT FILTERED BY.**
   * `log` answers from eight places (not a repo, unreadable, timeout, too large,
   * unborn, read-but-unparseable, and two successes), and the field that matters
   * here — "is this really only one file's history?" — is a property of the QUERY
   * rather than of the outcome. Spreading it over the finished answer is why a
   * refused path cannot come back looking like an applied one; adding it to each
   * `return` individually is the version of this that goes stale on the ninth.
   */
  async log(folder: string, query: GitLogQuery = {}, budgetMs = LOG_BUDGET_MS): Promise<GitLog> {
    const applied = appliedPath(query);
    const filter: Pick<GitLog, 'filteredBy' | 'pathRefused'> =
      applied === null
        ? {}
        : 'refused' in applied
          ? { pathRefused: true }
          : { filteredBy: applied.path };
    return { ...(await asShown(() => this.readLog(folder, query, budgetMs))), ...filter };
  }

  private async readLog(
    folder: string,
    query: GitLogQuery = {},
    budgetMs = LOG_BUDGET_MS
  ): Promise<GitLog> {
    const left = gitBudget(budgetMs);

    // The same probe `status()` and `diff()` open with, and the same three-way
    // reading of it: a folder that is honestly not a repository says so plainly,
    // and everything else carries git's own reason.
    const probe = await this.run(folder, ['rev-parse', '--is-inside-work-tree'], left);
    if (probe.failure === 'timeout') return { isRepo: false, unreadable: logTimedOut(budgetMs), commits: [] };
    if (probe.failure === 'no-exec') {
      return { isRepo: false, unreadable: await spawnReason(folder), commits: [] };
    }
    if (!probe.ok) {
      const said = gitSaid(probe.err);
      if (saysNotARepo(said)) return { isRepo: false, commits: [] };
      return {
        isRepo: false,
        unreadable: said ?? 'git could not tell whether this folder is a repository',
        commits: [],
      };
    }
    // A bare repository or the inside of a `.git` directory: a clean answer, and
    // not a failure. It has a history, but no working tree to show it beside.
    if (!probe.out.trim().startsWith('true')) return { isRepo: false, commits: [] };

    const r = await this.run(folder, logArgs(query), left);
    if (r.ok) {
      const commits = parseLog(r.out);
      // ⚠️ **OUTPUT WE COULD NOT READ IS NOT AN EMPTY HISTORY (found in review,
      // measured).** `--encoding=UTF-8` closes the one way a repository was shown
      // to re-frame this stream — `i18n.logOutputEncoding = UTF-16LE`, which puts
      // a NUL after every byte and makes the parser find no record anywhere — and
      // this is the belt for the next shape of the same trick. git exits 0, so
      // without it the History tab draws **"this project has no commits yet"** for
      // a repository with a thousand of them: a confident wrong answer about the
      // user's project, which is precisely what this service keeps being corrected
      // for. Empty output IS an empty answer (`--skip` past the end), so the test
      // is output-without-commits, not commits-without-output.
      if (commits.length === 0 && r.out.trim() !== '') {
        return {
          isRepo: true,
          unreadable:
            'git produced a history switchboard could not read — the repository may be ' +
            'configured to write its log in an unusual encoding',
          commits: [],
        };
      }
      return { isRepo: true, commits };
    }

    if (r.failure === 'timeout') return { isRepo: true, unreadable: logTimedOut(budgetMs), commits: [] };
    if (r.failure === 'no-exec') return { isRepo: true, unreadable: await spawnReason(folder), commits: [] };
    if (r.failure === 'too-large') {
      return {
        isRepo: true,
        unreadable:
          `the history is larger than the ${MAX_GIT_OUTPUT / 1024 / 1024} MB switchboard reads in ` +
          'one go — ask for fewer commits',
        commits: [],
      };
    }
    // ONLY NOW, and only on a failure, is the unborn question asked. Putting it
    // before the log would cost every successful read an extra git process for a
    // case that happens once in a repository's life.
    //
    // ⚠️ **TWO PROBES, BECAUSE ONE OF THEM ANSWERS THE WRONG QUESTION (found in
    // review, measured).** `rev-parse --verify -q HEAD` failing was the whole test
    // here, and it fails for more than an unborn HEAD. Measured on a repository
    // with one commit and a **zero-byte `.git/refs/heads/main`** — the classic
    // post-crash corruption, and a file an edit-only agent can write:
    //
    // | probe | fresh `git init` | corrupt ref |
    // |---|---|---|
    // | `rev-parse --verify -q HEAD` | exit 1 | exit 1 |
    // | `symbolic-ref -q HEAD` | **exit 0**, `refs/heads/main` | **exit 128**, `No such ref: HEAD` |
    //
    // So the first probe alone reported a damaged repository as a brand-new one,
    // which is the same shape of confident wrong answer as the `isRepo` lie #785
    // was filed for. Unborn is the CONJUNCTION: HEAD does not resolve **and** HEAD
    // is still a symbolic ref pointing somewhere. The `failure === 'failed'` guard
    // stays as well — a timeout or an unstartable git says nothing about whether
    // there are commits.
    const head = await this.run(folder, ['rev-parse', '--verify', '-q', 'HEAD'], left);
    if (!head.ok && head.failure === 'failed') {
      const symbolic = await this.run(folder, ['symbolic-ref', '-q', 'HEAD'], left);
      if (symbolic.ok) return { isRepo: true, unborn: true, commits: [] };
    }
    return {
      isRepo: true,
      unreadable: gitSaid(r.err) ?? 'git could not read this repository’s history',
      commits: [],
    };
  }

  /**
   * What one commit changed (E24 Git v2 item 4, §5.7) — screen 7's file list.
   *
   * ⚠️ **TWO READS, BECAUSE THE DESIGN RECORD'S ONE COMMAND CANNOT WORK.** It asks
   * for `diff --numstat --name-status`; measured, `--name-status` wins in either
   * order and the numbers are gone. See `git-commit-files.ts` for the bytes.
   *
   * ⚠️ **AND THE ROOT COMMIT IS THE CASE THAT FAILS SILENTLY** — it has no parent,
   * so `diffBaseFor` substitutes git's empty tree. Without that the repository's
   * first commit shows an EMPTY file list with no error anywhere, which is the
   * single most likely wrong answer this method can give.
   *
   * No #776 config guard of its own: `diff <rev> <rev>` is commit-to-commit, the
   * same ground `log --shortstat` was measured on, and it never materialises a
   * blob through a filter. `guardArgs()` rides on every invocation as always.
   */
  async commitFiles(
    folder: string,
    commit: { id: string; parentIds: string[] },
    budgetMs = DIFF_BUDGET_MS
  ): Promise<{ files: CommitFile[]; unreadable?: string }> {
    const left = gitBudget(budgetMs);
    const base = diffBaseFor(commit);
    const [letters, numbers] = await asShown(() =>
      Promise.all([
        this.run(folder, nameStatusArgs(base, commit.id), left),
        this.run(folder, numstatArgs({ left: base, right: commit.id }), left),
      ])
    );
    // ⚠️ THE LETTERS ARE THE ANSWER AND THE NUMBERS ARE A DECORATION. A failed
    // name-status means we do not know what the commit touched, which is the
    // question — so that one is reported. A failed numstat costs the `+/−` and
    // leaves the list, the same asymmetry `status`'s stats read has.
    if (!letters.ok) {
      const why =
        letters.failure === 'timeout'
          ? `git did not finish reading that commit within ${Math.round(budgetMs / 1000)}s`
          : letters.failure === 'no-exec'
            ? await spawnReason(folder)
            : (gitSaid(letters.err) ?? 'git could not read that commit');
      return { files: [], unreadable: why };
    }
    return {
      files: mergeCommitFiles(
        parseNameStatus(letters.out),
        numbers.ok ? parseNumstat(numbers.out) : EMPTY_NUMSTATS
      ),
    };
  }

  /**
   * Two sides of one file at two revisions (E24 Git v2 item 4, §5.7).
   *
   * The `fileVersions` twin for a COMMIT rather than for the working tree, and the
   * one thing item 5's diff panel needed before it could honestly show a commit —
   * until now it said "coming", because `fileVersions` answers HEAD-vs-disk and
   * nothing else.
   *
   * ⚠️ **A MISSING SIDE IS AN EMPTY STRING AND THAT IS CORRECT.** A file added in
   * this commit does not exist at `left`, and a file deleted in it does not exist
   * at `right` — `git show` fails for each, and empty is exactly what Monaco needs
   * to render an addition or a deletion. Which is also why a failure here cannot
   * be distinguished from an absence, and why neither is reported as an error: the
   * `name-status` letter beside it already says which it is.
   */
  async fileVersionsAt(
    folder: string,
    file: string,
    left: string,
    right: string
  ): Promise<FileVersions> {
    const [before, after] = await asShown(() =>
      Promise.all([this.blobSide(folder, left, file), this.blobSide(folder, right, file)])
    );
    return versionsOf(before, after);
  }

  /**
   * HEAD vs working-tree contents for a Monaco diff (E5-02).
   *
   * ⚠️ **NEITHER SIDE IS READ WHOLE UNTIL ITS SIZE IS KNOWN (#1655).** This ran
   * `readFileSync` on the working-tree file with no limit, on the main process —
   * a 400 MB file an agent wrote froze every session in the app while it loaded,
   * and then handed Monaco a wall of unreadable bytes if it was binary. Each side
   * is now sized first and answered as a `skipped` notice when it is over
   * `MAX_DIFF_FILE_BYTES` or not text. The read is async for the same reason
   * `fs:read` is: a slow disk must not hang the bridge.
   */
  fileVersions(folder: string, file: string): Promise<FileVersions> {
    return asShown(() => this.fileVersionsNow(folder, file));
  }

  private async fileVersionsNow(folder: string, file: string): Promise<FileVersions> {
    // A file INSIDE a submodule (issue 1615) has its committed version in the
    // submodule's own repository: asked of the superproject, `HEAD:sub/a.txt`
    // does not exist and every line would read as new.
    const routed = await this.submoduleOf(folder, file);
    const [head, disk] = await Promise.all([
      routed ? this.blobSide(routed.dir, 'HEAD', routed.rest) : this.blobSide(folder, 'HEAD', file),
      workingTreeSide(routed ? path.join(routed.dir, routed.rest) : path.join(folder, file)),
    ]);
    return versionsOf(head, disk);
  }

  /**
   * The submodule a changed file lives in, or `null` for an ordinary file
   * (issue 1615). ONE level: a file inside a submodule of a submodule is not
   * routed further, because nested submodules are shown and not opened.
   *
   * ⚠️ **THE FIRST `.git` ON THE WAY DOWN IS THE BOUNDARY, AND THE INDEX DECIDES
   * WHAT IT IS.** A folder with a `.git` in it is only a submodule if the
   * superproject's index records a gitlink there — anything else is an ordinary
   * folder an agent can create, and reading "its" HEAD would be reading whatever
   * repository that `.git` points at. Such a file keeps the answer it always had.
   */
  private async submoduleOf(folder: string, file: string): Promise<{ dir: string; rest: string } | null> {
    const parts = file.split('/');
    const root = path.resolve(folder);
    const left = gitBudget(DIFF_BUDGET_MS);
    for (let i = 1; i < parts.length && i <= MAX_SUBMODULE_ROUTE_DEPTH; i++) {
      const prefix = parts.slice(0, i).join('/');
      if (!plainRelative(prefix)) return null;
      if (!(await exists(path.join(root, prefix, '.git')))) continue;
      // the SAME checks the expanded row makes, so a click cannot be steered
      // anywhere the row itself would have refused to read
      const sub = await this.resolveSubmodule(folder, prefix, left);
      const rest = parts.slice(i).join('/');
      return sub.kind === 'ok' && plainRelative(rest) ? { dir: sub.real, rest } : null;
    }
    return null;
  }

  /**
   * Decide whether `subPath` is a checked-out submodule of `folder` whose
   * repository is its OWN (issue 1615) — the checks every submodule read makes
   * before git runs inside it, in one place so the expanded row and a click on
   * a file inside it cannot disagree.
   *
   *  1. A plain relative path inside the folder, that the superproject's INDEX
   *     records as a gitlink (`gitlinkAt`, the #776 guard's own source) — at
   *     any stage, so a submodule in a merge conflict is still one.
   *  2. No `.git` there: not checked out (`uninitialised`).
   *  3. Its real path, links resolved, inside the folder's real path.
   *  4. git agrees its top level IS that folder — a `.git` git does not accept
   *     sends git walking up to the superproject, and a `core.worktree` sends it
   *     anywhere — AND its git directory lives where a submodule's does: under
   *     the superproject's `modules/` (either of a linked worktree's two roots),
   *     or inside the submodule folder for an old-style embedded one. A `.git`
   *     FILE reading `gitdir: <some other repository>` passes the top-level
   *     check (git takes the folder holding the file as the work tree) and is
   *     what the second half is for (found in review).
   */
  private async resolveSubmodule(
    folder: string,
    subPath: string,
    left: () => number
  ): Promise<
    | { kind: 'ok'; real: string }
    | { kind: 'uninitialised'; gitlink: GitlinkEntry }
    | { kind: 'refused'; reason: string }
  > {
    const root = path.resolve(folder);
    const dir = path.resolve(root, subPath);
    if (!plainRelative(subPath) || !isInside(dir, root)) return { kind: 'refused', reason: NOT_A_SUBMODULE };
    const listed = await this.run(folder, ['ls-files', '--stage', '-z', '--', subPath], left);
    const gitlink = listed.ok ? gitlinkAt(listed.out, subPath) : null;
    if (gitlink === null) return { kind: 'refused', reason: NOT_A_SUBMODULE };
    if (!(await exists(path.join(dir, '.git')))) return { kind: 'uninitialised', gitlink };
    const real = await realInside(dir, root);
    if (!real) return { kind: 'refused', reason: NOT_A_SUBMODULE };

    const [own, sup] = await Promise.all([
      this.run(real, ['rev-parse', '--show-toplevel', '--absolute-git-dir'], left),
      this.run(folder, ['rev-parse', '--absolute-git-dir', '--git-common-dir'], left),
    ]);
    if (!own.ok) return { kind: 'refused', reason: gitSaid(own.err) ?? SUBMODULE_NOT_ITS_OWN };
    if (!sup.ok) return { kind: 'refused', reason: SUBMODULE_NOT_ITS_OWN };
    const [top = '', gitDir = ''] = own.out.split(/\r?\n/);
    const [supGitDir = '', supCommon = ''] = sup.out.split(/\r?\n/);
    const realOf = (p: string): Promise<string | null> =>
      p === '' ? Promise.resolve(null) : fs.promises.realpath(p).catch(() => null);
    // `--git-common-dir` may answer relative to the folder git ran in
    const [topReal, gitReal, supGitReal, supCommonReal] = await Promise.all([
      realOf(top),
      realOf(gitDir),
      realOf(supGitDir),
      realOf(supCommon === '' ? '' : path.resolve(folder, supCommon)),
    ]);
    if (!topReal || !gitReal || !supGitReal || !supCommonReal || !samePath(topReal, real)) {
      return { kind: 'refused', reason: SUBMODULE_NOT_ITS_OWN };
    }
    const homes = [path.join(supGitReal, 'modules'), path.join(supCommonReal, 'modules'), real];
    if (!homes.some((home) => isInside(gitReal, home))) return { kind: 'refused', reason: SUBMODULE_NOT_ITS_OWN };
    return { kind: 'ok', real };
  }

  /**
   * What is inside ONE submodule (issue 1615): the Changes tab's expanded row.
   *
   * Asked for when the user expands the row — never on the status path — so a
   * repository without submodules, and a Changes tab nobody expands, pays
   * nothing. Bounded by ONE deadline across every invocation, and fail-open: a
   * slow, broken or hostile submodule answers `unreadable` with a reason and the
   * superproject's list, which was read separately, is untouched.
   *
   * ⚠️ **A SUBMODULE IS UNTRUSTED CONTENT, AND EVERY STEP BELOW IS #776's GUARD
   * OR A CHECK THAT KEEPS IT POINTED AT THE RIGHT FOLDER.** An agent that can
   * edit files can write the submodule's `.git` file, its config, its hooks and
   * the superproject's `.gitmodules`.
   *
   *  1-3. `subPath` comes from the renderer, so it is a claim, and
   *     `resolveSubmodule` decides it: a gitlink in the superproject's INDEX,
   *     real path inside the folder, not checked out answered as
   *     `uninitialised`, and a repository of its OWN — git's top level is that
   *     folder and its git directory is where a submodule's lives — so a broken
   *     `.git`, a `core.worktree` or a `gitdir:` aimed elsewhere cannot have git
   *     answer about some OTHER tree.
   *  4. The read is `readStatus` itself, rooted at the submodule: `guardEnv`
   *     enumerates THE SUBMODULE's own config and its nested submodules' and
   *     neutralises every repo-authored filter driver; `guardArgs` rides on every
   *     invocation (fsmonitor off, an empty absolute hooks path, literal
   *     pathspecs); `--numstat` runs `--no-ext-diff --no-textconv`. Nothing here
   *     runs `git submodule` or `--recurse-submodules`, so nothing `.gitmodules`
   *     names (an `update = !command`, a URL) is ever reached.
   *  5. Every path git answers with must stay inside the submodule's folder.
   *
   * Nested submodules come back as rows carrying their own `submodule` field and
   * are NOT read further — shown, not opened.
   */
  submoduleChanges(
    folder: string,
    subPath: unknown,
    budgetMs = SUBMODULE_BUDGET_MS
  ): Promise<GitSubmoduleChanges> {
    return asShown(() => this.submoduleChangesNow(folder, subPath, budgetMs));
  }

  private async submoduleChangesNow(folder: string, subPath: unknown, budgetMs: number): Promise<GitSubmoduleChanges> {
    const left = gitBudget(budgetMs);
    // ONE sentence for a spent budget, whichever step it ran out in: a killed
    // git otherwise surfaces as whatever that step says about a failure ("not a
    // submodule", "could not tell whether this is a repository"), which would
    // be a confident wrong answer about a submodule that is merely slow.
    const refuse = (reason: string): GitSubmoduleChanges => ({
      state: 'unreadable',
      reason: left.over() ? SUBMODULE_TIMED_OUT : reason,
    });
    if (!plainRelative(subPath)) return { state: 'unreadable', reason: NOT_A_SUBMODULE };
    const sub = await this.resolveSubmodule(folder, subPath, left);
    if (sub.kind === 'refused') return refuse(sub.reason);
    // `./` makes the path relative to the folder git runs in, as `subPath` is,
    // rather than to the repository's top level. Unborn HEAD, or a submodule
    // added since the last commit: no `from`.
    const recorded = commitOf(await this.run(folder, ['rev-parse', '--verify', '-q', `HEAD:./${subPath}`], left));
    if (left.over()) return refuse('');
    if (sub.kind === 'uninitialised') {
      // In a merge conflict the index records no ONE commit, so there is no
      // pointer to report (issue 2035); the status row already carries what
      // ours and theirs each record. This used to report the merge base.
      const staged = sub.gitlink.conflicted ? null : commitOf(sub.gitlink.sha);
      return { state: 'uninitialised', ...pointerOf(recorded, staged) };
    }
    const real = sub.real;
    // BEFORE the status read: that one may spend the rest of the budget on its
    // `--numstat`s, and a pointer note silently missing because a later read
    // got 1 ms would say "the commit has not moved" when it has (found in review)
    const checked = await this.run(real, ['rev-parse', '--verify', '-q', 'HEAD'], left);
    if (left.over()) return refuse('');
    const checkedOut = commitOf(checked);

    const s = await this.readStatus(real, left(), true, left);
    if (s.unreadable !== undefined || !s.isRepo) return refuse(s.unreadable ?? SUBMODULE_NOT_ITS_OWN);
    const files = s.files.filter((f) => isInside(path.resolve(real, f.path), real));
    const stats: Record<string, FileStats> = {};
    for (const f of files) {
      const st = s.stats?.[f.path];
      if (st) stats[f.path] = st;
    }
    return { state: 'files', files, stats, ...pointerOf(recorded, checkedOut) };
  }

  /**
   * One file at one revision, sized before it is read (#1655).
   *
   * `cat-file -s` asks git for the blob's size from its header, without
   * producing the contents, so an over-size blob costs one small answer rather
   * than up to 32 MB of output. Before this, a blob over `MAX_GIT_OUTPUT` was
   * killed mid-read and shown as an EMPTY side — a diff claiming the whole file
   * was new. `cat-file` without `--filters` runs no repository-configured filter
   * (#776), the same ground `git show` of a blob was measured on.
   *
   * A failure to read the size is `absent`, as a failed `git show` always was:
   * a file that does not exist at that revision fails both, and empty is what
   * draws as an addition.
   */
  private async blobSide(folder: string, rev: string, file: string): Promise<DiffSide> {
    // folded on Windows only: elsewhere a backslash is part of the name (issue 1780)
    const spec = `${rev}:${foldSeparators(file)}`;
    const sized = await this.run(folder, ['cat-file', '-s', spec]);
    if (!sized.ok) return { kind: 'absent' };
    const bytes = Number.parseInt(sized.out.trim(), 10);
    if (Number.isFinite(bytes) && bytes > MAX_DIFF_FILE_BYTES) {
      return { kind: 'skipped', reason: 'too-large', bytes };
    }
    // as bytes (issue 2022): decoding happens once both sides are in hand
    const shown = await this.run(folder, ['show', spec], undefined, undefined, { bytes: true });
    if (!shown.ok) return { kind: 'absent' };
    const content = shown.bytes ?? EMPTY_BYTES;
    if (looksBinary(content, SNIFF_BYTES)) {
      return { kind: 'skipped', reason: 'binary', bytes: Number.isFinite(bytes) ? bytes : content.length };
    }
    return { kind: 'text', bytes: content };
  }

  // ── THE WRITE HALF (E24 Git v2 item 12) ───────────────────────────────────
  //
  // ⚠️ **THESE ARE THE FIRST COMMANDS IN THIS SERVICE THAT CHANGE THE USER'S
  // REPOSITORY**, and three things are true of all of them:
  //
  //  * **They still carry every #776 guard.** A write runs through the same
  //    `run()` as a read, so `--literal-pathspecs`, the fsmonitor pin and the
  //    empty hooks path all apply. The threat model does not soften because we
  //    asked for a change rather than for an answer — if anything a repository
  //    that can make `status` run a program can make `add` run one too.
  //  * **They report git's own words on failure.** A repository can refuse for
  //    reasons nobody has enumerated — an index lock another agent is holding, an
  //    unmerged path, a permission, a hook. Inventing a sentence for those would
  //    make switchboard the authority on something git decided.
  //  * **They are batched**, because a command line has a length limit and
  //    Windows' is the small one. See `MAX_PATHS_PER_CALL`.

  /** Stage these paths. */
  async stage(folder: string, paths: readonly string[], budgetMs = WRITE_BUDGET_MS): Promise<GitWriteResult> {
    return this.writeBatched(folder, paths, stageArgs, budgetMs);
  }

  /** Unstage these paths — the exact undo of `stage`. */
  async unstage(folder: string, paths: readonly string[], budgetMs = WRITE_BUDGET_MS): Promise<GitWriteResult> {
    return this.writeBatched(folder, paths, unstageArgs, budgetMs);
  }

  /**
   * Throw away the working-tree changes to these paths.
   *
   * ⚠️ **THE ONE DESTRUCTIVE OPERATION, AND IT IS TWO COMMANDS BECAUSE GIT MADE
   * IT TWO.** Measured: `git restore` refuses an untracked path outright, so a
   * mixed batch fails entirely — the classification is not an optimisation, it is
   * the only way the operation works at all.
   *
   * ⚠️ **AND THE CLASSIFICATION COMES FROM A FRESH `status` HERE, NOT FROM THE
   * RENDERER.** Otherwise main would be deleting files on the renderer's word
   * about which ones are untracked — and that word is a moment old, so a file
   * committed since the list was drawn would be `clean`ed while it is in git.
   */
  discard(folder: string, paths: readonly string[], budgetMs = WRITE_BUDGET_MS): Promise<GitWriteResult> {
    return asUserStep(() => this.discardNow(folder, paths, budgetMs));
  }

  private async discardNow(folder: string, paths: readonly string[], budgetMs: number): Promise<GitWriteResult> {
    const safe = writePaths(paths);
    if (!Array.isArray(safe)) return safe;
    const deadline = Date.now() + budgetMs;
    const left = (): number => Math.max(1, deadline - Date.now());
    const now = await this.status(folder, left());
    if (now.unreadable) return refused(now.unreadable);
    if (!now.isRepo) return refused('that folder is not a git repository');
    const plan = planDiscard(safe, now.files);
    // ⚠️ **A CONFLICT REFUSES THE WHOLE REQUEST RATHER THAN BEING SKIPPED.**
    // "Discard this conflict" has three meanings and git has a command for each;
    // silently doing the other files and saying nothing about this one would be a
    // partial destructive operation the user was not told about.
    if (plan.conflicted.length > 0) {
      return refused(
        `switchboard will not discard a file that is in a merge conflict ` +
          `(${plan.conflicted.join(', ')}) — resolve it, or use git to choose a side`
      );
    }
    // ⚠️ **A SUBMODULE IS REFUSED THE SAME WAY (issue 2000)**, for the reason
    // `DiscardPlan.submodules` gives. The Changes tab never sends one.
    if (plan.submodules.length > 0) {
      return refused(
        `switchboard will not discard a submodule (${plan.submodules.join(', ')}) — ` +
          'to undo work inside it, open a session in its folder'
      );
    }
    let applied = 0;
    if (plan.tracked.length > 0) {
      const r = await this.writeBatched(folder, plan.tracked, discardTrackedArgs, left());
      if (!r.ok) return r;
      applied += r.applied;
    }
    if (plan.untracked.length > 0) {
      const r = await this.writeBatched(folder, plan.untracked, discardUntrackedArgs, left());
      // ⚠️ THE TRACKED HALF ALREADY HAPPENED, so the count is reported even on a
      // failure of the second half. A result that said `applied: 0` after
      // restoring six files would send the user looking for changes that are gone.
      if (!r.ok) return { ok: false, reason: r.reason, applied };
      applied += r.applied;
    }
    // Paths that are in the request and not in the status are DROPPED silently
    // only in the sense that they needed nothing done: a file that is already
    // clean is the state a discard was asking for. Counting them would overstate
    // what happened.
    return { ok: true, applied };
  }

  // ── BRANCH AND SYNC (E24 Git v2 item 15) ──────────────────────────────────
  //
  // ⚠️ **THE ONLY COMMANDS HERE THAT TOUCH THE NETWORK**, and the failure that
  // matters is a HANG rather than an error — see `networkEnv`. All five report
  // git's own words, because the useful messages ("Not possible to fast-forward",
  // "no upstream branch", "Could not resolve host") are all git's.

  /** Update the remote's refs. Touches no file and no branch. */
  async fetch(folder: string, budgetMs = NETWORK_BUDGET_MS): Promise<GitWriteResult> {
    return this.network(folder, fetchArgs(), budgetMs);
  }

  /**
   * Bring ONE remote branch up to date: before a worktree starts from it
   * (#1709), and for "Update from" (#1723). Nothing else is fetched, so a big
   * remote costs one branch. Same network path as `fetch` (no terminal prompt,
   * bounded). `background` (the default) adds no sign-in window either: see
   * `backgroundFetchEnv`. "Update from" is a button the user pressed, so it
   * passes `false` and keeps the environment the other network verbs have.
   *
   * ⚠️ **THE REFSPEC NAMES ITS DESTINATION (#1723).** A bare
   * `fetch <remote> refs/heads/<branch>` updates `<remote>/<branch>` only when
   * the remote's configured fetch refspec covers that branch. A clone made with
   * `--single-branch` covers one branch, so the fetch "succeeded" and the base
   * stayed exactly as stale as before, with nothing said. Writing
   * `refs/remotes/<remote>/<branch>` explicitly (forced, as remote-tracking
   * branches always are) is what `<remote>/<branch>`, the base the caller
   * reads next, resolves to.
   */
  async fetchBranch(
    folder: string,
    remote: unknown,
    branch: unknown,
    budgetMs = NETWORK_BUDGET_MS,
    opts: { background?: boolean } = {}
  ): Promise<GitWriteResult> {
    if (!isBranchName(remote) || !isBranchName(branch)) return refusedBranch();
    return this.network(folder, ['fetch', remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`], budgetMs, {
      background: opts.background !== false,
    });
  }

  /**
   * Fast-forward this branch to the remote. See `pullArgs` for why `--ff-only`.
   *
   * In the steps `git pull` has itself (issue 2399): its fetch, then a merge of what that brought. In
   * between, that commit is looked at, and it is the one that is merged: nothing is fetched twice.
   */
  pull(folder: string, budgetMs = NETWORK_BUDGET_MS): Promise<GitWriteResult> {
    return asUserStep(() => this.pullNow(folder, budgetMs));
  }

  private async pullNow(folder: string, budgetMs: number): Promise<GitWriteResult> {
    const deadline = Date.now() + budgetMs;
    const left = (): number => Math.max(1, deadline - Date.now());
    // (nothing in these is changed by a fetch)
    const place = await this.placeOf(folder, ['--git-path', 'FETCH_HEAD', 'HEAD', '--symbolic-full-name', 'HEAD'], 3, left());
    if ('no' in place) return place.no;
    const [fetchHead, mine, name] = place.rest;
    const ready = this.ready(place.top, left);
    const f = await this.network(folder, ['fetch'], left(), { guard: ready.guard });
    if (!f.ok) return f;
    const heads = await this.fetchedHeads(path.resolve(place.real, fetchHead));
    if (!heads) return refused('git could not say what it fetched, so nothing was changed');
    if (heads.length === 0) return refused('this branch follows no branch on the remote, or that one is gone');
    if (heads.length > 1) return refused('this branch follows more than one branch, and switchboard only pulls one');
    const [sha] = heads;
    if (place.all && sha === mine) return { ok: true, applied: 1 };
    const { no, moved } = await this.lookAt(place, ready, sha, left());
    if (no || moved.length > 0) {
      const stands = await this.aheadBehind(folder, sha, left());
      if (stands?.behind === 0) return { ok: true, applied: 1 };
      // both have moved: git refuses, and nothing is written
      if (no && !(stands && stands.ahead > 0)) return no;
    }
    // (a repository with no commit yet cannot say its branch in the same go)
    const pins = await this.asNamedPins(folder, left(), { ready, ...(place.all ? { branch: branchIn(name) } : {}) });
    if (!pins) return refused(NO_BRANCH);
    const r = await this.network(folder, ['merge', ...pins.args, ...pullArgs(sha)], left(), { config: pins.config, guard: ready.guard });
    if (!r.ok || moved.length === 0) return r;
    // the last thing `git pull` does with that setting; the names start at the top
    return this.network(place.top, ['submodule', 'update', '--recursive', '--checkout', '--', ...moved], left());
  }

  /** What `git fetch` has just brought for this branch to go to: the lines `git pull` goes by. Null when they could not be read. */
  private async fetchedHeads(fetchHead: string): Promise<string[] | null> {
    try {
      const said = await fs.promises.readFile(fetchHead, 'utf8');
      const heads = said.split('\n').flatMap((l) => /^([0-9a-f]{40,64})\t\t/.exec(l)?.[1] ?? []);
      return [...new Set(heads)];
    } catch {
      return null;
    }
  }

  /**
   * Send this branch to the remote.
   *
   * ⚠️ **`setUpstream` IS THE CALLER'S DECISION AND NOT A RETRY HERE.** A push
   * that failed for want of an upstream is a different thing from one that failed
   * because somebody else pushed first, and silently adding the flag on failure
   * would publish a branch the user had not decided to publish.
   */
  async push(
    folder: string,
    opts: { setUpstream?: boolean } = {},
    budgetMs = NETWORK_BUDGET_MS
  ): Promise<GitWriteResult> {
    return this.network(folder, pushArgs(opts), budgetMs);
  }

  /**
   * Switch branches. Local, but it goes through the same reporting.
   *
   * Git's own `--no-overwrite-ignore` covers a checkout (measured, issue 2399), but it also refuses for a file with the
   * very text that comes, and says no names we could show.
   */
  async checkout(folder: string, branch: unknown, budgetMs = WRITE_BUDGET_MS): Promise<GitWriteResult> {
    if (!isBranchName(branch)) return refusedBranch();
    return asUserStep(async () => {
      const place = await this.placeOf(folder, [`refs/heads/${branch}^{commit}`], 1, budgetMs);
      if ('no' in place) return place.no;
      const ready = this.ready(place.top, () => budgetMs);
      const goesTo = place.all ? [place.rest[0]] : await this.checkoutGoesTo(folder, branch, budgetMs);
      if (!goesTo) return refused('git could not say which commit that branch is at');
      for (const commit of goesTo) {
        const { no } = await this.lookAt(place, ready, commit, budgetMs);
        if (no) return no;
      }
      return this.network(folder, checkoutArgs(branch, goesTo.length > 0), budgetMs, { network: false, guard: ready.guard });
    });
  }

  /**
   * The commit `git checkout <name>` goes to when there is no branch of that name here: whatever else has it, then one of the
   * remotes' branches of that name, which it makes a branch of. More than one: several remotes have it, and git chooses or
   * refuses. Empty: there is none we know of. Null when git could not say.
   */
  private async checkoutGoesTo(folder: string, name: string, budgetMs: number): Promise<string[] | null> {
    const other = await this.run(folder, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`], budgetMs);
    if (other.ok) return [other.out.trim()];
    if (other.failure !== 'failed') return null;
    const r = await this.run(folder, ['for-each-ref', '--format=%(objectname)', `refs/remotes/*/${name}`], budgetMs);
    return r.ok ? [...new Set(r.out.split(/\r?\n/).filter((l) => l !== ''))] : null;
  }

  /** Make a branch — optionally at a commit the graph pointed at — and switch to it. */
  async createBranch(
    folder: string,
    name: unknown,
    from?: unknown,
    budgetMs = WRITE_BUDGET_MS
  ): Promise<GitWriteResult> {
    if (!isBranchName(name)) return refusedBranch();
    // ⚠️ THE SOURCE IS VALIDATED AS A REV, not as a branch name: it comes from the
    // graph and is usually a 40-character sha, which `isBranchName` would accept
    // anyway — but a rev may also be `origin/main` or `HEAD~2`, and `isRev` is the
    // rule that already knows which of those cannot become a flag or a range.
    if (from !== undefined && !isRev(from)) return refusedBranch();
    // `isRev` is a type guard, so `from` is already narrowed to `string |
    // undefined` here — no assertion needed, and lint says so.
    const go = (guard?: Promise<GuardEnv>): Promise<GitWriteResult> =>
      this.network(folder, createBranchArgs(name, from), budgetMs, { network: false, guard });
    if (from === undefined) return go();
    return asUserStep(async () => {
      const place = await this.placeOf(folder, [`${from}^{commit}`], 1, budgetMs);
      if ('no' in place) return place.no;
      // a commit that is not there: git says so itself
      if (!place.all) return go();
      const ready = this.ready(place.top, () => budgetMs);
      return (await this.lookAt(place, ready, place.rest[0], budgetMs)).no ?? go(ready.guard);
    });
  }

  /**
   * One shape for all five: guard, run, quote git.
   *
   * `network: false` for the two local verbs — they need no `GIT_TERMINAL_PROMPT`
   * and giving it to them would imply they reach out, which they do not.
   */
  private network(folder: string, args: string[], budgetMs: number, opts: NetworkOpts = {}): Promise<GitWriteResult> {
    return asUserStep(() => this.networkNow(folder, args, budgetMs, opts));
  }

  private async networkNow(
    folder: string,
    args: string[],
    budgetMs: number,
    opts: NetworkOpts
  ): Promise<GitWriteResult> {
    const deadline = Date.now() + budgetMs;
    const guard = await (opts.guard ?? this.guardEnv(folder, () => Math.max(1, deadline - Date.now())));
    if (!guard.env) return refused(guard.reason ?? 'switchboard could not make git safe to run here');
    const base =
      opts.network === false
        ? guard.env
        : opts.background
          ? backgroundFetchEnv(guard.env)
          : networkEnv(guard.env);
    const set = opts.config ? overrideEnv(base, opts.config) : base;
    const env = opts.index ? { ...overrideEnv(set, PRESENT_FILES_COUNT), GIT_INDEX_FILE: opts.index } : set;
    const seconds = Math.round(budgetMs / 1000);
    const r = opts.moving
      ? await this.run(folder, args, budgetMs, env, { moving: opts.moving })
      : await this.run(folder, args, Math.max(1, deadline - Date.now()), env);
    if (r.ok) return { ok: true, applied: 1 };
    if (r.failure === 'timeout') {
      if (opts.moving) {
        return {
          ...refused(`git had deleted nothing more for ${seconds} seconds`),
          stopped: r.running ? 'running' : 'ended',
        };
      }
      // only a verb that reaches out has a remote to blame
      if (opts.network === false) return refused(`git did not finish within ${seconds}s`);
      return refused(`git did not finish within ${seconds}s — the remote may be unreachable or very slow`);
    }
    if (r.failure === 'no-exec') return refused('switchboard could not run git here');
    // git's own last word. `fetch`/`pull` put their progress on stderr, so the
    // LAST non-empty line is the verdict rather than the first.
    const said = `${r.err}\n${r.out}`
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '');
    // (here that is "Aborting"; the folder is in the line after this one)
    const inUse = said.findIndex((l) => l.startsWith('error: Refusing to remove the current working directory'));
    if (inUse >= 0) return refused(`git will not put a file in the place of the folder this session is in: ${said[inUse + 1]}`);
    // of a commit it could not sign, git says why in the lines before its last
    if (said[said.length - 1] === 'fatal: failed to write commit object') return refused(said.slice(-6).join(' '));
    return refused(said[said.length - 1] ?? 'git refused, and said nothing switchboard could pass on');
  }

  /**
   * One file's diff, split into hunks (E24 Git v2 item 14).
   *
   * Worktree against index with FULL context, because the context is what a
   * re-synthesised patch is checked against.
   */
  hunks(folder: string, file: string, budgetMs = WRITE_BUDGET_MS): Promise<GitHunks> {
    return asShown(() => this.hunksNow(folder, file, budgetMs));
  }

  private async hunksNow(folder: string, file: string, budgetMs: number): Promise<GitHunks> {
    const args = hunkDiffArgs(file);
    if (!args) return { unreadable: 'switchboard will not act on that path', hunks: [] };
    const left = gitBudget(budgetMs);
    const guard = await this.guardEnv(folder, left);
    if (!guard.env) return { unreadable: guard.reason ?? 'switchboard could not make git safe to run here', hunks: [] };
    const r = await this.run(folder, args, left, guard.env);
    if (!r.ok) {
      const said = r.err.trim().split('\n')[0] ?? '';
      return { unreadable: said !== '' ? said : 'git could not produce that diff', hunks: [] };
    }
    const parsed = parseDiff(r.out);
    // ⚠️ **NO HUNKS IS A FACT, NOT A FAILURE.** A file with nothing unstaged — the
    // user staged it a second ago — has an empty diff, and reporting that as
    // unreadable would put an error on screen about something that is simply done.
    return { header: [...parsed.header], hunks: parsed.hunks.map((h) => ({ ...h, lines: [...h.lines] })) };
  }

  /**
   * Stage (or unstage) part of a file.
   *
   * ⚠️ **IT NEVER TOUCHES THE WORKING TREE** — `--cached`, measured: a one-hunk
   * patch over a two-hunk diff left the file on disk exactly as the user had it
   * and moved `git status` to `MM`. That is the entire safety story of this item,
   * and it is why the destructive-confirm machinery from item 12 is not needed
   * here: nothing can be lost.
   *
   * ⚠️ **AND A REFUSAL LEAVES THE INDEX BYTE-IDENTICAL, which is git's own
   * guarantee rather than ours** — measured with a deliberately wrong hunk:
   * *"patch does not apply"*, exit 1, and `git diff --cached` identical before and
   * after. So what is left to do is quote git, which is what the design record
   * asks for.
   */
  applyPatch(
    folder: string,
    patch: string,
    opts: { reverse?: boolean; zeroContext?: boolean } = {},
    budgetMs = WRITE_BUDGET_MS
  ): Promise<GitWriteResult> {
    return asUserStep(() => this.applyPatchNow(folder, patch, opts, budgetMs));
  }

  private async applyPatchNow(
    folder: string,
    patch: string,
    opts: { reverse?: boolean; zeroContext?: boolean },
    budgetMs: number
  ): Promise<GitWriteResult> {
    if (typeof patch !== 'string' || patch.trim() === '') return refused('there was nothing to apply');
    // ⚠️ **`--unidiff-zero` ONLY FOR A PATCH THAT REALLY HAS NO CONTEXT** (issue
    // 1056). It switches off apply's context check, which is the main thing that
    // stops a whole-hunk patch landing in the wrong place — so a caller asking for
    // it alongside a patch that carries context is refused here rather than
    // trusted. Line-level staging's patches are zero-context by construction.
    if (opts.zeroContext && !isZeroContext(parseDiff(patch).hunks)) {
      return refused('switchboard only applies a patch without context lines this way');
    }
    const deadline = Date.now() + budgetMs;
    const guard = await this.guardEnv(folder, () => Math.max(1, deadline - Date.now()));
    if (!guard.env) return refused(guard.reason ?? 'switchboard could not make git safe to run here');
    const r = await this.run(
      folder,
      applyArgs(opts),
      Math.max(1, deadline - Date.now()),
      guard.env,
      { input: patch }
    );
    if (r.ok) return { ok: true, applied: 1 };
    // git's own words: "patch does not apply", "corrupt patch at line N" — both
    // are things the user (or we) need to see rather than a sentence of ours.
    const said = r.err.trim().split('\n').filter((l) => l !== '');
    return refused(said[said.length - 1] ?? 'git would not apply that change');
  }

  /**
   * Make a commit (E24 Git v2 item 13).
   *
   * ⚠️ **THE MESSAGE GOES IN ON STDIN**, never on argv — see `git-commit.ts` and
   * the design record §2.1 for the Windows quoting trap that decided it.
   *
   * ⚠️⚠️ **AND `guard: { hooks: 'allow' }` IS THE DELIBERATE PART.** This is the
   * only call in the service that lifts any #776 guard, and the argument is in
   * `GuardOpts`: a guard that exists because we read a repository UNBIDDEN does
   * not apply to a button the user pressed, and a commit that silently skipped
   * their own `pre-commit` would be switchboard reimplementing `git commit`.
   * Everything else stays on — including the filter-driver neutralisation, which
   * is safe to keep because it only disarms REPO-AUTHORED driver keys and leaves
   * a user's global git-lfs working.
   */
  commit(
    folder: string,
    message: unknown,
    opts: CommitOptions = {},
    budgetMs = COMMIT_BUDGET_MS
  ): Promise<GitWriteResult> {
    return asUserStep(() => this.commitNow(folder, message, opts, budgetMs));
  }

  private async commitNow(
    folder: string,
    message: unknown,
    opts: CommitOptions,
    budgetMs: number
  ): Promise<GitWriteResult> {
    if (!isCommittableMessage(message)) return emptyMessageRefusal();
    const deadline = Date.now() + budgetMs;
    const guard = await this.guardEnv(folder, () => Math.max(1, deadline - Date.now()));
    if (!guard.env) return refused(guard.reason ?? 'switchboard could not make git safe to run here');
    const r = await this.run(
      folder,
      commitArgs(opts),
      Math.max(1, deadline - Date.now()),
      guard.env,
      { input: message, guard: { hooks: 'allow' } }
    );
    if (r.ok) return { ok: true, applied: 1 };
    if (r.failure === 'timeout') {
      return refused(
        `git did not finish committing within ${Math.round(budgetMs / 1000)}s — a ` +
          'pre-commit hook may still be running'
      );
    }
    if (r.failure === 'no-exec') return refused('switchboard could not run git here');
    return refused(commitRefusal(r.err, r.out));
  }

  /**
   * Run one write over however many invocations the path count needs.
   *
   * The batching is here rather than in each verb so that "how many paths fit on
   * a command line" is answered once — and so a new verb cannot forget it.
   */
  private writeBatched(
    folder: string,
    paths: readonly string[],
    toArgs: (batch: readonly string[]) => string[],
    budgetMs: number
  ): Promise<GitWriteResult> {
    return asUserStep(() => this.batchesNow(folder, paths, toArgs, budgetMs));
  }

  private async batchesNow(
    folder: string,
    paths: readonly string[],
    toArgs: (batch: readonly string[]) => string[],
    budgetMs: number
  ): Promise<GitWriteResult> {
    const safe = writePaths(paths);
    if (!Array.isArray(safe)) return safe;
    const deadline = Date.now() + budgetMs;
    /**
     * ⚠️ **`guardEnv` IS LOAD-BEARING HERE AND THE FIRST VERSION OF THIS METHOD
     * DID NOT HAVE IT — a #776 hole, found by the test written to prove the
     * opposite.**
     *
     * `guardArgs()` rides on every invocation through `run()`, so the fsmonitor
     * pin and the empty hooks path were already covered. The FILTER DRIVERS are
     * not: they are neutralised by `guardEnv`, which a caller has to ask for, and
     * `status` and `diff` were the only two that did. Measured on a real
     * repository: with `filter.evil.clean` in its own config and one line in
     * `.gitattributes`, `git add` ran the program — and `add` is the command that
     * most certainly reads file CONTENTS through a filter, because hashing them
     * into the object store is its whole job.
     *
     * So the threat model does not soften for a write; if anything this is the
     * commandment #776 was really about. A guard that cannot be established
     * refuses the write, which is the same posture `status` takes.
     */
    const guard = await this.guardEnv(folder, () => Math.max(1, deadline - Date.now()));
    if (!guard.env) return refused(guard.reason ?? 'switchboard could not make git safe to run here');
    let applied = 0;
    for (const batch of batchPaths(safe)) {
      const r = await this.run(folder, toArgs(batch), Math.max(1, deadline - Date.now()), guard.env);
      if (!r.ok) {
        // git's own words, trimmed. `applied` carries what the EARLIER batches
        // did, because they really did happen — a half-done write that reported
        // zero would be worse than one that reports what it managed.
        const said = r.err.trim().split('\n')[0] ?? '';
        return {
          ok: false,
          reason: said !== '' ? said : writeFailed(r.failure, budgetMs),
          applied,
        };
      }
      applied += batch.length;
    }
    return { ok: true, applied };
  }
}

/** What to say when git failed and said nothing we can quote. */
function writeFailed(failure: GitFailure | null, budgetMs: number): string {
  if (failure === 'timeout') {
    return `git did not finish within ${Math.round(budgetMs / 1000)}s`;
  }
  if (failure === 'no-exec') return 'switchboard could not run git here';
  return 'git refused, and said nothing switchboard could pass on';
}

/**
 * The working-tree side of a diff, sized before it is read (#1655).
 *
 * One handle, statted and read, as `readCappedText` does it: a stat of the path
 * followed by a read of the path is two lookups with a gap between them. The
 * read is bounded by the size the handle reported, so a file that grows while
 * it is being read cannot take the read past the limit.
 *
 * ⚠️ **`absent` ONLY FOR A FILE THAT IS NOT THERE (#1744).** This used to answer
 * `absent` for every failure, as the old `readFileSync` catch did — and an absent
 * disk side is what a DELETION looks like, so a file locked by another program
 * (`EBUSY` on Windows) or one the user may not read (`EACCES`/`EPERM`) showed
 * every line struck out. Now only "it does not exist" is an absence: `ENOENT`,
 * `ENOTDIR` (a parent became a file) and a directory where the file was (the
 * stat says so; `EISDIR` is kept for any platform that refuses the open
 * instead). Every other failure is `unreadable`, which the diff says in one line.
 *
 * ⚠️ **A PIPE, SOCKET OR DEVICE IS NEVER OPENED (#1744).** `openRegularFile`
 * (`fs/open-regular-file.ts`, moved there in #1757 so the document viewer asks
 * the same question) stats the path first and refuses anything that is not a
 * regular file without opening it; its header has the whole argument. A
 * directory where the file was is a deletion here, as it always answered.
 */
async function workingTreeSide(file: string): Promise<DiffSide> {
  const opened = await openRegularFile(file);
  if (!opened.ok) {
    switch (opened.refusal) {
      case 'missing':
      case 'directory':
        return { kind: 'absent' };
      case 'not-a-file':
        // a pipe, socket or device: never read, and never called a deletion
        return { kind: 'unreadable', reason: 'not-a-file' };
      case 'unreadable':
        return { kind: 'unreadable', reason: 'unreadable' };
    }
  }
  const { handle, stat } = opened;
  try {
    if (stat.size > MAX_DIFF_FILE_BYTES) return { kind: 'skipped', reason: 'too-large', bytes: stat.size };
    const buffer = Buffer.allocUnsafe(stat.size);
    let filled = 0;
    while (filled < buffer.length) {
      const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    const bytes = buffer.subarray(0, filled);
    if (looksBinary(bytes, SNIFF_BYTES)) return { kind: 'skipped', reason: 'binary', bytes: stat.size };
    return { kind: 'text', bytes };
  } catch {
    // It opened, so it exists: a read that fails after that (a byte-range lock
    // on Windows, a disk error) is unreadable, not gone (#1744).
    return { kind: 'unreadable', reason: 'unreadable' };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/**
 * The one sentence `log()` says about a timeout — in one place, because it is
 * reachable from three branches and three copies would drift.
 *
 * It names the likely cause rather than only the fact. "git did not finish" sends
 * nobody anywhere; "the repository may be very large, or its disk slow to
 * respond" is the same hedge `diff()` settled on, and the paging that fixes the
 * first half is right there in the tab.
 */
function logTimedOut(budgetMs: number): string {
  return (
    `git did not finish reading the history within ${Math.round(budgetMs / 1000)}s ` +
    '(the repository may be very large, or its disk slow to respond)'
  );
}

/**
 * How many submodules we will read the config of, and how deep we will nest,
 * before giving up on enumerating them (#776). Past either, the answer stops
 * being "these are the drivers" and becomes "these are some of them", which is
 * the one thing a guard may not be — so the read is refused rather than
 * half-guarded. Both are set well past anything real: "big repository" and
 * "hostile repository" must not be the same branch.
 */
const MAX_SUBMODULES = 512;
const MAX_SUBMODULE_DEPTH = 10;

// ── Submodules in the Changes tab (issue 1615) ──────────────────────────────

/**
 * How long ONE submodule's read gets, every invocation together — the index
 * check, the guard's config enumeration, the status and its two `--numstat`
 * reads. A healthy submodule measures in the low hundreds of milliseconds on
 * this machine; five seconds is the "something is badly wrong" bound, after
 * which the row says it could not be read and the rest of the tab carries on.
 */
export const SUBMODULE_BUDGET_MS = 5_000;

/**
 * How many folders down `submoduleOf` looks for the submodule a file is in.
 * Deeper than any real layout; it exists so a path of thousands of segments
 * costs a bounded number of `lstat`s.
 */
const MAX_SUBMODULE_ROUTE_DEPTH = 32;

/**
 * One submodule's changes (issue 1615), as `submoduleChanges` answers them.
 *
 * Shaped like `GitStatus` — a failure goes in a FIELD — because it answers a
 * pane. `files` paths are relative to the SUBMODULE's folder; the renderer puts
 * the submodule's own path in front to make the superproject path a diff asks
 * for. A row whose own `submodule` field is set is a NESTED submodule: shown,
 * and not read further.
 */
export type GitSubmoduleChanges =
  | ({ state: 'files'; files: GitFileStatus[]; stats: Record<string, FileStats> } & SubmodulePointer)
  | ({ state: 'uninitialised' } & SubmodulePointer)
  | { state: 'unreadable'; reason: string };

/**
 * Where the superproject's last commit left the submodule (`from`, `null` when
 * that commit has no record of it) and where it is now (`to`) — present only
 * when the two differ.
 */
interface SubmodulePointer {
  pointer?: { from: string | null; to: string };
}

const NOT_A_SUBMODULE = 'that path is not a submodule of this repository';
const SUBMODULE_TIMED_OUT =
  'git did not finish reading this submodule in time (it may be very large, or its disk slow to respond)';
const SUBMODULE_NOT_ITS_OWN = "this submodule's .git does not point at a repository of its own";

/**
 * A path the renderer handed over, before anything is resolved from it: plain,
 * relative and forward-slashed, as git prints one — no empty, `.` or `..`
 * segment, no drive, no backslash, no control character. Anything else is not
 * a shape git's own output produces, so it is refused rather than interpreted.
 */
function plainRelative(p: unknown): p is string {
  if (typeof p !== 'string' || p === '' || p.length > 4096) return false;
  if (p.search(CONTROL_CHARS) !== -1) return false;
  if (p.startsWith('/') || p.includes('\\') || /^[A-Za-z]:/.test(p)) return false;
  return !p.split('/').some((s) => s === '' || s === '.' || s === '..');
}

/** `child` is strictly below `parent` (both already resolved). */
function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== '' && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== '..';
}

/** Two real paths name the same folder: case-blind on Windows, as its disks are. */
function samePath(a: string, b: string): boolean {
  const norm = (p: string): string => {
    const r = path.resolve(p);
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

/**
 * `dir`'s real path when it is still inside `root`'s real path, links resolved,
 * or `null`. The lexical check alone would pass a submodule folder that is a
 * link to somewhere else on the disk.
 */
async function realInside(dir: string, root: string): Promise<string | null> {
  try {
    const [realDir, realRoot] = await Promise.all([fs.promises.realpath(dir), fs.promises.realpath(root)]);
    return isInside(realDir, realRoot) ? realDir : null;
  } catch {
    return null;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.promises.lstat(p);
    return true;
  } catch {
    return false;
  }
}

/** A full commit id from a `rev-parse` run or a bare string, or `null`. */
function commitOf(r: GitRun | string): string | null {
  const text = typeof r === 'string' ? r : r.ok ? r.out.trim() : '';
  return /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(text) ? text : null;
}

function pointerOf(from: string | null, to: string | null): SubmodulePointer {
  return to !== null && to !== from ? { pointer: { from, to } } : {};
}

/**
 * The environment #776's guard built, or why it refused to build one.
 *
 * A discriminated pair rather than `NodeJS.ProcessEnv | null` so the refusal
 * arrives WITH its reason (#785): `status()` puts it on the pane and `diff()`
 * throws it, and neither can invent it after the fact.
 */
export type GuardEnv = { env: NodeJS.ProcessEnv; reason?: undefined } | { env: null; reason: string };

/**
 * ⚠️ **THE SUBMODULE CAP LANDS HERE TOO, AND THE WORDING ADMITS IT.**
 * `scopedConfig` returns a bare `null` for a config it could not read, a
 * submodule whose config it could not read, and a repository past
 * `MAX_SUBMODULES` / `MAX_SUBMODULE_DEPTH` alike. Threading a third reason back
 * through that recursion buys a distinction for a bound nothing real reaches —
 * so the sentence says "could not enumerate" and names the three shapes rather
 * than claiming one of them.
 */
const GUARD_CONFIG_UNREADABLE =
  "git could not enumerate this repository's own configuration, so switchboard did not run git " +
  'here (the repository may be damaged, its submodules unusual, or the read may have timed out)';

/**
 * The git-is-too-old refusal, kept APART from the one above since #785.
 *
 * It is not a damaged repository — it is a supported platform (Ubuntu 20.04
 * ships 2.25.1, Debian 11 ships 2.30.2, both below the 2.31 that introduced
 * `GIT_CONFIG_KEY_<n>`) — and the thing to do about it is upgrade git, which
 * "the repository may be damaged" would send nobody off to do.
 */
const GUARD_TOO_OLD =
  "this git is too old to apply switchboard's safety overrides (git 2.31 or newer is needed), " +
  'so switchboard did not run git here';

/**
 * The guard could not be CHECKED — distinct from both of the above (#785
 * review).
 *
 * A timed-out or unstartable capability probe says nothing about this git's
 * version, and `GUARD_TOO_OLD` would name a version number and send the user
 * off to upgrade a git that is fine. Hedged on purpose: this is the one of the
 * three that is most likely to be transient, and the next read may well answer.
 */
const GUARD_PROBE_UNFINISHED =
  'switchboard could not check whether this git applies its safety overrides (the check did not ' +
  'finish), so it did not run git here — this may clear by itself';

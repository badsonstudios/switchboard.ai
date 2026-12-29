// Building a worktree in the background (E42 step 2, #1506; mockup screen C).
//
// The new-worktree dialog closes at once; this does the work and pushes every
// step to the window, which draws it on the project's card:
//
//   fetching  the base, when it is a remote's branch (#1709), bounded
//   creating  `git worktree add` in one app-managed folder OUTSIDE the repo
//   copying   the project's "copy" files from the primary checkout
//   linking   the project's "share" folders, as links (git-ignored only)
//   setup     the project's setup command, in the new folder
//   ready     the window claims the job and starts the session there, or adds
//             the PM it was made for (issue 2355)
//
// Fail-open throughout (P6): a fetch, copy or share entry that cannot be done
// is a warning and the build carries on (a failed fetch builds from the copy of
// the base already here); a failed `git worktree add` leaves nothing
// behind; a failed setup command keeps the worktree and asks (start anyway,
// keep it, or discard it). Nothing here touches a running session.
//
// Never silent (decision 6): a job only exists because a person pressed
// "Create & start" in the dialog.
import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  branchSlug,
  cleanRelative,
  isInside,
  isInsideRelative,
  pathKey,
  warningKey,
  type NewWorktreeRequest,
  type ProjectRecord,
  type WorktreeInfo,
  type WorktreeJob,
  type WorktreeWarning,
} from '../../shared/projects';
import { MAX_SESSION_TITLE } from '../../shared/sessions';
import { clipCodeUnits } from '../../shared/clip-text';
import type { GitWriteResult } from '../git/git-write';
import { errorText } from '../../shared/error-text';
import { asUserStep } from '../git/git-gate';
import { isRev } from '../git/git-log';
import { isBranchName } from '../git/git-remote';
import { isAbsoluteLocal, remoteBranchOf } from '../git/worktree-git';
import { killTree } from '../transport/kill-tree';
import type { Logger } from '../log/logger';
import { halfRemoved, isAsSeen, lookThrough, newSince, restOf, type Seen } from './worktree-half';
import {
  deleteRest,
  linkDir,
  linksOutForLog,
  namesInWords,
  notRemovedWords,
  removeEmptyFolder,
  removeWorktreeFolder,
  StillDeleting,
} from './worktree-links';
import { RepoGitQueue } from './repo-git-queue';

/** The folder under the home directory that worktrees go in by default. */
export const WORKTREE_ROOT_NAME = 'switchboard-worktrees';

/**
 * The app-wide default: `~/switchboard-worktrees`. Home rather than the app's
 * data folder because that is `AppData\Roaming` on Windows (roamed, hidden, and
 * a long path for a `node_modules` to sit under), and a person opens these
 * folders in an editor. Each repo gets its own folder under it.
 */
export function defaultWorktreeRoot(home = os.homedir()): string {
  return path.join(home, WORKTREE_ROOT_NAME);
}

/** Builds (and finished-but-unclaimed jobs) held at once. */
const MAX_JOBS = 16;
/** Finished builds kept on the card for their warnings (`noted`); the earliest started goes first. */
const MAX_NOTED = 8;

/**
 * How long the fetch of a remote base gets (#1709). Far shorter than a pull's
 * budget: it is one branch, the user is watching the card, and running out is
 * not a failure, only a build from the copy of the base already here.
 */
export const BASE_FETCH_BUDGET_MS = 30_000;

/** A setup command gets this long before it is stopped. */
export const SETUP_TIMEOUT_MS = 30 * 60_000;
/** How much of the setup command's output is kept to say why it failed. */
const SETUP_TAIL = 4_000;

export interface WorktreeJobGit {
  worktreeAdd(
    repo: string,
    opts: { target: string; branch: unknown; newBranch: boolean; base?: unknown }
  ): Promise<GitWriteResult>;
  worktreeRemoveForce(repo: string, target: string): Promise<GitWriteResult>;
  worktreeList(folder: string): Promise<WorktreeInfo[] | null>;
  deleteBranch(repo: string, branch: unknown): Promise<GitWriteResult>;
  revParse(folder: string, rev: unknown): Promise<string | null>;
  isIgnored(folder: string, rel: string): Promise<boolean | null>;
  remoteNames(folder: string): Promise<string[] | null>;
  /** one remote branch, through the no-prompt network path (#1709) */
  fetchBranch(folder: string, remote: unknown, branch: unknown, budgetMs?: number): Promise<GitWriteResult>;
  /** git's own spelling of a checkout's folder */
  root(folder: string): Promise<string | null>;
}

export interface WorktreeJobStore {
  listProjects(): ProjectRecord[];
  upsertProject(p: ProjectRecord): boolean;
}

export type SetupRunner = (
  command: string,
  cwd: string,
  onLine: (line: string) => void
) => Promise<{ ok: boolean; detail: string }>;

export interface WorktreeJobDeps {
  git: WorktreeJobGit;
  store: WorktreeJobStore;
  /** the app-wide folder (Settings), or the default when unset */
  root: () => string;
  log: Logger;
  emit: (job: WorktreeJob) => void;
  runSetup?: SetupRunner;
  /**
   * The per-repository queue for git worktree steps (issue 1770): main passes
   * the one it also gives the finisher. Absent, this builder makes its own.
   */
  queue?: RepoGitQueue;
}

/** What main keeps about a job beyond what the window sees. */
interface JobState {
  job: WorktreeJob;
  repo: string;
  primary: string;
  newBranch: boolean;
  /** the commit a new branch was made at: it is deleted on discard only if still there */
  madeAt: string | null;
  /** the `made` key recorded for it (git's spelling of the folder) */
  madeKey: string | null;
  sharedDirs: string[];
  /** the remote branch fetched before `git worktree add` (#1709), when the base is one */
  fetch: { remote: string; branch: string } | null;
  /** with `job.halfRemoved`: what was in the folder when that was said; a discard deletes this and no more */
  seen?: Seen;
}


function folderName(p: string): string {
  return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'repo';
}

/** A copy the caller can keep: main goes on changing the job it holds. */
function snapshot(j: WorktreeJob): WorktreeJob {
  return { ...j, warnings: j.warnings.map((w) => ({ ...w })) };
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.promises.lstat(p);
    return true;
  } catch {
    return false;
  }
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Where to reopen a conversation whose folder is gone (#1643): the main folder
 * of the project that folder belonged to, or undefined.
 *
 * "Belonged to" is a folder test, because the worktree's own records went with
 * it: the gone folder sat inside the project's main checkout (the CLI's own
 * `.claude/worktrees/<name>`), or inside the folder this app makes the
 * project's worktrees in (`worktreeRootFor`). Only a main folder that is still
 * a directory is offered. The deepest match wins, like `worktreeFor`.
 */
export function reopenFolderIn(
  gone: string,
  projects: readonly ProjectRecord[],
  appRoot: string,
  isDirectory: (p: string) => boolean = (p) => {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  },
  spell: (p: string) => string = longSpelling
): string | undefined {
  // ONE SPELLING FOR BOTH SIDES: the gone folder comes from a transcript's
  // `cwd` (whatever the process was started with, an 8.3 `RUNNER~1` on
  // Windows CI) and the project's paths from git (the long name), so the two
  // are compared through the filesystem's own answer, not as strings.
  const at = spell(gone);
  let best: { path: string; depth: number; tied: boolean } | undefined;
  for (const p of projects) {
    const roots = [p.primaryPath, worktreeRootFor(p, appRoot)]
      .filter((r): r is string => !!r)
      .map((r) => spell(r));
    for (const r of roots) {
      if (!isInside(at, r) || pathKey(at) === pathKey(r)) continue;
      const depth = pathKey(r).length;
      if (!best || depth > best.depth) best = { path: p.primaryPath, depth, tied: false };
      // two projects claiming it equally (repos with the same folder name
      // share an app worktree root): no guess, the user picks
      else if (depth === best.depth && pathKey(best.path) !== pathKey(p.primaryPath)) best.tied = true;
    }
  }
  return best && !best.tied && isDirectory(best.path) ? best.path : undefined;
}

/** How far up `longSpelling` walks looking for a folder that still exists. */
const MAX_SPELLING_WALK = 64;

/**
 * `p` as the filesystem spells it: its deepest EXISTING ancestor through
 * `realpath` (which expands Windows 8.3 short names), with the missing rest
 * appended. Fail-open: `p` unchanged when nothing can be resolved.
 */
export function longSpelling(p: string): string {
  let head = path.resolve(p);
  const rest: string[] = [];
  for (let i = 0; i < MAX_SPELLING_WALK; i++) {
    try {
      return path.join(fs.realpathSync.native(head), ...rest.reverse());
    } catch {
      const up = path.dirname(head);
      if (up === head) break;
      rest.push(path.basename(head));
      head = up;
    }
  }
  return p;
}

/**
 * The folder a project's worktrees go in: `<root>/<repo folder name>`, or null
 * when that is unusable.
 *
 * Decision 2: OUTSIDE the repo, so a worktree never shows up as untracked
 * files in the primary checkout (which the CLI's own flag does). Two ways in
 * are closed (#1506 review): a root inside the repo, and a root that is the
 * folder HOLDING the repo (pick `C:\Projects` for `C:\Projects\app` and the
 * repo-named folder under it would be the repo itself). The second takes
 * `<repo>.worktrees` instead. Resolved first, so a `..` cannot walk around it.
 */
export function worktreeRootFor(project: ProjectRecord, appRoot: string): string | null {
  const raw = project.worktreeRoot ?? appRoot;
  if (!isAbsoluteLocal(raw)) return null;
  const root = path.resolve(raw);
  const primary = path.resolve(project.primaryPath);
  if (isInside(root, primary)) return null;
  const name = folderName(primary);
  let parent = path.join(root, name);
  if (isInside(parent, primary) || isInside(primary, parent)) parent = path.join(root, `${name}.worktrees`);
  if (isInside(parent, primary) || isInside(primary, parent)) return null;
  return parent;
}

export class WorktreeJobs {
  private readonly jobs = new Map<string, JobState>();
  /** folders chosen by a start that has not registered its job yet */
  private readonly reserved = new Set<string>();
  /**
   * Worktree adds and removes, one at a time per repository (issue 1701; why
   * in `repo-git-queue.ts`). A build failing in a few milliseconds with git's
   * `failed to read .git/worktrees/<name>/commondir` is what
   * `worktree-jobs.test.ts` saw once on Linux CI. Only the git steps queue:
   * fetch, copy, share and setup still run side by side.
   */
  private readonly gitQueue: RepoGitQueue;
  private readonly runSetup: SetupRunner;

  constructor(private readonly deps: WorktreeJobDeps) {
    this.runSetup = deps.runSetup ?? runSetupCommand;
    this.gitQueue = deps.queue ?? new RepoGitQueue();
  }

  list(): WorktreeJob[] {
    return [...this.jobs.values()].map((s) => snapshot(s.job));
  }

  /** Start a build. null (with a log line) when the request cannot be honoured. */
  async start(req: NewWorktreeRequest): Promise<WorktreeJob | null> {
    const { log } = this.deps;
    const project = this.deps.store.listProjects().find((p) => p.id === req?.projectId);
    if (!project) return this.refuse('no such project');
    // each build may run a setup command: a bound on how many at once (a
    // finished row kept for its warnings is not a build)
    if (this.building() >= MAX_JOBS) return this.refuse('too many worktree builds at once');
    if (!isBranchName(req.branch)) return this.refuse('not a usable branch name');
    if (req.newBranch && req.base !== undefined && !isRev(req.base)) return this.refuse('not a usable base');
    const parent = worktreeRootFor(project, this.deps.root());
    if (!parent) return this.refuse('the worktree folder is not a local folder outside the repo');
    // an existing folder is never reused: the next free name beside it
    const slug = branchSlug(req.branch);
    let target = path.join(parent, slug);
    for (let n = 2; ; n++) {
      // checked again AFTER the await and claimed in the same tick, so two
      // builds started at once can never pick the same folder
      const free = !this.busyPath(target) && !(await exists(target)) && !this.busyPath(target);
      if (free) break;
      if (n > 99) return this.refuse('no free folder name for that branch');
      target = path.join(parent, `${slug}-${n}`);
    }
    this.reserved.add(pathKey(target));
    const title =
      (typeof req.title === 'string' ? clipCodeUnits(req.title.trim(), MAX_SESSION_TITLE) : '') || req.branch;
    const primary = project.primaryPath;
    const repo = (await isDirectory(primary)) ? primary : project.commonDir;
    // a new branch from a remote's branch: that branch is fetched first (#1709)
    const base = req.newBranch && typeof req.base === 'string' ? req.base : null;
    const fetch = base ? remoteBranchOf(base, (await asUserStep(() => this.deps.git.remoteNames(repo)).catch(() => null)) ?? []) : null;
    const state: JobState = {
      job: {
        id: randomUUID(),
        projectId: project.id,
        branch: req.branch,
        path: target,
        title,
        phase: fetch ? 'fetching' : 'creating',
        ...(fetch && base ? { detail: base } : {}),
        warnings: [],
        ...(typeof req.startId === 'string' && req.startId !== '' ? { startId: req.startId } : {}),
        ...(req.for === 'pm' ? { for: 'pm' as const } : {}),
      },
      repo,
      primary,
      newBranch: req.newBranch,
      madeAt: null,
      madeKey: null,
      sharedDirs: (project.sharedDirs ?? []).filter(isInsideRelative).map(cleanRelative),
      fetch,
    };
    // counted again after the awaits above: builds started at once all passed
    // the first count
    if (this.building() >= MAX_JOBS) {
      this.reserved.delete(pathKey(target));
      return this.refuse('too many worktree builds at once');
    }
    this.jobs.set(state.job.id, state);
    this.reserved.delete(pathKey(target));
    this.push(state);
    log.info('worktree build started', {
      projectId: project.id,
      jobId: state.job.id,
      newBranch: req.newBranch,
      fetch: !!fetch,
    });
    void this.build(state, project, req).catch((e) => {
      // every step catches its own; this is the backstop that keeps a bug from
      // leaving a card spinning for ever
      this.fail(state, errorText(e));
    });
    return { ...state.job, warnings: [] };
  }

  /**
   * The window starts the session: only once, and only when there is a folder
   * to start in. A build with warnings stays as `noted` until it is dismissed
   * (#1709): the session starting must not wipe the one place that says the
   * base could not be fetched, or a file was not copied. The window draws it on
   * the worktree it is about (issue 2175).
   */
  claim(id: string): WorktreeJob | null {
    const s = this.jobs.get(id);
    if (!s || (s.job.phase !== 'ready' && s.job.phase !== 'setup-failed') || s.job.halfRemoved) return null;
    const noted = s.job.warnings.length > 0;
    s.job.phase = noted ? 'noted' : 'done';
    s.job.detail = undefined;
    this.push(s);
    if (noted) this.trimNoted();
    else this.jobs.delete(id);
    return snapshot(s.job);
  }

  /**
   * Clear a failed job, or a finished one's warnings, from the card. A failed
   * setup keeps its worktree. With `notes` (`warningKey`s, issue 2175) only
   * those warnings of a finished one go; the job goes with its last.
   */
  dismiss(id: string, notes?: readonly string[]): boolean {
    const s = this.jobs.get(id);
    if (!s || (s.job.phase !== 'failed' && s.job.phase !== 'setup-failed' && s.job.phase !== 'noted')) return false;
    if (notes) {
      if (s.job.phase !== 'noted') return false;
      const left = s.job.warnings.filter((w) => !notes.includes(warningKey(w)));
      if (left.length === s.job.warnings.length) return false;
      s.job.warnings = left;
      if (left.length > 0) {
        this.push(s);
        return true;
      }
    }
    s.job.phase = 'done';
    this.push(s);
    this.jobs.delete(id);
    return true;
  }

  /**
   * Drop the notes of worktrees that are gone (issue 2175): a worker session
   * closed with its worktree must not leave a card about a folder nobody has.
   * Gone is the project's own `made` record no longer naming it, which is what
   * a removal and `noticeGone` both write; a worktree on an unplugged drive
   * keeps its record, and so its notes.
   */
  dropGone(projectId: string): void {
    const p = this.deps.store.listProjects().find((x) => x.id === projectId);
    if (!p) return;
    const made = new Set((p.made ?? []).map(pathKey));
    for (const s of [...this.jobs.values()]) {
      if (s.job.projectId !== projectId || s.job.phase !== 'noted') continue;
      if (s.madeKey !== null && !made.has(pathKey(s.madeKey))) this.dismiss(s.job.id);
    }
  }

  /**
   * Throw away a build whose setup failed: unlink shared folders FIRST (#916),
   * remove the worktree, and delete the branch only if it is new and still
   * where it was made (nothing committed on it).
   *
   * One that stopped half way (issue 2184) says what is left in the folder, and
   * discarding again deletes that.
   */
  async discard(id: string): Promise<boolean> {
    const s = this.jobs.get(id);
    if (!s || s.job.phase !== 'setup-failed') return false;
    const { git, log } = this.deps;
    // set in the same tick as the check: a "Start session anyway" or a second
    // discard while this one is deleting finds nothing to act on (#1506 review)
    this.phase(s, 'discarding');
    // locked is somebody's deliberate keep, said before a link is touched (issue 2166)
    const mine = (w: WorktreeInfo): boolean => pathKey(w.path) === (s.madeKey ?? pathKey(s.job.path));
    const list = (): Promise<WorktreeInfo[] | null> =>
      asUserStep(() => git.worktreeList(s.repo)).catch(() => null);
    const locked = (await list())?.find((w) => w.locked && mine(w));
    if (locked) {
      const reason = locked.lockReason ? ` (${clipCodeUnits(locked.lockReason, 200)})` : '';
      s.job.phase = 'setup-failed';
      s.job.detail = `this worktree is locked in git${reason}; unlock it first (git worktree unlock)`;
      this.push(s);
      log.warn('worktree discard stopped: it is locked in git', { jobId: id });
      return false;
    }
    const commonDir = this.deps.store.listProjects().find((p) => p.id === s.job.projectId)?.commonDir;
    const isHalf = async (): Promise<boolean> => !!commonDir && (await halfRemoved(commonDir, s.job.path)) !== null;
    const half = await isHalf();
    const seen = s.job.halfRemoved ? s.seen : undefined;
    if (half && !seen) {
      await this.sayHalf(s);
      return false;
    }
    let more: string[] = [];
    const gone = await removeWorktreeFolder(s.job.path, async (dir, out) => {
      if (half && seen) {
        more = await newSince(dir, seen, out);
        if (more.length > 0) throw new Error(`New or changed since: ${namesInWords(more)}. Nothing was deleted.`);
        await deleteRest(dir, isAsSeen(dir, seen));
        // the folder is gone: git drops its record of it
        await this.oneAtATime(s.repo, () => git.worktreeRemoveForce(s.repo, dir));
        return;
      }
      // the same queue as the adds: a remove takes an admin folder away while
      // another add may be reading it
      const r = await this.oneAtATime(s.repo, () => git.worktreeRemoveForce(s.repo, dir));
      if (r.stopped === 'running' && (await restOf(dir)).length > 0) throw new StillDeleting(`${r.reason}, and it may not have stopped yet`);
      // everything in it is gone and only the folder itself was still held (as the finisher does)
      if (!r.ok && !(await removeEmptyFolder(dir))) throw new Error(r.reason ?? 'git could not remove the worktree');
    }, async () => (await list())?.some(mine) ?? true);
    if (gone.leftover) log.warn('the folder a worktree\'s links were set aside in is still there', { folder: gone.leftover });
    if (!gone.removed) {
      log.warn('worktree discard stopped', { jobId: id, reason: gone.reason, why: gone.why, ...linksOutForLog(gone) });
      if (gone.why === 'delete-failed' && (await isHalf())) {
        await this.sayHalf(s, notRemovedWords(gone));
        return false;
      }
      // the branch this build made goes only with the whole worktree
      const branch = s.newBranch && gone.why === 'folder-left' && (await asUserStep(() => git.revParse(s.repo, s.job.branch)));
      const why = (branch ? `The new branch ${s.job.branch} is still there. ` : '') + notRemovedWords(gone);
      // git has dropped it: there is no worktree to start a session in or to
      // discard again, only words that say what is where, to be dismissed
      const left = gone.why === 'folder-left';
      if (left && s.madeKey) this.forget(s.job.projectId, s.madeKey);
      if (left) s.job.folderLeft = true;
      s.job.phase = left ? 'failed' : 'setup-failed';
      s.job.detail = why;
      this.push(s);
      return false;
    }
    if (s.newBranch && s.madeAt) {
      const tip = await asUserStep(() => git.revParse(s.repo, s.job.branch));
      if (tip === s.madeAt) await git.deleteBranch(s.repo, s.job.branch);
    }
    if (s.madeKey) this.forget(s.job.projectId, s.madeKey);
    s.job.phase = 'done';
    this.push(s);
    this.jobs.delete(id);
    log.info('worktree discarded', { jobId: id });
    return true;
  }

  /** A discard that stopped half way: what is left, so that discarding again is asked with that in view. */
  private async sayHalf(s: JobState, why?: string): Promise<void> {
    // looked through before the names are read, as in the Remove worktree box
    s.seen = await lookThrough(s.job.path).catch(() => undefined);
    const names = await restOf(s.job.path);
    s.job.halfRemoved = true;
    s.job.detail = [names.length > 0 ? `Still in it: ${namesInWords(names)}.` : 'It is empty.', ...(why ? [why] : [])].join(' ');
    this.phase(s, 'setup-failed');
  }

  // ── the build ──────────────────────────────────────────────────────────────

  private async build(s: JobState, project: ProjectRecord, req: NewWorktreeRequest): Promise<void> {
    const { git, log } = this.deps;
    if (s.fetch) {
      // fail-open: offline, signed out or slow is a warning, and the worktree
      // starts from the copy of the base already here
      const f = await git
        .fetchBranch(s.repo, s.fetch.remote, s.fetch.branch, BASE_FETCH_BUDGET_MS)
        .catch((e: unknown): GitWriteResult => ({ ok: false, applied: 0, reason: errorText(e) }));
      if (!f.ok) this.warn(s, { code: 'fetch-failed', entry: s.job.detail ?? s.fetch.branch, detail: f.reason });
      s.job.detail = undefined;
      this.phase(s, 'creating');
    }
    try {
      await fs.promises.mkdir(path.dirname(s.job.path), { recursive: true });
    } catch (e) {
      return this.fail(s, errorText(e));
    }
    const added = await this.oneAtATime(s.repo, () =>
      git.worktreeAdd(s.repo, {
        target: s.job.path,
        branch: req.branch,
        newBranch: req.newBranch,
        ...(req.newBranch && req.base ? { base: req.base } : {}),
      })
    );
    if (!added.ok) return this.fail(s, added.reason ?? 'git could not make the worktree');
    s.madeAt = await asUserStep(() => git.revParse(s.job.path, 'HEAD'));
    // Recorded in GIT's spelling, because the card matches it against `git
    // worktree list`: on Windows our own path can be an 8.3 short name
    // (`RUNNER~1`) where git answers the long one, and the two would never
    // match (#1506, Windows CI). Our spelling only when git cannot say.
    const top = await asUserStep(() => git.root(s.job.path));
    s.madeKey = pathKey(top ? path.normalize(top) : s.job.path);
    s.job.key = s.madeKey;
    // what it is for (#1638): the dialog's "What's it for?", which prefills the PR title
    // (a PM's own worktree is for many pieces of work: its name is no title for a PR)
    const purpose = typeof req.title === 'string' && req.for !== 'pm' ? clipCodeUnits(req.title.trim(), 200) : '';
    this.remember(project.id, s.madeKey, purpose);

    // ── copy ──
    const copies = (project.copyFiles ?? []).filter(isInsideRelative).map(cleanRelative);
    if (copies.length > 0) {
      this.phase(s, 'copying');
      for (const rel of copies) await this.copyOne(s, rel);
    }

    // ── share ──
    if (s.sharedDirs.length > 0) {
      this.phase(s, 'linking');
      for (const rel of s.sharedDirs) await this.linkOne(s, rel);
    }

    // ── setup ──
    const command = project.setupCommand?.trim();
    if (req.runSetup && command) {
      this.phase(s, 'setup');
      let last = 0;
      const r = await this.runSetup(command, s.job.path, (line) => {
        // a chatty install prints thousands of lines: four updates a second
        const now = Date.now();
        if (now - last < 250) return;
        last = now;
        s.job.detail = clipCodeUnits(line, 200);
        this.push(s);
      });
      if (!r.ok) {
        s.job.phase = 'setup-failed';
        s.job.detail = clipCodeUnits(r.detail, 400);
        this.push(s);
        log.warn('worktree setup failed', { jobId: s.job.id });
        return;
      }
    }
    s.job.detail = undefined;
    this.phase(s, 'ready');
    log.info('worktree ready', { jobId: s.job.id, warnings: s.job.warnings.length });
  }

  private async copyOne(s: JobState, rel: string): Promise<void> {
    const from = path.join(s.primary, rel);
    const to = path.join(s.job.path, rel);
    try {
      if (!(await exists(from))) return this.warn(s, { code: 'copy-missing', entry: rel });
      // tracked files arrived with the checkout; never overwrite them
      if (await exists(to)) return;
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      await fs.promises.cp(from, to, { recursive: true, errorOnExist: false, force: false, verbatimSymlinks: true });
    } catch (e) {
      this.warn(s, { code: 'copy-failed', entry: rel, detail: errorText(e) });
    }
  }

  private async linkOne(s: JobState, rel: string): Promise<void> {
    const from = path.join(s.primary, rel);
    const to = path.join(s.job.path, rel);
    try {
      if (!(await isDirectory(from))) return this.warn(s, { code: 'share-missing', entry: rel });
      const ignored = await asUserStep(() => this.deps.git.isIgnored(s.primary, rel));
      if (ignored !== true) return this.warn(s, { code: 'share-not-ignored', entry: rel });
      if (await exists(to)) return this.warn(s, { code: 'share-exists', entry: rel });
      await linkDir(from, to);
    } catch (e) {
      this.warn(s, { code: 'share-failed', entry: rel, detail: errorText(e) });
    }
  }

  // ── bookkeeping ────────────────────────────────────────────────────────────

  /** Run `step` in this repository's turn on the shared queue (`gitQueue`). */
  private oneAtATime<T>(repo: string, step: () => Promise<T>): Promise<T> {
    return this.gitQueue.run(repo, step);
  }

  private busyPath(p: string): boolean {
    const k = pathKey(p);
    return this.reserved.has(k) || [...this.jobs.values()].some((s) => pathKey(s.job.path) === k);
  }

  private remember(projectId: string, key: string, purpose = ''): void {
    const p = this.deps.store.listProjects().find((x) => x.id === projectId);
    if (!p) return;
    this.deps.store.upsertProject({
      ...p,
      made: [...new Set([...(p.made ?? []), key])],
      ...(purpose ? { purposes: { ...(p.purposes ?? {}), [key]: purpose } } : {}),
    });
  }

  private forget(projectId: string, key: string): void {
    const p = this.deps.store.listProjects().find((x) => x.id === projectId);
    if (!p) return;
    this.deps.store.upsertProject(forgetWorktree(p, key));
  }

  /** Jobs that count toward `MAX_JOBS`: everything but a finished row kept for its warnings. */
  private building(): number {
    return [...this.jobs.values()].filter((s) => s.job.phase !== 'noted').length;
  }

  /** Only the latest-started `MAX_NOTED` finished-with-warnings rows stay. */
  private trimNoted(): void {
    const noted = [...this.jobs.values()].filter((x) => x.job.phase === 'noted');
    for (const old of noted.slice(0, Math.max(0, noted.length - MAX_NOTED))) {
      old.job.phase = 'done';
      this.push(old);
      this.jobs.delete(old.job.id);
    }
  }

  private phase(s: JobState, phase: WorktreeJob['phase']): void {
    s.job.phase = phase;
    this.push(s);
  }

  private warn(s: JobState, w: WorktreeWarning): void {
    s.job.warnings.push(w.detail ? { ...w, detail: clipCodeUnits(w.detail, 200) } : w);
    this.deps.log.warn('worktree build: step skipped', { jobId: s.job.id, code: w.code, entry: w.entry });
    this.push(s);
  }

  private fail(s: JobState, detail: string): void {
    s.job.phase = 'failed';
    s.job.detail = clipCodeUnits(detail, 400);
    this.push(s);
    this.deps.log.warn('worktree build failed', { jobId: s.job.id, reason: s.job.detail });
  }

  private push(s: JobState): void {
    try {
      this.deps.emit(snapshot(s.job));
    } catch {
      /* no window to tell: the job list answers on the next read */
    }
  }

  private refuse(reason: string): null {
    this.deps.log.warn(`projects:createWorktree refused: ${reason}`);
    return null;
  }
}

/**
 * A project record with every app record of one worktree dropped: made,
 * hidden, and what it was for (#1638). Its place in the old order stays (issue
 * 2257): nothing changes that list any more. Used when a worktree is discarded,
 * removed, or found gone.
 */
export function forgetWorktree(p: ProjectRecord, key: string): ProjectRecord {
  const k = pathKey(key);
  const next: ProjectRecord = {
    ...p,
    hiddenWorktrees: p.hiddenWorktrees.filter((h) => pathKey(h) !== k),
    made: (p.made ?? []).filter((m) => pathKey(m) !== k),
  };
  if (p.purposes) {
    const purposes = Object.fromEntries(Object.entries(p.purposes).filter(([pk]) => pathKey(pk) !== k));
    if (Object.keys(purposes).length > 0) next.purposes = purposes;
    else delete next.purposes;
  }
  if (next.made?.length === 0) delete next.made;
  return next;
}

/** The environment a setup command runs in: ours, minus the switch that makes Electron a plain Node. */
function setupEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

/**
 * Run the project's setup command in the new worktree, through the system
 * shell (it is a command line the user typed, like `npm ci && npm run build`).
 * Bounded by `SETUP_TIMEOUT_MS`; the tree is killed past it.
 */
export const runSetupCommand: SetupRunner = (command, cwd, onLine) =>
  new Promise((resolve) => {
    let tail = '';
    let settled = false;
    const finish = (ok: boolean, detail: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok, detail });
    };
    const lastLine = (): string =>
      tail
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l !== '')
        .slice(-3)
        .join(' · ');
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, { cwd, shell: true, windowsHide: true, env: setupEnv() });
    } catch (e) {
      resolve({ ok: false, detail: errorText(e) });
      return;
    }
    const timer = setTimeout(() => {
      killTree(child);
      finish(false, `setup did not finish within ${Math.round(SETUP_TIMEOUT_MS / 60_000)} minutes`);
    }, SETUP_TIMEOUT_MS);
    const take = (chunk: Buffer): void => {
      tail = (tail + chunk.toString('utf8')).slice(-SETUP_TAIL);
      const line = lastLine().split(' · ').pop();
      if (line) onLine(line);
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    child.on('error', (e) => finish(false, e.message));
    child.on('close', (code) =>
      finish(code === 0, code === 0 ? '' : `setup exited with code ${code}${lastLine() ? `: ${lastLine()}` : ''}`)
    );
  });

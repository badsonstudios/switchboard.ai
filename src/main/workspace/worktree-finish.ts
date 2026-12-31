// Finishing a worktree (E42 step 3, #1638; mockup screen D): where it stands
// against the base, "Update from main", "Push & open pull request…", "Merge
// into main locally" (no remote only) and "Remove worktree…".
//
// Every action is re-checked HERE against git's own answers; the window only
// asks. The renderer hands us a project id and a folder, and the folder must
// be one git lists for that project, read fresh, before anything runs.
//
// ── UPDATE FROM MAIN IS A MERGE, NOT A REBASE ───────────────────────────────
// `spike/findings/1638-parallel-branch-conflicts.md`: a worktree's branch is
// usually pushed and often has a PR open. A rebase rewrites it (a force-push
// afterwards) and turns one conflict into a loop of them; a merge is one step,
// `merge --abort` undoes it, and the PR's squash removes the merge commit from
// main anyway. On conflicts the folder is LEFT mid-merge and the window says
// so, lists the files, and hands them to the worktree's session or the user.
// Nothing is ever resolved, stashed or aborted silently.
//
// ── REMOVAL ─────────────────────────────────────────────────────────────────
// Refuses uncommitted work unless the user insists; keeps a branch with
// commits that are not on the base (and no merged PR) unless the user unticks
// it; refuses when a different checkout now sits at that path, or when the
// worktree is LOCKED in git, which is somebody's deliberate keep (issue 2166);
// and takes EVERY LINK OUT BEFORE DELETING ANYTHING (#916) through
// `worktree-links.ts`, which puts them all back when git refuses.
// A removal can stop half way (issue 2184): git deletes the folder's `.git` early,
// and is stopped when nothing goes any more, or the computer is switched off.
// `worktree-half.ts` says what counts as that. Such a worktree stays on the card,
// and removing it again deletes the rest, once the user has seen what is left.
// Links committed in the repository (issue 2181) come out like any other; git is
// told which files are missing for that reason and still makes its own check.
// It never touches the conversations Claude Code filed for the folder: the
// CLI resumes a conversation by id from any folder, even once its own folder
// is gone (measured, CLI 2.1.322; see the findings note), so History keeps it.
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  baseBranchName,
  isPullRequestUrl,
  pathKey,
  PR_BODY_MAX,
  PR_TITLE_MAX,
  type CleanupList,
  type CleanupWorktree,
  type FinishRefusal,
  type LocalMergeOutcome,
  type ProjectBranches,
  type ProjectRecord,
  type ProjectPullRequests,
  type ProjectStats,
  type PullRequestContext,
  type PullRequestInfo,
  type PullRequestOutcome,
  type PullRequestRequest,
  type RemoveCheck,
  type RemoveOutcome,
  type RemoveRequest,
  type UpdateOutcome,
  type WorktreeInfo,
  type WorktreeRest,
  type WorktreeStats,
} from '../../shared/projects';
import type { GitWriteResult } from '../git/git-write';
import { asFigures, asUserStep } from '../git/git-gate';
import type { Ready } from '../git/git-service';
import { isRev } from '../git/git-log';
import { dropCopies, FILES_MAX, keepCopies, listed, putBack, type Kept, type MergeHow, type MergeLosses } from '../git/merge-keep';
import { isAbsoluteLocal, remoteBranchOf } from '../git/worktree-git';
import { refOfBranch, spelledAs } from '../../shared/pm-branch';
import type { Logger } from '../log/logger';
import { errorText } from '../../shared/error-text';
import { clipCodeUnits } from '../../shared/clip-text';
import { createPr, labelPr, prsForBranch, prsForRepo, type GhFailure, type GhRunner } from './gh-cli';
import { forgetWorktree } from './worktree-jobs';
import { halfRemoved, hasNoDotGit, isAsSeen, lookThrough, newSince, restOf, type Seen } from './worktree-half';
import {
  deleteRest,
  findLinks,
  isLink,
  linksOutForLog,
  missingWithLinks,
  namesInWords,
  notRemovedWords,
  removeEmptyFolder,
  removeWorktreeFolder,
  StillDeleting,
} from './worktree-links';
import { RepoGitQueue } from './repo-git-queue';
import { OneMoreRead } from './one-more-read';

/**
 * A read that feeds the card gets this long; the card shows nothing past it.
 *
 * EVERY call in `readStats` that can hang has it, and there is none for all of them
 * together (issue 2376): the next read of the project waits for this one, so it has
 * to end, and on a computer where each git takes seconds it has to be let finish.
 */
export const STATS_BUDGET_MS = 8_000;
/** How long a project's default base is reused before it is asked again. */
const BASE_TTL_MS = 60_000;
/** How many worktrees the clean-up list checks at once (#1666). */
const CLEANUP_PARALLEL = 4;
/** The card's PR labels (issue 1667) get this long, all `gh` calls together; past it, no labels. */
export const PR_LABEL_BUDGET_MS = 10_000;
/** A project's PR labels are reused this long: coming back to the window often asks `gh` once a minute at most. */
export const PR_LABEL_TTL_MS = 60_000;
/** When the repo's list hit its limit, at most this many branches are asked about one by one. */
const PR_LABEL_SINGLES = 8;

export interface FinishGit {
  worktreeList(folder: string, budgetMs?: number): Promise<WorktreeInfo[] | null>;
  root(folder: string, budgetMs?: number): Promise<string | null>;
  commonDir(folder: string, budgetMs?: number): Promise<string | null>;
  branches(folder: string, budgetMs?: number, setting?: string): Promise<ProjectBranches | null>;
  status(
    folder: string,
    budgetMs?: number,
    withStats?: boolean,
    limitMs?: number
  ): Promise<{ branch?: string; files: ReadonlyArray<{ path: string }>; unreadable?: string }>;
  aheadBehind(folder: string, base: unknown, budgetMs?: number): Promise<{ ahead: number; behind: number } | null>;
  lineStats(folder: string, base: unknown, budgetMs?: number): Promise<{ added: number; removed: number } | null>;
  upstreams(
    folder: string,
    budgetMs?: number
  ): Promise<Map<string, { upstream: 'none' | 'gone' | 'set'; ahead: number }> | null>;
  mergeInProgress(folder: string): Promise<boolean | null>;
  unmergedFiles(folder: string): Promise<string[] | null>;
  mergeRef(
    folder: string,
    ref: unknown,
    opts?: { noFf?: boolean; asNamed?: boolean; checked?: boolean; called?: string; ready?: Ready; branch?: string | null }
  ): Promise<GitWriteResult>;
  /** of a checkout's top folder, which a worktree's is */
  ready(top: string): Ready;
  mergeOverwrites(folder: string, ref: unknown, how?: MergeHow, opts?: { ready?: Ready }): Promise<MergeLosses | null>;
  holdCommitted(folder: string, names: readonly string[]): Promise<Map<string, boolean> | null>;
  mergeAbort(folder: string): Promise<GitWriteResult>;
  remoteNames(folder: string): Promise<string[] | null>;
  countNotOn(folder: string, rev: unknown, base: unknown): Promise<number | null>;
  countLoose(folder: string, rev: unknown): Promise<number | null>;
  renamedFrom(folder: string, branch: string, was: string): Promise<boolean>;
  mergeHooks(top: string): Promise<string[]>;
  /** one remote branch, the base's own (#1723): its remote, and whatever the clone's refspec covers */
  fetchBranch(
    folder: string,
    remote: unknown,
    branch: unknown,
    budgetMs?: number,
    opts?: { background?: boolean }
  ): Promise<GitWriteResult>;
  push(folder: string, opts?: { setUpstream?: boolean }): Promise<GitWriteResult>;
  worktreeRemove(
    repo: string,
    target: string,
    force: boolean,
    stillMs?: number,
    takenOut?: readonly string[]
  ): Promise<GitWriteResult>;
  missingFiles(folder: string): Promise<Array<{ path: string; mode: string; oid: string }> | null>;
  changedInRest(admin: string, folder: string): Promise<string[] | null>;
  changedHidden(folder: string): Promise<string[] | null>;
  worktreePrune(repo: string): Promise<GitWriteResult>;
  deleteBranch(repo: string, branch: unknown): Promise<GitWriteResult>;
  deleteMergedBranch(repo: string, branch: unknown): Promise<GitWriteResult>;
  revParse(folder: string, rev: unknown): Promise<string | null>;
  namedCommit(folder: string, rev: unknown): Promise<{ sha: string; called?: string; on: string | null } | null>;
}

export interface FinishStore {
  listProjects(): ProjectRecord[];
  upsertProject(p: ProjectRecord): boolean;
}

export interface WorktreeFinishDeps {
  git: FinishGit;
  gh: GhRunner;
  store: FinishStore;
  log: Logger;
  /**
   * The name of the branch the work in a worktree belongs on, when that is not the
   * project's base: an item of a PM that works on a branch of its own (issue 2355).
   */
  ownBase?: (folder: string) => string | undefined;
  /**
   * The per-repository queue for git worktree steps (issue 1770): the SAME one
   * `WorktreeJobs` adds through, so a removal here and a build there cannot
   * write `.git/worktrees/` at once. Absent, this finisher makes its own.
   */
  queue?: RepoGitQueue;
}

/** What a worktree is compared with, updated from and sent to. */
type Target = {
  /** the ref, as git has it now; null: there is none, or it could not be told */
  ref: string | null;
  /** the PM's branch it belongs on, whether or not git still has it */
  own?: string;
  /** why there is no `ref` for that one. The project's base never takes its place. */
  not?: 'target-gone' | 'target-unusable' | 'git-failed';
};

const NO_LIST = 'git could not list the branches';
const NO_LOSSES = 'git could not say which files the merge brings';

/** The branch in words: what a menu, a box or a pull request calls it. */
const labelOf = (to: Target): string | null => to.own ?? (to.ref ? baseBranchName(to.ref) : null);

/** An item a PM merges itself (issue 2413): where its work is, and where that goes. */
export interface ItemMerge {
  /** the item's worktree */
  folder: string;
  /** the branch that was made for it: what is left of the work once the worktree is gone */
  branch?: string;
  /** the branch of its PM it belongs on; absent = the project's base */
  own?: string;
  /** the PM's own checkout, by its top folder: the only place this merges in */
  into: string;
  /** the merge policy is a pull request and the user did not ask for this merge, so with a remote nothing is merged here */
  prs: boolean;
}

/**
 * `nothing`: the branch has no commit the other one lacks. `other-branch`: the item's worktree is on
 * `branch` now, and was made for `made`. `branch`: the one that was to be merged, once that is known, and
 * `sha` its commit. `hooks`: the ones a plain `git merge` runs there, and this did not.
 */
export type ItemMergeOutcome = (Merged | { kind: 'other-branch'; made: string }) & { branch?: string; sha?: string; hooks?: string[] };
type Merged = (LocalMergeOutcome | { kind: 'nothing'; base: string }) & { sha?: string };

type Located = {
  project: ProjectRecord;
  repo: string;
  wt: WorktreeInfo;
  all: WorktreeInfo[];
};

/**
 * When a worktree was last worked in (#1666): the newest of its folder and
 * git's own `HEAD` and `index` for it. The folder's time alone does not move
 * when a file deep inside is edited; `index` moves on a staged file or a
 * commit and `HEAD` on a checkout, which is what "worked in" means for a
 * worktree with nothing uncommitted. Null when nothing could be read.
 */
async function lastWorkedIn(folder: string): Promise<number | null> {
  const when = (p: string): Promise<number | null> =>
    fs.promises.stat(p).then(
      (s) => s.mtimeMs,
      () => null
    );
  // a linked worktree's `.git` is a FILE naming git's folder for it; the
  // main checkout's IS that folder (the card asks about it too, issue 1884)
  const dotGit = path.join(folder, '.git');
  const gitDir = (await isDirectory(dotGit))
    ? dotGit
    : await fs.promises.readFile(dotGit, 'utf8').then(
        (text) => {
          const m = /^gitdir:\s*(.+)$/m.exec(text);
          return m ? path.resolve(folder, m[1].trim()) : null;
        },
        () => null
      );
  const times = await Promise.all([
    when(folder),
    ...(gitDir ? [when(path.join(gitDir, 'HEAD')), when(path.join(gitDir, 'index'))] : []),
  ]);
  const known = times.filter((t): t is number => t !== null);
  return known.length > 0 ? Math.max(...known) : null;
}

/** What `asked` says, or `otherwise` when it says nothing in the time a read for the card gets. */
function inTime<T>(asked: Promise<T>, otherwise: T): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(otherwise), STATS_BUDGET_MS);
    asked.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Commits not pushed (issue 1667): ahead of the upstream; never pushed, every
 * commit not on the base; upstream gone (its PR merged and the branch was
 * deleted), unknown, so no mark rather than a wrong one.
 */
export function unpushedOf(
  up: { upstream: 'none' | 'gone' | 'set'; ahead: number } | null,
  aheadOfBase: number | null
): number | null {
  if (!up || up.upstream === 'gone') return null;
  return up.upstream === 'set' ? up.ahead : aheadOfBase;
}

function ghCode(f: GhFailure): 'gh-missing' | 'gh-auth' | 'gh-failed' {
  return f === 'missing' ? 'gh-missing' : f === 'auth' ? 'gh-auth' : 'gh-failed';
}

const refused = <C extends FinishRefusal>(code: C, detail?: string, files?: string[]) => ({
  kind: 'refused' as const,
  code,
  ...(detail ? { detail: clipCodeUnits(detail, 400) } : {}),
  ...(files ? listed(files) : {}),
});

/** There is nothing to update from or to go into, and why. */
const noTarget = (to: Target) =>
  to.not === undefined ? refused('no-base') : refused(to.not, to.not === 'git-failed' ? NO_LIST : to.own);

export class WorktreeFinisher {
  /** worktrees with an action running: a second one on the same folder waits its turn by refusing */
  private readonly busy = new Set<string>();
  private readonly bases = new Map<string, { base: string | null; at: number; setting: string | undefined }>();
  /** each project's last PR read for the card's labels (issue 1667) */
  private readonly prLabels = new Map<string, { at: number; answer: Promise<Omit<ProjectPullRequests, 'projectId'> | null> }>();
  private readonly gitQueue: RepoGitQueue;
  private readonly figures = new OneMoreRead<ProjectStats | null>();

  constructor(private readonly deps: WorktreeFinishDeps) {
    this.gitQueue = deps.queue ?? new RepoGitQueue();
  }

  // ── where each worktree stands ─────────────────────────────────────────────

  /**
   * `↑ahead ↓behind +added −removed` per worktree, for the card. Fail-open to nulls.
   *
   * One read per project at a time (issue 2376): whoever asks during one gets the
   * one after it, which every such caller shares. What they ask about may have
   * changed since the running one looked.
   */
  stats(projectId: unknown): Promise<ProjectStats | null> {
    const project = this.find(projectId);
    if (!project) return Promise.resolve(null);
    return this.figures.ask(project.id, () => asFigures(() => this.readStats(project.id)));
  }

  private async readStats(projectId: string): Promise<ProjectStats | null> {
    const project = this.find(projectId);
    if (!project) return null;
    // (a folder on a dead drive may never say whether it is there)
    const repo = await inTime(repoFolder(project), project.commonDir);
    const list = await this.deps.git.worktreeList(repo, STATS_BUDGET_MS);
    if (!list) return null;
    const projectBase = await this.baseOf(project, repo);
    const remotes = await this.deps.git.remoteNames(repo).catch(() => null);
    const live = list.filter((w) => !w.bare && !w.prunable && isAbsoluteLocal(w.path));
    // not pushed (issue 1667): ONE read for every branch, only in a repo that can push
    const ups =
      projectBase && remotes && remotes.length > 0
        ? await this.deps.git.upstreams(repo, STATS_BUDGET_MS).catch(() => null)
        : null;
    const lists = this.branchLists(repo);
    // several items of one PM go to the same checkout
    const hosts = new Map<string, ReturnType<WorktreeFinisher['mergeHost']>>();
    const hostOf = (to: Target, own: string): ReturnType<WorktreeFinisher['mergeHost']> => {
      const asked = hosts.get(own) ?? this.mergeHost(project, list, to, STATS_BUDGET_MS);
      hosts.set(own, asked);
      return asked;
    };
    const worktrees = await Promise.all(
      live.map(async (w): Promise<WorktreeStats> => {
        const to = (await this.ownTarget(w.path, lists)) ?? { ref: projectBase };
        const base = to.ref;
        const into = to.own === undefined ? {} : { into: to.own };
        const blocked =
          to.own !== undefined && w.branch && remotes?.length === 0 ? await hostOf(to, to.own).catch(() => null) : null;
        // git could not say in time what lies there: that is no reason to call it dirty. The merge asks again
        const unread = blocked && 'code' in blocked && blocked.code === 'target-dirty' && !blocked.files?.length;
        const its = { ...into, ...(blocked && 'code' in blocked && !unread ? { mergeBlocked: blocked.code } : {}) };
        // how long an empty box has stood (issue 1884): three stats, no git
        const touched = inTime(lastWorkedIn(w.path).catch(() => null), null);
        if (!base) {
          return { path: w.path, base: null, ...its, ahead: null, behind: null, added: null, removed: null, lastTouched: await touched };
        }
        const [ab, lines, lastTouched] = await Promise.all([
          this.deps.git.aheadBehind(w.path, base, STATS_BUDGET_MS).catch(() => null),
          this.deps.git.lineStats(w.path, base, STATS_BUDGET_MS).catch(() => null),
          touched,
        ]);
        const up = w.branch && ups ? (ups.get(w.branch) ?? null) : null;
        return {
          path: w.path,
          base,
          ...its,
          ahead: ab?.ahead ?? null,
          behind: ab?.behind ?? null,
          added: lines?.added ?? null,
          removed: lines?.removed ?? null,
          lastTouched,
          unpushed: unpushedOf(up, ab?.ahead ?? null),
        };
      })
    );
    return { projectId: project.id, hasRemote: remotes === null ? null : remotes.length > 0, base: projectBase, worktrees };
  }

  // ── each worktree's pull request, for the card's label (issue 1667) ────────

  /**
   * The PR for each worktree's branch: ONE `gh pr list` per repository,
   * matched to the branches here. Its own call, never part of `stats`, so a
   * slow `gh` holds nothing back; time-boxed, and null (no labels at all) when
   * `gh` is missing, signed out, slow or failing, or the repo has no remote.
   * An answer is reused for a minute so coming back to the window often asks
   * GitHub at most once a minute; a finish action drops it.
   */
  async pullRequests(projectId: unknown): Promise<ProjectPullRequests | null> {
    const project = this.find(projectId);
    if (!project) return null;
    const hit = this.prLabels.get(project.id);
    const fresh = hit && Date.now() - hit.at < PR_LABEL_TTL_MS ? hit : null;
    const answer = fresh?.answer ?? this.readPrLabels(project).catch(() => null);
    if (!fresh) this.prLabels.set(project.id, { at: Date.now(), answer });
    const said = await answer;
    return said ? { projectId: project.id, ...said } : null;
  }

  private async readPrLabels(project: ProjectRecord): Promise<Omit<ProjectPullRequests, 'projectId'> | null> {
    const deadline = Date.now() + PR_LABEL_BUDGET_MS;
    const left = (): number => Math.max(1, deadline - Date.now());
    const repo = await repoFolder(project);
    const remotes = await this.deps.git.remoteNames(repo).catch(() => null);
    if (!remotes || remotes.length === 0) return null;
    const list = await this.deps.git.worktreeList(repo, STATS_BUDGET_MS);
    if (!list) return null;
    const base = await this.baseOf(project, repo);
    // the base's own checkout (main on the primary) is where PRs go, not one
    const into = base ? prTarget(base, remotes) : null;
    // each branch and the commit it is at (a worktree's HEAD is its branch's tip)
    const tips = new Map<string, string | null>();
    for (const w of list) {
      if (w.bare || w.prunable || !isAbsoluteLocal(w.path) || !w.branch || w.branch === into) continue;
      tips.set(w.branch, w.head);
    }
    if (tips.size === 0) return { branches: Object.create(null) as ProjectPullRequests['branches'] };
    const found = await prsForRepo(this.deps.gh, repo, left());
    if ('failure' in found) return null;
    // no prototype: a branch may legally be called `__proto__`
    const out = Object.create(null) as ProjectPullRequests['branches'];
    const say = (b: string, pr: PullRequestInfo | null | undefined): void => {
      if (pr !== undefined) out[b] = pr;
    };
    const older: string[] = [];
    for (const [b, tip] of tips) {
      const prs = found.byBranch.get(b);
      if (prs && prs.length > 0) say(b, labelPr(prs, tip));
      // only a fork's PR by this name: not ours, and "no PR" could be wrong
      else if (found.forked.has(b)) continue;
      // the list hit its limit: no PR in it may still mean an older one
      else if (found.full) older.push(b);
      else say(b, null);
    }
    // past the limit, the dialog's own per-branch lookup; any it cannot
    // answer in time stay unlisted, and get no label
    await Promise.all(
      older.slice(0, PR_LABEL_SINGLES).map(async (b) => {
        const one = await prsForBranch(this.deps.gh, repo, b, left()).catch(() => null);
        if (one && 'prs' in one) say(b, labelPr(one.prs.filter((p) => isPullRequestUrl(p.url)), tips.get(b) ?? null));
      })
    );
    return { branches: out, open: found.open, settled: found.settled };
  }

  // ── update from main ───────────────────────────────────────────────────────

  async update(projectId: unknown, folder: unknown): Promise<UpdateOutcome> {
    return this.exclusive(projectId, folder, async (at): Promise<UpdateOutcome> => {
      const { git, log } = this.deps;
      const { project, repo, wt } = at;
      if (!wt.branch) return refused('detached');
      if (await git.mergeInProgress(wt.path)) {
        return refused('merge-in-progress', undefined, (await git.unmergedFiles(wt.path)) ?? []);
      }
      const dirty = await this.dirtyFiles(wt.path, project);
      if (dirty === null) return refused('git-failed', 'git could not read what is changed in that folder');
      if (dirty.length > 0) return refused('dirty', undefined, dirty);
      const to = await this.targetOf(project, repo, wt.path, true);
      const base = to.ref;
      if (!base) return noTarget(to);
      // bring the remote's base up to date first, when the base is a remote's:
      // THAT remote and THAT branch (#1723), so `upstream/develop` is fetched
      // from upstream, and a single-branch clone's base still moves
      const onRemote = remoteBranchOf(base, (await git.remoteNames(repo)) ?? []);
      if (onRemote) {
        const f = await git.fetchBranch(wt.path, onRemote.remote, onRemote.branch, undefined, { background: false });
        if (!f.ok) return refused('fetch-failed', f.reason);
      }
      // the commit that is checked is the one that is merged, whatever is fetched meanwhile
      const tip = await git.namedCommit(wt.path, base);
      if (!tip) return refused('git-failed', 'git could not say which commit that branch is at');
      const ab = await git.aheadBehind(wt.path, tip.sha);
      if (ab && ab.behind === 0) return { kind: 'up-to-date', base };
      const ready = git.ready(wt.path);
      const losses = await git.mergeOverwrites(wt.path, tip.sha, 'usual', { ready });
      if (!losses) return refused('git-failed', NO_LOSSES);
      if (losses.files.length > 0) return refused('here-overwrites', undefined, losses.files);
      if (losses.hidden.length > 0) return refused('here-hidden', undefined, losses.hidden);
      // A merge that stops stays here, and git's abort deletes what it brought: the user's own file
      // with the same text too, whoever aborts, and whenever. So such a merge is not left behind
      if (losses.stops && losses.same.length > 0) return refused('here-same', undefined, losses.same);
      const kept = await keepCopies(project.commonDir, wt.path, [...losses.same, ...losses.reset]);
      if ('failed' in kept) return refused('not-kept', undefined, kept.failed);
      const m = await git.mergeRef(wt.path, tip.sha, {
        checked: true,
        asNamed: losses.stops === undefined,
        called: tip.called,
        ready,
        branch: tip.on,
      });
      if (m.ok) {
        await dropCopies(kept.dir);
        log.info('worktree updated from its base', { projectId: project.id, commits: ab?.behind ?? null });
        return { kind: 'merged', base, commits: ab?.behind ?? 0 };
      }
      if (await git.mergeInProgress(wt.path)) {
        // git had not said that it would stop
        if (losses.same.length > 0) return (await this.takeBack(wt.path, kept)).refusal ?? refused('here-same', undefined, losses.same);
        // stopped mid-merge: LEFT that way, on purpose, and said so
        await dropCopies(kept.dir);
        const files = (await git.unmergedFiles(wt.path)) ?? [];
        log.info('worktree update stopped on conflicts', { projectId: project.id, files: files.length });
        return { kind: 'conflicts', base, files: files.slice(0, FILES_MAX) };
      }
      return (await this.lost(wt.path, kept)) ?? refused('git-failed', m.reason);
    });
  }

  /** After a merge that did not go through: the user's files as they were, or the refusal that says where the copies are. */
  private async lost(folder: string, kept: Kept): Promise<ReturnType<typeof refused> | null> {
    const files = await putBack(folder, kept, (rels) => this.deps.git.holdCommitted(folder, rels));
    return files.length > 0 ? refused('kept-copy', kept.dir, files) : null;
  }

  /** Undo a merge that stopped. `files`: the ones in conflict, if any; `refusal`: what went wrong on the way back. */
  private async takeBack(folder: string, kept: Kept): Promise<{ files: string[]; refusal: ReturnType<typeof refused> | null }> {
    const { git } = this.deps;
    const files = (await git.unmergedFiles(folder)) ?? [];
    const a = await git.mergeAbort(folder);
    const gone = await this.lost(folder, kept);
    if (gone || a.ok) return { files, refusal: gone };
    return { files, refusal: refused('git-failed', `the merge ${files.length > 0 ? 'stopped on conflicts' : 'failed'} and could not be aborted: ${a.reason ?? ''}`, files) };
  }

  /** "Abort the update": `merge --abort`, only when a merge is stopped there. */
  async abortUpdate(projectId: unknown, folder: unknown): Promise<boolean> {
    const r = await this.exclusive(projectId, folder, async (at) => {
      if (!(await this.deps.git.mergeInProgress(at.wt.path))) return refused('git-failed', 'no update is stopped there');
      const a = await this.deps.git.mergeAbort(at.wt.path);
      return a.ok ? { kind: 'ok' as const } : refused('git-failed', a.reason);
    });
    return r.kind === 'ok';
  }

  // ── push & open pull request ───────────────────────────────────────────────

  async prContext(projectId: unknown, folder: unknown): Promise<PullRequestContext | null> {
    const at = await this.locate(projectId, folder);
    if ('code' in at || !at.wt.branch) return null;
    const { repo, wt, project } = at;
    const to = await this.targetOf(project, repo, wt.path);
    const remotes = (await this.deps.git.remoteNames(repo)) ?? [];
    const hasRemote = remotes.length > 0;
    const ctx: PullRequestContext = {
      branch: wt.branch!,
      base: to.own ?? (to.ref ? prTarget(to.ref, remotes) : null),
      ...(to.not ? { blocked: to.not, ...(to.not === 'git-failed' ? { detail: NO_LIST } : {}) } : {}),
      existing: null,
      hasRemote,
      gh: null,
    };
    if (!hasRemote) return ctx;
    const found = await prsForBranch(this.deps.gh, wt.path, wt.branch!);
    if ('failure' in found) return { ...ctx, gh: ghCode(found.failure), ...(found.detail ? { detail: found.detail } : {}) };
    return { ...ctx, existing: found.prs.find((p) => p.state === 'OPEN') ?? null };
  }

  async openPr(req: PullRequestRequest): Promise<PullRequestOutcome> {
    if (!req || typeof req !== 'object') return refused('bad-request');
    const title = typeof req.title === 'string' ? req.title.replace(/[\r\n]+/g, ' ').trim() : '';
    const body = typeof req.body === 'string' ? req.body : '';
    if (title === '' || title.length > PR_TITLE_MAX || body.length > PR_BODY_MAX) return refused('bad-request');
    return this.exclusive(req.projectId, req.path, async (at): Promise<PullRequestOutcome> => {
      const { git, gh, log } = this.deps;
      const { project, repo, wt } = at;
      if (!wt.branch) return refused('detached');
      const remotes = (await git.remoteNames(repo)) ?? [];
      if (remotes.length === 0) return refused('no-remote');
      const to = await this.targetOf(project, repo, wt.path, true);
      if (!to.ref && !to.own) return refused('no-base');
      // gh first: missing or signed out means nothing is pushed either
      const found = await prsForBranch(gh, wt.path, wt.branch);
      if ('failure' in found) return refused(ghCode(found.failure), found.detail);
      const open = found.prs.find((p) => p.state === 'OPEN');
      // an open one goes where it goes; a new one needs its branch on the remote, before anything is pushed
      const bad = open || to.own === undefined ? null : await this.notOnRemote(wt.path, to, remotes);
      if (bad) return bad;
      const pushed = await git.push(wt.path, { setUpstream: true });
      // an open PR is never doubled: its new commits are pushed to it instead
      if (open) return pushed.ok ? { kind: 'opened', pr: open } : refused('push-failed', pushed.reason);
      if (!pushed.ok) return refused('push-failed', pushed.reason);
      const made = await createPr(gh, wt.path, {
        branch: wt.branch,
        base: to.own ?? prTarget(to.ref!, remotes),
        title,
        body,
        draft: req.draft === true,
      });
      if ('failure' in made) return refused(ghCode(made.failure), made.detail);
      log.info('pull request opened for a worktree', { projectId: project.id, pr: made.pr.number });
      // the card's label should say so on its next read, not a reused "no PR"
      this.prLabels.delete(project.id);
      return { kind: 'opened', pr: made.pr };
    });
  }

  // ── merge into main locally (no remote only) ───────────────────────────────

  async mergeLocal(projectId: unknown, folder: unknown): Promise<LocalMergeOutcome> {
    return this.exclusive(projectId, folder, async (at): Promise<LocalMergeOutcome> => {
      const r = await this.mergeAt(at);
      return r.kind === 'nothing' ? { kind: 'merged', base: r.base } : r;
    });
  }

  /** The same merge, asked for by a PM for one of its items (issue 2413): into the branch its own checkout is on, and nowhere else. */
  async mergeItem(projectId: unknown, item: ItemMerge): Promise<ItemMergeOutcome> {
    const { branch } = item;
    const named = async (at: Located, holds?: string): Promise<ItemMergeOutcome> => {
      const r = await this.mergeAt(at, item, holds);
      // (the merge is done, whatever becomes of this)
      const hooks = r.kind === 'merged' ? await this.deps.git.mergeHooks(item.into).catch(() => []) : [];
      return { ...r, ...(at.wt.branch ? { branch: at.wt.branch } : {}), ...(hooks.length > 0 ? { hooks } : {}) };
    };
    const r = await this.exclusive(projectId, item.folder, async (at): Promise<ItemMergeOutcome> => {
      // somebody switched it to other work, or made another worktree in the same place
      if (branch !== undefined && at.wt.branch && !at.wt.primary && !(await this.stillOn(at, branch))) {
        return { kind: 'other-branch', made: branch, branch: at.wt.branch };
      }
      // a folder deleted by hand is one git still lists: nothing can lie in it, and its branch is there
      return named((await isDirectory(at.wt.path)) ? at : { ...at, wt: { ...at.wt, path: '' } });
    });
    if (r.kind !== 'refused' || r.code !== 'no-worktree' || branch === undefined) return r;
    // The worktree was removed. Its branch is still the work; and somebody may have it checked out elsewhere.
    return this.exclusive(projectId, item.into, async (at): Promise<ItemMergeOutcome> => {
      if (!(await this.deps.git.revParse(at.repo, `refs/heads/${branch}`))) return refused('no-worktree');
      const out = at.all.find((w) => !w.bare && !w.prunable && w.branch === branch);
      // (`primary` would say that the item was worked on in the main folder)
      return named({ ...at, wt: { ...(out ?? at.wt), path: out?.path ?? '', primary: false, branch } }, pathKey(at.wt.path));
    });
  }

  /** Is this worktree on the branch it was made for: by that name, or by the one the branch was given there? */
  private async stillOn({ repo, wt }: Located, made: string): Promise<boolean> {
    if (wt.branch === made || (await this.inOtherLetters([wt], made))) return true;
    const { git } = this.deps;
    return !(await git.revParse(repo, `refs/heads/${made}`)) && (await git.renamedFrom(repo, wt.branch!, made));
  }

  /** `item`: a PM asked. `holds`: the checkout this caller has in hand already. */
  private async mergeAt(at: Located, item?: ItemMerge, holds?: string): Promise<Merged> {
    const { git } = this.deps;
    const { project, repo, wt } = at;
    if (wt.primary) return refused('is-primary');
    if (!wt.branch) return refused('detached');
    // decision 1: a PR is the merge. Only a repo with nowhere to push merges here.
    const remotes = await git.remoteNames(repo);
    if (remotes === null) return refused('git-failed', 'git could not list the remotes');
    if (remotes.length > 0 && (!item || item.prs)) return refused('has-remote');
    const to = item
      ? await this.targetFor(item.own, project, repo, true)
      : await this.targetOf(project, repo, wt.path, true);
    if (!to.ref) return noTarget(to);
    const target = to.own ?? prTarget(to.ref, remotes);
    // a PM merges in its own checkout, whichever that is
    const all = item ? at.all.filter((w) => pathKey(w.path) === pathKey(item.into)) : at.all;
    const primary = all.find((w) => (w.primary || item) && !w.bare);
    if (to.own === undefined && (!primary || primary.branch !== target)) return refused('primary-not-on-base', target);
    const host = to.own === undefined ? { at: primary! } : await this.mergeHost(project, all, to, undefined, item !== undefined);
    if ('code' in host) return refused(host.code, target, host.files);
    // the merge happens in ANOTHER checkout: hold it too, so a second
    // local merge (from another worktree) cannot race on its index
    const hostKey = pathKey(host.at.path);
    if (hostKey === holds) return this.mergeInto(project, wt, host.at, target, to.own !== undefined, item !== undefined);
    if (this.busy.has(hostKey)) return refused('busy');
    this.busy.add(hostKey);
    try {
      return await this.mergeInto(project, wt, host.at, target, to.own !== undefined, item !== undefined);
    } finally {
      this.busy.delete(hostKey);
    }
  }

  /**
   * The checkout a local merge into a PM's own branch happens in (issue 2355): git has
   * a branch checked out in one place, and that is mostly the PM's worktree. Only one
   * with nothing of anybody's lying in it, or why not.
   */
  private async mergeHost(
    project: ProjectRecord,
    all: readonly WorktreeInfo[],
    to: Target,
    limitMs?: number,
    forItem = false
  ): Promise<{ at: WorktreeInfo } | { code: FinishRefusal; files?: string[] }> {
    if (to.not) return { code: to.not };
    const out = all.filter((w) => !w.bare && !w.prunable && w.branch);
    const at = out.find((w) => w.branch === to.own) ?? (await this.inOtherLetters(out, to.own!));
    if (!at) return { code: 'target-not-out' };
    // first: the files of a stopped merge read as changed ones
    if ((await this.deps.git.mergeInProgress(at.path)) !== false) return { code: 'target-merging' };
    // for a PM's own merge, `mergeInto` looks at the files git was told not to look at, as it does in the main folder
    const dirty = await (forItem ? this.dirtyFiles(at.path, project, limitMs) : this.lostFiles(at.path, project, limitMs));
    if (dirty === null || dirty.length > 0) return { code: 'target-dirty', files: dirty ?? [] };
    return { at };
  }

  /** The checkout that is on this branch and spells it another way (`git checkout RELEASE`, on Windows and macOS). */
  private async inOtherLetters(out: readonly WorktreeInfo[], own: string): Promise<WorktreeInfo | undefined> {
    const near = out.find((w) => w.branch?.toLowerCase() === own.toLowerCase());
    if (!near) return undefined;
    const has = await this.deps.git.branches(near.path, STATS_BUDGET_MS).catch(() => null);
    return has && spelledAs(near.branch!, has.local, process.platform) === own ? near : undefined;
  }

  /**
   * The local merge itself, with the checkout it happens in held (see `mergeAt`).
   * `wt.path` is '' for a branch that is checked out nowhere. `tell`: say when there is nothing to merge.
   */
  private async mergeInto(
    project: ProjectRecord,
    wt: WorktreeInfo,
    host: WorktreeInfo,
    target: string,
    own: boolean,
    tell: boolean
  ): Promise<Merged> {
    const { git, log } = this.deps;
    if (!wt.branch) return refused('detached');
    const dirtyHere = wt.path === '' ? [] : await this.dirtyFiles(wt.path, project);
    if (dirtyHere === null || dirtyHere.length > 0) return refused('dirty', undefined, dirtyHere ?? []);
    // (`mergeHost` has looked at a PM's folder)
    if (!own) {
      // one the user stopped there is not ours to take back below, and need not show as a change
      if ((await git.mergeInProgress(host.path)) !== false) return refused('target-merging', target);
      const dirtyThere = await this.dirtyFiles(host.path);
      if (dirtyThere === null || dirtyThere.length > 0) return refused('primary-dirty', undefined, dirtyThere ?? []);
    }
    // the commit that is checked is the one that is merged, whatever the branch gets meanwhile
    const tip = await git.namedCommit(host.path, `refs/heads/${wt.branch}`);
    if (!tip) return refused('git-failed', 'git could not say which commit the branch is at');
    const { sha } = tip;
    if (tell && (await git.countNotOn(host.path, sha, 'HEAD')) === 0) return { kind: 'nothing', base: target, sha };
    const ready = git.ready(host.path);
    const losses = await git.mergeOverwrites(host.path, sha, 'named', { ready });
    if (!losses) return refused('git-failed', NO_LOSSES);
    if (losses.files.length > 0) return refused(own ? 'target-overwrites' : 'primary-overwrites', target, losses.files);
    // (the menu has words of its own for a PM's folder)
    if (losses.hidden.length > 0) return refused(own && !tell ? 'target-dirty' : 'primary-hidden', target, losses.hidden);
    const kept = await keepCopies(project.commonDir, host.path, [...losses.same, ...losses.reset]);
    if ('failed' in kept) return refused('not-kept', undefined, kept.failed);
    const m = await git.mergeRef(host.path, sha, { noFf: true, asNamed: true, called: `branch '${wt.branch}'`, ready, branch: tip.on });
    if (m.ok) {
      await dropCopies(kept.dir);
      log.info('worktree merged into its base locally', { projectId: project.id, strays: losses.strays.length });
      return { kind: 'merged', base: target, ...(losses.strays.length > 0 ? listed(losses.strays) : {}), ...(tell ? { sha } : {}) };
    }
    // that checkout is never left mid-merge: abort, and say which files
    if (await git.mergeInProgress(host.path)) {
      const back = await this.takeBack(host.path, kept);
      // it stops with no conflict too: git could not sign the commit, say
      return back.refusal ?? (back.files.length > 0 ? refused('conflicts', undefined, back.files) : refused('git-failed', m.reason));
    }
    return (await this.lost(host.path, kept)) ?? refused('git-failed', m.reason);
  }

  // ── remove ─────────────────────────────────────────────────────────────────

  async removeCheck(projectId: unknown, folder: unknown): Promise<RemoveCheck | null> {
    const at = await this.locate(projectId, folder);
    if ('code' in at || at.wt.primary) return null;
    const { project, repo, wt } = at;
    const exists = await isDirectory(wt.path);
    const to = await this.targetOf(project, repo, wt.path);
    const base = to.ref;
    const half = exists ? await halfRemoved(project.commonDir, wt.path) : null;
    const [dirty, merged, links, loose] = await Promise.all([
      // git can't be asked in a folder with no `.git`: it would answer for whatever is around it
      exists && !half ? this.lostFiles(wt.path, project) : Promise.resolve([] as string[]),
      this.mergedState(repo, wt, base),
      exists ? this.linksIn(project, wt.path) : Promise.resolve([] as string[]),
      wt.branch ? undefined : this.deps.git.countLoose(repo, wt.head),
    ]);
    return {
      path: wt.path,
      branch: wt.branch,
      dirty,
      unmerged: merged.unmerged,
      mergedPr: merged.mergedPr,
      links,
      base: labelOf(to),
      ...(loose !== undefined ? { loose } : {}),
      ...(half ? { rest: await this.restIn(half, wt.path) } : {}),
    };
  }

  /**
   * What the box showed of each half-removed worktree, the last time it was asked
   * (issue 2184): finishing deletes that and nothing else.
   */
  private readonly shown = new Map<string, { id: string; seen: Seen }>();

  private async restIn(admin: string, folder: string): Promise<WorktreeRest> {
    // looked through FIRST: a file that turns up from here on may be in the box and
    // is asked about again; the other way round it would go without being shown
    const seen = await lookThrough(folder);
    const names = await restOf(folder);
    const own = names.length > 0 ? await this.deps.git.changedInRest(admin, folder).catch(() => null) : [];
    const id = randomUUID();
    this.shown.set(pathKey(folder), { id, seen });
    return {
      names: names.slice(0, FILES_MAX),
      count: names.length,
      own: own && own.slice(0, FILES_MAX),
      ownCount: own?.length ?? 0,
      seen: id,
    };
  }

  /**
   * Every worktree but the main folder, checked the way Remove worktree checks
   * one (#1666). A few at a time: each check is several git calls and one `gh`.
   * A worktree whose check throws is left out of the answer's certainty, not
   * out of the list: it comes back with nulls, and nulls are never "finished".
   */
  async cleanupList(projectId: unknown): Promise<CleanupList | null> {
    const project = this.find(projectId);
    if (!project) return null;
    const repo = await repoFolder(project);
    const list = await this.deps.git.worktreeList(repo);
    if (!list) return null;
    const base = await this.baseOf(project, repo);
    const lists = this.branchLists(repo);
    const mine = list.filter((w) => !w.primary && !w.bare && !w.prunable && isAbsoluteLocal(w.path));
    const worktrees: CleanupWorktree[] = [];
    for (let i = 0; i < mine.length; i += CLEANUP_PARALLEL) {
      const some = await Promise.all(
        mine.slice(i, i + CLEANUP_PARALLEL).map((w) =>
          this.cleanupOne(project, repo, w, base, lists).catch((e: unknown): CleanupWorktree => {
            this.deps.log.warn('clean-up check failed for a worktree', { projectId: project.id, reason: errorText(e) });
            return {
              path: w.path,
              branch: w.branch,
              dirty: null,
              unmerged: null,
              mergedPr: null,
              links: [],
              base: base ? baseBranchName(base) : null,
              detached: !w.branch,
              head: w.head,
              locked: w.locked === true,
              lastTouched: null,
              mergedPrNumber: null,
            };
          })
        )
      );
      worktrees.push(...some);
    }
    return { projectId: project.id, base: base ? baseBranchName(base) : null, worktrees };
  }

  private async cleanupOne(
    project: ProjectRecord,
    repo: string,
    wt: WorktreeInfo,
    projectBase: string | null,
    lists: () => Promise<ProjectBranches | null>
  ): Promise<CleanupWorktree> {
    const to = (await this.ownTarget(wt.path, lists)) ?? { ref: projectBase };
    const base = to.ref;
    const exists = await isDirectory(wt.path);
    const [dirty, merged, links, touched] = await Promise.all([
      // a folder that is gone has nothing uncommitted in it
      exists ? this.lostFiles(wt.path, project) : Promise.resolve([] as string[]),
      this.mergedState(repo, wt, base),
      exists ? this.linksIn(project, wt.path) : Promise.resolve([] as string[]),
      lastWorkedIn(wt.path),
    ]);
    // A detached worktree has no branch to ask about, but the commit it stands
    // on can still be asked: none the base lacks means nothing would be lost.
    let unmerged = merged.unmerged;
    if (!wt.branch && wt.head && base) unmerged = await this.deps.git.countNotOn(repo, wt.head, base);
    return {
      path: wt.path,
      branch: wt.branch,
      dirty,
      unmerged,
      mergedPr: merged.mergedPr,
      links,
      base: labelOf(to),
      detached: !wt.branch,
      head: wt.head,
      locked: wt.locked === true,
      lastTouched: touched,
      mergedPrNumber: merged.number ?? null,
    };
  }

  async remove(req: RemoveRequest): Promise<RemoveOutcome> {
    if (!req || typeof req !== 'object') return refused('bad-request');
    const r = await this.exclusive(req.projectId, req.path, (at) => this.removeAt(at, req), true);
    // the folder of a worktree git has forgotten (a prune in a terminal): not a
    // worktree any more, and not touched, but it is there
    if (r.kind === 'refused' && r.code === 'no-worktree' && this.find(req.projectId) && isAbsoluteLocal(req.path)) {
      if ((await isDirectory(req.path)) && (await hasNoDotGit(req.path))) return refused('no-record');
    }
    return r;
  }

  private async removeAt(at: Located, req: RemoveRequest): Promise<RemoveOutcome> {
    const { git, log } = this.deps;
    const { project, repo, wt } = at;
    if (wt.primary) return refused('is-primary');
    // Before anything else, forced or not, and also when its folder is away: a
    // lock is for a drive that is not plugged in. Git refuses too, but only
    // once the links are out and the sessions closed (issue 2166)
    if (wt.locked) return refused('locked', wt.lockReason);
    // decided about one commit, removed only on that commit (#1666)
    if (typeof req.expectHead === 'string' && wt.head !== req.expectHead) return refused('changed');
    const exists = await isDirectory(wt.path);
    const half = exists ? await halfRemoved(project.commonDir, wt.path) : null;
    let seen: Seen = new Map();
    if (half) {
      // the removal that began this had passed the checks, or the user had
      // insisted; what is left is still shown once before it is deleted
      const shown = this.shown.get(pathKey(wt.path));
      if (!shown || shown.id !== req.finish) return refused('half-removed', undefined, await restOf(wt.path));
      seen = shown.seen;
      if (req.dryRun === true) {
        const more = await newSince(wt.path, seen);
        if (more.length > 0) return refused('rest-changed', namesInWords(more));
      }
    } else if (exists) {
      if (await hasNoDotGit(wt.path)) return refused('no-record');
      // a DIFFERENT checkout at that path now (re-made by hand, another repo):
      // git's own answer for the folder must still be this worktree of this repo
      const [top, common] = await Promise.all([git.root(wt.path), git.commonDir(wt.path)]);
      if (
        !top ||
        !common ||
        pathKey(path.normalize(top)) !== pathKey(wt.path) ||
        !(await samePlace(common, project.commonDir))
      ) {
        return refused('other-checkout');
      }
      const dirty = await this.lostFiles(wt.path, project);
      if (dirty === null && !req.force) return refused('git-failed', 'git could not read what is changed in that folder');
      if (dirty && dirty.length > 0 && !req.force) return refused('dirty', undefined, dirty);
    }
    // the window asks this first, before it closes any session (#1638 review)
    if (req.dryRun === true) return { kind: 'ready' as const };
    const base = (await this.targetOf(project, repo, wt.path)).ref;
    const { unmerged } = await this.mergedState(repo, wt, base, false);
    let left: string | undefined;
    // unlink first, then git, then a plain check that nothing is left
    if (exists) {
      let stopped = false;
      let more: string[] = [];
      const gone = await removeWorktreeFolder(wt.path, async (dir, out) => {
        if (half) {
          // as late as it can be: the links are out, and nothing is deleted yet
          more = await newSince(dir, seen, out);
          if (more.length > 0) throw new Error('there is more in it than was shown');
          await deleteRest(dir, isAsSeen(dir, seen));
          // the folder is gone, and git drops its record of that: this one only,
          // where a prune also drops worktrees whose drive is not plugged in
          await this.gitQueue.run(repo, () => git.worktreeRemove(repo, dir, false));
          return;
        }
        const force = req.force === true;
        const missing = force || out.length === 0 ? null : await git.missingFiles(dir);
        const ours = missing ? await missingWithLinks(missing, out) : [];
        // in the repository's turn (issue 1770): a build may be adding beside it
        const r = await this.gitQueue.run(repo, () => git.worktreeRemove(repo, dir, force, undefined, ours));
        stopped = r.stopped !== undefined;
        // (with the folder gone there is nothing left for it to delete)
        if (r.stopped === 'running' && (await isDirectory(dir))) throw new StillDeleting(`${r.reason}, and it may not have stopped yet`);
        // everything in it is gone and only the folder itself was still held
        if (!r.ok && !(await removeEmptyFolder(dir))) throw new Error(r.reason ?? 'git could not remove the worktree');
      }, () => this.stillListed(repo, wt.path));
      if (!gone.removed) {
        log.warn('worktree removal stopped', {
          projectId: project.id,
          reason: gone.reason,
          why: gone.why,
          ...linksOutForLog(gone),
          ...(gone.leftover ? { leftover: gone.leftover } : {}),
        });
        if (gone.why === 'folder-left') {
          // git has dropped it, so the app does too; its branch is left alone
          this.forgetAll(project.id, wt.path, req.path);
          const kept = wt.branch && req.keepBranch === false ? `The branch ${wt.branch} was NOT deleted. ` : '';
          return refused('folder-left', kept + notRemovedWords(gone));
        }
        if (gone.out) return refused('links-out', notRemovedWords(gone));
        if (more.length > 0) return refused('rest-changed', namesInWords(more));
        if (gone.why === 'delete-failed' && (await halfRemoved(project.commonDir, wt.path))) {
          return refused('stopped-half', notRemovedWords(gone));
        }
        if (stopped) return refused('stopped', notRemovedWords(gone));
        return refused(gone.why === 'link-left' ? 'link-left' : 'git-failed', notRemovedWords(gone));
      }
      if (gone.leftover) {
        log.warn('the folder a removed worktree\'s links were set aside in is still there', { folder: gone.leftover });
        left = `The links taken out of it are still in ${gone.leftover}. You can delete that folder.`;
      }
    }
    // re-check git's records: an entry for a folder that is gone is pruned
    let after = await git.worktreeList(repo);
    if (after?.some((w) => pathKey(w.path) === pathKey(wt.path))) {
      // a prune takes admin folders away too: same queue
      await this.gitQueue.run(repo, () => git.worktreePrune(repo));
      after = await git.worktreeList(repo);
    }
    this.shown.delete(pathKey(wt.path));
    const stillListed = !!after?.some((w) => pathKey(w.path) === pathKey(wt.path));
    this.forgetAll(project.id, wt.path, req.path);
    let branchDeleted = false;
    let detail: string | undefined;
    if (wt.branch && req.keepBranch === false) {
      const d = unmerged === 0 ? await git.deleteMergedBranch(repo, wt.branch) : await git.deleteBranch(repo, wt.branch);
      branchDeleted = d.ok;
      if (!d.ok) detail = d.reason;
    }
    if (stillListed) detail = detail ?? 'git still lists the worktree';
    // it comes first: a long text is cut at its end
    if (left) detail = detail ? `${left} (${detail})` : left;
    log.info('worktree removed', { projectId: project.id, branchDeleted, forced: req.force === true });
    return {
      kind: 'removed',
      branchDeleted,
      ...(wt.branch && !branchDeleted ? { branchKept: wt.branch } : {}),
      ...(detail ? { detail: clipCodeUnits(detail, 400) } : {}),
    };
  }

  /** Mark the ones git calls prunable whose folder is there, half-removed: they stay on the card (issue 2184). */
  async markHalfRemoved(projectId: string, list: WorktreeInfo[]): Promise<WorktreeInfo[]> {
    const project = this.find(projectId);
    if (!project) return list;
    return Promise.all(
      list.map(async (w) =>
        w.prunable && !w.primary && isAbsoluteLocal(w.path) && (await halfRemoved(project.commonDir, w.path))
          ? { ...w, halfRemoved: true }
          : w
      )
    );
  }

  /**
   * A worktree removed OUTSIDE the app (#1638).
   *
   * - git marks it **prunable** (its folder is gone): its section leaves the
   *   card, but its records are KEPT, because a folder on an unplugged drive is
   *   prunable too and comes back (#1638 review). One that `markHalfRemoved`
   *   has marked stays: its folder is there, and the card is where it is finished.
   * - git **no longer lists it at all** (`git worktree remove` or `prune` in a
   *   terminal): its app records go as well.
   *
   * `before` is the project as it was BEFORE the list was read: a build that
   * records its worktree while git is being asked is not in it, so it can
   * never be forgotten by a list that was read a moment too early. git's own
   * record is left for git (`prune` is its housekeeping, not ours).
   */
  noticeGone(projectId: string, list: WorktreeInfo[], before?: ProjectRecord): WorktreeInfo[] {
    const project = this.find(projectId);
    if (!project) return list;
    const listed = new Set(list.map((w) => pathKey(w.path)));
    const snap = before ?? project;
    const recorded = [...(snap.made ?? []), ...Object.keys(snap.purposes ?? {})];
    const gone = [...new Set(recorded.map(pathKey))].filter((k) => !listed.has(k));
    if (gone.length > 0) {
      let next = project;
      for (const k of new Set(gone)) next = forgetWorktree(next, k);
      if (JSON.stringify(next) !== JSON.stringify(project)) {
        this.deps.store.upsertProject(next);
        this.deps.log.info('worktree gone outside the app: its records dropped', { projectId, count: gone.length });
      }
    }
    return list.filter((w) => !w.prunable || w.primary || w.halfRemoved);
  }

  // ── shared ─────────────────────────────────────────────────────────────────

  private find(id: unknown): ProjectRecord | undefined {
    return typeof id === 'string' ? this.deps.store.listProjects().find((p) => p.id === id) : undefined;
  }

  private async locate(projectId: unknown, folder: unknown): Promise<Located | { code: FinishRefusal }> {
    const project = this.find(projectId);
    if (!project || !isAbsoluteLocal(folder)) return { code: 'no-worktree' };
    const repo = await repoFolder(project);
    const all = await this.deps.git.worktreeList(repo);
    const wt = all?.find((w) => !w.bare && pathKey(w.path) === pathKey(folder));
    if (!all || !wt) return { code: 'no-worktree' };
    return { project, repo, wt, all };
  }

  /** Does git still have this worktree? A list that could not be read is a yes: only a plain no counts. */
  private async stillListed(repo: string, folder: string): Promise<boolean> {
    const list = await this.deps.git.worktreeList(repo).catch(() => null);
    return !list || list.some((w) => pathKey(w.path) === pathKey(folder));
  }

  /**
   * One action per worktree at a time; refusals and throws come back as values.
   * What is left of a half-removed one (issue 2184) can only be removed
   * (`halfToo`): git, asked in it, answers for whatever repository is around it.
   */
  private exclusive<T extends { kind: string }>(
    projectId: unknown,
    folder: unknown,
    fn: (at: Located) => Promise<T>,
    halfToo = false
  ): Promise<T | ReturnType<typeof refused>> {
    // the user pressed it: nothing it asks git stands in line behind the reads (issue 2376)
    return asUserStep(() => this.exclusiveNow(projectId, folder, fn, halfToo));
  }

  private async exclusiveNow<T extends { kind: string }>(
    projectId: unknown,
    folder: unknown,
    fn: (at: Located) => Promise<T>,
    halfToo: boolean
  ): Promise<T | ReturnType<typeof refused>> {
    const at = await this.locate(projectId, folder);
    if ('code' in at) {
      this.deps.log.warn('worktree action refused: not a worktree of that project');
      return refused(at.code);
    }
    const key = pathKey(at.wt.path);
    if (this.busy.has(key)) return refused('busy');
    this.busy.add(key);
    try {
      if (!halfToo && (await halfRemoved(at.project.commonDir, at.wt.path))) return refused('half-removed');
      return await fn(at);
    } catch (e) {
      this.deps.log.warn('worktree action failed', { error: errorText(e) });
      return refused('git-failed', errorText(e));
    } finally {
      this.busy.delete(key);
    }
  }

  /**
   * The base a project's worktrees are compared with, updated from and PR'd
   * into: the project's own setting as git finds it now (#1709: `develop` is
   * `origin/develop` when origin has it), else the detected default when the
   * setting is unset or names nothing any more. The setting as written only
   * when git could not list the branches at all.
   */
  private async baseOf(project: ProjectRecord, repo: string, fresh = false): Promise<string | null> {
    const setting = project.baseRef;
    const hit = this.bases.get(project.id);
    if (!fresh && hit && hit.setting === setting && Date.now() - hit.at < BASE_TTL_MS) return hit.base;
    const b = await this.deps.git.branches(repo, STATS_BUDGET_MS, setting);
    const base = b ? (b.projectBase ?? b.defaultBase) : (setting ?? null);
    this.bases.set(project.id, { base, at: Date.now(), setting });
    return base;
  }

  /**
   * ...and of this one worktree: the branch of its PM goes first (issue 2355). When git
   * has that one no more, or cannot say, there is NO ref: work that belongs on a
   * release branch does not go into main because its own was renamed.
   */
  private targetOf(project: ProjectRecord, repo: string, folder: string, fresh = false): Promise<Target> {
    return this.targetFor(this.deps.ownBase?.(folder), project, repo, fresh);
  }

  private async targetFor(own: string | undefined, project: ProjectRecord, repo: string, fresh: boolean): Promise<Target> {
    return (await this.namedTarget(own, this.branchLists(repo))) ?? { ref: await this.baseOf(project, repo, fresh) };
  }

  /** Undefined: it goes by the project's base, like every other one. */
  private ownTarget(folder: string, lists: () => Promise<ProjectBranches | null>): Promise<Target | undefined> {
    return this.namedTarget(this.deps.ownBase?.(folder), lists);
  }

  private async namedTarget(own: string | undefined, lists: () => Promise<ProjectBranches | null>): Promise<Target | undefined> {
    if (own === undefined) return undefined;
    if (!isRev(own)) return { ref: null, own, not: 'target-unusable' };
    const has = await lists();
    if (!has) return { ref: null, own, not: 'git-failed' };
    const ref = refOfBranch(own, has);
    return ref ? { ref, own } : { ref: null, own, not: 'target-gone' };
  }

  /** The repository's branches, read once however many worktrees ask, and only when one does. */
  private branchLists(repo: string): () => Promise<ProjectBranches | null> {
    let read: Promise<ProjectBranches | null> | undefined;
    return () => (read ??= this.deps.git.branches(repo, STATS_BUDGET_MS).catch(() => null));
  }

  /** Why no pull request can go into a PM's branch: it has to be on the remote, which is asked. Null: it can. */
  private async notOnRemote(folder: string, to: Target, remotes: readonly string[]): Promise<ReturnType<typeof refused> | null> {
    if (to.not === 'target-unusable' || to.not === 'git-failed') return noTarget(to);
    const known = to.ref ? remoteBranchOf(to.ref, remotes) : null;
    const f = await this.deps.git.fetchBranch(
      folder,
      known?.remote ?? (remotes.includes('origin') ? 'origin' : remotes[0]),
      to.own,
      undefined,
      { background: false }
    );
    if (f.ok) return null;
    // it was there when this clone last looked: git's words say whether it is gone or the remote is not reached
    if (known) return refused('fetch-failed', f.reason);
    return refused(to.not ?? 'target-not-pushed', to.own);
  }

  /** What a removal would lose: files changed and not committed, the ones git was told not to look at too (issue 2184). */
  private async lostFiles(folder: string, project: ProjectRecord, limitMs?: number): Promise<string[] | null> {
    const [open, hidden] = await Promise.all([
      this.dirtyFiles(folder, project, limitMs),
      this.deps.git.changedHidden(folder).catch(() => null),
    ]);
    return open && hidden && [...new Set([...open, ...hidden])];
  }

  /**
   * Files changed and not committed. With a project, its own shared folders
   * are left out when they are still links: git ignores `node_modules/` as a
   * DIRECTORY, so on Linux and macOS the symlink we made shows up untracked,
   * and that is not anyone's work (#1638, Linux CI).
   */
  private async dirtyFiles(folder: string, project?: ProjectRecord, limitMs?: number): Promise<string[] | null> {
    const st = await this.deps.git.status(folder, undefined, false, limitMs).catch(() => null);
    if (!st || st.unreadable) return null;
    const shared = new Set((project?.sharedDirs ?? []).map((r) => r.replace(/\/+$/, '')));
    const out: string[] = [];
    for (const f of st.files) {
      const rel = f.path.replace(/\/+$/, '');
      if (shared.has(rel) && (await isLink(path.join(folder, rel)))) continue;
      out.push(f.path);
    }
    return out.slice(0, FILES_MAX);
  }

  /**
   * Commits on the branch that the base lacks, and whether a merged PR exists
   * for it (a squash merge leaves the commits "not on main" for ever, so the
   * count alone would keep every merged branch).
   */
  private async mergedState(
    repo: string,
    wt: WorktreeInfo,
    base: string | null,
    askGh = true
  ): Promise<{ unmerged: number | null; mergedPr: boolean | null; number?: number }> {
    if (!wt.branch || !base) return { unmerged: null, mergedPr: null };
    const unmerged = await this.deps.git.countNotOn(repo, wt.branch, base);
    if (!askGh) return { unmerged, mergedPr: null };
    const remotes = (await this.deps.git.remoteNames(repo)) ?? [];
    if (remotes.length === 0) return { unmerged, mergedPr: false };
    const cwd = (await isDirectory(wt.path)) && !(await hasNoDotGit(wt.path)) ? wt.path : repo;
    const found = await prsForBranch(this.deps.gh, cwd, wt.branch);
    if ('failure' in found) return { unmerged, mergedPr: null };
    // Only a merged PR whose head IS the branch's tip (#1638 review): a branch
    // name reused after its PR merged, or commits added after the squash, are
    // work no PR carried, and must not default to being deleted.
    const tip = await this.deps.git.revParse(repo, wt.branch);
    const hit = tip ? found.prs.find((p) => p.state === 'MERGED' && p.headSha === tip) : undefined;
    return { unmerged, mergedPr: !!hit, ...(hit ? { number: hit.number } : {}) };
  }

  /** The links that will be unlinked first: the project's shares, and any other near the top. */
  private async linksIn(project: ProjectRecord, folder: string): Promise<string[]> {
    const out: string[] = [];
    for (const rel of project.sharedDirs ?? []) if (await isLink(path.join(folder, rel))) out.push(rel);
    for (const rel of await findLinks(folder, 3)) if (!out.includes(rel)) out.push(rel);
    return out;
  }

  private forgetAll(projectId: string, ...keys: unknown[]): void {
    let p = this.find(projectId);
    if (!p) return;
    for (const k of keys) if (typeof k === 'string') p = forgetWorktree(p, k);
    this.deps.store.upsertProject(p);
  }
}

/**
 * Do two paths name one folder? Through the OS's own resolution first, so a
 * Windows 8.3 short name (`RUNNER~1`) and git's long spelling still match;
 * by spelling when either cannot be resolved.
 */
async function samePlace(a: string, b: string): Promise<boolean> {
  if (pathKey(a) === pathKey(b)) return true;
  const real = (p: string): Promise<string | null> =>
    new Promise((resolve) => fs.realpath.native(p, (err, r) => resolve(err ? null : r)));
  const [ra, rb] = await Promise.all([real(a), real(b)]);
  return !!ra && !!rb && pathKey(ra) === pathKey(rb);
}

/**
 * The branch a pull request goes into: the base without its remote's name
 * (#1723). `upstream/develop` → `develop`, the longest of the repo's remotes
 * winning as it does for the fetch; `origin/` alone when the remotes could not
 * be listed. Only the BRANCH is ours to say: which GitHub repository the PR
 * opens on is gh's own choice (`gh repo set-default`), as it is in a terminal.
 */
export function prTarget(base: string, remotes: readonly string[]): string {
  return remoteBranchOf(base, remotes)?.branch ?? baseBranchName(base);
}

/** Where a project's git runs from: its primary checkout, else its common dir. */
async function repoFolder(project: ProjectRecord): Promise<string> {
  return (await isDirectory(project.primaryPath)) ? project.primaryPath : project.commonDir;
}


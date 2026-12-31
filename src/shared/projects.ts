// Projects (E42, #1636; step 1 is #1637).
//
// A PROJECT is one git repo, keyed by git's COMMON directory, so the primary
// checkout and every linked worktree belong to the same project. It holds that
// repo's WORKTREES (a branch in a folder; the primary checkout is one of them),
// and each worktree holds the sessions working in it. Plain sessions and groups
// are untouched.
//
// Membership is DERIVED, never stored on a session: a session belongs to a
// project when its folder's common dir is the project's, and to a worktree when
// its folder's toplevel is that worktree's path. That keeps it fail-open (no
// git answer, no membership, and the session renders exactly as it does today)
// and means a session the AI moves into a worktree (#1616) lands under it with
// nothing extra here.

import { clipCodeUnits } from './clip-text';

/** One entry of `git worktree list --porcelain` (main/git/worktree-list.ts). */
export interface WorktreeInfo {
  /**
   * The worktree's folder. The parser keeps git's spelling (forward slashes,
   * also on Windows); `GitService.worktreeList` hands it on in native form.
   */
  path: string;
  /** the first entry git lists: the primary checkout (or the bare repo) */
  primary: boolean;
  /** short branch name, or null when detached or unborn */
  branch: string | null;
  head: string | null;
  detached: boolean;
  bare?: boolean;
  locked?: boolean;
  /** what `git worktree lock --reason` was given, when it was */
  lockReason?: string;
  /** git thinks the folder is gone; `git worktree prune` would drop it */
  prunable?: boolean;
  /**
   * ...but it is there: what is left of a removal that stopped half way (issue
   * 2184). It has no `.git`, so nothing but finishing the removal works on it.
   */
  halfRemoved?: boolean;
}

/** The persisted project record. Persisted shape and wire shape are the same. */
export interface ProjectRecord {
  id: string;
  name: string;
  color: string;
  /** absolute git common dir, native separators (the project's identity) */
  commonDir: string;
  /** the primary checkout's folder when the project was opened */
  primaryPath: string;
  /** worktree paths (pathKey form) the user chose to hide from the card */
  hiddenWorktrees: string[];
  /** where new worktrees start from (#1506); unset = the detected default */
  baseRef?: string;
  /** the folder new worktrees go in (#1506); unset = the app-wide default */
  worktreeRoot?: string;
  /**
   * Worktrees this app made (#1506), in `pathKey` form. They are drawn without
   * the FOUND tag; every other linked worktree was made outside the app.
   */
  made?: string[];
  /** project settings (#1506): files copied from the primary checkout */
  copyFiles?: string[];
  /**
   * Git-ignored folders shared by LINK (a junction on Windows) instead of
   * copied. Opt-in, empty by default: a branch that changes dependencies would
   * disturb every worktree sharing them. Main refuses an entry git does not
   * ignore.
   */
  sharedDirs?: string[];
  /** run in a new worktree after copy and share, before the session starts */
  setupCommand?: string;
  /**
   * What each worktree this app made is for (#1638), keyed like `made`: the
   * new-worktree dialog's "What's it for?". It prefills the pull request title.
   */
  purposes?: Record<string, string>;
  /**
   * The order the user put the worktrees in (issue 1869), `pathKey` form. Kept
   * as it was and not used: they stand in git's order since issue 2257.
   */
  worktreeOrder?: string[];
  /**
   * The cards of the project's PMs, in the order they are listed (issue 2352).
   * Empty: the user closed or changed them all, and none is made for them.
   * Absent: a project from before, until main has looked (`ProjectPms.ensure`).
   * Read it with `shared/project-pms`; `ProjectPms` alone writes it.
   */
  pms?: string[];
  /**
   * The card of the project's one PM, as version 0.9.0 saved it (issue 2254). Not
   * written any more, and kept as it was: `pmsOf` reads it while there is no `pms`.
   */
  pm?: string;
  /**
   * The stage template its last job used before every project had one PM (issue
   * 2260), by name, when that is not the one in Settings. A new job takes it
   * while the project's own rules name none.
   */
  template?: string;
}

// ── Finishing a worktree (E42 step 3, #1638; mockup screen D) ───────────────

/**
 * Where a worktree stands against the project's base (`↑ahead ↓behind` and the
 * lines it changes, committed or not). Every field is null when git could not
 * say; the card then shows nothing rather than a wrong number.
 */
export interface WorktreeStats {
  path: string;
  /** the ref it is compared with, e.g. `origin/main` */
  base: string | null;
  /** the branch it belongs on, when that is its PM's own and not the project's base (issue 2355), also when it is gone */
  into?: string;
  /** no remote: why it cannot be merged into that one now */
  mergeBlocked?: FinishRefusal;
  ahead: number | null;
  behind: number | null;
  added: number | null;
  removed: number | null;
  /**
   * When it was last worked in (ms since 1970), the clean-up list's measure
   * (`CleanupWorktree.lastTouched`): an empty box says how long it has stood
   * (issue 1884). Null when none could be read; absent from an older main.
   */
  lastTouched?: number | null;
  /**
   * Commits on its branch that are not pushed (issue 1667): ahead of its
   * upstream, or, never pushed, ahead of the base. Null when git could not say,
   * the repo has no remote, or the upstream is gone; absent from an older main.
   */
  unpushed?: number | null;
}

/** A project's worktree numbers, and whether the repo can push anywhere (`projects:worktreeStats`). */
export interface ProjectStats {
  projectId: string;
  /** the repo has a remote; null when git could not say. No remote = "Merge into main locally" */
  hasRemote: boolean | null;
  /** the base every worktree is compared with, e.g. `origin/main` */
  base: string | null;
  worktrees: WorktreeStats[];
}

/** What "Update from main" did. The repo is never left half-way without saying so. */
export type UpdateOutcome =
  /** nothing to bring in */
  | { kind: 'up-to-date'; base: string }
  /** the base was merged in */
  | { kind: 'merged'; base: string; commits: number }
  /** git stopped mid-merge: the folder is LEFT that way, these files need resolving */
  | { kind: 'conflicts'; base: string; files: string[] }
  /** nothing was changed; `files` when the reason is files, and `more` how many are not in it */
  | { kind: 'refused'; code: FinishRefusal; detail?: string; files?: string[]; more?: number };

export type FinishRefusal =
  | 'no-worktree'
  | 'dirty'
  | 'no-base'
  | 'merge-in-progress'
  | 'fetch-failed'
  | 'git-failed'
  | 'gh-missing'
  | 'gh-auth'
  | 'gh-failed'
  | 'push-failed'
  | 'has-remote'
  | 'primary-not-on-base'
  | 'primary-dirty'
  /** a merge would write over files git ignores in the main folder (issue 2364) */
  | 'primary-overwrites'
  /** ...or changes files the user changed there and told git not to look at */
  | 'primary-hidden'
  /** the same two for an update, in the worktree itself (issue 2399); a pull and another branch say them too */
  | 'here-overwrites'
  | 'here-hidden'
  /** an update that stops on a conflict, whose abort would delete files git ignores that have the text that comes */
  | 'here-same'
  /** no copy could be made first of files that a merge which fails would cost the user */
  | 'not-kept'
  /** it failed, and they could not be put back; `detail` is the folder with the copies */
  | 'kept-copy'
  /** the branch of the PM it belongs on (issue 2355) is not there any more; `detail` is its name, in all of these */
  | 'target-gone'
  /** ...has a name switchboard cannot give to git */
  | 'target-unusable'
  /** ...is on no remote, so no pull request can go into it */
  | 'target-not-pushed'
  /** ...is checked out nowhere, so there is no folder to merge in (no remote) */
  | 'target-not-out'
  /** ...has changes that are not committed where it is checked out; or a merge would overwrite files git ignores there */
  | 'target-dirty'
  | 'target-overwrites'
  | 'target-merging'
  | 'detached'
  | 'conflicts'
  | 'other-checkout'
  | 'link-left'
  /** it was not removed AND a link in it could not be put back; `detail` says which and where (issue 2166) */
  | 'links-out'
  /** git has dropped the worktree, but its folder could not be deleted; `detail` says what is left and where */
  | 'folder-left'
  /** stopped because nothing was going any more; it still is a worktree, perhaps with files missing (issue 2184) */
  | 'stopped'
  /** the removal ended half way: part of the folder is there, without its `.git` */
  | 'stopped-half'
  /** it is half-removed already, and the user has not been shown what is left (`RemoveRequest.finish`) */
  | 'half-removed'
  /** there is more in it, or something else, than the user was shown; `detail` names it, nothing was deleted */
  | 'rest-changed'
  /** a folder that is no checkout and that git has no record of */
  | 'no-record'
  /** locked in git (`git worktree lock`); `detail` is the reason somebody gave, if any */
  | 'locked'
  | 'is-primary'
  | 'no-remote'
  | 'busy'
  /** the worktree is not on the commit the caller checked (#1666): nothing was removed */
  | 'changed'
  | 'bad-request';

/** A pull request for a worktree's branch, as `gh` reports it. */
export interface PullRequestInfo {
  number: number;
  url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  draft: boolean;
  /** the commit the PR's branch pointed at (gh's `headRefOid`), when gh said */
  headSha?: string;
  /** the branch it goes into, when gh said (issue 2355) */
  into?: string;
}

/**
 * Each worktree branch's pull request, for the card's quiet label (issue 1667,
 * `projects:worktreePrs`). A branch listed with `null` has no PR; a branch not
 * listed is one `gh` could not say about, and gets no label. The whole answer
 * is null when `gh` is missing, signed out, slow or the repo has no remote:
 * the card then shows no label at all.
 */
export interface ProjectPullRequests {
  projectId: string;
  branches: Record<string, PullRequestInfo | null>;
  /**
   * The repository's open pull requests, from the same list, whatever branch or
   * fork they are from (issue 2250). For one whose worktree is gone: nothing in
   * `branches` can say then whether it is still open.
   */
  open?: PullRequestInfo[];
  /**
   * The merged and closed ones of that list (issue 2257). An item that is done
   * has a merged pull request and, as a rule, no worktree any more.
   */
  settled?: PullRequestInfo[];
}

/**
 * Is this an https GitHub pull-request page (`https://github.com/o/r/pull/7`)?
 * `gh` output is untrusted: only a URL of exactly this shape is ever opened
 * from the card. github.com and GitHub Enterprise Cloud (`*.ghe.com`) only.
 */
export function isPullRequestUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 500) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash) return false;
  const host = u.hostname.toLowerCase();
  if (host !== 'github.com' && !/^[a-z0-9-]+\.ghe\.com$/.test(host)) return false;
  return /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]{0,9}$/.test(u.pathname);
}

/** What the Push & open pull request dialog starts from (`projects:prContext`). */
export interface PullRequestContext {
  branch: string;
  /** the branch the PR goes into, e.g. `main` */
  base: string | null;
  /** why no new one can go there, when that is the branch of a PM (issue 2355) */
  blocked?: FinishRefusal;
  /** an open PR that already exists for this branch (shown, never a second one) */
  existing: PullRequestInfo | null;
  /** the repo has a remote to push to */
  hasRemote: boolean;
  /** null when `gh` answered; otherwise why the dialog cannot open one */
  gh: null | 'gh-missing' | 'gh-auth' | 'gh-failed';
  /** gh's own words when it failed */
  detail?: string;
}

export const PR_TITLE_MAX = 256;
export const PR_BODY_MAX = 20_000;

/**
 * The PR title and body the dialog starts with: the worktree's purpose (else
 * its first session's name, else the branch in words), and a body listing its
 * sessions and what each is on (their task labels). The user edits both.
 */
export function prefillPullRequest(opts: {
  purpose?: string;
  branch: string;
  sessions: ReadonlyArray<{ title: string; taskLabel?: string }>;
  sessionsHeading: string;
}): { title: string; body: string } {
  const first = opts.sessions.find((s) => s.title.trim() !== '')?.title.trim();
  const words = opts.branch.replace(/^[^/]*\//, '').replace(/[-_]+/g, ' ').trim();
  const title = clipCodeUnits(opts.purpose?.trim() || first || words || opts.branch, PR_TITLE_MAX);
  const lines = opts.sessions
    .filter((s) => s.title.trim() !== '' || s.taskLabel?.trim())
    .map((s) => {
      const label = s.taskLabel?.trim();
      return label && label !== s.title.trim() ? `- ${s.title.trim()}: ${label}` : `- ${s.title.trim() || label}`;
    });
  const body = lines.length > 0 ? `${opts.sessionsHeading}\n\n${lines.join('\n')}\n` : '';
  return { title, body: clipCodeUnits(body, PR_BODY_MAX) };
}

export interface PullRequestRequest {
  projectId: string;
  path: string;
  title: string;
  body: string;
  draft: boolean;
}

export type PullRequestOutcome =
  | { kind: 'opened'; pr: PullRequestInfo }
  | { kind: 'refused'; code: FinishRefusal; detail?: string };

export type LocalMergeOutcome =
  /** `files`: they are under the old name of a folder that the branch merged into has renamed */
  | { kind: 'merged'; base: string; files?: string[]; more?: number }
  | { kind: 'refused'; code: FinishRefusal; detail?: string; files?: string[]; more?: number };

/** What the Remove worktree dialog shows before anyone confirms (`projects:removeCheck`). */
export interface RemoveCheck {
  path: string;
  branch: string | null;
  /** files changed and not committed; null when status could not be read */
  dirty: string[] | null;
  /** commits on the branch that are not on the base; null when unknown */
  unmerged: number | null;
  /** a merged PR for the branch: true / false, or null when `gh` could not say */
  mergedPr: boolean | null;
  /** linked (shared) folders that will be unlinked first */
  links: string[];
  base: string | null;
  /**
   * Only when no branch is checked out: commits it stands on that no branch,
   * tag or remote has, so they would go with it. Null when git could not say.
   */
  loose?: number | null;
  /** set when an earlier removal stopped half way (issue 2184): what finishing it deletes */
  rest?: WorktreeRest;
}

/** What is still in the folder of a half-removed worktree. */
export interface WorktreeRest {
  /** what is in the folder itself, by name; the first ones when there are many */
  names: string[];
  /** how many there are in all */
  count: number;
  /**
   * files and folders git does not have, or has differently, files first; the first
   * ones when there are many. Null when it could not say
   */
  own: string[] | null;
  /** how many of those there are in all */
  ownCount: number;
  /** names this very look: `RemoveRequest.finish` hands it back */
  seen: string;
}

/**
 * One worktree as "Clean up finished worktrees" lists it (#1666): what the
 * Remove worktree dialog reads, for every worktree of the project at once.
 */
export interface CleanupWorktree extends RemoveCheck {
  /** no branch is checked out; `unmerged` then counts the commit it stands on */
  detached: boolean;
  /** the commit it stood on when it was checked; the removal is refused if it has moved */
  head: string | null;
  /** git has it locked (`git worktree lock`): somebody's deliberate keep, never offered */
  locked: boolean;
  /**
   * When it was last worked in (ms since 1970): the newest of the folder and
   * git's own files for the worktree, which move on a commit, a checkout or a
   * staged file. Null when none could be read.
   */
  lastTouched: number | null;
  /** the merged pull request for the branch's tip, when GitHub named one */
  mergedPrNumber: number | null;
}

/** A project's worktrees, checked for the clean-up list (`projects:cleanupList`). */
export interface CleanupList {
  projectId: string;
  base: string | null;
  /** every worktree but the main folder, in git's order */
  worktrees: CleanupWorktree[];
}

/**
 * Is this worktree finished (#1666)? The window decides, because only it
 * knows which sessions are open.
 *
 * FINISHED = no session open in it, nothing uncommitted, and its work is on
 * the base: a merged pull request for the branch's tip, or no commit the base
 * lacks. Anything git or GitHub could not say counts as NOT finished: a
 * worktree is only offered for removal on a positive answer.
 */
export type CleanupVerdict =
  | { finished: true; why: 'merged-pr' | 'on-base' }
  | { finished: false; why: 'sessions' | 'locked' | 'unreadable' | 'dirty' | 'unmerged' | 'unknown' };

export function cleanupVerdict(w: CleanupWorktree, openSessions: number): CleanupVerdict {
  if (openSessions > 0) return { finished: false, why: 'sessions' };
  if (w.locked) return { finished: false, why: 'locked' };
  if (w.dirty === null) return { finished: false, why: 'unreadable' };
  if (w.dirty.length > 0) return { finished: false, why: 'dirty' };
  if (w.mergedPr === true) return { finished: true, why: 'merged-pr' };
  if (w.unmerged === 0) return { finished: true, why: 'on-base' };
  if (w.unmerged === null) return { finished: false, why: 'unknown' };
  return { finished: false, why: 'unmerged' };
}

export interface RemoveRequest {
  projectId: string;
  path: string;
  /** remove even with uncommitted changes (the user pressed "Remove anyway") */
  force: boolean;
  /** keep the branch (default when it has commits not on the base) */
  keepBranch: boolean;
  /** run every check and stop: the window asks this before closing any session */
  dryRun?: boolean;
  /**
   * The user was shown what is left of a half-removed worktree (`RemoveCheck.rest`)
   * and wants it gone (issue 2184): the `seen` of what they were shown. Without it
   * that is refused as `half-removed`; with more there by now, as `rest-changed`.
   */
  finish?: string;
  /**
   * The commit the caller saw the worktree on (#1666). Given, a worktree that
   * has moved since (a new commit, another branch) is refused as `changed`:
   * the clean-up list decided "finished" about THAT commit, and a branch must
   * not be deleted on an answer about an older one.
   */
  expectHead?: string;
  /**
   * Nobody was asked about any session in there (issue 2147): refused as `busy`
   * when a card other than these, which were just closed, works in it.
   */
  unusedBut?: string[];
}

export type RemoveOutcome =
  /** a dry run found nothing in the way */
  | { kind: 'ready' }
  | { kind: 'removed'; branchDeleted: boolean; branchKept?: string; detail?: string }
  | { kind: 'refused'; code: FinishRefusal; detail?: string; files?: string[] };

/** The branch a worktree belongs on when that is its PM's own (issue 2355); undefined = the project's base. */
export function intoOf(stats: ProjectStats | undefined, folder: string): string | undefined {
  return stats?.worktrees.find((w) => pathKey(w.path) === pathKey(folder))?.into;
}

/** `origin/main` → `main`: the branch name a PR targets and the menu says. */
export function baseBranchName(base: string): string {
  const slash = base.indexOf('/');
  return base.startsWith('origin/') && slash > 0 ? base.slice(slash + 1) : base;
}

/** The longest list a project setting keeps, and the longest entry in it. */
export const PROJECT_LIST_MAX = 32;
export const PROJECT_ENTRY_MAX = 260;
export const SETUP_COMMAND_MAX = 1000;

/**
 * Is `rel` a path INSIDE a checkout, written relative to its root? Copy and
 * share entries are joined onto two folders (the primary checkout and the new
 * worktree), so an absolute path, a drive letter or a `..` segment would reach
 * outside both.
 */
export function isInsideRelative(rel: unknown): rel is string {
  if (typeof rel !== 'string') return false;
  const r = rel.trim();
  if (r === '' || r.length > PROJECT_ENTRY_MAX) return false;
  if (/^[\\/]/.test(r) || /^[A-Za-z]:/.test(r)) return false;
  const parts = r.split(/[\\/]+/).filter((s) => s !== '');
  if (parts.length === 0) return false;
  return parts.every((s) => s !== '..' && s !== '.' && s !== '.git');
}

/** The one spelling of a relative entry: forward slashes, no trailing slash. */
export function cleanRelative(rel: string): string {
  return rel.trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '');
}

/**
 * A branch name as a folder name: every run of other characters becomes one
 * dash. `feat/1629-mcp-keys` → `feat-1629-mcp-keys`.
 */
export function branchSlug(branch: string): string {
  const s = branch
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60);
  return s || 'worktree';
}

/**
 * A branch name offered for what the work is for: lower-case words joined by
 * dashes, short enough to read in the card. The user can change it.
 */
export function suggestBranch(purpose: string): string {
  return purpose
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

/** What the new-worktree dialog sends (`projects:createWorktree`). */
export interface NewWorktreeRequest {
  projectId: string;
  /** the branch the worktree checks out */
  branch: string;
  /** true: make `branch` from `base`; false: check out an existing branch */
  newBranch: boolean;
  /** the ref a new branch starts from; ignored for an existing branch */
  base?: string;
  /** the session's name once the worktree is ready */
  title?: string;
  /** run the project's setup command (copy and share always run) */
  runSetup: boolean;
  /** + PM asked for it (issue 2355): a PM called `title` is added in it, not started, instead of a session */
  for?: 'pm';
  /**
   * Set only by main, for a worktree another session asked for (#1800): the
   * start main is holding for the session this worktree gets. The window's
   * own requests never carry it (`projects:createWorktree` drops it).
   */
  startId?: string;
}

/**
 * A worktree being built in the background (#1506). Main owns these and pushes
 * every change on `projects:jobChanged`; the card draws them under the project.
 *
 * - (`fetching`) → `creating` → `copying` → `linking` → `setup` → `ready`: the
 *   session starts (the window claims the job and starts it). `fetching` only
 *   when the base is a remote's branch (#1709); its `detail` is that base.
 * - `noted`: claimed, but some step was skipped (a warning); the job stays
 *   until its notes are dismissed, so they are seen. Drawn as a "notes" button
 *   on the worktree it is about, not as a card of its own (issue 2175).
 * - `failed`: git could not make the worktree; nothing was left behind.
 * - `setup-failed`: the worktree exists but the setup command failed; the card
 *   offers to start the session anyway, keep the worktree, or discard it.
 */
export type WorktreeJobPhase =
  | 'fetching'
  | 'creating'
  | 'copying'
  | 'linking'
  | 'setup'
  | 'ready'
  | 'failed'
  | 'setup-failed'
  | 'discarding'
  | 'noted'
  | 'done';

export interface WorktreeJob {
  id: string;
  projectId: string;
  branch: string;
  /** the worktree's folder (native separators) */
  path: string;
  /**
   * That folder as git spells it, a `pathKey`, once git has made it: what to
   * match against the project's worktrees. `path` can be an 8.3 short name.
   */
  key?: string;
  /** the session's name when it starts */
  title: string;
  phase: WorktreeJobPhase;
  /** git's words on failure, or the setup command's last line (not translated: quoted) */
  detail?: string;
  /** `failed`, because a discard got rid of all but the folder (issue 2166): `detail` says what is where */
  folderLeft?: true;
  /** `setup-failed`, and a discard stopped half way (issue 2184): only discarding it again makes sense */
  halfRemoved?: true;
  /** fetch / copy / share steps that were skipped (fail-open); the window words them */
  warnings: WorktreeWarning[];
  /** another session asked for this worktree (#1800): passed on to the card that starts in it */
  startId?: string;
  /** it is for a new PM (issue 2355), called `title`: added when this is ready, and not started */
  for?: 'pm';
}

export type WorktreeWarningCode =
  | 'copy-missing'
  | 'copy-failed'
  | 'share-missing'
  | 'share-not-ignored'
  | 'share-exists'
  | 'share-failed'
  /** the base could not be fetched (#1709): built from the copy already here */
  | 'fetch-failed';

export interface WorktreeWarning {
  code: WorktreeWarningCode;
  /** the copy or share entry it is about (for `fetch-failed`, the base) */
  entry: string;
  /** the system's own words, when there are any */
  detail?: string;
}

/** One warning's identity: the same on two worktrees is the same thing to say (issue 2175). */
export function warningKey(w: WorktreeWarning): string {
  return JSON.stringify([w.code, w.entry, w.detail ?? '']);
}

/** Why `projects:configure` left an entry out; the window words it. */
export type ProjectSettingProblemCode =
  | 'base-invalid'
  | 'folder-not-local'
  | 'folder-inside-repo'
  | 'entry-outside'
  | 'share-not-ignored'
  | 'share-unknown'
  | 'setup-too-long'
  | 'not-a-list';

export interface ProjectSettingProblem {
  code: ProjectSettingProblemCode;
  field: 'base' | 'folder' | 'copy' | 'share' | 'setup';
  entry?: string;
}

/** The branches the dialog offers (`projects:branches`). */
export interface ProjectBranches {
  local: string[];
  remote: string[];
  /** what a new worktree starts from when nobody says: origin's default, else main/master, else HEAD's branch */
  defaultBase: string | null;
  /**
   * The project's own "New worktrees start from" (#1709) as a ref that exists
   * now (`develop` comes back as `origin/develop` when origin has it); null when
   * unset or no longer there, and then `defaultBase` applies.
   */
  projectBase?: string | null;
}

/** What `projects:checkout` says about a folder (the busy-folder prompt). */
export interface CheckoutInfo {
  /** the checkout's own folder (git's toplevel) */
  toplevel: string;
  commonDir: string;
  branch: string | null;
  /** files changed and not committed; null when status could not be read */
  dirty: number | null;
}

/** The app-wide project settings (Settings ▸ General ▸ Projects). */
export interface ProjectDefaults {
  /** unset = `defaultRoot` */
  worktreeRoot?: string;
  /** what main uses when nothing is set (read-only, for the settings page) */
  defaultRoot?: string;
}

/** What `projects:inspect` tells the Open project dialog about a folder. */
export interface ProjectInspection {
  commonDir: string;
  primaryPath: string;
  /** the name the dialog offers: the primary checkout's folder name */
  suggestedName: string;
  worktrees: WorktreeInfo[];
  /** already open as this project */
  existingProjectId?: string;
}

/** A project's worktrees as the card draws them (`projects:worktrees`). */
export interface ProjectWorktrees {
  projectId: string;
  /** null when git could not be read: the card says so and still shows sessions */
  worktrees: WorktreeInfo[] | null;
}

/**
 * The one way to compare two paths here: separators unified, trailing
 * separators dropped, lower-cased. Lower-casing is right on Windows and macOS
 * (case-insensitive by default) and costs only a theoretical collision on
 * Linux, which matches what the automatic folder groups already do.
 */
export function pathKey(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/** Is `folder` the worktree at `worktreePath`, or inside it? */
export function isInside(folder: string, worktreePath: string): boolean {
  const f = pathKey(folder);
  const w = pathKey(worktreePath);
  return f === w || f.startsWith(`${w}/`);
}

/**
 * Which worktree a session folder belongs to: the DEEPEST worktree that
 * contains it. Deepest, because a linked worktree may sit inside the primary
 * checkout (`.claude/worktrees/x` is a common shape), and that session belongs
 * to the inner one.
 */
export function worktreeFor(
  folder: string,
  worktrees: ReadonlyArray<{ path: string }>
): string | null {
  let best: string | null = null;
  for (const w of worktrees) {
    if (!isInside(folder, w.path)) continue;
    if (best === null || pathKey(w.path).length > pathKey(best).length) best = w.path;
  }
  return best;
}

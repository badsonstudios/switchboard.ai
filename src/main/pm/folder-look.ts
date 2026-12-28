// What an item's folder holds after a relaunch (issue 2148): its branch, what is
// not committed, what is not on the base branch, and its pull request. Read
// only, and never a guess: what could not be read is said to be unknown.
import type { PullRequestInfo } from '../../shared/projects';

export interface FolderLook {
  branch?: string;
  /** files with changes that are not committed; undefined = git could not say */
  uncommitted?: number;
  /** commits that `base` does not have; undefined = not known */
  ahead?: number;
  base?: string;
  /** the newest pull request of the branch; null = there is none; undefined = not known */
  pr?: PullRequestInfo | null;
}

export interface FolderLookDeps {
  status(folder: string): Promise<{ isRepo: boolean; unreadable?: unknown; branch?: string; files: readonly unknown[] }>;
  /** the branch the work goes into; null = the project has none; undefined = it is not there any more */
  base(folder: string): Promise<string | null | undefined>;
  countNotOn(folder: string, rev: string, base: string): Promise<number | null>;
  prs(folder: string, branch: string): Promise<{ prs: PullRequestInfo[] } | { failure: unknown }>;
}

/** Never rejects. */
export async function lookAtFolder(folder: string, deps: FolderLookDeps): Promise<FolderLook> {
  const status = await deps.status(folder).catch(() => null);
  if (!status?.isRepo || status.unreadable !== undefined) return {};
  const look: FolderLook = { uncommitted: status.files.length };
  const branch = status.branch;
  // on no branch: porcelain says "(detached)"
  if (!branch || branch.startsWith('(')) return look;
  look.branch = branch;
  const base = await deps.base(folder).catch(() => null);
  // the base branch itself has no work of an item's on it, and no pull request
  if (base === null || base === branch || base?.endsWith(`/${branch}`)) return look;
  const [ahead, found] = await Promise.all([
    // counted against no other branch in its place
    base === undefined ? null : deps.countNotOn(folder, 'HEAD', base).catch(() => null),
    deps.prs(folder, branch).catch(() => ({ failure: 'failed' })),
  ]);
  if (ahead !== null) Object.assign(look, { ahead, base });
  if ('prs' in found) look.pr = found.prs[0] ?? null;
  return look;
}

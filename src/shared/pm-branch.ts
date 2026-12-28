// Which branch a PM works on (issue 2355).
//
// A PM works on the branch its folder is on. In the project's MAIN folder that
// decides nothing: new work starts from the project's own base, as it always
// did. In a WORKTREE the branch is the PM's own: its worker sessions start from
// it, and their pull requests go against it.
//
// THE ONE PLACE THAT ANSWERS IT, for main and for the window. Main reads the
// checkout's own files (main/pm/checkout.ts), the window has git's list of the
// project's worktrees; both ask here what that means for the PM.
import { pathKey, worktreeFor, type ProjectRecord, type WorktreeInfo } from './projects';

/** What is known of a git checkout. */
export interface Checkout {
  /** its top folder */
  path: string;
  /** null: it is on no branch; undefined: that could not be read */
  branch: string | null | undefined;
  /** the repository's first checkout, not a linked worktree */
  primary: boolean;
}

export type PmPlace =
  /** the project's main folder */
  | { at: 'main'; branch: string | null | undefined }
  /** a worktree, on a branch of its own */
  | { at: 'own'; branch: string }
  /** a worktree that is on no branch (a commit is checked out there) */
  | { at: 'loose' }
  /** the folder is gone, or could not be read */
  | { at: 'unknown' };

export function pmPlaceOf(checkout: Checkout | undefined, project: Pick<ProjectRecord, 'primaryPath'> | undefined): PmPlace {
  if (!checkout) return { at: 'unknown' };
  // the project's main folder is what the user opened, which a bare repository has as a linked worktree
  const main = checkout.primary || (project !== undefined && pathKey(checkout.path) === pathKey(project.primaryPath));
  if (main) return { at: 'main', branch: checkout.branch };
  if (checkout.branch === undefined) return { at: 'unknown' };
  return checkout.branch === null ? { at: 'loose' } : { at: 'own', branch: checkout.branch };
}

/** The branch the PM starts its worker sessions from; undefined in the main folder, where that is the project's own base. */
export const ownBranchOf = (place: PmPlace): string | undefined => (place.at === 'own' ? place.branch : undefined);

/** The same out of git's list of the project's worktrees, which is what the window has. */
export function pmPlaceIn(
  folder: string,
  project: Pick<ProjectRecord, 'primaryPath'> & { worktrees?: readonly WorktreeInfo[] | null }
): PmPlace {
  const trees = project.worktrees ?? [];
  const path = worktreeFor(folder, trees);
  return pmPlaceOf(trees.find((w) => w.path === path), project);
}

/**
 * The branch behind a PM's name in the Sessions list (issue 2354): the one its
 * folder is on, in the main folder too. Undefined when there is none to show.
 */
export function branchOfPm(...where: Parameters<typeof pmPlaceIn>): string | undefined {
  const place = pmPlaceIn(...where);
  return ('branch' in place ? place.branch : undefined) ?? undefined;
}

/** Where an item's work came from and goes to, written down when its first worker session begins. */
export interface ItemFrom {
  /** what its branch started from, as git was given it ("origin/release"); absent = it was there already */
  base?: string;
  /** the branch its pull request goes against; absent = switchboard does not decide that */
  into?: string;
  /** the PM works in a worktree, on this branch, and the item belongs there */
  own?: string;
}

const BRANCH_MAX = 300;
const oneLine = (v: unknown): string =>
  typeof v === 'string' && v.length <= BRANCH_MAX && !/[\r\n]/.test(v) ? v.trim() : '';

/** The same off disk; undefined when there is nothing in it. */
export function itemFromOf(raw: unknown): ItemFrom | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const base = oneLine(r.base);
  const into = oneLine(r.into);
  const own = oneLine(r.own);
  if (!base && !into && !own) return undefined;
  return { ...(base ? { base } : {}), ...(into ? { into } : {}), ...(own ? { own } : {}) };
}

/** A branch as it is in the saved file; undefined = none. */
export const branchNameOf = (raw: unknown): string | undefined => oneLine(raw) || undefined;

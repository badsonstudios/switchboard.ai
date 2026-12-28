// "A new worktree for a branch…" in + PM (issue 2355): what a branch the user
// names means for a PM that is to work on it. One that is there is checked out as
// it is, one only a remote has is fetched and checked out under its own name, and
// any other is a new one.
import type { NewWorktreeRequest, ProjectBranches, WorktreeInfo } from '../../../shared/projects';
import { branchProblem } from '../components/NewWorktreeDialog';

export type BranchPlan =
  | { kind: 'empty' }
  | { kind: 'chars' }
  /** git checks no branch out in two folders */
  | { kind: 'taken'; branch: string }
  | { kind: 'local'; branch: string }
  | { kind: 'remote'; branch: string; base: string }
  /** `base` '' = from what the main folder is on */
  | { kind: 'fresh'; branch: string; base: string };

/** `origin/work/x` → `work/x`. */
const under = (ref: string): string => ref.slice(ref.indexOf('/') + 1);

export function branchPlan(
  typed: string,
  base: string,
  branches: Pick<ProjectBranches, 'local' | 'remote'>,
  worktrees: readonly Pick<WorktreeInfo, 'branch'>[]
): BranchPlan {
  const said = typed.trim();
  const problem = branchProblem(said);
  if (problem) return problem === 'empty' ? { kind: 'empty' } : { kind: 'chars' };
  // `origin/work/x`, picked or typed, is the branch `work/x`: a local branch by the
  // long name would be one nobody can tell from it
  const branch = !branches.local.includes(said) && branches.remote.includes(said) ? under(said) : said;
  if (worktrees.some((w) => w.branch === branch)) return { kind: 'taken', branch };
  if (branches.local.includes(branch)) return { kind: 'local', branch };
  const ref = [said, `origin/${branch}`].find((r) => branches.remote.includes(r)) ?? branches.remote.find((r) => under(r) === branch);
  return ref ? { kind: 'remote', branch, base: ref } : { kind: 'fresh', branch, base: base.trim() };
}

/** The branches to offer: every one that could be checked out, each once. */
export function branchesToOffer(branches: Pick<ProjectBranches, 'local' | 'remote'>, worktrees: readonly Pick<WorktreeInfo, 'branch'>[]): string[] {
  const out = new Set(worktrees.map((w) => w.branch));
  return [...new Set([...branches.local, ...branches.remote.map(under)])].filter((b) => !out.has(b));
}

/** What the worktree builder is asked for; undefined while the plan is none. */
export function worktreeForPm(plan: BranchPlan, name: string): Omit<NewWorktreeRequest, 'projectId'> | undefined {
  if (plan.kind === 'empty' || plan.kind === 'chars' || plan.kind === 'taken') return undefined;
  return {
    branch: plan.branch,
    newBranch: plan.kind !== 'local',
    ...('base' in plan && plan.base ? { base: plan.base } : {}),
    title: name,
    runSetup: true,
    for: 'pm',
  };
}

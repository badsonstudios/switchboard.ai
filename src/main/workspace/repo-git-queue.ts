// One git worktree step at a time per repository (issue 1701, issue 1770).
//
// GIT IS NOT SAFE TO RUN TWO OF THESE AT ONCE IN ONE REPOSITORY: each
// `git worktree add` reads every linked worktree's admin folder under
// `.git/worktrees/`, and another add's folder can exist before its files do,
// while a remove or a prune takes one away under it. Measured on Linux git
// 2.43 (two adds at once, six such loops running side by side, one failure in
// 480 pairs): `fatal: failed to read .git/worktrees/feat-same/commondir:
// Success`.
//
// So every step that writes `.git/worktrees/` goes through ONE queue per
// repository, shared by everything in main that makes or removes a worktree:
// the builder (`worktree-jobs.ts`: add, and the discard of a failed setup) and
// the finisher (`worktree-finish.ts`: "Remove worktree…" and its prune). A
// second queue would be no queue at all for the steps on the other one.
import { pathKey } from '../../shared/projects';

export class RepoGitQueue {
  /** Per repository (`pathKey` of the folder git runs in), the end of its queue. */
  private readonly tails = new Map<string, Promise<void>>();

  /**
   * Run `step` once every earlier step queued for `repo` has settled. A step
   * that fails or throws does not hold up the next one: the queue waits for it
   * to END, never for it to succeed. Its own result or throw comes back as is.
   */
  run<T>(repo: string, step: () => Promise<T>): Promise<T> {
    const key = pathKey(repo);
    const run = (this.tails.get(key) ?? Promise.resolve()).then(step);
    const tail = run.then(
      () => undefined,
      () => undefined
    );
    this.tails.set(key, tail);
    // forget an idle repository, unless a later step has queued behind this one
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return run;
  }
}

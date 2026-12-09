// The pure half of making a worktree (E42 step 2, #1506): the argv for
// `git worktree add`, and reading the branch list the new-worktree dialog
// offers. `GitService` runs them; nothing here touches a process or a disk.
//
// Why our own `git worktree add` and not the CLI's `--worktree` flag: measured
// in `spike/findings/1506-cli-worktree-flag.md`. In short, the flag always puts
// the worktree inside the repo (`.claude/worktrees`), starts it only from
// `origin/<default>` or HEAD, and creates it only once the session has started,
// so the copy / share / setup steps could not run first.
import path from 'path';
import { isRev } from './git-log';
import { isBranchName } from './git-remote';

/**
 * `git worktree add` for a new branch from `base`, or for an existing branch.
 * null when an argument could become a flag or a range (the same rules every
 * other branch verb here keeps), or the folder is not an absolute local path.
 *
 * `--no-track`: a branch started from `origin/main` would otherwise track
 * `origin/main`, and a later push could be read as a push to main. The branch
 * gets its own upstream when it is first pushed (#1638).
 */
export function worktreeAddArgs(opts: {
  target: string;
  branch: unknown;
  newBranch: boolean;
  base?: unknown;
}): string[] | null {
  if (!isBranchName(opts.branch)) return null;
  if (!isAbsoluteLocal(opts.target)) return null;
  if (!opts.newBranch) return ['worktree', 'add', opts.target, opts.branch];
  if (opts.base !== undefined && !isRev(opts.base)) return null;
  return [
    'worktree',
    'add',
    '--no-track',
    '-b',
    opts.branch,
    opts.target,
    ...(typeof opts.base === 'string' ? [opts.base] : []),
  ];
}

/**
 * Absolute on THIS platform, and not a UNC path: a git run (or a folder made)
 * against `\\host\share` would reach a remote host. `C:\x` is not absolute
 * on Linux, where `path.join` would put it under the working folder (#1506
 * review), so the platform's own answer is required too.
 */
export function isAbsoluteLocal(p: unknown): p is string {
  if (typeof p !== 'string' || p === '' || p.length > 1024) return false;
  if (/^[\\/]{2}/.test(p)) return false;
  return path.isAbsolute(p);
}

/** `for-each-ref --format=%(refname) refs/heads refs/remotes` → names. */
export function parseBranchRefs(out: string): { local: string[]; remote: string[] } {
  const local: string[] = [];
  const remote: string[] = [];
  for (const raw of out.split(/\r?\n/)) {
    const ref = raw.trim();
    if (ref.startsWith('refs/heads/')) local.push(ref.slice('refs/heads/'.length));
    else if (ref.startsWith('refs/remotes/')) {
      const name = ref.slice('refs/remotes/'.length);
      // `origin/HEAD` is a pointer, not a branch anyone works on
      if (!name.endsWith('/HEAD')) remote.push(name);
    }
  }
  return { local, remote };
}

/**
 * What a new worktree starts from when nobody says (the dialog's default):
 * origin's own default branch (what `origin/HEAD` points at, the same base the
 * CLI's `--worktree` uses), else `origin/main` / `origin/master`, else a local
 * `main` / `master`, else whatever HEAD is on. null in an empty repo.
 */
export function pickDefaultBase(
  refs: { local: string[]; remote: string[] },
  originHead: string | null,
  headBranch: string | null
): string | null {
  if (originHead && refs.remote.includes(originHead)) return originHead;
  for (const r of ['origin/main', 'origin/master']) if (refs.remote.includes(r)) return r;
  for (const l of ['main', 'master']) if (refs.local.includes(l)) return l;
  return headBranch;
}

/**
 * The project's own "new worktrees start from" setting (#1709), as a branch
 * that exists now, or null when it names none (unset, or deleted since).
 *
 * A remote branch named in full wins; then `origin/<setting>`, so `develop`
 * means origin's copy, which the build fetches first (a local `develop` is only
 * as new as its last pull); then a local branch of that name. Anything else
 * (a tag, a sha) is not a branch: the caller asks git whether it names a
 * commit. null sends the caller to `pickDefaultBase`, today's order.
 */
export function resolveBaseSetting(refs: { local: string[]; remote: string[] }, setting: unknown): string | null {
  if (typeof setting !== 'string') return null;
  const s = setting.trim();
  if (s === '') return null;
  if (refs.remote.includes(s)) return s;
  if (refs.remote.includes(`origin/${s}`)) return `origin/${s}`;
  if (refs.local.includes(s)) return s;
  return null;
}

/**
 * `origin/develop` → `{ remote: 'origin', branch: 'develop' }` when `origin`
 * is one of the repo's remotes; null for a local branch, a tag or a sha. The
 * longest matching remote wins (a remote may itself contain a slash).
 */
export function remoteBranchOf(base: string, remotes: readonly string[]): { remote: string; branch: string } | null {
  let best: string | null = null;
  for (const r of remotes) {
    if (r !== '' && base.startsWith(`${r}/`) && (!best || r.length > best.length)) best = r;
  }
  if (!best) return null;
  const branch = base.slice(best.length + 1);
  return branch === '' ? null : { remote: best, branch };
}

/**
 * `git diff --shortstat` → lines added and removed (#1638). An empty answer
 * is "no changes", which is 0 and 0, not unknown.
 * ` 3 files changed, 120 insertions(+), 8 deletions(-)`
 */
export function parseShortstat(out: string): { added: number; removed: number } {
  const ins = /(\d+) insertions?\(\+\)/.exec(out);
  const del = /(\d+) deletions?\(-\)/.exec(out);
  return { added: ins ? Number(ins[1]) : 0, removed: del ? Number(del[1]) : 0 };
}

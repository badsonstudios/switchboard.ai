// `GitService.commonDir` and `worktreeList` against a REAL git (E42 step 1,
// #1637): the primary checkout and a linked worktree must answer the same
// common dir (that is the whole project key), paths come back native, and a
// folder outside any repo answers null rather than throwing.
import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { GitService } from './git-service';
import { pathKey } from '../../shared/projects';
import { tempDir } from '../../test-temp-dirs';

const svc = new GitService();
let repo: string;
let linked: string;
let plain: string;

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
};

// ⏱ 120 s, not vitest's 10 s hook default (issue 1917): three real git
// processes, already the fewest that make a linked worktree. It had 30 s until
// issue 1972: it took 31.4 s once in issue 1960's heaviest round, and in six
// timed runs on the dev desktop beside other workers' suites (up to 327 node
// processes) it took 11.1 to 19.9 s. 120 s is the budget of this file's
// slowest test, and about four times the worst measured.
beforeAll(() => {
  const root = tempDir('sb-wtread-');
  repo = path.join(root, 'repo');
  linked = path.join(root, 'repo-wt');
  plain = tempDir('sb-plain-');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/x', linked);
}, 120_000);

describe('GitService worktree reads', () => {
  it('gives the primary checkout and a linked worktree the same common dir', async () => {
    const a = await svc.commonDir(repo);
    const b = await svc.commonDir(linked);
    fs.mkdirSync(path.join(linked, 'src'), { recursive: true });
    const sub = await svc.commonDir(path.join(linked, 'src')); // and from inside it
    expect(a).not.toBeNull();
    expect(pathKey(a!)).toBe(pathKey(b!));
    expect(pathKey(sub!)).toBe(pathKey(a!));
    expect(path.isAbsolute(a!)).toBe(true);
  });

  it('lists both worktrees, primary first, in native path form', async () => {
    const list = await svc.worktreeList(linked);
    expect(list).not.toBeNull();
    // git answers the LONG spelling of a folder; the runner's temp dir is an
    // 8.3 short name (`RUNNER~1`), so compare against the real path
    const real = (p: string): string => pathKey(fs.realpathSync.native(p));
    expect(list!.map((w) => pathKey(w.path))).toEqual([real(repo), real(linked)]);
    expect(list![0]).toMatchObject({ primary: true, branch: 'main' });
    expect(list![1]).toMatchObject({ primary: false, branch: 'feat/x' });
    if (process.platform === 'win32') expect(list![0].path).not.toContain('/');
  });

  // about forty git processes: the 5 s default is for one-call tests
  // ⏱ 120 s, not 30 s (issue 1960). Timed in seven full unit runs on the dev
  // desktop beside other workers' suites (22 to 323 node processes, CPU at 99
  // to 100% for most of the heaviest runs): 6.1 to 16.6 s on the lighter
  // runs, and 31.1, 35.3 and 39.0 s on three of the four heaviest, each past
  // 30 s. 120 s is three times the worst measured.
  it("resolves the project's own base against the branches that exist (#1709)", { timeout: 120_000 }, async () => {
    const r = path.join(tempDir('sb-base-'), 'repo');
    fs.mkdirSync(r);
    git(r, 'init', '-q', '-b', 'main');
    git(r, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
    git(r, 'branch', 'develop');
    git(r, 'branch', 'only-here');
    git(r, 'tag', 'v1');
    // origin's branches as a fetch would leave them, without a network
    git(r, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(r, 'update-ref', 'refs/remotes/origin/develop', 'HEAD');
    const base = async (setting?: string): Promise<string | null | undefined> =>
      (await svc.branches(r, undefined, setting))?.projectBase;
    expect(await base('develop')).toBe('origin/develop');
    expect(await base('origin/develop')).toBe('origin/develop');
    expect(await base('only-here')).toBe('only-here');
    expect(await base('v1')).toBe('v1'); // a tag is not a branch, but names a commit
    expect(await base('deleted-long-ago')).toBeNull();
    expect(await base('origin/deleted')).toBeNull();
    expect(await base('--all')).toBeNull();
    expect(await base(undefined)).toBeNull();
    // the default is the same with or without a setting
    expect((await svc.branches(r, undefined, 'deleted-long-ago'))?.defaultBase).toBe('origin/main');
  });

  it('fetchBranch refuses a remote or branch that could become a flag (#1709)', async () => {
    expect((await svc.fetchBranch(repo, '--upload-pack=x', 'main')).ok).toBe(false);
    expect((await svc.fetchBranch(repo, 'origin', '-x')).ok).toBe(false);
    expect((await svc.fetchBranch(repo, 'origin', 'a..b')).ok).toBe(false);
  });

  it('answers null outside any repo', async () => {
    expect(await svc.commonDir(plain)).toBeNull();
    expect(await svc.worktreeList(plain)).toBeNull();
  });
});

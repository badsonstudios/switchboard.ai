// `GitService.upstreamAhead` (issue 1667): the card's "not pushed" mark,
// against a REAL git and a bare "remote" on disk. No network: it reads the
// branch's upstream as of the last fetch.
import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { GitService } from './git-service';
import { tempDir } from '../../test-temp-dirs';

const svc = new GitService();
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function commit(cwd: string, file: string, msg: string): void {
  fs.writeFileSync(path.join(cwd, file), msg);
  git(cwd, 'add', file);
  git(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', msg);
}

let repo: string;

// ⏱ Real git processes, one setup for the file. It ran out of 60 s for four
// workers in one run of 2026-12-17 (issue 1972), so it now does less: the
// three branches go up in ONE push instead of three; the remote branch is
// deleted on the remote itself, as a merged PR's is, instead of by a second
// push; and the identity rides on each commit instead of two config calls.
// Timed on the dev desktop beside other workers' suites (up to 327 node
// processes), the old hook took 50.7 to 99.5 s in six runs and the version
// with one push 37.5 to 75.9 s. 180 s is the budget git-service.test.ts gives
// every real-git block (issue 1937): over twice the worst measured with one
// push, and this hook now does less than that.
beforeAll(() => {
  const base = tempDir('sb-upstream-');
  const remote = path.join(base, 'remote.git');
  repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  git(base, 'init', '-q', '--bare', '-b', 'main', remote);
  git(repo, 'init', '-q', '-b', 'main');
  commit(repo, 'a.txt', 'init');
  git(repo, 'remote', 'add', 'origin', remote);
  // feat/pushed gets two more commits after this; feat/gone is deleted on the
  // remote (its PR merged) and pruned here
  git(repo, 'branch', 'feat/pushed');
  git(repo, 'branch', 'feat/gone');
  git(repo, 'push', '-q', '-u', 'origin', 'main', 'feat/pushed', 'feat/gone');
  git(repo, 'checkout', '-q', 'feat/pushed');
  commit(repo, 'b.txt', 'one');
  commit(repo, 'c.txt', 'two');
  // never pushed
  git(repo, 'checkout', '-q', '-b', 'feat/local', 'main');
  git(remote, 'update-ref', '-d', 'refs/heads/feat/gone');
  git(repo, 'fetch', '-q', '--prune', 'origin');
  git(repo, 'checkout', '-q', 'main');
}, 180_000);

describe('GitService.upstreams (issue 1667)', { timeout: 30_000 }, () => {
  it('reads every branch in one go: not pushed, never pushed, upstream gone', async () => {
    const all = await svc.upstreams(repo);
    expect(all && Object.fromEntries(all)).toEqual({
      main: { upstream: 'set', ahead: 0 },
      'feat/pushed': { upstream: 'set', ahead: 2 },
      'feat/local': { upstream: 'none', ahead: 0 },
      'feat/gone': { upstream: 'gone', ahead: 0 },
    });
  });

  it('is null where git cannot read a repository', async () => {
    expect(await svc.upstreams(path.join(repo, 'no-such-folder'))).toBeNull();
  });
});

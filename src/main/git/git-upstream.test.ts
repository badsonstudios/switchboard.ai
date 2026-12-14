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
  git(cwd, 'commit', '-q', '-m', msg);
}

let repo: string;

// ⏱ real git processes, one setup for the file: a loaded machine is slow here
beforeAll(() => {
  const base = tempDir('sb-upstream-');
  const remote = path.join(base, 'remote.git');
  repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  git(base, 'init', '-q', '--bare', '-b', 'main', remote);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'user.email', 't@t');
  commit(repo, 'a.txt', 'init');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  // pushed, then two more commits
  git(repo, 'branch', 'feat/pushed');
  git(repo, 'push', '-q', '-u', 'origin', 'feat/pushed');
  git(repo, 'checkout', '-q', 'feat/pushed');
  commit(repo, 'b.txt', 'one');
  commit(repo, 'c.txt', 'two');
  // never pushed
  git(repo, 'checkout', '-q', '-b', 'feat/local', 'main');
  // pushed, then deleted on the remote (its PR merged) and pruned here
  git(repo, 'branch', 'feat/gone', 'main');
  git(repo, 'push', '-q', '-u', 'origin', 'feat/gone');
  git(repo, 'push', '-q', 'origin', '--delete', 'feat/gone');
  git(repo, 'fetch', '-q', '--prune', 'origin');
  git(repo, 'checkout', '-q', 'main');
}, 60_000);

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

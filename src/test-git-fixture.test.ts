// The git fixture copier (issue 1972) that worktree-finish and worktree-jobs
// build their per-test repos with. A copy that still pushed to the template's
// remote, or whose index called clean files changed, would make those suites
// pass or fail for reasons that have nothing to do with the code they test.
import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { tempDir } from './test-temp-dirs';
import { copyGitFixture } from './test-git-fixture';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

let template: string;

// ⏱ real git processes, one a push: the same budget as the files that use this
beforeAll(() => {
  template = tempDir('sb-gitfix-tpl-');
  const remote = path.join(template, 'remote.git');
  const repo = path.join(template, 'repo');
  fs.mkdirSync(repo);
  git(template, 'init', '-q', '--bare', '-b', 'main', remote);
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', 'a.txt');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
}, 60_000);

describe('copyGitFixture', { timeout: 60_000 }, () => {
  it("points the copy's remote at the copy's own bare repo, so a push never reaches the template", () => {
    const copy = copyGitFixture(template, 'sb-gitfix-', ['repo']);
    const repo = path.join(copy, 'repo');
    const url = git(repo, 'remote', 'get-url', 'origin');
    expect(path.resolve(url)).toBe(path.resolve(copy, 'remote.git'));

    const before = git(path.join(template, 'remote.git'), 'rev-parse', 'main');
    fs.writeFileSync(path.join(repo, 'b.txt'), 'two\n');
    git(repo, 'add', 'b.txt');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'two');
    git(repo, 'push', '-q', 'origin', 'main');
    expect(git(path.join(copy, 'remote.git'), 'rev-parse', 'main')).toBe(git(repo, 'rev-parse', 'HEAD'));
    expect(git(path.join(template, 'remote.git'), 'rev-parse', 'main')).toBe(before);
  });

  it('leaves an index that calls the copied files clean, to plumbing that does not refresh', () => {
    const repo = path.join(copyGitFixture(template, 'sb-gitfix-', ['repo']), 'repo');
    // exits 1 if any tracked file reads as changed
    expect(() => git(repo, 'diff-index', '--quiet', 'HEAD', '--')).not.toThrow();
  });
});

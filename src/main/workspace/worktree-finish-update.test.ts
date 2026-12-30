// "Update from main" and the user's own files that git does not have in that worktree (issue 2399),
// against a REAL git. The check is the one a local merge has (`worktree-finish-merge.test.ts`, which
// tries the odd names and settings); here: what is different in an update, which may stay stopped.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { GitService } from '../git/git-service';
import { KEPT_DIR } from '../git/merge-keep';
import { WorktreeFinisher } from './worktree-finish';
import { linkDir } from './worktree-links';
import type { Logger } from '../log/logger';
import { tempDir } from '../../test-temp-dirs';
import { copyGitFixture } from '../../test-git-fixture';
import { checkoutState } from '../../test-git-state';

const gitSvc = new GitService();
const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log };
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();

let template: string;
let base: string;
/** the main folder, on main */
let repo: string;
/** the worktree that is updated */
let item: string;

const put = (dir: string, rel: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const mine = (rel: string, text = 'mine\n'): void => put(item, rel, text);
const text = (rel: string): string => fs.readFileSync(path.join(item, rel), 'utf8');
const commit = (cwd: string, files: Record<string, string>): string => {
  for (const [rel, t] of Object.entries(files)) put(cwd, rel, t);
  git(cwd, 'add', '-f', '--', ...Object.keys(files));
  git(cwd, 'commit', '-q', '-m', 'brings files');
  return git(cwd, 'rev-parse', 'HEAD');
};
const ignore = (...patterns: string[]): void =>
  fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), patterns.map((p) => `${p}\n`).join(''));
const but = (steps: Partial<GitService>): GitService => Object.assign(Object.create(gitSvc) as GitService, steps);
/** a git that has no `merge-tree --write-tree` (before 2.38) */
const oldGit = (): GitService => {
  const old = path.join(base, 'old-git.cjs');
  fs.writeFileSync(
    old,
    `const a = process.argv.slice(2);
     if (a.includes('merge-tree')) { console.error('usage: git merge-tree <base-tree> <branch1> <branch2>'); process.exit(129); }
     const r = require('child_process').spawnSync('git', a, { stdio: 'inherit', windowsHide: true });
     process.exit(r.status ?? 1);`
  );
  return new GitService({ file: process.execPath, prefixArgs: [old] });
};

const finisher = (service: GitService = gitSvc) =>
  new WorktreeFinisher({
    git: service,
    gh: () => Promise.resolve({ ok: true, out: '[]', err: '' }),
    log,
    store: {
      listProjects: () => [
        { id: 'p1', name: 'r', color: '#5e9fe6', commonDir: path.join(repo, '.git'), primaryPath: repo, hiddenWorktrees: [], sharedDirs: [] },
      ],
      upsertProject: () => true,
    },
  });
const update = (service?: GitService) => finisher(service).update('p1', item);

async function refuses(code: string, files: string[], service?: GitService): Promise<void> {
  const before = checkoutState(item);
  expect(await update(service)).toEqual({ kind: 'refused', code, files });
  expect(checkoutState(item)).toEqual(before);
}
const updates = async (service?: GitService): Promise<void> =>
  expect(await update(service)).toMatchObject({ kind: 'merged', base: 'main' });
/** so that the update is a merge and not a fast-forward; `clash`: one that stops */
const diverge = (clash = false): void => void commit(item, clash ? { 'a.txt': 'item\n' } : { 'item.txt': 'x\n' });

beforeAll(() => {
  template = tempDir('sb-wtupd-tpl-');
  const at = path.join(template, 'myrepo');
  fs.mkdirSync(at);
  git(at, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) git(at, 'config', k, v);
  commit(at, { 'a.txt': 'one\n', 'set.json': 'committed\n', 'lib/1.txt': 'first\n', 'lib/2.txt': 'second\n', 'lib/3.txt': 'third\n' });
}, 180_000);

beforeEach(() => {
  base = fs.realpathSync.native(copyGitFixture(template, 'sb-wtupd-', ['myrepo']));
  repo = path.join(base, 'myrepo');
  item = path.join(base, 'item');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/item', item, 'main');
}, 60_000);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// ⏱ 240 s: what the real-git tests of `worktree-finish.test.ts` have, measured there (issue 1972)
describe('Update from main keeps the user’s own files (issue 2399)', { timeout: 240_000 }, () => {
  it.each([
    ['a fast-forward', () => undefined],
    ['a real merge', () => diverge()],
    ['a merge that would stop on a conflict', () => diverge(true)],
  ])('%s: a file git ignores is not written over, and it goes on once that is out of the way', async (what, make) => {
    make();
    ignore('*.cfg');
    mine('local.cfg');
    commit(repo, { 'local.cfg': 'theirs\n', 'a.txt': 'main\n' });
    await refuses('here-overwrites', ['local.cfg']);
    fs.renameSync(path.join(item, 'local.cfg'), path.join(item, 'saved.cfg'));
    if (what.includes('stop')) expect(await update()).toEqual({ kind: 'conflicts', base: 'main', files: ['a.txt'] });
    else await updates();
    expect([text('local.cfg'), text('saved.cfg')]).toEqual(['theirs\n', 'mine\n']);
    expect(fs.existsSync(path.join(repo, '.git', KEPT_DIR))).toBe(false);
  });

  describe('an ignored file with the same text as the one that comes', () => {
    beforeEach(() => {
      ignore('*.cfg');
      mine('same.cfg', 'a\nb\n');
      commit(repo, { 'same.cfg': 'a\nb\n', 'a.txt': 'main\n' });
    });

    it('is no reason to refuse', async () => {
      diverge();
      await updates();
      expect(text('same.cfg')).toBe('a\nb\n');
    });

    // git's abort deletes what the merge brought: in the app, in a terminal, after a restart
    it('is one when the update would stop there, and without the file it stops as ever', async () => {
      diverge(true);
      await refuses('here-same', ['same.cfg']);
      fs.rmSync(path.join(item, 'same.cfg'));
      expect(await update()).toEqual({ kind: 'conflicts', base: 'main', files: ['a.txt'] });
      expect(text('same.cfg')).toBe('a\nb\n');
      // another start of the app: nothing had to be remembered
      expect(await finisher().abortUpdate('p1', item)).toBe(true);
      expect([text('a.txt'), fs.existsSync(path.join(item, 'same.cfg'))]).toEqual(['item\n', false]);
    });

    it('and with a git that cannot say so beforehand, the merge is taken back', async () => {
      diverge(true);
      await refuses('here-same', ['same.cfg'], oldGit());
    });
  });

  describe.each(['--assume-unchanged', '--skip-worktree'])('a file the user changed and hid from git with %s', (flag) => {
    beforeEach(() => {
      git(item, 'update-index', flag, 'set.json');
      mine('set.json');
      diverge(true);
    });

    it('stops an update that changes it too', async () => {
      commit(repo, { 'set.json': 'theirs\n' });
      await refuses('here-hidden', ['set.json']);
    });

    it('stays as it is in one that stops on a conflict, and when that is aborted', async () => {
      commit(repo, { 'a.txt': 'main\n' });
      expect(await update()).toMatchObject({ kind: 'conflicts', files: ['a.txt'] });
      expect(text('set.json')).toBe('mine\n');
      expect(fs.existsSync(path.join(repo, '.git', KEPT_DIR))).toBe(false);
      expect(await finisher().abortUpdate('p1', item)).toBe(true);
      expect(text('set.json')).toBe('mine\n');
    });

    // the reset git does then goes over every file
    it('and in one that git itself refuses', async () => {
      commit(repo, { 'new.txt': 'x\n' });
      const late = but({
        mergeRef: (...a) => {
          mine('new.txt'); // turned up after the check
          return gitSvc.mergeRef(...a);
        },
      });
      expect(await update(late)).toMatchObject({ kind: 'refused', code: 'git-failed' });
      expect([text('set.json'), text('new.txt')]).toEqual(['mine\n', 'mine\n']);
    });
  });

  // Git moves what main added in `lib/` along with the folder, or stops there: both write under the new name
  it.each([undefined, 'true'])('a file in a folder this branch renamed, where git puts what main added under the old name (merge.directoryRenames %s)', async (setting) => {
    git(item, 'mv', 'lib', 'new');
    git(item, 'commit', '-q', '-m', 'renamed');
    commit(repo, { 'lib/local.cfg': 'theirs\n' });
    ignore('new/local.cfg');
    mine('new/local.cfg');
    if (setting) git(repo, 'config', 'merge.directoryRenames', setting);
    await refuses('here-overwrites', ['new/local.cfg']);
    // an older git cannot say so: the file stays under the old name then
    await updates(oldGit());
    expect([text('new/local.cfg'), text('lib/local.cfg')]).toEqual(['mine\n', 'theirs\n']);
  });

  it.each([
    ['pull.twohead', 'ours'],
    ['branch.feat/item.mergeOptions', '-Xsubtree=lib'],
    ['branch.feat/item.mergeOptions', '--no-commit'],
  ])('%s=%s does not change what was looked at', async (key, value) => {
    diverge();
    commit(repo, { 'new.txt': 'x\n' });
    git(repo, 'config', key, value);
    await updates();
    expect(text('new.txt')).toBe('x\n');
    expect(await gitSvc.mergeInProgress(item)).toBe(false);
  });

  it('merges the commit it checked, whatever main gets meanwhile, and calls it what git calls it', async () => {
    diverge();
    ignore('local.cfg');
    mine('local.cfg');
    const checked = commit(repo, { 'new.txt': 'x\n' });
    const late = but({
      mergeOverwrites: async (...a) => {
        const r = await gitSvc.mergeOverwrites(...a);
        commit(repo, { 'local.cfg': 'theirs\n' });
        return r;
      },
    });
    await updates(late);
    expect([text('local.cfg'), git(item, 'rev-parse', 'HEAD^2')]).toEqual(['mine\n', checked]);
    expect(git(item, 'log', '-1', '--format=%B')).toBe("Merge branch 'main' into feat/item");
  });

  it('from a remote: the message names the branch there', async () => {
    const remote = path.join(base, 'remote.git');
    git(base, 'init', '-q', '--bare', '-b', 'main', remote);
    git(repo, 'remote', 'add', 'origin', remote);
    commit(repo, { 'new.txt': 'x\n' });
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    diverge();
    expect(await update()).toEqual({ kind: 'merged', base: 'origin/main', commits: 1 });
    expect(git(item, 'log', '-1', '--format=%B')).toBe("Merge remote-tracking branch 'origin/main' into feat/item");
  });

  it('a submodule that a file takes the place of on main: what is in it is kept', async () => {
    vi.stubEnv('GIT_ALLOW_PROTOCOL', 'file');
    const lib = path.join(base, 'lib');
    git(base, 'clone', '-q', repo, lib);
    git(repo, 'submodule', '--quiet', 'add', lib, 'sub');
    git(repo, 'commit', '-q', '-m', 'a submodule');
    git(item, 'merge', '-q', '--ff-only', 'main');
    git(item, 'submodule', '--quiet', 'update', '--init');
    put(path.resolve(item, git(item, 'rev-parse', '--git-dir')), 'modules/sub/info/exclude', 'local.cfg\n');
    mine('sub/local.cfg');
    git(repo, 'rm', '-q', '-f', 'sub');
    commit(repo, { sub: 'theirs\n' });
    await refuses('here-overwrites', ['sub/local.cfg']);
    fs.rmSync(path.join(item, 'sub', 'local.cfg'));
    await updates();
    expect(text('sub')).toBe('theirs\n');
  });

  it('a subfolder of a worktree is none: neither an update nor a local merge starts from there', async () => {
    mine('deep/x.txt');
    commit(item, { 'deep/x.txt': 'x\n' });
    for (const step of ['update', 'mergeLocal'] as const)
      expect(await finisher()[step]('p1', path.join(item, 'deep'))).toMatchObject({ kind: 'refused', code: 'no-worktree' });
  });

  // (elsewhere the link is a symbolic one, which git would replace: that is refused, `steps-keep.test.ts`)
  it.runIf(process.platform === 'win32')('a folder of the repository that is a junction: git changes the file through it, and so does the update', async () => {
    const elsewhere = path.join(base, 'elsewhere');
    fs.renameSync(path.join(item, 'lib'), elsewhere);
    await linkDir(elsewhere, path.join(item, 'lib'));
    commit(repo, { 'lib/1.txt': 'theirs\n' });
    await updates();
    expect(fs.readFileSync(path.join(elsewhere, '1.txt'), 'utf8')).toBe('theirs\n');
    expect(fs.lstatSync(path.join(item, 'lib')).isSymbolicLink()).toBe(true);
  });

  it('a very long list: 50 names, and how many more there are', async () => {
    ignore('gen/');
    const names = Array.from({ length: 70 }, (_, i) => `gen/${i + 10}.txt`);
    for (const n of names) mine(n);
    commit(repo, Object.fromEntries(names.map((n) => [n, 'theirs\n'])));
    expect(await update()).toEqual({ kind: 'refused', code: 'here-overwrites', files: names.slice(0, 50), more: 20 });
  });
});

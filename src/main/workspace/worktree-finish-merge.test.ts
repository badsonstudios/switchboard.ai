// "Merge into main locally" and the user's own files in the main folder (issue 2364),
// against a REAL git. Git counts a file it ignores as one it may replace, so the merge
// asks first (`GitService.mergeOverwrites`), and a refusal leaves everything as it was.
// The same check for the folder of a PM on a branch of its own: `worktree-finish.test.ts`.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { GitService } from '../git/git-service';
import { WorktreeFinisher } from './worktree-finish';
import { linkDir } from './worktree-links';
import { KEPT_DIR } from '../git/merge-keep';
import type { Logger } from '../log/logger';
import { tempDir } from '../../test-temp-dirs';
import { copyGitFixture } from '../../test-git-fixture';

const gitSvc = new GitService();
const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log };
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

let template: string;
let base: string;
/** the main folder, on main */
let repo: string;
/** the worktree whose branch, `feat/item`, is merged */
let item: string;

const put = (dir: string, rel: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const mine = (rel: string, text = 'mine\n'): void => put(repo, rel, text);
const text = (rel: string): string => fs.readFileSync(path.join(repo, rel), 'utf8');
/** the branch brings these, also where git ignores them */
const brings = (files: Record<string, string>, cwd = item): void => {
  for (const [rel, t] of Object.entries(files)) put(cwd, rel, t);
  git(cwd, 'add', '-f', '--', ...Object.keys(files));
  git(cwd, 'commit', '-q', '-m', 'brings files');
};
const ignore = (...patterns: string[]): void =>
  fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), patterns.map((p) => `${p}\n`).join(''));

/** the real git, with one step of it done in another way */
const but = (steps: Partial<GitService>): GitService => Object.assign(Object.create(gitSvc) as GitService, steps);
/** where copies are kept while a merge runs */
const keptDir = (): string => path.join(repo, '.git', KEPT_DIR);

const merge = (service: GitService = gitSvc) =>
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
  }).mergeLocal('p1', item);

/** every file with its text, what the index has, and where the branch and a merge stand */
function everything(): unknown {
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(path.join(repo, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (rel === '.git') continue;
      if (e.isDirectory()) walk(rel);
      else files[rel] = e.isFile() ? fs.readFileSync(path.join(repo, rel)).toString('base64') : 'link';
    }
  };
  walk('');
  return {
    files,
    index: git(repo, 'ls-files', '-s', '-v'),
    head: git(repo, 'rev-parse', 'HEAD'),
    merging: fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD')),
    copies: fs.existsSync(keptDir()),
  };
}

/** refused with these files, and nothing in the main folder is different */
async function refuses(files: string[], code = 'primary-overwrites'): Promise<void> {
  const before = everything();
  expect(await merge()).toEqual({ kind: 'refused', code, detail: 'main', files });
  expect(everything()).toEqual(before);
}
const merges = async (): Promise<void> => expect(await merge()).toEqual({ kind: 'merged', base: 'main' });

beforeAll(() => {
  template = tempDir('sb-wtmerge-tpl-');
  const at = path.join(template, 'myrepo');
  fs.mkdirSync(at);
  git(at, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) git(at, 'config', k, v);
  // (three files alike enough for git to see a renamed folder)
  brings(
    { 'a.txt': 'one\ntwo\nthree\n', 'set.json': 'committed\n', 'lib/1.txt': 'first\n', 'lib/2.txt': 'second\n', 'lib/3.txt': 'third\n' },
    at
  );
}, 180_000);

beforeEach(() => {
  // git's own spelling: the temp folder has a short name (`RUNNER~1`) on Windows CI
  base = fs.realpathSync.native(copyGitFixture(template, 'sb-wtmerge-', ['myrepo']));
  repo = path.join(base, 'myrepo');
  item = path.join(base, 'item');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/item', item, 'main');
}, 60_000);

afterEach(() => vi.restoreAllMocks());

// ⏱ 240 s: what the real-git tests of `worktree-finish.test.ts` have, measured there (issue 1972)
describe('Merge into main locally keeps the user’s own files (issue 2364)', { timeout: 240_000 }, () => {
  it('a file git ignores is not written over: refused by name, and it goes through once that is out of the way', async () => {
    ignore('local.cfg');
    mine('local.cfg');
    brings({ 'local.cfg': 'theirs\n', 'new.txt': 'x\n' });
    await refuses(['local.cfg']);
    fs.renameSync(path.join(repo, 'local.cfg'), path.join(repo, 'saved.txt'));
    ignore('saved.txt');
    await merges();
    expect([text('local.cfg'), text('saved.txt')]).toEqual(['theirs\n', 'mine\n']);
  });

  // Set to `true` git moves what the item added in `lib/` along with the folder, onto the user's file;
  // left alone it stops there. Now the file stays, which is said (but to one who has set `false`).
  it.each([undefined, 'true', 'conflict', 'false'])('nor one in a folder that main renamed, and the files under the old name are named (merge.directoryRenames %s)', async (setting) => {
    git(repo, 'mv', 'lib', 'new');
    git(repo, 'commit', '-q', '-m', 'renamed');
    brings({ 'lib/local.cfg': 'theirs\n' });
    ignore('new/local.cfg');
    mine('new/local.cfg');
    if (setting) git(repo, 'config', 'merge.directoryRenames', setting);
    expect(await merge()).toEqual({ kind: 'merged', base: 'main', ...(setting === 'false' ? {} : { files: ['lib/local.cfg'] }) });
    expect([text('new/local.cfg'), text('lib/local.cfg')]).toEqual(['mine\n', 'theirs\n']);
  });

  it('nor one in a folder the item renamed', async () => {
    git(item, 'mv', 'lib', 'new');
    git(item, 'commit', '-q', '-m', 'renamed');
    ignore('new/');
    mine('new/2.txt');
    await refuses(['new/2.txt']);
  });

  describe('what only main did since the branch was made is no reason to refuse', () => {
    beforeEach(() => {
      git(repo, 'rm', '-r', '-q', '--cached', 'lib');
      git(repo, 'commit', '-q', '-m', 'lib is made, not kept');
      ignore('lib/');
      mine('lib/1.txt');
    });

    it('a folder it stopped tracking and ignores now, which the branch still has', async () => {
      brings({ 'new.txt': 'x\n' });
      await merges();
      expect([text('lib/1.txt'), text('lib/2.txt')]).toEqual(['mine\n', 'second\n']);
    });

    // git leaves the branch's version of it in the folder, as a conflict
    it('but one the branch changed is', async () => {
      brings({ 'lib/1.txt': 'theirs\n' });
      await refuses(['lib/1.txt']);
    });

    it.each(['--assume-unchanged', '--skip-worktree'])('a file it changed, which the user changed and hid with %s', async (flag) => {
      brings({ 'set.json': 'main\n' }, repo);
      git(repo, 'update-index', flag, 'set.json');
      mine('set.json');
      brings({ 'new.txt': 'x\n' });
      await merges();
      expect(text('set.json')).toBe('mine\n');
    });
  });

  // `merge-tree --write-tree` came with git 2.38
  it('with an older git it refuses more, never less', async () => {
    const old = path.join(base, 'old-git.cjs');
    fs.writeFileSync(
      old,
      `const a = process.argv.slice(2);
       if (a.includes('merge-tree')) { console.error('usage: git merge-tree <base-tree> <branch1> <branch2>'); process.exit(129); }
       const r = require('child_process').spawnSync('git', a, { stdio: 'inherit', windowsHide: true });
       process.exit(r.status ?? 1);`
    );
    const oldGit = new GitService({ file: process.execPath, prefixArgs: [old] });
    ignore('*.cfg', '*~*', 'set.json');
    mine('local.cfg');
    mine('a.txt~HEAD');
    git(repo, 'rm', '-q', '--cached', 'set.json');
    git(repo, 'commit', '-q', '-m', 'not kept');
    git(item, 'rm', '-q', 'a.txt');
    brings({ 'a.txt/in.txt': 'x\n', 'local.cfg': 'theirs\n' });
    mine('set.json');
    const before = everything();
    expect(await merge(oldGit)).toMatchObject({ code: 'primary-overwrites', files: ['a.txt~HEAD', 'local.cfg', 'set.json'] });
    expect(everything()).toEqual(before);
    for (const f of ['local.cfg', 'a.txt~HEAD', 'set.json']) fs.rmSync(path.join(repo, f));
    expect(await merge(oldGit)).toEqual({ kind: 'merged', base: 'main' });
  });

  it('merges the commit it checked, whatever the branch gets meanwhile, and calls it by the branch', async () => {
    ignore('local.cfg');
    mine('local.cfg');
    brings({ 'new.txt': 'x\n' });
    const checked = git(item, 'rev-parse', 'HEAD');
    const late = but({
      mergeOverwrites: async (...a) => {
        const r = await gitSvc.mergeOverwrites(...a);
        brings({ 'local.cfg': 'theirs\n' });
        return r;
      },
    });
    expect(await merge(late)).toEqual({ kind: 'merged', base: 'main' });
    expect([text('local.cfg'), git(repo, 'rev-parse', 'HEAD^2')]).toEqual(['mine\n', checked]);
    expect(git(repo, 'log', '-1', '--format=%B')).toBe("Merge branch 'feat/item'");
  });

  describe('no setting of the repository switches the check off', () => {
    it.each([
      ['core.ignoreCase', 'true'],
      ['core.ignoreCase', 'false'],
      ['core.quotePath', 'true'],
      ['diff.renames', 'copies'],
      ['branch.main.mergeOptions', '--overwrite-ignore'],
    ])('%s=%s', async (key, value) => {
      git(repo, 'config', key, value);
      ignore('*.cfg');
      mine('local.cfg');
      brings({ 'local.cfg': 'theirs\n' });
      await refuses(['local.cfg']);
    });

    it('a file that a global list of excludes names', async () => {
      const list = path.join(base, 'global-excludes');
      fs.writeFileSync(list, 'local.cfg\n');
      git(repo, 'config', 'core.excludesFile', list);
      mine('local.cfg');
      brings({ 'local.cfg': 'theirs\n' });
      await refuses(['local.cfg']);
    });

    it('a new file that git does not ignore, which the settings hide', async () => {
      git(repo, 'config', 'status.showUntrackedFiles', 'no');
      mine('note.txt');
      brings({ 'note.txt': 'theirs\n' });
      const before = everything();
      expect(await merge()).toEqual({ kind: 'refused', code: 'primary-dirty', files: ['note.txt'] });
      expect(everything()).toEqual(before);
    });

    // Both make git merge the item INTO `lib/`, so its `local.cfg` lands on `lib/local.cfg`
    it.each([
      ['pull.twohead', 'subtree'],
      ['branch.main.mergeOptions', '-Xsubtree=lib'],
    ])('%s=%s, which puts files under other names', async (key, value) => {
      // the item's branch holds only what main has in `lib/`
      git(item, 'checkout', '-q', '--orphan', 'alone');
      git(item, 'rm', '-r', '-q', '-f', '.');
      brings({ '1.txt': 'first\n', '2.txt': 'second\n', '3.txt': 'third\n' });
      git(item, 'branch', '-M', 'feat/item');
      git(repo, 'merge', '-q', '-s', 'ours', '--allow-unrelated-histories', '--no-edit', 'feat/item');
      brings({ 'local.cfg': 'theirs\n' });
      ignore('lib/local.cfg');
      mine('lib/local.cfg');
      git(repo, 'config', key, value);
      await merges();
      expect([text('lib/local.cfg'), text('local.cfg')]).toEqual(['mine\n', 'theirs\n']);
    });

    it('--no-commit in the merge options: merged is said of a merge that is there', async () => {
      git(repo, 'config', 'branch.main.mergeOptions', '--no-commit');
      brings({ 'new.txt': 'x\n' });
      await merges();
      expect(git(repo, 'log', '--format=%s', '-1', 'HEAD^2')).toBe('brings files');
      expect(await gitSvc.mergeInProgress(repo)).toBe(false);
    });
  });

  it('names with spaces, other alphabets and brackets are found and said as they are', async () => {
    const names = ['Größe 1.cfg', 'my settings.cfg', 'settings[1].cfg', '設定.cfg'];
    ignore('*.cfg');
    for (const n of names) mine(n);
    brings(Object.fromEntries(names.map((n) => [n, 'theirs\n'])));
    await refuses(names);
  });

  it('a very long list: 50 names, and how many more there are', async () => {
    ignore('gen/');
    const names = Array.from({ length: 230 }, (_, i) => `gen/${String(i).padStart(3, '0')}.txt`);
    for (const n of names) mine(n);
    for (const n of names) put(item, n, 'theirs\n');
    git(item, 'add', '-f', 'gen');
    git(item, 'commit', '-q', '-m', 'many');
    const before = everything();
    expect(await merge()).toEqual({
      kind: 'refused',
      code: 'primary-overwrites',
      detail: 'main',
      files: names.slice(0, 50),
      more: 180,
    });
    expect(everything()).toEqual(before);
  });

  it('a file where the merge wants a folder, and a folder where it wants a file, which is one name', async () => {
    ignore('out', 'dist');
    mine('out');
    for (let i = 0; i < 5; i++) mine(`dist/deep/${i}.js`);
    brings({ 'out/made.txt': 'theirs\n', dist: 'theirs\n' });
    await refuses(['dist', 'out']);
    // one with nothing in it is no loss
    fs.rmSync(path.join(repo, 'out'));
    fs.rmSync(path.join(repo, 'dist'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'dist', 'empty'), { recursive: true });
    await merges();
    expect(text('dist')).toBe('theirs\n');
  });

  it('a link: neither it nor what it leads to', async () => {
    const elsewhere = path.join(base, 'elsewhere');
    put(elsewhere, 'x.txt', 'mine\n');
    ignore('vendor');
    await linkDir(elsewhere, path.join(repo, 'vendor'));
    brings({ 'vendor/x.txt': 'theirs\n' });
    await refuses(['vendor']);
    expect(fs.readFileSync(path.join(elsewhere, 'x.txt'), 'utf8')).toBe('mine\n');
  });

  // (elsewhere the link is a symbolic one, which git would replace: that is refused, `steps-keep.test.ts`)
  it.runIf(process.platform === 'win32')('a folder of the repository that is a junction: git changes the file through it, and so does the merge', async () => {
    const elsewhere = path.join(base, 'elsewhere');
    fs.renameSync(path.join(repo, 'lib'), elsewhere);
    await linkDir(elsewhere, path.join(repo, 'lib'));
    brings({ 'lib/1.txt': 'theirs\n' });
    await merges();
    expect(fs.readFileSync(path.join(elsewhere, '1.txt'), 'utf8')).toBe('theirs\n');
    expect(fs.lstatSync(path.join(repo, 'lib')).isSymbolicLink()).toBe(true);
  });

  // Windows; macOS too, but not each of its disks
  it.runIf(process.platform === 'win32')('a name in other letters, of the file or of its folder', async () => {
    ignore('Local.cfg', 'Config/');
    mine('Local.cfg');
    mine('Config/My.json');
    brings({ 'local.cfg': 'theirs\n', 'config/my.json': 'theirs\n' });
    await refuses(['Config/My.json', 'Local.cfg']);
  });

  it('a file of main itself that only changed its letters is not in the way', async () => {
    git(item, 'mv', 'set.json', 'Set.json');
    git(item, 'commit', '-q', '-m', 'letters');
    await merges();
    expect(git(repo, 'ls-files').split('\n')).toContain('Set.json');
  });

  // Windows keeps the letters a folder was made with, whatever git calls it later
  it.runIf(process.platform === 'win32')('nor one whose folder has other letters on the disk than in git', async () => {
    fs.renameSync(path.join(repo, 'lib'), path.join(repo, 'Lib'));
    git(item, 'mv', 'lib', 'other');
    git(item, 'mv', 'other', 'LIB');
    brings({ 'LIB/1.txt': 'changed\n' });
    await merges();
    expect(git(repo, 'ls-files').split('\n')).toContain('LIB/1.txt');
    expect(text('LIB/1.txt')).toBe('changed\n');
  });

  it('a file nobody may look at is not taken for none', async () => {
    ignore('local.cfg');
    mine('local.cfg');
    brings({ 'local.cfg': 'theirs\n' });
    const real = fs.promises.lstat;
    vi.spyOn(fs.promises, 'lstat').mockImplementation(((p: fs.PathLike, o?: fs.StatOptions) =>
      p === path.join(repo, 'local.cfg')
        ? Promise.reject(Object.assign(new Error('EPERM: not permitted'), { code: 'EPERM' }))
        : real(p, o)));
    expect(await merge()).toMatchObject({ kind: 'refused', code: 'git-failed', detail: 'Error: EPERM: not permitted' });
    expect(text('local.cfg')).toBe('mine\n');
  });

  it('a merge that git cannot commit, with nothing in conflict, is not called one: git\u2019s reason, and all is as it was', async () => {
    brings({ 'new.txt': 'x\n' });
    git(repo, 'config', 'commit.gpgsign', 'true');
    git(repo, 'config', 'gpg.program', 'no-such-gpg');
    const before = everything();
    const r = await merge();
    expect(r).toMatchObject({ kind: 'refused', code: 'git-failed' });
    expect((r as { detail?: string }).detail).toContain('gpg failed to sign');
    expect(everything()).toEqual(before);
  });

  describe('an ignored file with the same text as the one that comes', () => {
    beforeEach(() => {
      ignore('*.cfg');
      mine('same.cfg', 'a\nb\n');
      // the same but for its line ends, which git writes as the settings say
      mine('deep/ends.cfg', 'a\r\nb\r\n');
      brings({ 'same.cfg': 'a\nb\n', 'deep/ends.cfg': 'a\nb\n' });
    }, 60_000);

    it('is no reason to refuse', async () => {
      await merges();
      expect(git(repo, 'ls-files').split('\n')).toEqual(expect.arrayContaining(['deep/ends.cfg', 'same.cfg']));
    });

    // git's abort deletes what the merge had brought
    it('is there again, byte for byte, after a merge that stopped on a conflict', async () => {
      brings({ 'a.txt': 'one\nitem\nthree\n' });
      brings({ 'a.txt': 'one\nmain\nthree\n' }, repo);
      const before = everything();
      expect(await merge()).toEqual({ kind: 'refused', code: 'conflicts', files: ['a.txt'] });
      expect(everything()).toEqual(before);
    });

    it('with one letter more it is not the same', async () => {
      mine('same.cfg', 'a\nb\nc');
      await refuses(['same.cfg']);
    });
  });

  describe.each(['--assume-unchanged', '--skip-worktree'])('a file the user changed and hid from git with %s', (flag) => {
    beforeEach(() => {
      git(repo, 'update-index', flag, 'set.json');
      mine('set.json');
    });

    it('stops a merge that changes it too', async () => {
      brings({ 'set.json': 'theirs\n' });
      await refuses(['set.json'], 'primary-hidden');
    });

    it('does not stop another one, and stays as it is', async () => {
      brings({ 'new.txt': 'x\n' });
      await merges();
      expect(text('set.json')).toBe('mine\n');
    });

    // the reset git does then goes over every file
    it('stays as it is when git itself refuses the merge', async () => {
      brings({ 'new.txt': 'x\n' });
      const late = but({
        mergeRef: (...a) => {
          mine('new.txt'); // turned up after the check
          return gitSvc.mergeRef(...a);
        },
      });
      expect(await merge(late)).toMatchObject({ kind: 'refused', code: 'git-failed' });
      expect([text('set.json'), text('new.txt')]).toEqual(['mine\n', 'mine\n']);
      expect(fs.existsSync(keptDir())).toBe(false);
    });

    it('saved again during a merge that does not go through, the newer text stays', async () => {
      brings({ 'a.txt': 'one\nitem\nthree\n' });
      brings({ 'a.txt': 'one\nmain\nthree\n' }, repo);
      const saving = but({
        mergeRef: async (...a) => {
          const r = await gitSvc.mergeRef(...a);
          mine('set.json', 'newer\n');
          return r;
        },
      });
      expect(await merge(saving)).toMatchObject({ code: 'conflicts' });
      expect(text('set.json')).toBe('newer\n');
      expect(fs.existsSync(keptDir())).toBe(false);
    });
  });

  describe('the copy of a hidden file that a merge which fails would reset', () => {
    beforeEach(() => {
      git(repo, 'update-index', '--assume-unchanged', 'set.json');
      mine('set.json');
      brings({ 'new.txt': 'x\n' });
    });

    it('is on the disk before the merge starts, and stays there, named, when the file cannot be put back', async () => {
      let during = '';
      const held = but({
        mergeRef: async (...a) => {
          const [dir] = fs.readdirSync(keptDir());
          during = fs.readFileSync(path.join(keptDir(), dir, 'set.json'), 'utf8');
          mine('new.txt');
          const r = await gitSvc.mergeRef(...a);
          expect(text('set.json')).toBe('committed\n');
          fs.chmodSync(path.join(repo, 'set.json'), 0o444);
          return r;
        },
      });
      const o = await merge(held);
      fs.chmodSync(path.join(repo, 'set.json'), 0o644);
      expect(during).toBe('mine\n');
      expect(o).toMatchObject({ kind: 'refused', code: 'kept-copy', files: ['set.json'] });
      const where = o.kind === 'refused' ? o.detail! : '';
      expect(path.dirname(where)).toBe(keptDir());
      expect(fs.readFileSync(path.join(where, 'set.json'), 'utf8')).toBe('mine\n');
    });

    it('cannot be made: the merge does not start', async () => {
      fs.writeFileSync(keptDir(), 'something in the way');
      const before = everything();
      expect(await merge()).toEqual({ kind: 'refused', code: 'not-kept', files: ['set.json'] });
      expect(everything()).toEqual(before);
    });
  });

  it('a file by the name git gives to one side of a file against a folder', async () => {
    ignore('*~*');
    git(item, 'rm', '-q', '-r', 'a.txt', 'lib');
    brings({ 'a.txt/in.txt': 'x\n', lib: 'x\n' });
    brings({ 'a.txt': 'one\nmain\nthree\n', 'lib/1.txt': 'main\n' }, repo);
    const other = `lib~${git(item, 'rev-parse', 'HEAD')}`;
    mine('a.txt~HEAD');
    mine(other);
    await refuses(['a.txt~HEAD', other]);
  });

  it('a merge the user stopped in the main folder is not taken back, also when it shows no change', async () => {
    brings({ 'new.txt': 'x\n' });
    git(repo, 'merge', '-q', '--no-commit', '--no-ff', '-s', 'ours', 'feat/item');
    const before = everything();
    expect(await merge()).toEqual({ kind: 'refused', code: 'target-merging', detail: 'main' });
    expect(everything()).toEqual(before);
    expect(await gitSvc.mergeInProgress(repo)).toBe(true);
  });
});

// The app reads Git's settings the same way in a subfolder as in the top folder of a repository.
// Against a REAL git.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { GitService } from './git-service';
import { tempDir } from '../../test-temp-dirs';
import { copyGitFixture } from '../../test-git-fixture';

const svc = new GitService();
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'protocol.file.allow=always', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim();
const put = (dir: string, rel: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const commit = (dir: string, files: Record<string, string>): void => {
  for (const [rel, text] of Object.entries(files)) put(dir, rel, text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'files');
};
const settings = (dir: string): void => {
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']])
    git(dir, 'config', k, v);
};
const init = (dir: string): string => {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  settings(dir);
  return dir;
};
/** A setting that shows in the answer when it is read another way. */
const ownFilter = (dir: string): void => {
  git(dir, 'config', 'filter.capitals.clean', 'tr a-z A-Z');
  put(git(dir, 'rev-parse', '--absolute-git-dir'), 'info/attributes', 'f.txt filter=capitals\n');
  const later = new Date(Date.now() + 20_000);
  fs.utimesSync(path.join(dir, 'f.txt'), later, later);
};
const plain = (dir: string): string => git(dir, 'status', '--porcelain');

let template: string;
let base: string;
/** `pkg/app/x.txt`, and the submodule `sub`, which has `dir/y.txt` and a submodule `nested` */
let work: string;

beforeAll(() => {
  template = tempDir('sb-settings-tpl-');
  const deep = init(path.join(template, 'deep'));
  commit(deep, { 'f.txt': 'one\n' });
  const lib = init(path.join(template, 'lib'));
  commit(lib, { 'f.txt': 'one\n', 'dir/y.txt': 'y\n' });
  git(lib, 'submodule', '--quiet', 'add', deep, 'nested');
  git(lib, 'commit', '-q', '-m', 'nested');
  const at = init(path.join(template, 'work'));
  commit(at, { 'a.txt': 'a\n', 'pkg/app/x.txt': 'x\n' });
  git(at, 'submodule', '--quiet', 'add', lib, 'sub');
  git(at, 'submodule', '--quiet', 'update', '--init', '--recursive');
  git(at, 'commit', '-q', '-m', 'sub');
}, 180_000);

beforeEach(() => {
  base = fs.realpathSync.native(copyGitFixture(template, 'sb-settings-', ['work']));
  work = path.join(base, 'work');
  for (const sub of ['sub', 'sub/nested']) git(path.join(work, sub), 'update-index', '-q', '--refresh');
}, 60_000);

const PLACES: Array<{ name: string; make: () => { at: string; sub: string } }> = [
  { name: 'the top folder', make: () => ({ at: work, sub: path.join(work, 'sub') }) },
  { name: 'a subfolder', make: () => ({ at: path.join(work, 'pkg/app'), sub: path.join(work, 'sub') }) },
  {
    name: 'a subfolder (2)',
    make: () => ({ at: path.join(work, 'pkg/app'), sub: path.join(work, 'sub/nested') }),
  },
  {
    name: 'a link to a subfolder',
    make: () => {
      const at = path.join(base, 'link');
      fs.symlinkSync(path.join(work, 'pkg/app'), at, 'junction');
      return { at, sub: path.join(work, 'sub') };
    },
  },
  {
    name: 'a subfolder of a worktree',
    make: () => {
      const wt = path.join(base, 'wt');
      git(work, 'worktree', 'add', '-q', '-b', 'wt', wt);
      git(wt, 'submodule', '--quiet', 'update', '--init', '--recursive');
      return { at: path.join(wt, 'pkg/app'), sub: path.join(wt, 'sub') };
    },
  },
  { name: 'a subfolder of a submodule', make: () => ({ at: path.join(work, 'sub/dir'), sub: path.join(work, 'sub/nested') }) },
  {
    name: 'a subfolder (3)',
    make: () => {
      const moved = path.join(base, 'moved');
      git(base, 'clone', '-q', path.join(template, 'lib'), 'moved');
      git(moved, 'submodule', '--quiet', 'update', '--init');
      git(path.join(work, 'sub'), 'config', 'core.worktree', moved.replace(/\\/g, '/'));
      return { at: path.join(work, 'pkg/app'), sub: path.join(moved, 'nested') };
    },
  },
];

describe('the changes and the diff are the same', { timeout: 240_000 }, () => {
  it.each(PLACES)('from $name', async ({ make }) => {
    const { at, sub } = make();
    ownFilter(sub);
    expect(plain(at)).not.toBe(''); // the control

    const s = await svc.status(at, undefined, true);
    expect(s.unreadable).toBeUndefined();
    expect(s.files).toEqual([]);
    expect(await svc.diff(at)).toEqual({ isRepo: true, text: '' });
  });
});

/** The real git, with another way of writing where a folder is: `js` makes `s`, the answer, that of the other. */
function writes(js: string): GitService {
  const script = path.join(tempDir('sb-settings-git-'), 'git.cjs');
  fs.writeFileSync(
    script,
    `const a = process.argv.slice(2), ask = a.includes('rev-parse');
     const r = require('child_process').spawnSync('git', a, { stdio: ['inherit', ask ? 'pipe' : 'inherit', 'inherit'], encoding: 'utf8', windowsHide: true });
     if (ask) { let s = r.stdout; ${js}; process.stdout.write(s); }
     process.exitCode = r.status ?? 1;`
  );
  return new GitService({ file: process.execPath, prefixArgs: [script] });
}

describe('the name of the top folder', { timeout: 240_000 }, () => {
  it.each([false, true])('may have a line break (%s)', async (beside) => {
    if (beside) fs.mkdirSync(path.join(base, 'wo'));
    ownFilter(path.join(work, 'sub'));
    const s = writes(`s = s.split('/work').join('/wo' + String.fromCharCode(10) + 'rk')`);
    expect(await s.status(work)).toMatchObject({ isRepo: true, files: [] });
    expect(await s.diff(work)).toEqual({ isRepo: true, text: '' });
    // from below, where that folder would be needed and is not there
    expect((await s.status(path.join(work, 'pkg/app'))).unreadable).toBeDefined();
  });

  it.skipIf(process.platform === 'win32').each([false, true])('may have a real line break (%s)', async (beside) => {
    const odd = path.join(base, `wo${String.fromCharCode(10)}rk`);
    fs.renameSync(work, odd);
    if (beside) fs.mkdirSync(path.join(base, 'wo'));
    ownFilter(path.join(odd, 'sub'));
    expect(plain(odd)).not.toBe(''); // the control
    for (const at of [odd, path.join(odd, 'pkg/app')]) {
      const s = await svc.status(at);
      expect(s.unreadable).toBeUndefined();
      expect(s.files).toEqual([]);
      expect(await svc.diff(at)).toEqual({ isRepo: true, text: '' });
    }
  });

  it('may be written as a git from Cygwin does it: the top folder works, and below it the reason is given', async () => {
    ownFilter(path.join(work, 'sub'));
    const s = writes(`s = s.replace(/^(?:[A-Za-z]:)?[/]/gm, '/cygdrive/c/')`);
    expect(await s.status(work)).toMatchObject({ isRepo: true, files: [] });
    expect(await s.diff(work)).toEqual({ isRepo: true, text: '' });
    put(work, 'a.txt', 'changed\n');
    expect(await s.stage(work, ['a.txt'])).toEqual({ ok: true, applied: 1 });
    expect(await s.commit(work, 'message')).toEqual({ ok: true, applied: 1 });

    const below = path.join(work, 'pkg/app');
    const why = expect.stringContaining('writes the names of folders in a way') as string;
    expect(await s.status(below)).toEqual({ isRepo: true, unreadable: why, files: [] });
    expect(await s.stage(below, ['x.txt'])).toMatchObject({ ok: false, reason: why });
    expect(await s.checkout(below, 'main')).toMatchObject({ ok: false, reason: why });
  });
});

/** The real git, with a note of each start: what was asked, and the settings it was given. */
function noted(): { svc: GitService; starts: () => Array<{ args: string[]; given: string[] }>; forget: () => void } {
  const dir = tempDir('sb-settings-git-');
  const [script, log] = [path.join(dir, 'git.cjs'), path.join(dir, 'log.txt')];
  fs.writeFileSync(
    script,
    `const args = process.argv.slice(2);
     const given = Object.keys(process.env).filter((k) => k.startsWith('GIT_CONFIG_KEY_')).map((k) => process.env[k]).sort();
     require('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, given }) + String.fromCharCode(10));
     process.exit(require('child_process').spawnSync('git', args, { stdio: 'inherit', windowsHide: true }).status ?? 1);`
  );
  return {
    svc: new GitService({ file: process.execPath, prefixArgs: [script] }),
    starts: () =>
      fs
        .readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as { args: string[]; given: string[] }),
    forget: () => fs.rmSync(log, { force: true }),
  };
}

describe('the steps from a subfolder', { timeout: 240_000 }, () => {
  /** `verb`: the git that does the step's work */
  const STEPS: Array<{ step: string; verb: string; go: (s: GitService, at: string) => Promise<unknown> }> = [
    { step: 'the changes', verb: 'status', go: (s, at) => s.status(at) },
    { step: 'the diff', verb: 'diff-index', go: (s, at) => s.diff(at) },
    { step: 'the hunks of a file', verb: 'diff', go: (s, at) => s.hunks(at, 'x.txt') },
    { step: 'the lines of a worktree', verb: 'diff', go: (s, at) => s.lineStats(at, 'HEAD') },
    { step: 'the files in conflict', verb: 'diff', go: (s, at) => s.unmergedFiles(at) },
    { step: 'staging', verb: 'add', go: (s, at) => s.stage(at, ['x.txt']) },
    { step: 'discarding', verb: 'restore', go: (s, at) => s.discard(at, ['x.txt']) },
    { step: 'a commit', verb: 'commit', go: (s, at) => s.commit(at, 'message') },
    { step: 'Fetch', verb: 'fetch', go: (s, at) => s.fetch(at) },
    { step: 'Pull', verb: 'fetch', go: (s, at) => s.pull(at) },
    { step: 'Switch branch', verb: 'checkout', go: (s, at) => s.checkout(at, 'next') },
    { step: 'a new branch', verb: 'checkout', go: (s, at) => s.createBranch(at, 'new') },
    { step: 'a new branch from a commit', verb: 'checkout', go: (s, at) => s.createBranch(at, 'new', 'HEAD') },
    { step: 'a merge', verb: 'merge', go: (s, at) => s.mergeRef(at, 'HEAD') },
    {
      step: 'a new worktree',
      verb: 'worktree',
      go: (s, at) => s.worktreeAdd(at, { target: path.join(base, 'made'), branch: 'made', newBranch: true, base: 'HEAD' }),
    },
  ];
  const n = noted();
  afterEach(() => n.forget());

  it.each(STEPS)('$step', async ({ verb, go }) => {
    git(work, 'branch', '-q', 'next');
    put(work, 'pkg/app/x.txt', 'z\n');
    ownFilter(path.join(work, 'sub'));
    await go(n.svc, path.join(work, 'pkg/app'));
    const its = n.starts().filter((x) => x.args.includes(verb));
    expect(its.length).toBeGreaterThan(0);
    for (const x of its) expect(x.given).toEqual(['filter.capitals.clean']);
  });
});

describe('what it costs', { timeout: 240_000 }, () => {
  it('the changes and the diff take as many git from a subfolder as from the top, and none is for the place', async () => {
    const repo = init(path.join(base, 'none-in-it'));
    commit(repo, { 'a.txt': 'a\n', 'pkg/x.txt': 'x\n' });
    const n = noted();
    for (const at of [repo, path.join(repo, 'pkg')]) {
      n.forget();
      await n.svc.status(at);
      expect(n.starts()).toHaveLength(4);
      n.forget();
      await n.svc.diff(at);
      expect(n.starts()).toHaveLength(5);
    }
  });

  it('a list of files longer than other answers may be is still read', async () => {
    const dir = tempDir('sb-settings-long-');
    const script = path.join(dir, 'git.cjs');
    // (33 MB, which is more than one answer of git's may have otherwise)
    fs.writeFileSync(
      script,
      `const a = process.argv.slice(2);
       const line = '100644 ' + 'a'.repeat(40) + ' 0' + String.fromCharCode(9) + 'x'.repeat(975) + String.fromCharCode(0);
       if (a.includes('ls-files')) process.stdout.write(line.repeat(33 * 1024));
       if (a.includes('rev-parse')) process.stdout.write('true' + String.fromCharCode(10) + process.cwd() + String.fromCharCode(10));
       if (a.includes('status')) process.stdout.write('# branch.head main' + String.fromCharCode(10));`
    );
    const s = await new GitService({ file: process.execPath, prefixArgs: [script] }).status(dir);
    expect(s).toEqual({ isRepo: true, branch: 'main', files: [] });
  });
});

describe('files in another folder', { timeout: 240_000 }, () => {
  it('are left to the user', async () => {
    const above = init(path.join(base, 'above'));
    commit(above, { 'a.txt': 'a\n', 'in/x.txt': 'x\n' });
    git(above, 'branch', '-q', 'next');
    const folder = path.join(above, 'in');
    fs.cpSync(path.join(above, '.git'), path.join(folder, '.git'), { recursive: true });
    git(folder, 'config', 'core.worktree', '../..');

    const left = { ok: false, applied: 0, reason: expect.stringContaining('put its files in another folder') as string };
    expect(await svc.pull(folder)).toEqual(left);
    expect(await svc.checkout(folder, 'next')).toEqual(left);
    expect(await svc.createBranch(folder, 'new', 'HEAD')).toEqual(left);
    expect(git(folder, 'symbolic-ref', '--short', 'HEAD')).toBe('main');
  });
});

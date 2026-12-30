// Pull, switching branches and a new branch from a commit, and the user's own files that git does
// not have (issue 2399), against a REAL git. Git counts a file it ignores as one it may replace, so
// each step asks first (`GitService.mergeOverwrites`), and a refusal leaves everything as it was.
// "Update from main": `workspace/worktree-finish-update.test.ts`.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { GitService } from './git-service';
import type { GitWriteResult } from './git-write';
import { tempDir } from '../../test-temp-dirs';
import { copyGitFixture } from '../../test-git-fixture';
import { linkDir } from '../workspace/worktree-links';
import { checkoutState } from '../../test-git-state';

const svc = new GitService();
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'protocol.file.allow=always', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim();
const DONE = { ok: true, applied: 1 };

let template: string;
let base: string;
/** the remote: a plain repository on main */
let theirs: string;
/** the user's clone of it, on main, with nothing to pull */
let work: string;

const put = (dir: string, rel: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const mine = (rel: string, text = 'mine\n'): void => put(work, rel, text);
const text = (rel: string, dir = work): string => fs.readFileSync(path.join(dir, rel), 'utf8');
const commit = (cwd: string, files: Record<string, string>, message = 'brings files'): string => {
  for (const [rel, t] of Object.entries(files)) put(cwd, rel, t);
  git(cwd, 'add', '-f', '--', ...Object.keys(files));
  git(cwd, 'commit', '-q', '-m', message);
  return git(cwd, 'rev-parse', 'HEAD');
};
const ignore = (...patterns: string[]): void =>
  fs.appendFileSync(path.join(work, '.git', 'info', 'exclude'), patterns.map((p) => `${p}\n`).join(''));
/** the real git, with one step of it done in another way */
const but = (steps: Partial<GitService>): GitService => Object.assign(Object.create(svc) as GitService, steps);

/** What the remote's main has is what the step brings: `ready` once it is there, then `go`. */
const STEPS: Array<{ step: string; ready: () => void; go: (folder?: string) => Promise<GitWriteResult> }> = [
  { step: 'Pull', ready: () => undefined, go: (at = work) => svc.pull(at) },
  {
    step: 'Switch branch',
    ready: () => {
      git(work, 'fetch', '-q');
      git(work, 'branch', '-q', '--no-track', 'next', 'origin/main');
    },
    go: (at = work) => svc.checkout(at, 'next'),
  },
  {
    step: 'New branch from a commit',
    ready: () => void git(work, 'fetch', '-q'),
    go: (at = work) => svc.createBranch(at, 'next', git(theirs, 'rev-parse', 'HEAD')),
  },
];

beforeAll(() => {
  template = tempDir('sb-steps-tpl-');
  const at = path.join(template, 'theirs');
  fs.mkdirSync(at);
  git(at, 'init', '-q', '-b', 'main');
  const settings = [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']];
  for (const [k, v] of settings) git(at, 'config', k, v);
  commit(at, { 'a.txt': 'one\n', 'set.json': 'committed\n', 'pkg/app/x.txt': 'x\n' });
  git(template, 'clone', '-q', '-c', 'core.autocrlf=false', at, 'work');
  for (const [k, v] of settings) git(path.join(template, 'work'), 'config', k, v);
}, 180_000);

beforeEach(() => {
  base = fs.realpathSync.native(copyGitFixture(template, 'sb-steps-', ['theirs', 'work']));
  theirs = path.join(base, 'theirs');
  work = path.join(base, 'work');
  // (the clone wrote its remote with forward slashes on Windows, which the copy does not look for)
  git(work, 'remote', 'set-url', 'origin', theirs);
}, 60_000);

// ⏱ 240 s: what the other real-git tests of these steps have (issue 1972)
describe.each(STEPS)('$step keeps the files git does not have (issue 2399)', { timeout: 240_000 }, ({ ready, go }) => {
  /** refused with these names, and nothing here is different */
  async function refuses(files: string[], hidden = false, more?: number, at = work): Promise<void> {
    ready();
    const before = checkoutState(work);
    const r = await go(at);
    expect(r).toMatchObject({ ok: false, applied: 0 });
    // (asked in a subfolder, it says where the names start)
    expect(r.inTheWay).toEqual({ hidden, files, ...(more ? { more } : {}), ...(at === work ? {} : { from: work }) });
    expect(checkoutState(work)).toEqual(before);
  }
  const goes = async (): Promise<void> => {
    ready();
    expect(await go()).toEqual(DONE);
    expect(git(work, 'rev-parse', 'HEAD')).toBe(git(theirs, 'rev-parse', 'HEAD'));
  };

  it('a file git ignores is not written over: refused by name, and it goes through once that is out of the way', async () => {
    ignore('*.cfg');
    mine('local.cfg');
    commit(theirs, { 'local.cfg': 'theirs\n', 'new.txt': 'x\n' });
    await refuses(['local.cfg']);
    fs.renameSync(path.join(work, 'local.cfg'), path.join(work, 'saved.cfg'));
    expect(await go()).toEqual(DONE);
    expect([text('local.cfg'), text('saved.cfg')]).toEqual(['theirs\n', 'mine\n']);
  });

  it('asked for in a subfolder: a file in it and one at the top are kept, and named from the top', async () => {
    const app = path.join(work, 'pkg', 'app');
    ignore('local.cfg');
    mine('local.cfg');
    mine('pkg/app/local.cfg');
    commit(theirs, { 'local.cfg': 'theirs\n', 'pkg/app/local.cfg': 'theirs\n' });
    await refuses(['local.cfg', 'pkg/app/local.cfg'], false, undefined, app);
    for (const only of ['local.cfg', 'pkg/app/local.cfg']) {
      const other = path.join(work, only === 'local.cfg' ? 'pkg/app/local.cfg' : 'local.cfg');
      fs.renameSync(other, `${other}.saved`);
      expect((await go(app)).inTheWay?.files).toEqual([only]);
      fs.renameSync(`${other}.saved`, other);
    }
    for (const f of ['local.cfg', 'pkg/app/local.cfg']) fs.rmSync(path.join(work, f));
    expect(await go(app)).toEqual(DONE);
    expect([text('local.cfg'), text('pkg/app/local.cfg')]).toEqual(['theirs\n', 'theirs\n']);
  });

  it('a file that lies where the user deleted a folder of the repository', async () => {
    ignore('pkg');
    fs.rmSync(path.join(work, 'pkg'), { recursive: true });
    mine('pkg');
    commit(theirs, { 'pkg/app/x.txt': 'theirs\n' });
    await refuses(['pkg']);
  });

  describe('a folder of the repository that is a link to another place', () => {
    let elsewhere: string;
    beforeEach(async () => {
      elsewhere = path.join(base, 'elsewhere');
      fs.renameSync(path.join(work, 'pkg'), elsewhere);
      await linkDir(elsewhere, path.join(work, 'pkg'));
      ignore('pkg');
      commit(theirs, { 'pkg/app/x.txt': 'theirs\n' });
    });

    it.runIf(process.platform === 'win32')('a junction: git changes the file through it, and so does the step', async () => {
      expect(git(work, 'status', '--porcelain')).toBe('');
      await goes();
      expect(text('app/x.txt', elsewhere)).toBe('theirs\n');
      expect(fs.lstatSync(path.join(work, 'pkg')).isSymbolicLink()).toBe(true);
      expect(git(work, 'status', '--porcelain')).toBe('');
    });

    it.runIf(process.platform !== 'win32')('a symbolic link, which git would replace, is named', () => refuses(['pkg']));

    it('and one that has not the file is named', async () => {
      fs.rmSync(path.join(elsewhere, 'app'), { recursive: true });
      put(elsewhere, 'other.txt', 'mine\n');
      await refuses(['pkg']);
    });
  });

  it('the folder it is asked in would become a file: git refuses, and that is what the user reads', async () => {
    git(theirs, 'rm', '-q', '-r', 'pkg');
    commit(theirs, { pkg: 'theirs\n' });
    ready();
    const before = checkoutState(work);
    const r = await go(path.join(work, 'pkg'));
    expect(r).toEqual({ ok: false, applied: 0, reason: 'git will not put a file in the place of the folder this session is in: pkg' });
    expect(checkoutState(work)).toEqual(before);
  });

  it('asked for in a link to a subfolder: a file there is named from the top, and it goes through without it', async () => {
    const link = path.join(base, 'link');
    await linkDir(path.join(work, 'pkg', 'app'), link);
    ignore('local.cfg');
    mine('pkg/app/local.cfg');
    commit(theirs, { 'pkg/app/local.cfg': 'theirs\n' });
    await refuses(['pkg/app/local.cfg'], false, undefined, link);
    fs.rmSync(path.join(work, 'pkg/app/local.cfg'));
    expect(await go(link)).toEqual(DONE);
    expect(text('pkg/app/local.cfg')).toBe('theirs\n');
  });

  it('one with the same text, line ends aside, is no reason to refuse', async () => {
    ignore('*.cfg');
    mine('same.cfg', 'a\nb\n');
    mine('deep/ends.cfg', 'a\r\nb\r\n');
    commit(theirs, { 'same.cfg': 'a\nb\n', 'deep/ends.cfg': 'a\nb\n' });
    await goes();
    expect(git(work, 'status', '--porcelain')).toBe('');
  });

  it('files the user changed and hid from git stop a step that changes them, and no other', async () => {
    git(work, 'update-index', '--assume-unchanged', 'set.json');
    git(work, 'update-index', '--skip-worktree', 'a.txt');
    mine('set.json');
    mine('a.txt');
    commit(theirs, { 'set.json': 'theirs\n', 'a.txt': 'theirs\n' });
    await refuses(['a.txt', 'set.json'], true);
    // what comes is what git has here: nothing for the step to write
    commit(theirs, { 'set.json': 'committed\n', 'a.txt': 'one\n', 'new.txt': 'x\n' });
    git(work, 'fetch', '-q');
    expect(await svc.createBranch(work, 'later', 'origin/main')).toEqual(DONE);
    expect([text('set.json'), text('a.txt'), text('new.txt')]).toEqual(['mine\n', 'mine\n', 'x\n']);
  });

  it('a file where a folder comes, and a folder where a file comes, which is one name; 50 names and how many more', async () => {
    ignore('out', 'dist', 'gen/');
    mine('out');
    for (let i = 0; i < 5; i++) mine(`dist/deep/${i}.js`);
    const names = Array.from({ length: 60 }, (_, i) => `gen/${i + 10}.txt`);
    for (const n of names) mine(n);
    commit(theirs, { 'out/made.txt': 'theirs\n', dist: 'theirs\n', ...Object.fromEntries(names.map((n) => [n, 'theirs\n'])) });
    await refuses(['dist', ...names.slice(0, 49)], false, 12);
  });

  it('a folder with changes: they come along, and a new file of the user’s in the way is named', async () => {
    mine('a.txt', 'changed\n');
    mine('note.txt');
    commit(theirs, { 'note.txt': 'theirs\n' });
    await refuses(['note.txt']);
    fs.rmSync(path.join(work, 'note.txt'));
    expect(await go()).toEqual(DONE);
    expect([text('a.txt'), text('note.txt')]).toEqual(['changed\n', 'theirs\n']);
  });

  describe('a submodule that moves, where git ignores a file it brings', () => {
    beforeEach(() => {
      // (its remote is a folder here, which git does not trust for a submodule)
      vi.stubEnv('GIT_ALLOW_PROTOCOL', 'file');
      const lib = path.join(base, 'lib');
      git(base, 'clone', '-q', theirs, lib);
      for (const [k, v] of [['user.name', 't'], ['user.email', 't@t']]) git(lib, 'config', k, v);
      git(theirs, 'submodule', '--quiet', 'add', lib, 'sub');
      git(theirs, 'commit', '-q', '-m', 'a submodule');
      git(work, 'pull', '-q', '--ff-only');
      git(work, 'submodule', '--quiet', 'update', '--init');
      commit(lib, { 'local.cfg': 'theirs\n' });
      git(path.join(theirs, 'sub'), 'pull', '-q');
      git(theirs, 'commit', '-q', '-a', '-m', 'moves it');
      put(path.join(work, '.git', 'modules', 'sub'), 'info/exclude', 'local.cfg\n');
      mine('sub/local.cfg');
    }, 60_000);
    /** the remote puts a plain file in its place */
    const replaced = (): void => {
      git(theirs, 'rm', '-q', '-f', 'sub');
      commit(theirs, { sub: 'theirs\n' });
    };
    afterEach(() => vi.unstubAllEnvs());
    const subAt = (dir: string): string => git(path.join(dir, 'sub'), 'rev-parse', 'HEAD');

    it.each([
      ['the top folder', ''],
      ['a subfolder', 'pkg/app'],
    ])('submodule.recurse=true takes it along: refused, and it goes along once that is out of the way (from %s)', async (_what, rel) => {
      const at = rel ? path.join(work, rel) : work;
      git(work, 'config', 'submodule.recurse', 'true');
      const was = subAt(work);
      await refuses(['sub/local.cfg'], false, undefined, at);
      expect(subAt(work)).toBe(was);
      fs.rmSync(path.join(work, 'sub', 'local.cfg'));
      expect(await go(at)).toEqual(DONE);
      expect([subAt(work), text('sub/local.cfg').trim()]).toEqual([subAt(theirs), 'theirs']);
    });

    it('without it git leaves the submodule where it is', async () => {
      const was = subAt(work);
      await goes();
      expect([subAt(work), text('sub/local.cfg')]).toEqual([was, 'mine\n']);
    });

    it('a file takes its place: what in it git has nowhere else is kept, and without that it goes through', async () => {
      replaced();
      mine('sub/note.txt');
      mine('sub/a.txt');
      git(path.join(work, 'sub'), 'update-index', '--skip-worktree', 'set.json');
      mine('sub/set.json');
      await refuses(['sub/a.txt', 'sub/local.cfg', 'sub/note.txt', 'sub/set.json']);
      for (const f of ['local.cfg', 'note.txt']) fs.rmSync(path.join(work, 'sub', f));
      git(path.join(work, 'sub'), 'update-index', '--no-skip-worktree', 'set.json');
      git(path.join(work, 'sub'), 'checkout', '-q', '.');
      expect(await go()).toEqual(DONE);
      expect(text('sub')).toBe('theirs\n');
    });

    it('...and one that is not checked out, or has its history in it, is one name', async () => {
      replaced();
      const sub = path.join(work, 'sub');
      fs.rmSync(path.join(sub, '.git'));
      await refuses(['sub']);
      fs.rmSync(path.join(sub, 'local.cfg'));
      fs.cpSync(path.join(work, '.git', 'modules', 'sub'), path.join(sub, '.git'), { recursive: true });
      git(work, 'config', '--file', path.join(sub, '.git', 'config'), '--unset', 'core.worktree');
      expect((await go()).inTheWay).toEqual({ hidden: false, files: ['sub'] });
    });
  });
});

describe('Pull (issue 2399)', { timeout: 240_000 }, () => {
  const incoming = (): string => commit(theirs, { 'new.txt': 'x\n' });

  it('goes to the very commit it checked, whatever the remote gets meanwhile, and fetches once', async () => {
    ignore('local.cfg');
    mine('local.cfg');
    const checked = incoming();
    const late = but({
      mergeOverwrites: async (...a) => {
        const r = await svc.mergeOverwrites(...a);
        commit(theirs, { 'local.cfg': 'theirs\n' });
        // ...and somebody else fetches that in the middle
        git(work, 'fetch', '-q');
        return r;
      },
    });
    expect(await late.pull(work)).toEqual(DONE);
    expect([git(work, 'rev-parse', 'HEAD'), text('local.cfg')]).toEqual([checked, 'mine\n']);
  });

  it('with nothing to bring it is done, also where a file is ignored that this branch stopped keeping', async () => {
    git(work, 'rm', '-q', '--cached', 'set.json');
    git(work, 'commit', '-q', '-m', 'not kept');
    ignore('set.json');
    mine('set.json');
    const before = checkoutState(work);
    expect(await svc.pull(work)).toEqual(DONE);
    expect(checkoutState(work)).toEqual(before);
  });

  it('both have moved: git says that it cannot, and nothing is started', async () => {
    incoming();
    commit(work, { 'ours.txt': 'ours\n' });
    const before = checkoutState(work);
    expect((await svc.pull(work)).reason).toMatch(/fast-forward/i);
    expect(checkoutState(work)).toEqual(before);
  });

  // measured: each of these makes a merge commit in spite of `--ff-only`, and the first throws the incoming files away
  it.each([
    ['branch.main.mergeOptions', '-s ours'],
    ['pull.twohead', 'ours'],
    ['pull.twohead', 'subtree'],
  ])('%s=%s makes no merge of it', async (key, value) => {
    git(work, 'config', key, value);
    const to = incoming();
    expect(await svc.pull(work)).toEqual(DONE);
    expect(git(work, 'rev-parse', 'HEAD')).toBe(to);
  });

  it.each([
    ['a detached head', () => void git(work, 'checkout', '-q', '--detach')],
    ['a branch that follows none', () => void git(work, 'checkout', '-q', '-b', 'alone')],
  ])('%s: it says that there is nothing to pull from, and changes nothing', async (_what, make) => {
    incoming();
    make();
    const before = checkoutState(work);
    expect(await svc.pull(work)).toMatchObject({ ok: false, reason: expect.stringContaining('follows no branch') as string });
    expect(checkoutState(work)).toEqual(before);
  });

  it('in a worktree: its own branch, its own files', async () => {
    git(theirs, 'branch', 'side');
    git(work, 'fetch', '-q');
    const wt = path.join(base, 'wt');
    git(work, 'worktree', 'add', '-q', '-b', 'side', wt, 'origin/side');
    git(theirs, 'checkout', '-q', 'side');
    const to = commit(theirs, { 'local.cfg': 'theirs\n' });
    ignore('local.cfg');
    put(wt, 'local.cfg', 'mine\n');
    const [here, there] = [checkoutState(work), checkoutState(wt)];
    expect((await svc.pull(wt)).inTheWay).toEqual({ hidden: false, files: ['local.cfg'] });
    expect([checkoutState(work), checkoutState(wt)]).toEqual([here, there]);
    fs.rmSync(path.join(wt, 'local.cfg'));
    expect(await svc.pull(wt)).toEqual(DONE);
    expect(git(wt, 'rev-parse', 'HEAD')).toBe(to);
  });

  it('a repository without a commit of its own: what is there is not written over either', async () => {
    const fresh = path.join(base, 'fresh');
    fs.mkdirSync(fresh);
    git(fresh, 'init', '-q', '-b', 'main');
    for (const [k, v] of [['remote.origin.url', theirs], ['remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'], ['branch.main.remote', 'origin'], ['branch.main.merge', 'refs/heads/main']])
      git(fresh, 'config', k, v);
    put(fresh, '.git/info/exclude', 'set.json\n');
    put(fresh, 'set.json', 'mine\n');
    expect((await svc.pull(fresh)).inTheWay).toEqual({ hidden: false, files: ['set.json'] });
    expect(text('set.json', fresh)).toBe('mine\n');
    fs.rmSync(path.join(fresh, 'set.json'));
    expect(await svc.pull(fresh)).toEqual(DONE);
    expect(git(fresh, 'rev-parse', 'HEAD')).toBe(git(theirs, 'rev-parse', 'HEAD'));
  });
});

describe('Switching and a new branch (issue 2399)', { timeout: 240_000 }, () => {
  beforeEach(() => {
    ignore('local.cfg');
    mine('local.cfg');
    commit(theirs, { 'local.cfg': 'theirs\n' });
    git(work, 'fetch', '-q');
  }, 60_000);

  it('from a detached head, and to a tag', async () => {
    git(work, 'tag', 'v1', 'origin/main');
    git(work, 'checkout', '-q', '--detach');
    const before = checkoutState(work);
    for (const go of [() => svc.checkout(work, 'v1'), () => svc.createBranch(work, 'next', 'origin/main')]) {
      expect((await go()).inTheWay).toEqual({ hidden: false, files: ['local.cfg'] });
      expect(checkoutState(work)).toEqual(before);
    }
  });

  it('to a branch that only the remote has', async () => {
    git(theirs, 'branch', 'only-there');
    git(work, 'fetch', '-q');
    const before = checkoutState(work);
    expect((await svc.checkout(work, 'only-there')).inTheWay).toEqual({ hidden: false, files: ['local.cfg'] });
    expect(checkoutState(work)).toEqual(before);
    fs.rmSync(path.join(work, 'local.cfg'));
    expect(await svc.checkout(work, 'only-there')).toEqual(DONE);
    expect(git(work, 'rev-parse', '--abbrev-ref', 'only-there@{upstream}')).toBe('origin/only-there');
  });

  it('a new branch from here writes nothing, so there is nothing in its way', async () => {
    expect(await svc.createBranch(work, 'next')).toEqual(DONE);
    expect(text('local.cfg')).toBe('mine\n');
  });

  it('a branch and a commit that are not there: git says so', async () => {
    expect((await svc.checkout(work, 'no-such-branch')).reason).toMatch(/no-such-branch|pathspec/);
    expect((await svc.createBranch(work, 'next', 'abcdef1234')).reason).toMatch(/abcdef1234/);
  });

  it('the check by itself, asked in a subfolder: it finds the top folder, and names everything from there', async () => {
    const app = path.join(work, 'pkg', 'app');
    const losses = await svc.mergeOverwrites(app, 'origin/main');
    expect(losses).toMatchObject({ files: ['local.cfg'], stops: false });
    expect(path.resolve(losses!.top)).toBe(work);
  });

  it('git could not say what comes: the step is not done', async () => {
    const blind = but({ mergeOverwrites: () => Promise.resolve(null) });
    const before = checkoutState(work);
    expect((await blind.createBranch(work, 'next', 'origin/main')).reason).toContain('nothing was changed');
    expect(checkoutState(work)).toEqual(before);
  });
});

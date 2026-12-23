// Finishing a worktree (#1638) against a REAL git, a bare "remote" on disk and
// the real file system. `gh` is a stand-in that records what it was asked, so
// nothing here touches the network or anyone's GitHub account.
//
// The done-when: each action works on a temp repo with a bare remote; removal
// refuses dirty work, keeps unmerged branches, and never deletes through a
// link into a shared folder (a junction on Windows).
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { GitService } from '../git/git-service';
import { prTarget, WorktreeFinisher } from './worktree-finish';
import { linkDir, isLink } from './worktree-links';
import { RepoGitQueue } from './repo-git-queue';
import { WorktreeJobs } from './worktree-jobs';
import type { GhRun, GhRunner } from './gh-cli';
import {
  pathKey,
  type CleanupList,
  type CleanupWorktree,
  type ProjectRecord,
  type WorktreeInfo,
} from '../../shared/projects';
import type { Logger } from '../log/logger';
import { tempDir } from '../../test-temp-dirs';
import { copyGitFixture } from '../../test-git-fixture';

const gitSvc = new GitService();
const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log };

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function commit(cwd: string, file: string, text: string, msg: string): void {
  fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  fs.writeFileSync(path.join(cwd, file), text);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', msg);
}

let base: string;
let remote: string;
let repo: string;
let records: ProjectRecord[];
let ghCalls: Array<{ args: string[]; input?: string }>;
let ghAnswer: (args: string[]) => GhRun;

const gh: GhRunner = async (args, _cwd, opts) => {
  ghCalls.push({ args, ...(opts?.input !== undefined ? { input: opts.input } : {}) });
  return ghAnswer(args);
};

function finisher(): WorktreeFinisher {
  return new WorktreeFinisher({
    git: gitSvc,
    gh,
    log,
    store: {
      listProjects: () => records.map((p) => ({ ...p })),
      upsertProject: (p) => {
        records = records.map((x) => (x.id === p.id ? { ...p } : x));
        return true;
      },
    },
  });
}

/** git's own spelling of a folder (8.3 short temp names on Windows CI come back long) */
const gitPath = (folder: string): string => path.normalize(git(folder, 'rev-parse', '--show-toplevel'));

function addWorktree(branch: string, from = 'origin/main'): string {
  const p = path.join(base, 'wts', branch.replace(/\//g, '-'));
  git(repo, 'worktree', 'add', '-q', '--no-track', '-b', branch, p, from);
  return gitPath(p);
}

/** the repo and its bare remote, built once; every test gets a copy */
let template: string;

// ⏱ Built ONCE for the file and copied per test (issue 1972): eleven real git
// processes, one a push. As a `beforeEach` it ran before every test below, and
// under load took up to 48 s of its 60 s (issue 1960). Timed on the dev desktop
// beside other workers' suites (up to 327 node processes), the old per-test
// build took a median 3.3 s and at worst 28.7 s in 222 runs; this one build
// took 14.9 to 29.0 s in six. 180 s is the budget git-service.test.ts gives
// every real-git block (issue 1937): almost four times the worst ever seen.
beforeAll(() => {
  template = tempDir('sb-wtfin-tpl-');
  const remoteAt = path.join(template, 'remote.git');
  const repoAt = path.join(template, 'myrepo');
  fs.mkdirSync(repoAt);
  git(template, 'init', '-q', '--bare', '-b', 'main', remoteAt);
  git(repoAt, 'init', '-q', '-b', 'main');
  git(repoAt, 'config', 'user.name', 't');
  git(repoAt, 'config', 'user.email', 't@t');
  git(repoAt, 'config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(repoAt, '.gitignore'), 'node_modules/\n');
  git(repoAt, 'add', '.gitignore');
  commit(repoAt, 'a.txt', 'one\ntwo\nthree\n', 'init');
  git(repoAt, 'remote', 'add', 'origin', remoteAt);
  git(repoAt, 'push', '-q', '-u', 'origin', 'main');
  git(repoAt, 'remote', 'set-head', 'origin', 'main');
  fs.mkdirSync(path.join(repoAt, 'node_modules', 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(repoAt, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
}, 180_000);

// ⏱ 60 s, not vitest's 10 s hook default (issue 1917). A copy and one git
// process since issue 1972: in the same timed runs it took a median 0.2 s and
// at worst 1.3 s in 222.
beforeEach(() => {
  base = copyGitFixture(template, 'sb-wtfin-', ['myrepo']);
  remote = path.join(base, 'remote.git');
  repo = path.join(base, 'myrepo');
  records = [
    {
      id: 'p1',
      name: 'myrepo',
      color: '#5e9fe6',
      commonDir: path.join(repo, '.git'),
      primaryPath: repo,
      hiddenWorktrees: [],
      sharedDirs: ['node_modules'],
    },
  ];
  ghCalls = [];
  ghAnswer = () => ({ ok: true, out: '[]', err: '' });
}, 60_000);

/** move main on (in the primary checkout) and publish it */
function advanceMain(file = 'b.txt', text = 'bee\n'): void {
  commit(repo, file, text, `main: ${file}`);
  git(repo, 'push', '-q', 'origin', 'main');
}

// ⏱ 120 s (issue 1917): with the desktop's CPU at 100% under other workers'
// suites, the slowest test here took 53.5 s against the 60 s it had. A real
// hang still fails, just later.
// ⏱ Then 240 s (issue 1972): in the timed runs above, "a base on a second
// remote" took 81.1 and 82.7 s with this budget lifted, two thirds of 120 s,
// and its per-test hook is now about a second of that. 240 s is about three
// times the worst measured.
describe('WorktreeFinisher', { timeout: 240_000 }, () => {
  it('counts ahead / behind and the lines a worktree changes, committed or not', async () => {
    const wt = addWorktree('feat/stats');
    commit(wt, 'c.txt', 'x\ny\n', 'two lines');
    fs.writeFileSync(path.join(wt, 'a.txt'), 'one\nTWO\nthree\n'); // uncommitted: +1 -1
    advanceMain();
    git(repo, 'fetch', '-q');
    const stats = await finisher().stats('p1');
    expect(stats).toMatchObject({ projectId: 'p1', hasRemote: true, base: 'origin/main' });
    const s = stats?.worktrees.find((x) => pathKey(x.path) === pathKey(wt));
    expect(s).toMatchObject({ base: 'origin/main', ahead: 1, behind: 1, added: 3, removed: 1 });
    // never pushed (issue 1667): its one commit is not pushed; main, pushed, has none
    expect(s?.unpushed).toBe(1);
    expect(stats?.worktrees.find((x) => pathKey(x.path) === pathKey(gitPath(repo)))?.unpushed).toBe(0);
    // when it was last worked in, for an empty box's "last used" (issue 1884),
    // the main checkout too: its `.git` is a folder, and a commit moves it
    // git's own spelling of the main checkout: on a runner whose temp folder
    // is an 8.3 short name (RUNNER~1), `repo` as made is not what git lists
    for (const where of [wt, gitPath(repo)]) {
      const row = stats?.worktrees.find((x) => pathKey(x.path) === pathKey(where));
      const listed = (stats?.worktrees ?? []).map((x) => x.path).join(' | ');
      expect(row, `no stats row for ${where}; listed: ${listed}`).toBeDefined();
      const touched = row?.lastTouched;
      expect(typeof touched, `lastTouched for ${where}`).toBe('number');
      expect(Math.abs((touched ?? 0) - Date.now())).toBeLessThan(10 * 60_000);
    }
  });

  it('Update from main merges the base in, and says when there is nothing to bring', async () => {
    const wt = addWorktree('feat/update');
    commit(wt, 'c.txt', 'mine\n', 'mine');
    advanceMain();
    const f = finisher();
    const r = await f.update('p1', wt);
    expect(r).toEqual({ kind: 'merged', base: 'origin/main', commits: 1 });
    expect(fs.readFileSync(path.join(wt, 'b.txt'), 'utf8')).toBe('bee\n');
    // a merge, not a rebase: the branch's own commit is still its own
    expect(git(wt, 'log', '--format=%s', '-1', 'HEAD^2')).toBe('main: b.txt');
    expect(await f.update('p1', wt)).toEqual({ kind: 'up-to-date', base: 'origin/main' });
  });

  it('Update refuses uncommitted work and lists the files; nothing is stashed or touched', async () => {
    const wt = addWorktree('feat/dirty');
    advanceMain();
    fs.writeFileSync(path.join(wt, 'a.txt'), 'changed\n');
    const r = await finisher().update('p1', wt);
    expect(r).toMatchObject({ kind: 'refused', code: 'dirty', files: ['a.txt'] });
    expect(fs.readFileSync(path.join(wt, 'a.txt'), 'utf8')).toBe('changed\n');
    expect(fs.existsSync(path.join(wt, 'b.txt'))).toBe(false);
  });

  it('on conflicts the folder is LEFT mid-merge with the files listed, and Abort puts it back', async () => {
    const wt = addWorktree('feat/clash');
    commit(wt, 'a.txt', 'one\nmine\nthree\n', 'mine');
    advanceMain('a.txt', 'one\ntheirs\nthree\n');
    const f = finisher();
    const r = await f.update('p1', wt);
    expect(r).toEqual({ kind: 'conflicts', base: 'origin/main', files: ['a.txt'] });
    // never resolved silently: git's markers are in the file, the merge is open
    expect(fs.readFileSync(path.join(wt, 'a.txt'), 'utf8')).toContain('<<<<<<<');
    expect(await gitSvc.mergeInProgress(wt)).toBe(true);
    // a second update says a merge is already stopped there, and which files
    expect(await f.update('p1', wt)).toMatchObject({ kind: 'refused', code: 'merge-in-progress', files: ['a.txt'] });
    expect(await f.abortUpdate('p1', wt)).toBe(true);
    expect(await gitSvc.mergeInProgress(wt)).toBe(false);
    expect(fs.readFileSync(path.join(wt, 'a.txt'), 'utf8')).toBe('one\nmine\nthree\n');
  });

  describe("the project's own base (#1709)", () => {
    // ⏱ 60 s, the top-level hook's budget, not vitest's 10 s hook default
    // (issue 1960): a branch and a push, run after the top-level hook (eleven
    // git processes then, a copy since issue 1972). Timed on the dev desktop in seven full unit runs beside
    // other workers' suites (22 to 323 node processes, CPU at 99 to 100% for
    // most of the heaviest runs), it took over 10 s in 19 of 35 runs and 18.8 s
    // at worst, which is the "Hook timed out in 10000ms" four workers saw.
    beforeEach(() => {
      git(repo, 'branch', 'develop');
      git(repo, 'push', '-q', 'origin', 'develop');
    }, 60_000);

    it('a setting of develop means origin/develop: the numbers, Update and the PR target all follow it', async () => {
      records = [{ ...records[0], baseRef: 'develop' }];
      const wt = addWorktree('feat/on-dev', 'origin/develop');
      // develop moves on at origin; main does not
      git(repo, 'checkout', '-q', 'develop');
      commit(repo, 'd.txt', 'dev', 'develop: d.txt');
      git(repo, 'push', '-q', 'origin', 'develop');
      git(repo, 'checkout', '-q', 'main');
      const f = finisher();
      const stats = await f.stats('p1');
      expect(stats?.base).toBe('origin/develop');
      expect(stats?.worktrees.find((w) => pathKey(w.path) === pathKey(wt))?.behind).toBe(1);
      expect(await f.update('p1', wt)).toEqual({ kind: 'merged', base: 'origin/develop', commits: 1 });
      expect(fs.readFileSync(path.join(wt, 'd.txt'), 'utf8')).toBe('dev');
      expect((await f.prContext('p1', wt))?.base).toBe('develop');
      ghAnswer = (args) =>
        args[1] === 'create'
          ? { ok: true, out: 'https://github.com/o/r/pull/9', err: '' }
          : { ok: true, out: '[]', err: '' };
      await f.openPr({ projectId: 'p1', path: wt, title: 'On develop', body: '', draft: false });
      expect(ghCalls.find((c) => c.args[1] === 'create')?.args).toContain('--base=develop');
    });

    it('a base on a second remote: Update fetches THAT remote, and the PR goes into the bare branch name (#1723)', async () => {
      // upstream: a second bare remote whose develop moves on after we last fetched it
      const upstream = path.join(base, 'upstream.git');
      git(base, 'init', '-q', '--bare', '-b', 'main', upstream);
      git(repo, 'remote', 'add', 'upstream', upstream);
      git(repo, 'push', '-q', 'upstream', 'develop');
      git(repo, 'fetch', '-q', 'upstream');
      const other = path.join(base, 'other');
      git(base, 'clone', '-q', '-b', 'develop', upstream, other);
      git(other, 'config', 'user.name', 't');
      git(other, 'config', 'user.email', 't@t');
      commit(other, 'u.txt', 'up', 'upstream: u.txt');
      git(other, 'push', '-q', 'origin', 'develop');
      records = [{ ...records[0], baseRef: 'upstream/develop' }];
      const wt = addWorktree('feat/on-upstream', 'upstream/develop');
      const f = finisher();
      expect((await f.stats('p1'))?.base).toBe('upstream/develop');
      // the bare `git fetch` this used to run reached origin only: upstream/develop stayed stale
      expect(await f.update('p1', wt)).toEqual({ kind: 'merged', base: 'upstream/develop', commits: 1 });
      expect(fs.readFileSync(path.join(wt, 'u.txt'), 'utf8')).toBe('up');
      expect((await f.prContext('p1', wt))?.base).toBe('develop');
      ghAnswer = (args) =>
        args[1] === 'create'
          ? { ok: true, out: 'https://github.com/o/r/pull/9', err: '' }
          : { ok: true, out: '[]', err: '' };
      await f.openPr({ projectId: 'p1', path: wt, title: 'On upstream', body: '', draft: false });
      expect(ghCalls.find((c) => c.args[1] === 'create')?.args).toContain('--base=develop');
    });

    it('Update brings a single-branch clone’s base up to date too (#1723)', async () => {
      records = [{ ...records[0], baseRef: 'develop' }];
      const wt = addWorktree('feat/narrow', 'origin/develop');
      // the clone's own fetch covers main alone, as `clone --single-branch` writes it
      git(repo, 'config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main');
      const other = path.join(base, 'other');
      git(base, 'clone', '-q', '-b', 'develop', remote, other);
      git(other, 'config', 'user.name', 't');
      git(other, 'config', 'user.email', 't@t');
      commit(other, 'n.txt', 'narrow', 'develop: n.txt');
      git(other, 'push', '-q', 'origin', 'develop');
      expect(await finisher().update('p1', wt)).toEqual({ kind: 'merged', base: 'origin/develop', commits: 1 });
      expect(fs.readFileSync(path.join(wt, 'n.txt'), 'utf8')).toBe('narrow');
    });

    it('prTarget strips the base’s own remote, the longest one first', () => {
      expect(prTarget('upstream/develop', ['origin', 'upstream'])).toBe('develop');
      expect(prTarget('team/a/main', ['team', 'team/a'])).toBe('main');
      expect(prTarget('origin/release/2', ['origin'])).toBe('release/2');
      // a local base, and a remote list git could not give
      expect(prTarget('develop', ['origin'])).toBe('develop');
      expect(prTarget('origin/main', [])).toBe('main');
    });

    it('a setting that names nothing any more falls back to the default', async () => {
      records = [{ ...records[0], baseRef: 'deleted-long-ago' }];
      const wt = addWorktree('feat/gone');
      const f = finisher();
      expect((await f.stats('p1'))?.base).toBe('origin/main');
      expect((await f.prContext('p1', wt))?.base).toBe('main');
    });
  });

  it('refuses a folder that is not one of the project’s worktrees', async () => {
    const f = finisher();
    expect(await f.update('p1', path.join(base, 'elsewhere'))).toMatchObject({ kind: 'refused', code: 'no-worktree' });
    expect(await f.update('nope', repo)).toMatchObject({ kind: 'refused', code: 'no-worktree' });
    expect(await f.update('p1', 'relative/path')).toMatchObject({ kind: 'refused', code: 'no-worktree' });
    expect(await f.removeCheck('p1', repo)).toBeNull(); // the primary checkout is never removable
  });

  describe('Push & open pull request', () => {
    it('checks gh FIRST: missing or signed out pushes nothing', async () => {
      const wt = addWorktree('feat/nogh');
      commit(wt, 'c.txt', 'x\n', 'x');
      ghAnswer = () => ({ ok: false, out: '', err: '', failure: 'missing' });
      const r = await finisher().openPr({ projectId: 'p1', path: wt, title: 'T', body: 'B', draft: false });
      expect(r).toMatchObject({ kind: 'refused', code: 'gh-missing' });
      expect(() => git(remote, 'rev-parse', '--verify', 'refs/heads/feat/nogh')).toThrow();

      ghAnswer = () => ({ ok: false, out: '', err: 'To get started with GitHub CLI, please run:  gh auth login', failure: 'auth' });
      expect(await finisher().openPr({ projectId: 'p1', path: wt, title: 'T', body: 'B', draft: false })).toMatchObject({
        kind: 'refused',
        code: 'gh-auth',
      });
    });

    it('pushes the branch with an upstream, then asks gh for a PR into the base with the body on stdin', async () => {
      const wt = addWorktree('feat/pr');
      commit(wt, 'c.txt', 'x\n', 'x');
      let created = false;
      ghAnswer = (args) => {
        if (args[1] === 'create') {
          created = true;
          return { ok: true, out: 'https://github.com/o/r/pull/7\n', err: '' };
        }
        return {
          ok: true,
          out: created ? JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', isDraft: true }]) : '[]',
          err: '',
        };
      };
      const body = 'Line "one"\n$HOME and 100%\n';
      const r = await finisher().openPr({ projectId: 'p1', path: wt, title: 'Fix it', body, draft: true });
      expect(r).toEqual({ kind: 'opened', pr: { number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', draft: true } });
      // on the remote, and tracking it
      expect(git(remote, 'rev-parse', 'refs/heads/feat/pr')).toBe(git(wt, 'rev-parse', 'HEAD'));
      expect(git(wt, 'rev-parse', '--abbrev-ref', '@{u}')).toBe('origin/feat/pr');
      const create = ghCalls.find((c) => c.args[1] === 'create')!;
      expect(create.args).toEqual([
        'pr', 'create', '--head=feat/pr', '--base=main', '--title=Fix it', '--body-file=-', '--draft',
      ]);
      expect(create.input).toBe(body);
    });

    it('an open PR for the branch gets the new commits pushed to it, never a second PR', async () => {
      const wt = addWorktree('feat/has-pr');
      commit(wt, 'c.txt', 'x\n', 'new work');
      const open = { number: 3, url: 'https://github.com/o/r/pull/3', state: 'OPEN', isDraft: false };
      ghAnswer = () => ({ ok: true, out: JSON.stringify([open]), err: '' });
      const f = finisher();
      expect((await f.prContext('p1', wt))?.existing?.number).toBe(3);
      const r = await f.openPr({ projectId: 'p1', path: wt, title: 'T', body: '', draft: false });
      expect(r).toMatchObject({ kind: 'opened', pr: { number: 3 } });
      expect(ghCalls.some((c) => c.args[1] === 'create')).toBe(false);
      expect(git(remote, 'rev-parse', 'refs/heads/feat/has-pr')).toBe(git(wt, 'rev-parse', 'HEAD'));
    });

    it('refuses a title with nothing in it', async () => {
      const wt = addWorktree('feat/notitle');
      expect(await finisher().openPr({ projectId: 'p1', path: wt, title: '  ', body: '', draft: false })).toMatchObject({
        kind: 'refused',
        code: 'bad-request',
      });
    });
  });

  describe('Merge into main locally', () => {
    it('is refused while the repo has a remote (a PR is the merge)', async () => {
      const wt = addWorktree('feat/local');
      expect(await finisher().mergeLocal('p1', wt)).toMatchObject({ kind: 'refused', code: 'has-remote' });
    });

    it('without a remote, merges the branch into main in the primary checkout', async () => {
      git(repo, 'remote', 'remove', 'origin');
      const wt = addWorktree('feat/local', 'main');
      commit(wt, 'c.txt', 'x\n', 'feature');
      const r = await finisher().mergeLocal('p1', wt);
      expect(r).toEqual({ kind: 'merged', base: 'main' });
      expect(fs.readFileSync(path.join(repo, 'c.txt'), 'utf8')).toBe('x\n');
      expect(git(repo, 'log', '--format=%s', '-1', 'HEAD^2')).toBe('feature');
    });

    it('a conflict is aborted, never left in the primary checkout, and the files are named', async () => {
      git(repo, 'remote', 'remove', 'origin');
      const wt = addWorktree('feat/local', 'main');
      commit(wt, 'a.txt', 'one\nmine\nthree\n', 'mine');
      commit(repo, 'a.txt', 'one\ntheirs\nthree\n', 'theirs');
      const r = await finisher().mergeLocal('p1', wt);
      expect(r).toMatchObject({ kind: 'refused', code: 'conflicts', files: ['a.txt'] });
      expect(await gitSvc.mergeInProgress(repo)).toBe(false);
      expect(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('one\ntheirs\nthree\n');
    });
  });

  describe('Remove worktree', () => {
    it('refuses uncommitted work and lists it, unless the user insists', async () => {
      const wt = addWorktree('feat/rm-dirty');
      fs.writeFileSync(path.join(wt, 'new.txt'), 'unsaved\n');
      const f = finisher();
      const check = await f.removeCheck('p1', wt);
      expect(check?.dirty).toEqual(['new.txt']);
      expect(await f.remove({ projectId: 'p1', path: wt, force: false, keepBranch: true })).toMatchObject({
        kind: 'refused',
        code: 'dirty',
        files: ['new.txt'],
      });
      expect(fs.existsSync(path.join(wt, 'new.txt'))).toBe(true);
      const r = await f.remove({ projectId: 'p1', path: wt, force: true, keepBranch: true });
      expect(r).toMatchObject({ kind: 'removed', branchKept: 'feat/rm-dirty' });
      expect(fs.existsSync(wt)).toBe(false);
    });

    // Issue 1770: git cannot write `.git/worktrees/` from two places at once in
    // one repository (issue 1701), and a finish's remove used to run beside a
    // build's add. With the queue the two share, the remove waits for the add
    // to END. The add is held open on purpose, so the order is not luck.
    it('a remove waits its turn behind a worktree build in the same repository (issue 1770)', async () => {
      const wt = addWorktree('feat/rm-queued');
      const order: string[] = [];
      let openGate!: () => void;
      const gate = new Promise<void>((r) => (openGate = r));
      let addStarted!: () => void;
      const adding = new Promise<void>((r) => (addStarted = r));
      let removeQueued!: () => void;
      const queuedBehind = new Promise<void>((r) => (removeQueued = r));
      const queue = new (class extends RepoGitQueue {
        private steps = 0;
        override run<T>(at: string, step: () => Promise<T>): Promise<T> {
          if (++this.steps === 2) removeQueued();
          return super.run(at, step);
        }
      })();
      // the build's git: the real one, with its add held at the gate
      const buildGit = Object.assign(Object.create(gitSvc) as GitService, {
        worktreeAdd: async (...args: Parameters<GitService['worktreeAdd']>) => {
          order.push('add start');
          addStarted();
          await gate;
          const r = await gitSvc.worktreeAdd(...args);
          order.push('add end');
          return r;
        },
      });
      const finishGit = Object.assign(Object.create(gitSvc) as GitService, {
        worktreeRemove: async (...args: Parameters<GitService['worktreeRemove']>) => {
          order.push('remove start');
          const r = await gitSvc.worktreeRemove(...args);
          order.push('remove end');
          return r;
        },
      });
      let built!: (phase: string) => void;
      const buildDone = new Promise<string>((r) => (built = r));
      const store = {
        listProjects: () => records.map((p) => ({ ...p })),
        upsertProject: (p: ProjectRecord) => {
          records = records.map((x) => (x.id === p.id ? { ...p } : x));
          return true;
        },
      };
      const jobs = new WorktreeJobs({
        git: buildGit,
        store,
        root: () => path.join(base, 'app-wts'),
        log,
        queue,
        emit: (j) => {
          if (j.phase === 'ready' || j.phase === 'failed') built(j.phase);
        },
      });
      const f = new WorktreeFinisher({ git: finishGit, gh, log, store, queue });

      expect(await jobs.start({ projectId: 'p1', branch: 'feat/built', newBranch: true, runSetup: false })).not.toBeNull();
      await adding;
      const removing = f.remove({ projectId: 'p1', path: wt, force: false, keepBranch: true });
      // the remove reaches the queue (or, without one, runs to the end)
      await Promise.race([queuedBehind, removing]);
      expect(order).toEqual(['add start']);
      openGate();
      expect(await removing).toMatchObject({ kind: 'removed' });
      expect(await buildDone).toBe('ready');
      expect(order).toEqual(['add start', 'add end', 'remove start', 'remove end']);
      expect(fs.existsSync(wt)).toBe(false);
    });

    it('says when the branch has commits not on main and no merged PR, and keeps it by default', async () => {
      const wt = addWorktree('feat/rm-unmerged');
      commit(wt, 'c.txt', 'x\n', 'not on main');
      ghAnswer = () => ({ ok: true, out: '[]', err: '' });
      const f = finisher();
      const check = await f.removeCheck('p1', wt);
      expect(check).toMatchObject({ unmerged: 1, mergedPr: false, branch: 'feat/rm-unmerged', base: 'main' });
      const r = await f.remove({ projectId: 'p1', path: wt, force: false, keepBranch: true });
      expect(r).toMatchObject({ kind: 'removed', branchDeleted: false, branchKept: 'feat/rm-unmerged' });
      // the folder went; the commits stayed
      expect(git(repo, 'log', '--format=%s', '-1', 'feat/rm-unmerged')).toBe('not on main');
      expect((await gitSvc.worktreeList(repo))?.some((w) => pathKey(w.path) === pathKey(wt))).toBe(false);
    });

    it('a merged PR is reported (a squash leaves the commits "not on main" for ever), but only for the tip it merged', async () => {
      const wt = addWorktree('feat/rm-merged');
      commit(wt, 'c.txt', 'x\n', 'squashed elsewhere');
      const tip = git(wt, 'rev-parse', 'HEAD');
      const merged = (sha: string) => () => ({
        ok: true,
        out: JSON.stringify([
          { number: 9, url: 'https://github.com/o/r/pull/9', state: 'MERGED', isDraft: false, headRefOid: sha },
        ]),
        err: '',
      });
      ghAnswer = merged(tip);
      expect(await finisher().removeCheck('p1', wt)).toMatchObject({ unmerged: 1, mergedPr: true });
      // work added after the merge (or a reused branch name) is NOT covered by that PR
      commit(wt, 'd.txt', 'later\n', 'after the squash');
      expect(await finisher().removeCheck('p1', wt)).toMatchObject({ unmerged: 2, mergedPr: false });
    });

    it('a dry run checks everything and changes nothing', async () => {
      const wt = addWorktree('feat/rm-dry');
      fs.writeFileSync(path.join(wt, 'new.txt'), 'unsaved\n');
      const f = finisher();
      expect(await f.remove({ projectId: 'p1', path: wt, force: false, keepBranch: true, dryRun: true })).toMatchObject({
        kind: 'refused',
        code: 'dirty',
      });
      expect(await f.remove({ projectId: 'p1', path: wt, force: true, keepBranch: true, dryRun: true })).toEqual({
        kind: 'ready',
      });
      expect(fs.existsSync(path.join(wt, 'new.txt'))).toBe(true);
    });

    it('when git refuses after the unlink, the shared folder is linked back', async () => {
      const wt = addWorktree('feat/rm-locked');
      await linkDir(path.join(repo, 'node_modules'), path.join(wt, 'node_modules'));
      git(repo, 'worktree', 'lock', wt); // git will not remove a locked worktree
      const r = await finisher().remove({ projectId: 'p1', path: wt, force: false, keepBranch: true });
      expect(r).toMatchObject({ kind: 'refused', code: 'git-failed' });
      expect(await isLink(path.join(wt, 'node_modules'))).toBe(true);
      expect(fs.existsSync(path.join(repo, 'node_modules', 'pkg', 'index.js'))).toBe(true);
      git(repo, 'worktree', 'unlock', wt);
    });

    it('deletes the branch only when the user unticks Keep', async () => {
      const wt = addWorktree('feat/rm-delete');
      commit(wt, 'c.txt', 'x\n', 'x');
      const r = await finisher().remove({ projectId: 'p1', path: wt, force: false, keepBranch: false });
      expect(r).toMatchObject({ kind: 'removed', branchDeleted: true });
      expect(() => git(repo, 'rev-parse', '--verify', 'refs/heads/feat/rm-delete')).toThrow();
    });

    it('UNLINKS the shared folder before deleting anything: the primary’s node_modules survives (#916)', async () => {
      const wt = addWorktree('feat/rm-linked');
      await linkDir(path.join(repo, 'node_modules'), path.join(wt, 'node_modules'));
      // and one more link, deeper, that the settings do not name
      await linkDir(path.join(repo, 'node_modules'), path.join(wt, 'deep', 'er', 'mods'));
      expect(await isLink(path.join(wt, 'node_modules'))).toBe(true);
      const f = finisher();
      expect((await f.removeCheck('p1', wt))?.links).toEqual(expect.arrayContaining(['node_modules', 'deep/er/mods']));
      // the deep link sits in an untracked folder: that is uncommitted work
      const r = await f.remove({ projectId: 'p1', path: wt, force: true, keepBranch: true });
      expect(r).toMatchObject({ kind: 'removed' });
      expect(fs.existsSync(wt)).toBe(false);
      expect(fs.readFileSync(path.join(repo, 'node_modules', 'pkg', 'index.js'), 'utf8')).toBe('module.exports = 1;\n');
    });

    it('refuses when a different checkout now sits at that path', async () => {
      const wt = addWorktree('feat/rm-swapped');
      fs.rmSync(wt, { recursive: true, force: true });
      fs.mkdirSync(wt, { recursive: true });
      git(wt, 'init', '-q', '-b', 'main');
      fs.writeFileSync(path.join(wt, 'precious.txt'), 'not ours\n');
      const r = await finisher().remove({ projectId: 'p1', path: wt, force: true, keepBranch: true });
      expect(r).toMatchObject({ kind: 'refused', code: 'other-checkout' });
      expect(fs.readFileSync(path.join(wt, 'precious.txt'), 'utf8')).toBe('not ours\n');
    });

    it('forgets the app’s records of it (made, hidden, what it was for)', async () => {
      const wt = addWorktree('feat/rm-records');
      const k = pathKey(wt);
      const main = pathKey(repo);
      records[0] = {
        ...records[0],
        made: [k],
        hiddenWorktrees: [k],
        purposes: { [k]: 'Fix it' },
        worktreeOrder: [k, main],
      };
      await finisher().remove({ projectId: 'p1', path: wt, force: false, keepBranch: true });
      expect(records[0].made).toBeUndefined();
      expect(records[0].hiddenWorktrees).toEqual([]);
      expect(records[0].purposes).toBeUndefined();
      // issue 1869: it drops out of the user's order; the rest keep theirs
      expect(records[0].worktreeOrder).toEqual([main]);
    });
  });

  it('notices a worktree removed outside the app: a missing folder hides its section, an unlisted one loses its records', async () => {
    const wt = addWorktree('feat/gone');
    const k = pathKey(wt);
    const ghost = pathKey(path.join(base, 'wts', 'never-listed'));
    records[0] = { ...records[0], made: [k, ghost], purposes: { [k]: 'Gone', [ghost]: 'Ghost' } };
    fs.rmSync(wt, { recursive: true, force: true }); // deleted by hand: git now calls it prunable
    const list = (await gitSvc.worktreeList(repo)) as WorktreeInfo[];
    expect(list.find((w) => pathKey(w.path) === k)?.prunable).toBe(true);
    const shown = finisher().noticeGone('p1', list, records[0]);
    expect(shown.some((w) => pathKey(w.path) === k)).toBe(false);
    expect(shown.some((w) => w.primary)).toBe(true);
    // prunable could be an unplugged drive: kept; never listed at all: dropped
    expect(records[0].made).toEqual([k]);
    expect(records[0].purposes).toEqual({ [k]: 'Gone' });
    git(repo, 'worktree', 'prune');
    finisher().noticeGone('p1', (await gitSvc.worktreeList(repo)) as WorktreeInfo[], records[0]);
    expect(records[0].made).toBeUndefined();
    expect(records[0].purposes).toBeUndefined();
  });

  it('drops a worktree git no longer lists out of the user’s order (issue 1869), even one made outside the app', async () => {
    const ghost = pathKey(path.join(base, 'wts', 'removed-in-a-terminal'));
    // git's spelling, as the window saves it: the order's keys come from the
    // sections, which come from this same worktree list. `repo` itself can be
    // an 8.3 short name (`RUNNER~1` on CI) that git spells long.
    const main = pathKey(gitPath(repo));
    records[0] = { ...records[0], worktreeOrder: [ghost, main] };
    finisher().noticeGone('p1', (await gitSvc.worktreeList(repo)) as WorktreeInfo[], records[0]);
    expect(records[0].worktreeOrder).toEqual([main]);
  });

  it('never forgets a worktree recorded while the list was being read', async () => {
    const before = { ...records[0] };
    const list = (await gitSvc.worktreeList(repo)) as WorktreeInfo[];
    const fresh = pathKey(path.join(base, 'wts', 'just-made'));
    records[0] = { ...records[0], made: [fresh] }; // a build recorded it after the read
    finisher().noticeGone('p1', list, before);
    expect(records[0].made).toEqual([fresh]);
  });

  describe('the clean-up list (#1666)', () => {
    const named = (l: CleanupList | null, wt: string): CleanupWorktree | undefined =>
      l?.worktrees.find((w) => pathKey(w.path) === pathKey(wt));

    it('checks every worktree but the main folder, each the way Remove worktree checks one', async () => {
      const onBase = addWorktree('feat/clean-on-base');
      const ahead = addWorktree('feat/clean-ahead');
      commit(ahead, 'c.txt', 'x\n', 'not on main');
      const dirty = addWorktree('feat/clean-dirty');
      fs.writeFileSync(path.join(dirty, 'new.txt'), 'not committed\n');
      const list = await finisher().cleanupList('p1');
      expect(list).toMatchObject({ projectId: 'p1', base: 'main' });
      expect(list?.worktrees).toHaveLength(3);
      expect(list?.worktrees.some((w) => pathKey(w.path) === pathKey(repo))).toBe(false);
      expect(named(list, onBase)).toMatchObject({
        branch: 'feat/clean-on-base',
        dirty: [],
        unmerged: 0,
        detached: false,
        mergedPrNumber: null,
      });
      expect(named(list, ahead)).toMatchObject({ dirty: [], unmerged: 1, mergedPr: false });
      expect(named(list, dirty)).toMatchObject({ dirty: ['new.txt'], unmerged: 0 });
      // when the folder last changed: a real time, about now
      const touched = named(list, onBase)?.lastTouched ?? null;
      expect(touched).not.toBeNull();
      expect(Math.abs(Date.now() - (touched ?? 0))).toBeLessThan(10 * 60_000);
    });

    it('names the merged pull request, and only for the tip it merged', async () => {
      const wt = addWorktree('feat/clean-merged');
      commit(wt, 'c.txt', 'x\n', 'squashed elsewhere');
      const tip = git(wt, 'rev-parse', 'HEAD');
      ghAnswer = () => ({
        ok: true,
        out: JSON.stringify([
          { number: 41, url: 'https://github.com/o/r/pull/41', state: 'MERGED', isDraft: false, headRefOid: tip },
        ]),
        err: '',
      });
      expect(named(await finisher().cleanupList('p1'), wt)).toMatchObject({
        unmerged: 1,
        mergedPr: true,
        mergedPrNumber: 41,
      });
      commit(wt, 'd.txt', 'later\n', 'after the squash');
      expect(named(await finisher().cleanupList('p1'), wt)).toMatchObject({
        unmerged: 2,
        mergedPr: false,
        mergedPrNumber: null,
      });
    });

    it('a detached worktree is asked about the commit it stands on', async () => {
      const at = path.join(base, 'wts', 'pool-1');
      git(repo, 'worktree', 'add', '-q', '--detach', at, 'origin/main');
      const pool = gitPath(at);
      const list = await finisher().cleanupList('p1');
      expect(named(list, pool)).toMatchObject({ branch: null, detached: true, dirty: [], unmerged: 0, mergedPr: null });
      // work committed on the detached HEAD is work main lacks
      commit(pool, 'c.txt', 'x\n', 'loose commit');
      expect(named(await finisher().cleanupList('p1'), pool)).toMatchObject({ detached: true, unmerged: 1 });
      // ...and nothing else has it, which is what a removal nobody is asked about reads (issue 2147)
      expect(await finisher().removeCheck('p1', pool)).toMatchObject({ branch: null, loose: 1 });
      git(pool, 'branch', 'keeps-it');
      expect(await finisher().removeCheck('p1', pool)).toMatchObject({ branch: null, loose: 0 });
    });

    it('a removal that names the commit it checked is refused once the worktree has moved, and the branch stays', async () => {
      const wt = addWorktree('feat/clean-moved');
      const f = finisher();
      const seen = named(await f.cleanupList('p1'), wt);
      expect(seen).toMatchObject({ unmerged: 0, head: git(wt, 'rev-parse', 'HEAD') });
      // a session commits after the list was read: clean tree, new work
      commit(wt, 'late.txt', 'late\n', 'after the list was read');
      const moved = await f.remove({
        projectId: 'p1',
        path: wt,
        force: false,
        keepBranch: false,
        expectHead: seen?.head ?? '',
      });
      expect(moved).toEqual({ kind: 'refused', code: 'changed' });
      expect(fs.existsSync(wt)).toBe(true);
      expect(git(repo, 'log', '--format=%s', '-1', 'feat/clean-moved')).toBe('after the list was read');
      // on the commit it was checked on, the same request goes through
      const now = git(wt, 'rev-parse', 'HEAD');
      const gone = await f.remove({ projectId: 'p1', path: wt, force: false, keepBranch: true, expectHead: now });
      expect(gone).toMatchObject({ kind: 'removed' });
      expect(fs.existsSync(wt)).toBe(false);
    });

    it('GitHub not answering, or a repo with no remote, is never a merged pull request', async () => {
      const wt = addWorktree('feat/clean-gh');
      commit(wt, 'c.txt', 'x\n', 'not on main');
      ghAnswer = () => ({ ok: false, out: '', err: 'gh: not logged in' });
      expect(named(await finisher().cleanupList('p1'), wt)).toMatchObject({
        unmerged: 1,
        mergedPr: null,
        mergedPrNumber: null,
      });
      git(repo, 'remote', 'remove', 'origin');
      const calls = ghCalls.length;
      expect(named(await finisher().cleanupList('p1'), wt)).toMatchObject({ mergedPr: false, mergedPrNumber: null });
      // with no remote there is nobody to ask
      expect(ghCalls.length).toBe(calls);
    });

    it('says when it was last worked in: a commit moves it, though the folder itself did not change', async () => {
      const wt = addWorktree('feat/clean-touched');
      const long = new Date('2020-01-01T00:00:00Z');
      const gitDir = git(wt, 'rev-parse', '--absolute-git-dir');
      for (const p of [wt, path.join(gitDir, 'HEAD'), path.join(gitDir, 'index')]) fs.utimesSync(p, long, long);
      const before = named(await finisher().cleanupList('p1'), wt)?.lastTouched ?? 0;
      expect(before).toBeLessThan(Date.UTC(2021, 0, 1));
      // a commit in a subfolder: the top folder's own time stays where it was
      commit(wt, 'deep/in/file.txt', 'x\n', 'deep');
      fs.utimesSync(wt, long, long);
      const after = named(await finisher().cleanupList('p1'), wt)?.lastTouched ?? 0;
      expect(Math.abs(Date.now() - after)).toBeLessThan(10 * 60_000);
    });

    it('a locked worktree is marked locked, and an unknown project is no list', async () => {
      const wt = addWorktree('feat/clean-locked');
      git(repo, 'worktree', 'lock', wt);
      expect(named(await finisher().cleanupList('p1'), wt)).toMatchObject({ locked: true, dirty: [], unmerged: 0 });
      expect(await finisher().cleanupList('nope')).toBeNull();
      expect(await finisher().cleanupList(7)).toBeNull();
    });
  });
});

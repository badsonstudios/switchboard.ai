// Building a worktree (#1506) against a REAL git and the real file system:
// where it lands, the branch it starts from, copy / share / setup, what a
// failure leaves behind, and the unlink-before-delete guarantee on the one
// cleanup path this step has (discarding a build whose setup failed).
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { GitService } from '../git/git-service';
import { BASE_FETCH_BUDGET_MS, forgetWorktree, runSetupCommand, WorktreeJobs, worktreeRootFor } from './worktree-jobs';
import { isLink } from './worktree-links';
import { pathKey, warningKey, type ProjectRecord, type WorktreeJob } from '../../shared/projects';
import type { Logger } from '../log/logger';
import { tempDir } from '../../test-temp-dirs';
import { copyGitFixture } from '../../test-git-fixture';

const gitSvc = new GitService();
const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log };

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

let repo: string;
let root: string;
let project: ProjectRecord;
let records: ProjectRecord[];
let events: WorktreeJob[];

function makeJobs(runSetup = runSetupCommand): WorktreeJobs {
  return new WorktreeJobs({
    git: gitSvc,
    store: {
      listProjects: () => records.map((p) => ({ ...p })),
      upsertProject: (p) => {
        records = records.map((x) => (x.id === p.id ? { ...p } : x));
        return true;
      },
    },
    root: () => root,
    log,
    emit: (j) => events.push(j),
    runSetup,
  });
}

/** resolves once the job reaches a resting phase; gives up after at least
 *  `withinMs` (counted in 25 ms waits, which a loaded machine only lengthens) */
async function settle(jobs: WorktreeJobs, id: string, withinMs = 15_000): Promise<WorktreeJob> {
  const resting = ['ready', 'failed', 'setup-failed'];
  for (let i = 0; i < withinMs / 25; i++) {
    const j = jobs.list().find((x) => x.id === id);
    if (j && resting.includes(j.phase)) return j;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('job never settled');
}

/** the repo, built once; every test gets a copy */
let template: string;

// ⏱ Built ONCE for the file and copied per test (issue 1972): three real git
// processes. As a `beforeEach` they took up to 19.8 s of their 30 s under load
// (issue 1960). Timed on the dev desktop beside other workers' suites (up to
// 327 node processes), the old per-test build took a median 5.5 s and at worst
// 13.3 s in 120 runs; this one build took 6.4 to 10.7 s in six. 90 s is about
// four and a half times the worst ever seen.
beforeAll(() => {
  template = tempDir('sb-wtjob-tpl-');
  const repoAt = path.join(template, 'myrepo');
  fs.mkdirSync(repoAt);
  git(repoAt, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repoAt, '.gitignore'), 'node_modules/\n.env\n');
  fs.mkdirSync(path.join(repoAt, 'src'));
  fs.writeFileSync(path.join(repoAt, 'src', 'a.ts'), 'export {};\n');
  git(repoAt, 'add', '.');
  git(repoAt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  // the ignored files a fresh worktree is missing
  fs.writeFileSync(path.join(repoAt, '.env'), 'SECRET=1\n');
  fs.mkdirSync(path.join(repoAt, 'node_modules', 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(repoAt, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
}, 90_000);

// ⏱ 30 s, the same budget as the tests below, not vitest's 10 s hook default
// (issue 1917, and issue 1770 for the nested one further down). A copy and one
// git process since issue 1972: in the same timed runs it took a median 0.5 s
// and at worst 2.4 s in 120.
beforeEach(() => {
  repo = path.join(copyGitFixture(template, 'sb-wtjob-', ['myrepo']), 'myrepo');
  root = tempDir('sb-wtroot-');
  project = {
    id: 'p1',
    name: 'myrepo',
    color: '#5e9fe6',
    commonDir: path.join(repo, '.git'),
    primaryPath: repo,
    hiddenWorktrees: [],
    copyFiles: ['.env', 'missing.txt'],
    sharedDirs: ['node_modules', 'src'],
  };
  records = [project];
  events = [];
}, 30_000);

describe('WorktreeJobs', { timeout: 30_000 }, () => {
  it('builds a new branch from the base, outside the repo, with copy and share, then hands it over once', async () => {
    const jobs = makeJobs();
    const started = await jobs.start({
      projectId: 'p1',
      branch: 'feat/one',
      newBranch: true,
      base: 'main',
      title: 'One',
      runSetup: true,
    });
    expect(started?.phase).toBe('creating');
    const done = await settle(jobs, started!.id);
    expect(done.phase).toBe('ready');
    // where it landed: <root>/<repo name>/<branch slug>
    expect(pathKey(done.path)).toBe(pathKey(path.join(root, 'myrepo', 'feat-one')));
    expect(git(done.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat/one');
    expect(git(done.path, 'rev-parse', 'HEAD')).toBe(git(repo, 'rev-parse', 'main'));
    // no upstream: a later push must not look like a push to main
    expect(() => git(done.path, 'rev-parse', '--abbrev-ref', '@{u}')).toThrow();
    // copy: the ignored .env arrived; the missing file is a warning, not a failure
    expect(fs.readFileSync(path.join(done.path, '.env'), 'utf8')).toBe('SECRET=1\n');
    expect(done.warnings).toContainEqual({ code: 'copy-missing', entry: 'missing.txt' });
    // share: node_modules is a link; the TRACKED src folder was refused
    expect(await isLink(path.join(done.path, 'node_modules'))).toBe(true);
    expect(fs.existsSync(path.join(done.path, 'node_modules', 'pkg', 'index.js'))).toBe(true);
    expect(done.warnings).toContainEqual({ code: 'share-not-ignored', entry: 'src' });
    expect(await isLink(path.join(done.path, 'src'))).toBe(false);
    // recorded as made by the app, in git's own spelling (what `worktree list`
    // answers, so the card drops FOUND even where the temp dir is an 8.3 name)
    expect(records[0].made).toEqual([pathKey(git(done.path, 'rev-parse', '--show-toplevel'))]);
    // the window starts the session exactly once
    expect(jobs.claim(done.id)?.title).toBe('One');
    expect(jobs.claim(done.id)).toBeNull();
    // it had warnings: the row stays on the card (noted) until dismissed (#1709)
    expect(jobs.list().map((j) => j.phase)).toEqual(['noted']);
    expect(jobs.dismiss(done.id)).toBe(true);
    expect(jobs.list()).toEqual([]);
    expect(events.map((e) => e.phase)).toEqual(
      expect.arrayContaining(['creating', 'copying', 'linking', 'ready', 'noted', 'done'])
    );
    // a local base is never fetched
    expect(events.map((e) => e.phase)).not.toContain('fetching');
  });

  it('a build with no warnings leaves the card when its session starts', async () => {
    records = [{ ...project, copyFiles: ['.env'], sharedDirs: ['node_modules'] }];
    const jobs = makeJobs();
    const j = await jobs.start({ projectId: 'p1', branch: 'feat/clean', newBranch: true, base: 'main', runSetup: false });
    const done = await settle(jobs, j!.id);
    expect(done.warnings).toEqual([]);
    expect(jobs.claim(done.id)?.phase).toBe('done');
    expect(jobs.list()).toEqual([]);
  });

  describe('rows kept for their warnings (#1709)', () => {
    /** a git that makes the folder at once, or never answers while `hang.on` */
    function fakeJobs(hang: { on: boolean }): WorktreeJobs {
      const ok = { ok: true, applied: 1 };
      return new WorktreeJobs({
        git: {
          worktreeAdd: async (_repo, o) => {
            if (hang.on) return new Promise(() => {});
            fs.mkdirSync(o.target, { recursive: true });
            return ok;
          },
          worktreeRemoveForce: async () => ok,
          worktreeList: async () => [],
          deleteBranch: async () => ok,
          revParse: async () => 'a'.repeat(40),
          isIgnored: async () => true,
          root: async (f) => f,
          remoteNames: async () => [],
          fetchBranch: async () => ok,
        },
        store: {
          listProjects: () => records.map((p) => ({ ...p })),
          upsertProject: (p) => {
            records = records.map((x) => (x.id === p.id ? { ...p } : x));
            return true;
          },
        },
        root: () => root,
        log,
        emit: (j) => events.push(j),
      });
    }

    it('only the latest eight stay, and they never count toward the build limit', async () => {
      records = [{ ...project, copyFiles: ['missing.txt'], sharedDirs: [] }];
      const hang = { on: false };
      const jobs = fakeJobs(hang);
      const ids: string[] = [];
      for (let i = 0; i < 9; i++) {
        const j = await jobs.start({ projectId: 'p1', branch: `noted-${i}`, newBranch: true, runSetup: false });
        const done = await settle(jobs, j!.id);
        expect(jobs.claim(done.id)?.phase).toBe('noted');
        ids.push(done.id);
      }
      expect(jobs.list().map((j) => j.id)).toEqual(ids.slice(1));
      // eight kept rows and sixteen builds still running: only the builds count
      hang.on = true;
      for (let i = 0; i < 16; i++) {
        expect(await jobs.start({ projectId: 'p1', branch: `busy-${i}`, newBranch: true, runSetup: false })).not.toBeNull();
      }
      expect(await jobs.start({ projectId: 'p1', branch: 'one-too-many', newBranch: true, runSetup: false })).toBeNull();
    });

    /** a finished build whose session has started, with a warning per missing file */
    async function notedJob(jobs: WorktreeJobs, branch: string): Promise<WorktreeJob> {
      const j = await jobs.start({ projectId: 'p1', branch, newBranch: true, runSetup: false });
      return jobs.claim((await settle(jobs, j!.id)).id)!;
    }

    it('some of the notes can be dismissed: the job goes with its last (issue 2175)', async () => {
      records = [{ ...project, copyFiles: ['one.txt', 'two.txt'], sharedDirs: [] }];
      const jobs = fakeJobs({ on: false });
      const j = await notedJob(jobs, 'feat/two');
      const [one, two] = j.warnings.map(warningKey);
      expect(jobs.dismiss(j.id, ['not one of its notes'])).toBe(false);
      expect(jobs.dismiss(j.id, [one])).toBe(true);
      expect(jobs.list().map((x) => x.warnings.map((w) => w.entry))).toEqual([['two.txt']]);
      // the window hears of it
      expect(events.at(-1)).toMatchObject({ phase: 'noted', warnings: [{ entry: 'two.txt' }] });
      expect(jobs.dismiss(j.id, [two])).toBe(true);
      expect(jobs.list()).toEqual([]);
      expect(events.at(-1)?.phase).toBe('done');
    });

    it('notes go with their worktree, and only then (issue 2175)', async () => {
      records = [{ ...project, copyFiles: ['missing.txt'], sharedDirs: [] }];
      const jobs = fakeJobs({ on: false });
      const kept = await notedJob(jobs, 'feat/kept');
      const removed = await notedJob(jobs, 'feat/removed');
      // the folder in the spelling the card matches worktrees by
      expect(records[0].made).toEqual([kept.key, removed.key]);
      jobs.dropGone('p1');
      expect(jobs.list()).toHaveLength(2);
      // what removing it, and finding it gone, both write
      records = [forgetWorktree(records[0], removed.key!)];
      jobs.dropGone('another project');
      expect(jobs.list()).toHaveLength(2);
      jobs.dropGone('p1');
      expect(jobs.list().map((x) => x.id)).toEqual([kept.id]);
      expect(events.at(-1)).toMatchObject({ id: removed.id, phase: 'done' });
    });
  });

  // ⏱ The test BODIES here, measured alone for the first time (issue 2059;
  // the 56.5 s seen in issue 1972 was body and hook together). Probe hooks
  // timed 85 bodies on the dev desktop in 17 rounds of this file: beside other
  // workers, beside 64 CPU spinners on its 32 cores, and beside a full unit
  // suite (up to 99 node processes). Bodies took a median 0.8 s and at worst
  // 4.8 s, while the hook below took at worst 14.2 s. That load never reached
  // the hook's worst ever (78.1 s, issue 1960), so the budget is extrapolated:
  // the largest body-to-hook ratio seen was 0.66 (the hung-fetch case), which
  // puts a body at about 52 s on that hook's worst day. 120 s is 2.3 times
  // that, the margin the hook itself was given. `settle` and the hung-fetch
  // case's waits stop 20 s short of it, so a stuck job still fails with its
  // own message rather than vitest's.
  const REMOTE_BASE_MS = 120_000;
  const WAIT_MS = REMOTE_BASE_MS - 20_000;

  describe('a base on a remote is fetched first (#1709)', { timeout: REMOTE_BASE_MS }, () => {
    let origin: string;
    /** a second clone that moves origin's develop on, as a teammate would */
    let mate: string;

    beforeEach(() => {
      const there = tempDir('sb-wtorigin-');
      origin = path.join(there, 'origin.git');
      mate = path.join(there, 'mate');
      git(there, 'init', '-q', '--bare', '-b', 'main', origin);
      git(repo, 'remote', 'add', 'origin', origin);
      git(repo, 'branch', 'develop');
      git(repo, 'push', '-q', 'origin', 'main', 'develop');
      git(repo, 'fetch', '-q', 'origin');
      git(there, 'clone', '-q', '-b', 'develop', origin, mate);
      fs.writeFileSync(path.join(mate, 'new.txt'), 'from a teammate');
      git(mate, 'add', 'new.txt');
      git(mate, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'teammate');
      git(mate, 'push', '-q', 'origin', 'develop');
      // 30 s, the tests' own budget, rather than vitest's 10 s hook default
      // (issue 1770): nine git processes, two of them pushes and one a clone,
      // and on the dev desktop with other suites running that passed 10 s.
      // The same call git-service.test.ts made for its setup.
      // ⏱ Then 90 s (issue 1917): with the desktop's CPU at 100% under other
      // workers' suites, this hook ran out of 30 s twice in one run. The
      // top-level hook above never took more than 9.1 s in 40 timed runs, so
      // the time was this hook's nine processes.
      // ⏱ Then 180 s (issue 1960): it ran out of 90 s once in a later run.
      // Timed in seven full unit runs beside other workers' suites (22 to 323
      // node processes, CPU at 99 to 100% for most of the heaviest runs), it
      // took 10 to 50 s on the lighter runs and 51 to 78.1 s on the heaviest:
      // 87% of 90 s. 180 s is 2.3 times the worst measured, the same budget
      // git-service.test.ts gives every real-git block (issue 1937).
    }, 180_000);

    it('fetches origin/develop, so the worktree starts at its tip, not the stale copy', async () => {
      const stale = git(repo, 'rev-parse', 'origin/develop');
      const tip = git(mate, 'rev-parse', 'HEAD');
      expect(stale).not.toBe(tip);
      const jobs = makeJobs();
      const j = await jobs.start({
        projectId: 'p1',
        branch: 'feat/dev',
        newBranch: true,
        base: 'origin/develop',
        runSetup: false,
      });
      expect(j?.phase).toBe('fetching');
      expect(j?.detail).toBe('origin/develop');
      const done = await settle(jobs, j!.id, WAIT_MS);
      expect(done.phase).toBe('ready');
      expect(git(done.path, 'rev-parse', 'HEAD')).toBe(tip);
      expect(git(repo, 'rev-parse', 'origin/develop')).toBe(tip);
      expect(done.warnings.filter((w) => w.code === 'fetch-failed')).toEqual([]);
      expect(events.map((e) => e.phase)).toEqual(expect.arrayContaining(['fetching', 'creating', 'ready']));
    });

    it('cannot reach the remote: a warning, and the worktree is made from the local copy (fail-open)', async () => {
      const stale = git(repo, 'rev-parse', 'origin/develop');
      // a remote that is not there: fails at once, never asks for anything
      git(repo, 'remote', 'set-url', 'origin', path.join(tempDir('sb-wtgone-'), 'nothing-here.git'));
      records = [{ ...project, copyFiles: [], sharedDirs: [] }];
      const jobs = makeJobs();
      const j = await jobs.start({
        projectId: 'p1',
        branch: 'feat/offline',
        newBranch: true,
        base: 'origin/develop',
        runSetup: false,
      });
      const done = await settle(jobs, j!.id, WAIT_MS);
      expect(done.phase).toBe('ready');
      expect(git(done.path, 'rev-parse', 'HEAD')).toBe(stale);
      const w = done.warnings.find((x) => x.code === 'fetch-failed');
      expect(w?.entry).toBe('origin/develop');
      // "Fails at once" is git's own refusal, not the fetch budget running out.
      // That used to be a stopwatch (under 20 s, issue 2059), which a loaded
      // desktop can fail with the code working; the reason the warning carries
      // says the same thing without a clock. A budget kill reads "git did not
      // finish within 30s" (the hung-fetch case below), and a budget spent
      // before git even ran is GitService's own "could not enumerate this
      // repository's own configuration" refusal; this must be git's last word
      // about the missing remote, "...and the repository exists."
      expect(w?.detail).not.toMatch(/did not finish within/);
      expect(w?.detail).toMatch(/the repository exists/);
      // the note survives the session starting, until dismissed
      expect(jobs.claim(done.id)?.phase).toBe('noted');
      expect(jobs.list().map((x) => x.warnings.map((y) => y.code))).toEqual([['fetch-failed']]);
      expect(jobs.dismiss(done.id)).toBe(true);
      expect(jobs.list()).toEqual([]);
    });

    it('a clone that fetches only main (single-branch) still gets the latest origin/develop (#1723)', async () => {
      // what `git clone --single-branch` writes: the remote's own fetch
      // covers main alone, so a bare `fetch origin develop` would not move
      // origin/develop and the worktree would start from the stale copy
      git(repo, 'config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main');
      const tip = git(mate, 'rev-parse', 'HEAD');
      expect(git(repo, 'rev-parse', 'origin/develop')).not.toBe(tip);
      records = [{ ...project, copyFiles: [], sharedDirs: [] }];
      const jobs = makeJobs();
      const j = await jobs.start({
        projectId: 'p1',
        branch: 'feat/narrow',
        newBranch: true,
        base: 'origin/develop',
        runSetup: false,
      });
      const done = await settle(jobs, j!.id, WAIT_MS);
      expect(done.phase).toBe('ready');
      expect(done.warnings).toEqual([]);
      expect(git(done.path, 'rev-parse', 'HEAD')).toBe(tip);
      expect(git(repo, 'rev-parse', 'origin/develop')).toBe(tip);
    });

    describe('a fetch that never answers (#1723)', () => {
      const realSetTimeout = globalThis.setTimeout;
      /** real time, whatever the faked clock says: the stand-in and git are real processes */
      async function waitFor(ok: () => boolean, what: string): Promise<void> {
        for (let i = 0; i < WAIT_MS / 25; i++) {
          if (ok()) return;
          await new Promise((r) => realSetTimeout(r, 25));
        }
        throw new Error(`never happened: ${what}`);
      }
      const alive = (pid: number): boolean => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };

      afterEach(() => {
        vi.useRealTimers();
      });

      it('is stopped at BASE_FETCH_BUDGET_MS, and the worktree is made from the local copy', async () => {
        const stale = git(repo, 'rev-parse', 'origin/develop');
        records = [{ ...project, copyFiles: [], sharedDirs: [] }];
        // "git" is a stand-in: every command goes to the real git, except
        // `fetch`, which says where it is and then never answers
        const dir = tempDir('sb-wthang-');
        const marker = path.join(dir, 'fetch.pid');
        const script = path.join(dir, 'hanging-git.js');
        fs.writeFileSync(
          script,
          [
            "const { spawnSync } = require('child_process');",
            "const fs = require('fs');",
            'const [marker, ...args] = process.argv.slice(2);',
            'let i = 0;',
            "while (i < args.length && args[i].startsWith('-')) i += args[i] === '-c' ? 2 : 1;",
            "if (args[i] === 'fetch') {",
            '  fs.writeFileSync(marker, String(process.pid));',
            '  setInterval(() => {}, 1000);',
            // a case that dies before moving the clock must not leave it
            // running, so it leaves on its own once the test's budget is
            // over, and says so: leaving never passes for a kill
            `  setTimeout(() => { fs.writeFileSync(marker + '.gave-up', ''); process.exit(0); }, ${REMOTE_BASE_MS + 30_000});`,
            '} else {',
            "  const r = spawnSync('git', args, { stdio: 'inherit' });",
            '  process.exit(r.status === null ? 1 : r.status);',
            '}',
          ].join('\n')
        );
        const jobs = new WorktreeJobs({
          git: new GitService({ file: process.execPath, prefixArgs: [script, marker] }),
          store: {
            listProjects: () => records.map((p) => ({ ...p })),
            upsertProject: (p) => {
              records = records.map((x) => (x.id === p.id ? { ...p } : x));
              return true;
            },
          },
          root: () => root,
          log,
          emit: (j) => events.push(j),
        });
        // the service's budget runs on a clock this test moves
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const j = await jobs.start({
          projectId: 'p1',
          branch: 'feat/hung',
          newBranch: true,
          base: 'origin/develop',
          runSetup: false,
        });
        expect(j?.phase).toBe('fetching');
        await waitFor(() => fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') !== '', 'the fetch hanging');
        const pid = Number(fs.readFileSync(marker, 'utf8'));
        expect(alive(pid)).toBe(true);
        vi.advanceTimersByTime(BASE_FETCH_BUDGET_MS);
        const resting = ['ready', 'failed', 'setup-failed'];
        await waitFor(() => resting.includes(jobs.list().find((x) => x.id === j!.id)?.phase ?? ''), 'the build going on');
        const done = jobs.list().find((x) => x.id === j!.id)!;
        expect(done.phase).toBe('ready');
        expect(git(done.path, 'rev-parse', 'HEAD')).toBe(stale);
        const w = done.warnings.find((x) => x.code === 'fetch-failed');
        expect(w?.entry).toBe('origin/develop');
        expect(w?.detail).toMatch(/within 30s/);
        // killed, not just abandoned: gone, and not by its own exit
        await waitFor(() => !alive(pid), 'the hung fetch being killed');
        expect(fs.existsSync(`${marker}.gave-up`), 'the stand-in left on its own; nothing killed it').toBe(false);
      });
    });

    it('an existing branch, a local base, or no base is never fetched', async () => {
      records = [{ ...project, copyFiles: [], sharedDirs: [] }];
      git(repo, 'branch', 'kept');
      const jobs = makeJobs();
      for (const req of [
        { branch: 'kept', newBranch: false },
        { branch: 'feat/local', newBranch: true, base: 'develop' },
        { branch: 'feat/head', newBranch: true },
      ]) {
        const j = await jobs.start({ projectId: 'p1', runSetup: false, ...req });
        expect(j?.phase).toBe('creating');
        expect((await settle(jobs, j!.id, WAIT_MS)).phase).toBe('ready');
      }
      expect(events.map((e) => e.phase)).not.toContain('fetching');
    });
  });

  it.runIf(process.platform === 'win32')(
    'records the worktree in git’s spelling when the folder was named by its 8.3 short name (Windows CI)',
    async (ctx) => {
      const long = path.join(tempDir('sb-wtshort-'), 'a-rather-long-folder-name');
      fs.mkdirSync(long);
      const short = execFileSync(
        'powershell',
        ['-NoProfile', '-Command', `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${long}').ShortPath`],
        { encoding: 'utf8' }
      ).trim();
      if (!short || pathKey(short) === pathKey(long)) ctx.skip(); // 8.3 names are off on this drive
      root = short;
      const jobs = makeJobs();
      const j = await jobs.start({ projectId: 'p1', branch: 'feat/short', newBranch: true, runSetup: false });
      const done = await settle(jobs, j!.id);
      expect(done.phase).toBe('ready');
      const listed = (await gitSvc.worktreeList(repo))!.find((w) => !w.primary)!;
      // the card draws FOUND unless `made` holds exactly what git lists
      expect(records[0].made).toEqual([pathKey(listed.path)]);
    }
  );

  it('checks out an existing branch', async () => {
    git(repo, 'branch', 'old-work');
    const jobs = makeJobs();
    const j = await jobs.start({ projectId: 'p1', branch: 'old-work', newBranch: false, runSetup: false });
    const done = await settle(jobs, j!.id);
    expect(done.phase).toBe('ready');
    expect(git(done.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('old-work');
  });

  it('made for a PM (issue 2355): says so to the window, and its name is kept as no purpose', async () => {
    git(repo, 'branch', 'docs');
    const jobs = makeJobs();
    const j = await jobs.start({ projectId: 'p1', branch: 'docs', newBranch: false, title: 'PM: Shop 2', runSetup: false, for: 'pm' });
    const done = await settle(jobs, j!.id);
    expect(done).toMatchObject({ phase: 'ready', for: 'pm', title: 'PM: Shop 2' });
    expect(records[0].made).toHaveLength(1);
    expect(records[0].purposes).toBeUndefined();
    expect(jobs.claim(done.id)).toMatchObject({ for: 'pm', key: done.key });
  });

  it("reports git's own words when it refuses, and leaves nothing behind", async () => {
    git(repo, 'branch', 'taken');
    const jobs = makeJobs();
    const j = await jobs.start({ projectId: 'p1', branch: 'taken', newBranch: true, base: 'main', runSetup: false });
    const done = await settle(jobs, j!.id);
    expect(done.phase).toBe('failed');
    expect(done.detail).toMatch(/already exists/);
    expect(fs.existsSync(done.path)).toBe(false);
    expect(records[0].made).toBeUndefined();
    expect(jobs.dismiss(done.id)).toBe(true);
    expect(jobs.list()).toEqual([]);
  });

  it('never reuses a folder: the next free name beside it', async () => {
    fs.mkdirSync(path.join(root, 'myrepo', 'feat-two'), { recursive: true });
    const jobs = makeJobs();
    const j = await jobs.start({ projectId: 'p1', branch: 'feat/two', newBranch: true, runSetup: false });
    const done = await settle(jobs, j!.id);
    expect(path.basename(done.path)).toBe('feat-two-2');
  });

  it('refuses a worktree folder inside the repo (decision 2)', async () => {
    records = [{ ...project, worktreeRoot: path.join(repo, 'wts') }];
    const jobs = makeJobs();
    expect(await jobs.start({ projectId: 'p1', branch: 'x', newBranch: true, runSetup: false })).toBeNull();
    expect(worktreeRootFor(records[0], root)).toBeNull();
  });

  it("a root that is the folder holding the repo takes '<repo>.worktrees', never the repo itself (review)", async () => {
    records = [{ ...project, worktreeRoot: path.dirname(repo) }];
    expect(pathKey(worktreeRootFor(records[0], root)!)).toBe(pathKey(path.join(path.dirname(repo), 'myrepo.worktrees')));
    // and a `..` cannot walk back into the repo
    expect(worktreeRootFor({ ...project, worktreeRoot: path.join(repo, '..', 'myrepo', 'x') }, root)).toBeNull();
    const jobs = makeJobs();
    const j = await jobs.start({ projectId: 'p1', branch: 'feat/up', newBranch: true, runSetup: false });
    const done = await settle(jobs, j!.id);
    expect(done.phase).toBe('ready');
    expect(pathKey(path.dirname(done.path))).toBe(pathKey(path.join(path.dirname(repo), 'myrepo.worktrees')));
  });

  it('two builds started at once never pick the same folder (review)', async () => {
    const jobs = makeJobs();
    const [a, b] = await Promise.all([
      jobs.start({ projectId: 'p1', branch: 'feat/same', newBranch: true, runSetup: false }),
      jobs.start({ projectId: 'p1', branch: 'feat-same', newBranch: true, runSetup: false }),
    ]);
    expect(pathKey(a!.path)).not.toBe(pathKey(b!.path));
    expect((await settle(jobs, a!.id)).phase).toBe('ready');
    expect((await settle(jobs, b!.id)).phase).toBe('ready');
  });

  // Issue 1701: the test above failed once on Linux CI with the second build
  // `failed`. Git cannot run two `git worktree add` in one repository at once:
  // one reads the other's half-made `.git/worktrees/<name>/` and dies ("failed
  // to read .git/worktrees/feat-same/commondir"). So the git step queues, and
  // this asserts the queue rather than hoping for the race to lose.
  it('one repository runs one git worktree step at a time, and a failed one does not hold up the next (issue 1701)', async () => {
    records = [{ ...project, copyFiles: [], sharedDirs: [] }];
    let inFlight = 0;
    let most = 0;
    const order: string[] = [];
    const ok = { ok: true, applied: 1 };
    const jobs = new WorktreeJobs({
      git: {
        worktreeAdd: async (_repo, o) => {
          inFlight++;
          most = Math.max(most, inFlight);
          order.push(`start ${path.basename(o.target)}`);
          // long enough for the other build to arrive while this one runs
          await new Promise((r) => setTimeout(r, 30));
          order.push(`end ${path.basename(o.target)}`);
          inFlight--;
          if (path.basename(o.target) === 'first') throw new Error('git fell over');
          fs.mkdirSync(o.target, { recursive: true });
          return ok;
        },
        worktreeRemoveForce: async () => ok,
        worktreeList: async () => [],
        deleteBranch: async () => ok,
        revParse: async () => 'a'.repeat(40),
        isIgnored: async () => true,
        root: async (f) => f,
        remoteNames: async () => [],
        fetchBranch: async () => ok,
      },
      store: { listProjects: () => records.map((p) => ({ ...p })), upsertProject: () => true },
      root: () => root,
      log,
      emit: () => {},
    });
    const [a, b, c] = await Promise.all(
      ['first', 'second', 'third'].map((branch) => jobs.start({ projectId: 'p1', branch, newBranch: true, runSetup: false }))
    );
    expect((await settle(jobs, a!.id)).phase).toBe('failed');
    expect((await settle(jobs, b!.id)).phase).toBe('ready');
    expect((await settle(jobs, c!.id)).phase).toBe('ready');
    expect(most).toBe(1);
    // each one ENDED before the next began (in whichever order the three
    // starts reached git: their file-system checks race, and that is fine)
    expect(order).toHaveLength(6);
    for (let i = 0; i < 6; i += 2) {
      expect(order[i]).toMatch(/^start /);
      expect(order[i + 1]).toBe(order[i].replace('start', 'end'));
    }
  });

  it('refuses a branch that could become a flag', async () => {
    const jobs = makeJobs();
    expect(await jobs.start({ projectId: 'p1', branch: '-b', newBranch: true, runSetup: false })).toBeNull();
    expect(await jobs.start({ projectId: 'nope', branch: 'x', newBranch: true, runSetup: false })).toBeNull();
  });

  it('a failed setup keeps the worktree; discarding it unlinks node_modules FIRST and the real one survives', async () => {
    records = [{ ...project, setupCommand: 'node -e "process.exit(3)"' }];
    const jobs = makeJobs();
    const j = await jobs.start({ projectId: 'p1', branch: 'feat/bad', newBranch: true, base: 'main', runSetup: true });
    const failed = await settle(jobs, j!.id);
    expect(failed.phase).toBe('setup-failed');
    expect(failed.detail).toMatch(/code 3/);
    expect(await isLink(path.join(failed.path, 'node_modules'))).toBe(true);

    const discarding = jobs.discard(failed.id);
    // while it deletes, neither "Start session anyway" nor a second discard can act (review)
    expect(jobs.claim(failed.id)).toBeNull();
    expect(await jobs.discard(failed.id)).toBe(false);
    expect(await discarding).toBe(true);
    expect(fs.existsSync(failed.path)).toBe(false);
    // #916: the real node_modules the worktree linked to is untouched
    expect(fs.readFileSync(path.join(repo, 'node_modules', 'pkg', 'index.js'), 'utf8')).toContain('module.exports');
    // the brand-new branch had nothing on it, so it went too
    expect(git(repo, 'branch', '--list', 'feat/bad')).toBe('');
    expect(records[0].made ?? []).toEqual([]);
    expect(jobs.list()).toEqual([]);
  });

  it('a discard git refuses leaves every link in the worktree as it was (issue 2166)', async () => {
    records = [{ ...project, setupCommand: 'node -e "process.exit(3)"' }];
    const jobs = makeJobs();
    const j = await jobs.start({ projectId: 'p1', branch: 'feat/kept', newBranch: true, base: 'main', runSetup: true });
    const failed = await settle(jobs, j!.id);
    const hand = path.join(failed.path, 'by-hand');
    fs.symlinkSync(path.join(repo, 'node_modules'), hand, 'junction');
    const linked = async (): Promise<boolean[]> => [await isLink(hand), await isLink(path.join(failed.path, 'node_modules'))];
    git(repo, 'worktree', 'lock', '--reason', 'mine', failed.path);
    expect(await jobs.discard(failed.id)).toBe(false);
    expect(jobs.list()[0]).toMatchObject({
      phase: 'setup-failed',
      detail: 'this worktree is locked in git (mine); unlock it first (git worktree unlock)',
    });
    expect(await linked()).toEqual([true, true]);
    // the lock went on after the look: git refuses, and the links go back
    const list = vi.spyOn(gitSvc, 'worktreeList').mockResolvedValueOnce([]);
    expect(await jobs.discard(failed.id)).toBe(false);
    list.mockRestore();
    expect(jobs.list()[0].phase).toBe('setup-failed');
    expect(await linked()).toEqual([true, true]);
    // unlocked, it goes
    git(repo, 'worktree', 'unlock', failed.path);
    expect(await jobs.discard(failed.id)).toBe(true);
    expect(fs.existsSync(failed.path)).toBe(false);
    expect(fs.existsSync(path.join(repo, 'node_modules', 'pkg', 'index.js'))).toBe(true);
  });

  it('a discard that leaves only the folder builds nothing in it, and says what is where (issue 2166)', async () => {
    records = [{ ...project, setupCommand: 'node -e "process.exit(3)"' }];
    const jobs = makeJobs();
    const j = await jobs.start({ projectId: 'p1', branch: 'feat/left', newBranch: true, base: 'main', runSetup: true });
    const failed = await settle(jobs, j!.id);
    const remove = gitSvc.worktreeRemoveForce.bind(gitSvc);
    const half = vi.spyOn(gitSvc, 'worktreeRemoveForce').mockImplementation(async (...args) => {
      const r = await remove(...args);
      fs.mkdirSync(failed.path, { recursive: true });
      fs.writeFileSync(path.join(failed.path, 'held.log'), 'x');
      return { ...r, ok: false, reason: 'Permission denied' };
    });
    expect(await jobs.discard(failed.id)).toBe(false);
    half.mockRestore();
    expect(fs.readdirSync(failed.path)).toEqual(['held.log']);
    // no worktree is left to start in or to discard again: only words, to be dismissed
    expect(jobs.list()[0]).toMatchObject({ phase: 'failed', folderLeft: true });
    expect(jobs.claim(failed.id)).toBeNull();
    expect(await jobs.discard(failed.id)).toBe(false);
    const detail = jobs.list()[0].detail ?? '';
    for (const said of ['The new branch feat/left is still there.', failed.path, 'held.log', 'node_modules (now 1)', '.links-', 'Permission denied']) expect(detail).toContain(said);
    expect(records[0].made ?? []).toEqual([]);
    expect(fs.existsSync(path.join(repo, 'node_modules', 'pkg', 'index.js'))).toBe(true);
  });

  it('a failed setup can still start the session (claim), keeping the worktree', async () => {
    const jobs = makeJobs(async () => ({ ok: false, detail: 'setup exited with code 1: boom' }));
    records = [{ ...project, setupCommand: 'anything' }];
    const j = await jobs.start({ projectId: 'p1', branch: 'feat/anyway', newBranch: true, runSetup: true });
    const failed = await settle(jobs, j!.id);
    expect(failed.phase).toBe('setup-failed');
    expect(jobs.claim(failed.id)?.path).toBe(failed.path);
    expect(fs.existsSync(failed.path)).toBe(true);
  });

  it('skips setup when the dialog unticked it', async () => {
    let ran = false;
    const jobs = makeJobs(async () => {
      ran = true;
      return { ok: true, detail: '' };
    });
    records = [{ ...project, setupCommand: 'npm ci' }];
    const j = await jobs.start({ projectId: 'p1', branch: 'feat/quick', newBranch: true, runSetup: false });
    expect((await settle(jobs, j!.id)).phase).toBe('ready');
    expect(ran).toBe(false);
  });
});

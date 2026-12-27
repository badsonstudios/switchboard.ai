// The card's pull-request labels (issue 1667): one `gh pr list` per repo,
// matched to the worktree branches. Fake git and a fake `gh`, so nothing here
// touches the network, an account, or the machine's own git. The done-when:
// fail-open (missing, signed out, slow or failing gh = no labels, never an
// error), read-only (only `pr list`), and asked once for a burst of reads.
import { describe, it, expect, beforeEach } from 'vitest';
import { unpushedOf, WorktreeFinisher, PR_LABEL_TTL_MS, type FinishGit } from './worktree-finish';
import { REPO_PR_LIMIT, type GhRun, type GhRunner } from './gh-cli';
import type { ProjectRecord, WorktreeInfo } from '../../shared/projects';
import type { Logger } from '../log/logger';

const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log };

const wt = (path: string, branch: string | null, primary = false): WorktreeInfo => ({
  path,
  primary,
  branch,
  head: 'a'.repeat(40),
  detached: branch === null,
});

const project: ProjectRecord = {
  id: 'p1',
  name: 'r',
  color: '#5e9fe6',
  // a folder that does not exist: git runs from the common dir, which the fake ignores
  commonDir: '/nowhere/r/.git',
  primaryPath: '/nowhere/r',
  hiddenWorktrees: [],
};

let remotes: string[] | null;
let list: WorktreeInfo[] | null;
let ghCalls: Array<{ args: string[]; budgetMs?: number }>;
let ghAnswer: (args: string[]) => GhRun | Promise<GhRun>;

const git = {
  remoteNames: async () => remotes,
  worktreeList: async () => list,
  branches: async () => ({ local: [], remote: [], defaultBase: 'origin/main' }),
} as unknown as FinishGit;

const gh: GhRunner = async (args, _cwd, opts) => {
  ghCalls.push({ args, ...(opts?.budgetMs !== undefined ? { budgetMs: opts.budgetMs } : {}) });
  return ghAnswer(args);
};

function finisher(): WorktreeFinisher {
  return new WorktreeFinisher({
    git,
    gh,
    log,
    store: { listProjects: () => [project], upsertProject: () => true },
  });
}

const TIP = 'a'.repeat(40);
const row = (number: number, headRefName: string, state: string, isDraft = false, extra: Record<string, unknown> = {}) => ({
  number,
  url: `https://github.com/o/r/pull/${number}`,
  state,
  isDraft,
  headRefName,
  headRefOid: TIP,
  isCrossRepository: false,
  ...extra,
});

beforeEach(() => {
  remotes = ['origin'];
  list = [
    wt('/nowhere/r', 'main', true),
    wt('/nowhere/wts/a', 'feat/a'),
    wt('/nowhere/wts/b', 'feat/b'),
    wt('/nowhere/wts/c', 'feat/c'),
    wt('/nowhere/wts/d', null),
  ];
  ghCalls = [];
  ghAnswer = () => ({
    ok: true,
    err: '',
    out: JSON.stringify([row(7, 'feat/a', 'OPEN', true), row(5, 'feat/b', 'MERGED'), row(2, 'main', 'MERGED')]),
  });
});

describe('WorktreeFinisher.pullRequests (issue 1667)', () => {
  it('matches one repo-wide list to the worktree branches: a PR, or null for none', async () => {
    const r = await finisher().pullRequests('p1');
    expect(r).toEqual({
      projectId: 'p1',
      branches: {
        'feat/a': { number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', draft: true, headSha: TIP },
        'feat/b': { number: 5, url: 'https://github.com/o/r/pull/5', state: 'MERGED', draft: false, headSha: TIP },
        'feat/c': null,
      },
      open: [{ number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', draft: true, headSha: TIP }],
      // the rest of the same list: an item's pull request is found here once its worktree is gone (issue 2257)
      settled: [5, 2].map((n) => ({ number: n, url: `https://github.com/o/r/pull/${n}`, state: 'MERGED', draft: false, headSha: TIP })),
    });
    // the base branch (main on the primary) and a detached head get no label
    expect(r && 'main' in r.branches).toBe(false);
    expect(ghCalls).toHaveLength(1);
    // read-only, and time-boxed
    expect(ghCalls[0].args.slice(0, 2)).toEqual(['pr', 'list']);
    expect(ghCalls[0].budgetMs).toBeGreaterThan(0);
    expect(ghCalls[0].budgetMs).toBeLessThanOrEqual(10_000);
  });

  it.each<[string, GhRun]>([
    ['missing', { ok: false, out: '', err: '', failure: 'missing' }],
    ['signed out', { ok: false, out: '', err: 'gh auth login', failure: 'auth' }],
    ['slow', { ok: false, out: '', err: '', failure: 'timeout' }],
    ['failing', { ok: false, out: '', err: 'no GitHub remote', failure: 'failed' }],
    ['talking nonsense', { ok: true, out: '<html>', err: '' }],
  ])('answers null (no labels at all) when gh is %s', async (_why, answer) => {
    ghAnswer = () => answer;
    expect(await finisher().pullRequests('p1')).toBeNull();
  });

  it('answers null when gh throws, rather than an error', async () => {
    ghAnswer = () => {
      throw new Error('boom');
    };
    expect(await finisher().pullRequests('p1')).toBeNull();
  });

  it('says nothing for a reused branch name, or a branch only a fork has a PR for', async () => {
    ghAnswer = () => ({
      ok: true,
      err: '',
      out: JSON.stringify([
        // merged long ago at another commit: this feat/b is new work with the old name
        row(5, 'feat/b', 'MERGED', false, { headRefOid: 'b'.repeat(40) }),
        row(6, 'feat/c', 'OPEN', false, { isCrossRepository: true }),
      ]),
    });
    const r = await finisher().pullRequests('p1');
    expect(r?.branches).toEqual({ 'feat/a': null });
  });

  it('also answers the open ones no worktree is on, from the same one list (issue 2250)', async () => {
    ghAnswer = () => ({
      ok: true,
      err: '',
      out: JSON.stringify([
        row(9, 'feat/gone', 'OPEN'),
        row(8, 'feat/also-gone', 'MERGED'),
        row(6, 'patch-1', 'OPEN', false, { isCrossRepository: true }),
        row(4, 'feat/evil', 'OPEN', false, { url: 'https://evil.example/o/r/pull/4' }),
      ]),
    });
    const r = await finisher().pullRequests('p1');
    expect(r?.open?.map((p) => p.number)).toEqual([9, 6]);
    expect(r?.branches).toEqual({ 'feat/a': null, 'feat/b': null, 'feat/c': null });
    expect(ghCalls).toHaveLength(1);
  });

  it('asks nothing for a project with no worktree on a branch of its own', async () => {
    list = [wt('/nowhere/r', 'main', true)];
    expect(await finisher().pullRequests('p1')).toEqual({ projectId: 'p1', branches: {} });
    expect(ghCalls).toHaveLength(0);
  });

  it('never asks gh for a repo with no remote, or an unknown project', async () => {
    remotes = [];
    expect(await finisher().pullRequests('p1')).toBeNull();
    expect(await finisher().pullRequests('nope')).toBeNull();
    expect(ghCalls).toHaveLength(0);
  });

  it('asks once for a burst of reads, and again once the answer is old', async () => {
    const f = finisher();
    await Promise.all([f.pullRequests('p1'), f.pullRequests('p1'), f.pullRequests('p1')]);
    expect(ghCalls).toHaveLength(1);
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + PR_LABEL_TTL_MS + 1;
      await f.pullRequests('p1');
    } finally {
      Date.now = realNow;
    }
    expect(ghCalls).toHaveLength(2);
  });

  it('when the list is full, asks the missing branches one by one rather than calling them "no PR"', async () => {
    ghAnswer = (args) => {
      if (args.some((a) => a === '--head=feat/c')) {
        return {
          ok: true,
          err: '',
          out: JSON.stringify([{ number: 3, url: 'https://github.com/o/r/pull/3', state: 'CLOSED', isDraft: false, headRefOid: TIP }]),
        };
      }
      if (args.some((a) => a.startsWith('--head='))) return { ok: false, out: '', err: '', failure: 'timeout' };
      const many = Array.from({ length: REPO_PR_LIMIT }, (_, i) => row(1000 + i, `old/${i}`, 'MERGED'));
      return { ok: true, err: '', out: JSON.stringify([row(7, 'feat/a', 'OPEN'), ...many]) };
    };
    const r = await finisher().pullRequests('p1');
    expect(r?.branches['feat/a']?.number).toBe(7);
    expect(r?.branches['feat/c']).toEqual({ number: 3, url: 'https://github.com/o/r/pull/3', state: 'CLOSED', draft: false, headSha: TIP });
    // gh could not say for feat/b: no label, not "no PR"
    expect(r && 'feat/b' in r.branches).toBe(false);
    expect(ghCalls.every((c) => c.args[0] === 'pr' && c.args[1] === 'list')).toBe(true);
  });
});

describe('unpushedOf (issue 1667)', () => {
  it('is ahead of the upstream; never pushed, ahead of the base; upstream gone or unknown, null', () => {
    expect(unpushedOf({ upstream: 'set', ahead: 2 }, 9)).toBe(2);
    expect(unpushedOf({ upstream: 'set', ahead: 0 }, 9)).toBe(0);
    expect(unpushedOf({ upstream: 'none', ahead: 0 }, 4)).toBe(4);
    expect(unpushedOf({ upstream: 'none', ahead: 0 }, null)).toBeNull();
    expect(unpushedOf({ upstream: 'gone', ahead: 0 }, 4)).toBeNull();
    expect(unpushedOf(null, 4)).toBeNull();
  });
});

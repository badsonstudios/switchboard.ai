// The worktree figures are read once at a time per project (issue 2376). What
// they say is in `worktree-finish.test.ts`, on real git.
import fs from 'fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectRecord, WorktreeInfo } from '../../shared/projects';
import { gitLane } from '../git/git-gate';
import type { Logger } from '../log/logger';
import { STATS_BUDGET_MS, WorktreeFinisher, type FinishGit } from './worktree-finish';

const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log };
// folders that do not exist: git runs from the common dir, which the fake ignores
const project = (id: string): ProjectRecord => ({
  id,
  name: id,
  color: '#5e9fe6',
  commonDir: `/nowhere/${id}/.git`,
  primaryPath: `/nowhere/${id}`,
  hiddenWorktrees: [],
});
const wt = (path: string, branch: string): WorktreeInfo =>
  ({ path, branch, head: 'a'.repeat(40), primary: false, detached: false, bare: false, prunable: false });

let lists: number;
let lanes: Set<string>;
let ahead: number;
let merging: boolean;
let statuses: number;
/** lets the running reads go on */
let go: Array<() => void>;

const seen = <T>(v: T): Promise<T> => {
  lanes.add(gitLane());
  return Promise.resolve(v);
};
const git = {
  worktreeList: async (repo: string) => {
    lists++;
    lanes.add(gitLane());
    await new Promise<void>((r) => go.push(r));
    return [wt(`${repo}-w1`, 'w1')];
  },
  branches: () => seen({ local: [], remote: [], defaultBase: 'main', projectBase: null }),
  remoteNames: () => seen([]),
  aheadBehind: () => seen({ ahead, behind: 0 }),
  lineStats: () => seen({ added: 0, removed: 0 }),
  mergeInProgress: () => seen(merging),
  changedHidden: () => seen([]),
  // a git that hangs ends at the limit it was given, and one without a limit never does
  status: (_folder: string, _guardMs?: number, _stats?: boolean, limitMs?: number) =>
    new Promise((r) => {
      statuses++;
      if (limitMs !== undefined) setTimeout(() => r({ files: [], unreadable: 'too slow' }), limitMs);
    }),
  mergeAbort: () => seen({ ok: true, applied: 1 }),
} as unknown as FinishGit;

const finisher = (more: Partial<ConstructorParameters<typeof WorktreeFinisher>[0]> = {}): WorktreeFinisher =>
  new WorktreeFinisher({
    git,
    ...more,
    gh: async () => ({ ok: true, out: '[]', err: '' }),
    log,
    store: { listProjects: () => [project('p1'), project('p2')], upsertProject: () => true },
  });
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));
const letGo = async (): Promise<void> => {
  go.splice(0).forEach((f) => f());
  await settle();
};

beforeEach(() => {
  lists = 0;
  lanes = new Set();
  ahead = 1;
  merging = true;
  statuses = 0;
  go = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('WorktreeFinisher.stats, one at a time (issue 2376)', () => {
  it('requests during a read lead to one more after it, with figures from after they asked', async () => {
    const f = finisher();
    const first = f.stats('p1');
    await settle();
    const during = [f.stats('p1'), f.stats('p1'), f.stats('p1')];
    await settle();
    expect(lists).toBe(1);
    await letGo();
    expect((await first)?.worktrees[0].ahead).toBe(1);
    // the change those three asked about
    ahead = 5;
    await letGo();
    expect((await Promise.all(during)).map((s) => s?.worktrees[0].ahead)).toEqual([5, 5, 5]);
    expect(lists).toBe(2);
  });

  it('one project does not wait for another', async () => {
    const f = finisher();
    const both = [f.stats('p1'), f.stats('p2')];
    await settle();
    expect(lists).toBe(2);
    await letGo();
    expect((await Promise.all(both)).map((s) => s?.projectId)).toEqual(['p1', 'p2']);
  });

  it('they stand behind the reads somebody waits for, and an action on a worktree behind nothing', async () => {
    const f = finisher();
    const stats = f.stats('p1');
    await settle();
    await letGo();
    await stats;
    expect([...lanes]).toEqual(['figures']);
    lanes.clear();
    const done = f.abortUpdate('p1', '/nowhere/p1/.git-w1');
    await settle();
    await letGo();
    expect(await done).toBe(true);
    expect([...lanes]).toEqual(['step']);
  });

  it('a PM’s checkout whose status hangs costs the figures its own limit, and says nothing it does not know', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    merging = false;
    // a repository without a remote, and an item of a PM on the branch `w1`, which is checked out
    const f = finisher({
      git: { ...git, branches: () => seen({ local: ['main', 'w1'], remote: [], defaultBase: 'main', projectBase: null }) } as unknown as FinishGit,
      ownBase: () => 'w1',
    });
    const first = f.stats('p1');
    const second = f.stats('p1');
    await vi.waitFor(() => expect(go).toHaveLength(1));
    go.pop()!();
    await vi.waitFor(() => expect(statuses).toBe(1));
    vi.advanceTimersByTime(STATS_BUDGET_MS);
    const got = await first;
    expect(got?.worktrees[0]).toMatchObject({ into: 'w1', ahead: 1 });
    expect(got?.worktrees[0]).not.toHaveProperty('mergeBlocked');
    // the request that came during it is not stuck
    await vi.waitFor(() => expect(go).toHaveLength(1));
    void second;
  });

  it('a folder that does not even say whether it is there costs the figures no more than that', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const disk = vi.spyOn(fs.promises, 'stat').mockImplementation(() => new Promise(() => undefined));
    const f = finisher();
    const stuck = f.stats('p1');
    const later = f.stats('p1');
    // the project's folder, and then the worktree's
    vi.advanceTimersByTime(STATS_BUDGET_MS);
    await vi.waitFor(() => expect(go).toHaveLength(1));
    go.pop()!();
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    vi.advanceTimersByTime(STATS_BUDGET_MS);
    expect((await stuck)?.worktrees[0]).toMatchObject({ ahead: 1, lastTouched: null });
    // the drive is back, and the next request reads afresh
    disk.mockRestore();
    await vi.waitFor(() => expect(go).toHaveLength(1));
    ahead = 2;
    go.pop()!();
    expect((await later)?.worktrees[0].ahead).toBe(2);
  });

  it('no such project: nothing is asked', async () => {
    expect(await finisher().stats('nope')).toBeNull();
    expect(lists).toBe(0);
  });
});

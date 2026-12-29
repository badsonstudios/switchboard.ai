import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectRecord, ProjectStats, WorktreeInfo } from '../../../shared/projects';
import type { RailProject } from '../model/types';
import { FRESH_MS, projectReads } from './project-reads';

const record = (id: string, name = id): ProjectRecord => ({
  id,
  name,
  color: 'red',
  commonDir: `/code/${id}/.git`,
  primaryPath: `/code/${id}`,
  hiddenWorktrees: [],
});
const tree = (branch: string): WorktreeInfo[] =>
  [{ path: `/wt/${branch}`, branch, head: 'a', primary: false, detached: false, bare: false, prunable: false }];
const figures = (id: string, ahead: number): ProjectStats =>
  ({ projectId: id, hasRemote: false, base: 'main', worktrees: [{ path: `/wt/${id}`, ahead }] }) as unknown as ProjectStats;

/** A window, and git behind it. `hold` keeps the next answers of one kind back until they are let go. */
function setup(records: ProjectRecord[] = [record('a'), record('b')]) {
  const w = {
    records,
    screen: [] as RailProject[],
    stats: new Map<string, ProjectStats>(),
    asked: { list: 0, worktrees: [] as string[], stats: [] as string[] },
    worktrees: (id: string): Promise<WorktreeInfo[] | null> => Promise.resolve(tree(id)),
    figures: (id: string): Promise<ProjectStats | null> => Promise.resolve(figures(id, 1)),
    edits: 0,
  };
  const reads = projectReads({
    list: () => {
      w.asked.list++;
      return Promise.resolve(w.records);
    },
    worktrees: (id) => {
      w.asked.worktrees.push(id);
      return w.worktrees(id);
    },
    stats: (id) => {
      w.asked.stats.push(id);
      return w.figures(id);
    },
    shown: () => w.screen,
    show: (got) => void (w.screen = got),
    showStats: (id, got) => void w.stats.set(id, got),
    edits: () => w.edits,
  });
  const forget = (): void => void (w.asked = { list: 0, worktrees: [], stats: [] });
  return { w, reads, forget };
}

/** An answer that comes when it is told to. */
function held<T>(): { promise: Promise<T>; say(v: T): void } {
  let say!: (v: T) => void;
  const promise = new Promise<T>((r) => (say = r));
  return { promise, say };
}
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('projectReads: which projects are read (issue 2376)', () => {
  it('reads every project the first time, worktrees and figures', async () => {
    const { w, reads } = setup();
    await reads.refresh();
    expect(w.screen.map((p) => [p.id, p.worktrees?.[0].branch])).toEqual([['a', 'a'], ['b', 'b']]);
    await settle();
    expect([...w.stats.keys()]).toEqual(['a', 'b']);
  });

  it('named, only that project: the other keeps what it had and git is not asked about it', async () => {
    const { w, reads, forget } = setup();
    await reads.refresh();
    await settle();
    forget();
    w.worktrees = (id) => Promise.resolve(tree(`${id}-new`));
    await reads.refresh(['b']);
    await settle();
    expect(w.asked).toEqual({ list: 1, worktrees: ['b'], stats: ['b'] });
    expect(w.screen.map((p) => p.worktrees?.[0].branch)).toEqual(['a', 'b-new']);
  });

  it('with [], the records alone: no git at all', async () => {
    const { w, reads, forget } = setup();
    await reads.refresh();
    await settle();
    forget();
    w.records = [record('b'), record('a', 'Renamed')];
    await reads.refresh([]);
    await settle();
    expect(w.asked).toEqual({ list: 1, worktrees: [], stats: [] });
    expect(w.screen.map((p) => [p.name, p.worktrees?.[0].branch])).toEqual([['b', 'b'], ['Renamed', 'a']]);
  });

  it('a project that is not on screen yet is read whatever was asked for', async () => {
    const { w, reads, forget } = setup();
    await reads.refresh();
    await settle();
    forget();
    w.records = [...w.records, record('c')];
    await reads.refresh([]);
    await settle();
    expect(w.asked).toEqual({ list: 1, worktrees: ['c'], stats: ['c'] });
    expect(w.screen).toHaveLength(3);
  });

  it('a project git cannot read is still drawn, and one whose figures fail shows none', async () => {
    const { w, reads } = setup();
    w.worktrees = (id) => (id === 'a' ? Promise.reject(new Error('no')) : Promise.resolve(tree(id)));
    w.figures = () => Promise.reject(new Error('no'));
    await reads.refresh();
    await settle();
    expect(w.screen.map((p) => p.worktrees?.length ?? null)).toEqual([null, 1]);
    expect(w.stats.has('b')).toBe(false);
  });
});

describe('projectReads: an older answer never replaces a newer one', () => {
  it('a slow read of all lands beside the read of one that overtook it', async () => {
    const { w, reads } = setup();
    await reads.refresh();
    const slow = { a: held<WorktreeInfo[] | null>(), b: held<WorktreeInfo[] | null>() };
    w.worktrees = (id) => slow[id as 'a' | 'b'].promise;
    const all = reads.refresh();
    await settle();
    w.worktrees = () => Promise.resolve(tree('a-newest'));
    await reads.refresh(['a']);
    slow.a.say(tree('a-old'));
    slow.b.say(tree('b-new'));
    await all;
    expect(w.screen.map((p) => p.worktrees?.[0].branch)).toEqual(['a-newest', 'b-new']);
  });

  it('old figures that come last are dropped', async () => {
    const { w, reads } = setup([record('a')]);
    const slow = held<ProjectStats | null>();
    w.figures = () => slow.promise;
    await reads.refresh();
    w.figures = () => Promise.resolve(figures('a', 7));
    await reads.refresh(['a']);
    await settle();
    slow.say(figures('a', 1));
    await settle();
    expect(w.stats.get('a')?.worktrees[0].ahead).toBe(7);
  });

  it('figures that could not be read leave the ones on screen, and an answer that is late still lands', async () => {
    const { w, reads } = setup([record('a')]);
    await reads.refresh();
    await settle();
    const slow = held<ProjectStats | null>();
    w.figures = () => slow.promise;
    await reads.refresh(['a']);
    w.figures = () => Promise.resolve(null);
    await reads.refresh(['a']);
    await settle();
    expect(w.stats.get('a')?.worktrees[0].ahead).toBe(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    slow.say(figures('a', 3));
    await settle();
    expect(w.stats.get('a')?.worktrees[0].ahead).toBe(3);
  });

  it('records read before the user moved a card do not put it back, and the worktrees still land', async () => {
    const { w, reads } = setup();
    await reads.refresh();
    const slow = held<WorktreeInfo[] | null>();
    w.worktrees = () => slow.promise;
    const during = reads.refresh();
    await settle();
    w.edits++;
    w.screen = [w.screen[1], w.screen[0]];
    slow.say(tree('fresh'));
    await during;
    expect(w.screen.map((p) => [p.id, p.worktrees?.[0].branch])).toEqual([['b', 'fresh'], ['a', 'fresh']]);
  });
});

describe('projectReads: coming back to the window', () => {
  it('does not read what was read moments ago, and reads it once a little later', async () => {
    const { w, reads, forget } = setup();
    await reads.refresh();
    await settle();
    forget();
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(500);
      reads.comeBack();
    }
    await settle();
    expect(w.asked.worktrees).toEqual([]);
    expect(w.asked.stats).toEqual([]);
    // a commit made in a terminal meanwhile: it shows without another reason to look
    w.figures = (id) => Promise.resolve(figures(id, 9));
    await vi.advanceTimersByTimeAsync(FRESH_MS);
    expect(w.asked.stats).toEqual(['a', 'b']);
    expect(w.stats.get('a')?.worktrees[0].ahead).toBe(9);
    await vi.advanceTimersByTimeAsync(FRESH_MS * 5);
    expect(w.asked.stats).toHaveLength(2);
  });

  it('reads at once what is older than that', async () => {
    const { w, reads, forget } = setup();
    await reads.refresh();
    await vi.advanceTimersByTimeAsync(FRESH_MS);
    forget();
    reads.comeBack();
    await settle();
    expect(w.asked.worktrees).toEqual(['a', 'b']);
    expect(w.asked.stats).toEqual(['a', 'b']);
  });

  it('puts no read beside one under way: it waits until that one is no longer fresh', async () => {
    const { w, reads, forget } = setup([record('a')]);
    const slow = held<ProjectStats | null>();
    w.figures = () => slow.promise;
    await reads.refresh();
    await vi.advanceTimersByTimeAsync(FRESH_MS * 3);
    forget();
    reads.comeBack();
    await vi.advanceTimersByTimeAsync(FRESH_MS * 3);
    expect(w.asked.stats).toEqual([]);
    slow.say(figures('a', 1));
    await vi.advanceTimersByTimeAsync(FRESH_MS - 1);
    expect(w.asked.stats).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(w.asked.stats).toEqual(['a']);
  });

  it('a change reads at once, however fresh, and pays what was put off', async () => {
    const { w, reads, forget } = setup();
    await reads.refresh();
    await settle();
    reads.comeBack();
    forget();
    await reads.refresh(['a']);
    await vi.advanceTimersByTimeAsync(FRESH_MS * 2);
    // a for the change, b for the window; a not twice
    expect(w.asked.stats).toEqual(['a', 'b']);
  });

  it('a window that is gone reads nothing more', async () => {
    const { w, reads, forget } = setup();
    await reads.refresh();
    await settle();
    reads.comeBack();
    await settle();
    forget();
    reads.stop();
    await vi.advanceTimersByTimeAsync(FRESH_MS * 2);
    expect(w.asked.stats).toEqual([]);
  });
});

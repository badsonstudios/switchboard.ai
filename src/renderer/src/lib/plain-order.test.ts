// The first order of the plain sessions (issue 2257): what stood where on the
// screen of 0.8.167, read out of its projects, its groups and its orders.
//
// `plain-order.recorded.json`: 48 made-up workspaces, and in `screen` the order
// 0.8.167's OWN code (`railOrder`, tag v0.8.167) drew each in, pins and all.
import { describe, it, expect } from 'vitest';
import type { WorktreeInfo } from '../../../shared/projects';
import { railOrder } from './list-order';
import { firstPlainOrder, unansweredFolders, type OldArrangement, type OldProject, type OldSession } from './plain-order';
import recorded from './plain-order.recorded.json';

const old = (over: Partial<OldArrangement> = {}): OldArrangement => ({
  groupIds: ['g1', 'g2'],
  order: null,
  projects: [],
  starters: new Map(),
  reviews: new Map(),
  pms: new Set(),
  ...over,
});
const s = (id: string, over: Partial<OldSession> = {}): OldSession => ({ id, ...over });
const wt = (path: string, primary = false): WorktreeInfo => ({ path, primary, branch: path, head: 'a', detached: false });
const project = (id: string, worktrees: WorktreeInfo[] | null, over: Partial<OldProject> = {}): OldProject => ({
  id,
  commonDir: `/${id}/.git`,
  primaryPath: `/${id}`,
  hiddenWorktrees: [],
  worktrees,
  ...over,
});
const at = (id: string, folder: string, over: Partial<OldSession> = {}): OldSession =>
  s(id, { folder, autoKey: folder, repoKey: `/${folder.split('/')[1]}/.git`, ...over });

describe('firstPlainOrder', () => {
  it('the groups from top to bottom, then the folders two sessions shared, then the others', () => {
    const list = [
      s('one', { folder: '/one' }),
      s('f1', { folder: '/shared' }),
      s('in2', { groupId: 'g2' }),
      s('two', { folder: '/two' }),
      s('f2', { folder: '/shared' }),
      s('in1', { groupId: 'g1', folder: '/shared' }),
    ];
    expect(firstPlainOrder(list, old())).toEqual(['in1', 'in2', 'f1', 'f2', 'one', 'two']);
  });

  it('inside each of them, in the order the user had made there', () => {
    const list = [
      s('a', { groupId: 'g1' }),
      s('b', { groupId: 'g1' }),
      s('new', { groupId: 'g1' }),
      s('f1', { autoKey: 'C:/repo', folder: 'C:/repo/sub' }),
      s('f2', { autoKey: 'C:/repo' }),
      s('x'),
      s('y'),
    ];
    const order = { g1: ['b', 'closed', 'a'], 'auto:C:/repo': ['f2', 'f1'], ungrouped: ['y', 'x'] };
    expect(firstPlainOrder(list, old({ order }))).toEqual(['b', 'a', 'new', 'f2', 'f1', 'y', 'x']);
  });

  it('the projects first, as they are stored: each worktree as the user had put it, then as git has it, each with its own order', () => {
    const list = [
      s('loose'),
      at('b1', '/two'),
      at('a1', '/one'),
      at('w1', '/one/side'),
      at('a2', '/one'),
      at('n1', '/one/new'),
      at('w2', '/one/side'),
      s('g', { groupId: 'g1' }),
    ];
    const projects = [
      project('one', [wt('/one', true), wt('/one/new'), wt('/one/side')], { worktreeOrder: ['/one/side', '/one'] }),
      project('two', [wt('/two', true)]),
    ];
    const order = { 'project:one:/one': ['a2', 'a1'], 'project:one:/one/side': ['w2', 'w1'], ungrouped: ['a1', 'loose', 'b1'] };
    expect(firstPlainOrder(list, old({ projects, order }))).toEqual(['w2', 'w1', 'a2', 'a1', 'n1', 'b1', 'g', 'loose']);
  });

  it('a project wins over a group: one that is in both stood in the project', () => {
    const list = [s('g', { groupId: 'g1' }), at('both', '/one', { groupId: 'g1' }), at('p', '/one')];
    const order = { g1: ['g', 'both'], 'project:one:/one': ['p', 'both'] };
    expect(firstPlainOrder(list, old({ projects: [project('one', [wt('/one', true)])], order }))).toEqual(['p', 'both', 'g']);
  });

  it('two in a folder of a project are no folder group, and one of a group that is gone is in no folder group', () => {
    const list = [at('p1', '/app'), s('alone', { folder: '/z' }), at('p2', '/app'), s('gone', { groupId: 'deleted', folder: '/z' })];
    expect(firstPlainOrder(list, old({ projects: [project('app', [wt('/app', true)])] }))).toEqual(['p1', 'p2', 'alone', 'gone']);
  });

  it('a project whose folder is gone: with no answer from git they stood in one list, or where they would without it', () => {
    const known = [at('x', '/app'), at('y', '/app/side'), s('z')];
    const order = { 'project:app:': ['y', 'x'], 'project:app:/app': ['x'] };
    expect(firstPlainOrder(known, old({ projects: [project('app', null)], order }))).toEqual(['y', 'x', 'z']);
    const unknown = [s('z'), s('x', { folder: '/app', groupId: 'g1' }), s('y', { folder: '/app' })];
    expect(firstPlainOrder(unknown, old({ projects: [project('app', null)], order }))).toEqual(['x', 'z', 'y']);
  });

  it('what 0.8.167 itself drew, in 48 workspaces', () => {
    expect(recorded).toHaveLength(48);
    for (const [i, w] of recorded.entries()) {
      const sessions = w.sessions as OldSession[];
      const projects = w.projects as unknown as OldProject[];
      const starters = new Map(w.starters as [string, string][]);
      const reviews = new Map(w.reviews as [string, string][]);
      const pms = new Set<string>(w.pms);
      const first = firstPlainOrder(sessions, { groupIds: w.groupIds, order: w.order, projects, starters, reviews, pms });
      expect([...first].sort(), `${i}`).toEqual(sessions.map((x) => x.id).sort());
      const drawn = (order: string[], pins: string[]): string[] =>
        railOrder(sessions, new Set(pins), order, undefined, projects, starters, pms, reviews).plain.map((x) => x.id);
      // the pins, the PMs and who is under whom are `railOrder`'s to put on top
      expect(drawn(first, w.pins), `${i}`).toEqual(drawn(w.screen, w.pins));
      if (w.pins.length + w.pms.length + w.starters.length === 0) expect(first, `${i}`).toEqual(w.screen);
    }
  });

  it('names every session once, whatever the old order holds', () => {
    const list = [s('a', { groupId: 'g1' }), s('b', { folder: '/f' }), s('c', { folder: '/f' }), s('d')];
    for (const order of [null, 'nonsense', [], { g1: 'x', ungrouped: [7, null, 'd', 'd', 'a'] }, { 'auto:/f': ['c', 'c'] }]) {
      expect([...firstPlainOrder(list, old({ order }))].sort()).toEqual(['a', 'b', 'c', 'd']);
    }
    // a group may be called what an object has by itself
    expect(firstPlainOrder([s('a', { groupId: 'constructor' })], old({ groupIds: ['constructor'], order: {} }))).toEqual(['a']);
  });

  it('nothing in, nothing out: no sessions, no groups', () => {
    expect(firstPlainOrder([], old({ groupIds: [] }))).toEqual([]);
  });
});

describe('unansweredFolders', () => {
  const one = project('one', [wt('/one', true), wt('/one-side')]);
  it('nothing is open when git has named the repository of all that are in a project', () => {
    const list = [at('a', '/one'), s('plain', { folder: '/notes', autoKey: '/notes' }), s('none')];
    expect(unansweredFolders(list, { order: { 'auto:/notes': ['plain', 'x'], 'project:one:/one': ['a'] }, projects: [one] })).toEqual([]);
  });

  it('a project whose worktrees git did not give is open while one of its sessions may be in it', () => {
    const silent = project('one', null);
    const open = (list: OldSession[], order: unknown = null): string[] => unansweredFolders(list, { order, projects: [silent] });
    expect(open([at('a', '/one')])).toEqual(['/one', '/one/.git']);
    expect(open([s('a', { folder: '/one/sub' })])).toEqual(['/one', '/one/.git']);
    expect(open([s('a', { folder: '/far' })], { 'project:one:/far': ['a'] })).toEqual(['/one', '/one/.git']);
    expect(open([s('a', { folder: '/one-more' }), at('b', '/two')])).toEqual([]);
  });

  it('a session in one of the worktrees that has no repository yet is open', () => {
    expect(unansweredFolders([s('a', { folder: '/one-side/src' })], { order: null, projects: [one] })).toEqual(['/one-side/src']);
    // where it works now, not where it began
    expect(unansweredFolders([s('a', { folder: '/one', workFolder: '/far' })], { order: null, projects: [one] })).toEqual([]);
  });

  it('...and so is one that was arranged with the others of a repository git does not name now', () => {
    const order = { 'auto:/repo': ['a', 'b'] };
    expect(unansweredFolders([s('a', { folder: '/repo/sub', autoKey: '/repo/sub' })], { order, projects: [] })).toEqual(['/repo/sub']);
    expect(unansweredFolders([s('a', { folder: '/repo/sub', autoKey: '/repo', repoKey: '/repo/.git' })], { order, projects: [] })).toEqual([]);
  });
});

// The first order of the plain sessions (issue 2257): what stood where on the
// screen of 0.8.167, read out of its groups, its folder groups and its orders.
import { describe, it, expect } from 'vitest';
import { firstPlainOrder, type OldArrangement } from './plain-order';

const old = (over: Partial<OldArrangement> = {}): OldArrangement => ({
  groupIds: ['g1', 'g2'],
  order: null,
  repoKeys: new Set(),
  ...over,
});
const s = (id: string, over: { groupId?: string; autoKey?: string; folder?: string; repoKey?: string } = {}) => ({ id, ...over });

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

  it('a session of a group that is gone was among the others, and so were two in a folder of a project', () => {
    const list = [
      s('p1', { folder: '/app', repoKey: '/app/.git' }),
      s('alone', { folder: '/z' }),
      s('p2', { folder: '/app', repoKey: '/app/.git' }),
      s('gone', { groupId: 'deleted' }),
    ];
    expect(firstPlainOrder(list, old({ repoKeys: new Set(['/app/.git']) }))).toEqual(['p1', 'alone', 'p2', 'gone']);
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

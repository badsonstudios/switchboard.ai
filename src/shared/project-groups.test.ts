// Project groups (#1801): the order, joining, leaving and moving, as rules.
import { describe, expect, it } from 'vitest';
import {
  arrange,
  arrangementKey,
  dropTarget,
  shownSpot,
  createProjectGroup,
  flatten,
  groupOfProject,
  moveItem,
  moveTargetOf,
  projectGroupNameOf,
  removeProjectGroup,
  sameArrangement,
  sanitizeProjectGroups,
  setProjectGroup,
  stepTarget,
  type ProjectArrangement,
  type ProjectGroupRecord,
  type ProjectTopRef,
} from './project-groups';

const P = (id: string): ProjectTopRef => ({ kind: 'project', id });
const G = (id: string): ProjectTopRef => ({ kind: 'projectGroup', id });
const group = (id: string, ...projectIds: string[]): ProjectGroupRecord => ({ id, name: id.toUpperCase(), color: '#111111', projectIds });

/** native, managed, common in "pp5"; sb and research loose after it */
const base = (): ProjectArrangement =>
  arrange(['native', 'managed', 'common', 'sb', 'research'], [group('pp5', 'native', 'managed', 'common')]);

describe('arrange and flatten', () => {
  it('no groups: the top level is the projects, in their order', () => {
    const a = arrange(['a', 'b', 'c'], []);
    expect(a.top).toEqual([P('a'), P('b'), P('c')]);
    expect(flatten(a)).toEqual(['a', 'b', 'c']);
  });

  it('a group is drawn where its first project stands', () => {
    const a = arrange(['sb', 'native', 'managed', 'research', 'common'], [group('pp5', 'managed', 'native', 'common')]);
    expect(a.top).toEqual([P('sb'), G('pp5'), P('research')]);
    // ...and its members come out together, in the group's own order
    expect(flatten(a)).toEqual(['sb', 'managed', 'native', 'common', 'research']);
  });

  it('round-trips: flatten then arrange is the same arrangement', () => {
    const a = base();
    expect(sameArrangement(arrange(flatten(a), a.groups), a)).toBe(true);
  });
});

describe('sanitizeProjectGroups (fail-open loading)', () => {
  const ids = ['a', 'b', 'c'];
  it('drops projects that no longer exist, and a group left empty', () => {
    const got = sanitizeProjectGroups(
      [
        { id: 'g1', name: 'One', color: '#1', projectIds: ['a', 'gone'] },
        { id: 'g2', name: 'Two', color: '#2', projectIds: ['gone'] },
      ],
      ids
    );
    expect(got).toEqual([{ id: 'g1', name: 'One', color: '#1', projectIds: ['a'] }]);
  });

  it('a project in two groups stays in the first only', () => {
    const got = sanitizeProjectGroups(
      [
        { id: 'g1', name: 'One', color: '#1', projectIds: ['a', 'b'] },
        { id: 'g2', name: 'Two', color: '#2', projectIds: ['b', 'c'] },
      ],
      ids
    );
    expect(got.map((g) => g.projectIds)).toEqual([['a', 'b'], ['c']]);
  });

  it('skips what is not a group, a second group with the same id, and a group with no name', () => {
    const got = sanitizeProjectGroups(
      [
        null,
        'x',
        { id: 'g1', name: 'One', color: '#1', projectIds: ['a'] },
        { id: 'g1', name: 'Again', color: '#1', projectIds: ['b'] },
        { id: 'g3', name: '   ', color: '#1', projectIds: ['c'] },
        { id: 'g4', name: 'No list', color: '#1' },
      ],
      ids
    );
    expect(got.map((g) => g.id)).toEqual(['g1']);
    expect(sanitizeProjectGroups('nonsense', ids)).toEqual([]);
  });

  it('replaces a colour the app does not draw', () => {
    const got = sanitizeProjectGroups([{ id: 'g', name: 'G', color: 'javascript:1', projectIds: ['a'] }], ids, (c) => c === '#ok', '#ok');
    expect(got[0].color).toBe('#ok');
  });

  it('keeps a name to one line', () => {
    expect(projectGroupNameOf('  Protection\n PLUS  5 ')).toBe('Protection PLUS 5');
    expect(projectGroupNameOf(7)).toBe('');
    expect(projectGroupNameOf('x'.repeat(200))).toHaveLength(80);
  });
});

describe('making, joining, leaving', () => {
  it('a new group takes the place of the project it is made from', () => {
    const a = arrange(['a', 'b', 'c'], []);
    const made = createProjectGroup(a, { id: 'g', name: 'G', color: '#1' }, 'b')!;
    expect(made.top).toEqual([P('a'), G('g'), P('c')]);
    expect(made.groups[0].projectIds).toEqual(['b']);
    expect(flatten(made)).toEqual(['a', 'b', 'c']);
  });

  it('joining puts the project last in the group', () => {
    const joined = setProjectGroup(base(), 'sb', 'pp5')!;
    expect(joined.top).toEqual([G('pp5'), P('research')]);
    expect(groupOfProject(joined, 'sb')?.projectIds).toEqual(['native', 'managed', 'common', 'sb']);
  });

  it('leaving puts the project just after the group', () => {
    const left = setProjectGroup(base(), 'managed', null)!;
    expect(left.top).toEqual([G('pp5'), P('managed'), P('sb'), P('research')]);
    expect(left.groups[0].projectIds).toEqual(['native', 'common']);
  });

  it('taking out the last project deletes the group, and the project keeps its place', () => {
    const a = arrange(['a', 'b', 'c'], [group('g', 'b')]);
    const left = setProjectGroup(a, 'b', null)!;
    expect(left.groups).toEqual([]);
    expect(left.top).toEqual([P('a'), P('b'), P('c')]);
  });

  it('a project moves from one group to another, and an emptied group goes', () => {
    const a = arrange(['a', 'b', 'c'], [group('g1', 'a'), group('g2', 'b', 'c')]);
    const moved = setProjectGroup(a, 'a', 'g2')!;
    expect(moved.groups.map((g) => g.id)).toEqual(['g2']);
    expect(moved.top).toEqual([G('g2')]);
    expect(flatten(moved)).toEqual(['b', 'c', 'a']);
  });

  it('a new group made from a grouped project goes just after the group it left', () => {
    const made = createProjectGroup(base(), { id: 'new', name: 'New', color: '#1' }, 'managed')!;
    expect(made.top).toEqual([G('pp5'), G('new'), P('sb'), P('research')]);
  });

  it('deleting a group keeps its projects, loose, where it was', () => {
    const gone = removeProjectGroup(arrange(['sb', 'native', 'managed', 'research'], [group('pp5', 'native', 'managed')]), 'pp5')!;
    expect(gone.groups).toEqual([]);
    expect(gone.top).toEqual([P('sb'), P('native'), P('managed'), P('research')]);
    expect(removeProjectGroup(base(), 'nope')).toBeNull();
  });

  it('setting the group a project is already in changes nothing', () => {
    const a = base();
    expect(setProjectGroup(a, 'native', 'pp5')).toBe(a);
    expect(setProjectGroup(a, 'sb', null)).toBe(a);
  });
});

describe('moveItem', () => {
  it('a group and a loose project reorder together at the top level', () => {
    const a = base();
    const groupLast = moveItem(a, G('pp5'), { groupId: null, before: null })!;
    expect(groupLast.top).toEqual([P('sb'), P('research'), G('pp5')]);
    expect(flatten(groupLast)).toEqual(['sb', 'research', 'native', 'managed', 'common']);
    const looseFirst = moveItem(a, P('research'), { groupId: null, before: G('pp5') })!;
    expect(looseFirst.top).toEqual([P('research'), G('pp5'), P('sb')]);
  });

  it('a project reorders inside its group', () => {
    const moved = moveItem(base(), P('common'), { groupId: 'pp5', before: P('native') })!;
    expect(moved.groups[0].projectIds).toEqual(['common', 'native', 'managed']);
    expect(moved.top).toEqual(base().top);
  });

  it('a loose project dropped beside a member joins the group there', () => {
    const moved = moveItem(base(), P('sb'), { groupId: 'pp5', before: P('managed') })!;
    expect(moved.groups[0].projectIds).toEqual(['native', 'sb', 'managed', 'common']);
    expect(moved.top).toEqual([G('pp5'), P('research')]);
  });

  it('a member dropped at the top level leaves the group and lands there', () => {
    const moved = moveItem(base(), P('native'), { groupId: null, before: P('research') })!;
    expect(moved.top).toEqual([G('pp5'), P('sb'), P('native'), P('research')]);
    expect(moved.groups[0].projectIds).toEqual(['managed', 'common']);
  });

  it('the last member dragged out "before its own group" lands where the group was', () => {
    const a = arrange(['a', 'b', 'c'], [group('g', 'b')]);
    const moved = moveItem(a, P('b'), { groupId: null, before: G('g') })!;
    expect(moved.groups).toEqual([]);
    expect(moved.top).toEqual([P('a'), P('b'), P('c')]);
  });

  it('refuses what makes no sense', () => {
    const a = base();
    expect(moveItem(a, G('pp5'), { groupId: 'pp5', before: null })).toBeNull();
    expect(moveItem(a, P('sb'), { groupId: 'nope', before: null })).toBeNull();
    expect(moveItem(a, P('sb'), { groupId: null, before: P('sb') })).toBeNull();
    expect(moveItem(a, P('gone'), { groupId: null, before: null })).toBeNull();
    expect(moveItem(a, P('sb'), { groupId: 'pp5', before: P('research') })).toBeNull();
    expect(moveItem(a, P('sb'), { groupId: null, before: P('native') })).toBeNull();
    expect(moveItem(a, G('nope'), { groupId: null, before: null })).toBeNull();
  });

  it('never loses or doubles a project', () => {
    const a = base();
    const all = [...flatten(a)].sort();
    for (const item of [P('native'), P('sb'), G('pp5')]) {
      for (const to of [
        { groupId: null, before: null },
        { groupId: null, before: P('research') },
        { groupId: 'pp5', before: null },
        { groupId: 'pp5', before: P('managed') },
      ]) {
        const moved = moveItem(a, item, to);
        if (moved) expect([...flatten(moved)].sort()).toEqual(all);
      }
    }
  });
});

describe('stepTarget (Move up / Move down)', () => {
  it('a loose project steps over a whole group', () => {
    const a = arrange(['sb', 'native', 'managed', 'research'], [group('pp5', 'native', 'managed')]);
    const down = moveItem(a, P('sb'), stepTarget(a, P('sb'), 'down')!)!;
    expect(down.top).toEqual([G('pp5'), P('sb'), P('research')]);
    const up = moveItem(a, P('research'), stepTarget(a, P('research'), 'up')!)!;
    expect(up.top).toEqual([P('sb'), P('research'), G('pp5')]);
  });

  it('a group steps among loose projects', () => {
    const a = base();
    const down = moveItem(a, G('pp5'), stepTarget(a, G('pp5'), 'down')!)!;
    expect(down.top).toEqual([P('sb'), G('pp5'), P('research')]);
    expect(stepTarget(a, G('pp5'), 'up')).toBeNull();
  });

  it('a member steps inside its group and stops at its ends', () => {
    const a = base();
    expect(stepTarget(a, P('native'), 'up')).toBeNull();
    expect(stepTarget(a, P('common'), 'down')).toBeNull();
    const down = moveItem(a, P('native'), stepTarget(a, P('native'), 'down')!)!;
    expect(down.groups[0].projectIds).toEqual(['managed', 'native', 'common']);
  });

  it('nothing to step for a thing that is not there, or alone', () => {
    expect(stepTarget(base(), P('gone'), 'up')).toBeNull();
    const one = arrange(['a'], []);
    expect(stepTarget(one, P('a'), 'up')).toBeNull();
    expect(stepTarget(one, P('a'), 'down')).toBeNull();
  });
});

describe('moveTargetOf', () => {
  it('reads a target off a channel, or nothing', () => {
    expect(moveTargetOf({ groupId: null, before: null })).toEqual({ groupId: null, before: null });
    expect(moveTargetOf({ groupId: 'g', before: { kind: 'project', id: 'a', extra: 1 } })).toEqual({
      groupId: 'g',
      before: P('a'),
    });
    expect(moveTargetOf({ groupId: 3, before: null })).toBeUndefined();
    expect(moveTargetOf({ groupId: null, before: { kind: 'session', id: 'a' } })).toBeUndefined();
    expect(moveTargetOf(null)).toBeUndefined();
  });
});

describe('dropTarget: what a drag means (#1801)', () => {
  const g = (id: string, projectIds: string[]): ProjectGroupRecord => ({ id, name: id, color: '#fff', projectIds });
  // a, [G: b c], d
  const a0 = arrange(['a', 'b', 'c', 'd'], [g('G', ['b', 'c'])]);
  const P = (id: string): ProjectTopRef => ({ kind: 'project', id });
  const G = (id: string): ProjectTopRef => ({ kind: 'projectGroup', id });

  it('a project dropped on a heading joins the group, last', () => {
    const to = dropTarget(a0, P('a'), { on: 'groupHeader', id: 'G', edge: 'after' });
    expect(to).toEqual({ groupId: 'G', before: null });
    expect(flatten(moveItem(a0, P('a'), to!)!)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('the UPPER half of a heading is "just above the group": the only way above a group that is first', () => {
    const first = arrange(['b', 'c', 'd'], [g('G', ['b', 'c'])]);
    const to = dropTarget(first, P('d'), { on: 'groupHeader', id: 'G', edge: 'before' });
    expect(to).toEqual({ groupId: null, before: G('G') });
    // ...and a member can be pulled out above its own group
    const out = dropTarget(first, P('b'), { on: 'groupHeader', id: 'G', edge: 'before' });
    expect(moveItem(first, P('b'), out!)!.top).toEqual([P('b'), G('G'), P('d')]);
    // where it already is: no line
    expect(dropTarget(a0, P('a'), { on: 'groupHeader', id: 'G', edge: 'before' })).toBeNull();
  });

  it('a dragged group is shown against the other group’s edges, never inside it', () => {
    const two = arrange(['a', 'b', 'c', 'd'], [g('G', ['a', 'b', 'c']), g('H', ['d'])]);
    const open = (): boolean => true;
    expect(shownSpot(two, G('H'), { on: 'project', id: 'b', edge: 'before' }, open)).toEqual({
      on: 'groupHeader',
      id: 'G',
      edge: 'before',
    });
    expect(shownSpot(two, G('H'), { on: 'project', id: 'b', edge: 'after' }, open)).toEqual({ on: 'groupEnd', id: 'G' });
    expect(shownSpot(two, G('H'), { on: 'groupHeader', id: 'G', edge: 'after' }, open)).toEqual({ on: 'groupEnd', id: 'G' });
    // folded: there is no closing mark, the line stays under the heading
    expect(shownSpot(two, G('H'), { on: 'groupHeader', id: 'G', edge: 'after' }, () => false)).toEqual({
      on: 'groupHeader',
      id: 'G',
      edge: 'after',
    });
    // a project's spot is its own
    const spot = { on: 'project', id: 'b', edge: 'before' } as const;
    expect(shownSpot(two, P('d'), spot, open)).toBe(spot);
  });

  it('a member dropped on its own heading does nothing', () => {
    expect(dropTarget(a0, P('b'), { on: 'groupHeader', id: 'G', edge: 'after' })).toBeNull();
  });

  it('a project dropped beside a member lands in the group at that place', () => {
    const to = dropTarget(a0, P('d'), { on: 'project', id: 'c', edge: 'before' });
    expect(to).toEqual({ groupId: 'G', before: P('c') });
  });

  it('a member dropped on a loose card leaves the group', () => {
    const to = dropTarget(a0, P('b'), { on: 'project', id: 'a', edge: 'before' });
    expect(to).toEqual({ groupId: null, before: P('a') });
    const next = moveItem(a0, P('b'), to!)!;
    expect(next.top).toEqual([P('b'), P('a'), G('G'), P('d')]);
  });

  it('the closing mark is "just after the group"', () => {
    const to = dropTarget(a0, P('b'), { on: 'groupEnd', id: 'G' });
    expect(to).toEqual({ groupId: null, before: P('d') });
    expect(moveItem(a0, P('b'), to!)!.top).toEqual([P('a'), G('G'), P('b'), P('d')]);
  });

  it('a group dropped on a loose card moves the whole group', () => {
    const to = dropTarget(a0, G('G'), { on: 'project', id: 'd', edge: 'after' });
    expect(to).toEqual({ groupId: null, before: null });
    expect(flatten(moveItem(a0, G('G'), to!)!)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('a drop that would change nothing draws no line', () => {
    expect(dropTarget(a0, G('G'), { on: 'project', id: 'a', edge: 'after' })).toBeNull();
    expect(dropTarget(a0, G('G'), { on: 'project', id: 'b', edge: 'before' })).toBeNull();
    expect(dropTarget(a0, P('d'), { on: 'groupEnd', id: 'G' })).toBeNull();
    expect(dropTarget(a0, P('b'), { on: 'project', id: 'c', edge: 'before' })).toBeNull();
  });

  it('arrangementKey changes with membership as well as order', () => {
    const joined = moveItem(a0, P('a'), { groupId: 'G', before: P('b') })!;
    expect(flatten(joined)).toEqual(flatten(a0));
    expect(arrangementKey(joined)).not.toBe(arrangementKey(a0));
  });
});

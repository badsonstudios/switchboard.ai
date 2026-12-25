// What a workspace remembers while it is not on screen (issue 2252).
import { describe, expect, it } from 'vitest';
import {
  emptyArrangement,
  isBare,
  loadWorkspaces,
  ownerOfPanel,
  panelsIn,
  panesOf,
  pruneTree,
  readDock,
  recordOf,
  waitingPanes,
  withJoining,
  withoutPanels,
  type PaneNode,
} from './workspace-arrangement';

const leaf = (id: string, views: string[], size: number, activeView = views[0]): unknown => ({
  type: 'leaf',
  size,
  data: { id, views, ...(activeView ? { activeView } : {}) },
});
const branch = (size: number, ...data: unknown[]): unknown => ({ type: 'branch', size, data });

/** [ a+b | [ c / d ] | e ], as the dock writes it. */
const dockJson = {
  grid: {
    orientation: 'HORIZONTAL',
    root: branch(
      600,
      leaf('1', ['session-a', 'session-b'], 300, 'session-b'),
      branch(500, leaf('2', ['session-c'], 200), leaf('3', ['session-d'], 400)),
      leaf('4', ['doc-1'], 200)
    ),
  },
  panels: {
    'session-a': { id: 'session-a', contentComponent: 'sessionCard', title: 'A', params: { cardId: 'a' } },
    'session-b': { id: 'session-b', contentComponent: 'sessionCard', title: 'B' },
    'session-c': { id: 'session-c', contentComponent: 'sessionCard' },
    'session-d': { id: 'session-d', contentComponent: 'sessionCard' },
    'doc-1': { id: 'doc-1', contentComponent: 'document', params: { sessionId: 'c' } },
    'session-out': { id: 'session-out', contentComponent: 'sessionCard' },
  },
};

const shape = (n: PaneNode | null): unknown =>
  !n ? null : n.kind === 'pane' ? `${n.views.join('+')}:${n.size}` : { [`${n.dir}:${n.size}`]: n.children.map(shape) };

describe('reading the dock', () => {
  it('keeps panes, tabs, the tab in front and every size', () => {
    const dock = readDock(dockJson);
    expect(shape(dock.tree)).toEqual({
      'row:600': [
        'session-a+session-b:300',
        { 'column:500': ['session-c:200', 'session-d:400'] },
        'doc-1:200',
      ],
    });
    expect(panesOf(dock.tree)[0].front).toBe('session-b');
    expect(dock.panels['session-a']).toEqual({ component: 'sessionCard', title: 'A', params: { cardId: 'a' } });
  });

  it('leaves a popped-out panel out: it is in a window, not in this workspace', () => {
    expect(readDock(dockJson).panels['session-out']).toBeUndefined();
  });

  it('reads nothing out of nonsense', () => {
    for (const bad of [null, 'x', {}, { grid: {} }, { grid: { root: { type: 'leaf' } } }]) {
      expect(readDock(bad)).toEqual({ tree: null, panels: {} });
    }
  });

  it('names the panes that wait for a popped-out window, whichever way the window was written', () => {
    const json = {
      popoutGroups: [
        { gridReferenceGroup: '7', data: { id: '9', views: ['session-x'] } },
        { gridReferenceGroup: '8', grid: { root: branch(1, leaf('10', ['session-y'], 1)) } },
        { data: { id: '11', views: ['session-z'] } },
      ],
    };
    expect([...waitingPanes(json)]).toEqual([['7', ['session-x']], ['8', ['session-y']]]);
  });
});

describe('whose panel it is', () => {
  it('a session card, its changes, and a file opened from it go with the session', () => {
    expect(ownerOfPanel('session-a', undefined)).toBe('a');
    expect(ownerOfPanel('diff-a', undefined)).toBe('a');
    expect(ownerOfPanel('allchanges-a', undefined)).toBe('a');
    expect(ownerOfPanel('doc-3', { sessionId: 'a' })).toBe('a');
    expect(ownerOfPanel('gitdiff-2', { target: { attributionCardId: 'a' } })).toBe('a');
  });
  it('a file opened from no session is nobody\'s', () => {
    expect(ownerOfPanel('doc-3', { path: '/x' })).toBeUndefined();
  });
});

describe('taking a tree apart by project', () => {
  const tree = readDock(dockJson).tree;
  const only = (...ids: string[]) => shape(pruneTree(tree, (id) => ids.includes(id)));

  it('closes the gap where a pane went', () => {
    expect(only('session-a', 'doc-1')).toEqual({ 'row:600': ['session-a:300', 'doc-1:200'] });
  });
  it('a split with one pane left is that pane, at the size the split had', () => {
    expect(only('session-a', 'session-d')).toEqual({ 'row:600': ['session-a:300', 'session-d:500'] });
    expect(only('session-d')).toBe('session-d:600');
  });
  it('a split that ends up inside one of the same direction is taken into it, in proportion', () => {
    const nested: PaneNode = {
      kind: 'split', dir: 'row', size: 100,
      children: [
        { kind: 'pane', id: '1', views: ['x'], size: 100 },
        { kind: 'split', dir: 'column', size: 300, children: [
          { kind: 'pane', id: '2', views: ['gone'], size: 40 },
          { kind: 'split', dir: 'row', size: 60, children: [
            { kind: 'pane', id: '3', views: ['y'], size: 100 },
            { kind: 'pane', id: '4', views: ['z'], size: 200 },
          ] },
        ] },
      ],
    };
    expect(shape(pruneTree(nested, (id) => id !== 'gone'))).toEqual({ 'row:100': ['x:100', 'y:100', 'z:200'] });
  });
  it('the tab in front stays in front, and is forgotten when it was the one to go', () => {
    expect(panesOf(pruneTree(tree, (id) => id === 'session-a'))[0].front).toBeUndefined();
    expect(panesOf(pruneTree(tree, (id) => id !== 'session-a'))[0].front).toBe('session-b');
  });
  it('is null with nothing left, and keeps an empty pane it is told to', () => {
    expect(only()).toBeNull();
    expect(shape(pruneTree(tree, () => false, (id) => id === '2'))).toBe(':600');
  });
});

describe('a record', () => {
  const dock = readDock(dockJson);

  it('holds only the panels it kept', () => {
    const a = recordOf(dock, (id) => id === 'session-c' || id === 'doc-1');
    expect(panelsIn(a)).toEqual(['session-c', 'doc-1']);
    expect(Object.keys(a.panels)).toEqual(['session-c', 'doc-1']);
  });

  it('losing a panel changes nothing when it never had it', () => {
    const a = recordOf(dock, () => true);
    expect(withoutPanels(a, (id) => id === 'session-zz')).toBe(a);
  });

  it('losing the maximized card gives up the maximize and what it folded away', () => {
    const a = { ...recordOf(dock, () => true), maximized: 'a', restore: { b: 'expanded' as const, c: 'collapsed' as const } };
    expect(withoutPanels(a, (id) => id === 'session-b').restore).toEqual({ c: 'collapsed' });
    const gone = withoutPanels(a, (id) => id === 'session-a');
    expect(gone.maximized).toBeNull();
    expect(gone.restore).toEqual({});
  });

  it('a panel that joins comes in once, out of the pane it was in', () => {
    const a = withJoining(withJoining(recordOf(dock, () => true), 'session-a'), 'session-a');
    expect(a.joining).toEqual(['session-a']);
    expect(panesOf(a.tree).flatMap((p) => p.views)).not.toContain('session-a');
    expect(a.panels['session-a']?.title).toBe('A');
  });

  it('is bare with no panel, now or to come', () => {
    expect(isBare(emptyArrangement())).toBe(true);
    expect(isBare(withJoining(emptyArrangement(), 'session-q'))).toBe(false);
  });
});

describe('the workspace file', () => {
  const all = () => true;
  const saved = () => ({
    showing: 'p-alpha',
    kept: { 'p-beta': { ...recordOf(readDock(dockJson), all), lastIn: 'session-c', mode: 'grid' } },
  });

  it('comes back as it was written', () => {
    expect(loadWorkspaces(JSON.parse(JSON.stringify(saved())), all)).toEqual(saved());
  });

  it('has none until today\'s workspace was split', () => {
    for (const none of [null, undefined, 'x', {}, { kept: {} }]) expect(loadWorkspaces(none, all)).toBeNull();
  });

  it('leaves out the panels that are not coming back', () => {
    const back = loadWorkspaces(saved(), (id) => id !== 'session-c')!.kept['p-beta'];
    expect(panelsIn(back)).not.toContain('session-c');
    expect(back.lastIn).toBeNull();
  });

  it('never keeps a second record of the one on screen', () => {
    expect(loadWorkspaces({ ...saved(), showing: 'p-beta' }, all)!.kept).toEqual({});
  });

  it('a hand-edited record costs itself and no other', () => {
    const back = loadWorkspaces({ showing: 'home', kept: { bad: 7, tree: { tree: { kind: 'split', children: 3 }, joining: [1, 'doc-9'] }, 'p-beta': saved().kept['p-beta'] } }, all)!;
    expect(back.kept.bad).toEqual(emptyArrangement());
    expect(back.kept.tree.joining).toEqual(['doc-9']);
    expect(back.kept['p-beta']).toEqual(saved().kept['p-beta']);
  });
});

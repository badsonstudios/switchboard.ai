// @vitest-environment jsdom
// Pinned cards stay on screen (issue 2253), against the real dock: the pinned
// area, the other setting, and what a switch of project does with both. What
// needs a real window is `e2e/pinned-area.spec.ts`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDockview, type DockviewApi } from 'dockview-react';
import type { RailProject, RailSession } from '../model/types';
import { areaWidth, resetPinnedCardsForTests, setPinnedCards } from '../lib/pinned-cards';
import { HOME } from '../lib/workspaces';
import { pruneTree, readDock, type PaneNode } from '../lib/workspace-arrangement';
import { sessionStore } from '../store/session-store';
import { applyPreset, arrangeablePanels, equalizeGrid } from './grid-presets';
import {
  goToWorkspaceOf,
  joinElsewhere,
  savedWorkspaces,
  settleProjects,
  showWorkspace,
  startWorkspaces,
  stopWorkspaces,
} from './grid-workspaces';
import { isPinnedArea, missingPinned, settlePinnedArea, startPinnedArea, stopPinnedArea } from './pinned-area';
import { captureSlots, layoutSweepPort, settlePins } from './SessionGrid';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

const project = (id: string): RailProject =>
  ({ id, name: id, commonDir: `/code/${id}/.git`, primaryPath: `/code/${id}`, worktrees: null, hiddenWorktrees: [], worktreeOrder: [] }) as unknown as RailProject;
const session = (id: string, folder: string): RailSession => ({ id, title: id.toUpperCase(), folder });
const S = [
  session('a1', '/code/p'),
  session('a2', '/code/p'),
  session('a3', '/code/p'),
  session('b1', '/code/q'),
  session('b2', '/code/q'),
];
/** the dock's width; the area's in it, until somebody drags it */
const W = 1200;
const AREA = areaWidth(W);

let api: DockviewApi;
let removed: string[];
let layoutChanges = 0;
/** the dock tells of a change a moment later, and what is done then changes it again */
const atRest = async (): Promise<void> => {
  layoutChanges = 0;
  for (let i = 0; i < 600; i++) await Promise.resolve();
  expect(layoutChanges).toBeLessThan(50);
};

const add = (id: string, position?: { at: string; direction?: 'right' | 'below' | 'left' | 'within' }): void => {
  api.addPanel({
    id: `session-${id}`,
    component: 'sessionCard',
    params: { cardId: id },
    ...(position ? { position: { referencePanel: `session-${position.at}`, direction: position.direction ?? 'right' } } : {}),
  });
};
const panel = (id: string) => api.getPanel(`session-${id}`)!;
const width = (id: string): number => Math.round(panel(id).group.api.width);
const height = (id: string): number => Math.round(panel(id).group.api.height);
const onScreen = (): string[] => api.panels.map((p) => p.id.replace(/^session-/, '')).sort();
const shape = (): unknown => {
  const shown = new Set(api.groups.filter((g) => g.api.isVisible).map((g) => g.id));
  const say = (n: PaneNode | null): unknown =>
    !n ? null : n.kind === 'pane' ? n.views.map((v) => v.replace(/^session-/, '')).join('+') : { [n.dir]: n.children.map(say) };
  return say(pruneTree(readDock(api.toJSON()).tree, () => true, (id) => shown.has(id)));
};
/** what the grid does when a pin is set or taken off */
const pin = (id: string): void => {
  sessionStore.setPinned(id, true);
  settlePins(api, [id], []);
};
const unpin = (id: string): void => {
  sessionStore.setPinned(id, false);
  settlePins(api, [], [id]);
};

beforeEach(() => {
  document.body.replaceChildren();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  resetPinnedCardsForTests();
  for (const id of sessionStore.getPins()) sessionStore.setPinned(id, false);
  sessionStore.setProjects([]);
  sessionStore.setShowing(HOME);
  sessionStore.setSessions([]);
  for (const s of S) {
    sessionStore.setPresentation(s.id, { ladder: 'expanded', slot: null, home: null, unopened: false, poppedOut: false });
  }
  sessionStore.setLayout({ mode: 'grid', maximized: null, restore: {} });
  sessionStore.setSessions(S);
  sessionStore.setProjects([project('p'), project('q')]);
  const el = document.createElement('div');
  document.body.append(el);
  api = createDockview(el, {
    createComponent: () => ({ element: document.createElement('div'), init: () => undefined }),
  });
  api.layout(W, 600);
  removed = [];
  layoutChanges = 0;
  startPinnedArea(api);
  startWorkspaces({ swapped: () => undefined, changed: () => undefined, moving: () => false, gone: () => undefined, start: () => Promise.resolve() });
  // as the grid does it, in this order
  api.onDidLayoutChange(() => {
    if (++layoutChanges > 500) throw new Error('the layout never comes to rest');
    settlePinnedArea(api);
    captureSlots(api);
  });
  // [ a1 | a2 | a3 ] on screen, [ b1 | b2 ] in the other project
  add('b1');
  add('b2', { at: 'b1' });
  add('a1', { at: 'b1', direction: 'left' });
  add('a2', { at: 'a1' });
  add('a3', { at: 'a2' });
  panel('a1').api.setActive();
  settleProjects(api);
  showWorkspace(api, 'q');
  showWorkspace(api, 'p');
  captureSlots(api);
  panel('a1').api.setActive();
  api.onDidRemovePanel((p) => removed.push(p.id));
});

afterEach(() => {
  stopWorkspaces();
  stopPinnedArea();
  api.dispose();
  vi.restoreAllMocks();
});

describe('the pinned area', () => {
  it('is not there with nothing pinned, and nothing moves', () => {
    const before = JSON.stringify(api.toJSON());
    settlePinnedArea(api);
    expect(JSON.stringify(api.toJSON())).toBe(before);
    expect(shape()).toEqual({ row: ['a1', 'a2', 'a3'] });
    expect(api.groups.some(isPinnedArea)).toBe(false);
  });

  it('takes a card the moment it is pinned, at the right side, and the user stays in the card they were in', () => {
    pin('a2');
    expect(shape()).toEqual({ row: ['a1', 'a3', 'a2'] });
    expect(width('a2')).toBe(AREA);
    expect(api.activePanel?.id).toBe('session-a1');
    pin('a1');
    expect(shape()).toEqual({ row: ['a3', { column: ['a2', 'a1'] }] });
    expect(api.activePanel?.id).toBe('session-a1');
    expect(removed).toEqual([]);
  });

  it('keeps its place and its size through a switch of project, and its cards are never taken down', () => {
    pin('a2');
    pin('a3');
    panel('a2').group.api.setSize({ height: 400 });
    const was = { width: width('a2'), top: height('a2'), below: height('a3') };
    const groups = [panel('a2').group, panel('a3').group];
    for (const to of ['q', HOME, 'p', 'q']) {
      showWorkspace(api, to);
      expect({ width: width('a2'), top: height('a2'), below: height('a3') }).toEqual(was);
      expect([panel('a2').group, panel('a3').group]).toEqual(groups);
    }
    expect(shape()).toEqual({ row: ['b1', 'b2', { column: ['a2', 'a3'] }] });
    expect(removed.filter((id) => id === 'session-a2' || id === 'session-a3')).toEqual([]);
  });

  it('keeps its size beside a project with nothing open, and lets that room go again', () => {
    pin('a2');
    showWorkspace(api, HOME);
    expect(shape()).toEqual({ row: ['', 'a2'] });
    expect(width('a2')).toBe(AREA);
    // a card that comes takes the empty pane, or stands beside it: either way it is gone after
    showWorkspace(api, 'q');
    expect(shape()).toEqual({ row: ['b1', 'b2', 'a2'] });
    expect(width('a2')).toBe(AREA);
  });

  it('keeps its size when cards come and go beside it, and when the window is resized', async () => {
    pin('a2');
    api.removePanel(panel('a3'));
    settlePinnedArea(api);
    expect(width('a2')).toBe(AREA);
    api.layout(1600, 700);
    await Promise.resolve();
    await Promise.resolve();
    expect(width('a2')).toBe(areaWidth(1600));
    // the last card beside it goes
    api.removePanel(panel('a1'));
    settlePinnedArea(api);
    expect(shape()).toEqual({ row: ['', 'a2'] });
    expect(width('a2')).toBe(areaWidth(1600));
  });

  it('remembers the width the user drags it to', async () => {
    pin('a2');
    const sash = document.createElement('div');
    sash.className = 'dv-sash';
    document.body.append(sash);
    sash.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    panel('a2').group.api.setSize({ width: 300 });
    settlePinnedArea(api); // held: it is the user's while they drag
    expect(width('a2')).toBe(300);
    sash.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 5));
    showWorkspace(api, 'q');
    expect(width('a2')).toBe(300);
  });

  it('comes to rest when there is no room for its width, and takes it when there is', async () => {
    // four columns of the project's, each as narrow as a pane goes, and the area
    api.layout(550, 600);
    add('x1', { at: 'a3' });
    add('x2', { at: 'x1' });
    pin('a2');
    await atRest();
    expect(width('a2')).toBeLessThan(areaWidth(550));
    expect(width('a2')).toBeGreaterThan(0);
    // a drag of another divider does not make that narrow width the user's choice
    const sash = document.createElement('div');
    sash.className = 'dv-sash';
    document.body.append(sash);
    sash.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    sash.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 5));
    api.removePanel(panel('x1'));
    api.removePanel(panel('x2'));
    await atRest();
    expect(width('a2')).toBe(areaWidth(550));
  });

  it('puts right what is dropped into it or beside it', () => {
    pin('a2');
    pin('a3');
    // an unpinned card dropped at the right edge, past the area
    panel('a1').api.moveTo({ group: api.addGroup({ direction: 'right' }) });
    settlePinnedArea(api);
    expect(shape()).toEqual({ row: ['a1', { column: ['a2', 'a3'] }] });
    // ...and as a tab in one of its panes
    panel('a1').api.moveTo({ group: panel('a2').group });
    settlePinnedArea(api);
    expect(isPinnedArea(panel('a1').group)).toBe(false);
    expect(isPinnedArea(panel('a2').group) && isPinnedArea(panel('a3').group)).toBe(true);
    expect(width('a2')).toBe(AREA);
    // a pinned card dragged out goes back
    panel('a3').api.moveTo({ group: panel('a1').group });
    settlePinnedArea(api);
    expect(shape()).toEqual({ row: ['a1', { column: ['a2', 'a3'] }] });
  });

  it('is gone when the last pin is', () => {
    pin('a2');
    pin('a1');
    unpin('a2');
    unpin('a1');
    expect(api.groups.some(isPinnedArea)).toBe(false);
    expect(onScreen()).toEqual(['a1', 'a2', 'a3']);
    expect(api.groups.every((g) => g.panels.length > 0)).toBe(true);
  });

  it('finds itself again after a restart, with the empty side it had', () => {
    pin('a2');
    showWorkspace(api, HOME);
    const saved = api.toJSON();
    stopPinnedArea();
    api.fromJSON(saved);
    startPinnedArea(api);
    settlePinnedArea(api);
    expect(shape()).toEqual({ row: ['', 'a2'] });
    expect(width('a2')).toBe(AREA);
    add('a1'); // lands somewhere
    settlePinnedArea(api);
    expect(api.groups.filter((g) => g.panels.length === 0)).toEqual([]);
  });

  it('is left alone by the arrangement buttons and by "make them even"', () => {
    pin('a2');
    expect(arrangeablePanels(api)).toBe(2);
    panel('a1').group.api.setSize({ width: 500 });
    expect(equalizeGrid(api)).toBe(true);
    expect(width('a2')).toBe(AREA);
    expect(Math.abs(width('a1') - width('a3'))).toBeLessThanOrEqual(2);
    expect(equalizeGrid(api)).toBe(false);
    expect(applyPreset(api, 'rows')).toBe(2);
    settlePinnedArea(api);
    expect(shape()).toEqual({ row: [{ column: ['a1', 'a3'] }, 'a2'] });
    expect(width('a2')).toBe(AREA);
  });
});

describe('a pinned session and its project', () => {
  it('never switches project, and is asked for on this screen', () => {
    pin('a2');
    showWorkspace(api, 'q');
    expect(goToWorkspaceOf(api, 'a2')).toBe(false);
    expect(joinElsewhere(api, 'a2')).toBe(false);
    expect(sessionStore.getState().showing).toBe('q');
    expect(sessionStore.isElsewhere('a2')).toBe(false);
  });

  it('counts first for the number keys, then the showing project', () => {
    pin('a2');
    expect(sessionStore.getNumbered().map((s) => s.id)).toEqual(['a2', 'a1', 'a3']);
    showWorkspace(api, 'q');
    expect(sessionStore.getNumbered().map((s) => s.id)).toEqual(['a2', 'b1', 'b2']);
  });

  it('unpinned while another project shows, goes off the screen and back to its place there', () => {
    pin('a2');
    showWorkspace(api, 'q');
    unpin('a2');
    expect(onScreen()).toEqual(['b1', 'b2']);
    expect(shape()).toEqual({ row: ['b1', 'b2'] });
    showWorkspace(api, 'p');
    expect(onScreen()).toEqual(['a1', 'a2', 'a3']);
    expect(sessionStore.getPresentation('a2').ladder).toBe('expanded');
  });

  it('unpinned from elsewhere with no place of its own at home, gets a pane there', () => {
    pin('a2');
    sessionStore.setPresentation('a2', { slot: null, home: null }); // pinned before places were kept
    showWorkspace(api, 'q');
    unpin('a2');
    showWorkspace(api, 'p');
    expect(shape()).toEqual({ row: ['a1', 'a3', 'a2'] });
  });

  it('unpinned while its own project shows, takes a pane there', () => {
    pin('a2');
    unpin('a2');
    expect(onScreen()).toEqual(['a1', 'a2', 'a3']);
    expect(panel('a2').group.panels).toHaveLength(1);
  });

  it('is no part of what another project remembers', () => {
    pin('a2');
    showWorkspace(api, 'q');
    showWorkspace(api, 'p');
    expect(JSON.stringify(savedWorkspaces())).not.toContain('session-a2');
  });

  it('is missing when it should be on screen and is not', () => {
    pin('a2');
    sessionStore.setPinned('b1', true);
    sessionStore.setPinned('b2', true);
    sessionStore.setPresentation('b2', { ladder: 'hidden' });
    expect(missingPinned(api, false)).toEqual(['b1']);
    expect(missingPinned(api, true)).toEqual(['b1', 'b2']);
  });
});

describe('the layout modes', () => {
  it.each(['grid', 'focus', 'queue'] as const)('%s leaves a pinned card alone', (mode) => {
    pin('a2');
    sessionStore.setLayout({ mode, maximized: null, restore: {} });
    for (const trigger of ['switch', 'react'] as const) {
      expect(layoutSweepPort.plan({ api, trigger }).map((m) => m.cardId)).not.toContain('a2');
    }
  });

  it('a pinned card that is maximized has the whole workspace until that is undone', () => {
    pin('a2');
    sessionStore.setLayout({ mode: 'grid', maximized: 'a2', restore: { a1: 'expanded', a3: 'expanded' } });
    expect(layoutSweepPort.plan({ api, trigger: 'switch' })).toEqual([
      { cardId: 'a1', rung: 'collapsed' },
      { cardId: 'a3', rung: 'collapsed' },
    ]);
    for (const id of ['a1', 'a3']) api.removePanel(panel(id));
    settlePinnedArea(api);
    expect(width('a2')).toBe(W);
    sessionStore.setLayout({ mode: 'grid', maximized: null, restore: {} });
    settlePinnedArea(api);
    expect(width('a2')).toBe(AREA);
  });
});

describe('a pinned card that is maximized', () => {
  const maximize = (id: string): void => {
    sessionStore.setLayout({ mode: 'grid', maximized: id, restore: { a1: 'expanded', a2: 'expanded', a3: 'expanded' } });
    for (const m of layoutSweepPort.plan({ api, trigger: 'switch' })) {
      sessionStore.setPresentation(m.cardId, { ladder: m.rung });
      const gone = api.getPanel(`session-${m.cardId}`);
      if (gone) api.removePanel(gone);
    }
    settlePinnedArea(api);
  };

  it('has the whole workspace again after a visit to another project', async () => {
    pin('a2');
    maximize('a2');
    showWorkspace(api, 'q');
    expect(shape()).toEqual({ row: ['b1', 'b2', 'a2'] });
    expect(width('a2')).toBe(AREA);
    showWorkspace(api, 'p');
    await atRest();
    expect(shape()).toEqual('a2');
    expect(width('a2')).toBe(W);
  });

  it('is much higher than the other pinned cards, and they have their height back after', async () => {
    pin('a2');
    pin('a3');
    panel('a2').group.api.setSize({ height: 350 });
    settlePinnedArea(api);
    maximize('a3');
    await atRest();
    expect(height('a2')).toBe(100);
    expect(height('a3')).toBe(500);
    maximize('a2'); // and on to the other one
    await atRest();
    expect([height('a2'), height('a3')]).toEqual([500, 100]);
    showWorkspace(api, 'q');
    await atRest();
    expect([height('a2'), height('a3')]).toEqual([350, 250]);
  });

  it.each([
    ['another project', 'b1'],
    ['that project', 'a2'],
  ])('unpinned from elsewhere, a session of %s lets the cards that were folded for it come back', (_of, id) => {
    sessionStore.setPinned(id, true);
    if (!api.getPanel(`session-${id}`)) add(id);
    settlePins(api, [id], []);
    maximize(id);
    expect(sessionStore.getPresentation('a1').ladder).toBe('collapsed');
    showWorkspace(api, 'q');
    unpin(id);
    expect(sessionStore.getPresentation('a1').ladder).toBe('expanded');
    showWorkspace(api, 'p');
    expect(onScreen()).toEqual(['a1', 'a2', 'a3']);
    expect(sessionStore.getLayout().maximized).toBeNull();
  });
});

describe('with pinned cards inside each workspace', () => {
  beforeEach(() => {
    setPinnedCards('inside');
  });

  it('a card stays where it is when it is pinned', () => {
    pin('a2');
    expect(shape()).toEqual({ row: ['a1', 'a2', 'a3'] });
    expect(api.groups.some(isPinnedArea)).toBe(false);
  });

  it('each project keeps its own spot for it', () => {
    pin('a2');
    showWorkspace(api, 'q');
    expect(shape()).toEqual({ row: ['b1', 'b2', 'a2'] });
    // the user puts it first there
    panel('a2').api.moveTo({ group: panel('b1').group, position: 'left' });
    expect(shape()).toEqual({ row: ['a2', 'b1', 'b2'] });
    showWorkspace(api, 'p');
    expect(shape()).toEqual({ row: ['a1', 'a2', 'a3'] });
    showWorkspace(api, 'q');
    expect(shape()).toEqual({ row: ['a2', 'b1', 'b2'] });
  });

  it('unpinned while another project shows, its spot there goes and its own stays', () => {
    pin('a2');
    showWorkspace(api, 'q');
    unpin('a2');
    expect(shape()).toEqual({ row: ['b1', 'b2'] });
    showWorkspace(api, 'p');
    expect(shape()).toEqual({ row: ['a1', 'a2', 'a3'] });
    showWorkspace(api, 'q');
    expect(shape()).toEqual({ row: ['b1', 'b2'] });
  });

  it('the setting takes hold at once, both ways', () => {
    pin('a1');
    setPinnedCards('area');
    settlePinnedArea(api);
    expect(shape()).toEqual({ row: ['a2', 'a3', 'a1'] });
    expect(isPinnedArea(panel('a1').group)).toBe(true);
    setPinnedCards('inside');
    settlePinnedArea(api);
    expect(shape()).toEqual({ row: ['a2', 'a3', 'a1'] });
    expect(isPinnedArea(panel('a1').group)).toBe(false);
    showWorkspace(api, 'q');
    expect(shape()).toEqual({ row: ['b1', 'b2', 'a1'] });
  });
});

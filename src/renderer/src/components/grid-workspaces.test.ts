// @vitest-environment jsdom
// A workspace for each project (issue 2252): the swap itself, against the real
// dock. What needs a real window (a pop-out, a restart) is
// `e2e/workspace-per-project.spec.ts`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDockview, type DockviewApi } from 'dockview-react';
import type { RailProject, RailSession } from '../model/types';
import { HOME } from '../lib/workspaces';
import { loadWorkspaces, panelsIn, panesOf, pruneTree, readDock, type PaneNode } from '../lib/workspace-arrangement';
import { restoredStarts } from '../lib/start-queue';
import { sessionStore } from '../store/session-store';
import { closeBuffer, openBuffer, type LoadedFile } from '../lib/edit-buffer';
import {
  START_VIEW_AFTER_MS,
  addElsewhere,
  bringPanel,
  checkStartView,
  forgetInWorkspaces,
  goToWorkspaceOf,
  isDocked,
  isNewPm,
  isSwapping,
  joinElsewhere,
  movedElsewhere,
  moveElsewhere,
  noteInFront,
  noteNewCard,
  notePutAway,
  openWorkspaces,
  repaintElsewhere,
  savedWorkspaces,
  sendToOwnWorkspace,
  settleNew,
  settleProjects,
  showWorkspace,
  startOffScreenSessions,
  startWorkspaces,
  stopWorkspaces,
} from './grid-workspaces';
import { forgetClosedCard } from './SessionGrid';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

const project = (id: string): RailProject =>
  ({ id, name: id, commonDir: `/code/${id}/.git`, primaryPath: `/code/${id}`, worktrees: null, hiddenWorktrees: [], worktreeOrder: [] }) as unknown as RailProject;
const session = (id: string, folder: string): RailSession => ({ id, title: id.toUpperCase(), folder });

const P = [project('p'), project('q')];
/** a1 a2 a3 are project p's, b1 b2 project q's, h1 is in no project. */
const S = [
  session('a1', '/code/p'),
  session('a2', '/code/p'),
  session('a3', '/code/p'),
  session('b1', '/code/q'),
  session('b2', '/code/q'),
  session('h1', '/tmp'),
];

let api: DockviewApi;
let swaps: string[];
let removedWhileNotSwapping: string[];
let started: string[];
let moving = false;
let gone: string[];

function grid(): DockviewApi {
  const el = document.createElement('div');
  document.body.append(el);
  const made = createDockview(el, {
    createComponent: () => ({ element: document.createElement('div'), init: () => undefined }),
  });
  made.layout(1000, 600);
  return made;
}

const add = (id: string, position?: { at: string; direction?: 'right' | 'below' | 'within' }): void => {
  api.addPanel({
    id: `session-${id}`,
    component: 'sessionCard',
    params: { cardId: id },
    ...(position ? { position: { referencePanel: `session-${position.at}`, direction: position.direction ?? 'right' } } : {}),
  });
};
const width = (id: string): number => Math.round(api.getPanel(`session-${id}`)!.group.api.width);
const onScreen = (): string[] => api.panels.map((p) => p.id.replace(/^session-/, '')).sort();
// (the dock's own root is a split even round one pane)
const shape = (n: PaneNode | null = pruneTree(readDock(api.toJSON()).tree, () => true)): unknown =>
  !n ? null : n.kind === 'pane' ? n.views.map((v) => v.replace(/^session-/, '')).join('+') : { [n.dir]: n.children.map(shape) };
/** exactly what the user would see: panes, tabs, the tab in front, sizes to a pixel or two, and where they are */
const picture = (): unknown => ({
  shape: shape(),
  active: api.activePanel?.id,
  panes: panesOf(readDock(api.toJSON()).tree).map((p) => [p.front, Math.round(p.size / 5)]),
});

beforeEach(() => {
  document.body.replaceChildren();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  sessionStore.setProjects([]);
  sessionStore.setShowing(HOME);
  sessionStore.setSessions([]);
  for (const s of S) {
    sessionStore.setPresentation(s.id, { ladder: 'expanded', slot: null, home: null, unopened: false, poppedOut: false });
  }
  sessionStore.setLayout({ mode: 'grid', maximized: null, restore: {} });
  sessionStore.setSessions(S);
  sessionStore.setProjects(P);
  api = grid();
  swaps = [];
  removedWhileNotSwapping = [];
  api.onDidRemovePanel((p) => {
    if (!isSwapping()) removedWhileNotSwapping.push(p.id);
  });
  started = [];
  moving = false;
  gone = [];
  startWorkspaces({
    swapped: (_api, trigger) => swaps.push(trigger),
    changed: () => undefined,
    moving: () => moving,
    gone: (cardId) => gone.push(cardId),
    start: (cardId) => Promise.resolve(started.push(cardId)),
  });
});

/** Everything in one workspace, as it was before the update: [ a1+a2 | [ b1 / a3 ] | b2 | h1 ]. */
function mixed(): void {
  add('a1');
  add('a2', { at: 'a1', direction: 'within' });
  add('b1', { at: 'a1' });
  add('a3', { at: 'b1', direction: 'below' });
  add('b2', { at: 'b1' });
  add('h1', { at: 'b2' });
}

describe('the one-time split', () => {
  it("gives each project today's arrangement without the other projects' cards", () => {
    mixed();
    api.getPanel('session-a1')!.api.setActive();
    settleProjects(api);

    // the card the user was in says which project they were looking at
    expect(sessionStore.getState().showing).toBe('p');
    expect(shape()).toEqual({ row: ['a1+a2', 'a3'] });
    expect(api.activePanel?.id).toBe('session-a1');

    showWorkspace(api, 'q');
    expect(shape()).toEqual({ row: ['b1', 'b2'] });
    showWorkspace(api, HOME);
    expect(shape()).toBe('h1');
  });

  it('closes nothing: every card keeps its rung, and no panel went by itself', () => {
    mixed();
    settleProjects(api);
    expect(removedWhileNotSwapping).toEqual([]);
    for (const s of S) expect(sessionStore.getPresentation(s.id).ladder).toBe('expanded');
  });

  it('saves nothing before the projects are known, so a half-read start cannot pass for a split', () => {
    mixed();
    expect(savedWorkspaces()).toBeNull();
    settleProjects(api);
    expect(Object.keys(savedWorkspaces()!.kept).sort()).toHaveLength(2);
  });

  it('with no projects everything stays where it is, in Home', () => {
    sessionStore.setProjects([]);
    mixed();
    const before = picture();
    settleProjects(api);
    expect(picture()).toEqual(before);
    expect(sessionStore.getState().showing).toBe(HOME);
  });
});

describe('switching', () => {
  beforeEach(() => {
    mixed();
    api.getPanel('session-a1')!.api.setActive();
    settleProjects(api);
  });

  it('shows each project as it was left: sizes, tabs, the tab in front and the card last in', () => {
    api.getPanel('session-a1')!.group.api.setSize({ width: 720 });
    api.getPanel('session-a3')!.api.setActive();
    api.getPanel('session-a2')!.group.model.openPanel(api.getPanel('session-a2')!, { skipSetGroupActive: true });
    const p = picture();
    expect(width('a1')).toBe(720);

    showWorkspace(api, 'q');
    api.getPanel('session-b2')!.group.api.setSize({ width: 250 });
    api.getPanel('session-b2')!.api.setActive();
    const q = picture();
    for (let i = 0; i < 3; i++) {
      showWorkspace(api, 'p');
      expect(picture()).toEqual(p);
      showWorkspace(api, 'q');
      expect(picture()).toEqual(q);
    }
    expect(onScreen()).toEqual(['b1', 'b2']);
  });

  it('keeps a deep arrangement, pane by pane', () => {
    add('h2', { at: 'a3', direction: 'below' });
    // not one of the sessions the list knows: it stays with the workspace it is in
    add('h3', { at: 'h2' });
    api.getPanel('session-h2')!.group.api.setSize({ height: 120 });
    const p = picture();
    showWorkspace(api, 'q');
    sessionStore.setSessions([...S, session('h2', '/code/p'), session('h3', '/code/p')]);
    showWorkspace(api, 'p');
    expect(picture()).toEqual(p);
  });

  it('lands in the session gone to', () => {
    goToWorkspaceOf(api, 'b1');
    expect(api.activePanel?.id).toBe('session-b1');
    goToWorkspaceOf(api, 'a2');
    expect(sessionStore.getState().showing).toBe('p');
    expect(api.activePanel?.id).toBe('session-a2');
  });

  it('is nothing to do for the workspace on screen', () => {
    swaps.length = 0;
    expect(showWorkspace(api, 'p')).toBe(false);
    expect(goToWorkspaceOf(api, 'a3')).toBe(false);
    expect(swaps).toEqual([]);
  });

  it('a project that was never arranged is empty, and comes and goes', () => {
    sessionStore.setProjects([...P, project('r')]);
    showWorkspace(api, 'r');
    expect(onScreen()).toEqual([]);
    showWorkspace(api, 'p');
    expect(shape()).toEqual({ row: ['a1+a2', 'a3'] });
  });

  it('a card folded away meanwhile does not come back by itself', () => {
    showWorkspace(api, 'q');
    sessionStore.setPresentation('a3', { ladder: 'hidden' });
    showWorkspace(api, 'p');
    expect(shape()).toBe('a1+a2');
  });

  it('what a card remembers of its pane follows the pane to its new id', () => {
    const paneOf = (id: string): string => api.getPanel(`session-${id}`)!.group.id;
    sessionStore.setPresentation('a3', { slot: { location: 'grid', groupId: paneOf('a3'), index: 0 } as never });
    sessionStore.setPresentation('a2', { slot: { location: 'grid', groupId: 'was-closed', index: 0 } as never });
    showWorkspace(api, 'q');
    showWorkspace(api, 'p');
    expect(sessionStore.getPresentation('a3').slot?.groupId).toBe(paneOf('a3'));
    // no pane made later may be taken for one that is gone
    expect(sessionStore.getPresentation('a2').slot?.groupId).toMatch(/^gone-p-/);
  });

  it('a layout mode changed meanwhile acts on the workspace that comes up', () => {
    showWorkspace(api, 'q');
    sessionStore.setLayout({ mode: 'focus', maximized: null, restore: {} });
    swaps.length = 0;
    showWorkspace(api, 'p');
    expect(swaps).toEqual(['switch']);
  });

  it('a maximize belongs to the workspace it was made in', () => {
    sessionStore.setLayout({ mode: 'grid', maximized: 'a1', restore: { a3: 'expanded' } });
    showWorkspace(api, 'q');
    expect(sessionStore.getLayout().maximized).toBeNull();
    showWorkspace(api, 'p');
    expect(sessionStore.getLayout()).toMatchObject({ maximized: 'a1', restore: { a3: 'expanded' } });
  });

  describe('a session is closed in a project that is not on screen, while one is maximized there (issue 2285)', () => {
    const rung = (id: string): string => sessionStore.getPresentation(id).ladder;
    /** a1 fills p: a2 was folded for it, and a3 was put away by hand before that. Then q is shown. */
    beforeEach(() => {
      vi.stubGlobal('switchboard', { sessions: { closeCard: () => Promise.resolve() } });
      sessionStore.setPresentation('a2', { ladder: 'collapsed' });
      sessionStore.setPresentation('a3', { ladder: 'hidden' });
      showWorkspace(api, 'q');
      showWorkspace(api, 'p');
      expect(onScreen()).toEqual(['a1']);
      sessionStore.setLayout({ mode: 'grid', maximized: 'a1', restore: { a1: 'expanded', a2: 'expanded', a3: 'hidden' } });
      showWorkspace(api, 'q');
    });
    afterEach(() => vi.unstubAllGlobals());

    it('the maximized one: what was folded for it is back, and what the user put away is not', () => {
      const before = picture();
      forgetClosedCard('a1', api);
      expect(picture()).toEqual(before);
      expect([rung('a2'), rung('a3')]).toEqual(['expanded', 'hidden']);
      // the same through the workspace file
      openWorkspaces(loadWorkspaces(JSON.parse(JSON.stringify(savedWorkspaces())), (id) => id !== 'session-a1'));
      showWorkspace(api, 'p');
      expect(onScreen()).toEqual(['a2']);
      expect(sessionStore.getLayout()).toMatchObject({ maximized: null, restore: {} });
    });

    it('a folded one: the maximize stays, and undoing it does not look for that one', () => {
      forgetClosedCard('a2', api);
      showWorkspace(api, 'p');
      expect(onScreen()).toEqual(['a1']);
      expect(sessionStore.getLayout()).toMatchObject({ maximized: 'a1', restore: { a1: 'expanded', a3: 'hidden' } });
      expect(sessionStore.getLayout().restore).not.toHaveProperty('a2');
    });

    it('both in one go: neither comes back', () => {
      forgetClosedCard('a1', api);
      forgetClosedCard('a2', api);
      showWorkspace(api, 'p');
      expect(onScreen()).toEqual([]);
    });

    it('one that was folded away itself since: its maximize no longer stands, and nothing moves', () => {
      sessionStore.setPresentation('a1', { ladder: 'collapsed' });
      forgetClosedCard('a1', api);
      expect(rung('a2')).toBe('collapsed');
      showWorkspace(api, 'p');
      expect(sessionStore.getLayout().maximized).toBeNull();
    });

    it("a project's PM, which is only put away, and a session the list has dropped already", () => {
      sessionStore.setProjects([{ ...P[0], pms: ['a1'] }, P[1]]);
      forgetClosedCard('a1', api);
      expect([rung('a1'), rung('a2')]).toEqual(['hidden', 'expanded']);

      showWorkspace(api, 'p');
      sessionStore.setPresentation('a1', { ladder: 'expanded' });
      sessionStore.setLayout({ mode: 'grid', maximized: 'a1', restore: { a1: 'expanded', a2: 'expanded' } });
      showWorkspace(api, 'q');
      sessionStore.setPresentation('a2', { ladder: 'collapsed' });
      sessionStore.setProjects(P);
      sessionStore.setSessions(S.filter((s) => s.id !== 'a1'));
      forgetClosedCard('a1', api);
      expect(rung('a2')).toBe('expanded');
    });
  });

  it('a session that needs the user in another project changes nothing on screen, and is there next time', () => {
    showWorkspace(api, 'q');
    sessionStore.setPresentation('a3', { ladder: 'hidden' });
    const before = picture();
    expect(joinElsewhere(api, 'a3')).toBe(true);
    expect(picture()).toEqual(before);
    expect(isDocked(api, 'a3')).toBe(false);
    showWorkspace(api, 'p');
    expect(onScreen()).toEqual(['a1', 'a2', 'a3']);
    // ...and one of the project on screen is the caller's own business
    expect(joinElsewhere(api, 'a3')).toBe(false);
  });

  it('a file goes with the session it was opened from, and is brought over rather than opened twice', () => {
    api.addPanel({ id: 'doc-1', component: 'document', params: { sessionId: 'a1' }, position: { direction: 'right' } });
    showWorkspace(api, 'q');
    expect(api.getPanel('doc-1')).toBeUndefined();
    expect(bringPanel(api, 'doc-1', () => api.groups[0])?.id).toBe('doc-1');
    expect(bringPanel(api, 'doc-2', () => api.groups[0])).toBeNull();
    api.removePanel(api.getPanel('doc-1')!);
    showWorkspace(api, 'p');
    expect(api.getPanel('doc-1')).toBeUndefined();
  });

  it('a file, its new name and the theme are kept up with while it is off screen', () => {
    api.addPanel({
      id: 'doc-1',
      component: 'document',
      params: { sessionId: 'a1', path: '/code/p/docs/a.md', colorScheme: 'light' },
      position: { direction: 'right' },
    });
    showWorkspace(api, 'q');
    movedElsewhere('/code/p/docs', '/code/p/manual');
    repaintElsewhere('dark');
    showWorkspace(api, 'p');
    expect(api.getPanel('doc-1')?.params).toEqual({ sessionId: 'a1', path: '/code/p/manual/a.md', colorScheme: 'dark' });
  });

  it('a file panel comes back on the file its unsaved text is in, whatever it was opened on', () => {
    api.addPanel({ id: 'doc-1', component: 'document', params: { sessionId: 'a1', path: '/code/p/a.md' }, position: { direction: 'right' } });
    // a link was followed in it, and that file is being edited
    openBuffer('doc-1', { path: '/code/p/b.md', text: 'one', version: { mtimeMs: 1, size: 3, hash: 'h' } } as unknown as LoadedFile);
    showWorkspace(api, 'q');
    showWorkspace(api, 'p');
    expect(api.getPanel('doc-1')?.params?.path).toBe('/code/p/b.md');
    closeBuffer('doc-1');
  });

  it('what a layout sweep had left to do is done to the record', () => {
    sessionStore.setPresentation('a3', { ladder: 'collapsed' });
    api.removePanel(api.getPanel('session-a3')!);
    showWorkspace(api, 'q');
    expect(moveElsewhere(api, 'a3', 'expanded')).toBe(true);
    expect(moveElsewhere(api, 'a2', 'collapsed')).toBe(true);
    // ...and one that is on screen is the sweep's own to move
    expect(moveElsewhere(api, 'b1', 'collapsed')).toBe(false);
    showWorkspace(api, 'p');
    expect(onScreen()).toEqual(['a1', 'a3']);
  });

  it('a session asked for in a project the user has left since is there when they go back', () => {
    showWorkspace(api, 'q');
    const before = picture();
    expect(addElsewhere('p', 'n1', '/code/p', 'N1')).toBe(true);
    expect(picture()).toEqual(before);
    sessionStore.setSessions([...S, session('n1', '/code/p')]);
    showWorkspace(api, 'p');
    expect(onScreen()).toEqual(['a1', 'a2', 'a3', 'n1']);
    expect(addElsewhere('p', 'n2', '/code/p', 'N2')).toBe(false);
  });

  it("another project's card that comes home leaves the card in front in front, and says so", () => {
    noteInFront(api.getPanel('session-a3'));
    add('b1', { at: 'a3' });
    api.getPanel('session-b1')!.api.setActive();
    swaps.length = 0;
    expect(sendToOwnWorkspace(api, 'b1', null)).toBe(true);
    expect(api.activePanel?.id).toBe('session-a3');
    expect(swaps).toEqual(['react']); // which is what reports who is in front
    expect(onScreen()).toEqual(['a1', 'a2', 'a3']);
    expect(removedWhileNotSwapping).toEqual([]);
  });

  it('a closed session is in no workspace', () => {
    showWorkspace(api, 'q');
    forgetInWorkspaces('a3');
    showWorkspace(api, 'p');
    expect(shape()).toBe('a1+a2');
  });
});

describe('projects that come and go', () => {
  beforeEach(() => {
    mixed();
    api.getPanel('session-h1')!.api.setActive();
    settleProjects(api);
  });

  it('a project taken out of the list gives its cards to Home', () => {
    expect(sessionStore.getState().showing).toBe(HOME);
    sessionStore.setProjects([P[0]]);
    settleProjects(api);
    expect(onScreen()).toEqual(['b1', 'b2', 'h1']);
  });

  it('taken out while it is on screen, its cards stay on screen', () => {
    showWorkspace(api, 'q');
    sessionStore.setProjects([P[0]]);
    settleProjects(api);
    expect(sessionStore.getState().showing).toBe(HOME);
    expect(onScreen()).toEqual(['b1', 'b2', 'h1']);
  });

  it('a new session whose project was a guess is followed there', () => {
    add('n1');
    noteNewCard('n1');
    sessionStore.setPresentation('n1', { ladder: 'expanded' });
    settleNew(api); // no list has it yet
    expect(sessionStore.getState().showing).toBe(HOME);
    sessionStore.setSessions([...S, { ...session('n1', '/trees/x'), repoKey: '/code/q/.git' }]);
    settleNew(api);
    expect(sessionStore.getState().showing).toBe('q');
    expect(onScreen()).toEqual(['b1', 'b2', 'n1']);
    expect(api.activePanel?.id).toBe('session-n1');
  });
});

describe('a saved pop-out whose window is not open yet', () => {
  // the dock makes its pane at once, and it says `grid` and stands in no
  // document until a timer has opened the window
  function popping(id: string): void {
    const group = api.getPanel(`session-${id}`)!.group;
    Object.defineProperty(group.element, 'isConnected', { value: false, configurable: true });
  }
  const opened = (id: string): void => {
    const group = api.getPanel(`session-${id}`)!.group;
    delete (group.element as unknown as Record<string, unknown>).isConnected;
  };

  it('is not closed by going to another project', () => {
    mixed();
    api.getPanel('session-a1')!.api.setActive();
    settleProjects(api);
    popping('a3');
    showWorkspace(api, 'q');
    expect(onScreen()).toEqual(['a3', 'b1', 'b2']);
    expect(isDocked(api, 'a3')).toBe(false);
  });

  it('with a window of its own in front, the card the user was last in here is still known', () => {
    mixed();
    api.getPanel('session-a1')!.api.setActive();
    settleProjects(api);
    add('a4', { at: 'a3' });
    api.getPanel('session-a3')!.api.setActive();
    noteInFront(api.activePanel);
    popping('a4');
    api.getPanel('session-a4')!.api.setActive();
    noteInFront(api.activePanel);
    showWorkspace(api, 'q');
    showWorkspace(api, 'p');
    // not a1, which is what the first pane shows
    expect(api.activePanel?.id).toBe('session-a3');
  });

  it('is waited for before the cards are sorted by project', () => {
    vi.useFakeTimers();
    try {
      mixed();
      api.getPanel('session-b2')!.api.setActive();
      popping('b2');
      settleProjects(api);
      expect(savedWorkspaces()).toBeNull();
      // a folded card asks for the user meanwhile: it must not cost its project
      // the arrangement that is about to be made for it
      sessionStore.setSessions([...S, session('a9', '/code/p')]);
      sessionStore.setPresentation('a9', { ladder: 'hidden' });
      joinElsewhere(api, 'a9');
      opened('b2');
      vi.advanceTimersByTime(150);
      expect(savedWorkspaces()).not.toBeNull();
      expect(sessionStore.getState().showing).toBe('q');
      showWorkspace(api, 'p');
      expect(onScreen()).toEqual(['a1', 'a2', 'a3', 'a9']);
      expect(panesOf(readDock(api.toJSON()).tree).length).toBeGreaterThan(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('one that never opens does not hold the split up for ever, and with it in front the user lands in a project', () => {
    vi.useFakeTimers();
    try {
      mixed();
      api.getPanel('session-h1')!.api.setActive();
      popping('h1');
      settleProjects(api);
      vi.advanceTimersByTime(10_000);
      // nothing of Home is on screen here: the first pane says where they are
      expect(sessionStore.getState().showing).toBe('p');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a restart', () => {
  it('opens on the project last looked at, with every arrangement', () => {
    mixed();
    api.getPanel('session-a1')!.api.setActive();
    settleProjects(api);
    showWorkspace(api, 'q');
    showWorkspace(api, 'p');
    api.getPanel('session-a1')!.group.api.setSize({ width: 700 });
    showWorkspace(api, 'q');
    const written = JSON.stringify({ layout: api.toJSON(), workspaces: savedWorkspaces() });
    const file = JSON.parse(written) as { layout: ReturnType<DockviewApi['toJSON']>; workspaces: unknown };
    const q = picture();

    // a new run: a new dock, nothing known yet
    api = grid();
    sessionStore.setShowing(HOME);
    startWorkspaces({ swapped: () => undefined, changed: () => undefined, moving: () => false, gone: () => undefined, start: () => Promise.resolve() });
    openWorkspaces(loadWorkspaces(file.workspaces, () => true));
    api.fromJSON(file.layout);
    settleProjects(api);
    expect(sessionStore.getState().showing).toBe('q');
    expect(picture()).toEqual(q);
    expect(panelsIn(savedWorkspaces()!.kept.p).sort()).toEqual(['session-a1', 'session-a2', 'session-a3']);
    showWorkspace(api, 'p');
    expect(shape()).toEqual({ row: ['a1+a2', 'a3'] });
    expect(width('a1')).toBe(700);
  });
});

// Hidden is not closed: after a restart a session runs whichever project is on screen.
describe('after a restart, the sessions of the projects that are not on screen', () => {
  const pane = (id: string, views: string[], front: string) => ({ kind: 'pane', id, views, front, size: 100 });
  const card = (id: string) => ({ component: 'sessionCard', title: id, params: { cardId: id, folder: `/f/${id}` } });
  /** p is on screen with a1. q has b1 in front of b2; Home has h1. */
  const reopen = (): void => {
    const file = {
      showing: 'p',
      kept: {
        q: { tree: pane('1', ['session-b1', 'session-b2'], 'session-b1'), panels: { 'session-b1': card('b1'), 'session-b2': card('b2') } },
        [HOME]: { tree: pane('1', ['session-h1'], 'session-h1'), panels: { 'session-h1': card('h1') } },
      },
    };
    openWorkspaces(loadWorkspaces(file, () => true));
    add('a1');
    settleProjects(api);
    startOffScreenSessions();
  };
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    stopWorkspaces();
    // what these held is this file's, not the next test's
    for (const s of S) restoredStarts.promote(s.id);
    vi.useRealTimers();
  });

  it('start by themselves, and nothing on screen changes', async () => {
    reopen();
    expect(started).toEqual([]); // those on screen ask first
    await vi.advanceTimersByTimeAsync(10_000);
    // b2 is behind a tab: it starts when it is looked at, as it did in the one workspace
    expect([...started].sort()).toEqual(['b1', 'h1']);
    expect(sessionStore.getState().showing).toBe('p');
    expect(onScreen()).toEqual(['a1']);
  });

  it('are left to their own cards when the user goes there first, and are started once', async () => {
    reopen();
    showWorkspace(api, 'q');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(started).toEqual(['h1']);
    expect(restoredStarts.isHeld('b1')).toBe(true); // its card asks, in its turn
    showWorkspace(api, 'p');
    showWorkspace(api, HOME);
    showWorkspace(api, 'p');
    await vi.advanceTimersByTimeAsync(10_000);
    // here no card asked for b1 while it was up, so it is still to be started
    expect([...started].sort()).toEqual(['b1', 'h1']);
  });

  it('that are still in line when the user goes there leave it to their cards', async () => {
    reopen();
    // three cards on screen have every slot
    const slots = ['a1', 'a2', 'a3'];
    restoredStarts.hold(slots);
    for (const id of slots) void restoredStarts.request(id, () => new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(400);
    expect([restoredStarts.isWaiting('b1'), restoredStarts.isWaiting('h1')]).toEqual([true, true]);
    showWorkspace(api, 'q');
    expect([restoredStarts.isWaiting('b1'), restoredStarts.isHeld('b1')]).toEqual([false, true]);
    expect(restoredStarts.isWaiting('h1')).toBe(true);
    // folded away while it waits: its turn comes and nothing starts
    sessionStore.setPresentation('h1', { ladder: 'hidden' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(started).toEqual([]);
  });

  it('do not start when they were folded away, or closed before their turn', async () => {
    reopen();
    sessionStore.setPresentation('b1', { ladder: 'hidden' });
    sessionStore.setPresentation('b2', { ladder: 'hidden' });
    forgetInWorkspaces('h1');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(started).toEqual([]);
  });

  it('are not started by a grid that is gone', async () => {
    reopen();
    stopWorkspaces();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(started).toEqual([]);
  });
});

describe("a project with nothing in it shows its PM's card (issue 2254)", () => {
  /** p has a PM, `pm`; nothing of p was ever put up */
  const withPm = (): void => {
    sessionStore.setSessions([...S, session('pm', '/code/p')]);
    sessionStore.setProjects([{ ...P[0], pm: 'pm' }, P[1]]);
    sessionStore.setPresentation('pm', { ladder: 'expanded', slot: null, home: null, unopened: false, poppedOut: false });
    for (const id of ['a1', 'a2', 'a3']) sessionStore.setPresentation(id, { ladder: 'hidden' });
    api.onDidLayoutChange(() => checkStartView(api));
  };
  /** the card goes, as closing or folding it does */
  const putAway = (id: string): void => {
    sessionStore.setPresentation(id, { ladder: 'hidden' });
    api.removePanel(api.getPanel(`session-${id}`)!);
    notePutAway(id);
    checkStartView(api);
  };
  const settle = (): void => void vi.advanceTimersByTime(START_VIEW_AFTER_MS * 3);

  beforeEach(() => {
    vi.useFakeTimers();
    withPm();
    settleProjects(api);
  });
  afterEach(() => {
    stopWorkspaces();
    vi.useRealTimers();
    sessionStore.setLayout({ mode: 'grid', maximized: null, restore: {} });
  });

  it('one that was never arranged: the card alone, at full size, and in front', () => {
    expect(sessionStore.getState().showing).toBe(HOME);
    showWorkspace(api, 'p');
    settle();
    expect(onScreen()).toEqual(['pm']);
    expect(width('pm')).toBe(1000);
    expect(api.activePanel?.id).toBe('session-pm');
    // built from its row: the folder is what the card starts in
    expect(api.getPanel('session-pm')!.params).toMatchObject({ cardId: 'pm', folder: '/code/p' });
  });

  it('with several it is the first one that is there; with none the project stays empty (issue 2352)', () => {
    sessionStore.setSessions([...S, session('two', '/code/p'), session('pm', '/code/p')]);
    sessionStore.setProjects([{ ...P[0], pms: ['closed', 'pm', 'two'] }, { ...P[1], pms: [] }]);
    showWorkspace(api, 'p');
    settle();
    expect(onScreen()).toEqual(['pm']);
    for (const id of ['b1', 'b2']) sessionStore.setPresentation(id, { ladder: 'hidden' });
    showWorkspace(api, 'q');
    settle();
    expect(onScreen()).toEqual([]);
  });

  it('Home has no PM, and neither has a project whose record names none', () => {
    checkStartView(api);
    settle();
    expect(onScreen()).toEqual([]);
    showWorkspace(api, 'q');
    settle();
    expect(onScreen()).toEqual([]);
  });

  it('a project with a card in it is shown as it was left', () => {
    add('a1');
    sessionStore.setPresentation('a1', { ladder: 'expanded' });
    api.getPanel('session-a1')!.api.setActive();
    sessionStore.setProjects([{ ...P[0], pm: 'pm' }]);
    settleProjects(api);
    settle();
    expect(sessionStore.getState().showing).toBe('p');
    expect(onScreen()).toEqual(['a1']);
  });

  it('the last card put away brings the PM up; the PM itself put away does not come straight back', () => {
    showWorkspace(api, 'p');
    settle();
    add('a1', { at: 'pm' });
    putAway('pm');
    settle();
    expect(onScreen()).toEqual(['a1']);
    putAway('a1');
    settle();
    expect(onScreen()).toEqual(['pm']);
    putAway('pm');
    settle();
    expect(onScreen()).toEqual([]);
    // the next time the project is shown it is there again
    showWorkspace(api, HOME);
    showWorkspace(api, 'p');
    settle();
    expect(onScreen()).toEqual(['pm']);
  });

  it('a PM nobody has opened is put away and unopened, so no layout mode gives it a card; one with a card is left', () => {
    const fresh = [...S, { ...session('pm', '/code/p'), status: 'not-started' as const }];
    const rung = () => {
      const { ladder, unopened } = sessionStore.getPresentation('pm');
      return { ladder, unopened };
    };
    sessionStore.setSessions(fresh);
    settle();
    checkStartView(api);
    settle();
    expect(rung()).toEqual({ ladder: 'hidden', unopened: true });
    showWorkspace(api, 'p');
    settle();
    expect(onScreen()).toEqual(['pm']);
    expect(rung()).toEqual({ ladder: 'expanded', unopened: false });
    // with its project off the screen the card is kept there, and still open
    showWorkspace(api, HOME);
    settle();
    expect(rung()).toEqual({ ladder: 'expanded', unopened: false });
  });

  it('while the screen is never still nothing puts it away, and it is known as new all the same (issue 2326)', () => {
    sessionStore.setSessions([...S, { ...session('pm', '/code/p'), status: 'not-started' as const }]);
    for (let i = 0; i < 20; i++) {
      checkStartView(api);
      vi.advanceTimersByTime(START_VIEW_AFTER_MS - 1);
    }
    expect(sessionStore.getPresentation('pm')).toMatchObject({ ladder: 'expanded', unopened: false });
    expect(isNewPm(api, 'pm')).toBe(true);
    settle();
    expect(sessionStore.getPresentation('pm')).toMatchObject({ ladder: 'hidden', unopened: true });
    expect(isNewPm(api, 'pm')).toBe(true);
    showWorkspace(api, 'p');
    settle();
    expect(isNewPm(api, 'pm')).toBe(false);
    // open there, with another project on the screen
    showWorkspace(api, HOME);
    expect(api.getPanel('session-pm')).toBeUndefined();
    expect(isNewPm(api, 'pm')).toBe(false);
  });

  it('a session gone to in it comes alone: the PM does not stand beside it', () => {
    sessionStore.setPresentation('a2', { ladder: 'expanded' });
    goToWorkspaceOf(api, 'a2');
    settle();
    expect(onScreen()).toEqual([]);
    add('a2');
    settle();
    expect(onScreen()).toEqual(['a2']);
  });

  it('a session that came and was closed at once leaves the project to its PM', () => {
    sessionStore.setPresentation('a2', { ladder: 'expanded' });
    goToWorkspaceOf(api, 'a2');
    add('a2');
    putAway('a2');
    settle();
    expect(onScreen()).toEqual(['pm']);
  });

  it('waits for a card that is on its way, and leaves an empty Queue empty', () => {
    moving = true;
    showWorkspace(api, 'p');
    settle();
    expect(onScreen()).toEqual([]);
    moving = false;
    settle();
    expect(onScreen()).toEqual(['pm']);
    showWorkspace(api, HOME);
    sessionStore.setPresentation('pm', { ladder: 'hidden' });
    sessionStore.setLayout({ mode: 'queue', maximized: null, restore: {} });
    showWorkspace(api, 'p');
    settle();
    expect(onScreen()).toEqual([]);
  });

  it('comes once the list names it, when the project was shown before that', () => {
    sessionStore.setSessions(S);
    showWorkspace(api, 'p');
    settle();
    expect(onScreen()).toEqual([]);
    sessionStore.setSessions([...S, session('pm', '/code/p')]);
    checkStartView(api);
    settle();
    expect(onScreen()).toEqual(['pm']);
  });

  it('a project that is gone again before the screen has settled takes its PM along too', () => {
    checkStartView(api);
    sessionStore.setProjects([P[1]]);
    sessionStore.setSessions(S);
    checkStartView(api);
    settle();
    expect(gone).toEqual(['pm']);
  });

  it('a PM that main took away with its project is taken out here; one that stays as a session is not', () => {
    checkStartView(api);
    settle();
    sessionStore.setProjects([P[1]]);
    checkStartView(api);
    settle();
    expect(gone).toEqual([]);
    sessionStore.setSessions(S);
    checkStartView(api);
    settle();
    expect(gone).toEqual(['pm']);
    checkStartView(api);
    settle();
    expect(gone).toEqual(['pm']);
  });
});

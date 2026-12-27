// @vitest-environment jsdom
// Issue 1725 — fold the Sessions list one thing at a time or all at once:
// project cards, what is folded inside them, and groups.
//
// The arithmetic is `lib/rail-collapse`'s and tested there. This file owns
// what only a mounted list can answer: that every control reaches the ONE
// `collapsed` set (persisted as `railCollapsed`), that a bulk action folds its
// own kind and nothing else, that each menu item is dimmed exactly when it
// would do nothing, and that a folded header still says what it hides.
// Issue 1730's boxes are CSS; what is pinned here is the structure they hang on.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import i18next from 'i18next';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { RailGroup, RailProject, RailSession } from '../model/types';
import { NO_ORDER } from '../lib/rail-order';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { pathKey, type WorktreeJob } from '../../../shared/projects';
import { uiDelete, uiGet, uiSet } from '../lib/ui-state';
import { helpersKey, worktreesKey } from '../lib/rail-collapse';
import { resetWorkersForTest, setWorkers } from '../lib/session-workers';
import { resetJobsForTests, setJobs } from '../lib/worktree-jobs';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};
let host: HTMLDivElement;
let root: Root;

/** a project with its primary checkout and the linked worktrees named */
const project = (id: string, linked: string[] = []): RailProject => ({
  id,
  name: id.toUpperCase(),
  color: GROUP_PALETTE[0],
  commonDir: `/${id}/.git`,
  primaryPath: `/${id}`,
  hiddenWorktrees: [],
  worktrees: [
    { path: `/${id}`, primary: true, branch: 'main', head: 'a', detached: false },
    ...linked.map((w) => ({ path: `/wt/${id}-${w}`, primary: false, branch: w, head: 'b', detached: false })),
  ],
});
const group = (id: string): RailGroup => ({ id, name: id.toUpperCase(), color: 'var(--status-working)' });

/** a session working in one of a project's folders */
const inFolder = (id: string, p: RailProject, folder: string, status = 'idle'): RailSession => ({
  id,
  title: id,
  status: status as RailSession['status'],
  folder,
  autoKey: folder,
  repoKey: pathKey(p.commonDir),
});

const P = project('p', ['fix', 'feat']);
const Q = project('q');

async function mount(opts: {
  projects?: RailProject[];
  groups?: RailGroup[];
  sessions?: RailSession[];
  needing?: string[];
  jobs?: WorktreeJob[];
}): Promise<void> {
  await act(async () => {
    root.render(
      <SessionsRail
        sessions={opts.sessions ?? []}
        groups={opts.groups ?? []}
        needing={new Set<string>(opts.needing ?? [])}
        palette={['var(--status-working)']}
        selectedId={null}
        pinned={new Set<string>()}
        manualOrder={NO_ORDER}
        onReorder={noop}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        onCreateGroup={noop}
        onRenameGroup={noop}
        onRecolorGroup={noop}
        onDeleteGroup={noop}
        onOpenInGroup={noop}
        onMoveToGroup={noop}
        onTogglePin={noop}
        projects={opts.projects ?? []}
        projectActions={{
          open: noop,
          newSessionIn: noop,
          rename: noop,
          recolor: noop,
          setHidden: noop,
          remove: noop,
        }}
      />
    );
  });
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string, within: ParentNode = host): T | null =>
  within.querySelector<T>(sel);
const card = (id: string): HTMLElement => $(`[data-project-card="${id}"]`)!;
const cardBody = (id: string): HTMLElement => $(`#project-body-${id}`)!;
const groupBody = (key: string): HTMLElement => $(`[data-group-card="${key}"] [data-rail-body]`)!;
const section = (p: string, folder: string): HTMLElement =>
  Array.from(card(p).querySelectorAll<HTMLElement>('[data-project-worktree]')).find(
    (el) => el.getAttribute('data-project-worktree') === folder
  )!;
/** are this project's worktrees folded away? */
const treesFolded = (p: string): boolean => $('[data-worktrees-body]', card(p))!.hidden;
const listItem = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-testid="rail-list-menu"] [data-group-menu-item="${id}"]`);
const projectItem = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-testid="project-menu"] [data-group-menu-item="${id}"]`);

async function click(el: HTMLElement): Promise<void> {
  await act(async () => el.click());
}
async function openListMenu(): Promise<void> {
  await click($('[data-rail-list-menu]')!);
}
async function runListItem(id: string): Promise<void> {
  await openListMenu();
  await click(listItem(id)!);
}
async function openProjectMenu(id: string): Promise<void> {
  await click($('[data-project-menu]', card(id))!);
}

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});

beforeEach(() => {
  uiDelete(['railCollapsed', 'railWidth']);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

const twoProjectsThreeGroups = {
  projects: [P, Q],
  groups: [group('g1'), group('g2'), group('g3')],
  sessions: [
    inFolder('a', P, '/p'),
    inFolder('b', Q, '/q'),
    { id: 'x', title: 'x', status: 'idle' as const, groupId: 'g1' },
    { id: 'y', title: 'y', status: 'idle' as const, groupId: 'g2' },
    { id: 'z', title: 'z', status: 'idle' as const, groupId: 'g3' },
  ],
};

describe('the Sessions list ⋯ menu (issue 1725)', () => {
  // ⏱ 30 s, not the 5 s default (issue 1960). The FIRST test in this file pays
  // for the file's first render; in seven full unit runs on the dev desktop
  // beside other workers' suites (22 to 323 node processes, CPU at 99 to 100%
  // for most of the heaviest runs) it was the slowest test every time, 0.8 to
  // 3.2 s, while no other test here passed 0.9 s. A worker's loaded run timed
  // this file out once. If the tests are reordered, the budget moves with the
  // first one.
  it('"Collapse all projects" folds both project cards and leaves the groups alone', { timeout: 30_000 }, async () => {
    await mount(twoProjectsThreeGroups);
    await runListItem('fold-projects');
    expect(cardBody('p').hidden).toBe(true);
    expect(cardBody('q').hidden).toBe(true);
    for (const g of ['g1', 'g2', 'g3']) expect(groupBody(g).hidden).toBe(false);
    // what is folded inside them is not what this touches
    expect(uiGet<string[]>('railCollapsed', []).sort()).toEqual(['project:p', 'project:q']);
  });

  it('"Collapse all groups" folds the three groups and leaves the projects alone', async () => {
    await mount(twoProjectsThreeGroups);
    await runListItem('fold-groups');
    for (const g of ['g1', 'g2', 'g3']) expect(groupBody(g).hidden).toBe(true);
    expect(cardBody('p').hidden).toBe(false);
    expect(cardBody('q').hidden).toBe(false);
  });

  it('"Collapse everything" folds cards, their worktrees and groups; "Expand everything" opens them all', async () => {
    await mount(twoProjectsThreeGroups);
    await click($('[data-worktrees-toggle="p"]')!);
    await runListItem('fold-everything');
    expect(cardBody('p').hidden).toBe(true);
    expect(treesFolded('p')).toBe(true);
    for (const g of ['g1', 'g2', 'g3']) expect(groupBody(g).hidden).toBe(true);

    await runListItem('unfold-everything');
    expect(cardBody('p').hidden).toBe(false);
    expect(cardBody('q').hidden).toBe(false);
    for (const f of ['/p', '/wt/p-fix', '/wt/p-feat']) expect(section('p', f)).toBeTruthy();
    for (const g of ['g1', 'g2', 'g3']) expect(groupBody(g).hidden).toBe(false);
  });

  it('dims each item exactly when it would do nothing, and a dimmed item does nothing', async () => {
    await mount(twoProjectsThreeGroups);
    await openListMenu();
    expect(listItem('fold-projects')!.getAttribute('aria-disabled')).toBe('false');
    expect(listItem('fold-groups')!.getAttribute('aria-disabled')).toBe('false');
    expect(listItem('fold-everything')!.getAttribute('aria-disabled')).toBe('false');
    // the worktrees start out folded, so there is something to open
    expect(listItem('unfold-everything')!.getAttribute('aria-disabled')).toBe('false');
    await click(listItem('unfold-everything')!);
    const open = [worktreesKey('p'), worktreesKey('q')];
    expect(uiGet<string[]>('railCollapsed', [])).toEqual(open);
    await openListMenu();
    expect(listItem('unfold-everything')!.getAttribute('aria-disabled')).toBe('true');
    await click(listItem('unfold-everything')!);
    expect(uiGet<string[]>('railCollapsed', [])).toEqual(open);

    await runListItem('fold-everything');
    await openListMenu();
    for (const id of ['fold-projects', 'fold-groups', 'fold-everything'])
      expect(listItem(id)!.getAttribute('aria-disabled'), id).toBe('true');
    expect(listItem('unfold-everything')!.getAttribute('aria-disabled')).toBe('false');
  });

  it('with no projects and no groups, has nothing to offer but says so', async () => {
    await mount({ sessions: [{ id: 'z', title: 'z', status: 'idle' }] });
    await openListMenu();
    for (const id of ['fold-projects', 'fold-groups', 'fold-everything', 'unfold-everything'])
      expect(listItem(id)!.getAttribute('aria-disabled'), id).toBe('true');
  });

  it('opens from the keyboard, and Escape puts the keyboard back on its button', async () => {
    await mount(twoProjectsThreeGroups);
    const button = $<HTMLButtonElement>('[data-rail-list-menu]')!;
    expect(button.getAttribute('aria-label')).toBe(i18next.t('rail.listMenuButton'));
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    await openListMenu();
    expect(document.activeElement).toBe(listItem('fold-projects'));
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(listItem('fold-projects')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('sits on the line with the list name, and the "+" buttons have a line of their own (issue 1761)', async () => {
    await mount(twoProjectsThreeGroups);
    const button = $('[data-rail-list-menu]')!;
    const nameLine = $('[data-rail-eyebrow]')!.parentElement!;
    expect(Array.from(nameLine.children)).toEqual([$('[data-rail-eyebrow]'), button]);
    const plus = $('[data-rail-add-buttons]')!;
    // (this mount passes no `onNewSession`, so "+ session" is not drawn here)
    expect(Array.from(plus.children).map((c) => c.textContent)).toEqual([
      i18next.t('projects.open'),
      i18next.t('rail.addGroup'),
    ]);
    // the two lines are the header's, name first: the ⋯ comes first in a Tab walk
    expect(Array.from($('[data-rail-header]')!.children)).toEqual([nameLine, plus]);
  });
});

describe('the Projects heading (issue 1725)', () => {
  it('is there only while a project is open', async () => {
    await mount({ groups: [group('g1')] });
    expect($('[data-projects-heading]')).toBeNull();
    await mount({ projects: [P] });
    expect($('[data-projects-toggle]')!.textContent).toContain(i18next.t('projects.sectionHeading', { count: 1 }));
  });

  it('folds every card, then opens them; one card opened by hand shows as mixed', async () => {
    await mount(twoProjectsThreeGroups);
    const toggle = (): HTMLElement => $('[data-projects-toggle]')!;
    expect($('[data-projects-heading]')!.getAttribute('data-projects-heading')).toBe('open');
    expect(toggle().getAttribute('aria-expanded')).toBe('true');

    await click(toggle());
    expect(cardBody('p').hidden).toBe(true);
    expect(cardBody('q').hidden).toBe(true);
    expect(groupBody('g1').hidden).toBe(false);
    expect($('[data-projects-heading]')!.getAttribute('data-projects-heading')).toBe('folded');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');

    // a bulk edit of the cards' own folds: the card's chevron still works
    await click($('[data-project-toggle="q"]')!);
    expect(cardBody('q').hidden).toBe(false);
    expect($('[data-projects-heading]')!.getAttribute('data-projects-heading')).toBe('mixed');
    expect($('[data-projects-mixed]')!.textContent).toBe(
      i18next.t('projects.sectionMixed', { folded: 1, count: 2 })
    );

    // from mixed, a click folds the rest
    await click(toggle());
    expect(cardBody('q').hidden).toBe(true);
    // and from folded, opens them all
    await click(toggle());
    expect(cardBody('p').hidden).toBe(false);
    expect(cardBody('q').hidden).toBe(false);
  });
});

describe("a project's worktrees, under one line (issue 2256)", () => {
  const sessions = [inFolder('main1', P, '/p'), inFolder('fix1', P, '/wt/p-fix'), inFolder('fix2', P, '/wt/p-fix')];

  it('start folded; the line says how many, opens them, and is a button that says which way it is', async () => {
    await mount({ projects: [P], sessions });
    const toggle = $('[data-worktrees-toggle="p"]')!;
    expect(toggle.textContent).toContain(i18next.t('projects.worktreesHeading', { count: 3 }));
    expect([toggle.getAttribute('aria-expanded'), treesFolded('p')]).toEqual(['false', true]);
    expect(section('p', '/wt/p-fix')).toBeUndefined();
    toggle.focus();
    await click(toggle);
    expect([toggle.getAttribute('aria-expanded'), treesFolded('p')]).toEqual(['true', false]);
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toBe($('[data-worktrees-body]'));
    expect(document.activeElement).toBe(toggle);
    // a session is named where it works, and drawn once, with the plain ones
    expect(section('p', '/wt/p-fix').textContent).toContain('fix1 and others (2)');
    expect(card('p').querySelectorAll('.rail-row')).toHaveLength(0);
    expect(host.querySelectorAll('[data-rail-open="fix1"]')).toHaveLength(1);
    // and the header's own ⊕ and ⋯ do not fold it
    await click($('[data-worktree-new-session]', section('p', '/wt/p-fix'))!);
    await click($('[data-worktree-menu]', section('p', '/wt/p-fix'))!);
    expect(treesFolded('p')).toBe(false);
  });

  it('the project ⋯ has the same, as the one of the two that does something', async () => {
    await mount({ projects: [P], sessions });
    await openProjectMenu('p');
    expect(projectItem('fold-worktrees')).toBeNull();
    expect(projectItem('unfold-worktrees')!.textContent).toBe(i18next.t('projects.unfoldWorktrees'));
    await click(projectItem('unfold-worktrees')!);
    expect(treesFolded('p')).toBe(false);
    await openProjectMenu('p');
    expect(projectItem('unfold-worktrees')).toBeNull();
    await click(projectItem('fold-worktrees')!);
    expect(treesFolded('p')).toBe(true);
    expect(cardBody('p').hidden).toBe(false);
  });

  it('one being built stays in view while the others are folded away', async () => {
    const job: WorktreeJob = {
      id: 'j1',
      projectId: 'p',
      branch: 'new-work',
      path: '/wt/p-new-work',
      title: 'new work',
      phase: 'copying',
      warnings: [],
    };
    await act(async () => setJobs([job]));
    try {
      await mount({ projects: [P], sessions });
      await runListItem('fold-everything');
      // the card itself folded: open it by hand, its worktrees stay folded
      await click($('[data-project-toggle="p"]')!);
      expect(treesFolded('p')).toBe(true);
      const row = $('[data-worktree-job]', cardBody('p'))!;
      expect(row.getAttribute('data-worktree-job')).toBe('copying');
      expect(row.closest('[hidden]')).toBeNull();
    } finally {
      await act(async () => resetJobsForTests());
    }
  });
});

describe('folds persist (issue 1725)', () => {
  it('writes every fold to the one railCollapsed set and reads it back on the next mount', async () => {
    await act(async () => setWorkers('x', [{ id: 'h', description: 'Look', state: 'working', startedAt: 1 }]));
    await mount(twoProjectsThreeGroups);
    await click($('[data-worktrees-toggle="p"]')!);
    await click($('[data-project-toggle="q"]')!);
    await click($('[data-helpers-toggle="x"]')!);
    expect($('[data-worker-row="h"]')).not.toBeNull();
    const saved = uiGet<string[]>('railCollapsed', []);
    expect([...saved].sort()).toEqual([helpersKey('x'), 'project:q', worktreesKey('p')].sort());

    await act(async () => root.unmount());
    root = createRoot(host);
    await mount(twoProjectsThreeGroups);
    expect([treesFolded('p'), cardBody('p').hidden, cardBody('q').hidden]).toEqual([false, false, true]);
    expect($('[data-worker-row="h"]')).not.toBeNull();
    await runListItem('fold-groups');
    expect(groupBody('g2').hidden).toBe(true);
    await act(async () => resetWorkersForTest());
  });

  it('what an older version folded is left as it was, and folds nothing here', async () => {
    const old = ['worktree:p:/wt/p-fix', 'worktree-open:p:/wt/p-feat|w1'];
    uiSet('railCollapsed', old);
    await mount({ projects: [P] });
    expect(cardBody('p').hidden).toBe(false);
    await click($('[data-worktrees-toggle="p"]')!);
    expect(uiGet<string[]>('railCollapsed', [])).toEqual([...old, worktreesKey('p')]);
  });
});

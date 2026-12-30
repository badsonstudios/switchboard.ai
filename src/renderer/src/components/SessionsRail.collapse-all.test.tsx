// @vitest-environment jsdom
// Issue 1725 — fold the Sessions list one thing at a time or all at once:
// project cards, and what is folded inside them and under a session.
//
// The arithmetic is `lib/rail-collapse`'s and tested there. This file owns
// what only a mounted list can answer: that every control reaches the ONE
// `collapsed` set (persisted as `railCollapsed`), that a bulk action folds its
// own kind and nothing else, that each menu item is dimmed exactly when it
// would do nothing.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import i18next from 'i18next';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { RailProject, RailSession } from '../model/types';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { pathKey, type WorktreeJob } from '../../../shared/projects';
import { uiDelete, uiGet, uiSet } from '../lib/ui-state';
import { helpersKey, PLAIN_KEY, treeFoldKey } from '../lib/rail-collapse';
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
  sessions?: RailSession[];
  /** card -> the one that started it */
  starters?: Record<string, string>;
}): Promise<void> {
  await act(async () => {
    root.render(
      <SessionsRail
        sessions={opts.sessions ?? []}
        calls={new Map()}
        palette={['var(--status-working)']}
        selectedId={null}
        pinned={new Set<string>()}
        plainOrder={[]}
        starters={new Map(Object.entries(opts.starters ?? {}))}
        onReorder={noop}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        onTogglePin={noop}
        projects={opts.projects ?? []}
        projectActions={{
          open: noop,
          rename: noop,
          recolor: noop,
          remove: noop,
        }}
      />
    );
  });
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string, within: ParentNode = host): T | null =>
  within.querySelector<T>(sel);
const cardBody = (id: string): HTMLElement => $(`#project-body-${id}`)!;
/** is what a session started folded away? */
const treeFolded = (id: string): boolean => $(`[data-rail-open="${id}"]`)!.closest('.rail-row')!.querySelector('[data-row-fold]')!.getAttribute('aria-expanded') === 'false';
const listItem = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-testid="rail-list-menu"] [data-group-menu-item="${id}"]`);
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

// two projects, and a plain session that started another
const LIST = {
  projects: [P, Q],
  sessions: [
    inFolder('a', P, '/p'),
    inFolder('b', Q, '/q'),
    { id: 'x', title: 'x', status: 'idle' as const },
    { id: 'y', title: 'y', status: 'idle' as const },
  ],
  starters: { y: 'x' },
};

describe('the Sessions list ⋯ menu (issue 1725)', () => {
  // ⏱ 30 s, not the 5 s default (issue 1960). The FIRST test in this file pays
  // for the file's first render; in seven full unit runs on the dev desktop
  // beside other workers' suites (22 to 323 node processes, CPU at 99 to 100%
  // for most of the heaviest runs) it was the slowest test every time, 0.8 to
  // 3.2 s, while no other test here passed 0.9 s. A worker's loaded run timed
  // this file out once. If the tests are reordered, the budget moves with the
  // first one.
  it('"Collapse all projects" folds both project cards and leaves the plain sessions alone', { timeout: 30_000 }, async () => {
    await mount(LIST);
    await runListItem('fold-projects');
    expect(cardBody('p').hidden).toBe(true);
    expect(cardBody('q').hidden).toBe(true);
    expect(treeFolded('x')).toBe(false);
    // what is folded inside them is not what this touches
    expect(uiGet<string[]>('railCollapsed', []).sort()).toEqual(['project:p', 'project:q']);
  });

  it('"Collapse everything" folds the cards, the plain sessions, and the sessions with others under them; "Expand everything" opens them all', async () => {
    await mount(LIST);
    await runListItem('fold-everything');
    expect([cardBody('p').hidden, cardBody('q').hidden, $('[data-rail-open="x"]')]).toEqual([true, true, null]);
    // the plain sessions opened by hand (issue 2374): the ones under others are folded still
    await click($('[data-plain-toggle]')!);
    expect(treeFolded('x')).toBe(true);

    await runListItem('unfold-everything');
    expect([cardBody('p').hidden, cardBody('q').hidden, treeFolded('x')]).toEqual([false, false, false]);
  });

  it('dims each item exactly when it would do nothing, and a dimmed item does nothing', async () => {
    await mount(LIST);
    await openListMenu();
    expect([...document.querySelectorAll<HTMLElement>('[data-testid="rail-list-menu"] [data-group-menu-item]')].map((i) => i.dataset.groupMenuItem))
      .toEqual(['fold-projects', 'fold-everything', 'unfold-everything']);
    expect(listItem('fold-projects')!.getAttribute('aria-disabled')).toBe('false');
    expect(listItem('fold-everything')!.getAttribute('aria-disabled')).toBe('false');
    expect(listItem('unfold-everything')!.getAttribute('aria-disabled')).toBe('true');
    await click(listItem('unfold-everything')!);
    expect(uiGet<string[]>('railCollapsed', [])).toEqual([]);

    await click($('[data-rail-list-menu]')!);
    if (!listItem('fold-everything')) await openListMenu();
    await click(listItem('fold-everything')!);
    expect(uiGet<string[]>('railCollapsed', []).sort()).toEqual(['project:p', 'project:q', PLAIN_KEY, treeFoldKey('x')].sort());
    await openListMenu();
    for (const id of ['fold-projects', 'fold-everything'])
      expect(listItem(id)!.getAttribute('aria-disabled'), id).toBe('true');
    expect(listItem('unfold-everything')!.getAttribute('aria-disabled')).toBe('false');
  });

  it('with no projects and nothing under anything, has nothing to offer but says so', async () => {
    await mount({ sessions: [{ id: 'z', title: 'z', status: 'idle' }] });
    await openListMenu();
    for (const id of ['fold-projects', 'fold-everything', 'unfold-everything'])
      expect(listItem(id)!.getAttribute('aria-disabled'), id).toBe('true');
  });

  it('opens from the keyboard, and Escape puts the keyboard back on its button', async () => {
    await mount(LIST);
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
    await mount(LIST);
    const button = $('[data-rail-list-menu]')!;
    const nameLine = $('[data-rail-eyebrow]')!.parentElement!;
    expect(Array.from(nameLine.children)).toEqual([$('[data-rail-eyebrow]'), button]);
    const plus = $('[data-rail-add-buttons]')!;
    // (this mount passes no `onNewSession`, so "+ session" is not drawn here)
    expect(Array.from(plus.children).map((c) => c.textContent)).toEqual([i18next.t('projects.open')]);
    // the two lines are the header's, name first: the ⋯ comes first in a Tab walk
    expect(Array.from($('[data-rail-header]')!.children)).toEqual([nameLine, plus]);
  });
});

describe('the Projects heading (issue 1725)', () => {
  it('is there only while a project is open', async () => {
    await mount({ sessions: [{ id: 'z', title: 'z', status: 'idle' }] });
    expect($('[data-projects-heading]')).toBeNull();
    await mount({ projects: [P] });
    expect($('[data-projects-toggle]')!.textContent).toContain(i18next.t('projects.sectionHeading', { count: 1 }));
  });

  it('folds every card, then opens them; one card opened by hand shows as mixed', async () => {
    await mount(LIST);
    const toggle = (): HTMLElement => $('[data-projects-toggle]')!;
    expect($('[data-projects-heading]')!.getAttribute('data-projects-heading')).toBe('open');
    expect(toggle().getAttribute('aria-expanded')).toBe('true');

    await click(toggle());
    expect(cardBody('p').hidden).toBe(true);
    expect(cardBody('q').hidden).toBe(true);
    expect(treeFolded('x')).toBe(false);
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

describe('a worktree being built (issue 1506)', () => {
  it("is under its project's row, and is there again when the project is opened", async () => {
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
      await mount({ projects: [P] });
      await runListItem('fold-everything');
      await click($('[data-project-toggle="p"]')!);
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
    await mount(LIST);
    await click($('[data-project-toggle="q"]')!);
    await click($('[data-helpers-toggle="x"]')!);
    expect($('[data-worker-row="h"]')).not.toBeNull();
    expect([...uiGet<string[]>('railCollapsed', [])].sort()).toEqual([helpersKey('x'), 'project:q'].sort());

    await act(async () => root.unmount());
    root = createRoot(host);
    await mount(LIST);
    expect([cardBody('p').hidden, cardBody('q').hidden]).toEqual([false, true]);
    expect($('[data-worker-row="h"]')).not.toBeNull();
    await act(async () => resetWorkersForTest());
  });

  it('what an older version folded is left as it was, and folds nothing here', async () => {
    const old = ['worktree:p:/wt/p-fix', 'worktree-open:p:/wt/p-feat|w1', 'worktrees-open:p', 'g1', 'ungrouped', 'auto:/p'];
    uiSet('railCollapsed', old);
    await mount(LIST);
    expect(cardBody('p').hidden).toBe(false);
    expect($('[data-rail-open="x"]')).not.toBeNull();
    await click($('[data-project-toggle="q"]')!);
    expect(uiGet<string[]>('railCollapsed', [])).toEqual([...old, 'project:q']);
  });
});

// @vitest-environment jsdom
// The Sessions list as a whole (issues 2256 and 2354, DESIGN 5.40 part D): the
// projects, each a heading with its PM's row and that one's running work under
// it, and then the user's own sessions there; last, the sessions of no project.
//
// Who stands where is `lib/groups`' and `lib/session-tree`'s, and what is
// counted is `shared/pm-board`'s, all tested there. This file owns what only a
// mounted list can answer.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import type { RailProject, RailSession } from '../model/types';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { pathKey } from '../../../shared/projects';
import type { ItemSession, JobItem, PmRecord } from '../../../shared/pm';
import { uiDelete, uiGet } from '../lib/ui-state';
import { projectFoldKey } from '../lib/rail-collapse';
import { pmWork, reviewTargets, stayingOf } from '../lib/session-tree';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { resetWorkersForTest, setWorkers } from '../lib/session-workers';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import { LIST_LOOKS, resetListLookForTests } from '../lib/list-look';
import { sessionStore } from '../store/session-store';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};
const AT = '2026-12-24T10:00:00.000Z';
let host: HTMLDivElement;
let root: Root;
const focused = vi.fn<(id: string) => void>();
const shown = vi.fn<(id: string) => void>();
const moved = vi.fn();

const project = (id: string, name: string): RailProject => ({
  id,
  name,
  color: GROUP_PALETTE[0],
  commonDir: `/${id}/.git`,
  primaryPath: `/${id}`,
  hiddenWorktrees: [],
  worktrees: [{ path: `/${id}`, primary: true, branch: 'main', head: 'a', detached: false }],
  pms: [`pm-${id}`],
});
const SHOP = project('shop', 'Shop');
const GAME = project('game', 'Game');
const s = (id: string, p?: RailProject, status = 'idle'): RailSession => ({
  id,
  title: `Card ${id}`,
  status: status as RailSession['status'],
  providerId: CLAUDE_PROVIDER_ID,
  folder: p ? p.primaryPath : `/elsewhere/${id}`,
  ...(p ? { repoKey: pathKey(p.commonDir) } : {}),
});
const on = (cardId: string, purpose: ItemSession['purpose'] = 'work'): ItemSession => ({ cardId, name: cardId, at: AT, purpose });
const item = (id: string, title: string, stage: string, sessions: ItemSession[] = [], over: Partial<JobItem> = {}): JobItem => ({
  id,
  title,
  stage,
  history: [{ stage, at: AT }],
  sessions,
  ...over,
});
const OVER = { ending: { kind: 'done' as const, at: AT } };
const record = (items: JobItem[]): PmRecord => ({
  cardId: 'pm-shop',
  past: [],
  job: {
    id: 'j',
    text: 'Gift cards',
    folder: '/shop',
    template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'Review', 'Done'] },
    atOnce: 5,
    overrides: {},
    state: 'running',
    startedAt: AT,
    items,
  },
});
// one with a worker session and its reviewer, one with a worker session that
// has sent work on, one nobody has started yet, and one that is over
const ITEMS = [
  item('101', 'Cards at the till', 'Review', [on('w1'), on('r1', 'review')]),
  item('102', 'Cards by post', 'Working', [on('w2')]),
  item('103', 'Refunds', 'Queued'),
  item('104', 'The old form', 'Done', [on('w4')], OVER),
];
const ALL = [
  s('mine', SHOP, 'working'),
  s('pm-shop', SHOP),
  s('w1', SHOP, 'working'),
  s('r1', SHOP, 'working'),
  s('w2', SHOP, 'working'),
  s('sent', SHOP),
  s('w4', SHOP),
  s('pm-game', GAME),
  s('away'),
  s('kid'),
];
const STARTERS = { w1: 'pm-shop', r1: 'pm-shop', w2: 'pm-shop', w4: 'pm-shop', kid: 'away' };

interface Given {
  sessions?: RailSession[];
  items?: JobItem[];
  projects?: RailProject[];
  needing?: string[];
  selected?: string;
}
async function mount(g: Given = {}): Promise<void> {
  const rec = record(g.items ?? ITEMS);
  const sessions = g.sessions ?? ALL;
  const calls = new Map((g.needing ?? []).map((id) => [id, 'needs'] as const));
  const work = pmWork([rec]);
  const inProject = new Map(sessions.flatMap((x) => (x.repoKey ? [[x.id, x.repoKey === pathKey(SHOP.commonDir) ? 'shop' : 'game'] as const] : [])));
  const staying = stayingOf(sessions, work, { pinned: new Set(), calling: calls, background: new Map(), held: [] });
  await act(async () => {
    sessionStore.setProjects(g.projects ?? [SHOP, GAME]);
    sessionStore.setStarters(new Map(Object.entries(STARTERS)));
    sessionStore.setSessions(sessions);
    setPmRecord({ cardId: 'pm-shop', record: rec });
    root.render(
      <SessionsRail
        sessions={sessions}
        calls={calls}
        palette={['var(--status-working)']}
        selectedId={g.selected ?? null}
        pinned={new Set()}
        plainOrder={[]}
        lineage={new Map([['sent', 'w2']])}
        starters={new Map(Object.entries(STARTERS))}
        reviews={reviewTargets([rec])}
        pms={new Set(['pm-shop', 'pm-game'])}
        work={work}
        staying={staying}
        inProject={inProject}
        onReorder={noop}
        onRename={noop}
        onFocus={focused}
        onDiff={noop}
        onClose={noop}
        onTogglePin={noop}
        projects={g.projects ?? [SHOP, GAME]}
        projectActions={{ open: noop, rename: noop, recolor: noop, remove: noop, move: moved }}
      />
    );
  });
}
const $ = <T extends HTMLElement = HTMLElement>(sel: string, within: ParentNode = host): T | null => within.querySelector<T>(sel);
const click = (el: Element): Promise<void> => act(async () => (el as HTMLElement).click());
const card = (id: string): HTMLElement => $(`[data-project-card="${id}"]`)!;
/** every row, top to bottom, with how far in it is */
const rows = (within: ParentNode = host): string[] =>
  [...within.querySelectorAll<HTMLElement>('[data-project-header], .rail-row')]
    .filter((r) => !r.closest('[hidden]'))
    .map((r) =>
      r.hasAttribute('data-project-header')
        ? `[${r.closest<HTMLElement>('[data-project-card]')!.dataset.projectCard}]`
        : `${r.dataset.railDepth ?? 0} ${r.querySelector<HTMLElement>('[data-rail-title]')!.dataset.railTitle}`
    );
/** what is under the PM of the shop */
const work = (): string[] => rows($('[data-pm-workers="pm-shop"]')!);
const line = (id: string): HTMLElement => $(`.rail-row[data-item-line="${id}"]`)!;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  vi.clearAllMocks();
  uiDelete(['railCollapsed', 'railWidth']);
  resetListLookForTests();
  setSessionOpener(shown);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  resetPmRecordsForTest();
  resetWorkersForTest();
  resetSessionOpenerForTest();
  sessionStore.setSessions([]);
  sessionStore.setProjects([]);
  sessionStore.setStarters(new Map());
  document.body.innerHTML = '';
});

describe('the blocks, top to bottom', () => {
  it.each(LIST_LOOKS)('%s: the projects with their PMs, the running work and the user’s own sessions there, then the plain ones', async (look) => {
    resetListLookForTests(look);
    await mount();
    expect(rows()).toEqual([
      '[shop]', '0 pm-shop', '1 w1', '2 r1', '1 w2', '2 sent', '1 j/103', '0 mine', '[game]', '0 pm-game',
      '0 away', '1 kid',
    ]);
    const heading = $('[data-plain-heading]')!;
    // the ones they started stand under them, and are not counted again
    expect($('[data-plain-count]', heading)!.textContent).toBe('Plain sessions · 1');
    const order = [$('[data-rail-open="mine"]')!, card('game'), heading, $('[data-rail-open="away"]')!];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // nobody is in it twice
    const ids = [...host.querySelectorAll<HTMLElement>('[data-rail-open]')].map((e) => e.dataset.railOpen);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('a session an older version had in a group is a plain one, and with no project there is no heading', async () => {
    await mount({ sessions: ALL.map((x) => (x.id === 'away' ? { ...x, groupId: 'g' } : x)) });
    // it takes what it started along
    expect(rows().slice(-2)).toEqual(['0 away', '1 kid']);
    // one box for all of them, and nothing of a group anywhere (issue 2257)
    expect(host.querySelectorAll('[data-rail-body]')).toHaveLength(1);
    expect($('[data-group-card], [data-rail-group-toggle], .rail-head')).toBeNull();
    await mount({ projects: [], sessions: [s('away'), s('kid')] });
    expect($('[data-plain-heading]')).toBeNull();
    expect(rows()).toEqual(['0 away', '1 kid']);
  });
});

describe("a project's running work", () => {
  it.each(LIST_LOOKS)('%s: a line is the number, the title and the stage, whether or not somebody is on it', async (look) => {
    resetListLookForTests(look);
    await mount();
    const says = (id: string): string[] =>
      ['[data-pm-item]', '[data-rail-title]', '[data-rail-state]'].map((q) => $(q, line(id))!.textContent);
    expect(says('101').slice(0, 2)).toEqual(['101', 'Cards at the till']);
    expect(says('101')[2]).toMatch(/review/i);
    expect(says('103').slice(0, 2)).toEqual(['103', 'Refunds']);
    expect(says('103')[2]).toMatch(/queued/i);
    // all of the title is on hover, where the list is too narrow for it (issue 2354)
    expect(line('103').title).toMatch(/^Refunds\n./);
    expect(line('101').title).toMatch(/^Cards at the till\n/);
    // the session's own name is one step away
    expect($('[data-rail-open="w1"]')!.getAttribute('aria-label')).toMatch(/101.*Cards at the till/);
  });

  it.each(LIST_LOOKS)('%s: nothing of a worktree is in the list: no box, tag, numbers or pull request (issue 2257)', async (look) => {
    resetListLookForTests(look);
    await mount();
    expect($('[data-worktree], [data-worktree-branch], [data-worktree-numbers], [data-worktree-pr], [data-worktree-primary], [data-worktree-found]')).toBeNull();
    expect(host.textContent).not.toMatch(/primary|found|worktree/i);
    // the one branch it says is each PM's own (issue 2354)
    expect([...host.querySelectorAll<HTMLElement>('[data-pm-branch]')].map((e) => `${e.closest<HTMLElement>('[data-pm-block]')!.dataset.pmBlock} ${e.textContent}`)).toEqual([
      'pm-shop main',
      'pm-game main',
    ]);
    for (const e of host.querySelectorAll('[data-pm-branch], [hidden]')) e.remove();
    expect(host.textContent).not.toMatch(/main/);
  });

  it('a line opens its worker session; one with none shows the board, and starts nothing', async () => {
    await mount();
    await click(line('102'));
    expect(focused.mock.calls).toEqual([['w2']]);
    await click($('[data-item-open="j/103"]')!);
    expect(focused).toHaveBeenCalledTimes(1);
    expect(shown.mock.calls[0][0]).toBe('pm-shop');
    expect(sessionStore.getPresentation('pm-shop').view).toBe('pm-board');
    expect($('[data-item-open="j/103"]')!.getAttribute('aria-label')).toMatch(/103.*Refunds.*queued/i);
  });

  it('an item that ends leaves the list with its session, and what it was under it goes up', async () => {
    await mount();
    expect(rows()).not.toContain('1 w4');
    const items = [ITEMS[0], { ...ITEMS[1], ...OVER, stage: 'Done' }, ITEMS[2], ITEMS[3]];
    await mount({ items, sessions: ALL.map((x) => (x.id === 'w2' ? { ...x, status: 'done' as const } : x)) });
    expect(work()).toEqual(['1 w1', '2 r1', '1 j/103', '1 sent']);
    // ...unless it is still busy: the item's line is gone, and the session is a row by its own name
    await mount({ items });
    expect(line('102')).toBeNull();
    expect(work()).toEqual(['1 w1', '2 r1', '1 j/103', '1 w2', '2 sent']);
    // ...or is waiting for an answer: a wait is never out of sight
    await mount({
      items,
      sessions: ALL.map((x) => (x.id === 'w2' ? { ...x, status: 'needs-permission' as const } : x)),
      needing: ['w2'],
    });
    expect(rows(card('shop'))).toContain('1 w2');
  });

  it("a double-click on an item's line renames nothing: the line does not show the session's name", async () => {
    await mount();
    const twice = (el: Element): Promise<void> => act(async () => void el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    await twice(line('101'));
    expect($('.rail-row input')).toBeNull();
    // a row that shows its session's name still does
    await twice($('[data-rail-open="mine"]')!.closest('.rail-row')!);
    expect($<HTMLInputElement>('.rail-row input')!.value).toBe('Card mine');
  });

  it('its worker session closed: the line stays, says so, and its reviewer is one step in under it', async () => {
    await mount({ sessions: ALL.filter((x) => x.id !== 'w1') });
    expect(work()).toEqual(['1 j/101', '2 r1', '1 w2', '2 sent', '1 j/103']);
    expect(line('101').title).not.toBe(line('103').title);
    const list = $('[data-rail-open="r1"]')!.closest<HTMLElement>('[role="group"]')!;
    expect(list.getAttribute('aria-label')).toBe('Under 101');
  });

  it('the heading folds, stays folded in the next window, and the summary stays', async () => {
    await mount();
    const summary = (): string => $('[data-project-summary]', card('shop'))!.textContent;
    expect(summary()).toBe('2 working');
    await click($('[data-project-toggle="shop"]')!);
    expect(rows()).toEqual(['[shop]', '[game]', '0 pm-game', '0 away', '1 kid']);
    expect(uiGet<string[]>('railCollapsed', [])).toEqual([projectFoldKey('shop')]);
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount();
    expect(rows().slice(0, 2)).toEqual(['[shop]', '[game]']);
    expect(summary()).toBe('2 working');
  });

  it("a press on the PM's row opens it and folds nothing; one on the heading folds and opens nothing", async () => {
    await mount({ selected: 'pm-game' });
    expect($('[data-rail-open="pm-game"]')!.closest<HTMLElement>('.rail-row')!.dataset.selected).toBe('true');
    await click($('[data-rail-open="pm-shop"]')!);
    expect(focused.mock.calls).toEqual([['pm-shop']]);
    expect(rows()).toContain('1 w1');
    await click($('[data-project-header]', card('shop'))!);
    expect(rows()).not.toContain('1 w1');
    expect(focused).toHaveBeenCalledTimes(1);
  });

  it("the project's menu has what is done to the project, and the PM's row its own menu with the board's buttons", async () => {
    await mount();
    const ids = (menu: string): (string | undefined)[] =>
      [...document.querySelectorAll<HTMLElement>(`[data-testid="${menu}"] [data-group-menu-item], ${menu} [data-menu-item]`)].map((i) => i.dataset.groupMenuItem ?? i.dataset.menuItem);
    await click($('[data-project-menu]', card('shop'))!);
    const its = ids('project-menu');
    expect(its).toEqual(expect.arrayContaining(['rename', 'move-up', 'move-down', 'remove']));
    expect(its.filter((x) => x?.startsWith('pm:'))).toEqual([]);
    await act(async () => void $('[data-rail-open="pm-shop"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })));
    const words = document.querySelector<HTMLElement>('[role="menu"]:not([data-testid="project-menu"])')!.textContent;
    for (const word of ['Show the board', 'Rename', 'Close']) expect(words).toContain(word);
  });
});

describe('helpers', () => {
  it.each(LIST_LOOKS)('%s: under a plain session, a line of work and a PM: the count, and a line for each when opened', async (look) => {
    resetListLookForTests(look);
    const h = (id: string, state: 'working' | 'done') => ({ id, description: `Look at ${id}`, state, startedAt: 1 });
    await act(async () => {
      setWorkers('mine', [h('a', 'working'), h('b', 'working'), h('c', 'done')]);
      setWorkers('w1', [h('d', 'working')]);
      setWorkers('pm-shop', [h('e', 'done')]);
    });
    await mount();
    expect($('[data-helpers-toggle="mine"]')!.textContent).toMatch(/3 helpers:.*2 working.*1 done/);
    expect(host.querySelectorAll('[data-worker-row]')).toHaveLength(0);
    for (const id of ['mine', 'w1', 'pm-shop']) await click($(`[data-helpers-toggle="${id}"]`)!);
    const of = (id: string): string[] => [...host.querySelectorAll<HTMLElement>(`[data-worker-of="${id}"]`)].map((r) => r.dataset.workerRow!);
    expect([of('mine'), of('w1'), of('pm-shop')]).toEqual([['a', 'b', 'c'], ['d'], ['e']]);
    // each in the list of its own session, before the sessions there
    const list = $('[data-worker-row="d"]')!.parentElement!;
    expect(list.dataset.railChildren).toBe('w1');
    expect(list.firstElementChild).toBe($('[data-worker-row="d"]'));
    expect($('[data-worker-row="e"]')!.closest<HTMLElement>('[data-rail-children]')!.dataset.railChildren).toBe('pm-shop');
  });
});

describe('moving a project', () => {
  it('from its menu, and it takes its work along when the new order comes back', async () => {
    await mount();
    await click($('[data-project-menu]', card('game'))!);
    await click(document.querySelector('[data-testid="project-menu"] [data-group-menu-item="move-up"]')!);
    expect(moved).toHaveBeenCalledWith('game', 'shop');
    await mount({ projects: [GAME, SHOP] });
    expect(rows().slice(0, 4)).toEqual(['[game]', '0 pm-game', '[shop]', '0 pm-shop']);
    // the keyboard goes with it
    expect(document.activeElement).toBe($('[data-project-toggle="game"]'));
  });
});

// @vitest-environment jsdom
// A project with several PMs, and one with none (issue 2352): the project's row,
// a row for each PM with its work under it, then the user's own sessions there,
// and what the project's row says of them all while they are folded away. That row
// is a heading whether the project has several PMs, one or none (issue 2354).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import type { JobItem, PmRecord } from '../../../shared/pm';
import { pathKey } from '../../../shared/projects';
import { initI18nForTests } from '../i18n/test-i18n';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { pmWork } from '../lib/session-tree';
import { uiDelete } from '../lib/ui-state';
import type { RailProject, RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import { SessionsRail } from './SessionsRail';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const AT = '2026-12-27T10:00:00.000Z';
const noop = (): void => {};
const SHOP: RailProject = {
  id: 'shop',
  name: 'Shop',
  color: GROUP_PALETTE[0],
  commonDir: '/shop/.git',
  primaryPath: '/shop',
  hiddenWorktrees: [],
  worktrees: [{ path: '/shop', primary: true, branch: 'main', head: 'a', detached: false }],
  pms: ['till', 'web'],
};
const s = (id: string, status = 'idle'): RailSession => ({
  id,
  title: `Card ${id}`,
  status: status as RailSession['status'],
  providerId: CLAUDE_PROVIDER_ID,
  folder: '/shop',
  repoKey: pathKey('/shop/.git'),
});
const record = (cardId: string, worker: string, over: Partial<JobItem> = {}): PmRecord => ({
  cardId,
  past: [],
  job: {
    id: `j-${cardId}`,
    text: 'Work',
    folder: '/shop',
    template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'Done'] },
    atOnce: 5,
    overrides: {},
    state: 'running',
    startedAt: AT,
    items: [
      {
        id: `${cardId}-1`,
        title: `For ${cardId}`,
        stage: 'Working',
        history: [{ stage: 'Working', at: AT }],
        sessions: [{ cardId: worker, name: worker, at: AT, purpose: 'work' }],
        ...over,
      },
    ],
  },
});
const ALL = [s('mine'), s('till'), s('w1', 'working'), s('web'), s('w2', 'working')];
const onFocus = vi.fn<(id: string) => void>();
const show = vi.fn<(id: string) => void>();
const addPm = vi.fn<(id: string) => void>();
let host: HTMLDivElement;
let root: Root;

async function mount(project: RailProject, sessions = ALL, needing: string[] = []): Promise<void> {
  const records = [record('till', 'w1'), record('web', 'w2')].filter((r) => project.pms?.includes(r.cardId));
  await act(async () => {
    sessionStore.setProjects([project]);
    sessionStore.setSessions(sessions);
    for (const r of records) setPmRecord({ cardId: r.cardId, record: r });
    root.render(
      <SessionsRail
        sessions={sessions}
        calls={new Map(needing.map((id) => [id, 'needs'] as const))}
        palette={['red']}
        selectedId={null}
        pinned={new Set<string>()}
        plainOrder={[]}
        starters={new Map([['w1', 'till'], ['w2', 'web']])}
        pms={new Set(records.map((r) => r.cardId))}
        work={pmWork(records)}
        onReorder={noop}
        onRename={noop}
        onFocus={onFocus}
        onDiff={noop}
        onClose={noop}
        onTogglePin={noop}
        inProject={new Map(sessions.map((x) => [x.id, project.id]))}
        projects={[project]}
        projectActions={{ open: noop, rename: noop, recolor: noop, remove: noop, show, addPm }}
      />
    );
  });
}
const $ = (sel: string): HTMLElement | null => host.querySelector<HTMLElement>(sel);
const click = (sel: string): Promise<void> => act(async () => $(sel)!.click());
/** the sessions with a row, as they stand */
const rows = (within = host as ParentNode): string[] => [...within.querySelectorAll<HTMLElement>('[data-rail-title]')].map((e) => e.dataset.railTitle!);

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  uiDelete(['railCollapsed', 'railWidth']);
  for (const f of [onFocus, show, addPm]) f.mockReset();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  resetPmRecordsForTest();
  sessionStore.setProjects([]);
  sessionStore.setSessions([]);
});

describe('a project with two PMs', () => {
  it('has a row for each, with its own work under it and not the other’s', async () => {
    await mount(SHOP);
    const card = $('[data-project-card="shop"]')!;
    const blocks = [...card.querySelectorAll<HTMLElement>('[data-pm-block]')];
    expect(blocks.map((b) => b.dataset.pmBlock)).toEqual(['till', 'web']);
    expect(blocks.map((b) => [...b.querySelectorAll('[data-rail-open]')].map((e) => e.getAttribute('data-rail-open')))).toEqual([
      ['till', 'w1'],
      ['web', 'w2'],
    ]);
    // the user's own session is in the card too, after the PMs, and in no list of its own
    const own = card.querySelector('[data-project-own]')!;
    expect(rows(own)).toEqual(['mine']);
    expect(own.getAttribute('aria-label')).toBe('Your own sessions in Shop');
    expect(rows()).toEqual(['till', 'w1', 'web', 'w2', 'mine']);
    // both are counted on the project's row
    expect($('[data-project-working]')!.dataset.projectWorking).toBe('2');
  });

  it('a click on the project folds it and no more, its menu shows it, and a click on a PM opens that PM', async () => {
    await mount(SHOP);
    await click('[data-project-name]');
    expect(rows($('[data-project-card="shop"]')!)).toEqual([]);
    await click('[data-project-name]');
    expect(rows($('[data-project-card="shop"]')!)).toHaveLength(5);
    expect(show).not.toHaveBeenCalled();
    expect(onFocus).not.toHaveBeenCalled();
    await click('[data-project-menu]');
    await act(async () => document.querySelector<HTMLElement>('[data-group-menu-item="show"]')!.click());
    expect(show).toHaveBeenCalledWith('shop');
    await click('[data-rail-open="web"]');
    expect(onFocus).toHaveBeenCalledWith('web');
  });

  it('each PM folds by itself, and the project folds them both; what needs the user is said on its row', async () => {
    await mount(SHOP, ALL.map((x) => (x.id === 'w2' ? { ...x, status: 'needs-input' as const } : x)), ['w2']);
    await click('[data-pm-block="till"] [data-pm-fold]');
    expect($('[data-rail-open="w1"]')).toBeNull();
    expect($('[data-rail-open="w2"]')).not.toBeNull();
    await click('[data-project-toggle="shop"]');
    expect(rows($('[data-project-card="shop"]')!)).toEqual([]);
    expect($('[data-project-need]')!.dataset.projectNeed).toBe('1');
  });

  it('folded, what waits for its closed PMs is counted on its row, and it says that they get it by themselves (issue 2432)', async () => {
    await mount(SHOP, ALL.map((x) => (x.id === 'till' ? { ...x, status: 'suspended' as const, owed: 1 } : x.id === 'web' ? { ...x, status: 'suspended' as const, owed: 2 } : x)));
    expect($('[data-rail-waiting="web"]')!.title).toBe('2 messages wait for this PM. The PM gets them by itself when you open it again.');
    await click('[data-project-toggle="shop"]');
    expect($('[data-rail-waiting="shop"]')!.textContent).toBe('3');
    expect($('[data-rail-waiting="shop"]')!.title).toBe('3 messages wait for PMs you closed. A PM gets its messages by itself when you open it again.');
  });

  it('its menu has + PM…', async () => {
    await mount(SHOP);
    await click('[data-project-menu]');
    const add = [...document.querySelectorAll<HTMLElement>('[data-group-menu-item]')].find((e) => e.dataset.groupMenuItem === 'add-pm')!;
    expect(add.textContent).toBe('+ PM…');
    await act(async () => add.click());
    expect(addPm).toHaveBeenCalledWith('shop');
  });
});

it('a project with one PM is a heading with that PM’s row under it, as one with several', async () => {
  await mount({ ...SHOP, pms: ['till'] });
  expect([...host.querySelectorAll<HTMLElement>('[data-pm-block]')].map((b) => b.dataset.pmBlock)).toEqual(['till']);
  await click('[data-project-name]');
  expect(onFocus).not.toHaveBeenCalled();
  await click('[data-project-name]');
  await click('[data-rail-open="till"]');
  expect(onFocus).toHaveBeenCalledWith('till');
});

it('a project whose PMs the user closed or changed says so, and offers a new one; one main has yet to look at says nothing', async () => {
  await mount({ ...SHOP, pms: [] }, [s('mine')]);
  expect($('[data-project-no-pm]')!.textContent).toContain('This project has no PM.');
  await click('[data-project-add-pm]');
  expect(addPm).toHaveBeenCalledWith('shop');
  // and the user's own sessions are there all the same
  expect(rows($('[data-project-card="shop"]')!)).toEqual(['mine']);
  await mount({ ...SHOP, pms: undefined }, [s('mine')]);
  expect($('[data-project-no-pm]')).toBeNull();
});

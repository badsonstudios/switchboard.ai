// @vitest-environment jsdom
// A PM session in the Sessions list (issue 2144): first in its project, its
// worker sessions under it with the item each is on, and a summary and a bar
// that stay when they are folded away and move with the job.
//
// Who stands where is `lib/groups`' and what is counted is `shared/pm-board`'s,
// both tested there. This file owns what only a mounted list can answer.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { RailProject, RailSession } from '../model/types';
import { NO_ORDER } from '../lib/rail-order';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { pathKey } from '../../../shared/projects';
import type { JobItem, PmRecord } from '../../../shared/pm';
import { uiDelete, uiGet } from '../lib/ui-state';
import { pmFoldKey } from '../lib/rail-collapse';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { sessionStore } from '../store/session-store';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};
const AT = '2026-12-22T10:00:00.000Z';
let host: HTMLDivElement;
let root: Root;

const wt = (path: string, branch: string, primary = false) => ({ path, primary, branch, head: 'a', detached: false });
const P: RailProject = {
  id: 'p',
  name: 'P',
  color: GROUP_PALETTE[0],
  commonDir: '/p/.git',
  primaryPath: '/p',
  hiddenWorktrees: [],
  worktrees: [wt('/p', 'main', true), wt('/wt/1', 'feature/1'), wt('/wt/2', 'feature/2')],
};
const at = (id: string, folder: string, status = 'idle'): RailSession => ({
  id,
  title: `Card ${id}`,
  status: status as RailSession['status'],
  folder,
  autoKey: folder,
  repoKey: pathKey(P.commonDir),
});
const MINE = at('mine', '/p');
const PM = at('pm', '/p');
const W1 = at('w1', '/wt/1', 'working');
const W2 = at('w2', '/wt/2', 'working');
const ALL = [MINE, W1, PM, W2];

const item = (id: string, stage: string, cardId?: string, over: Partial<JobItem> = {}): JobItem => ({
  id,
  title: `Title ${id}`,
  stage,
  history: [{ stage, at: AT }],
  sessions: cardId ? [{ cardId, name: cardId, at: AT, purpose: 'work' }] : [],
  ...over,
});
const record = (items?: JobItem[], state: 'running' | 'finished' = 'running'): PmRecord => ({
  cardId: 'pm',
  past: [],
  ...(items
    ? {
        job: {
          id: 'j',
          text: 'The job',
          folder: '/p',
          template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'QA', 'PR', 'Done'] },
          atOnce: 5,
          overrides: {},
          state,
          startedAt: AT,
          items,
        },
      }
    : {}),
});
const TWO = [item('T-1', 'QA', 'w1'), item('T-2', 'Working', 'w2'), item('T-3', 'Done', undefined, { ending: { kind: 'done', at: AT } })];

async function mount(sessions = ALL, needing: string[] = []): Promise<void> {
  await act(async () => {
    sessionStore.setSessions(sessions);
    root.render(
      <SessionsRail
        sessions={sessions}
        groups={[]}
        needing={new Set<string>(needing)}
        palette={['var(--status-working)']}
        selectedId={null}
        pinned={new Set<string>()}
        manualOrder={NO_ORDER}
        starters={new Map([['w1', 'pm'], ['w2', 'pm']])}
        pms={new Set(['pm'])}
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
        projects={[P]}
        projectActions={{ open: noop, newSessionIn: noop, rename: noop, recolor: noop, setHidden: noop, remove: noop }}
      />
    );
  });
}
const job = (items?: JobItem[], state?: 'running' | 'finished'): Promise<void> =>
  act(async () => setPmRecord({ cardId: 'pm', record: record(items, state) }));

const $ = <T extends HTMLElement = HTMLElement>(sel: string, within: ParentNode = host): T | null => within.querySelector<T>(sel);
const rows = (): string[] => [...host.querySelectorAll<HTMLElement>('[data-rail-title]')].map((e) => e.dataset.railTitle!);
const row = (id: string): HTMLElement => $(`[data-rail-title="${id}"]`)!.closest<HTMLElement>('.rail-row')!;
const words = (): string => $('.pm-counts')!.textContent;
const bar = (): string[] => [...host.querySelectorAll<HTMLElement>('[data-pm-bar] > *')].map((e) => `${e.dataset.count} ${e.dataset.tone}`);
const fold = (): HTMLElement => $('[data-pm-fold]')!;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  uiDelete(['railCollapsed', 'railWidth']);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  resetPmRecordsForTest();
  sessionStore.setSessions([]);
  document.body.innerHTML = '';
});

describe('a PM session’s row', () => {
  it('is first, tagged and tinted, with its worker sessions under it and no box for their folders', async () => {
    await job(TWO);
    await mount();
    expect(rows()).toEqual(['pm', 'w1', 'w2', 'mine']);
    expect($('[data-pm-tag]', row('pm'))!.textContent).toBe('PM');
    expect(host.querySelectorAll('[data-pm-tag]')).toHaveLength(1);
    expect(row('pm').style.background).toContain('--pm-tint');
    expect([...host.querySelectorAll<HTMLElement>('[data-project-worktree]')].map((e) => e.dataset.projectWorktree)).toEqual(['/p']);
  });

  it('says how the job stands, in words and as a bar, and follows it', async () => {
    await job(TWO);
    await mount();
    expect(words()).toBe('1 working · 1 QA · 1 done of 3');
    expect(bar()).toEqual(['1 done', '1 review', '1 working']);
    await job([item('T-1', 'PR', 'w1'), TWO[1], TWO[2]]);
    expect(words()).toBe('1 working · 1 PR · 1 done of 3');
    expect(bar()).toEqual(['1 done', '1 pr', '1 working']);
  });

  it('is described by the tag and that line to a screen reader', async () => {
    await job(TWO);
    await mount();
    const ids = $('button[aria-describedby]', row('pm'))!.getAttribute('aria-describedby')!.split(' ');
    expect(ids.map((id) => document.getElementById(id)!.textContent)).toEqual(['PM', words()]);
  });

  it('counts a worker session that is itself waiting on the user, without being told by the job', async () => {
    await job(TWO);
    await mount();
    await mount(ALL.map((s) => (s.id === 'w1' ? { ...s, status: 'needs-input' as const } : s)), ['w1']);
    expect(words()).toBe('1 working · 1 needs you · 1 done of 3');
  });

  it('before there is a job, before there are items, and once it is finished', async () => {
    await job();
    await mount();
    expect(words()).toBe('No job yet');
    expect($('[data-pm-bar]')).toBeNull();
    await job([]);
    expect(words()).toBe('Splitting the job into items');
    await job([TWO[2]], 'finished');
    expect(words()).toBe('Finished · 1 done of 1');
    expect(bar()).toEqual(['1 done']);
  });
});

describe('folding', () => {
  it('puts the worker sessions away and leaves the summary and the bar; it is remembered', async () => {
    await job(TWO);
    await mount();
    expect(fold().getAttribute('aria-expanded')).toBe('true');
    await act(async () => fold().click());
    expect(rows()).toEqual(['pm', 'mine']);
    expect(words()).toBe('1 working · 1 QA · 1 done of 3');
    expect(bar()).toHaveLength(3);
    expect(uiGet<string[]>('railCollapsed', [])).toContain(pmFoldKey('pm'));
    // and it still moves while folded
    await job([item('T-1', 'PR', 'w1'), TWO[1], TWO[2]]);
    expect(words()).toContain('1 PR');
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount();
    expect(rows()).toEqual(['pm', 'mine']);
    await act(async () => fold().click());
    expect(rows()).toEqual(['pm', 'w1', 'w2', 'mine']);
  });

  it('folded, it says a session in it needs you even when no open item does', async () => {
    const asks = ALL.map((s) => (s.id === 'w1' ? { ...s, status: 'needs-permission' as const } : s));
    // w1's item has ended, so the job itself has nothing to ask
    await job([item('T-1', 'Done', 'w1', { ending: { kind: 'done', at: AT } }), TWO[1]]);
    await mount(asks, ['w1']);
    expect($('[data-pm-hidden-needs]')).toBeNull(); // open: its own row says it
    await act(async () => fold().click());
    expect(words()).toBe('1 working · 1 done of 2 · 1 session needs you');
    // an item that needs you is counted already, and is not said twice
    await job(TWO);
    expect(words()).toBe('1 working · 1 needs you · 1 done of 3');
  });

  it('the list’s own "Expand everything" opens it', async () => {
    await job(TWO);
    await mount();
    await act(async () => fold().click());
    await act(async () => $('[data-rail-list-menu]')!.click());
    const open = document.querySelector<HTMLElement>('[data-group-menu-item="unfold-everything"]')!;
    expect(open.getAttribute('aria-disabled')).not.toBe('true');
    await act(async () => open.click());
    expect(rows()).toEqual(['pm', 'w1', 'w2', 'mine']);
  });

  it('there is nothing to fold without worker sessions', async () => {
    await job([]);
    await mount([MINE, PM]);
    expect(fold()).toBeNull();
  });
});

describe('a worker session’s row', () => {
  it('leads with its item, says where that stands, and does not say who started it again', async () => {
    await job(TWO);
    await mount();
    const w = row('w1');
    expect(w.dataset.underPm).toBe('pm');
    expect($('[data-pm-item]', w)!.textContent).toBe('T-1');
    expect($('[data-rail-state]', w)!.textContent).toBe('QA');
    expect($('[data-rail-state]', w)!.dataset.tone).toBe('review');
    expect($('[data-started-chip]', w)).toBeNull();
  });

  it('says its own state when that is the news: a question is a question', async () => {
    await job(TWO);
    await mount(ALL.map((s) => (s.id === 'w1' ? { ...s, status: 'needs-input' as const } : s)), ['w1']);
    const state = $('[data-rail-state]', row('w1'))!;
    expect(state.dataset.tone).toBeUndefined();
    expect(state.textContent).not.toBe('QA');
  });

  it('keeps its worktree’s own menu, which has no box of its own to live on', async () => {
    await job(TWO);
    await mount();
    await act(async () => $('[data-worktree-menu]', row('w1'))!.click());
    expect(document.querySelector('[data-group-menu-item]')).not.toBeNull();
  });
});

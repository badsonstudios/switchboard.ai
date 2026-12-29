// @vitest-environment jsdom
// A PM that is no project's PM (issue 2144): one an older version made. It
// stands with the plain sessions, first, its worker sessions under it with the
// item each is on. Folded, its row says what they come to, and moves with the job.
// Its row is any PM's (issue 2354): SessionRow.looks.pieces.test.tsx. A project's
// own PMs are under the project's heading: SessionsRail.blocks.test.tsx.
//
// Who stands where is `lib/groups`' and what is counted is `shared/pm-board`'s,
// both tested there. This file owns what only a mounted list can answer.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { RailProject, RailSession } from '../model/types';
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
const STARTERS = new Map([['w1', 'pm'], ['w2', 'pm'], ['w3', 'pm']]);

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
    sessionStore.setStarters(STARTERS);
    sessionStore.setSessions(sessions);
    root.render(
      <SessionsRail
        sessions={sessions}
        calls={new Map(needing.map((id) => [id, 'needs'] as const))}
        palette={['var(--status-working)']}
        selectedId={null}
        pinned={new Set<string>()}
        plainOrder={[]}
        starters={STARTERS}
        pms={new Set(['pm'])}
        onReorder={noop}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        onTogglePin={noop}
        projects={[P]}
        projectActions={{ open: noop, rename: noop, recolor: noop, remove: noop }}
      />
    );
  });
}
const job = (items?: JobItem[], state?: 'running' | 'finished'): Promise<void> =>
  act(async () => setPmRecord({ cardId: 'pm', record: record(items, state) }));

const $ = <T extends HTMLElement = HTMLElement>(sel: string, within: ParentNode = host): T | null => within.querySelector<T>(sel);
const rows = (): string[] => [...host.querySelectorAll<HTMLElement>('[data-rail-title]')].map((e) => e.dataset.railTitle!);
const row = (id: string): HTMLElement => $(`[data-rail-title="${id}"]`)!.closest<HTMLElement>('.rail-row')!;
/** what the row says at its end: what is folded away, or the PM's own state */
const words = (): string => $('[data-pm-words], [data-rail-state="pm"]', row('pm'))!.textContent;
const hover = (): string => row('pm').title;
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
  sessionStore.setStarters(new Map());
  document.body.innerHTML = '';
});

describe('a PM session’s row', () => {
  it('is first and tagged, with its worker sessions under it, and it is in no project', async () => {
    await job(TWO);
    await mount();
    expect(rows()).toEqual(['pm', 'w1', 'w2', 'mine']);
    expect($('[data-pm-tag]', row('pm'))!.textContent).toBe('PM');
    expect(host.querySelectorAll('[data-pm-tag]')).toHaveLength(1);
    expect($('[data-project-card]')!.contains(row('pm'))).toBe(false);
  });

  it('says how the PM is itself; how its job stands is on hover, and follows it', async () => {
    await job(TWO);
    await mount();
    expect(words()).toBe('calm');
    expect(hover()).toContain('1 working · 1 QA · 1 done of 3');
    await job([item('T-1', 'PR', 'w1'), TWO[1], TWO[2]]);
    expect(hover()).toContain('1 working · 1 PR · 1 done of 3');
    await job();
    expect(hover()).toBe('Card pm');
  });

  it('is described by the tag and how it stands to a screen reader', async () => {
    await job(TWO);
    await mount();
    const about = (): string[] =>
      $('button[aria-describedby]', row('pm'))!.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)!.textContent);
    expect(about()).toEqual(['PM', '2 working']);
    // a worker session that is itself waiting on the user is counted, without being told by the job
    await mount(ALL.map((s) => (s.id === 'w1' ? { ...s, status: 'needs-input' as const } : s)), ['w1']);
    expect(about()).toEqual(['PM', '1 needs you, 1 working']);
  });
});

describe('folding', () => {
  it('puts the worker sessions away and says what they come to; it is remembered', async () => {
    await job(TWO);
    await mount();
    expect(fold().getAttribute('aria-expanded')).toBe('true');
    await act(async () => fold().click());
    expect(rows()).toEqual(['pm', 'mine']);
    expect(words()).toBe('2 working');
    expect(uiGet<string[]>('railCollapsed', [])).toContain(pmFoldKey('pm'));
    // and it still moves while folded
    await job([item('T-1', 'Done', 'w1', { ending: { kind: 'done', at: AT } }), TWO[1], TWO[2]]);
    expect(words()).toBe('1 working');
    await job(TWO);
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
    expect(words()).toBe('calm'); // open: its own row says it
    await act(async () => fold().click());
    expect(words()).toBe('1 needs you · 1 working');
    // an item that needs you is counted already, and is not said twice
    await job(TWO);
    expect(words()).toBe('1 needs you · 1 working');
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
});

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
import { pathKey, warningKey, type WorktreeJob, type WorktreeWarning } from '../../../shared/projects';
import { resetJobsForTests, setJobs } from '../lib/worktree-jobs';
import type { JobItem, PmRecord } from '../../../shared/pm';
import { uiDelete, uiGet } from '../lib/ui-state';
import { pmFoldKey } from '../lib/rail-collapse';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { sessionStore } from '../store/session-store';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};
const dismissed: Array<[string, string[] | undefined]> = [];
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
        starters={new Map([['w1', 'pm'], ['w2', 'pm'], ['w3', 'pm']])}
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
        projectActions={{ open: noop, newSessionIn: noop, rename: noop, recolor: noop, setHidden: noop, remove: noop, dismissJob: (id, notes) => void dismissed.push([id, notes]) }}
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

  describe('what was skipped when its worktree was made (issue 2175)', () => {
    const ENV: WorktreeWarning = { code: 'copy-missing', entry: '.env' };
    const OLD: WorktreeWarning = { code: 'fetch-failed', entry: 'origin/main' };
    const made = (n: number, warnings: WorktreeWarning[]): WorktreeJob => ({
      id: `j${n}`,
      projectId: 'p',
      branch: `feature/${n}`,
      path: `/wt/${n}`,
      title: `w${n}`,
      phase: 'noted',
      warnings,
    });
    const badge = (within: ParentNode): HTMLElement | null => $('[data-worktree-notes]', within);
    beforeEach(() => void dismissed.splice(0));
    afterEach(() => act(async () => resetJobsForTests()));

    it('is a button on the row, and no card below the PM session; the row is not opened by it', async () => {
      await job(TWO);
      await mount();
      await act(async () => setJobs([made(1, [ENV])]));
      expect($('[data-worktree-job]')).toBeNull();
      expect(badge(row('w2'))).toBeNull();
      expect(badge(row('w1'))!.title).toBe('Not copied: .env is not in the main folder');
      await act(async () => badge(row('w1'))!.click());
      await act(async () => $('[data-worktree-notes-dismiss]')!.click());
      expect(dismissed).toEqual([['j1', [warningKey(ENV)]]]);
      // the keyboard is on the ⋯ beside where the button was
      expect(document.activeElement).toBe($('[data-worktree-menu]', row('w1')));
    });

    it('two sessions in one worktree, a worker and its reviewer: one button, on the first of them', async () => {
      const REVIEW = at('w3', '/wt/1', 'working');
      await job(TWO);
      await mount([...ALL, REVIEW]);
      expect(row('w3').dataset.underPm).toBe('pm');
      await act(async () => setJobs([made(1, [ENV])]));
      expect(host.querySelectorAll('[data-worktree-notes]')).toHaveLength(1);
      expect(badge(row('w1'))).not.toBeNull();
      // and the one button opens and closes its own panel
      await act(async () => badge(row('w1'))!.click());
      expect($('[data-worktree-notes-panel]')).not.toBeNull();
      await act(async () => badge(row('w1'))!.click());
      expect($('[data-worktree-notes-panel]')).toBeNull();
    });

    it('the row its open panel hangs from leaves: the keyboard goes to the button on the other session’s row', async () => {
      const REVIEW = at('w3', '/wt/1', 'working');
      await job(TWO);
      await mount([...ALL, REVIEW]);
      await act(async () => setJobs([made(1, [ENV])]));
      await act(async () => badge(row('w1'))!.click());
      expect($('[data-worktree-notes-dismiss]')).toBe(document.activeElement);
      await mount([...ALL.filter((s) => s.id !== 'w1'), REVIEW]);
      expect($('[data-worktree-notes-panel]')).toBeNull();
      expect(badge(row('w3'))).not.toBeNull();
      expect(document.activeElement).toBe(badge(row('w3')));
    });

    it('a note only one worker has is on the PM session’s row while the workers are folded, and on the box’s header while that is', async () => {
      await job(TWO);
      await mount();
      await act(async () => setJobs([made(1, [ENV]), made(2, [OLD])]));
      expect(badge(row('pm'))).toBeNull();
      const all = (): string[] => [...host.querySelectorAll<HTMLElement>('[data-worktree-notes]')].map((b) => b.title);

      await act(async () => fold().click());
      expect(all()).toHaveLength(1);
      // both worktrees' notes, each with its branch
      const lines = badge(row('pm'))!.title.split('\n');
      expect(lines).toEqual([
        'Not copied: .env is not in the main folder',
        'In feature/1',
        "Couldn't fetch origin/main: started from the copy already on this computer",
        'In feature/2',
      ]);
      await act(async () => badge(row('pm'))!.click());
      await act(async () => $('[data-worktree-notes-dismiss]')!.click());
      expect(dismissed).toEqual([
        ['j1', [warningKey(ENV)]],
        ['j2', [warningKey(OLD)]],
      ]);
      expect(document.activeElement).toBe($('[data-rail-open]', row('pm')));

      const box = $('[data-worktree-toggle]')!;
      await act(async () => box.click());
      expect(all()).toHaveLength(1);
      expect(badge($('[data-worktree-head]')!)!.title.split('\n')).toEqual(lines);
      // open again: each back on its own row
      await act(async () => box.click());
      await act(async () => fold().click());
      expect(badge(row('w1'))!.title).toBe('Not copied: .env is not in the main folder');
      expect(all()).toHaveLength(2);
    });

    it('every worker saying the same is one button on the project, also with the workers folded away', async () => {
      await job(TWO);
      await mount();
      await act(async () => setJobs([made(1, [ENV]), made(2, [ENV, OLD])]));
      const check = (): void => {
        expect($('[data-worktree-job]')).toBeNull();
        expect(badge($('[data-project-header]')!)!.title).toContain('In feature/1, feature/2');
      };
      check();
      expect(badge(row('w1'))).toBeNull();
      expect(badge(row('w2'))!.title).toContain("Couldn't fetch origin/main");
      await act(async () => fold().click());
      expect(rows()).toEqual(['pm', 'mine']);
      check();
    });
  });
});

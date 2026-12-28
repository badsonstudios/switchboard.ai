// @vitest-environment jsdom
// An item's branch and pull request on its row of the board, and its worktree in
// its details (issue 2257), in both layouts. Which they are is
// `item-worktree.test.ts`'s; here is that they are drawn, that nothing is asked
// for them, and what can be done from the details.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import type { Job, JobItem } from '../../../shared/pm';
import { pathKey, type ProjectPullRequests, type PullRequestInfo } from '../../../shared/projects';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import type { RailProject, RailSession } from '../model/types';
import { boardLayoutKey, resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import { setWorktreeActions, setWorktreeFacts } from '../lib/worktree-facts';
import { uiDelete } from '../lib/ui-state';
import { sessionStore } from '../store/session-store';
import { PmBoard } from './PmBoard';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const AT = '2026-12-22T10:00:00.000Z';
const PM = 'pm';
const project: RailProject = {
  id: 'p1',
  name: 'Shop',
  color: GROUP_PALETTE[0],
  commonDir: '/shop/.git',
  primaryPath: '/shop',
  hiddenWorktrees: [],
  pm: PM,
  worktrees: [
    { path: '/shop', primary: true, branch: 'main', head: 'a', detached: false },
    { path: '/wt/cards', primary: false, branch: 'feature/gift-cards', head: 'b', detached: false },
    { path: '/wt/post', primary: false, branch: 'feature/by-post', head: 'c', detached: false },
  ],
};
const work = (cardId: string, folder: string) => ({ cardId, name: cardId, at: AT, purpose: 'work' as const, folder });
const item = (id: string, stage: string, over: Partial<JobItem> = {}): JobItem => ({
  id,
  title: `Title ${id}`,
  stage,
  history: [{ stage, at: AT }],
  sessions: [],
  ...over,
});
const job: Job = {
  id: 'j',
  text: 'Gift cards',
  folder: '/shop',
  template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'PR', 'Done'] },
  atOnce: 5,
  overrides: {},
  state: 'running',
  startedAt: AT,
  items: [
    item('101', 'PR', { sessions: [work('w1', '/wt/cards')] }),
    item('102', 'Working', { sessions: [work('w2', '/wt/post')] }),
    item('103', 'Queued'),
    item('104', 'Done', { sessions: [work('w4', '/wt/old')], ending: { kind: 'done', at: AT }, pr: 'https://github.com/acme/shop/pull/3' }),
  ],
};
const sessions: RailSession[] = [
  { id: PM, title: 'PM', status: 'idle', folder: '/shop', autoKey: '/shop' },
  { id: 'w1', title: 'w1', status: 'working', folder: '/wt/cards', autoKey: '/wt/cards' },
  { id: 'w2', title: 'w2', status: 'working', folder: '/wt/post', autoKey: '/wt/post' },
].map((s) => ({ ...s, repoKey: pathKey('/shop/.git') })) as RailSession[];
const pr = (number: number, over: Partial<PullRequestInfo> = {}): PullRequestInfo =>
  ({ number, url: `https://github.com/acme/shop/pull/${number}`, state: 'OPEN', draft: false, ...over });
const PRS = {
  projectId: 'p1',
  branches: { 'feature/gift-cards': pr(9, { draft: true }), 'feature/by-post': null, old: pr(3, { state: 'MERGED' }) },
} as unknown as ProjectPullRequests;

let host: HTMLDivElement;
let root: Root;
const opened: string[] = [];
const openExternal = vi.fn(async () => true);
const worktreePrs = vi.fn();
const facts = (prs?: ProjectPullRequests): void =>
  setWorktreeFacts({ stats: new Map(), prs: new Map(prs ? [['p1', prs]] : []), removing: new Set() });

async function show(prs: ProjectPullRequests | undefined = PRS, projects = [project]): Promise<void> {
  await act(async () => {
    sessionStore.setProjects(projects);
    facts(prs);
    setPmRecord({ cardId: PM, record: { cardId: PM, job, past: [] } });
    root.render(<PmBoard cardId={PM} title="Shop" />);
  });
}
const rowOf = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-pm-row="${id}"]`)!;
const says = (id: string): (string | undefined)[] =>
  ['[data-pm-branch]', '.pmb-pr', '[data-pm-pr-state]'].map((sel) => rowOf(id).querySelector(sel)?.textContent ?? undefined);
const details = (id: string): HTMLElement | null => host.querySelector(`[data-pm-details-of="${id}"]`);
const click = (el: Element): Promise<void> => act(async () => (el as HTMLElement).click());

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  opened.length = 0;
  openExternal.mockClear();
  (window as unknown as { switchboard: unknown }).switchboard = { files: { openExternal }, projects: { worktreePrs } };
  sessionStore.setSessions(sessions);
  setSessionOpener((id) => opened.push(id));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetSessionOpenerForTest();
  resetPmRecordsForTest();
  setWorktreeActions({});
  facts();
  sessionStore.setSessions([]);
  sessionStore.setProjects([]);
  uiDelete([boardLayoutKey(PM)]);
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

describe.each(['list', 'columns'])('the board as %s', (layout) => {
  const look = async (prs?: ProjectPullRequests, projects?: RailProject[]): Promise<void> => {
    await show(prs, projects);
    await click(host.querySelector(`[data-board-layout="${layout}"]`)!);
  };

  it('a row has its branch, its pull request and how that is, and asks GitHub nothing', async () => {
    await look();
    const number = (n: number): string => (layout === 'list' ? `#${n}` : `PR #${n}`);
    expect(says('101')).toEqual(['feature/gift-cards', number(9), 'draft']);
    expect(says('102')).toEqual(['feature/by-post', undefined, 'no PR']);
    // nobody has started on it: nothing to say, and no details either
    expect(says('103')).toEqual([undefined, undefined, undefined]);
    expect(rowOf('103').querySelector('[data-pm-details]')).toBeNull();
    // over, and its worktree is gone: the pull request it wrote down is still there
    expect(says('104')).toEqual([undefined, number(3), 'merged']);
    expect(worktreePrs).not.toHaveBeenCalled();
  });

  it('before GitHub has answered, or when it cannot be asked, the state is left out', async () => {
    await show(undefined);
    await act(async () => facts());
    await click(host.querySelector(`[data-board-layout="${layout}"]`)!);
    expect(says('101')).toEqual(['feature/gift-cards', undefined, undefined]);
    expect(says('104').slice(2)).toEqual([undefined]);
    // ...and it comes in when it does
    await act(async () => facts(PRS));
    expect(says('101')[2]).toBe('draft');
  });

  it('its details say which branch it started from and where its pull request goes (issue 2355)', async () => {
    const was = job.items;
    job.items = [
      { ...was[0], from: { base: 'origin/docs', into: 'docs', own: 'docs' } },
      was[1],
      was[2],
      { ...was[3], from: { base: 'origin/docs', into: 'docs', own: 'docs' } },
    ];
    try {
      await look();
      for (const id of ['101', '102', '104']) await click(rowOf(id).querySelector('[data-pm-details]')!);
      const lines = (id: string): (string | null)[] =>
        ['from', 'into'].map((k) => details(id)!.querySelector(`[data-pm-details-${k}]`)?.textContent ?? null);
      expect(lines('101')).toEqual(['Started from origin/docs', 'Its pull request goes into docs']);
      // an item from before it was written down says nothing of it
      expect(lines('102')).toEqual([null, null]);
      expect(lines('104')).toEqual(['Started from origin/docs', 'Its pull request went into docs']);
    } finally {
      job.items = was;
    }
  });

  it('a press on the pull request opens its page, and not the worker session', async () => {
    await look();
    await click(rowOf('101').querySelector('.pmb-pr')!);
    expect(openExternal.mock.calls).toEqual([['https://github.com/acme/shop/pull/9']]);
    expect(opened).toEqual([]);
  });

  it('its details show its worktree, with what can be done there, and do not open the session', async () => {
    const newSession = vi.fn();
    setWorktreeActions({ newSession });
    await look();
    const button = (): HTMLElement => rowOf('101').querySelector<HTMLElement>('[data-pm-details]')!;
    expect(button().getAttribute('aria-expanded')).toBe('false');
    await click(button());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    const box = details('101')!;
    expect(button().getAttribute('aria-controls')).toBe(box.id);
    expect(box.querySelector('[data-worktree-path]')!.textContent).toBe('/wt/cards');
    expect(box.querySelector('[data-worktree-branch]')!.textContent).toBe('feature/gift-cards');
    await click(box.querySelector('[data-worktree-menu]')!);
    await click(document.querySelector('[data-group-menu-item="new-session"]')!);
    expect(newSession).toHaveBeenCalledWith('/wt/cards');
    await click(box);
    expect(opened).toEqual([]);
    // only that one is open, and it closes again
    expect(host.querySelectorAll('[data-pm-details-of]')).toHaveLength(1);
    await click(button());
    expect(details('101')).toBeNull();
  });

  it('says it in words when the worktree is gone, or git could not be read', async () => {
    await look();
    await click(rowOf('104').querySelector('[data-pm-details]')!);
    expect(details('104')!.querySelector('[data-pm-details-worktree="gone"]')!.textContent).toContain('/wt/old');
    await act(async () => sessionStore.setProjects([{ ...project, worktrees: null }]));
    expect(details('104')!.querySelector('[data-pm-details-worktree="unreadable"]')!.textContent).not.toBe('');
  });
});

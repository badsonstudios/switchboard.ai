// @vitest-environment jsdom
// The Awaiting PRs block (issue 2250), mounted over the real store: which pull
// requests have a line, and what a line says and does. In the real app, beside
// Needs you, in a narrow list and after a restart: `e2e/awaiting-prs.spec.ts`.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import type { Job, JobItem, PmRecord } from '../../../shared/pm';
import { pathKey, type ProjectPullRequests, type PullRequestInfo } from '../../../shared/projects';
import { initI18nForTests } from '../i18n/test-i18n';
import type { KnownPrs } from '../lib/awaiting-prs';
import { initPmRecords, resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { AWAITING_PRS_KEY, projectFoldKey } from '../lib/rail-collapse';
import { uiDelete, uiGet, uiSet } from '../lib/ui-state';
import type { RailProject, RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import { AwaitingPrs } from './AwaitingPrs';
import { SessionsRail } from './SessionsRail';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const wt = (path: string, branch: string | null, primary = false) => ({ path, primary, branch, head: 'a', detached: branch === null });
const project = (id: string, color: string): RailProject => ({
  id,
  name: `Project ${id}`,
  color,
  commonDir: `/${id}/.git`,
  primaryPath: `/${id}`,
  hiddenWorktrees: [],
  worktrees: [wt(`/${id}`, 'main', true), wt(`/${id}-one`, 'feat/one'), wt(`/${id}-two`, 'feat/two')],
});
const PROJECTS = [project('a', GROUP_PALETTE[0]), project('b', GROUP_PALETTE[1])];
const session = (id: string, repo: string, folder: string): RailSession => ({
  id,
  title: `Card ${id}`,
  status: 'working',
  folder,
  repoKey: pathKey(`/${repo}/.git`),
});
const pr = (number: number, state: PullRequestInfo['state'] = 'OPEN', draft = false): PullRequestInfo => ({
  number,
  url: `https://github.com/o/r/pull/${number}`,
  state,
  draft,
});
const says = (projectId: string, branches: ProjectPullRequests['branches'], open?: PullRequestInfo[]): KnownPrs =>
  new Map([[projectId, { projectId, branches, ...(open ? { open } : {}) }]]);

const item = (id: string, more: Partial<JobItem> = {}): JobItem => ({
  id,
  title: `Item ${id}`,
  stage: 'PR',
  history: [],
  sessions: [],
  ...more,
});
const worker = (cardId: string, folder?: string): JobItem['sessions'][number] => ({
  cardId,
  name: cardId,
  at: '2026-12-25T10:00:00Z',
  purpose: 'work',
  ...(folder ? { folder } : {}),
});
const job = (items: JobItem[], state: Job['state'] = 'running'): Job => ({
  id: 'j',
  text: 'do it',
  folder: '/a',
  template: { id: 'code', name: 'Code', stages: ['Working', 'PR', 'Done'] },
  atOnce: 1,
  overrides: {},
  state,
  startedAt: '2026-12-25T10:00:00Z',
  items,
});
const PM = session('pm', 'a', '/a');

let host: HTMLDivElement;
let root: Root;
const opened: string[] = [];
const noop = (): void => {};

const show = (known: KnownPrs | undefined, canOpen = true): Promise<void> =>
  act(async () =>
    root.render(<AwaitingPrs known={known} onOpen={canOpen ? (url) => opened.push(url) : undefined} folded={false} onToggle={noop} />)
  );
const has = (sessions: RailSession[], record?: PmRecord): Promise<void> =>
  act(async () => {
    sessionStore.setSessions(sessions);
    if (record) initPmRecords([record]);
  });
const lines = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-awaiting-pr]')];
const words = (): string[] =>
  lines().map((l) =>
    ['[data-needs-project]', '[data-needs-session]', '[data-awaiting-pr-number]'].map((s) => l.querySelector(s)?.textContent).join(' | ')
  );

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  opened.length = 0;
  sessionStore.setProjects(PROJECTS);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetPmRecordsForTest();
  sessionStore.setSessions([]);
  sessionStore.setProjects([]);
});

describe('which pull requests have a line', () => {
  it('draws nothing at all while there is none, or nothing is known', async () => {
    await has([session('one', 'a', '/a-one')]);
    await show(undefined);
    expect(host.childElementCount).toBe(0);
    await show(says('a', { 'feat/one': null }));
    expect(host.childElementCount).toBe(0);
  });

  it('an open one of a plain session, with its project, and it goes when that is merged or closed', async () => {
    await has([session('one', 'a', '/a-one/src'), session('two', 'a', '/a-two')]);
    await show(says('a', { 'feat/one': pr(7), 'feat/two': pr(5, 'OPEN', true) }));
    expect(words()).toEqual(['Project a | Card two | #5 draft', 'Project a | Card one | #7']);
    expect(host.querySelector('h2 [data-awaiting-prs-heading]')!.textContent).toBe('Awaiting PRs · 2');
    expect(lines()[1].querySelector('[data-needs-colour]')!.getAttribute('data-needs-colour')).toBe(GROUP_PALETTE[0]);
    await show(says('a', { 'feat/one': pr(7, 'MERGED'), 'feat/two': pr(5, 'CLOSED') }));
    expect(host.childElementCount).toBe(0);
  });

  it('none for a worktree nobody is in, nor for where only a PM session stands', async () => {
    await has([{ ...PM, folder: '/a-one' }], { cardId: 'pm', past: [] });
    await show(says('a', { 'feat/one': pr(7), 'feat/two': pr(8) }));
    expect(lines()).toHaveLength(0);
  });

  it('goes by where a session works now, and by its own repository', async () => {
    await has([
      { ...session('moved', 'a', '/a'), workFolder: '/a-one' },
      // a repository of its own inside the worktree: that branch is not its branch
      { ...session('other', 'a', '/a-two/vendored'), repoKey: 'elsewhere' },
    ]);
    await show(says('a', { 'feat/one': pr(7), 'feat/two': pr(8) }));
    expect(words()).toEqual(['Project a | Card moved | #7']);
  });

  it('one of an item, by the title of the item, once for the item and its worker session', async () => {
    const w = session('w', 'a', '/a-one');
    await has([PM, w], {
      cardId: 'pm',
      job: job([item('1', { pr: 'https://github.com/O/r/pull/7/files', sessions: [worker('w', '/a-one')] })]),
      past: [],
    });
    await show(says('a', { 'feat/one': pr(7) }, [pr(7)]));
    expect(words()).toEqual(['Project a | Item 1 | #7']);
  });

  it("an item's without an address, by the worktree its closed worker session worked in", async () => {
    await has([PM], { cardId: 'pm', job: job([item('1', { sessions: [worker('gone', '/a-one')] })]), past: [] });
    await show(says('a', { 'feat/one': pr(7) }));
    expect(words()).toEqual(['Project a | Item 1 | #7']);
  });

  it("an item's whose worktree is gone, also of a finished job, for as long as GitHub calls it open", async () => {
    const ended = item('1', { pr: pr(7).url, ending: { kind: 'done', at: '2026-12-25T11:00:00Z' } });
    await has([PM], { cardId: 'pm', past: [job([ended], 'finished')] });
    await show(says('a', {}, [pr(7), pr(99)]));
    // 99 is somebody else's
    expect(words()).toEqual(['Project a | Item 1 | #7']);
    await show(says('a', {}, [pr(99)]));
    expect(lines()).toHaveLength(0);
  });

  it('none for an address the PM session wrote down that GitHub was not heard about', async () => {
    await has([PM], { cardId: 'pm', job: job([item('1', { pr: pr(7).url })]), past: [] });
    await show(says('a', {}));
    expect(lines()).toHaveLength(0);
    // the PM session writes it down while the answer is known: at once
    await show(says('a', {}, [pr(8)]));
    await act(async () => setPmRecord({ cardId: 'pm', record: { cardId: 'pm', job: job([item('1', { pr: pr(8).url })]), past: [] } }));
    expect(words()).toEqual(['Project a | Item 1 | #8']);
  });

  it('names a worktree that is used again by who is there now, not by the item that was', async () => {
    const old = item('old', { pr: pr(5).url, sessions: [worker('gone', '/a-one')] });
    const bare = item('bare', { sessions: [worker('gone-too', '/a-one')] });
    const record: PmRecord = { cardId: 'pm', past: [job([old, bare], 'finished')] };
    await has([PM, session('new', 'a', '/a-one')], record);
    await show(says('a', { 'feat/one': pr(9) }, [pr(9)]));
    expect(words()).toEqual(['Project a | Card new | #9']);
    // a later item wrote its address down: it is that one's
    const next = item('next', { pr: pr(9).url });
    await act(async () => setPmRecord({ cardId: 'pm', record: { ...record, job: job([next]) } }));
    expect(words()).toEqual(['Project a | Item next | #9']);
  });

  it('takes nothing from an old item with an address of its own, nor from a worktree that is gone', async () => {
    const inside = item('inside', { sessions: [worker('gone', '/a/.worktrees/x')] });
    const old = item('old', { pr: pr(5).url, sessions: [worker('gone-too', '/a-one')] });
    sessionStore.setProjects([{ ...PROJECTS[0], worktrees: [wt('/a', 'feat/mine', true), wt('/a-one', 'feat/one')] }]);
    await has([PM], { cardId: 'pm', past: [job([inside, old], 'finished')] });
    await show(says('a', { 'feat/mine': pr(8), 'feat/one': pr(9) }));
    expect(lines()).toHaveLength(0);
  });

  it("with the project the item's board is in, and one line where two projects know it", async () => {
    await has([{ ...PM, folder: '/b', repoKey: pathKey('/b/.git') }, session('one', 'a', '/a-one')], {
      cardId: 'pm',
      job: job([item('1', { pr: pr(7).url })]),
      past: [],
    });
    await show(new Map([...says('a', { 'feat/one': pr(7) }, [pr(7)]), ...says('b', {}, [pr(7)])]));
    expect(words()).toEqual(['Project b | Item 1 | #7']);
  });
});

describe('a line', () => {
  it('says all of it, and opens the pull request on a click', async () => {
    await has([session('one', 'a', '/a-one')]);
    await show(says('a', { 'feat/one': pr(7, 'OPEN', true) }));
    expect(lines()[0].getAttribute('aria-label')).toBe(
      'Project a, Card one: draft pull request 7. Click to open it in your browser.'
    );
    await act(async () => lines()[0].click());
    expect(opened).toEqual(['https://github.com/o/r/pull/7']);
  });

  it('is there only for a GitHub page, and only when it can be opened', async () => {
    await has([session('one', 'a', '/a-one')]);
    await show(says('a', { 'feat/one': { ...pr(7), url: 'https://evil.example/o/r/pull/7' } }));
    expect(lines()).toHaveLength(0);
    await show(says('a', { 'feat/one': pr(7) }), false);
    expect(host.childElementCount).toBe(0);
  });
});

describe('folding it (issue 2323), in the Sessions list', () => {
  const list = (branches: ProjectPullRequests['branches']): Promise<void> =>
    act(async () =>
      root.render(
        <SessionsRail
          sessions={sessionStore.getState().sessions}
          needing={new Set<string>()}
          palette={['var(--status-working)']}
          selectedId={null}
          pinned={new Set<string>()}
          plainOrder={[]}
          onReorder={noop}
          onRename={noop}
          onFocus={noop}
          onDiff={noop}
          onClose={noop}
          onTogglePin={noop}
          projects={PROJECTS}
          projectActions={{ open: noop, rename: noop, recolor: noop, remove: noop, openPullRequest: (url) => opened.push(url) }}
          projectPrs={says('a', branches)}
        />
      )
    );
  const toggle = (): HTMLButtonElement => host.querySelector<HTMLButtonElement>('h2 > button[data-awaiting-prs-toggle]')!;
  const press = (el: HTMLElement): Promise<void> => act(async () => el.click());
  /** what the heading says, whether it calls itself open, and how many lines are in sight */
  const stands = (): [string, string | null, number] => [
    toggle().querySelector('[data-awaiting-prs-heading]')!.textContent,
    toggle().getAttribute('aria-expanded'),
    lines().filter((l) => !l.closest('[hidden]')).length,
  ];
  const folds = (): string[] => uiGet<string[]>('railCollapsed', []);

  beforeEach(async () => {
    uiDelete(['railCollapsed']);
    await has([session('one', 'a', '/a-one'), session('two', 'a', '/a-two')]);
  });
  afterEach(() => uiDelete(['railCollapsed']));

  it('is open to begin with; a click on the heading leaves that one line with the count, another opens it', async () => {
    // what an older version saved says nothing of it
    uiSet('railCollapsed', [projectFoldKey('b')]);
    await list({ 'feat/one': pr(7), 'feat/two': pr(8) });
    expect(stands()).toEqual(['Awaiting PRs · 2', 'true', 2]);
    expect(host.querySelector(`[id="${toggle().getAttribute('aria-controls')}"]`)).toBe(host.querySelector('[data-awaiting-prs] ul'));
    expect(toggle().title).toBe('Collapse');
    await press(toggle());
    expect(stands()).toEqual(['Awaiting PRs · 2', 'false', 0]);
    expect(toggle().title).toBe('Expand');
    // one more fold of the list's: the others stay as they were
    expect(folds()).toEqual([projectFoldKey('b'), AWAITING_PRS_KEY]);
    await press(toggle());
    expect(stands()).toEqual(['Awaiting PRs · 2', 'true', 2]);
    expect(folds()).toEqual([projectFoldKey('b')]);
    expect(opened).toEqual([]);
  });

  it('stays folded when one arrives, when the last one goes and another comes, and in the next window', async () => {
    await list({ 'feat/one': pr(7) });
    await press(toggle());
    await list({ 'feat/one': pr(7), 'feat/two': pr(8) });
    expect(stands()).toEqual(['Awaiting PRs · 2', 'false', 0]);
    await list({ 'feat/one': pr(7, 'MERGED'), 'feat/two': pr(8, 'CLOSED') });
    expect(host.querySelector('[data-awaiting-prs]')).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    await list({ 'feat/one': pr(9) });
    expect(stands()).toEqual(['Awaiting PRs · 1', 'false', 0]);
  });

  it('is not touched by "Collapse everything" and "Expand everything", which are about the list under it', async () => {
    const run = async (id: string): Promise<void> => {
      await press(host.querySelector<HTMLElement>('[data-rail-list-menu]')!);
      await press(document.querySelector<HTMLElement>(`[data-group-menu-item="${id}"]`)!);
    };
    await list({ 'feat/one': pr(7) });
    await run('fold-everything');
    expect(folds()).toContain(projectFoldKey('a'));
    expect(stands()).toEqual(['Awaiting PRs · 1', 'true', 1]);
    await press(toggle());
    await run('unfold-everything');
    expect(folds()).toEqual([AWAITING_PRS_KEY]);
  });
});

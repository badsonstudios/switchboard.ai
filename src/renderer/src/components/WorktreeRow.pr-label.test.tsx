// @vitest-environment jsdom
// The quiet pull-request label on a worktree's row (issue 1667): one grey
// word per branch (no PR, draft, open, merged, closed), a dot for commits not
// pushed, a click that opens only a GitHub PR page, and NOTHING when `gh`
// could not say (missing, signed out, slow): no error, no prompt.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { WorktreeRow } from './WorktreeRow';
import { setWorktreeFacts } from '../lib/worktree-facts';
import type { RailProject } from '../model/types';
import type { ProjectPullRequests, ProjectStats } from '../../../shared/projects';
import { GROUP_PALETTE } from '../../../shared/group-palette';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;

const worktrees = [
  { path: '/r', primary: true, branch: 'main', head: 'a', detached: false },
  { path: '/wt/none', primary: false, branch: 'feat/none', head: 'b', detached: false },
  { path: '/wt/draft', primary: false, branch: 'feat/draft', head: 'c', detached: false },
  { path: '/wt/open', primary: false, branch: 'feat/open', head: 'd', detached: false },
  { path: '/wt/merged', primary: false, branch: 'feat/merged', head: 'e', detached: false },
  { path: '/wt/closed', primary: false, branch: 'feat/closed', head: 'f', detached: false },
  { path: '/wt/unknown', primary: false, branch: 'feat/unknown', head: 'g', detached: false },
  { path: '/wt/evil', primary: false, branch: 'feat/evil', head: 'h', detached: false },
];

const project: RailProject = {
  id: 'p1',
  name: 'App',
  color: GROUP_PALETTE[0],
  commonDir: '/r/.git',
  primaryPath: '/r',
  hiddenWorktrees: [],
  worktrees,
};

const pr = (number: number, state: 'OPEN' | 'CLOSED' | 'MERGED', draft = false) => ({
  number,
  url: `https://github.com/o/r/pull/${number}`,
  state,
  draft,
});

const prs: ProjectPullRequests = {
  projectId: 'p1',
  branches: {
    'feat/none': null,
    'feat/draft': pr(11, 'OPEN', true),
    'feat/open': pr(12, 'OPEN'),
    'feat/merged': pr(13, 'MERGED'),
    'feat/closed': pr(14, 'CLOSED'),
    // gh's answer is untrusted: a label, but never a link
    'feat/evil': { number: 15, url: 'https://evil.example/o/r/pull/15', state: 'OPEN', draft: false },
  },
};

const stats: ProjectStats = {
  projectId: 'p1',
  hasRemote: true,
  base: 'origin/main',
  worktrees: worktrees.map((w) => ({
    path: w.path,
    base: 'origin/main',
    ahead: 0,
    behind: 0,
    added: 0,
    removed: 0,
    unpushed: w.branch === 'feat/open' ? 3 : w.branch === 'feat/none' ? 0 : null,
  })),
};

async function mount(pullRequests: ProjectPullRequests | null, opened: string[]): Promise<void> {
  (window as unknown as { switchboard: unknown }).switchboard = {
    files: { openExternal: (url: string) => Promise.resolve(opened.push(url) > 0) },
  };
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  setWorktreeFacts({ stats: new Map([['p1', stats]]), prs: new Map(pullRequests ? [['p1', pullRequests]] : []), removing: new Set() });
  await act(async () => {
    root!.render(
      // the row of an item, which opens its session on a click
      <div onClick={() => opened.push('the row')}>
        {worktrees.map((w) => (
          <WorktreeRow key={w.path} project={project} info={w} />
        ))}
      </div>
    );
  });
}

const label = (folder: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-worktree="${folder}"] [data-worktree-pr]`);

beforeAll(async () => {
  await initI18nForTests();
});
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  delete (window as unknown as { switchboard?: unknown }).switchboard;
  setWorktreeFacts({ stats: new Map(), prs: new Map(), removing: new Set() });
});

describe('the pull-request label (issue 1667)', () => {
  it('says each branch state in one quiet word', async () => {
    await mount(prs, []);
    expect(label('/wt/none')?.dataset.worktreePr).toBe('none');
    expect(label('/wt/none')?.textContent).toBe('no PR');
    expect(label('/wt/draft')?.textContent).toBe('PR draft');
    expect(label('/wt/open')?.dataset.worktreePr).toBe('open');
    expect(label('/wt/merged')?.textContent).toBe('PR merged');
    expect(label('/wt/closed')?.textContent).toBe('PR closed');
    // quiet: the stylesheet has one ink for it, whatever it says
    expect(label('/wt/merged')?.className).toBe('wt-pr');
    expect(label('/wt/merged')?.getAttribute('style')).toBeNull();
  });

  it('shows nothing for a branch gh could not say about, nor for the branch PRs go into', async () => {
    await mount(prs, []);
    expect(label('/wt/unknown')).toBeNull();
    expect(label('/r')).toBeNull();
  });

  it('shows no label anywhere when gh is missing, signed out or slow (the answer is null)', async () => {
    await mount(null, []);
    expect(document.querySelector('[data-worktree-pr]')).toBeNull();
  });

  it('marks commits not pushed, with the count in the tooltip', async () => {
    await mount(prs, []);
    expect(label('/wt/open')?.querySelector('[data-worktree-pr-unpushed]')).not.toBeNull();
    expect(label('/wt/open')?.title).toContain('3 commits not pushed yet.');
    expect(label('/wt/none')?.querySelector('[data-worktree-pr-unpushed]')).toBeNull();
    expect(label('/wt/merged')?.querySelector('[data-worktree-pr-unpushed]')).toBeNull();
  });

  it('opens the PR on a click, and nothing under it', async () => {
    const opened: string[] = [];
    await mount(prs, opened);
    const btn = label('/wt/open')!;
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.title).toContain('#12');
    await act(async () => btn.click());
    expect(opened).toEqual(['https://github.com/o/r/pull/12']);
  });

  it('never makes a link of "no PR", of a URL that is not a GitHub PR page', async () => {
    await mount(prs, []);
    expect(label('/wt/none')?.tagName).toBe('SPAN');
    expect(label('/wt/evil')?.tagName).toBe('SPAN');
  });
});

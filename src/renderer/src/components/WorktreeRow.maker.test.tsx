// @vitest-environment jsdom
// Issue 1884: a worktree with no session in it says who made it (and when), else how long
// since it was used; a detached one leads with its folder name.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18next from 'i18next';
import { initI18nForTests } from '../i18n/test-i18n';
import { WorktreeRow } from './WorktreeRow';
import { setWorktreeActions, setWorktreeFacts } from '../lib/worktree-facts';
import { sessionStore } from '../store/session-store';
import { resetWorktreeClaimsForTest, setWorktreeClaims } from '../lib/worktree-claims';
import type { RailProject, RailSession } from '../model/types';
import type { ProjectStats, WorktreeInfo } from '../../../shared/projects';
import { GROUP_PALETTE } from '../../../shared/group-palette';

const wt = (path: string, branch: string | null, primary = false): WorktreeInfo => ({
  path,
  branch,
  primary,
  head: '702da43ffee',
  detached: branch === null,
});
const MAIN = wt('C:\\repo', 'main', true);
const POOL = wt('C:\\wt\\orch-2', 'feature/1875-effort');
const DOCS = wt('C:\\wt\\orch-docs', null);

const REPO_KEY = 'c:/repo/.git';
const ORCH: RailSession = {
  id: 'card-o',
  title: 'Orchestrator',
  folder: 'C:\\repo',
  status: 'working',
  liveId: 'live-o',
  repoKey: REPO_KEY,
};

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const roots: Root[] = [];

function render(node: React.JSX.Element): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(node));
  return container;
}

const click = (el: Element): void => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })));

const NOW = Date.UTC(2026, 11, 13, 12, 0, 0);

const PROJECT: RailProject = {
  id: 'p1',
  name: 'repo',
  color: GROUP_PALETTE[0],
  commonDir: 'C:/repo/.git',
  primaryPath: MAIN.path,
  hiddenWorktrees: [],
  worktrees: [MAIN, POOL, DOCS],
};
interface Over {
  project?: RailProject;
  stats?: ProjectStats;
  onGoToSession?: (cardId: string) => void;
}
function card(over: Over = {}, sessions: RailSession[] = [ORCH]): React.JSX.Element {
  const project = over.project ?? PROJECT;
  sessionStore.setSessions(sessions);
  setWorktreeFacts({ stats: new Map(over.stats ? [['p1', over.stats]] : []), prs: new Map(), removing: new Set() });
  setWorktreeActions(over.onGoToSession ? { goToSession: over.onGoToSession } : {});
  return (
    <>
      {project.worktrees!.map((w) => (
        <WorktreeRow key={w.path} project={project} info={w} />
      ))}
    </>
  );
}

const box = (c: HTMLElement, path: string): HTMLElement =>
  c.querySelector(`[data-worktree="${path.replace(/\\/g, '\\\\')}"]`) as HTMLElement;
const emptyOf = (c: HTMLElement, path: string): HTMLElement | null =>
  box(c, path).querySelector('[data-worktree-empty]');

beforeAll(async () => {
  await initI18nForTests();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
  resetWorktreeClaimsForTest();
  setWorktreeActions({});
  setWorktreeFacts({ stats: new Map(), prs: new Map(), removing: new Set() });
  sessionStore.setSessions([]);
  vi.useRealTimers();
});

describe('a worktree with no session in it (issue 1884)', () => {
  it('names the open session that made it, and how long ago; the name goes to it', () => {
    setWorktreeClaims('card-o', [
      { at: NOW - 4 * 60_000, path: '../wt/orch-2', cwd: 'C:\\repo' },
      { at: NOW - 2 * 60_000, path: 'C:/wt/orch-docs' },
    ]);
    const onGoToSession = vi.fn();
    const c = render(card({ onGoToSession }));
    const pool = emptyOf(c, POOL.path)!;
    expect(pool.getAttribute('data-worktree-empty')).toBe('maker');
    expect(pool.textContent).toBe('Made by Orchestrator, 4 min ago');
    expect(emptyOf(c, DOCS.path)!.textContent).toBe('Made by Orchestrator, 2 min ago');
    // the name is the one thing to click
    click(pool.querySelector('[data-worktree-maker="card-o"]')!);
    expect(onGoToSession).toHaveBeenCalledWith('card-o');
  });

  it('a start_session that built the worktree names its starter by the branch', () => {
    setWorktreeClaims('card-o', [{ at: NOW - 3 * 3_600_000, branch: 'feature/1875-effort' }]);
    const c = render(card());
    expect(emptyOf(c, POOL.path)!.textContent).toBe('Made by Orchestrator, 3 hours ago');
  });

  it('a maker whose card is gone, or in another repo, is no maker: the box says how long since it was used', () => {
    setWorktreeClaims('card-gone', [{ at: NOW - 60_000, path: 'C:/wt/orch-2' }]);
    setWorktreeClaims('card-elsewhere', [{ at: NOW - 60_000, path: 'C:/wt/orch-2' }]);
    const elsewhere: RailSession = { ...ORCH, id: 'card-elsewhere', title: 'Other', repoKey: 'c:/other/.git' };
    const stats: ProjectStats = {
      projectId: 'p1',
      hasRemote: true,
      base: 'origin/main',
      worktrees: [
        { path: POOL.path, base: 'origin/main', ahead: 0, behind: 0, added: 0, removed: 0, lastTouched: NOW - 3 * 86_400_000 },
        { path: DOCS.path, base: 'origin/main', ahead: 0, behind: 0, added: 0, removed: 0, lastTouched: NOW - 45 * 86_400_000 },
      ],
    };
    const c = render(card({ stats }, [ORCH, elsewhere]));
    const pool = emptyOf(c, POOL.path)!;
    expect(pool.getAttribute('data-worktree-empty')).toBe('idle');
    expect(pool.textContent).toBe('No session in it. Last used 3 days ago.');
    expect(emptyOf(c, DOCS.path)!.textContent).toMatch(/^No session in it\. Last used on \d{4}-\d{2}-\d{2}\.$/);
    // made outside the app (no `made` record), and it says so beside that
    expect(box(c, POOL.path).querySelector('[data-worktree-found]')).not.toBeNull();
  });

  it('one the app made is not said to be from elsewhere', () => {
    const stats: ProjectStats = {
      projectId: 'p1',
      hasRemote: true,
      base: 'origin/main',
      worktrees: [{ path: POOL.path, base: 'origin/main', ahead: 0, behind: 0, added: 0, removed: 0, lastTouched: NOW - 2 * 3_600_000 }],
    };
    const c = render(
      card({
        stats,
        project: { ...PROJECT, made: ['c:/wt/orch-2'] },
      })
    );
    expect(emptyOf(c, POOL.path)!.textContent).toBe('No session in it. Last used 2 hours ago.');
    expect(box(c, POOL.path).querySelector('[data-worktree-found]')).toBeNull();
  });

  it('keeps the old words when nothing is known', () => {
    const c = render(card());
    expect(emptyOf(c, POOL.path)!.getAttribute('data-worktree-empty')).toBe('empty');
    expect(emptyOf(c, POOL.path)!.textContent).toBe('No sessions here yet');
  });

  it("the window's copy losing the claim (a build that made nothing, issue 1901) takes the maker off it", () => {
    setWorktreeClaims('card-o', [{ at: NOW - 60_000, branch: 'feature/1875-effort' }]);
    const c = render(card());
    expect(emptyOf(c, POOL.path)!.getAttribute('data-worktree-empty')).toBe('maker');
    // main's push for that card: its whole list, now empty
    act(() => setWorktreeClaims('card-o', []));
    expect(emptyOf(c, POOL.path)!.getAttribute('data-worktree-empty')).toBe('empty');
    expect(emptyOf(c, POOL.path)!.textContent).toBe('No sessions here yet');
  });

  it('is ONE translated sentence; the name is a link named by the session, with the same hint (issue 1901)', () => {
    setWorktreeClaims('card-o', [{ at: NOW - 4 * 60_000, path: 'C:/wt/orch-2' }]);
    const c = render(card({ onGoToSession: () => {} }));
    const pool = emptyOf(c, POOL.path)!;
    const link = pool.querySelector<HTMLButtonElement>('button[data-worktree-maker="card-o"]');
    if (!link) throw new Error('no maker link');
    // the button's accessible name is its text: the session's name
    expect(link.textContent).toBe('Orchestrator');
    expect(link.title).toBe('Go to Orchestrator, the session that made this worktree');
    // its pieces: text, the link, text; nothing left over as markup
    expect(pool.childNodes).toHaveLength(3);
    expect(pool.innerHTML).not.toContain('&lt;');
    expect(pool.innerHTML).not.toContain('maker/');
  });

  it('in the pseudo-locale the sentence is translated around the link, which still renders', async () => {
    setWorktreeClaims('card-o', [{ at: NOW - 4 * 60_000, path: 'C:/wt/orch-2' }]);
    await i18next.changeLanguage('pseudo');
    try {
      const c = render(card({ onGoToSession: () => {} }));
      const pool = emptyOf(c, POOL.path)!;
      expect(pool.querySelector('button[data-worktree-maker="card-o"]')!.textContent).toBe('Orchestrator');
      expect(pool.textContent.startsWith('⟦')).toBe(true);
      expect(pool.textContent).not.toContain('Made by');
    } finally {
      await i18next.changeLanguage('en');
    }
  });

  it('a name that looks like markup is shown as it is', () => {
    const odd: RailSession = { ...ORCH, title: 'fix <b>bold</b> & <maker/>' };
    setWorktreeClaims('card-o', [{ at: NOW - 4 * 60_000, path: 'C:/wt/orch-2' }]);
    const c = render(card({}, [odd]));
    expect(emptyOf(c, POOL.path)!.textContent).toBe('Made by fix <b>bold</b> & <maker/>, 4 min ago');
    expect(emptyOf(c, POOL.path)!.querySelector('b')).toBeNull();
  });

  it('a session at work in it is what it says instead, by name (issue 2256)', () => {
    setWorktreeClaims('card-o', [{ at: NOW - 60_000, path: 'C:/wt/orch-2' }]);
    const worker: RailSession = { id: 'card-w', title: 'Worker', folder: POOL.path, status: 'working', repoKey: REPO_KEY };
    const another: RailSession = { ...worker, id: 'card-x', title: 'Reviewer' };
    const c = render(card({}, [ORCH, worker]));
    expect(emptyOf(c, POOL.path)).toBeNull();
    const says = (el: HTMLElement): HTMLElement => box(el, POOL.path).querySelector('[data-worktree-sessions]')!;
    expect(says(c).textContent).toBe('Works here: Worker');
    const two = render(card({}, [ORCH, worker, another]));
    expect(says(two).textContent).toBe('Work here: Worker and others (2)');
    expect(says(two).title).toBe('Worker\nReviewer');
  });

  it("the project's PM is not one of them: it is always in the main folder", () => {
    const c = render(card({ project: { ...PROJECT, pm: 'card-o' } }));
    expect(box(c, MAIN.path).querySelector('[data-worktree-sessions]')).toBeNull();
  });
});

describe("a detached worktree (issue 1884)", () => {
  it('leads with its folder name', () => {
    const c = render(card());
    expect(box(c, DOCS.path).querySelector('[data-worktree-branch]')!.textContent).toBe('orch-docs · detached at 702da43');
    // one on a branch goes by its branch: its folder is on the line under it
    expect(box(c, POOL.path).querySelector('[data-worktree-branch]')!.textContent).toBe('feature/1875-effort');
    expect(box(c, POOL.path).querySelector('[data-worktree-path]')!.textContent).toBe(POOL.path);
  });
});

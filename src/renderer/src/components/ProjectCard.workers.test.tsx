// @vitest-environment jsdom
// #1776: an orchestrator's workers, drawn in the project card under the
// worktree each works in, and counted on the row of the session that started
// them.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { ProjectCard, type ProjectCardProps } from './ProjectCard';
import { WorkerRollup } from './WorkerRow';
import { resetWorkersForTest, setWorkers, workerRows } from '../lib/session-workers';
import type { RailProject, RailSession } from '../model/types';
import type { SessionWorker } from '../../../shared/session-workers';
import type { WorktreeInfo } from '../../../shared/projects';
import { GROUP_PALETTE } from '../../../shared/group-palette';

const wt = (path: string, branch: string, primary = false): WorktreeInfo => ({
  path,
  branch,
  primary,
  head: 'abcdef0',
  detached: false,
});
const MAIN = wt('C:\\repo', 'main', true);
const ALPHA = wt('C:\\wt\\alpha', 'feature/alpha');
const BETA = wt('C:\\wt\\beta', 'feature/beta');

const ORCH: RailSession = { id: 'card-o', title: 'Orchestrator', folder: 'C:\\repo', status: 'working', liveId: 'live-o' };

const worker = (id: string, over: Partial<SessionWorker> = {}): SessionWorker => ({
  id,
  description: `Ticket ${id}`,
  state: 'working',
  startedAt: Date.now() - 12 * 60_000,
  ...over,
});

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const roots: Root[] = [];

/** Mount into a fresh host; `rerender` draws again in the same one. */
function render(node: React.JSX.Element): { container: HTMLElement; rerender: (n: React.JSX.Element) => void } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(node));
  return { container, rerender: (n) => act(() => root.render(n)) };
}

function cleanup(): void {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
}

const click = (el: Element): void => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })));

function card(over: Partial<ProjectCardProps> = {}) {
  const project: RailProject = {
    id: 'p1',
    name: 'repo',
    color: GROUP_PALETTE[0],
    commonDir: 'C:/repo/.git',
    primaryPath: MAIN.path,
    hiddenWorktrees: [],
    worktrees: [MAIN, ALPHA, BETA],
  };
  const props: ProjectCardProps = {
    project,
    sections: [
      { bucket: 'b-main', path: MAIN.path, info: MAIN, members: [ORCH] },
      { bucket: 'b-alpha', path: ALPHA.path, info: ALPHA, members: [] },
      { bucket: 'b-beta', path: BETA.path, info: BETA, members: [] },
    ],
    renderRows: (members) => members.map((m) => <div key={m.id} data-test-session={m.id} />),
    collapsed: false,
    onToggle: () => {},
    needing: new Set(),
    palette: [],
    onNewSessionIn: () => {},
    onRename: () => {},
    onRecolor: () => {},
    onSetHidden: () => {},
    onRemove: () => {},
    ...over,
  };
  return render(<ProjectCard {...props} />);
}

// jsdom has no `CSS.escape`, and a Windows path is full of backslashes: match the attribute by hand
const section = (root: HTMLElement, path: string): HTMLElement =>
  [...root.querySelectorAll<HTMLElement>('[data-project-worktree]')].find(
    (el) => el.getAttribute('data-project-worktree') === path
  ) as HTMLElement;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => resetWorkersForTest());
afterEach(() => cleanup());

describe('ProjectCard worker rows (#1776)', () => {
  it('draws no worker rows, and keeps the empty line, when nobody started a worker', () => {
    const { container } = card();
    expect(container.querySelectorAll('[data-worker-row]')).toHaveLength(0);
    expect(section(container, ALPHA.path).querySelector('[data-worktree-empty]')).not.toBeNull();
  });

  it('draws each worker under the worktree it works in, with its state and what it is doing', () => {
    setWorkers('card-o', [
      worker('a', { worktree: ALPHA.path, activity: 'running npm test' }),
      worker('b', { worktree: 'c:/wt/beta/', state: 'done', endedAt: Date.now(), activity: 'opened the PR' }),
    ]);
    const { container } = card();
    const a = section(container, ALPHA.path).querySelector('[data-worker-row="a"]') as HTMLElement;
    expect(a.getAttribute('data-worker-state')).toBe('working');
    expect(a.querySelector('[data-worker-name]')?.textContent).toBe('Ticket a');
    expect(a.querySelector('[data-worker-status]')?.textContent).toContain('working');
    expect(a.querySelector('[data-worker-status]')?.textContent).toContain('12 min');
    expect(a.querySelector('[data-worker-activity]')?.textContent).toBe('running npm test');
    expect(a.textContent).toContain('worker of Orchestrator');
    // the same folder spelled another way is still that worktree
    const b = section(container, BETA.path).querySelector('[data-worker-row="b"]') as HTMLElement;
    expect(b.getAttribute('data-worker-state')).toBe('done');
    // a worktree with a worker in it no longer says nothing is there
    expect(section(container, ALPHA.path).querySelector('[data-worktree-empty]')).toBeNull();
  });

  it("draws a running worker that has no worktree under its own session's section, and drops it once it ends", () => {
    setWorkers('card-o', [worker('r', { description: 'Research' })]);
    const { container } = card();
    expect(section(container, MAIN.path).querySelector('[data-worker-row="r"]')).not.toBeNull();
    act(() => setWorkers('card-o', [worker('r', { description: 'Research', state: 'done' })]));
    expect(container.querySelector('[data-worker-row="r"]')).toBeNull();
  });

  it("says the run in an open card's header, working included", () => {
    setWorkers('card-o', [
      worker('a', { worktree: ALPHA.path }),
      worker('b', { worktree: BETA.path, state: 'failed' }),
    ]);
    const { container } = card();
    const header = container.querySelector('[data-project-header]') ?? container;
    // open, the header has no sessions summary: the workers line is the only "working"
    expect(header.querySelector('[data-folded-rollup]')).toBeNull();
    expect(header.querySelector('[data-project-workers]')?.textContent).toBe('2 workers:1 working1 failed');
  });

  // issue 2043: folded, the sessions' "1 working" stood beside the workers' "3
  // working". One working count now, sessions and workers together.
  const workingFigures = (header: Element): string[] =>
    [...header.querySelectorAll('[data-rollup-part="working"], [data-worker-count="working"]')].map(
      (el) => el.textContent ?? ''
    );

  it('folded, the header says ONE working count: the running session and its running workers', () => {
    setWorkers('card-o', [
      worker('a', { worktree: ALPHA.path }),
      worker('b', { worktree: BETA.path }),
      worker('c', { worktree: BETA.path, state: 'failed' }),
    ]);
    const { container } = card({ collapsed: true });
    const header = container.querySelector('[data-project-header]') as HTMLElement;
    // the orchestrator (working) and its two running workers
    expect(workingFigures(header)).toEqual(['3 working']);
    // the workers line keeps how many there are and how the others ended
    expect(header.querySelector('[data-project-workers]')?.textContent).toBe('3 workers:1 failed');
  });

  it('folded, with every worker running, the workers line is a bare count with no colon', () => {
    setWorkers('card-o', [worker('a', { worktree: ALPHA.path }), worker('b', { worktree: BETA.path })]);
    const { container } = card({ collapsed: true });
    const header = container.querySelector('[data-project-header]') as HTMLElement;
    expect(workingFigures(header)).toEqual(['3 working']);
    expect(header.querySelector('[data-project-workers]')?.textContent).toBe('2 workers');
  });

  it('folded, an idle orchestrator with running workers reads working, not calm', () => {
    setWorkers('card-o', [worker('a', { worktree: ALPHA.path })]);
    const idle: RailSession = { ...ORCH, status: 'idle' };
    const { container } = card({
      collapsed: true,
      sections: [
        { bucket: 'b-main', path: MAIN.path, info: MAIN, members: [idle] },
        { bucket: 'b-alpha', path: ALPHA.path, info: ALPHA, members: [] },
        { bucket: 'b-beta', path: BETA.path, info: BETA, members: [] },
      ],
    });
    const header = container.querySelector('[data-project-header]') as HTMLElement;
    expect(workingFigures(header)).toEqual(['1 working']);
    expect(header.textContent).not.toContain('calm');
  });

  it('folded, once the workers have all ended, the working count is the sessions alone', () => {
    setWorkers('card-o', [worker('a', { worktree: ALPHA.path, state: 'done' })]);
    const { container } = card({ collapsed: true });
    const header = container.querySelector('[data-project-header]') as HTMLElement;
    expect(workingFigures(header)).toEqual(['1 working']);
    expect(header.querySelector('[data-project-workers]')?.textContent).toBe('1 worker:1 done');
  });

  it('a click opens the session that started the worker, at that worker', () => {
    setWorkers('card-o', [worker('a', { worktree: ALPHA.path })]);
    const onOpenWorker = vi.fn();
    const onToggleSection = vi.fn();
    const { container } = card({ onOpenWorker, onToggleSection });
    click(container.querySelector('[data-worker-row="a"]') as HTMLElement);
    expect(onOpenWorker).toHaveBeenCalledWith('card-o', 'a');
    // and it does not fold the section it sits in
    expect(onToggleSection).not.toHaveBeenCalled();
  });

  it("ignores the workers of a session that is not this card's", () => {
    setWorkers('card-elsewhere', [worker('x', { worktree: ALPHA.path })]);
    const { container } = card();
    expect(container.querySelectorAll('[data-worker-row]')).toHaveLength(0);
  });
});

describe('WorkerRollup (#1776)', () => {
  it('is nothing for a session with no workers, and a count for one with some', () => {
    const { container, rerender } = render(<WorkerRollup cardId="card-o" />);
    expect(container.textContent).toBe('');
    act(() => setWorkers('card-o', [worker('a'), worker('b'), worker('c', { state: 'stopped' })]));
    rerender(<WorkerRollup cardId="card-o" />);
    const line = container.querySelector('[data-rail-workers="card-o"]') as HTMLElement;
    expect(line.textContent).toBe('3 workers:2 working1 stopped');
  });
});

describe('workerRows (#1776)', () => {
  it('does not place a worker in a worktree the card has no section for', () => {
    const all = new Map([['c1', [worker('a', { worktree: 'C:\\wt\\hidden' }), worker('b', { worktree: 'C:\\wt\\hidden', state: 'done' })]]]);
    const out = workerRows([{ id: 'c1', title: 'O' }], all, ['C:\\repo']);
    expect(out.placed.size).toBe(0);
    // still running: shown under its session; finished: not shown
    expect(out.loose.get('c1')?.map((r) => r.worker.id)).toEqual(['a']);
  });
});

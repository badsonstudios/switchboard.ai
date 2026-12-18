// @vitest-environment jsdom
// Issue 1982: a folded project card said only "12 worktrees · 11 sessions"
// over sessions that were running. Folded, its header now says what the
// sessions it hides are doing, in the folded group header's words; so does a
// folded worktree box of several sessions.
import React from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { ProjectCard, type ProjectCardProps } from './ProjectCard';
import type { RailProject, RailSession } from '../model/types';
import type { WorktreeInfo } from '../../../shared/projects';
import { GROUP_PALETTE } from '../../../shared/group-palette';

const wt = (path: string, branch: string, primary = false): WorktreeInfo => ({
  path,
  branch,
  primary,
  head: 'abcdef0',
  detached: false,
});
const MAIN = wt('C:/repo', 'main', true);
const ALPHA = wt('C:/wt/alpha', 'feature/alpha');

const s = (id: string, status: string, folder = MAIN.path): RailSession => ({
  id,
  title: `Session ${id}`,
  folder,
  status: status as RailSession['status'],
  liveId: `live-${id}`,
});

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const roots: Root[] = [];

function render(node: React.JSX.Element): { container: HTMLElement; rerender: (n: React.JSX.Element) => void } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(node));
  return { container, rerender: (n) => act(() => root.render(n)) };
}

afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});

const project: RailProject = {
  id: 'p1',
  name: 'Switchboard.ai',
  color: GROUP_PALETTE[0],
  commonDir: 'C:/repo/.git',
  primaryPath: MAIN.path,
  hiddenWorktrees: [],
  worktrees: [MAIN, ALPHA],
};

function props(
  main: RailSession[],
  over: Partial<ProjectCardProps> = {},
  alpha: RailSession[] = []
): ProjectCardProps {
  return {
    project,
    sections: [
      { bucket: 'b-main', path: MAIN.path, info: MAIN, members: main },
      { bucket: 'b-alpha', path: ALPHA.path, info: ALPHA, members: alpha },
    ],
    renderRows: (members) => members.map((m) => <div key={m.id} data-test-session={m.id} />),
    collapsed: true,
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
}

const header = (c: HTMLElement): HTMLElement => c.querySelector('[data-project-header]') as HTMLElement;
const summary = (c: HTMLElement): HTMLElement | null =>
  header(c).querySelector('[data-folded-rollup="project"]');
const parts = (el: Element | null): Array<[string | null, string]> =>
  [...(el?.querySelectorAll('[data-rollup-part]') ?? [])].map((p) => [
    p.getAttribute('data-rollup-part'),
    p.textContent ?? '',
  ]);

describe('a folded project card says what its sessions are doing (issue 1982)', () => {
  it('shows a working count, with the working mark, when a session inside is working', () => {
    const { container } = render(
      <ProjectCard {...props([s('a', 'working'), s('b', 'idle')], {}, [s('c', 'working', ALPHA.path)])} />
    );
    expect(parts(summary(container))).toEqual([['working', '2 working']]);
    // the ring a folded group header shows for a working session
    expect(summary(container)?.querySelector('.status-ring')).not.toBeNull();
    // and the line it sits on still starts with the counts
    expect(header(container).textContent).toContain('2 worktrees · 3 sessions');
  });

  it('keeps the yellow "N need you" first, then the working count, and counts no session twice', () => {
    const { container } = render(
      <ProjectCard
        {...props([s('a', 'needs-permission'), s('b', 'working'), s('c', 'working')], { needing: new Set(['a']) })}
      />
    );
    const need = header(container).querySelector('[data-project-need]') as HTMLElement;
    expect(need.textContent).toBe('1 needs you');
    // the approval is the "need you"; it is not said again as "1 approval"
    expect(parts(summary(container))).toEqual([['working', '2 working']]);
    // the need comes before the summary in the line
    expect(need.compareDocumentPosition(summary(container) as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says a finished turn is waiting, in the group header words, next to the working count', () => {
    const { container } = render(<ProjectCard {...props([s('a', 'done'), s('b', 'working')])} />);
    expect(parts(summary(container))).toEqual([
      ['waiting', '1 waiting'],
      ['working', '1 working'],
    ]);
  });

  it('counts a session lit as finished as waiting, as the group header does, whatever its status says', () => {
    const calm = render(<ProjectCard {...props([s('a', 'idle')])} />);
    expect(parts(summary(calm.container))).toEqual([['quiet', 'calm']]);
    const lit = render(<ProjectCard {...props([s('a', 'idle')], { finished: new Set(['a']) })} />);
    expect(parts(summary(lit.container))).toEqual([['waiting', '1 waiting']]);
  });

  it('still counts a running session that needs you as working: running is not a wait', () => {
    // a loop warning or a returned review can land on a session mid-turn
    const { container } = render(
      <ProjectCard {...props([s('a', 'working'), s('b', 'working')], { needing: new Set(['a']) })} />
    );
    expect(header(container).querySelector('[data-project-need]')?.textContent).toBe('1 needs you');
    expect(parts(summary(container))).toEqual([['working', '2 working']]);
  });

  it('says "calm" when nothing needs you, waits or works', () => {
    const { container } = render(<ProjectCard {...props([s('a', 'idle'), s('b', 'suspended')])} />);
    expect(parts(summary(container))).toEqual([['quiet', 'calm']]);
    expect(summary(container)?.querySelector('.status-ring')).toBeNull();
  });

  it('says nothing more beside a need when nothing else is going on', () => {
    const { container } = render(
      <ProjectCard {...props([s('a', 'needs-input'), s('b', 'idle')], { needing: new Set(['a']) })} />
    );
    expect(header(container).querySelector('[data-project-need]')?.textContent).toBe('1 needs you');
    expect(summary(container)).toBeNull();
  });

  it('changes while folded as sessions start and finish turns', () => {
    const { container, rerender } = render(<ProjectCard {...props([s('a', 'idle'), s('b', 'idle')])} />);
    expect(parts(summary(container))).toEqual([['quiet', 'calm']]);
    rerender(<ProjectCard {...props([s('a', 'working'), s('b', 'idle')])} />);
    expect(parts(summary(container))).toEqual([['working', '1 working']]);
    rerender(<ProjectCard {...props([s('a', 'idle'), s('b', 'idle')])} />);
    expect(parts(summary(container))).toEqual([['quiet', 'calm']]);
  });

  it('shows no summary when the card is open: the rows say it', () => {
    const { container } = render(<ProjectCard {...props([s('a', 'working')], { collapsed: false })} />);
    expect(summary(container)).toBeNull();
  });
});

describe('a folded worktree box of several sessions says the same (issue 1982)', () => {
  const boxSummary = (c: HTMLElement): HTMLElement | null =>
    [...c.querySelectorAll<HTMLElement>('[data-project-worktree]')]
      .find((el) => el.getAttribute('data-project-worktree') === MAIN.path)
      ?.querySelector('[data-folded-rollup="worktree"]') ?? null;
  const open = (main: RailSession[], over: Partial<ProjectCardProps> = {}) =>
    props(main, { collapsed: false, sectionFolded: (p) => p === MAIN.path, ...over });

  it('working, after "N sessions" and "N need you"', () => {
    const { container } = render(
      <ProjectCard
        {...open([s('a', 'needs-permission'), s('b', 'working'), s('c', 'idle')], { needing: new Set(['a']) })}
      />
    );
    expect(parts(boxSummary(container))).toEqual([['working', '1 working']]);
  });

  it('calm, when all are', () => {
    const { container } = render(<ProjectCard {...open([s('a', 'idle'), s('b', 'idle')])} />);
    expect(parts(boxSummary(container))).toEqual([['quiet', 'calm']]);
  });

  it("nothing for a box of one: its own state word is already at the right", () => {
    const { container } = render(<ProjectCard {...open([s('a', 'working')])} />);
    expect(boxSummary(container)).toBeNull();
  });
});

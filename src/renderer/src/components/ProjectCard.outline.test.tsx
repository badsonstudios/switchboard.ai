// @vitest-environment jsdom
// A project card's outline (issue 2062): the card is the outermost box in the
// Sessions list, so its top, end and bottom edges are 2px in the stronger
// `--project-frame`, its start edge stays 3px in the project's colour, and the
// worktree boxes inside it keep their own 1px frame (tokens.css). How strong
// `--project-frame` is in each theme is tokens.drift.test.ts's job.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { ProjectCard } from './ProjectCard';
import type { RailProject, RailSession } from '../model/types';
import type { ProjectWorktreeRows } from '../lib/groups';
import { GROUP_PALETTE } from '../../../shared/group-palette';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;

const worktrees = [{ path: '/r', primary: true, branch: 'main', head: 'a', detached: false }];

const project: RailProject = {
  id: 'p1',
  name: 'App',
  color: GROUP_PALETTE[0],
  commonDir: '/r/.git',
  primaryPath: '/r',
  hiddenWorktrees: [],
  worktrees,
};

const sections: Array<ProjectWorktreeRows<RailSession>> = worktrees.map((w) => ({
  path: w.path,
  bucket: `wt:${w.path}`,
  info: w,
  members: [],
}));

async function mount(collapsed: boolean): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <ProjectCard
        project={project}
        sections={sections}
        renderRows={() => []}
        collapsed={collapsed}
        onToggle={() => {}}
        onToggleSection={() => {}}
        needing={new Set()}
        palette={GROUP_PALETTE}
        onNewSessionIn={() => {}}
        onRename={() => {}}
        onRecolor={() => {}}
        onSetHidden={() => {}}
        onRemove={() => {}}
      />
    );
  });
  return document.querySelector<HTMLElement>('[data-project-card]')!;
}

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
});

describe("ProjectCard: the card's outline (issue 2062)", () => {
  it('draws the top, end and bottom edges 2px in --project-frame, and keeps the 3px start edge in the project colour', async () => {
    const card = await mount(false);
    expect(card.style.border).toBe('2px solid var(--project-frame)');
    expect(card.style.getPropertyValue('border-inline-start')).toBe(`3px solid ${GROUP_PALETTE[0]}`);
  });

  it("rounds the header's end corners to fit inside the thicker edge", async () => {
    const open = await mount(false);
    const head = open.querySelector<HTMLElement>('[data-project-header]')!;
    expect(head.style.getPropertyValue('border-start-end-radius')).toBe('6px');
    expect(head.style.getPropertyValue('border-end-end-radius')).toBe('0px');
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    const folded = await mount(true);
    expect(folded.querySelector<HTMLElement>('[data-project-header]')!.style.getPropertyValue('border-end-end-radius')).toBe(
      '6px'
    );
  });

  it('leaves the worktree boxes inside on their own 1px frame, so the card is the strongest line', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'theme', 'tokens.css'), 'utf8');
    const box = /:is\(\[data-project-worktree\], \[data-worktree-job\]\) \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(box).toContain('border: 1px solid var(--wt-frame);');
    expect(css).toMatch(/--project-frame: color-mix\(in srgb, var\(--group-frame\) [\d.]+%, var\(--text\)\);/);
  });
});

// @vitest-environment jsdom
// What was skipped when a worktree was made, on the card (issue 2175): on the
// worktree's own box, once on the header when several say the same, and in a
// card of its own only when the worktree is not drawn or the build failed.
// The row of a PM session's worker is SessionsRail.pm.test.tsx's.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { ProjectCard } from './ProjectCard';
import type { RailProject, RailSession } from '../model/types';
import type { ProjectWorktreeRows } from '../lib/groups';
import { warningKey, type WorktreeJob, type WorktreeWarning } from '../../../shared/projects';
import { GROUP_PALETTE } from '../../../shared/group-palette';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const ENV: WorktreeWarning = { code: 'copy-missing', entry: '.claude/.env' };
const OFFLINE: WorktreeWarning = { code: 'fetch-failed', entry: 'origin/main', detail: 'Could not resolve host' };
const ENV_WORDS = 'Not copied: .claude/.env is not in the main folder';

const wt = (n: number) => ({ path: `/wt/${n}`, primary: false, branch: `feature/${n}`, head: 'b', detached: false });
const project: RailProject = {
  id: 'p1',
  name: 'App',
  color: GROUP_PALETTE[0],
  commonDir: '/r/.git',
  primaryPath: '/r',
  hiddenWorktrees: ['/wt/9'],
  worktrees: [{ path: '/r', primary: true, branch: 'main', head: 'a', detached: false }, wt(1), wt(2), wt(9)],
};
const sections: Array<ProjectWorktreeRows<RailSession>> = project
  .worktrees!.filter((w) => w.path !== '/wt/9')
  .map((w) => ({ path: w.path, bucket: `wt:${w.path}`, info: w, members: [] }));
const job = (n: number, warnings: WorktreeWarning[], over: Partial<WorktreeJob> = {}): WorktreeJob => ({
  id: `j${n}`,
  projectId: 'p1',
  branch: `feature/${n}`,
  path: `/wt/${n}`,
  title: `T${n}`,
  phase: 'noted',
  warnings,
  ...over,
});

let root: Root;
let dismissed: Array<[string, string[] | undefined]>;
let toggled: string[];

async function mount(jobs: WorktreeJob[], over: { project?: RailProject; sections?: typeof sections; folded?: boolean } = {}): Promise<void> {
  await act(async () => {
    root.render(
      <ProjectCard
        project={over.project ?? project}
        sections={over.sections ?? sections}
        renderRows={() => []}
        collapsed={false}
        onToggle={() => toggled.push('card')}
        onToggleSection={(p) => toggled.push(p)}
        sectionFolded={() => !!over.folded}
        onMoveWorktrees={() => {}}
        needing={new Set()}
        palette={GROUP_PALETTE}
        onNewSessionIn={() => {}}
        onRename={() => {}}
        onRecolor={() => {}}
        onSetHidden={() => {}}
        onRemove={() => {}}
        jobs={jobs}
        onDismissJob={(id, notes) => dismissed.push([id, notes])}
      />
    );
  });
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string, within: ParentNode = document): T | null =>
  within.querySelector<T>(sel);
const cards = (): Array<string | undefined> =>
  [...document.querySelectorAll<HTMLElement>('[data-worktree-job]')].map((e) => e.dataset.worktreeJob);
const badges = (): number => document.querySelectorAll('[data-worktree-notes]').length;
const onBox = (n: number): HTMLElement | null => $(`[data-project-worktree="/wt/${n}"] [data-worktree-notes]`);
const onHeader = (): HTMLElement | null => $('[data-project-header] [data-worktree-notes]');
const panel = (): HTMLElement | null => $('[data-worktree-notes-panel]');
const click = (el: HTMLElement | null): Promise<void> => act(async () => el!.click());

beforeAll(async () => {
  await initI18nForTests();
});
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  root = createRoot(document.body.appendChild(document.createElement('div')));
  dismissed = [];
  toggled = [];
});
afterEach(async () => {
  await act(async () => root.unmount());
});

describe('ProjectCard: the notes of a new worktree (issue 2175)', () => {
  it('sit on the worktree’s own box, with no card, and the text is in the tooltip and the spoken name', async () => {
    await mount([job(1, [ENV, OFFLINE])]);
    expect(cards()).toEqual([]);
    expect(badges()).toBe(1);
    const b = onBox(1)!;
    expect(b.tagName).toBe('BUTTON');
    expect(b.title.split('\n')).toEqual([
      ENV_WORDS,
      "Couldn't fetch origin/main: started from the copy already on this computer",
      'Could not resolve host',
    ]);
    expect(b.getAttribute('aria-label')).toContain('Notes on feature/1');
    expect(b.getAttribute('aria-label')).toContain(ENV_WORDS);
  });

  it('open in a panel with the keyboard on Dismiss, without folding the box; Escape and Tab go back to the button', async () => {
    await mount([job(1, [OFFLINE])]);
    await click(onBox(1));
    expect(toggled).toEqual([]);
    expect(panel()?.textContent).toContain('Could not resolve host');
    expect(onBox(1)!.getAttribute('aria-controls')).toBe(panel()!.id);
    expect(panel()!.getAttribute('aria-label')).toBe('Notes on feature/1');
    expect((document.activeElement as HTMLElement).hasAttribute('data-worktree-notes-dismiss')).toBe(true);
    for (const key of ['Escape', 'Tab']) {
      await act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(onBox(1));
      await click(onBox(1));
      expect(panel()).not.toBeNull();
    }
    // and a second press on the button closes it
    await click(onBox(1));
    expect(panel()).toBeNull();
    expect(dismissed).toEqual([]);
  });

  it('the same warning on two worktrees is one button on the header, naming both; Dismiss clears it on both and leaves the rest', async () => {
    const jobs = [job(1, [ENV]), job(2, [ENV, OFFLINE])];
    await mount(jobs);
    expect(cards()).toEqual([]);
    expect(onBox(1)).toBeNull();
    expect(onBox(2)?.title).not.toContain(ENV_WORDS);
    expect(onHeader()?.title.split('\n')).toEqual([ENV_WORDS, 'In feature/1, feature/2']);

    await click(onHeader());
    expect(toggled).toEqual([]);
    expect(panel()?.querySelectorAll('[data-worktree-note]')).toHaveLength(1);
    await click($('[data-worktree-notes-dismiss]'));
    expect(dismissed).toEqual([
      ['j1', [warningKey(ENV)]],
      ['j2', [warningKey(ENV)]],
    ]);
    expect(panel()).toBeNull();
    // the button is about to go: the keyboard is not left nowhere
    expect((document.activeElement as HTMLElement).hasAttribute('data-project-menu')).toBe(true);
  });

  it('an open panel whose notes move to the header closes, and does not come back by itself', async () => {
    await mount([job(1, [ENV])]);
    await click(onBox(1));
    await mount([job(1, [ENV]), job(2, [ENV])]);
    expect(panel()).toBeNull();
    await mount([job(1, [ENV])]);
    expect(onBox(1)).not.toBeNull();
    expect(panel()).toBeNull();
  });

  it('and it leaves the keyboard somewhere: on the button its notes are behind now', async () => {
    await mount([job(1, [ENV])]);
    await click(onBox(1));
    await mount([job(1, [ENV]), job(2, [ENV])]);
    expect(document.activeElement).toBe(onHeader());
  });

  it('a button redrawn while its panel is open gets the keyboard back, and Dismiss still finds the ⋯ beside it', async () => {
    // a box that moves in the list is a new element
    const moved = (n: number) => sections.map((s) => ({ ...s, bucket: `${s.bucket}#${n}` }));
    await mount([job(1, [ENV])]);
    const before = onBox(1);
    await click(before);
    await mount([job(1, [ENV])], { sections: moved(1) });
    expect(onBox(1)).not.toBe(before);
    expect(panel()).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(onBox(1));

    await click(onBox(1));
    await mount([job(1, [ENV])], { sections: moved(2) });
    await click($('[data-worktree-notes-dismiss]'));
    expect(document.activeElement).toBe($('[data-project-worktree="/wt/1"] [data-worktree-menu]'));
  });

  it('have a line of their own in the box’s header, folded and open; a press beside the button does nothing to the box', async () => {
    for (const isFolded of [false, true]) {
      toggled = [];
      await mount([job(1, [ENV])], { folded: isFolded });
      const line = $('[data-project-worktree="/wt/1"] [data-worktree-head] > [data-worktree-notes-line]')!;
      expect(line.contains(onBox(1))).toBe(true);
      expect($('[data-worktree-menu]', line)).toBeNull();
      await click(line);
      expect(toggled).toEqual([]);
      // the box itself still drags by its header; this line does not start one
      expect(line.parentElement!.draggable).toBe(true);
      const drag = new Event('dragstart', { bubbles: true, cancelable: true });
      await act(async () => void onBox(1)!.dispatchEvent(drag));
      expect(drag.defaultPrevented).toBe(true);
      await click(line.parentElement);
      expect(toggled).toEqual(['/wt/1']);
    }
    // a box with nothing to say has no such line
    expect($('[data-project-worktree="/wt/2"] [data-worktree-notes-line]')).toBeNull();
  });

  it('a right-click on the button closes the panel, so the menu it opens stands alone; a left press leaves it to the click', async () => {
    await mount([job(1, [ENV])]);
    await click(onBox(1));
    const press = (button: number): Promise<void> =>
      act(async () => void onBox(1)!.dispatchEvent(new MouseEvent('pointerdown', { button, bubbles: true })));
    await press(0);
    expect(panel()).not.toBeNull();
    await press(2);
    await act(async () => void onBox(1)!.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true })));
    expect(panel()).toBeNull();
    expect($('[data-group-menu-item]')).not.toBeNull();
  });

  it('the header names the branch a worktree is on now, as its box does', async () => {
    const renamed = project.worktrees!.map((w) => (w.path === '/wt/2' ? { ...w, branch: 'feature/new-name' } : w));
    await mount([job(1, [ENV]), job(2, [ENV])], { project: { ...project, worktrees: renamed } });
    expect(onHeader()?.title).toContain('In feature/1, feature/new-name');
  });

  it('a worktree that is not drawn keeps its card, and Dismiss there is for its own notes only', async () => {
    await mount([job(1, [ENV]), job(9, [ENV, OFFLINE])]);
    expect(cards()).toEqual(['noted']);
    const said = [...document.querySelectorAll('[data-worktree-job-warning]')].map((e) => e.textContent);
    expect(said).toEqual(["Couldn't fetch origin/main: started from the copy already on this computer"]);
    await click($('[data-worktree-job-dismiss]'));
    expect(dismissed).toEqual([['j9', [warningKey(OFFLINE)]]]);
  });

  it('a failed build and a failed setup keep their card, also in a worktree that is drawn', async () => {
    await mount([
      job(1, [ENV], { phase: 'setup-failed', detail: 'exit 1' }),
      job(2, [ENV], { phase: 'failed', detail: 'no' }),
    ]);
    expect(cards()).toEqual(['setup-failed', 'failed']);
    expect(badges()).toBe(0);
    expect(document.querySelectorAll('[data-worktree-job-warning]')).toHaveLength(2);
    await click($('[data-worktree-job-dismiss]'));
    expect(dismissed).toEqual([['j1', undefined]]);
  });
});

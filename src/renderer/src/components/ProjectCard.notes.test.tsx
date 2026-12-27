// @vitest-environment jsdom
// What was skipped when a worktree was made, on the project's row (issue 2175):
// behind one button, each note with the worktrees it is about, and in a card of
// its own only when git does not list the worktree or the build failed.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { ProjectCard } from './ProjectCard';
import type { RailProject } from '../model/types';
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

async function mount(jobs: WorktreeJob[], over: { project?: RailProject; projectFolded?: boolean } = {}): Promise<void> {
  await act(async () => {
    root.render(
      <ProjectCard
        project={over.project ?? project}
        collapsed={over.projectFolded ?? false}
        onToggle={() => toggled.push('card')}
        palette={GROUP_PALETTE}
        onRename={() => {}}
        onRecolor={() => {}}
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
const button = (): HTMLElement | null => $('[data-project-header] [data-worktree-notes]');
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
  it('are behind one button on the project’s row, with no card, and the text is in the tooltip and the spoken name', async () => {
    await mount([job(1, [ENV, OFFLINE])]);
    expect(cards()).toEqual([]);
    expect(badges()).toBe(1);
    const b = button()!;
    expect(b.tagName).toBe('BUTTON');
    // each note says which worktree it is about: nothing else on the row does (issue 2257)
    expect(b.title.split('\n')).toEqual([
      ENV_WORDS,
      'In feature/1',
      "Couldn't fetch origin/main: started from the copy already on this computer",
      'Could not resolve host',
      'In feature/1',
    ]);
    expect(b.getAttribute('aria-label')).toContain('Notes on the new worktrees of App');
    expect(b.getAttribute('aria-label')).toContain(ENV_WORDS);
  });

  it('open in a panel with the keyboard on Dismiss, without folding the project; Escape and Tab go back to the button', async () => {
    await mount([job(1, [OFFLINE])]);
    await click(button());
    expect(toggled).toEqual([]);
    expect(panel()?.textContent).toContain('Could not resolve host');
    expect(button()!.getAttribute('aria-controls')).toBe(panel()!.id);
    expect(panel()!.getAttribute('aria-label')).toBe('Notes on the new worktrees of App');
    expect((document.activeElement as HTMLElement).hasAttribute('data-worktree-notes-dismiss')).toBe(true);
    for (const key of ['Escape', 'Tab']) {
      await act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(button());
      await click(button());
      expect(panel()).not.toBeNull();
    }
    // and a second press on the button closes it
    await click(button());
    expect(panel()).toBeNull();
    expect(dismissed).toEqual([]);
  });

  it('the same warning on two worktrees is said once, naming both; Dismiss clears all of them on both', async () => {
    await mount([job(1, [ENV]), job(2, [ENV, OFFLINE])]);
    expect(badges()).toBe(1);
    expect(button()?.title.split('\n').slice(0, 2)).toEqual([ENV_WORDS, 'In feature/1, feature/2']);
    await click(button());
    expect(panel()?.querySelectorAll('[data-worktree-note]')).toHaveLength(2);
    await click($('[data-worktree-notes-dismiss]'));
    expect(toggled).toEqual([]);
    expect(dismissed).toEqual([
      ['j1', [warningKey(ENV)]],
      ['j2', [warningKey(ENV), warningKey(OFFLINE)]],
    ]);
    expect(panel()).toBeNull();
    // the button is about to go: the keyboard is not left nowhere
    expect((document.activeElement as HTMLElement).hasAttribute('data-project-menu')).toBe(true);
  });

  it('a panel whose notes went by themselves closes, leaves the keyboard on the menu, and does not come back', async () => {
    await mount([job(1, [ENV])]);
    await click(button());
    await mount([]);
    expect(panel()).toBeNull();
    expect((document.activeElement as HTMLElement).hasAttribute('data-project-menu')).toBe(true);
    await mount([job(1, [ENV])]);
    expect(button()).not.toBeNull();
    expect(panel()).toBeNull();
  });

  it('are on the row with the project folded too', async () => {
    await mount([job(1, [ENV])], { projectFolded: true });
    expect(button()?.title.split('\n')).toEqual([ENV_WORDS, 'In feature/1']);
    await click(button());
    expect(toggled).toEqual([]);
    expect(panel()).not.toBeNull();
  });

  it('a right-click on the button closes the panel, so the menu it opens stands alone; a left press leaves it to the click', async () => {
    await mount([job(1, [ENV])]);
    await click(button());
    const press = (n: number): Promise<void> =>
      act(async () => void button()!.dispatchEvent(new MouseEvent('pointerdown', { button: n, bubbles: true })));
    await press(0);
    expect(panel()).not.toBeNull();
    await press(2);
    await act(async () => void button()!.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true })));
    expect(panel()).toBeNull();
    expect($('[data-group-menu-item]')).not.toBeNull();
  });

  it('names the branch a worktree is on now, not the one it was made with', async () => {
    const renamed = project.worktrees!.map((w) => (w.path === '/wt/2' ? { ...w, branch: 'feature/new-name' } : w));
    await mount([job(1, [ENV]), job(2, [ENV])], { project: { ...project, worktrees: renamed } });
    expect(button()?.title).toContain('In feature/1, feature/new-name');
  });

  it('a hidden worktree’s notes are here too, and one git does not list keeps a card with what it says', async () => {
    await mount([job(9, [ENV]), job(7, [OFFLINE])]);
    expect(button()?.title.split('\n')).toEqual([ENV_WORDS, 'In feature/9']);
    expect(cards()).toEqual(['noted']);
    const said = [...document.querySelectorAll('[data-worktree-job-warning]')].map((e) => e.textContent);
    expect(said).toEqual(["Couldn't fetch origin/main: started from the copy already on this computer"]);
    await click($('[data-worktree-job-dismiss]'));
    expect(dismissed.map(([id]) => id)).toEqual(['j7']);
  });

  it('a failed build and a failed setup keep their card, also in a worktree git lists', async () => {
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

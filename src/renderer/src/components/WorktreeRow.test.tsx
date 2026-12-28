// @vitest-environment jsdom
// What can be done with a worktree (issue 2257): its row in the Manage worktrees window,
// and the same row in an item's details. The finishing half of its ⋯ menu
// (#1638): "Update from main" with the behind count, Push & open pull request…
// while the repo has a remote, Merge into main locally only when it has none,
// and Remove worktree… never on the main folder. And the numbers beside it.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, useState } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { ProjectDialogFrame } from './ProjectDialogFrame';
import { WorktreesDialog } from './WorktreesDialog';
import type { RailProject } from '../model/types';
import { setWorktreeActions, setWorktreeFacts } from '../lib/worktree-facts';
import { sessionStore } from '../store/session-store';
import { pathKey, type ProjectStats, type WorktreeInfo } from '../../../shared/projects';
import { GROUP_PALETTE } from '../../../shared/group-palette';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;

const project: RailProject = {
  id: 'p1',
  name: 'App',
  color: GROUP_PALETTE[0],
  commonDir: '/r/.git',
  primaryPath: '/r',
  hiddenWorktrees: [],
  worktrees: [
    { path: '/r', primary: true, branch: 'main', head: 'a', detached: false },
    { path: '/wt/fix', primary: false, branch: 'fix/1634', head: 'b', detached: false },
  ],
};

const worktrees: WorktreeInfo[] = project.worktrees!;

const stats = (hasRemote: boolean): ProjectStats => ({
  projectId: 'p1',
  hasRemote,
  base: 'origin/main',
  worktrees: [
    { path: '/r', base: 'origin/main', ahead: 0, behind: 0, added: 0, removed: 0 },
    { path: '/wt/fix', base: 'origin/main', ahead: 2, behind: 3, added: 120, removed: 8 },
  ],
});

async function mount(
  s: ProjectStats | null,
  calls: string[],
  over: { project?: RailProject; worktrees?: WorktreeInfo[]; removing?: ReadonlySet<string> } = {}
): Promise<void> {
  const say = (what: string) => (_project: string, folder: string) => void calls.push(`${what}:${folder}`);
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  setWorktreeFacts({ stats: new Map(s ? [['p1', s]] : []), prs: new Map(), removing: over.removing ?? new Set() });
  setWorktreeActions({
    newSession: (f) => void calls.push(`session:${f}`),
    openInEditor: say('editor'),
    setHidden: (_id, hidden) => void calls.push(`hidden:${hidden.join()}`),
    update: say('update'),
    openPr: say('pr'),
    mergeLocal: say('merge'),
    remove: say('remove'),
  });
  await act(async () => {
    root!.render(
      <WorktreesDialog
        project={{ ...(over.project ?? project), ...(over.worktrees ? { worktrees: over.worktrees } : {}) }}
        onNewWorktree={() => calls.push('new')}
        onShowHidden={() => calls.push('show hidden')}
        onClose={() => calls.push('close')}
      />
    );
  });
}

async function openMenu(folder: string): Promise<Map<string, HTMLButtonElement>> {
  const btn = document.querySelector<HTMLButtonElement>(`[data-worktree="${folder}"] [data-worktree-menu]`)!;
  await act(async () => {
    btn.click();
  });
  return new Map(
    [...document.querySelectorAll<HTMLButtonElement>('[data-group-menu-item]')].map((b) => [b.dataset.groupMenuItem!, b])
  );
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
  setWorktreeActions({});
  setWorktreeFacts({ stats: new Map(), prs: new Map(), removing: new Set() });
  sessionStore.setSessions([]);
});

describe('the Manage worktrees window (issue 2257)', () => {
  const rows = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-worktree]')].map((e) => e.dataset.worktree!);

  it('has every worktree with its branch and its folder, says which is the main folder and which was made elsewhere, in words', async () => {
    await mount(null, [], { project: { ...project, made: ['/wt/mine'], worktrees: [...worktrees, { path: '/wt/mine', primary: false, branch: 'mine', head: 'c', detached: false }] } });
    expect(rows()).toEqual(['/r', '/wt/fix', '/wt/mine']);
    const says = (path: string, what: string): string | undefined =>
      document.querySelector(`[data-worktree="${path}"] ${what}`)?.textContent;
    expect(says('/wt/fix', '[data-worktree-branch]')).toBe('fix/1634');
    expect(says('/wt/fix', '[data-worktree-path]')).toBe('/wt/fix');
    expect(says('/r', '[data-worktree-primary]')).toBe('The main folder');
    expect(says('/wt/fix', '[data-worktree-found]')).toBe('Made outside Switchboard');
    expect(says('/wt/mine', '[data-worktree-found]')).toBeUndefined();
    expect(document.body.textContent).not.toMatch(/PRIMARY|FOUND/);
  });

  it('a hidden one is left out, and can be shown again; a bare repository is no worktree', async () => {
    const calls: string[] = [];
    await mount(null, calls, {
      project: {
        ...project,
        hiddenWorktrees: ['/wt/fix'],
        worktrees: [...worktrees, { path: '/r.git', primary: false, branch: null, head: 'c', detached: false, bare: true }],
      },
    });
    expect(rows()).toEqual(['/r']);
    const show = document.querySelector<HTMLButtonElement>('[data-worktrees-show-hidden]')!;
    expect(show.textContent).toContain('1');
    await act(async () => show.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-worktrees-new]')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-worktrees-close]')!.click());
    expect(calls).toEqual(['show hidden', 'new', 'close']);
  });

  it('says so when git could not be read, and still offers a new one', async () => {
    await mount(null, [], { project: { ...project, worktrees: null } });
    expect(rows()).toEqual([]);
    expect(document.querySelector('[role="alert"]')!.textContent).not.toBe('');
    expect(document.querySelector('[data-worktrees-new]')).not.toBeNull();
  });
});

describe('a worktree’s menu (issue 2257)', () => {
  it('starts a session in it, opens it in the editor, and hides it; the main folder cannot be hidden', async () => {
    const calls: string[] = [];
    await mount(null, calls);
    for (const id of ['new-session', 'open-editor', 'hide']) {
      const items = await openMenu('/wt/fix');
      await act(async () => items.get(id)!.click());
    }
    expect(calls).toEqual(['session:/wt/fix', 'editor:/wt/fix', 'hidden:/wt/fix']);
    expect((await openMenu('/r')).get('hide')!.getAttribute('aria-disabled')).toBe('true');
  });

  it('a right-click opens it too, and Escape closes the menu and not the window', async () => {
    const calls: string[] = [];
    await mount(null, calls);
    const row = document.querySelector<HTMLElement>('[data-worktree="/wt/fix"]')!;
    await act(async () => void row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })));
    const menu = document.querySelector<HTMLElement>('[data-testid="worktree-menu"]')!;
    expect(menu.closest('[role="dialog"]')).not.toBeNull();
    await act(async () => void menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(document.querySelector('[data-testid="worktree-menu"]')).toBeNull();
    expect(document.activeElement).toBe(row.querySelector('[data-worktree-menu]'));
    expect(calls).toEqual([]);
  });

  it('what an older main cannot do is not offered', async () => {
    await mount(stats(true), []);
    setWorktreeActions({});
    expect([...(await openMenu('/wt/fix')).keys()]).toEqual(['open-editor']);
  });
});

// Hide, and Remove… with its dialog cancelled or accepted, left the keyboard on
// the page behind the window, where Escape does not close it (review of issue 2257)
describe('the keyboard after a choice from the menu (issue 2257)', () => {
  const three: WorktreeInfo[] = [...worktrees, { path: '/wt/two', primary: false, branch: 'two', head: 'c', detached: false }];
  let closed = 0;
  /** the window over a project that really hides, and really opens the dialog for Remove… */
  function Window(props: { all: WorktreeInfo[] }): React.JSX.Element {
    const [all, setAll] = useState(props.all);
    const [hidden, setHidden] = useState<string[]>([]);
    const [removing, setRemoving] = useState<string | null>(null);
    setWorktreeActions({ setHidden: (_id, paths) => setHidden(paths), remove: (_id, folder) => setRemoving(folder) });
    return (
      <>
        <WorktreesDialog
          project={{ ...project, worktrees: all, hiddenWorktrees: hidden }}
          onNewWorktree={() => undefined}
          onShowHidden={() => undefined}
          onClose={() => closed++}
        />
        {removing && (
          <ProjectDialogFrame
            testId="sure"
            title="Sure?"
            onCancel={() => setRemoving(null)}
            buttons={
              <button
                type="button"
                data-autofocus
                data-sure
                onClick={() => {
                  setRemoving(null);
                  setTimeout(() => setAll(all.filter((w) => w.path !== removing)));
                }}
              >
                {removing}
              </button>
            }
          >
            {removing}
          </ProjectDialogFrame>
        )}
      </>
    );
  }
  const show = async (all = three): Promise<void> => {
    closed = 0;
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    setWorktreeFacts({ stats: new Map(), prs: new Map(), removing: new Set() });
    await act(async () => root!.render(<Window all={all} />));
  };
  const choose = async (folder: string, id: string): Promise<void> => {
    const items = await openMenu(folder);
    await act(async () => items.get(id)!.click());
  };
  const menuOf = (folder: string): Element | null => document.querySelector(`[data-worktree="${folder}"] [data-worktree-menu]`);
  const escape = (): Promise<void> =>
    act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40)); // the frame gives focus back in the next frame
    });

  it.each([
    ['/wt/fix', '/wt/two'],
    ['/wt/two', '/wt/fix'],
  ])('Hide %s: it is on the row that took its place (%s), and Escape closes the window', async (gone, next) => {
    await show();
    await choose(gone, 'hide');
    expect(document.querySelector(`[data-worktree="${gone}"]`)).toBeNull();
    expect(document.activeElement).toBe(menuOf(next));
    await escape();
    expect(closed).toBe(1);
  });

  it('Remove… and Cancel: it is on the button it came from, and Escape closes the window', async () => {
    await show();
    await choose('/wt/fix', 'remove-worktree');
    expect(document.activeElement).toBe(document.querySelector('[data-sure]'));
    await escape();
    expect(document.querySelector('[data-testid="sure"]')).toBeNull();
    expect(closed).toBe(0);
    expect(document.activeElement).toBe(menuOf('/wt/fix'));
    await escape();
    expect(closed).toBe(1);
  });

  it('Remove… and yes: it is in the window while it goes, and on the next row when it is gone', async () => {
    await show();
    await choose('/wt/fix', 'remove-worktree');
    await act(async () => document.querySelector<HTMLButtonElement>('[data-sure]')!.click());
    await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    expect(document.querySelector('[data-worktree="/wt/fix"]')).toBeNull();
    expect(document.activeElement).toBe(menuOf('/wt/two'));
    await escape();
    expect(closed).toBe(1);
  });
});

describe('finishing a worktree', () => {
  it('shows ↑ahead ↓behind and +/− lines beside a worktree, and nothing for one with none', async () => {
    await mount(stats(true), []);
    const fix = document.querySelector('[data-worktree="/wt/fix"]')!;
    expect(fix.querySelector('[data-worktree-ahead-behind]')?.textContent).toBe('↑2 ↓3');
    expect(fix.querySelector('[data-worktree-lines]')?.textContent).toBe('+120 −8');
    expect(document.querySelector('[data-worktree="/r"] [data-worktree-numbers]')).toBeNull();
  });

  it.each([true, false])('says that a worktree is being removed, and offers nothing meanwhile (half-removed: %s; issue 2184)', async (half) => {
    const going = worktrees.map((w) => (half && !w.primary ? { ...w, prunable: true, halfRemoved: true } : w));
    await mount(stats(true), [], { worktrees: going, removing: new Set([pathKey('/wt/fix')]) });
    const box = document.querySelector('[data-worktree="/wt/fix"]')!;
    expect(box.querySelector('[data-worktree-removing]')?.textContent).toBe('Removing this worktree…');
    expect(document.querySelectorAll('[data-worktree-removing]')).toHaveLength(1);
    expect(document.querySelector('[data-worktree-half]')).toBeNull();
    expect(box.textContent).not.toContain('No sessions');
    const items = await openMenu('/wt/fix');
    for (const id of ['update', 'pr', 'remove-worktree', 'new-session']) {
      expect([id, items.get(id)?.getAttribute('aria-disabled')]).toEqual([id, 'true']);
    }
  });

  it('says that a removal stopped half way, instead of "no sessions yet", and Remove is there (issue 2184)', async () => {
    const calls: string[] = [];
    const half = worktrees.map((w) => (w.primary ? w : { ...w, prunable: true, halfRemoved: true }));
    await mount(null, calls, { worktrees: half });
    const lines = [...document.querySelectorAll('[data-worktree-half]')];
    expect(lines).toHaveLength(1);
    expect(lines[0].closest('[data-worktree]')?.getAttribute('data-worktree')).toBe('/wt/fix');
    expect(lines[0].textContent).toMatch(/stopped half way.*Remove worktree…/);
    expect(document.querySelector('[data-worktree="/wt/fix"]')?.textContent).not.toContain('No sessions here yet');
    const items = await openMenu('/wt/fix');
    // git, asked in that folder, would answer for whatever is around it
    expect([...items].filter(([, b]) => b.getAttribute('aria-disabled') !== 'true').map(([id]) => id)).toEqual(['hide', 'remove-worktree']);
    await act(async () => items.get('remove-worktree')!.click());
    expect(calls).toEqual(['remove:/wt/fix']);
  });

  it('with a remote: Update (with the behind count), Push & open pull request…, Remove; no local merge', async () => {
    const calls: string[] = [];
    await mount(stats(true), calls);
    const items = await openMenu('/wt/fix');
    expect(items.get('update')?.textContent).toContain('Update from main');
    expect(items.get('update')?.textContent).toContain('3 behind');
    expect(items.has('pr')).toBe(true);
    expect(items.has('merge-local')).toBe(false);
    await act(async () => {
      items.get('remove-worktree')!.click();
    });
    expect(calls).toEqual(['remove:/wt/fix']);
  });

  it('without a remote: Merge into main locally instead of a pull request', async () => {
    const calls: string[] = [];
    await mount(stats(false), calls);
    const items = await openMenu('/wt/fix');
    expect(items.has('pr')).toBe(false);
    await act(async () => {
      items.get('merge-local')!.click();
    });
    expect(calls).toEqual(['merge:/wt/fix']);
  });

  // issue 2355: an item of a PM that works on `release`
  const onRelease = (hasRemote: boolean, more: object = {}): ProjectStats => {
    const s = stats(hasRemote);
    return { ...s, worktrees: s.worktrees.map((w) => (w.path === '/wt/fix' ? { ...w, base: 'origin/release', into: 'release', ...more } : w)) };
  };

  it('work that belongs on the branch of its PM names that one, not main', async () => {
    await mount(onRelease(true), []);
    expect((await openMenu('/wt/fix')).get('update')?.textContent).toContain('Update from release');
    expect(document.querySelector('[data-worktree="/wt/fix"] .wt-line')?.innerHTML).toContain('not on release');
    // the main folder is the project's own
    document.body.innerHTML = '';
    await act(async () => root!.unmount());
    await mount(onRelease(false), []);
    expect((await openMenu('/wt/fix')).get('merge-local')?.textContent).toContain('Merge into release locally');
  });

  it('a local merge that cannot be done now is dimmed, and says why', async () => {
    const calls: string[] = [];
    await mount(onRelease(false, { mergeBlocked: 'target-dirty' }), calls);
    const item = (await openMenu('/wt/fix')).get('merge-local')!;
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.title).toContain('the folder that branch is in has changes');
    expect(item.title).toContain('release');
    await act(async () => item.click());
    expect(calls).toEqual([]);
  });

  it("before the numbers arrive, the menu names the project's own base, not main (#1709)", async () => {
    await mount(null, [], { project: { ...project, baseRef: 'origin/develop' } });
    const items = await openMenu('/wt/fix');
    expect(items.get('update')?.textContent).toContain('Update from develop');
  });

  it('the main folder on main cannot be updated from main, opened as a PR, or removed', async () => {
    await mount(stats(true), []);
    const items = await openMenu('/r');
    expect(items.get('update')?.getAttribute('aria-disabled')).toBe('true');
    expect(items.get('pr')?.getAttribute('aria-disabled')).toBe('true');
    expect(items.has('remove-worktree')).toBe(false);
  });
});

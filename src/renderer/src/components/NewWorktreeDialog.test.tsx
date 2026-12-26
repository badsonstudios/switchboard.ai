// @vitest-environment jsdom
// The new-worktree dialog (#1506, screen C): the branch follows "what's it
// for" until edited, an existing branch is checked out as it is (no base), a
// branch already checked out elsewhere cannot be picked, and Create sends one
// request with the project's setup only when it is ticked.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { NewWorktreeDialog, branchProblem } from './NewWorktreeDialog';
import type { RailProject } from '../model/types';
import type { NewWorktreeRequest, ProjectBranches } from '../../../shared/projects';
import { GROUP_PALETTE } from '../../../shared/group-palette';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const project = (over: Partial<RailProject> = {}): RailProject => ({
  id: 'p1',
  name: 'App',
  color: GROUP_PALETTE[0],
  commonDir: '/r/.git',
  primaryPath: '/r',
  hiddenWorktrees: [],
  worktrees: [
    { path: '/r', primary: true, branch: 'main', head: 'a', detached: false },
    { path: '/wt/busy', primary: false, branch: 'busy', head: 'b', detached: false },
  ],
  setupCommand: 'npm ci',
  ...over,
});

const BRANCHES: ProjectBranches = { local: ['main', 'busy', 'old'], remote: ['origin/main'], defaultBase: 'origin/main' };

async function mount(p: RailProject, sent: NewWorktreeRequest[], branches: ProjectBranches = BRANCHES): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <NewWorktreeDialog
        project={p}
        loadBranches={() => Promise.resolve(branches)}
        onCreate={(r) => sent.push(r)}
        onCancel={() => {}}
      />
    );
  });
}

const q = <T extends Element>(sel: string): T => document.querySelector<T>(sel)!;

/** React's own value setter, so its onChange fires */
async function type(el: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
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

describe('NewWorktreeDialog', () => {
  it('suggests the branch from what it is for, starts from the default base, and sends one request', async () => {
    const sent: NewWorktreeRequest[] = [];
    await mount(project(), sent);
    await type(q('[data-new-worktree-purpose]'), 'MCP keys: off the command line');
    expect(q<HTMLInputElement>('[data-new-worktree-branch]').value).toBe('mcp-keys-off-the-command-line');
    expect(q<HTMLInputElement>('[data-new-worktree-base]').value).toBe('origin/main');
    await act(async () => q<HTMLButtonElement>('[data-new-worktree-ok]').click());
    expect(sent).toEqual([
      {
        projectId: 'p1',
        branch: 'mcp-keys-off-the-command-line',
        newBranch: true,
        base: 'origin/main',
        title: 'MCP keys: off the command line',
        runSetup: true,
      },
    ]);
  });

  it('checks out an existing branch as it is, and can skip setup', async () => {
    const sent: NewWorktreeRequest[] = [];
    await mount(project(), sent);
    await type(q('[data-new-worktree-branch]'), 'old');
    expect(q<HTMLInputElement>('[data-new-worktree-base]').disabled).toBe(true);
    await act(async () => q<HTMLInputElement>('[data-new-worktree-setup]').click());
    await act(async () => q<HTMLButtonElement>('[data-new-worktree-ok]').click());
    expect(sent[0]).toMatchObject({ branch: 'old', newBranch: false, runSetup: false });
    expect(sent[0].base).toBeUndefined();
  });

  it('will not offer a branch another worktree has checked out', async () => {
    const sent: NewWorktreeRequest[] = [];
    await mount(project(), sent);
    await type(q('[data-new-worktree-branch]'), 'busy');
    expect(q<HTMLButtonElement>('[data-new-worktree-ok]').disabled).toBe(true);
    expect(q('[data-new-worktree-status]').textContent).toContain('already checked out');
  });

  it("preselects the project's own base as main found it (develop → origin/develop) (#1709)", async () => {
    const sent: NewWorktreeRequest[] = [];
    await mount(project({ baseRef: 'develop' }), sent, {
      local: ['main', 'develop'],
      remote: ['origin/main', 'origin/develop'],
      defaultBase: 'origin/main',
      projectBase: 'origin/develop',
    });
    expect(q<HTMLInputElement>('[data-new-worktree-base]').value).toBe('origin/develop');
    expect(document.querySelector('[data-new-worktree-base-gone]')).toBeNull();
    // still a one-off choice: another base can be picked
    await type(q('[data-new-worktree-purpose]'), 'hotfix');
    await type(q('[data-new-worktree-base]'), 'origin/main');
    await act(async () => q<HTMLButtonElement>('[data-new-worktree-ok]').click());
    expect(sent[0]).toMatchObject({ branch: 'hotfix', base: 'origin/main' });
  });

  it('a base setting that names nothing any more says so and uses the default (#1709)', async () => {
    await mount(project({ baseRef: 'deleted-long-ago' }), [], { ...BRANCHES, projectBase: null });
    expect(q<HTMLInputElement>('[data-new-worktree-base]').value).toBe('origin/main');
    const note = q('[data-new-worktree-base-gone]').textContent ?? '';
    expect(note).toContain('deleted-long-ago');
    expect(note).toContain('origin/main');
  });

  it('with no project it asks, and nothing can be made before one is picked (issue 2237)', async () => {
    const sent: NewWorktreeRequest[] = [];
    const read: string[] = [];
    const web = project({ id: 'p2', name: 'Web', commonDir: '/w/.git', primaryPath: '/w', worktrees: null });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <NewWorktreeDialog
          projects={[project(), web]}
          loadBranches={(id) => {
            read.push(id);
            return Promise.resolve(id === 'p2' ? { local: ['trunk'], remote: ['origin/trunk'], defaultBase: 'origin/trunk' } : BRANCHES);
          }}
          onCreate={(r) => sent.push(r)}
          onCancel={() => {}}
        />
      );
    });
    const box = q<HTMLSelectElement>('[data-new-worktree-project]');
    const ok = q<HTMLButtonElement>('[data-new-worktree-ok]');
    const pick = (id: string): Promise<void> =>
      act(async () => {
        box.value = id;
        box.dispatchEvent(new Event('change', { bubbles: true }));
      });
    expect(box.selectedOptions[0].textContent).toBe('Pick a project');
    expect(document.activeElement).toBe(box);
    await type(q('[data-new-worktree-purpose]'), 'hotfix');
    expect(ok.disabled).toBe(true);
    // Ctrl+Enter is the button's other half
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    });
    expect(sent).toEqual([]);
    expect(read).toEqual([]);

    await pick('p1');
    expect(q<HTMLInputElement>('[data-new-worktree-base]').value).toBe('origin/main');
    expect(q('[data-new-worktree-path]').textContent).toBe('/r');
    await act(async () => q<HTMLInputElement>('[data-new-worktree-setup]').click());
    // picked wrong: the words stay, and what was read or ticked for the first project goes
    await pick('p2');
    expect(read).toEqual(['p1', 'p2']);
    expect(q('[role="dialog"]').getAttribute('aria-label')).toBe('New worktree in Web');
    expect(q('[data-new-worktree-path]').textContent).toBe('/w');
    await act(async () => ok.click());
    expect(sent).toEqual([
      { projectId: 'p2', branch: 'hotfix', newBranch: true, base: 'origin/trunk', title: 'hotfix', runSetup: true },
    ]);
  });

  it('with a project it does not ask', async () => {
    await mount(project(), []);
    expect(document.querySelector('[data-new-worktree-project]')).toBeNull();
    expect(document.activeElement).toBe(q('[data-new-worktree-purpose]'));
  });

  it('has no setup box when the project has no setup command', async () => {
    await mount(project({ setupCommand: undefined }), []);
    expect(document.querySelector('[data-new-worktree-setup]')).toBeNull();
  });
});

describe('branchProblem', () => {
  it('keeps the rules main keeps', () => {
    expect(branchProblem('feat/x')).toBeNull();
    expect(branchProblem('')).toBe('empty');
    expect(branchProblem('-x')).toBe('chars');
    expect(branchProblem('a..b')).toBe('chars');
    expect(branchProblem('a b')).toBe('chars');
    expect(branchProblem('a.lock')).toBe('chars');
  });
});

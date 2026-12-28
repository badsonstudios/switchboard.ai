// @vitest-environment jsdom
// A worktree being built, on its project's row: its line, its notes and what can
// be done when it failed. And the row's one entry for the project's settings.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { ProjectCard } from './ProjectCard';
import type { RailProject } from '../model/types';
import type { WorktreeJob } from '../../../shared/projects';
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
  worktrees: [{ path: '/r', primary: true, branch: 'main', head: 'a', detached: false }],
};

async function mount(calls: string[], over: { jobs?: WorktreeJob[] } = {}): Promise<void> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <ProjectCard
        project={project}
        collapsed={false}
        onToggle={() => {}}
        palette={GROUP_PALETTE}
        onRename={() => {}}
        onRecolor={() => {}}
        onRemove={() => {}}
        jobs={over.jobs ?? []}
        onDismissJob={(id) => calls.push(`dismiss:${id}`)}
        onStartJob={(id) => calls.push(`start:${id}`)}
        onDiscardJob={(id) => calls.push(`discard:${id}`)}
        onSettings={() => calls.push('settings')}
      />
    );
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

describe('ProjectCard: a worktree being built', () => {
  it('a build shows its fetch, and one that finished with notes stays until dismissed (#1709)', async () => {
    const job = (over: Partial<WorktreeJob>): WorktreeJob => ({
      id: 'j1',
      projectId: 'p1',
      branch: 'feat/dev',
      path: '/wt/feat-dev',
      title: 'dev',
      phase: 'creating',
      warnings: [],
      ...over,
    });
    const calls: string[] = [];
    await mount(calls, { jobs: [job({ phase: 'fetching', detail: 'origin/develop' })] });
    expect(document.querySelector('[data-worktree-job-words]')?.textContent).toBe('Fetching the latest origin/develop…');
    expect(document.querySelector('[data-worktree-job-dismiss]')).toBeNull();
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';

    await mount(calls, {
      jobs: [
        job({
          phase: 'noted',
          warnings: [{ code: 'fetch-failed', entry: 'origin/develop', detail: 'Could not resolve host: github.com' }],
        }),
      ],
    });
    expect(document.querySelector('[data-worktree-job-words]')?.textContent).toBe('Made, with notes:');
    const w = document.querySelector<HTMLElement>('[data-worktree-job-warning]')!;
    expect(w.textContent).toContain("Couldn't fetch origin/develop");
    expect(w.title).toBe('Could not resolve host: github.com');
    await act(async () => document.querySelector<HTMLButtonElement>('[data-worktree-job-dismiss]')!.click());
    expect(calls).toEqual(['dismiss:j1']);
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';

    // git dropped the worktree and its folder stayed (issue 2166): nothing to start in, nothing to discard again
    await mount(calls, { jobs: [job({ phase: 'failed', folderLeft: true, detail: '/wt/feat-dev still holds a.txt.' })] });
    expect(document.querySelector('[data-worktree-job-words]')?.textContent).toBe(
      "Git no longer has this worktree, but its folder couldn't be deleted. /wt/feat-dev still holds a.txt."
    );
    expect(document.querySelector('[data-worktree-job-dismiss]')).not.toBeNull();
    expect(document.querySelector('[data-worktree-job-discard]')).toBeNull();
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';

    // a discard that stopped half way (issue 2184): it can be discarded again, not started in
    await mount(calls, { jobs: [job({ phase: 'setup-failed', halfRemoved: true, detail: 'Still in it: a.txt.' })] });
    expect(document.querySelector('[data-worktree-job-words]')?.textContent).toBe(
      'Removing it stopped half way, and part of its folder is still there. Discard it again to delete the rest. Still in it: a.txt.'
    );
    expect(document.querySelector('[data-worktree-job-start]')).toBeNull();
    expect(document.querySelector('[data-worktree-job-discard]')).not.toBeNull();
  });

  it('one that is made for a PM speaks of the PM (issue 2355)', async () => {
    const made = (over: Partial<WorktreeJob>): WorktreeJob => ({
      id: 'j1', projectId: 'p1', branch: 'docs', path: '/wt/docs', title: 'Docs', phase: 'ready', warnings: [], for: 'pm', ...over,
    });
    const calls: string[] = [];
    await mount(calls, { jobs: [made({})] });
    expect(document.querySelector('[data-worktree-job-words]')?.textContent).toBe('Adding the PM…');
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    await mount(calls, { jobs: [made({ phase: 'setup-failed', detail: 'npm said no' })] });
    expect(document.querySelector('[data-worktree-job-dismiss]')?.textContent).toBe('Keep, no PM');
    const anyway = document.querySelector<HTMLButtonElement>('[data-worktree-job-start]')!;
    expect(anyway.textContent).toBe('Add the PM anyway');
    await act(async () => anyway.click());
    expect(calls).toEqual(['start:j1']);
  });

  it('the project’s own menu has one entry for its settings and its rules (issue 2248)', async () => {
    const calls: string[] = [];
    await mount(calls);
    await act(async () => document.querySelector<HTMLButtonElement>('[data-project-menu]')!.click());
    const rows = [...document.querySelectorAll<HTMLButtonElement>('[data-group-menu-item]')];
    expect(rows.filter((r) => /rules|settings/i.test(r.textContent ?? '')).map((r) => r.textContent)).toEqual(['Project settings…']);
    await act(async () => document.querySelector<HTMLButtonElement>('[data-group-menu-item="settings"]')!.click());
    expect(calls).toEqual(['settings']);
  });
});

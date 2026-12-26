// @vitest-environment jsdom
// The worktree ⋯ menu's finishing half (#1638, mockup screen D) and the
// numbers beside a worktree: "Update from main" with the behind count, Push &
// open pull request… while the repo has a remote, Merge into main locally only
// when it has none, and Remove worktree… never on the primary checkout.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { ProjectCard } from './ProjectCard';
import type { RailProject, RailSession } from '../model/types';
import type { ProjectWorktreeRows } from '../lib/groups';
import { ListLookContext, type ListLook } from '../lib/list-look';
import { pathKey, type ProjectStats, type WorktreeJob } from '../../../shared/projects';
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

const sections: Array<ProjectWorktreeRows<RailSession>> = project.worktrees!.map((w) => ({
  path: w.path,
  bucket: `wt:${w.path}`,
  info: w,
  members: [],
}));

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
  over: { project?: RailProject; jobs?: WorktreeJob[]; sections?: typeof sections; removing?: ReadonlySet<string>; look?: ListLook } = {}
): Promise<void> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <ListLookContext.Provider value={{ look: over.look ?? 'boxed', narrow: false }}>
      <ProjectCard
        project={over.project ?? project}
        sections={over.sections ?? sections}
        renderRows={() => []}
        collapsed={false}
        onToggle={() => {}}
        needing={new Set()}
        palette={GROUP_PALETTE}
        onNewSessionIn={() => {}}
        onRename={() => {}}
        onRecolor={() => {}}
        onSetHidden={() => {}}
        onRemove={() => {}}
        jobs={over.jobs ?? []}
        removing={over.removing}
        onDismissJob={(id) => calls.push(`dismiss:${id}`)}
        stats={s}
        onUpdateWorktree={(f) => calls.push(`update:${f}`)}
        onOpenPr={(f) => calls.push(`pr:${f}`)}
        onMergeLocal={(f) => calls.push(`merge:${f}`)}
        onRemoveWorktree={(f) => calls.push(`remove:${f}`)}
        onSettings={() => calls.push('settings')}
      />
      </ListLookContext.Provider>
    );
  });
}

async function openMenu(folder: string): Promise<Map<string, HTMLButtonElement>> {
  const btn = document.querySelector<HTMLButtonElement>(`[data-project-worktree="${folder}"] [data-worktree-menu]`)!;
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
});

describe('ProjectCard: finishing a worktree', () => {
  it('shows ↑ahead ↓behind and +/− lines beside a worktree, and nothing for one with none', async () => {
    await mount(stats(true), []);
    const fix = document.querySelector('[data-project-worktree="/wt/fix"]')!;
    expect(fix.querySelector('[data-worktree-ahead-behind]')?.textContent).toBe('↑2 ↓3');
    expect(fix.querySelector('[data-worktree-lines]')?.textContent).toBe('+120 −8');
    expect(document.querySelector('[data-project-worktree="/r"] [data-worktree-numbers]')).toBeNull();
  });

  it.each([true, false])('says that a worktree is being removed, and offers nothing meanwhile (half-removed: %s; issue 2184)', async (half) => {
    const going = sections.map((s) => (half && !s.info!.primary ? { ...s, info: { ...s.info!, prunable: true, halfRemoved: true } } : s));
    await mount(stats(true), [], { sections: going, removing: new Set([pathKey('/wt/fix')]) });
    const box = document.querySelector('[data-project-worktree="/wt/fix"]')!;
    expect(box.querySelector('[data-worktree-removing]')?.textContent).toBe('Removing this worktree…');
    expect(document.querySelectorAll('[data-worktree-removing]')).toHaveLength(1);
    expect(document.querySelector('[data-worktree-half]')).toBeNull();
    expect(box.textContent).not.toContain('No sessions');
    expect(box.querySelector<HTMLButtonElement>('[data-worktree-new-session]')!.disabled).toBe(true);
    const items = await openMenu('/wt/fix');
    for (const id of ['update', 'pr', 'remove-worktree', 'new-session']) {
      expect([id, items.get(id)?.getAttribute('aria-disabled')]).toEqual([id, 'true']);
    }
  });

  it.each(['tree', 'column'] as const)('says both in the %s look too, once each and as a line of the list (issue 2198)', async (look) => {
    const half = sections.map((s) => (s.info!.primary ? s : { ...s, info: { ...s.info!, prunable: true, halfRemoved: true } }));
    await mount(null, [], { sections: half, look });
    const says = (): string[] =>
      [...document.querySelectorAll('[data-project-worktree="/wt/fix"] [data-worktree-says]')].map((e) => e.textContent);
    expect(says()).toHaveLength(1);
    expect(says()[0]).toContain('stopped half way');
    await act(async () => root!.unmount());
    document.body.innerHTML = '';
    await mount(null, [], { sections: half, look, removing: new Set([pathKey('/wt/fix')]) });
    expect(says()).toEqual(['Removing this worktree…']);
  });

  it('says that a removal stopped half way, instead of "no sessions yet", and Remove is there (issue 2184)', async () => {
    const calls: string[] = [];
    const half = sections.map((s) => (s.info!.primary ? s : { ...s, info: { ...s.info!, prunable: true, halfRemoved: true } }));
    await mount(null, calls, { sections: half });
    const lines = [...document.querySelectorAll('[data-worktree-half]')];
    expect(lines).toHaveLength(1);
    expect(lines[0].closest('[data-project-worktree]')?.getAttribute('data-project-worktree')).toBe('/wt/fix');
    expect(lines[0].textContent).toMatch(/stopped half way.*Remove worktree…/);
    expect(document.querySelector('[data-project-worktree="/wt/fix"]')?.textContent).not.toContain('No sessions here yet');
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

  it("before the numbers arrive, the menu names the project's own base, not main (#1709)", async () => {
    await mount(null, [], { project: { ...project, baseRef: 'origin/develop' } });
    const items = await openMenu('/wt/fix');
    expect(items.get('update')?.textContent).toContain('Update from develop');
  });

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
    await mount(stats(true), calls, { jobs: [job({ phase: 'fetching', detail: 'origin/develop' })] });
    expect(document.querySelector('[data-worktree-job-words]')?.textContent).toBe('Fetching the latest origin/develop…');
    expect(document.querySelector('[data-worktree-job-dismiss]')).toBeNull();
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';

    await mount(stats(true), calls, {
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
    await mount(stats(true), calls, { jobs: [job({ phase: 'failed', folderLeft: true, detail: '/wt/feat-dev still holds a.txt.' })] });
    expect(document.querySelector('[data-worktree-job-words]')?.textContent).toBe(
      "Git no longer has this worktree, but its folder couldn't be deleted. /wt/feat-dev still holds a.txt."
    );
    expect(document.querySelector('[data-worktree-job-dismiss]')).not.toBeNull();
    expect(document.querySelector('[data-worktree-job-discard]')).toBeNull();
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';

    // a discard that stopped half way (issue 2184): it can be discarded again, not started in
    await mount(stats(true), calls, { jobs: [job({ phase: 'setup-failed', halfRemoved: true, detail: 'Still in it: a.txt.' })] });
    expect(document.querySelector('[data-worktree-job-words]')?.textContent).toBe(
      'Removing it stopped half way, and part of its folder is still there. Discard it again to delete the rest. Still in it: a.txt.'
    );
    expect(document.querySelector('[data-worktree-job-start]')).toBeNull();
    expect(document.querySelector('[data-worktree-job-discard]')).not.toBeNull();
  });

  it('the primary checkout on main cannot be updated from main, opened as a PR, or removed', async () => {
    await mount(stats(true), []);
    const items = await openMenu('/r');
    expect(items.get('update')?.getAttribute('aria-disabled')).toBe('true');
    expect(items.get('pr')?.getAttribute('aria-disabled')).toBe('true');
    expect(items.has('remove-worktree')).toBe(false);
  });
});

it('the project’s own menu has one entry for its settings and its rules (issue 2248)', async () => {
  const calls: string[] = [];
  await mount(null, calls);
  await act(async () => document.querySelector<HTMLButtonElement>('[data-project-menu]')!.click());
  const rows = [...document.querySelectorAll<HTMLButtonElement>('[data-group-menu-item]')];
  expect(rows.filter((r) => /rules|settings/i.test(r.textContent ?? '')).map((r) => r.textContent)).toEqual(['Project settings…']);
  await act(async () => document.querySelector<HTMLButtonElement>('[data-group-menu-item="settings"]')!.click());
  expect(calls).toEqual(['settings']);
});

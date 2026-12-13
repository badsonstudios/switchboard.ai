// @vitest-environment jsdom
// Moving a project's worktree sections (issue 1869): Move worktree up / down on
// a section's ⋯ menu, dimmed at the ends, absent on a section the app places;
// dragging a section's header onto another; and a section from another card is
// never taken.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { ProjectCard } from './ProjectCard';
import type { RailProject, RailSession } from '../model/types';
import type { ProjectWorktreeRows } from '../lib/groups';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { WORKTREE_DND_TYPE } from '../lib/rail-dnd';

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
    { path: '/wt/orch', primary: false, branch: 'orchestrate', head: 'b', detached: false },
    { path: '/wt/tickets', primary: false, branch: 'tickets', head: 'c', detached: false },
    { path: '/wt/worker', primary: false, branch: 'worker', head: 'd', detached: false },
  ],
};

const sectionsOf = (placed: string[] = []): Array<ProjectWorktreeRows<RailSession>> =>
  project.worktrees!.map((w) => ({
    path: w.path,
    bucket: `wt:${w.path}`,
    info: w,
    members: [],
    ...(placed.includes(w.path) ? { placed: true } : {}),
  }));

async function mount(
  saved: string[][],
  opts: { placed?: string[]; canMove?: boolean } = {}
): Promise<void> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <ProjectCard
        project={project}
        sections={sectionsOf(opts.placed)}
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
        jobs={[]}
        {...(opts.canMove === false ? {} : { onMoveWorktrees: (order: string[]) => saved.push(order) })}
      />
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

/** a DataTransfer stand-in: jsdom has none */
function transfer(): DataTransfer {
  const data = new Map<string, string>();
  return {
    get types() {
      return [...data.keys()];
    },
    setData: (k: string, v: string) => void data.set(k, v),
    getData: (k: string) => data.get(k) ?? '',
    effectAllowed: 'all',
    dropEffect: 'none',
  } as unknown as DataTransfer;
}

function fire(el: Element, type: string, dt: DataTransfer, clientY = 0): void {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { dataTransfer: dt, clientY });
  el.dispatchEvent(e);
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

describe('ProjectCard: moving worktree sections', () => {
  it('Move worktree up saves the whole order, the section one place higher', async () => {
    const saved: string[][] = [];
    await mount(saved);
    const items = await openMenu('/wt/tickets');
    expect(items.get('move-worktree-up')?.textContent).toBe('Move worktree up');
    await act(async () => {
      items.get('move-worktree-up')!.click();
    });
    expect(saved).toEqual([['/r', '/wt/tickets', '/wt/orch', '/wt/worker']]);
  });

  it('dims Move up on the first section and Move down on the last; the main folder moves like the rest', async () => {
    await mount([]);
    let items = await openMenu('/r');
    expect(items.get('move-worktree-up')?.getAttribute('aria-disabled')).toBe('true');
    expect(items.get('move-worktree-down')?.getAttribute('aria-disabled')).toBe('false');
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    await mount([]);
    items = await openMenu('/wt/worker');
    expect(items.get('move-worktree-down')?.getAttribute('aria-disabled')).toBe('true');
  });

  it('a section the app places has no move items and no drag; the others step over it', async () => {
    const saved: string[][] = [];
    await mount(saved, { placed: ['/wt/tickets'] });
    expect(document.querySelector('[data-project-worktree="/wt/tickets"] [data-worktree-head]')?.getAttribute('draggable')).toBe('false');
    const placedItems = await openMenu('/wt/tickets');
    expect(placedItems.has('move-worktree-up')).toBe(false);
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    const items = await openMenu('/wt/worker');
    await act(async () => {
      items.get('move-worktree-up')!.click();
    });
    // tickets takes no slot in what is saved
    expect(saved).toEqual([['/r', '/wt/worker', '/wt/orch']]);
  });

  it('offers nothing when the order cannot be saved', async () => {
    await mount([], { canMove: false });
    const items = await openMenu('/wt/orch');
    expect(items.has('move-worktree-up')).toBe(false);
    expect(document.querySelector('[data-worktree-head]')?.getAttribute('draggable')).toBe('false');
  });

  it('a header dragged onto the upper half of another section lands above it, with the line drawn first', async () => {
    const saved: string[][] = [];
    await mount(saved);
    const head = document.querySelector('[data-project-worktree="/wt/worker"] [data-worktree-head]')!;
    const target = document.querySelector('[data-project-worktree="/wt/orch"]')!;
    expect(head.getAttribute('draggable')).toBe('true');
    const dt = transfer();
    await act(async () => fire(head, 'dragstart', dt));
    expect(dt.getData(WORKTREE_DND_TYPE)).toBe('/wt/worker');
    // jsdom lays nothing out: every box is 0 high, so y < 0 is the upper half
    await act(async () => fire(target, 'dragover', dt, -1));
    expect(target.querySelector('[data-worktree-drop-line]')?.getAttribute('data-worktree-drop-line')).toBe('before');
    await act(async () => fire(target, 'drop', dt, -1));
    expect(saved).toEqual([['/r', '/wt/worker', '/wt/orch', '/wt/tickets']]);
    expect(document.querySelector('[data-worktree-drop-line]')).toBeNull();
  });

  it('a section in flight from another card is not taken', async () => {
    const saved: string[][] = [];
    await mount(saved);
    const target = document.querySelector('[data-project-worktree="/wt/orch"]')!;
    const dt = transfer();
    dt.setData(WORKTREE_DND_TYPE, '/other/project/wt');
    await act(async () => fire(target, 'dragover', dt, -1));
    expect(target.querySelector('[data-worktree-drop-line]')).toBeNull();
    await act(async () => fire(target, 'drop', dt, -1));
    expect(saved).toEqual([]);
  });
});

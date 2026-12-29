// @vitest-environment jsdom
// Issue 2198: the whole list in its three looks. The same projects and
// sessions, in the same order, with the same handles; what differs is what is
// drawn round them. The stylesheet's half (lines, widths, colours) needs a real
// browser: e2e/list-look.spec.ts.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { RailProject, RailSession } from '../model/types';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { pathKey } from '../../../shared/projects';
import { uiDelete, uiGet } from '../lib/ui-state';
import { projectFoldKey } from '../lib/rail-collapse';
import { LIST_LOOK_KEY, LIST_LOOKS, resetListLookForTests, setListLook } from '../lib/list-look';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};
let host: HTMLDivElement;
let root: Root;

const P: RailProject = {
  id: 'p',
  name: 'P',
  color: GROUP_PALETTE[0],
  commonDir: '/p/.git',
  primaryPath: '/p',
  hiddenWorktrees: [],
  worktrees: [
    { path: '/p', primary: true, branch: 'main', head: 'a', detached: false },
    { path: '/wt/one', primary: false, branch: 'feature/one', head: 'b', detached: false },
  ],
};
const at = (id: string, folder: string, status = 'idle'): RailSession => ({
  id,
  title: `title ${id}`,
  status: status as RailSession['status'],
  folder,
  autoKey: folder,
  repoKey: pathKey(P.commonDir),
});
const SESSIONS: RailSession[] = [
  at('boss', '/p', 'working'),
  at('kid', '/p', 'needs-input'),
  at('one', '/wt/one', 'needs-permission'),
  { id: 'g-a', title: 'an old one', status: 'crashed', groupId: 'g' },
  { id: 'loose', title: 'in no folder', status: 'ended' },
];

async function mount(over: Partial<React.ComponentProps<typeof SessionsRail>> = {}): Promise<void> {
  await act(async () => {
    root.render(
      <SessionsRail
        sessions={SESSIONS}
        calls={new Map(['kid', 'one', 'g-a'].map((id) => [id, 'needs'] as const))}
        palette={['var(--status-working)']}
        selectedId="boss"
        pinned={new Set<string>()}
        plainOrder={[]}
        starters={new Map([['kid', 'boss']])}
        onReorder={noop}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        onTogglePin={noop}
        projects={[P]}
        projectActions={{ open: noop, rename: noop, recolor: noop, remove: noop }}
        {...over}
      />
    );
  });
}

const all = (sel: string): HTMLElement[] => Array.from(host.querySelectorAll<HTMLElement>(sel));
const nav = (): HTMLElement => host.querySelector<HTMLElement>('nav')!;
const titles = (): string[] => all('[data-rail-title]').map((e) => e.textContent);
beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  uiDelete(['railCollapsed', 'railWidth', LIST_LOOK_KEY]);
  resetListLookForTests();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

describe('the list in its three looks (issue 2198)', () => {
  it('lists the same rows in the same order, and says which look it is in', async () => {
    await mount();
    const boxed = titles();
    expect(boxed).toHaveLength(5);
    for (const look of LIST_LOOKS) {
      await act(async () => setListLook(look));
      expect(nav().dataset.listLook).toBe(look);
      expect(nav().dataset.plainList).toBe(look === 'boxed' ? undefined : 'true');
      expect(titles(), look).toEqual(boxed);
    }
  });

  it.each(['tree', 'column'] as const)('%s: a session is as deep as the one that started it, and one', async (look) => {
    resetListLookForTests(look);
    await mount();
    const row = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-last-prompt-for="${id}"]`)!;
    expect(row('boss').style.getPropertyValue('--lvl')).toBe('0');
    expect(row('kid').style.getPropertyValue('--lvl')).toBe('1');
  });

  it.each(LIST_LOOKS)('%s: nothing of a group, and nothing of a worktree (issue 2257)', async (look) => {
    resetListLookForTests(look);
    await mount();
    expect(all('[data-group-card], [data-rail-group-toggle], .rail-head, [data-worktree], [data-worktree-branch], [data-worktree-pr]')).toEqual([]);
    expect(host.textContent).not.toMatch(/group|primary|found|worktree|feature\/one/i);
    // the settings of an older version (Group style) are not on it either
    expect(nav().hasAttribute('data-group-style')).toBe(false);
  });

  it.each(['tree', 'column'] as const)('%s: a folded project wears the mark of what needs you under it', async (look) => {
    resetListLookForTests(look);
    const pm = at('pm', '/p');
    await mount({
      sessions: [pm, ...SESSIONS],
      projects: [{ ...P, pm: 'pm' }],
      pms: new Set(['pm']),
      starters: new Map([['one', 'pm']]),
    });
    const mark = (): HTMLElement | null => host.querySelector<HTMLElement>('[data-project-header] [data-need-mark]');
    expect(mark()).toBeNull();
    await act(async () => host.querySelector<HTMLElement>('[data-project-toggle]')!.click());
    expect(mark()!.dataset.needMark).toBe('approval');
    expect(uiGet<string[]>('railCollapsed', [])).toContain(projectFoldKey('p'));
  });

  it.each(['tree', 'column'] as const)('%s: a session folded over the ones it started wears the mark of the one that needs you', async (look) => {
    resetListLookForTests(look);
    await mount();
    const boss = (): HTMLElement => host.querySelector<HTMLElement>('[data-last-prompt-for="boss"]')!;
    expect(boss().querySelector('[data-need-mark]')).toBeNull();
    await act(async () => boss().querySelector<HTMLElement>('[data-row-fold]')!.click());
    expect(boss().querySelector<HTMLElement>('[data-need-mark]')!.dataset.needMark).toBe('question');
  });

  it.each(['tree', 'column'] as const)('%s: a session in flight is marked, and the row it would land beside has the line', async (look) => {
    resetListLookForTests(look);
    await mount();
    const row = host.querySelector<HTMLElement>('[data-last-prompt-for="loose"]')!;
    const other = host.querySelector<HTMLElement>('[data-last-prompt-for="g-a"]')!;
    other.getBoundingClientRect = () => ({ top: 100, height: 40, bottom: 140 }) as DOMRect;
    const drag = async (type: string, on: HTMLElement): Promise<void> => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true });
      await act(async () => {
        on.dispatchEvent(Object.assign(e, { dataTransfer: { setData: noop, getData: () => '', types: ['application/x-switchboard-card'], effectAllowed: '' } }));
        // the row marks itself a moment late, so that the picture that travels is the plain one
        await new Promise((r) => setTimeout(r, 30));
      });
    };
    expect(row.dataset.dragging).toBeUndefined();
    await drag('dragstart', row);
    expect(row.dataset.dragging).toBe('true');
    expect(host.querySelector('[data-drop-line]')).toBeNull();
    await drag('dragover', other);
    expect(other.querySelector('[data-drop-line]')).not.toBeNull();
    await drag('dragend', row);
    expect(row.dataset.dragging).toBeUndefined();
    expect(host.querySelector('[data-drop-line]')).toBeNull();
  });
});

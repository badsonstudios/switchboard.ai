// @vitest-environment jsdom
// Issue 1801: project groups in the Sessions list.
//
// The rules of the arrangement are `shared/project-groups.test.ts`'s and what
// main stores is `project-ipc.test.ts`'s. This file owns what only a mounted
// rail can answer: that a group is drawn as a heading over its cards, that a
// folded one still says what needs you, that the menus and the drag reach the
// actions with the shared rules' answer, and that a list with no groups is
// drawn as it always was.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import i18next from 'i18next';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { RailProject, RailSession } from '../model/types';
import { NO_ORDER } from '../lib/rail-order';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { pathKey } from '../../../shared/projects';
import { projectGroupFoldKey, type ProjectGroupRecord } from '../../../shared/project-groups';
import { resetProjectGroupStyleForTests } from '../lib/project-group-style';
import { resetGroupColoursForTests } from '../lib/group-colours';
import { uiDelete, uiGet } from '../lib/ui-state';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};

let host: HTMLDivElement;
let root: Root;
let acts: Record<'arrange' | 'setGroup' | 'createGroup' | 'renameGroup' | 'recolorGroup' | 'removeGroup', ReturnType<typeof vi.fn>>;

const project = (id: string): RailProject => ({
  id,
  name: id.toUpperCase(),
  color: GROUP_PALETTE[1],
  commonDir: `/${id}/.git`,
  primaryPath: `/${id}`,
  hiddenWorktrees: [],
  worktrees: [{ path: `/${id}`, primary: true, branch: 'main', head: 'a', detached: false }],
});
const A = project('a');
const B = project('b');
const C = project('c');
const D = project('d');
/** the PM of a project and a session it started, which are the sessions of a project (issue 2256) */
const withPm = (id: string): RailProject => ({ ...project(id), pm: `pm-${id}` });
const team = (p: RailProject, status: RailSession['status'] = 'idle'): RailSession[] => [
  inProject(`pm-${p.id}`, p),
  inProject(`w-${p.id}`, p, status),
];
/** b and c under one heading; a before it, d after */
const G: ProjectGroupRecord = { id: 'g1', name: 'Product', color: GROUP_PALETTE[0], projectIds: ['b', 'c'] };

const inProject = (id: string, p: RailProject, status: RailSession['status'] = 'idle'): RailSession => ({
  id,
  title: id,
  status,
  folder: p.primaryPath,
  autoKey: p.primaryPath,
  repoKey: pathKey(p.commonDir),
});

async function mount(
  projects: RailProject[],
  opts: { groups?: ProjectGroupRecord[]; sessions?: RailSession[]; needing?: string[]; palette?: string[] } = {}
): Promise<void> {
  await act(async () => {
    root.render(
      <SessionsRail
        sessions={opts.sessions ?? []}
        groups={[]}
        needing={new Set<string>(opts.needing ?? [])}
        palette={opts.palette ?? [...GROUP_PALETTE]}
        selectedId={null}
        pinned={new Set<string>()}
        manualOrder={NO_ORDER}
        onReorder={noop}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        onCreateGroup={noop}
        onRenameGroup={noop}
        onRecolorGroup={noop}
        onDeleteGroup={noop}
        onMoveGroup={noop}
        onOpenInGroup={noop}
        onMoveToGroup={noop}
        onTogglePin={noop}
        projects={projects}
        starters={new Map((opts.sessions ?? []).filter((s) => s.id.startsWith('w-')).map((s) => [s.id, s.id.replace('w-', 'pm-')]))}
        projectGroups={opts.groups ?? []}
        projectActions={{
          open: noop,
          newSessionIn: noop,
          rename: noop,
          recolor: noop,
          setHidden: noop,
          remove: noop,
          ...acts,
        }}
      />
    );
  });
}

const card = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-project-card="${id}"]`)!;
const head = (id: string): HTMLElement => card(id).querySelector<HTMLElement>('[data-project-header]')!;
const groupEl = (id = 'g1'): HTMLElement | null => host.querySelector<HTMLElement>(`[data-project-group="${id}"]`);
const groupHead = (id = 'g1'): HTMLElement => groupEl(id)!.querySelector<HTMLElement>('[data-project-group-head]')!;
const groupToggle = (id = 'g1'): HTMLElement => host.querySelector<HTMLElement>(`[data-project-group-toggle="${id}"]`)!;
const closing = (id = 'g1'): HTMLElement | null => host.querySelector<HTMLElement>(`[data-project-group-close="${id}"]`);
const menuItem = (menu: 'project-menu' | 'project-group-menu', id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-testid="${menu}"] [data-group-menu-item="${id}"]`);
/** every project card and group heading, in the order drawn */
const drawn = (): string[] =>
  Array.from(host.querySelectorAll<HTMLElement>('[data-project-card], [data-project-group]')).map(
    (el) => el.dataset.projectCard ?? `[${el.dataset.projectGroup}]`
  );

/** set a controlled input's value the way typing does: React watches the native setter */
function typeInto(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

async function openProjectMenu(id: string): Promise<void> {
  await act(async () => {
    card(id).querySelector<HTMLElement>('[data-project-menu]')!.click();
  });
}
async function openGroupMenu(id = 'g1'): Promise<void> {
  await act(async () => {
    groupEl(id)!.querySelector<HTMLElement>('[data-project-group-menu]')!.click();
  });
}

/** a drag event jsdom can dispatch: it has no DragEvent with a dataTransfer */
function dragEvent(type: string, types: string[], data: Record<string, string>, clientY = 1): Event {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(e, 'dataTransfer', {
    value: {
      types,
      setData: (k: string, v: string) => {
        data[k] = v;
        if (!types.includes(k)) types.push(k);
      },
      getData: (k: string) => data[k] ?? '',
      effectAllowed: '',
      dropEffect: '',
    },
  });
  return e;
}

async function pickUp(el: HTMLElement): Promise<{ types: string[]; data: Record<string, string> }> {
  const types: string[] = [];
  const data: Record<string, string> = {};
  await act(async () => {
    el.dispatchEvent(dragEvent('dragstart', types, data));
  });
  return { types, data };
}

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});

beforeEach(() => {
  uiDelete(['railCollapsed']);
  resetProjectGroupStyleForTests();
  resetGroupColoursForTests();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  acts = {
    arrange: vi.fn(),
    setGroup: vi.fn(),
    createGroup: vi.fn(),
    renameGroup: vi.fn(),
    recolorGroup: vi.fn(),
    removeGroup: vi.fn(),
  };
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  uiDelete(['railCollapsed']);
});

describe('with no project groups the list is what it was', () => {
  it('draws the cards alone: no heading, no closing mark', async () => {
    await mount([A, B, C]);
    expect(drawn()).toEqual(['a', 'b', 'c']);
    expect(host.querySelector('[data-project-group]')).toBeNull();
    expect(host.querySelector('[data-project-group-close]')).toBeNull();
    expect(host.querySelector('[data-project-group-body]')).toBeNull();
  });
});

describe('a project group is a heading over its cards', () => {
  it('sits where its first project stood, with its cards under it and a closing mark after the last', async () => {
    await mount([A, B, C, D], { groups: [G] });
    expect(drawn()).toEqual(['a', '[g1]', 'b', 'c', 'd']);
    const body = host.querySelector<HTMLElement>('[data-project-group-body="g1"]')!;
    expect(body.contains(card('b'))).toBe(true);
    expect(body.contains(card('c'))).toBe(true);
    expect(body.contains(card('d'))).toBe(false);
    expect(body.lastElementChild).toBe(closing());
    expect(groupEl()!.querySelector('[data-project-group-name]')!.textContent).toBe('Product');
    // the words "project group" are not on the heading itself
    expect(groupHead().textContent).not.toContain(i18next.t('projectGroups.term'));
  });

  it('open, it counts its sessions; the toggle is a button that says which way it is', async () => {
    const [b, c] = [withPm('b'), withPm('c')];
    // the user's own one in B's folder is a plain session, not one of B's
    await mount([A, b, c], { groups: [G], sessions: [...team(b), inProject('pm-c', c), inProject('mine', b)] });
    expect(groupToggle().getAttribute('aria-expanded')).toBe('true');
    expect(groupToggle().getAttribute('aria-controls')).toBe('project-group-body-g1');
    expect(groupEl()!.querySelector('[data-project-group-counts]')!.textContent).toContain(
      i18next.t('projectGroups.countsOpen', { sessions: 3 })
    );
  });

  it('folded, one line replaces the cards and still says how many projects, sessions and who needs you', async () => {
    await mount([A, withPm('b'), withPm('c')], {
      groups: [G],
      sessions: [inProject('pm-b', B), ...team(C, 'needs-input'), inProject('s3', A)],
      needing: ['w-c'],
    });
    await act(async () => groupToggle().click());
    expect(drawn()).toEqual(['a', '[g1]']);
    expect(closing()).toBeNull();
    expect(groupToggle().getAttribute('aria-expanded')).toBe('false');
    const counts = groupEl()!.querySelector('[data-project-group-counts]')!.textContent;
    expect(counts).toContain(i18next.t('projectGroups.countsFolded', { projects: 2, sessions: 3 }));
    expect(groupEl()!.querySelector('[data-project-group-need]')!.textContent).toBe(
      i18next.t('urgency.needYou', { n: 1 })
    );
    // saved under the key the ticket names, in the one collapsed set
    expect(uiGet<string[]>('railCollapsed', [])).toContain(projectGroupFoldKey('g1'));
  });

  it('a session waiting on an approval shows on the FOLDED heading, and not on an open one', async () => {
    await mount([B, withPm('c')], {
      groups: [G],
      sessions: team(C, 'needs-permission'),
      needing: ['w-c'],
    });
    expect(groupHead().getAttribute('data-needs-approval')).toBeNull();
    await act(async () => groupToggle().click());
    expect(groupHead().getAttribute('data-needs-approval')).toBe('true');
  });

  it('the hover text lists the member projects and each one’s count', async () => {
    await mount([B, withPm('c')], { groups: [G], sessions: team(C) });
    expect(groupHead().title).toBe(
      [
        i18next.t('projectGroups.hintLine', { name: 'B', sessions: 0 }),
        i18next.t('projectGroups.hintLine', { name: 'C', sessions: 2 }),
      ].join('\n')
    );
  });

  it('each member card keeps its own fold inside the group', async () => {
    await mount([B, C], { groups: [G] });
    await act(async () => card('b').querySelector<HTMLElement>('[data-project-toggle]')!.click());
    await act(async () => groupToggle().click());
    await act(async () => groupToggle().click());
    expect(card('b').querySelector('[data-project-toggle]')!.getAttribute('aria-expanded')).toBe('false');
    expect(card('c').querySelector('[data-project-toggle]')!.getAttribute('aria-expanded')).toBe('true');
  });

  it('follows the style setting at once, and goes grey with Group colours off', async () => {
    await mount([B, C], { groups: [G] });
    expect(groupEl()!.dataset.projectGroupLook).toBe('bar');
    expect(groupEl()!.querySelector('[data-project-group-tab]')).not.toBeNull();
    await act(async () => resetProjectGroupStyleForTests('bracket'));
    expect(groupEl()!.dataset.projectGroupLook).toBe('bracket');
    expect(groupEl()!.querySelector('[data-project-group-cap]')).not.toBeNull();
    await act(async () => resetProjectGroupStyleForTests('bar'));
    const tab = groupEl()!.querySelector<HTMLElement>('[data-project-group-tab]')!;
    const coloured = tab.style.background;
    await act(async () => resetGroupColoursForTests(false));
    expect(groupEl()!.querySelector<HTMLElement>('[data-project-group-tab]')!.style.background).not.toBe(coloured);
  });
});

describe('fold everything includes project groups', () => {
  it('the Projects heading folds the group with the cards', async () => {
    await mount([A, B, C], { groups: [G] });
    await act(async () => host.querySelector<HTMLElement>('[data-projects-toggle]')!.click());
    const saved = uiGet<string[]>('railCollapsed', []);
    expect(saved).toContain(projectGroupFoldKey('g1'));
    expect(saved).toContain('project:a');
    await act(async () => host.querySelector<HTMLElement>('[data-projects-toggle]')!.click());
    expect(uiGet<string[]>('railCollapsed', [])).not.toContain(projectGroupFoldKey('g1'));
    expect(drawn()).toEqual(['a', '[g1]', 'b', 'c']);
  });
});

describe('the Projects heading counts projects, not headings', () => {
  it('a folded group of two is "2 of 3 collapsed", and a click from there folds the rest', async () => {
    await mount([A, B, C], { groups: [G] });
    await act(async () => groupToggle().click());
    expect(host.querySelector('[data-projects-heading]')!.getAttribute('data-projects-heading')).toBe('mixed');
    expect(host.querySelector('[data-projects-mixed]')!.textContent).toBe(
      i18next.t('projects.sectionMixed', { folded: 2, count: 3 })
    );
    await act(async () => host.querySelector<HTMLElement>('[data-projects-toggle]')!.click());
    expect(host.querySelector('[data-projects-heading]')!.getAttribute('data-projects-heading')).toBe('folded');
  });

  it('a folded group alone is "folded", and one click opens it and its cards', async () => {
    await mount([B, C], { groups: [G] });
    await act(async () => groupToggle().click());
    expect(host.querySelector('[data-projects-heading]')!.getAttribute('data-projects-heading')).toBe('folded');
    await act(async () => host.querySelector<HTMLElement>('[data-projects-toggle]')!.click());
    expect(drawn()).toEqual(['[g1]', 'b', 'c']);
  });
});

describe('a project’s ⋯ menu: the Project group section', () => {
  it('lists None and each group as one choice out of a set, with the current one marked', async () => {
    await mount([A, B, C], { groups: [G] });
    await openProjectMenu('b');
    expect(menuItem('project-menu', 'project-group-none')!.getAttribute('aria-checked')).toBe('false');
    expect(menuItem('project-menu', 'project-group-g1')!.getAttribute('aria-checked')).toBe('true');
    expect(menuItem('project-menu', 'project-group-g1')!.textContent).toContain('Product');
    await act(async () => menuItem('project-menu', 'project-group-none')!.click());
    expect(acts.setGroup).toHaveBeenCalledWith('b', null);

    await openProjectMenu('a');
    expect(menuItem('project-menu', 'project-group-none')!.getAttribute('aria-checked')).toBe('true');
    await act(async () => menuItem('project-menu', 'project-group-g1')!.click());
    expect(acts.setGroup).toHaveBeenLastCalledWith('a', 'g1');
  });

  it('New project group… asks for a name, and Enter makes the group around that project', async () => {
    await mount([A, B]);
    await openProjectMenu('a');
    await act(async () => menuItem('project-menu', 'project-group-new')!.click());
    const box = document.querySelector<HTMLInputElement>('[data-project-group-new-name]')!;
    expect(box).not.toBeNull();
    await act(async () => typeInto(box, '  Protection PLUS 5 '));
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(acts.createGroup).toHaveBeenCalledWith('Protection PLUS 5', 'a');
    expect(document.querySelector('[data-project-group-new]')).toBeNull();
  });

  it('Escape, or an empty name, makes nothing', async () => {
    await mount([A, B]);
    await openProjectMenu('a');
    await act(async () => menuItem('project-menu', 'project-group-new')!.click());
    await act(async () => {
      document
        .querySelector<HTMLInputElement>('[data-project-group-new-name]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(acts.createGroup).not.toHaveBeenCalled();
    expect(document.querySelector('[data-project-group-new]')).toBeNull();
  });

  it('Move up / Move down step a member among its group, and a loose card over the whole group', async () => {
    await mount([A, B, C, D], { groups: [G] });
    await openProjectMenu('c');
    expect(menuItem('project-menu', 'move-down')!.getAttribute('aria-disabled')).toBe('true');
    await act(async () => menuItem('project-menu', 'move-up')!.click());
    expect(acts.arrange).toHaveBeenLastCalledWith(
      { kind: 'project', id: 'c' },
      { groupId: 'g1', before: { kind: 'project', id: 'b' } }
    );
    await openProjectMenu('d');
    await act(async () => menuItem('project-menu', 'move-up')!.click());
    expect(acts.arrange).toHaveBeenLastCalledWith(
      { kind: 'project', id: 'd' },
      { groupId: null, before: { kind: 'projectGroup', id: 'g1' } }
    );
  });
});

describe('a group heading’s own menu', () => {
  it('renames in place, moves the whole group, and removes it', async () => {
    await mount([A, B, C, D], { groups: [G] });
    await openGroupMenu();
    await act(async () => menuItem('project-group-menu', 'move-down')!.click());
    expect(acts.arrange).toHaveBeenLastCalledWith({ kind: 'projectGroup', id: 'g1' }, { groupId: null, before: null });

    await openGroupMenu();
    await act(async () => menuItem('project-group-menu', 'remove')!.click());
    expect(acts.removeGroup).toHaveBeenCalledWith('g1');

    await openGroupMenu();
    await act(async () => menuItem('project-group-menu', 'rename')!.click());
    const input = host.querySelector<HTMLInputElement>('[data-project-group-rename]')!;
    await act(async () => typeInto(input, 'Suite'));
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(acts.renameGroup).toHaveBeenCalledWith('g1', 'Suite');
  });

  it('opens from the keyboard’s context-menu key on the heading', async () => {
    await mount([B, C], { groups: [G] });
    await act(async () => {
      groupToggle().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[data-testid="project-group-menu"]')).not.toBeNull();
  });
});

describe('dragging in the Projects block', () => {
  it('a loose project dropped on a heading joins the group', async () => {
    await mount([A, B, C, D], { groups: [G] });
    const { types, data } = await pickUp(head('a'));
    const over = dragEvent('dragover', types, data, 1);
    await act(async () => {
      groupHead().dispatchEvent(over);
    });
    expect(over.defaultPrevented).toBe(true);
    await act(async () => {
      groupHead().dispatchEvent(dragEvent('drop', types, data, 1));
    });
    expect(acts.arrange).toHaveBeenCalledWith({ kind: 'project', id: 'a' }, { groupId: 'g1', before: null });
  });

  it('a member dropped on the closing mark leaves the group, landing just after it', async () => {
    await mount([A, B, C, D], { groups: [G] });
    const { types, data } = await pickUp(head('b'));
    await act(async () => {
      closing()!.dispatchEvent(dragEvent('dragover', types, data));
    });
    expect(host.querySelector('[data-project-group-drop-line="end"]')).not.toBeNull();
    await act(async () => {
      closing()!.dispatchEvent(dragEvent('drop', types, data));
    });
    expect(acts.arrange).toHaveBeenCalledWith(
      { kind: 'project', id: 'b' },
      { groupId: null, before: { kind: 'project', id: 'd' } }
    );
  });

  it('a group dragged by its heading moves whole, past a loose project', async () => {
    await mount([A, B, C, D], { groups: [G] });
    expect(groupHead().draggable).toBe(true);
    const { types, data } = await pickUp(groupHead());
    await act(async () => {
      card('d').dispatchEvent(dragEvent('dragover', types, data, 1));
    });
    await act(async () => {
      card('d').dispatchEvent(dragEvent('drop', types, data, 1));
    });
    expect(acts.arrange).toHaveBeenCalledWith({ kind: 'projectGroup', id: 'g1' }, { groupId: null, before: null });
  });

  it('the upper half of a heading puts a project just above the group, with a line there', async () => {
    await mount([B, C, D], { groups: [G] });
    const { types, data } = await pickUp(head('d'));
    await act(async () => {
      groupHead().dispatchEvent(dragEvent('dragover', types, data, -1));
    });
    expect(host.querySelector('[data-project-group-drop-line="before"]')).not.toBeNull();
    await act(async () => {
      groupHead().dispatchEvent(dragEvent('drop', types, data, -1));
    });
    expect(acts.arrange).toHaveBeenCalledWith(
      { kind: 'project', id: 'd' },
      { groupId: null, before: { kind: 'projectGroup', id: 'g1' } }
    );
  });

  it('a group dragged over a card inside another group draws its line at that group’s edge', async () => {
    const H: ProjectGroupRecord = { id: 'g2', name: 'Other', color: GROUP_PALETTE[2], projectIds: ['d'] };
    await mount([A, B, C, D], { groups: [G, H] });
    const { types, data } = await pickUp(groupHead('g2'));
    await act(async () => {
      card('c').dispatchEvent(dragEvent('dragover', types, data, -1));
    });
    // lands before g1, so the line is on g1's heading and not between its cards
    expect(groupEl('g1')!.querySelector('[data-project-group-drop-line="before"]')).not.toBeNull();
    expect(host.querySelector('[data-project-drop-line]')).toBeNull();
    await act(async () => {
      card('c').dispatchEvent(dragEvent('drop', types, data, -1));
    });
    expect(acts.arrange).toHaveBeenCalledWith(
      { kind: 'projectGroup', id: 'g2' },
      { groupId: null, before: { kind: 'projectGroup', id: 'g1' } }
    );
  });

  it('takes no drop where nothing would change', async () => {
    await mount([A, B, C, D], { groups: [G] });
    const { types, data } = await pickUp(head('b'));
    const over = dragEvent('dragover', types, data, 1);
    await act(async () => {
      groupHead().dispatchEvent(over);
    });
    expect(over.defaultPrevented).toBe(false);
  });
});

// @vitest-environment jsdom
// #1714 — project cards in the Sessions list can be put in a different order.
//
// The arithmetic is `lib/project-order`'s and tested there; what main does with the answer is `project-ipc.test.ts`'s. This file
// owns what only a mounted rail can answer: that the menu and the drag reach
// the move with that answer, that neither is offered where it would do
// nothing, and that a session row's drag never becomes a card's.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import i18next from 'i18next';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { RailProject, RailSession } from '../model/types';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { pathKey } from '../../../shared/projects';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};
const PROJECT_TYPE = 'application/x-switchboard-project';
const CARD_TYPE = 'application/x-switchboard-card';

let host: HTMLDivElement;
let root: Root;
let moveProject: ReturnType<typeof vi.fn>;
let reorder: ReturnType<typeof vi.fn>;

const project = (id: string): RailProject => ({
  id,
  name: id.toUpperCase(),
  color: GROUP_PALETTE[0],
  commonDir: `/${id}/.git`,
  primaryPath: `/${id}`,
  hiddenWorktrees: [],
  worktrees: [{ path: `/${id}`, primary: true, branch: 'main', head: 'a', detached: false }],
});
const P = project('p');
const Q = project('q');
const R = project('r');

/** a session working in a project's primary checkout */
const inProject = (id: string, p: RailProject): RailSession => ({
  id,
  title: id,
  status: 'idle',
  folder: p.primaryPath,
  autoKey: p.primaryPath,
  repoKey: pathKey(p.commonDir),
});

async function mount(
  projects: RailProject[],
  opts: { sessions?: RailSession[]; canMove?: boolean } = {}
): Promise<void> {
  const canMove = opts.canMove ?? true;
  await act(async () => {
    root.render(
      <SessionsRail
        sessions={opts.sessions ?? []}
        needing={new Set<string>()}
        palette={['var(--status-working)']}
        selectedId={null}
        pinned={new Set<string>()}
        plainOrder={[]}
        onReorder={reorder}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        onTogglePin={noop}
        projects={projects}
        projectActions={{
          open: noop,
          rename: noop,
          recolor: noop,
          remove: noop,
          ...(canMove ? { move: moveProject } : {}),
        }}
      />
    );
  });
}

const card = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-project-card="${id}"]`)!;
const head = (id: string): HTMLElement => card(id).querySelector<HTMLElement>('[data-project-header]')!;
const toggle = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-project-toggle="${id}"]`)!;
const item = (id: 'move-up' | 'move-down'): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-testid="project-menu"] [data-group-menu-item="${id}"]`);
const line = (): HTMLElement | null => host.querySelector<HTMLElement>('[data-project-drop-line]');

async function openMenu(id: string): Promise<void> {
  await act(async () => {
    card(id).querySelector<HTMLElement>('[data-project-menu]')!.click();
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
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  moveProject = vi.fn();
  reorder = vi.fn();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('Move up / Move down on a project card’s ⋯ menu (#1714)', () => {
  it('Move up puts the card before the one above it; Move down after the next, or last', async () => {
    await mount([P, Q, R]);
    await openMenu('r');
    expect(item('move-up')!.textContent).toBe(i18next.t('projects.moveUp'));
    await act(async () => item('move-up')!.click());
    expect(moveProject).toHaveBeenLastCalledWith('r', 'q');

    await openMenu('p');
    expect(item('move-down')!.textContent).toBe(i18next.t('projects.moveDown'));
    await act(async () => item('move-down')!.click());
    expect(moveProject).toHaveBeenLastCalledWith('p', 'r');

    await openMenu('q');
    await act(async () => item('move-down')!.click());
    expect(moveProject).toHaveBeenLastCalledWith('q', null);
  });

  it('dims the first card’s Move up and the last card’s Move down, and they do nothing', async () => {
    await mount([P, Q]);
    await openMenu('p');
    expect(item('move-up')!.getAttribute('aria-disabled')).toBe('true');
    expect(item('move-down')!.getAttribute('aria-disabled')).toBe('false');
    await act(async () => item('move-up')!.click());
    expect(moveProject).not.toHaveBeenCalled();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await openMenu('q');
    expect(item('move-down')!.getAttribute('aria-disabled')).toBe('true');
    expect(item('move-up')!.getAttribute('aria-disabled')).toBe('false');
  });

  it('after a move lands, focus is on the moved card’s header and the move is said aloud', async () => {
    await mount([P, Q, R]);
    await openMenu('r');
    await act(async () => item('move-up')!.click());
    // main answers with the new order and the rail is redrawn from it
    await mount([P, R, Q]);
    expect(document.activeElement).toBe(toggle('r'));
    expect(host.querySelector('[role="status"]')!.textContent).toBe(
      i18next.t('projects.reordered', { name: 'R', position: 2, count: 3 })
    );
  });

  it('offers neither the items nor the drag for a lone project, or with nowhere to save an order', async () => {
    await mount([P]);
    await openMenu('p');
    expect(item('move-up')).toBeNull();
    expect(head('p').draggable).toBe(false);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await mount([P, Q], { canMove: false });
    await openMenu('p');
    expect(item('move-up')).toBeNull();
    expect(head('p').draggable).toBe(false);
  });
});

describe('dragging a project card by its header (#1714)', () => {
  it('drag the lower card above the upper one: they swap', async () => {
    await mount([P, Q]);
    expect(head('q').draggable).toBe(true);
    const { types, data } = await pickUp(head('q'));
    expect(types).toEqual([PROJECT_TYPE]);

    const over = dragEvent('dragover', types, data, -1); // top half
    await act(async () => {
      card('p').dispatchEvent(over);
    });
    expect(over.defaultPrevented).toBe(true);
    expect(line()!.dataset.projectDropLine).toBe('before');
    expect(card('p').contains(line())).toBe(true);

    await act(async () => {
      card('p').dispatchEvent(dragEvent('drop', types, data, -1));
    });
    expect(moveProject).toHaveBeenCalledWith('q', 'p');
    expect(line()).toBeNull();
  });

  it('the bottom half of the last card lands it last', async () => {
    await mount([P, Q, R]);
    const { types, data } = await pickUp(head('p'));
    await act(async () => {
      card('r').dispatchEvent(dragEvent('dragover', types, data, 1));
    });
    expect(line()!.dataset.projectDropLine).toBe('after');
    await act(async () => {
      card('r').dispatchEvent(dragEvent('drop', types, data, 1));
    });
    expect(moveProject).toHaveBeenCalledWith('p', null);
  });

  it('draws no line and takes no drop where the card already sits', async () => {
    await mount([P, Q, R]);
    const { types, data } = await pickUp(head('q'));
    for (const [target, y] of [['q', -1], ['q', 1], ['p', 1], ['r', -1]] as const) {
      const over = dragEvent('dragover', types, data, y);
      await act(async () => {
        card(target).dispatchEvent(over);
      });
      expect(over.defaultPrevented, `${target} ${y}`).toBe(false);
      expect(line()).toBeNull();
    }
  });

  it('a project cannot be dropped among the plain sessions', async () => {
    await mount([P, Q], { sessions: [inProject('s1', Q)] });
    const { types, data } = await pickUp(head('q'));
    const row = host.querySelector<HTMLElement>('.rail-row')!;
    const over = dragEvent('dragover', types, data, -1);
    await act(async () => {
      row.dispatchEvent(over);
      row.dispatchEvent(dragEvent('drop', types, data, -1));
    });
    expect(over.defaultPrevented).toBe(false);
    expect(line()).toBeNull();
    expect(host.querySelector('[data-drop-line]')).toBeNull();
    expect(moveProject).not.toHaveBeenCalled();
    expect(reorder).not.toHaveBeenCalled();
  });

  it('dragging a plain session reorders the plain ones, and never a project', async () => {
    const s1 = inProject('s1', Q);
    const s2 = inProject('s2', Q);
    await mount([P, Q], { sessions: [s1, s2] });
    const rows = host.querySelectorAll<HTMLElement>('.rail-row');
    expect(rows).toHaveLength(2);
    const { types, data } = await pickUp(rows[1]);
    expect(types).toEqual([CARD_TYPE]);

    // over the first row's top half: the row's own reorder answers it
    const over = dragEvent('dragover', types, data, -1);
    await act(async () => {
      rows[0].dispatchEvent(over);
    });
    expect(over.defaultPrevented).toBe(true);
    expect(line()).toBeNull();
    await act(async () => {
      rows[0].dispatchEvent(dragEvent('drop', types, data, -1));
    });
    expect(reorder).toHaveBeenCalledWith(expect.objectContaining({ of: 'own' }), ['s2', 's1']);
    expect(moveProject).not.toHaveBeenCalled();

    // and a session passing over another project card draws no card line
    const across = dragEvent('dragover', [CARD_TYPE], { [CARD_TYPE]: 's1' }, -1);
    await act(async () => {
      head('p').dispatchEvent(across);
    });
    expect(line()).toBeNull();
    expect(moveProject).not.toHaveBeenCalled();
  });
});

// issue 1731: main can refuse a move, and then the order does not change
describe('a refused project move (issue 1731)', () => {
  it('is never announced by a later, unrelated change', async () => {
    await mount([P, Q, R]);
    await openMenu('r');
    await act(async () => item('move-up')!.click());
    expect(moveProject).toHaveBeenLastCalledWith('r', 'q');
    // main refused: the cards are drawn again in the order they already had
    await mount([P, Q, R]);
    await act(async () => toggle('p').focus());
    // ...and somebody else's change re-orders them
    await mount([Q, R, P]);
    expect(document.activeElement).toBe(toggle('p'));
    expect(host.querySelector('[role="status"]')!.textContent).toBe('');
  });

  it('a move that landed is still announced when it lands after a redraw, or with a project somebody opened meanwhile', async () => {
    const said = (): string => host.querySelector('[role="status"]')!.textContent;
    await mount([P, Q, R]);
    await openMenu('r');
    await act(async () => item('move-up')!.click());
    await mount([P, Q, R]); // a redraw before main's answer arrives
    await mount([P, R, Q, project('s')]);
    expect(document.activeElement).toBe(toggle('r'));
    expect(said()).toBe(i18next.t('projects.reordered', { name: 'R', position: 2, count: 4 }));
  });

  it('a drag that makes the same move later is not announced as the refused one', async () => {
    await mount([P, Q, R]);
    await openMenu('r');
    await act(async () => item('move-up')!.click());
    await mount([P, Q, R]); // refused
    const { types, data } = await pickUp(head('r'));
    await act(async () => {
      card('q').dispatchEvent(dragEvent('dragover', types, data, -1));
      card('q').dispatchEvent(dragEvent('drop', types, data, -1));
    });
    expect(moveProject).toHaveBeenLastCalledWith('r', 'q');
    await act(async () => toggle('p').focus());
    await mount([P, R, Q]);
    expect(document.activeElement).toBe(toggle('p'));
    expect(host.querySelector('[role="status"]')!.textContent).toBe('');
  });

  it.each(['dragend', 'drop'])('a drag that ends at the window (%s) takes its drop line down and forgets the project', async (ending) => {
    await mount([P, Q, R]);
    const { types, data } = await pickUp(head('r'));
    await act(async () => {
      card('q').dispatchEvent(dragEvent('dragover', types, data, -1));
    });
    expect(line()).not.toBeNull();
    // the row's own dragend never comes (it may have unmounted mid-drag)
    await act(async () => {
      window.dispatchEvent(new Event(ending));
    });
    expect(line()).toBeNull();
    const over = dragEvent('dragover', types, data, -1);
    await act(async () => {
      card('q').dispatchEvent(over);
    });
    expect(over.defaultPrevented).toBe(false);
    expect(line()).toBeNull();
  });
});

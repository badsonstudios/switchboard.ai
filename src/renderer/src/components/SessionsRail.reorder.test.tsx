// @vitest-environment jsdom
// #559 — dragging a session up and down among the plain sessions, and the
// keyboard path that has to exist beside it (§5.32's fifth rule: a drag is
// never the only way to do something).
//
// The ORDER MODEL is lib/rail-order's and is tested there. This file owns what
// only a mounted rail can answer: that a drop lands where the insertion line
// said it would, whatever folder the sessions are in.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { RailSession } from '../model/types';
import { initI18nForTests } from '../i18n/test-i18n';
import { uiDelete } from '../lib/ui-state';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};
/** the place all of these are in: the plain sessions, so of no project (issue 2354) */
const PLAIN = { of: 'own', ids: ['a', 'b', 'c'] };

let host: HTMLDivElement;
let root: Root;

/** `groupId` is what an older version stored for a session: nothing reads it here */
const session = (id: string, groupId?: string): RailSession => ({
  id,
  title: id,
  status: 'idle',
  folder: `C:\\p\\${id}`,
  ...(groupId ? { groupId } : {}),
});

interface Mounted {
  reorder: ReturnType<typeof vi.fn>;
}

async function mount(opts: {
  sessions: RailSession[];
  pinned?: string[];
  order?: string[];
}): Promise<Mounted> {
  const reorder = vi.fn();
  await act(async () => {
    root.render(
      <SessionsRail
        sessions={opts.sessions}
        needing={new Set<string>()}
        palette={['var(--status-working)']}
        selectedId={null}
        pinned={new Set(opts.pinned ?? [])}
        plainOrder={opts.order ?? []}
        onReorder={reorder}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        onTogglePin={noop}
      />
    );
  });
  return { reorder };
}

/** the rail's order, top to bottom — the list Ctrl+1..9 counts against */
const painted = (): string[] =>
  Array.from(host.querySelectorAll<HTMLElement>('[data-rail-open]')).map(
    (el) => el.getAttribute('data-rail-open') ?? ''
  );

const rowOf = (id: string): HTMLElement =>
  host
    .querySelector<HTMLElement>(`[data-rail-open="${id}"]`)!
    .closest<HTMLElement>('.rail-row')!;

/**
 * Drag `from` onto `to` and release on the given half of it.
 *
 * jsdom has no drag machinery, so the events are synthesized — which is the
 * point: the handlers have to work from `clientY` against the row's own box,
 * and `getBoundingClientRect` is stubbed per row so "above the middle" is a
 * fact the test states rather than a coincidence of layout.
 */
async function drag(from: string, to: string, half: 'top' | 'bottom'): Promise<void> {
  const src = rowOf(from);
  const dst = rowOf(to);
  dst.getBoundingClientRect = () => ({ top: 100, height: 40, bottom: 140 }) as DOMRect;
  const clientY = half === 'top' ? 110 : 130;
  const dataTransfer = {
    setData: noop,
    getData: () => from,
    types: ['application/x-switchboard-card'],
    effectAllowed: '',
  };
  await act(async () => {
    src.dispatchEvent(
      Object.assign(new MouseEvent('dragstart', { bubbles: true }), { dataTransfer })
    );
  });
  await act(async () => {
    dst.dispatchEvent(
      Object.assign(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY }), {
        dataTransfer,
      })
    );
  });
  await act(async () => {
    dst.dispatchEvent(
      Object.assign(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY }), {
        dataTransfer,
      })
    );
  });
}

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // the rail persists its collapsed set and width through the ui blob; a
  // leftover from another file's mount would collapse the group under test
  uiDelete(['railCollapsed', 'railWidth']);
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = undefined as unknown as Root;
    await act(async () => r.unmount());
  }
  host.remove();
});

describe('reordering the plain sessions by dragging (#559)', () => {
  it('paints them in the order the user arranged, not the order it arrived', async () => {
    await mount({
      sessions: [session('a'), session('b'), session('c')],
      order: ['c', 'a', 'b'],
    });
    expect(painted()).toEqual(['c', 'a', 'b']);
  });

  it('a drop on the TOP half of a row lands the session above it', async () => {
    const m = await mount({
      sessions: [session('a'), session('b'), session('c')],
    });
    await drag('c', 'a', 'top');
    expect(m.reorder).toHaveBeenCalledWith(PLAIN, ['c', 'a', 'b']);
  });

  it('a drop on the BOTTOM half lands it below', async () => {
    const m = await mount({
      sessions: [session('a'), session('b'), session('c')],
    });
    await drag('a', 'b', 'bottom');
    expect(m.reorder).toHaveBeenCalledWith(PLAIN, ['b', 'a', 'c']);
  });

  it('draws the insertion line on the row and side the drop will use', async () => {
    await mount({
      sessions: [session('a'), session('b'), session('c')],
    });
    const src = rowOf('c');
    const dst = rowOf('a');
    dst.getBoundingClientRect = () => ({ top: 100, height: 40, bottom: 140 }) as DOMRect;
    const dataTransfer = { setData: noop, getData: () => 'c', types: [], effectAllowed: '' };
    await act(async () => {
      src.dispatchEvent(
        Object.assign(new MouseEvent('dragstart', { bubbles: true }), { dataTransfer })
      );
    });
    await act(async () => {
      dst.dispatchEvent(
        Object.assign(
          new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: 105 }),
          { dataTransfer }
        )
      );
    });
    expect(dst.getAttribute('data-drop-edge')).toBe('before');
    expect(dst.querySelector('[data-drop-line="before"]')).not.toBeNull();
  });

  it('offers NO line, and no reorder, for a drop that would change nothing', async () => {
    const m = await mount({
      sessions: [session('a'), session('b')],
    });
    // `a` dropped above `a` is the same list back
    await drag('a', 'a', 'top');
    expect(m.reorder).not.toHaveBeenCalled();
    expect(host.querySelector('[data-drop-line]')).toBeNull();
  });

  it('a session an older version had in a group moves among the others like any of them (issue 2257)', async () => {
    const m = await mount({ sessions: [session('a', 'g1'), session('b'), session('c', 'g2')] });
    await drag('c', 'a', 'top');
    expect(m.reorder).toHaveBeenCalledWith(PLAIN, ['c', 'a', 'b']);
  });

  describe('and §5.8\u2019s pin, which wins', () => {
    it('will not let a drag displace a pinned session from the top', async () => {
      const m = await mount({
        sessions: [session('a'), session('b'), session('c')],
        pinned: ['a'],
      });
      expect(painted()).toEqual(['a', 'b', 'c']);
      // dropped above the pinned row, `c` gets as far as the pin allows
      await drag('c', 'a', 'top');
      expect(m.reorder).toHaveBeenCalledWith(PLAIN, ['a', 'c', 'b']);
    });

    it('offers nothing at all when the pin leaves the row where it already is', async () => {
      const m = await mount({
        sessions: [session('a'), session('b')],
        pinned: ['a'],
      });
      await drag('b', 'a', 'top');
      expect(m.reorder).not.toHaveBeenCalled();
    });
  });
});

// REORDERING FROM THE KEYBOARD IS NOT ON THIS MENU ANY MORE (#1168).
//
// "Move up" and "Move down" were two items on the session's right-click menu
// here, and six tests of them stood in this place. The owner chose one short
// session menu for both placements, and the pair went. The keyboard still has
// its way: `Ctrl+Alt+Up` / `Ctrl+Alt+Down` and the two "Move session" commands
// in the command list, which go through the store's `reorderSession` — whose
// own tests (store/session-store.test.ts, lib/session-voice.test.ts and
// lib/command-set.test.ts) hold every claim the six made: the order written,
// the ends of the list, the pin, and the sentence spoken.
describe('the session menu and order (issue 1168)', () => {
  it('offers no Move up or Move down: order is by dragging, or by the chord', async () => {
    await mount({ sessions: [session('a'), session('b'), session('c')] });
    await act(async () => {
      rowOf('b').dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      );
    });
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu).not.toBeNull();
    expect(menu.querySelector('[data-order-item]')).toBeNull();
    expect(menu.textContent).not.toContain('Move up');
    expect(menu.textContent).not.toContain('Move down');
  });
});

describe('a drop on the empty part of the list (issue 2257)', () => {
  it('changes nothing: there is no group to take a session out of', async () => {
    const { reorder } = await mount({ sessions: [session('a', 'g1'), session('b')] });
    const dataTransfer = { setData: noop, getData: () => 'a', types: ['application/x-switchboard-card'], effectAllowed: '' };
    const nav = host.querySelector<HTMLElement>('nav')!;
    const over = Object.assign(new MouseEvent('dragover', { bubbles: true, cancelable: true }), { dataTransfer });
    await act(async () => void nav.dispatchEvent(over));
    expect(over.defaultPrevented).toBe(false);
    await act(async () => {
      nav.dispatchEvent(Object.assign(new MouseEvent('drop', { bubbles: true, cancelable: true }), { dataTransfer }));
    });
    expect(reorder).not.toHaveBeenCalled();
    expect(painted()).toEqual(['a', 'b']);
  });
});

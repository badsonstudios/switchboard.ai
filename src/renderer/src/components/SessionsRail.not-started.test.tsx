// @vitest-environment jsdom
// #687 — the row for a card main has never heard of.
//
// The STORE half (how such a row gets into `props.sessions` at all, and the
// dedupe that stops a card main DOES know about getting a second one) is tested
// in `store/session-store.test.ts`; the PAINT half (the idle ramp, the label) is
// `lib/rail-view.test.ts`. This file owns the third thing, which only a mounted
// rail can answer: which of the row's own actions are still offered.
//
// The rule under test is not "not-started rows are read-only". It is narrower
// and it is the honest one: an action is withdrawn exactly when its main-side
// handler would silently do nothing.
//
//   * `sessions:renameCard`      -> `if (prior) upsert(...)`     nothing
//   * `groups:setSessionGroup`   -> `if (!s) return`             nothing
//   * pin, close, reorder, both policy sets -> renderer state    everything
//
// A card that DOES have a record and is merely suspended keeps all of it, and
// the last test here is that control: without it this file would pass just as
// well against a rail that greyed out Rename for everybody.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import i18next from 'i18next';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { RailSession } from '../model/types';
import { initI18nForTests } from '../i18n/test-i18n';
import { uiDelete } from '../lib/ui-state';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};

let host: HTMLDivElement;
let root: Root;

/** see the reorder file: a token rather than `#rrggbb`, for the lint rule */
/** a card main knows about, sitting idle — the control */
const known = (id: string, over: Partial<RailSession> = {}): RailSession => ({
  id,
  title: id,
  status: 'suspended',
  folder: `C:\\p\\${id}`,
  ...over,
});

/** a card whose `sessions:create` was refused, exactly as the store mints it */
const notStarted = (id: string, over: Partial<RailSession> = {}): RailSession => ({
  id,
  title: id,
  status: 'not-started',
  folder: `C:\\p\\${id}`,
  ...over,
});

interface Mounted {
  rename: ReturnType<typeof vi.fn>;
  reorder: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  pin: ReturnType<typeof vi.fn>;
}

async function mount(sessions: RailSession[]): Promise<Mounted> {
  const rename = vi.fn();
  const reorder = vi.fn();
  const close = vi.fn();
  const pin = vi.fn();
  await act(async () => {
    root.render(
      <SessionsRail
        sessions={sessions}
        needing={new Set<string>()}
        palette={['var(--status-working)']}
        selectedId={null}
        pinned={new Set<string>()}
        plainOrder={[]}
        onReorder={reorder}
        onRename={rename}
        onFocus={noop}
        onDiff={noop}
        onClose={close}
        onTogglePin={pin}
      />
    );
  });
  return { rename, reorder, close, pin };
}

const rowOf = (id: string): HTMLElement =>
  host.querySelector<HTMLElement>(`[data-rail-open="${id}"]`)!.closest<HTMLElement>('.rail-row')!;

/** the dataTransfer a rail-row drag carries; jsdom supplies none */
const transfer = (): unknown => ({
  setData: noop,
  getData: () => '',
  types: ['application/x-switchboard-card'],
  effectAllowed: '',
});

/** open a row's context menu */
async function openMenu(id: string): Promise<void> {
  await act(async () => {
    rowOf(id).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  });
}

/**
 * A menu item by its i18n KEY.
 *
 * Found by its visible label rather than a test id — the four top items are
 * rendered from one array, and a hook added only for the test is a hook that
 * can drift from what the user sees. The label is resolved through the same
 * i18next singleton the component reads, so the lookup cannot go stale when the
 * wording changes (and does not have to spell an ellipsis into the source).
 */
function item(key: string): HTMLElement | undefined {
  const label = i18next.t(key);
  return Array.from(document.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')).find(
    (el) => el.textContent?.trim() === label
  );
}

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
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

describe('a not-started row is in the rail at all (#687)', () => {
  it('paints a row for a card main has never heard of', async () => {
    await mount([known('a'), notStarted('ghost')]);
    // the assertion the whole issue is about: the Sessions list is the complete
    // inventory, which it was not while this card had no row
    expect(host.querySelector('[data-rail-open="ghost"]')).not.toBeNull();
  });
});

describe('the actions a not-started row keeps (#687)', () => {
  it('offers Close, and calls it', async () => {
    const m = await mount([notStarted('ghost')]);
    await openMenu('ghost');
    const close = item('rail.menuClose')!;
    expect(close.getAttribute('aria-disabled')).toBe('false');
    await act(async () => close.click());
    expect(m.close).toHaveBeenCalledWith('ghost');
  });

  it('offers Pin, and calls it — the pin set is renderer state', async () => {
    const m = await mount([notStarted('ghost')]);
    await openMenu('ghost');
    const pin = item('rail.menuPin')!;
    expect(pin.getAttribute('aria-disabled')).toBe('false');
    await act(async () => pin.click());
    expect(m.pin).toHaveBeenCalledWith('ghost');
  });
});

describe('the actions a not-started row withdraws (#687)', () => {
  it('dims Rename, and a click on it does nothing', async () => {
    const m = await mount([notStarted('ghost')]);
    await openMenu('ghost');
    const rename = item('rail.menuRename')!;
    expect(rename.getAttribute('aria-disabled')).toBe('true');

    // ARIA-DISABLED IS A CLAIM; this is the fact. A button that announces
    // itself unavailable and still runs is the worse of the two bugs, because
    // nothing on screen would show that the rename was dropped.
    await act(async () => rename.click());
    expect(m.rename).not.toHaveBeenCalled();
    // ...and the menu is still up: the click was declined, not handled
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    // no inline edit field was armed either
    expect(host.querySelector('input')).toBeNull();
  });

  it('keeps Rename focusable — the arrow walk must not stop dead on it', async () => {
    // `aria-disabled` and not `disabled`, the same rule the reorder items
    // follow: the menu's arrow walk collects `[role^="menuitem"]` and focuses
    // them, and `focus()` on a disabled button does nothing at all.
    await mount([notStarted('ghost')]);
    await openMenu('ghost');
    const rename = item('rail.menuRename')!;
    expect(rename.hasAttribute('disabled')).toBe(false);
    rename.focus();
    expect(document.activeElement).toBe(rename);
  });

  it('does not arm the rename field on DOUBLE-CLICK either', async () => {
    // The second door to the same edit box. Review caught that gating only the
    // menu item would move the silent no-op behind a gesture with no label on
    // it — the field would open, take the typing, and the next refresh would
    // paint the old name back.
    await mount([notStarted('ghost')]);
    await act(async () => {
      rowOf('ghost').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(host.querySelector('input')).toBeNull();
  });

  it('...but a card main knows about still renames on double-click', async () => {
    await mount([known('a')]);
    await act(async () => {
      rowOf('a').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(host.querySelector('input')).not.toBeNull();
  });

  it('...but it can be dragged up and down like any row: where it stands is the list’s, not main’s', async () => {
    const m = await mount([known('a'), notStarted('ghost')]);
    const to = rowOf('a');
    to.getBoundingClientRect = () => ({ top: 100, height: 40, bottom: 140 }) as DOMRect;
    const fire = (type: string, on: HTMLElement): Promise<void> =>
      act(async () => {
        on.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientY: 105 }), { dataTransfer: transfer() }));
      });
    await fire('dragstart', rowOf('ghost'));
    await fire('dragover', to);
    await fire('drop', to);
    expect(m.reorder).toHaveBeenCalledWith(expect.objectContaining({ of: 'own' }), ['ghost', 'a']);
  });
});

describe('the control: a card main DOES know about keeps everything', () => {
  it('a suspended row renames', async () => {
    // Without this test the file would pass against a rail that had simply
    // greyed out Rename for every row.
    await mount([known('a')]);
    await openMenu('a');

    const rename = item('rail.menuRename')!;
    expect(rename.getAttribute('aria-disabled')).toBe('false');
  });
});

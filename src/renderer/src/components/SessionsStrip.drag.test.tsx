// @vitest-environment jsdom
// Dragging on the sessions strip (#1143).
//
// One drag: a pill sideways, among the pills. The claims worth pinning are the
// ones a drag can get wrong quietly: that the line is only ever drawn where a
// drop would really do something, that the drop does what the line said, and that
// a drag that is not a pill's is never read as one.
//
// jsdom has no drag machinery, so the events are synthesized — as in the rail's
// own reorder tests — and each entry's box is stated rather than laid out.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import type React from 'react';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { SessionsStrip } from './SessionsStrip';
import { stripBox, stripOrder } from './test-strip-order';
import { DND_TYPE } from '../lib/rail-dnd';
import { setDraggedCard } from '../lib/drag-context';
import { RailSession } from '../model/types';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
const noop = (): void => {};

const BOX = stripBox('p-a', 'Alpha', 'var(--status-working)', ['in-a', 'in-b']);

const s = (id: string, over: Partial<RailSession> = {}): RailSession => ({
  id,
  title: id,
  status: 'idle',
  ...over,
});

/** two sessions in a project, and four plain ones */
const SESSIONS: RailSession[] = ['in-a', 'in-b', 'p1', 'p2', 'p3', 'p4'].map((id) => s(id));

type StripProps = React.ComponentProps<typeof SessionsStrip>;

async function mount(
  over: Partial<StripProps> = {},
  sessions: RailSession[] = SESSIONS,
  pinnedIds: string[] = []
): Promise<HTMLElement> {
  let host = document.body.querySelector<HTMLElement>('[data-test-host]');
  if (!root || !host) {
    host = document.createElement('div');
    host.dataset.testHost = '';
    document.body.appendChild(host);
    root = createRoot(host);
  }
  const pinned = new Set(pinnedIds);
  await act(async () => {
    root!.render(
      <SessionsStrip
        shown
        folded={new Set()}
        urgency={new Map()}
        projects={[BOX.project]}
        order={stripOrder(sessions, [BOX], pinned)}
        needing={new Set()}
        pinned={pinned}
        onNewSession={noop}
        onFocus={noop}
        onClose={noop}
        onDiff={noop}
        onRename={noop}
        onTogglePin={noop}
        onOpenAll={noop}
        onPlace={noop}
        onReorder={noop}
        {...over}
      />
    );
  });
  return host;
}

const by = (host: HTMLElement, sel: string, attr: string, want: string): HTMLElement =>
  Array.from(host.querySelectorAll<HTMLElement>(sel)).find((el) => el.getAttribute(attr) === want)!;
const pill = (host: HTMLElement, id: string): HTMLElement =>
  by(host, '[data-strip-pill]', 'data-strip-pill', id);
const project = (host: HTMLElement): HTMLElement => host.querySelector<HTMLElement>('[data-strip-project]')!;

/** every target is 200px wide starting at x=1000: "left half" and "right half"
 *  are then facts the test states, not accidents of layout */
const LEFT = 1050;
const RIGHT = 1150;
const boxed = (el: HTMLElement): HTMLElement => {
  el.getBoundingClientRect = () =>
    ({ left: 1000, right: 1200, top: 0, bottom: 43, width: 200, height: 43 }) as DOMRect;
  return el;
};

function transfer(type: string, payload: string): object {
  return {
    setData: noop,
    // Chromium's protected mode: the payload is unreadable until the drop
    getData: (t: string) => (t === type ? payload : ''),
    types: [type],
    effectAllowed: '',
    dropEffect: '',
  };
}
async function fire(
  el: HTMLElement,
  type: string,
  dataTransfer: object,
  clientX = 0
): Promise<MouseEvent> {
  const ev = Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX }), {
    dataTransfer,
  });
  await act(async () => {
    el.dispatchEvent(ev);
  });
  return ev;
}

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  setDraggedCard(null);
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
});

describe('dragging a pill sideways', () => {
  it('shows a line on the side it would land, and hands back the whole new order', async () => {
    const orders: string[][] = [];
    const host = await mount({ onReorder: (_place, ids) => orders.push(ids) });
    const dt = transfer(DND_TYPE, 'p1');
    await fire(pill(host, 'p1'), 'dragstart', dt);

    const over = await fire(boxed(pill(host, 'p3')), 'dragover', dt, RIGHT);
    expect(over.defaultPrevented).toBe(true);
    expect(pill(host, 'p3').dataset.dropEdge).toBe('after');
    expect(pill(host, 'p3').querySelector('[data-drop-line="after"]')).not.toBeNull();

    await fire(pill(host, 'p3'), 'drop', dt, RIGHT);
    expect(orders).toEqual([['p2', 'p3', 'p1', 'p4']]);
  });

  it('draws no line beside its own neighbour, where it already is', async () => {
    const orders: unknown[] = [];
    const host = await mount({ onReorder: (...a) => orders.push(a) });
    const dt = transfer(DND_TYPE, 'p2');
    await fire(pill(host, 'p2'), 'dragstart', dt);
    const over = await fire(boxed(pill(host, 'p1')), 'dragover', dt, RIGHT); // after p1: unchanged
    expect(over.defaultPrevented).toBe(false);
    expect(host.querySelector('[data-drop-line]')).toBeNull();
    await fire(pill(host, 'p1'), 'drop', dt, RIGHT);
    expect(orders).toEqual([]);
  });

  it('settles against a pinned pill rather than going past it', async () => {
    // p1 is pinned, so it is first. Dropping p4 before it cannot put p4 ahead of
    // a pin: the furthest it goes is straight after it.
    const orders: string[][] = [];
    const host = await mount({ onReorder: (_place, ids) => orders.push(ids) }, SESSIONS, ['p1']);
    const dt = transfer(DND_TYPE, 'p4');
    await fire(pill(host, 'p4'), 'dragstart', dt);
    await fire(boxed(pill(host, 'p1')), 'dragover', dt, LEFT);
    await fire(pill(host, 'p1'), 'drop', dt, LEFT);
    expect(orders).toEqual([['p1', 'p4', 'p2', 'p3']]);
  });

  it('the line moves with the pointer and leaves when the pointer does', async () => {
    const host = await mount();
    const dt = transfer(DND_TYPE, 'p1');
    await fire(pill(host, 'p1'), 'dragstart', dt);
    await fire(boxed(pill(host, 'p3')), 'dragover', dt, RIGHT);
    await fire(boxed(pill(host, 'p4')), 'dragover', dt, RIGHT);
    // (jsdom fires no dragleave of its own; the next target claiming the line is
    // what a real pointer moving on does too)
    expect(host.querySelectorAll('[data-drop-line]')).toHaveLength(1);
    expect(pill(host, 'p4').dataset.dropEdge).toBe('after');

    await fire(pill(host, 'p4'), 'dragleave', dt);
    expect(host.querySelector('[data-drop-line]')).toBeNull();
  });

  it('a drag that is abandoned leaves nothing behind', async () => {
    const host = await mount();
    const dt = transfer(DND_TYPE, 'p1');
    await fire(pill(host, 'p1'), 'dragstart', dt);
    await fire(boxed(pill(host, 'p3')), 'dragover', dt, RIGHT);
    await fire(pill(host, 'p1'), 'dragend', dt);
    expect(host.querySelector('[data-drop-line]')).toBeNull();
  });
});

describe('what a pill cannot be dropped on', () => {
  it('a project takes nothing: who is in it is what its PM started', async () => {
    const orders: unknown[] = [];
    const host = await mount({ onReorder: (_place, ids) => orders.push(ids) });
    expect(project(host).draggable).toBe(false);
    const dt = transfer(DND_TYPE, 'p2');
    await fire(pill(host, 'p2'), 'dragstart', dt);
    for (const x of [LEFT, RIGHT]) {
      const over = await fire(boxed(project(host)), 'dragover', dt, x);
      expect(over.defaultPrevented).toBe(false);
      await fire(project(host), 'drop', dt, x);
    }
    expect(host.querySelector('[data-drop-line]')).toBeNull();
    expect(orders).toEqual([]);
  });
});

describe('a drag that ends where the strip cannot see it', () => {
  it('is not remembered: the next drag is the next drag', async () => {
    // p2 is picked up, and then its pill is gone: its session was closed.
    // `dragend` goes to the element the drag started on, which no longer exists,
    // so the pill's own handler never runs. The window hears it wherever it is.
    const orders: unknown[] = [];
    const over: Partial<StripProps> = { onReorder: (_place, ids) => orders.push(ids) };
    const host = await mount(over);
    await fire(pill(host, 'p2'), 'dragstart', transfer(DND_TYPE, 'p2'));
    await mount(over, SESSIONS.filter((x) => x.id !== 'p2'));
    await act(async () => {
      window.dispatchEvent(new Event('dragend'));
    });
    await mount(over); // the session is back

    // something else that carries the type, and did not start on this strip
    const other = transfer(DND_TYPE, 'elsewhere');
    const at = await fire(boxed(pill(host, 'p4')), 'dragover', other, RIGHT);
    expect(at.defaultPrevented).toBe(false);
    await fire(pill(host, 'p4'), 'drop', other, RIGHT);
    expect(orders).toEqual([]);
  });

  it('and even un-ended, a drag that is not ours is never taken for the last one that was', async () => {
    // the belt to the braces above: the ref is believed only for a drag that
    // carries the strip's own type
    const orders: unknown[] = [];
    const host = await mount({ onReorder: (_place, ids) => orders.push(ids) });
    await fire(pill(host, 'p1'), 'dragstart', transfer(DND_TYPE, 'p1')); // …and never ended

    setDraggedCard('p4');
    const tab = transfer('text/plain', '');
    // over a pill: a workspace tab is not a reorder, and p1 must not be moved
    const overPill = await fire(boxed(pill(host, 'p3')), 'dragover', tab, RIGHT);
    expect(overPill.defaultPrevented).toBe(false);
    expect(host.querySelector('[data-drop-line]')).toBeNull();
    await fire(pill(host, 'p3'), 'drop', tab, RIGHT);
    expect(orders).toEqual([]);
  });
});

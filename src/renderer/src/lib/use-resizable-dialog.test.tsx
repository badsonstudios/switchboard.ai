// @vitest-environment jsdom
// A dialog the user can resize by dragging (#1630).
//
// The pure parts (bounds, the size a drag reaches, the stored shape) are pinned
// directly. The hook is pinned through a minimal dialog with stubbed geometry —
// jsdom lays nothing out, so the box reports whatever size the test says it
// has, which is exactly what the hook reads when a drag starts.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import {
  boundsFor,
  clampSize,
  DIALOG_SIZES_KEY,
  dragSize,
  getStoredDialogSize,
  parseDialogSize,
  scrimPaddingTopFor,
  storeDialogSize,
  useResizableDialog,
} from './use-resizable-dialog';
import { loadUiState } from './ui-state';
import { initI18nForTests } from '../i18n/test-i18n';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let store: Record<string, unknown> = {};

function stubBridge(initial: Record<string, unknown> = {}): void {
  store = { ...initial };
  (window as unknown as { switchboard: unknown }).switchboard = {
    workspace: {
      getUi: async () => store,
      setUi: (v: Record<string, unknown>) => {
        store = JSON.parse(JSON.stringify(v)) as Record<string, unknown>;
      },
    },
  };
}

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});

beforeEach(async () => {
  stubBridge();
  await loadUiState();
});

describe('boundsFor', () => {
  it('is 420x320 at least and 94% x 90% of the window at most', () => {
    expect(boundsFor({ innerWidth: 1024, innerHeight: 768 })).toEqual({
      minW: 420,
      minH: 320,
      maxW: 962,
      maxH: 691,
    });
  });

  it('lets the minimum give way on a window too small for it, so the box never outgrows the window', () => {
    const b = boundsFor({ innerWidth: 400, innerHeight: 300 });
    expect(b.maxW).toBe(376);
    expect(b.minW).toBe(376);
    expect(b.maxH).toBe(270);
    expect(b.minH).toBe(270);
  });
});

describe('dragSize', () => {
  const b = boundsFor({ innerWidth: 1024, innerHeight: 768 });
  const start = { w: 560, h: 400 };

  it('the right edge changes only the width, by twice the pointer for a centred dialog', () => {
    expect(dragSize('right', start, 50, 999, b)).toEqual({ w: 660, h: 400 });
  });

  it('the bottom edge changes only the height, by the pointer', () => {
    expect(dragSize('bottom', start, 999, 30, b)).toEqual({ w: 560, h: 430 });
  });

  it('the corner changes both', () => {
    expect(dragSize('corner', start, 50, 30, b)).toEqual({ w: 660, h: 430 });
  });

  it("the right edge leaves a height that is still the content's alone", () => {
    expect(dragSize('right', start, 50, 999, b, 2, true)).toEqual({ w: 660 });
    // ...and the bottom edge or the corner fixes it
    expect(dragSize('bottom', start, 0, 30, b, 2, true)).toEqual({ w: 560, h: 430 });
    expect(dragSize('corner', start, 50, 30, b, 2, true)).toEqual({ w: 660, h: 430 });
  });

  it('a dialog anchored at its start edge grows by the pointer alone', () => {
    expect(dragSize('right', start, 50, 0, b, 1)).toEqual({ w: 610, h: 400 });
  });

  it('stops at the bounds both ways', () => {
    expect(dragSize('corner', start, 5000, 5000, b)).toEqual({ w: 962, h: 691 });
    expect(dragSize('corner', start, -5000, -5000, b)).toEqual({ w: 420, h: 320 });
  });

  it('rounds to whole pixels', () => {
    expect(clampSize({ w: 500.4, h: 400.6 }, b)).toEqual({ w: 500, h: 401 });
  });
});

describe('the stored size', () => {
  it('reads back what it wrote, per dialog, and keeps the other dialogs when one is forgotten', () => {
    storeDialogSize('a', { w: 500, h: 400 });
    storeDialogSize('b', { w: 600, h: 450 });
    expect(getStoredDialogSize('a')).toEqual({ w: 500, h: 400 });
    storeDialogSize('a', null);
    expect(getStoredDialogSize('a')).toBeNull();
    expect(getStoredDialogSize('b')).toEqual({ w: 600, h: 450 });
    expect(store[DIALOG_SIZES_KEY]).toEqual({ b: { w: 600, h: 450 } });
  });

  it('treats anything but a positive width, and a positive or absent height, as never resized', () => {
    const junk = [
      undefined,
      null,
      'big',
      3,
      [],
      { h: 400 },
      { w: '500', h: 400 },
      { w: -1, h: 400 },
      { w: 0, h: 1 },
      { w: Infinity, h: 1 },
      { w: 500, h: 'tall' },
      { w: 500, h: 0 },
      { w: 500, h: null },
    ];
    for (const raw of junk) expect(parseDialogSize(raw)).toBeNull();
    expect(parseDialogSize({ w: 500.2, h: 400 })).toEqual({ w: 500, h: 400 });
    expect(parseDialogSize({ w: 500 })).toEqual({ w: 500 });
  });

  it('stores a width-only size without a height', () => {
    storeDialogSize('a', { w: 500 });
    expect(store[DIALOG_SIZES_KEY]).toEqual({ a: { w: 500 } });
    expect(getStoredDialogSize('a')).toEqual({ w: 500 });
  });

  it('survives a blob whose map is the wrong shape', async () => {
    stubBridge({ [DIALOG_SIZES_KEY]: 'nonsense' });
    await loadUiState();
    expect(getStoredDialogSize('mcp')).toBeNull();
    storeDialogSize('mcp', { w: 500, h: 400 });
    expect(store[DIALOG_SIZES_KEY]).toEqual({ mcp: { w: 500, h: 400 } });
  });
});

describe('scrimPaddingTopFor', () => {
  it('is the usual top padding until the dialog is resized', () => {
    expect(scrimPaddingTopFor(null)).toBe('10vh');
    expect(scrimPaddingTopFor(null, '5vh')).toBe('5vh');
  });

  it('centres a tall dialog instead of pushing it off the bottom', () => {
    const css = scrimPaddingTopFor({ w: 600, h: 700 });
    expect(css).toContain('700px');
    expect(css).toContain('10vh');
    expect(css.startsWith('max(0px, min(')).toBe(true);
  });
});

// ── the hook, in a minimal dialog ────────────────────────────────────────────

function Harness(props: { name?: string }): React.JSX.Element {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const sizing = useResizableDialog({
    name: props.name ?? 'test',
    ref,
    defaultInlineSize: 'min(560px, 94vw)',
    defaultMaxBlockSize: '80vh',
  });
  return (
    <div data-scrim style={{ paddingBlockStart: sizing.scrimPaddingTop }}>
      <div ref={ref} data-box style={sizing.style}>
        {sizing.handles}
      </div>
    </div>
  );
}

let host: HTMLDivElement;
let root: Root;
let doc: Document;

function mount(into: Document = document, name?: string): void {
  doc = into;
  host = into.createElement('div');
  into.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root.render(<Harness {...(name ? { name } : {})} />);
  });
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  host?.remove();
});

const box = (): HTMLElement => doc.querySelector<HTMLElement>('[data-box]')!;
const handle = (edge: string): HTMLElement => doc.querySelector<HTMLElement>(`[data-dialog-resize="${edge}"]`)!;

/** the box reports this size when a drag starts (jsdom lays nothing out) */
function boxIs(w: number, h: number): void {
  box().getBoundingClientRect = () =>
    ({ width: w, height: h, left: 0, top: 0, right: w, bottom: h, x: 0, y: 0, toJSON: () => ({}) });
}

function windowIs(win: Window, w: number, h: number): void {
  Object.defineProperty(win, 'innerWidth', { configurable: true, value: w });
  Object.defineProperty(win, 'innerHeight', { configurable: true, value: h });
}

/** `buttons`: what is held during the event. A move during a drag holds the
 *  primary button (1); the press itself and the release report what the spec says. */
function pointer(el: HTMLElement, type: string, x: number, y: number, buttons?: number): void {
  const win = el.ownerDocument.defaultView!;
  // jsdom may have no PointerEvent; React reads `pointerId` off whatever arrives
  const Ctor = (win as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? win.MouseEvent;
  const held = buttons ?? (type === 'pointermove' || type === 'pointerdown' ? 1 : 0);
  const ev = new Ctor(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: held });
  if ((ev as PointerEvent).pointerId === undefined || (ev as PointerEvent).pointerId === 0) {
    Object.defineProperty(ev, 'pointerId', { value: 1 });
  }
  act(() => {
    el.dispatchEvent(ev);
  });
}

function drag(edge: string, dx: number, dy: number): void {
  const h = handle(edge);
  pointer(h, 'pointerdown', 100, 100);
  pointer(h, 'pointermove', 100 + dx / 2, 100 + dy / 2);
  pointer(h, 'pointermove', 100 + dx, 100 + dy);
  pointer(h, 'pointerup', 100 + dx, 100 + dy);
}

describe('useResizableDialog', () => {
  beforeEach(() => {
    windowIs(window, 1024, 768);
  });

  it('draws the right edge, the bottom edge and the corner, and starts at the usual size', () => {
    mount();
    expect(handle('right')).toBeTruthy();
    expect(handle('bottom')).toBeTruthy();
    expect(handle('corner')).toBeTruthy();
    expect(box().style.inlineSize).toBe('min(560px, 94vw)');
    expect(box().style.maxBlockSize).toBe('80vh');
    expect(box().style.blockSize).toBe('');
    expect(handle('corner').title).toMatch(/double-click/i);
  });

  it('grows from the corner, and remembers the size when the drag ends', () => {
    mount();
    boxIs(560, 400);
    drag('corner', 50, 30);
    expect(box().style.inlineSize).toBe('660px');
    expect(box().style.blockSize).toBe('430px');
    expect(store[DIALOG_SIZES_KEY]).toEqual({ test: { w: 660, h: 430 } });
  });

  it('the edges each move one dimension', () => {
    mount();
    boxIs(560, 400);
    drag('right', 40, 200);
    expect(box().style.inlineSize).toBe('640px');
    // the height is still the content's: a width-only drag does not freeze it
    expect(box().style.blockSize).toBe('');
    expect(box().style.maxBlockSize).toBe('80vh');
    expect(store[DIALOG_SIZES_KEY]).toEqual({ test: { w: 640 } });
    boxIs(640, 400);
    drag('bottom', 200, -50);
    expect(box().style.inlineSize).toBe('640px');
    expect(box().style.blockSize).toBe('350px');
    // once the height has been dragged, the right edge keeps it
    boxIs(640, 350);
    drag('right', 10, 99);
    expect(box().style.inlineSize).toBe('660px');
    expect(box().style.blockSize).toBe('350px');
  });

  it('a jitter smaller than the dead zone is a click, not a resize', () => {
    mount();
    boxIs(560, 400);
    const h = handle('right');
    pointer(h, 'pointerdown', 100, 100);
    pointer(h, 'pointermove', 102, 101);
    pointer(h, 'pointerup', 102, 101);
    expect(store[DIALOG_SIZES_KEY]).toBeUndefined();
    expect(box().style.inlineSize).toBe('min(560px, 94vw)');
  });

  it('a cancelled pointer ends the drag where it got to', () => {
    mount();
    boxIs(560, 400);
    const h = handle('corner');
    pointer(h, 'pointerdown', 100, 100);
    pointer(h, 'pointermove', 150, 130);
    pointer(h, 'pointercancel', 150, 130);
    expect(store[DIALOG_SIZES_KEY]).toEqual({ test: { w: 660, h: 430 } });
    // and a later hover does nothing
    pointer(h, 'pointermove', 300, 300);
    expect(box().style.inlineSize).toBe('660px');
  });

  it('a move with the button no longer held ends a drag no release event reached', () => {
    mount();
    boxIs(560, 400);
    const h = handle('corner');
    pointer(h, 'pointerdown', 100, 100);
    pointer(h, 'pointermove', 150, 130);
    // the release happened somewhere this handle never heard about
    pointer(h, 'pointermove', 400, 400, 0);
    expect(box().style.inlineSize).toBe('660px');
    expect(store[DIALOG_SIZES_KEY]).toEqual({ test: { w: 660, h: 430 } });
    pointer(h, 'pointermove', 500, 500, 0);
    expect(box().style.inlineSize).toBe('660px');
  });

  it('stays within the bounds, and keeps the same caps in CSS for a window that shrinks later', () => {
    mount();
    boxIs(560, 400);
    drag('corner', 3000, 3000);
    expect(box().style.inlineSize).toBe('962px');
    expect(box().style.blockSize).toBe('691px');
    expect(box().style.maxInlineSize).toBe('94vw');
    expect(box().style.maxBlockSize).toBe('90vh');
    boxIs(962, 691);
    drag('corner', -3000, -3000);
    expect(box().style.inlineSize).toBe('420px');
    expect(box().style.blockSize).toBe('320px');
  });

  it('a press without a drag stores nothing', () => {
    mount();
    boxIs(560, 400);
    const h = handle('corner');
    pointer(h, 'pointerdown', 100, 100);
    pointer(h, 'pointerup', 100, 100);
    expect(store[DIALOG_SIZES_KEY]).toBeUndefined();
    expect(box().style.inlineSize).toBe('min(560px, 94vw)');
  });

  it('double-clicking the corner goes back to the usual size and forgets the stored one', () => {
    mount();
    boxIs(560, 400);
    drag('corner', 50, 30);
    expect(store[DIALOG_SIZES_KEY]).toEqual({ test: { w: 660, h: 430 } });
    act(() => {
      handle('corner').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(box().style.inlineSize).toBe('min(560px, 94vw)');
    expect(box().style.blockSize).toBe('');
    expect(store[DIALOG_SIZES_KEY]).toEqual({});
  });

  it('opens at the size it was left at', async () => {
    stubBridge({ [DIALOG_SIZES_KEY]: { test: { w: 700, h: 500 } } });
    await loadUiState();
    mount();
    expect(box().style.inlineSize).toBe('700px');
    expect(box().style.blockSize).toBe('500px');
    expect(doc.querySelector<HTMLElement>('[data-scrim]')!.style.paddingBlockStart).toContain('500px');
  });

  it('a right-to-left dialog grows when its end edge moves left', () => {
    mount();
    box().style.direction = 'rtl';
    boxIs(560, 400);
    drag('right', -50, 0);
    expect(box().style.inlineSize).toBe('660px');
  });

  it('measures against the window the dialog is in, not the main one (a popped-out window)', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const other = frame.contentWindow!;
    windowIs(other, 500, 400);
    try {
      mount(frame.contentDocument!);
      boxIs(440, 330);
      drag('corner', 3000, 3000);
      // 94% x 90% of the 500x400 window, not of the 1024x768 main one
      expect(box().style.inlineSize).toBe('470px');
      expect(box().style.blockSize).toBe('360px');
    } finally {
      act(() => {
        root.unmount();
      });
      frame.remove();
    }
  });
});

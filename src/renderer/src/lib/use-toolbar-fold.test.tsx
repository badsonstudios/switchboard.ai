// @vitest-environment jsdom
// The toolbar fold hook (issue 1973): the machinery three toolbars used to
// carry a copy of. The RULE is pinned in `diff-toolbar-fit.test.ts`; this pins
// what the hook does around it — measuring on every render, the hidden-tab
// guard, `tight`, the "…" width fallback, and the menu's open, close and focus.
//
// jsdom lays nothing out, so the toolbar reports the width the test gives it
// (`data-room`), and the "…" button measures 0, which is the case the 26 px
// fallback is for.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MORE_FALLBACK_PX, useToolbarFold, type ToolbarFold, type ToolbarParts } from './use-toolbar-fold';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return Number(this.dataset.room ?? 0);
    },
  });
});

afterAll(() => {
  if (clientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidth);
});

let root: Root | null = null;
let last: ToolbarFold<HTMLDivElement> | null = null;
let reads = 0;

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
  document.body.innerHTML = '';
  last = null;
  reads = 0;
});

/**
 * One fixed part of 100 px and two groups of 50 and 40 px, no gap or padding.
 * With the 8 px slack and "…" at 26 px: nothing folds from 198 px, one group
 * from 174, both below that, and `tight` below 126.
 */
const PARTS: ToolbarParts = { fixed: 100, fixedCount: 1, groups: [50, 40], pathMin: 0 };

function Bar(props: { room: number; parts: ToolbarParts | null }): React.JSX.Element {
  const fold = useToolbarFold<HTMLDivElement>(() => {
    reads += 1;
    return props.parts;
  });
  last = fold;
  return (
    <div ref={fold.barRef} data-room={props.room}>
      <button type="button" disabled />
      <button type="button" data-testid="first" />
      {fold.folded > 0 && <button type="button" ref={fold.moreRef} data-testid="more" onClick={fold.onMoreClick} />}
    </div>
  );
}

async function render(room: number, parts: ToolbarParts | null = PARTS): Promise<void> {
  if (!root) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(<Bar room={room} parts={parts} />));
}

describe('useToolbarFold', () => {
  it('folds the fewest groups that fit, in order, measuring on every render', async () => {
    await render(400);
    expect(last?.folded).toBe(0);
    expect(last?.tight).toBe(false);
    await render(190);
    expect(last?.folded).toBe(1);
    await render(150);
    expect(last?.folded).toBe(2);
    expect(last?.tight).toBe(false);
    await render(400);
    expect(last?.folded).toBe(0);
  });

  it('is `tight` only when everything is folded and the row still does not fit', async () => {
    await render(120);
    expect(last?.folded).toBe(2);
    expect(last?.tight).toBe(true);
    await render(150);
    expect(last?.tight).toBe(false);
  });

  it(`counts "…" at ${MORE_FALLBACK_PX} px until it has been measured`, async () => {
    // 100 + 40 + 26 = 166, + 8 slack = 174: the boundary moves if the fallback does
    await render(174);
    expect(last?.folded).toBe(1);
    await render(173);
    expect(last?.folded).toBe(2);
  });

  it('⚠️ a hidden tab (0 wide) is not a measurement: the last verdict stands, and nothing is read', async () => {
    await render(150);
    expect(last?.folded).toBe(2);
    const before = reads;
    await render(0);
    expect(last?.folded).toBe(2);
    expect(reads).toBe(before);
  });

  it('a `read` that answers null keeps the last verdict', async () => {
    await render(150);
    await render(400, null);
    expect(last?.folded).toBe(2);
  });

  it('"…" opens the menu under itself, a second press shuts it, and unfolding closes it', async () => {
    await render(150);
    const more = document.querySelector<HTMLButtonElement>('[data-testid="more"]');
    await act(async () => more?.click());
    expect(last?.menuAt).toEqual({ x: 0, y: 0 });
    await act(async () => more?.click());
    expect(last?.menuAt).toBeNull();
    await act(async () => more?.click());
    expect(last?.menuAt).not.toBeNull();
    await render(400);
    expect(last?.menuAt).toBeNull();
  });

  it('closeMenu(true) puts focus back on "…"', async () => {
    await render(150);
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="more"]')?.click());
    await act(async () => last?.closeMenu(true));
    expect(document.activeElement?.getAttribute('data-testid')).toBe('more');
  });

  it('refocus: "…" while it is there, else the first LIVE button (#1384 review)', async () => {
    await render(150);
    await act(async () => last?.refocus());
    expect(document.activeElement?.getAttribute('data-testid')).toBe('more');
    await render(400);
    await act(async () => last?.refocus());
    expect(document.activeElement?.getAttribute('data-testid')).toBe('first');
  });
});

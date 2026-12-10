// @vitest-environment jsdom
// The Settings focus keeper (#1745): focus that falls out of the dialog when
// the control holding it is greyed out or taken away comes back inside, and
// Escape still closes the dialog.
//
// jsdom does what a browser does on REMOVAL (focus goes to the body) but not
// on DISABLING (it leaves focus on the greyed control). The tests that grey a
// control out therefore blur it themselves, which is what Chromium does a
// moment later — the same stand-in `PushSection.test.tsx` uses.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { firstUsable, focusIsLost, useFocusKeeper } from './focus-keeper';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

interface HarnessProps {
  active: boolean;
  showRemove: boolean;
  busyOnly: boolean;
  greyFirst: boolean;
  onEscape: () => void;
}

function Harness(props: HarnessProps): React.JSX.Element {
  const box = React.useRef<HTMLDivElement | null>(null);
  useFocusKeeper(box, props.active, props.onEscape);
  return (
    <div ref={box} role="dialog" tabIndex={-1} data-k="box">
      <div data-settings-item="one">
        <input data-k="one-input" />
        {props.showRemove && <button data-k="one-remove" />}
      </div>
      <div data-settings-item="two">
        <button data-k="two-only" disabled={props.busyOnly} />
      </div>
      <div data-settings-item="three">
        <button data-k="three-a" disabled={props.greyFirst} />
        <button data-k="three-b" />
      </div>
    </div>
  );
}

let host: HTMLElement;
let root: Root | null = null;
const onEscape = vi.fn();
const base: HarnessProps = { active: true, showRemove: true, busyOnly: false, greyFirst: false, onEscape };

const el = (k: string): HTMLElement => host.querySelector<HTMLElement>(`[data-k="${k}"]`)!;

async function render(p: Partial<HarnessProps> = {}): Promise<void> {
  await act(async () => {
    root!.render(<Harness {...base} {...p} />);
  });
}

/**
 * Grey out the focused control `k`. jsdom will not blur a control that is
 * already greyed (it is no longer focusable), so the blur a browser does
 * afterwards is done first, in the same commit.
 */
async function greyOut(k: string, p: Partial<HarnessProps>): Promise<void> {
  await act(async () => {
    el(k).blur();
    root!.render(<Harness {...base} {...p} />);
  });
}

/** the keeper's second look runs a tick later */
async function tick(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  onEscape.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root!.unmount());
  root = null;
  host.remove();
});

describe('useFocusKeeper (#1745)', () => {
  it('a focused control that is taken away hands the keyboard to the next one in the same setting', async () => {
    await render();
    el('one-remove').focus();
    await render({ showRemove: false });
    await tick();
    expect(document.activeElement).toBe(el('one-input'));
  });

  it('a focused control greyed out under the keyboard: the dialog itself, not a neighbour that changes something', async () => {
    await render();
    el('three-a').focus();
    await greyOut('three-a', { greyFirst: true });
    await tick();
    // three-b is usable, and is still not where it goes: a greyed control
    // usually comes back, and a neighbour may be a radio or a box
    expect(document.activeElement).toBe(el('box'));
  });

  it('when nothing else in that setting is usable, the dialog itself', async () => {
    await render();
    el('two-only').focus();
    await greyOut('two-only', { busyOnly: true });
    await tick();
    expect(document.activeElement).toBe(el('box'));
  });

  it('a control greyed out while its press runs gets the keyboard back when it is usable again', async () => {
    await render();
    el('two-only').focus();
    await greyOut('two-only', { busyOnly: true });
    await tick();
    expect(document.activeElement).toBe(el('box'));
    await render({ busyOnly: false });
    await tick();
    expect(document.activeElement).toBe(el('two-only'));
  });

  it('...but not if you moved the keyboard yourself in between', async () => {
    await render();
    el('two-only').focus();
    await greyOut('two-only', { busyOnly: true });
    await tick();
    el('one-input').focus();
    await render({ busyOnly: false });
    await tick();
    expect(document.activeElement).toBe(el('one-input'));
  });

  it('...nor if you typed or clicked where it left you', async () => {
    for (const use of ['keydown', 'pointerdown']) {
      await render();
      el('two-only').focus();
      await greyOut('two-only', { busyOnly: true });
      await tick();
      expect(document.activeElement).toBe(el('box'));
      el('box').dispatchEvent(
        use === 'keydown' ? new KeyboardEvent('keydown', { key: 'a', bubbles: true }) : new Event('pointerdown', { bubbles: true })
      );
      await render({ busyOnly: false });
      await tick();
      expect(document.activeElement, use).toBe(el('box'));
    }
  });

  it("leaves a section's own placement alone", async () => {
    await render();
    el('one-remove').focus();
    // the section moves focus somewhere it prefers in the same commit
    el('three-b').focus();
    await render({ showRemove: false });
    await tick();
    expect(document.activeElement).toBe(el('three-b'));
  });

  it('Escape with focus on the page closes the dialog; any other key brings the keyboard back in', async () => {
    await render();
    (document.activeElement as HTMLElement | null)?.blur();
    expect(focusIsLost(document)).toBe(true);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onEscape).not.toHaveBeenCalled();
    // onto the dialog itself, so the Enter cannot press a control it was
    // never aimed at
    expect(document.activeElement).toBe(el('box'));
    (document.activeElement as HTMLElement).blur();
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(esc);
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(esc.defaultPrevented).toBe(true);
  });

  it('does nothing while the dialog is not the top one (a dialog over it owns the keyboard)', async () => {
    await render({ active: false });
    el('one-remove').focus();
    await render({ active: false, showRemove: false });
    await tick();
    expect(focusIsLost(document)).toBe(true);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onEscape).not.toHaveBeenCalled();
  });

  it('does nothing once unmounted', async () => {
    await render();
    await act(async () => root!.render(<div />));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onEscape).not.toHaveBeenCalled();
  });
});

describe('firstUsable', () => {
  it('skips greyed, hidden and out-of-tab-order controls, and unchosen radios', () => {
    const scope = document.createElement('div');
    scope.innerHTML =
      '<button disabled>a</button><div hidden><input></div><input type="hidden">' +
      '<button tabindex="-1">b</button><input type="radio" name="r"><select data-k="s"></select>';
    expect(firstUsable(scope)?.getAttribute('data-k')).toBe('s');
    // the CHOSEN radio of a group is a stop, as Tab has it
    scope.querySelector('input[type="radio"]')!.setAttribute('checked', '');
    expect(firstUsable(scope)?.getAttribute('type')).toBe('radio');
    expect(firstUsable(document.createElement('div'))).toBeNull();
  });
});

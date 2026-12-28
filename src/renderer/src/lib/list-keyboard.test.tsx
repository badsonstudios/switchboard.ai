// @vitest-environment jsdom
// The keyboard stays in the Sessions list when the row it was on goes (issue 2354).
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { keepKeyboardAt, useKeyboardStays } from './list-keyboard';

let host: HTMLDivElement;
let root: Root;

function List(props: { ids: string[]; dialog?: boolean }): React.JSX.Element {
  const ref = React.useRef<HTMLElement | null>(null);
  useKeyboardStays(ref);
  return (
    <>
      <nav ref={ref}>
        {props.ids.map((id) => (
          <button key={id} data-rail-open={id}>
            {id}
          </button>
        ))}
      </nav>
      {props.dialog && (
        <div role="dialog">
          <button data-ok />
        </div>
      )}
      <input data-elsewhere />
    </>
  );
}
const draw = (ids: string[], dialog = false): void => act(() => root.render(<List ids={ids} dialog={dialog} />));
const focus = (sel: string): void => host.querySelector<HTMLElement>(sel)!.focus();
const on = (): string | undefined => (document.activeElement as HTMLElement | null)?.dataset.railOpen;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('the keyboard in the Sessions list', () => {
  it('is on the row that took the place of the one that was closed, or on the last', () => {
    draw(['a', 'b', 'c']);
    focus('[data-rail-open="b"]');
    keepKeyboardAt('b');
    draw(['a', 'c']);
    expect(on()).toBe('c');
    keepKeyboardAt('c');
    draw(['a']);
    expect(on()).toBe('a');
  });

  it('is on the same row when that is still there, as a closed PM’s is', () => {
    draw(['a', 'pm', 'c']);
    keepKeyboardAt('pm');
    draw(['a', 'pm', 'c']);
    expect(on()).toBe('pm');
  });

  it('waits for the window that asks, and for the row of one that was added', () => {
    draw(['a'], true);
    focus('[data-ok]');
    keepKeyboardAt('new');
    draw(['a'], true);
    expect(on()).toBeUndefined();
    // the window has gone, and the row is not there yet
    draw(['a']);
    expect(on()).toBeUndefined();
    draw(['a', 'new']);
    expect(on()).toBe('new');
  });

  it('is left alone once the user, or the app, has put it somewhere else', () => {
    draw(['a', 'b']);
    keepKeyboardAt('b');
    focus('[data-elsewhere]');
    draw(['a']);
    host.querySelector<HTMLElement>('[data-elsewhere]')!.blur();
    draw(['a']);
    expect(on()).toBeUndefined();

    draw(['a', 'b']);
    keepKeyboardAt('b');
    window.dispatchEvent(new Event('pointerdown'));
    draw(['a']);
    expect(on()).toBeUndefined();
  });

  it('asks nothing of a window that has no list', () => {
    draw(['a']);
    act(() => root.render(<input data-elsewhere />));
    keepKeyboardAt('a');
    draw(['a']);
    expect(on()).toBeUndefined();
  });
});

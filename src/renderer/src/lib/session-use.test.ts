// @vitest-environment jsdom
// Being in a session is later than an old click in the list (issue 2193). The
// app's own focus, which it puts back where it was, is nobody being anywhere.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionStore } from '../store/session-store';
import { addPopoutWindow, resetPopoutWindows } from './popout-windows';
import type { Clicked } from './clicked-place';
import { watchSessionUse } from './session-use';

const group = (card: string): string => `
  <div class="dv-groupview" id="g-${card}">
    <div class="dv-tab dv-active-tab" tabindex="0"><div class="identity-tab" data-last-prompt-for="${card}">
      <b class="name"></b><button class="wait" data-dismiss-waiting="tab"></button><button class="close"></button>
    </div></div>
    <div class="dv-content-container"><textarea></textarea><button class="send"></button></div>
  </div>`;
const PAGE = `
  <nav><div data-project-card="web"><button data-project-toggle="web"></button></div><button data-rail-add-session></button></nav>
  ${group('a')}
  <div class="dv-groupview" id="file"><div class="dv-tab dv-active-tab"></div><div class="dv-content-container"><i></i></div></div>
  <div role="dialog"><textarea></textarea></div><div role="menu"><button role="menuitem"></button></div>`;

let now: Clicked;
const last = {
  read: (): Clicked => now,
  note: vi.fn((c: Clicked) => {
    now = c;
  }),
};
const B: Clicked = { project: 'web' };
let stop: () => void;
let frame: HTMLIFrameElement;

const at = (sel: string, doc = document): HTMLElement => doc.querySelector<HTMLElement>(sel)!;
const press = (el: Element, button = 0): boolean =>
  el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button }));
const key = (el: Element, k: string, over: KeyboardEventInit = {}): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...over }));

beforeEach(() => {
  document.body.innerHTML = PAGE;
  frame = document.createElement('iframe');
  document.body.appendChild(frame);
  resetPopoutWindows();
  sessionStore.setActiveCard('a');
  now = B;
  last.note.mockClear();
  stop = watchSessionUse(last);
});
afterEach(() => {
  stop();
  resetPopoutWindows();
  sessionStore.setActiveCard(null);
  document.body.innerHTML = '';
});

describe('the session in front takes an old click in the list back', () => {
  it.each<[string, () => void]>([
    ['a click in its panel', () => press(at('#g-a textarea'))],
    ['a click on a button in it', () => press(at('#g-a .send'))],
    ['a click on its tab, in front already', () => press(at('#g-a .name'))],
    ['a click on the word on its tab', () => press(at('#g-a .wait'))],
    ['typing in it', () => key(at('#g-a textarea'), 'x')],
    ['Tab into it', () => (key(at('[data-project-toggle]'), 'Tab'), at('#g-a textarea').focus())],
    ['Tab onto its tab', () => (key(at('[data-project-toggle]'), 'Tab'), at('#g-a .dv-tab').focus())],
    ['a shortcut that goes to it', () => (key(document.body, '1', { ctrlKey: true }), at('#g-a textarea').focus())],
  ])('%s', (_what, act) => {
    act();
    expect(now).toBeNull();
  });
});

describe('what leaves the click alone', () => {
  it.each<[string, () => void]>([
    ['focus the app puts back after a click on the header', () => (press(at('[data-project-toggle]')), at('#g-a textarea').focus())],
    ['the same after Enter on it, which Tab had reached', () => {
      key(at('nav'), 'Tab');
      at('[data-project-toggle]').focus();
      key(at('[data-project-toggle]'), 'Enter');
      at('#g-a textarea').focus();
    }],
    ['focus put back when the form is closed with Escape', () => (key(at('[role="dialog"] textarea'), 'Escape'), at('#g-a textarea').focus())],
    ['the + session button', () => press(at('[data-rail-add-session]'))],
    ['typing in the form', () => (press(at('[role="dialog"] textarea')), key(at('[role="dialog"] textarea'), 'x'))],
    ['a menu', () => press(at('[role="menuitem"]'))],
    ['a file', () => press(at('#file i'))],
    ['the ✕ of its tab', () => press(at('#g-a .close'))],
    ['the right button, which is a menu', () => press(at('#g-a .name'), 2)],
    ['a shortcut pressed while the keyboard is in it', () => (key(at('#g-a textarea'), 'Control'), key(at('#g-a textarea'), 'b', { ctrlKey: true }))],
  ])('%s', (_what, act) => {
    act();
    expect(now).toBe(B);
  });
});

describe('a session in a window of its own', () => {
  it('is the one last worked in, until somebody is in the main window’s again', () => {
    const win = frame.contentWindow!;
    win.document.body.innerHTML = group('p');
    addPopoutWindow(win);
    press(at('textarea', win.document));
    expect(now).toEqual({ session: 'p' });
    key(at('#g-a textarea'), 'x');
    expect(now).toBeNull();
    key(at('textarea', win.document), 'x');
    expect(now).toEqual({ session: 'p' });
    stop();
    now = B;
    press(at('textarea', win.document));
    expect(now).toBe(B);
  });
});

it('a key typed costs nothing once it is known where the user is', () => {
  const box = at('#g-a textarea');
  const looks = vi.spyOn(box, 'closest');
  key(box, 'x');
  expect(looks).toHaveBeenCalled();
  looks.mockClear();
  for (let i = 0; i < 50; i++) key(box, 'x');
  expect(looks).not.toHaveBeenCalled();
  // also with a window of its own open, when there is more to tell apart
  addPopoutWindow(frame.contentWindow!);
  key(box, 'x');
  looks.mockClear();
  for (let i = 0; i < 50; i++) key(box, 'x');
  expect(looks).not.toHaveBeenCalled();
  expect(last.note).toHaveBeenCalledTimes(1);
});

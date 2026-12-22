import { describe, expect, it } from 'vitest';
import { isPress, pageInputs } from './input';

describe("the reader's mouse and keys, for the page", () => {
  it('a click is a move, a press and a release where it happened', () => {
    expect(pageInputs({ type: 'down', x: 10.4, y: 20, clicks: 2 })).toEqual([
      { type: 'mouseDown', x: 10, y: 20, button: 'left', clickCount: 2, modifiers: [] },
    ]);
    expect(pageInputs({ type: 'move', x: 1, y: 2, held: true })).toEqual([
      { type: 'mouseMove', x: 1, y: 2, modifiers: ['leftbuttondown'] },
    ]);
  });
  it("a wheel turns the way the page expects, which is the other way from Electron's", () => {
    expect(pageInputs({ type: 'wheel', x: 0, y: 0, dx: 0, dy: 120 })[0]).toMatchObject({ type: 'mouseWheel', deltaY: -120 });
  });
  it('a letter is typed; a named key is pressed', () => {
    expect(pageInputs({ type: 'key', key: 'é' }).map((e) => [e.type, 'keyCode' in e && e.keyCode])).toEqual([
      ['keyDown', 'é'],
      ['char', 'é'],
      ['keyUp', 'é'],
    ]);
    expect(pageInputs({ type: 'key', key: 'ArrowDown' }).map((e) => e.type)).toEqual(['keyDown', 'keyUp']);
    expect(pageInputs({ type: 'key', key: 'Enter' }).map((e) => e.type)).toEqual(['keyDown', 'char', 'keyUp']);
  });
  it.each([
    null, undefined, 7, 'down', {}, { type: 'paste' }, { type: 'key' }, { type: 'key', key: 'Tab' }, { type: 'key', key: 'F5' },
    { type: 'key', key: 'toString' }, { type: 'key', key: String.fromCharCode(3) },
  ])('%j is nothing', (raw) => {
    expect(pageInputs(raw)).toEqual([]);
  });
  it('numbers from anywhere are made ones a page can be sent', () => {
    expect(pageInputs({ type: 'down', x: Number.NaN, y: 1e99, clicks: -4 })[0]).toMatchObject({ x: 0, y: 20_000, clickCount: 1 });
    expect(pageInputs({ type: 'move', x: '5', y: {} })[0]).toMatchObject({ x: 5, y: 0 });
  });
  it('only a release or an Enter can follow a link', () => {
    expect(isPress({ type: 'up' })).toBe(true);
    expect(isPress({ type: 'key', key: 'Enter' })).toBe(true);
    for (const other of [{ type: 'down' }, { type: 'move' }, { type: 'key', key: 'a' }, null]) expect(isPress(other)).toBe(false);
  });
});

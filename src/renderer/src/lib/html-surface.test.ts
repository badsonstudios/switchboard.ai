import { describe, expect, it } from 'vitest';
import { isHtmlFile } from '../../../shared/html-preview';
import { keyForPage, wheelForPage } from './html-surface';

const key = (name: string, held: string[] = []): ReturnType<typeof keyForPage> =>
  keyForPage({
    key: name,
    ctrlKey: held.includes('Ctrl') || held.includes('AltGraph'),
    altKey: held.includes('Alt') || held.includes('AltGraph'),
    metaKey: held.includes('Meta'),
    shiftKey: held.includes('Shift'),
    getModifierState: (m) => held.includes(m),
  });

describe('keys with a previewed page focused', () => {
  it.each([
    ['a', []],
    ['A', ['Shift']],
    [' ', []],
    ['ArrowDown', []],
    ['PageUp', []],
    ['Enter', []],
    // AltGr+Q on a German keyboard, which Windows says is Ctrl+Alt
    ['@', ['AltGraph']],
  ])('%s %j is typed into it', (name, held) => {
    expect(key(name, held)).toEqual({ type: 'key', key: name, shift: held.includes('Shift') });
  });
  it.each([
    ['w', ['Ctrl']],
    ['s', ['Ctrl']],
    ['v', ['Ctrl']],
    ['p', ['Ctrl', 'Shift']],
    ['c', ['Ctrl', 'Shift']],
    ['a', ['Ctrl', 'Alt']],
    ['k', ['Meta']],
    ['ArrowLeft', ['Alt']],
    ['Tab', []],
    ['F5', []],
    ['Shift', ['Shift']],
    ['toString', []],
  ])('%s %j stays with the app', (name, held) => {
    expect(key(name, held)).toBeNull();
  });
  it('Ctrl+A and Ctrl+C are done by us', () => {
    expect(key('a', ['Ctrl'])).toEqual({ type: 'select-all' });
    expect(key('C', ['Ctrl'])).toBe('copy');
  });
});

it('a wheel counted in lines or pages is turned into pixels', () => {
  const by = (deltaMode: number): unknown =>
    wheelForPage({ deltaX: 0, deltaY: 3, deltaMode, shiftKey: false }, { x: 1, y: 2 }, 400);
  expect(by(0)).toEqual({ type: 'wheel', x: 1, y: 2, dx: 0, dy: 3 });
  expect(by(1)).toMatchObject({ dy: 48 });
  expect(by(2)).toMatchObject({ dy: 1200 });
});

it.each([
  ['/p/a.html', true],
  ['/p/a.HTM', true],
  ['/p/a.xhtml', true],
  ['/p/a.html.bak', false],
  ['/p/html', false],
  ['/p/a.shtml', false],
])('%s is a web page: %s', (file, is) => {
  expect(isHtmlFile(file)).toBe(is);
});

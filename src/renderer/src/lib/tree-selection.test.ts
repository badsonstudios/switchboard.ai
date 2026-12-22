import { describe, expect, it } from 'vitest';
import { folderOf, NOTHING_SELECTED, select, selectionAfter, type TreeItem, type TreeSelection } from './tree-selection';

const ROWS: TreeItem[] = ['a', 'b', 'c', 'd'].map((n) => ({ path: `/p/${n}`, name: n, kind: n === 'a' ? 'dir' : 'file' }));
const [A, B, C, D] = ROWS;
const names = (s: TreeSelection): string => s.items.map((i) => i.name).join('');
const press = (s: TreeSelection, how: 'only' | 'toggle' | 'range', i: TreeItem): TreeSelection => select(s, how, i, ROWS);

describe('selecting rows', () => {
  it('one, more, fewer', () => {
    let s = press(NOTHING_SELECTED, 'only', B);
    s = press(s, 'toggle', D);
    expect(names(s)).toBe('bd');
    expect(names(press(s, 'toggle', B))).toBe('d');
    expect(names(press(s, 'only', A))).toBe('a');
  });

  it('a range goes from the last row pressed without Shift, however often', () => {
    let s = press(press(NOTHING_SELECTED, 'only', C), 'range', D);
    expect(names(s)).toBe('cd');
    s = press(s, 'range', A);
    expect(names(s)).toBe('abc');
    expect(names(press(NOTHING_SELECTED, 'range', B))).toBe('b');
  });

  it('follows a rename and drops what was deleted; anything else leaves it the same object', () => {
    const s = press(press(NOTHING_SELECTED, 'only', B), 'toggle', C);
    const renamed = selectionAfter(s, { type: 'moved', from: '/p/b', to: '/p/z' });
    expect(renamed.items.map((i) => [i.path, i.name])).toEqual([['/p/z', 'z'], ['/p/c', 'c']]);
    expect(names(selectionAfter(s, { type: 'gone', paths: ['/p/b'] }))).toBe('c');
    expect(selectionAfter(s, { type: 'gone', paths: ['/p/d'] })).toBe(s);
  });
});

it('folderOf keeps the slash of a drive and of the root', () => {
  expect(folderOf('/p/a/b.txt')).toBe('/p/a');
  expect(folderOf('/b.txt')).toBe('/');
  expect(folderOf('C:\\b.txt')).toBe('C:\\');
  expect(folderOf('C:\\p\\b.txt')).toBe('C:\\p');
});

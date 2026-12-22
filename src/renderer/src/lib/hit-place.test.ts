import { describe, expect, it } from 'vitest';
import { placeOf } from './hit-place';

const hit = { line: 3, column: 8, text: 'find me here', at: 5 };
//          columns: 1-based; the match is `me`, two spaces in
const LINE = '  find me here';
const file = (...lines: string[]): string => lines.join('\n');

describe('placeOf', () => {
  it.each<[string, string | null, number, number]>([
    ['saved: as main said', null, 3, 8],
    ['nothing moved', file('a', 'b', LINE), 3, 8],
    ['lines added above', file('n', 'n', 'a', 'b', LINE), 5, 8],
    ['lines taken away above', file(LINE), 1, 8],
    ['text put in front of it on its line', file('a', 'b', `xx${LINE}`), 3, 10],
    ['the nearest of two', file(LINE, 'a', 'b', 'c', LINE), 1, 8],
    ['edited away: the line number is what is left', file('a', 'b', 'c', 'd'), 3, 8],
    ['an empty file', '', 3, 8],
    ['Windows line breaks', ['n', 'a', 'b', LINE].join('\r\n'), 4, 8],
  ])('%s', (_what, unsaved, line, column) => {
    expect(placeOf(hit, unsaved)).toEqual({ line, column });
  });

  it('a blank line has nothing to look for', () => {
    expect(placeOf({ line: 9, column: 1, text: '', at: 0 }, 'x')).toEqual({ line: 9, column: 1 });
  });
});

// The endings of a file that mixes them stay where they are (E43 step 5).
import { describe, expect, it } from 'vitest';
import { editLineBreaks, joinLines, lineBreaksOf } from './line-breaks';

const MIXED = 'a\r\nb\nc\rd\r\ne';
const change = (startLineNumber: number, endLineNumber: number, text: string) => ({
  range: { startLineNumber, endLineNumber },
  text,
});

describe('lineBreaksOf', () => {
  it('keeps no list for a file with one kind', () => {
    expect(lineBreaksOf('a\r\nb\r\n', '\n')).toEqual({ usual: '\r\n', each: null });
    expect(lineBreaksOf('a\nb', '\r\n')).toEqual({ usual: '\n', each: null });
  });
  it('uses the fallback for one line, and the commonest for a mix', () => {
    expect(lineBreaksOf('a', '\r\n')).toEqual({ usual: '\r\n', each: null });
    expect(lineBreaksOf(MIXED, '\n')).toEqual({ usual: '\r\n', each: ['\r\n', '\n', '\r', '\r\n'] });
  });
});

describe('editing a mixed file', () => {
  const breaks = lineBreaksOf(MIXED, '\n');
  it('typing inside a line touches no break', () => {
    expect(editLineBreaks(breaks, [change(2, 2, 'x')])).toBe(breaks);
  });
  it('a new line gets the usual ending and moves the others down', () => {
    expect(editLineBreaks(breaks, [change(2, 2, '\n')]).each).toEqual(['\r\n', '\r\n', '\n', '\r', '\r\n']);
  });
  it('joining two lines removes the break between them', () => {
    expect(editLineBreaks(breaks, [change(2, 3, '')]).each).toEqual(['\r\n', '\r', '\r\n']);
  });
  it('several edits at once are all placed by the old line numbers, in any order', () => {
    const edits = [change(1, 1, '\n'), change(3, 4, '')];
    const want = ['\r\n', '\r\n', '\n', '\r\n'];
    expect(editLineBreaks(breaks, edits).each).toEqual(want);
    expect(editLineBreaks(breaks, [...edits].reverse()).each).toEqual(want);
  });
});

it('joinLines puts back what was split', () => {
  expect(joinLines(['a', 'b', 'c', 'd', 'e'], lineBreaksOf(MIXED, '\n'))).toBe(MIXED);
  expect(joinLines(['one', ''], lineBreaksOf('one\r\n', '\n'))).toBe('one\r\n');
});

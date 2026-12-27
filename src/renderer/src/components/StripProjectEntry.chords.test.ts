// @vitest-environment jsdom
//
// The number keys a group's pill names (issue 2253): pinned sessions are counted
// before everybody else, so a group's numbers can have a hole in them.
import { describe, expect, it } from 'vitest';
import type { RailSession } from '../model/types';
import { chordRange } from './StripProjectEntry';

const members = (...ids: string[]): RailSession[] => ids.map((id) => ({ id }) as RailSession);
const count = (...ids: string[]): Map<string, number> => new Map(ids.map((id, i) => [id, i + 1]));

describe('chordRange', () => {
  it('is the first and the last of a group counted in one go', () => {
    expect(chordRange(members('a', 'b', 'c'), count('x', 'a', 'b', 'c'))).toEqual({ from: 2, to: 4 });
  });

  it('never spans a number that is somebody else’s', () => {
    // `a` is pinned and is 1; `x` is another group's
    expect(chordRange(members('a', 'b', 'c'), count('a', 'x', 'b', 'c'))).toEqual({ from: 3, to: 4 });
  });

  it('names a pinned session that is the only one in reach', () => {
    const order = count('a', '2', '3', '4', '5', '6', '7', '8', '9', 'b');
    expect(chordRange(members('a', 'b'), order)).toEqual({ from: 1, to: 1 });
  });

  it('is nothing for a group with no session in reach', () => {
    expect(chordRange(members('a'), new Map())).toBeNull();
  });
});

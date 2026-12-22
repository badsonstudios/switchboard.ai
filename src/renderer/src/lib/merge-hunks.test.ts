// The rules of Compare and merge (issue 2107), on Monaco's real line diff and a
// stand-in for its text model.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeModel } from './edit-buffer.fake';
import { diffLines } from './merge-diff';
import {
  changedBy,
  covering,
  hunkAtLine,
  isKept,
  keep,
  nextOpen,
  stillKept,
  takeTheirLines,
  type Answers,
} from './merge-hunks';

const split = (text: string): string[] => text.split('\n');
const none: Answers = { hash: 'v1', version: 1, kept: [] };

/** `mine` after taking the numbered differences from `theirs`. */
function taken(theirs: string, mine: string, which: number[] | 'all'): string {
  const model = new FakeModel(mine);
  const hunks = diffLines(split(theirs), split(mine));
  const picked = which === 'all' ? hunks : which.map((i) => hunks[i]);
  model.pushEditOperations(null, takeTheirLines(split(theirs), split(mine), picked));
  return model.getLinesContent().join('\n');
}

describe('taking their lines', () => {
  it.each([
    ['a line changed', 'one\nTWO\nthree', 'one\ntwo\nthree'],
    ['lines of theirs mine does not have, in the middle', 'one\nnew\nnewer\ntwo', 'one\ntwo'],
    ['at the top', 'new\none', 'one'],
    ['at the end', 'one\nnew\nnewer', 'one'],
    ['lines of mine theirs does not have, in the middle', 'one\nfour', 'one\ntwo\nthree\nfour'],
    ['at the top', 'three', 'one\ntwo\nthree'],
    ['at the end', 'one', 'one\ntwo\nthree'],
    ['the last line break only', 'one\ntwo\n', 'one\ntwo'],
    ['no last line break', 'one\ntwo', 'one\ntwo\n'],
    ['theirs is empty', '', 'one\ntwo'],
    ['mine is empty', 'one\ntwo', ''],
    ['nothing in common', 'a\nb\nc', 'x'],
    ['only spaces', '\tone\ntwo ', 'one\ntwo'],
    ['the same line over and over', 'a\na\na\na', 'a\na'],
    ['several at once', 'A\nb\nc\nnew\nd\nE', 'a\nb\nc\nd\ngone\ne\nf'],
  ])('%s: all of them makes it their text', (_name, theirs, mine) => {
    expect(taken(theirs, mine, 'all')).toBe(theirs);
    expect(taken(mine, theirs, 'all')).toBe(mine);
  });

  it('one of them changes that one and no other', () => {
    const [theirs, mine] = ['ONE\nx\ny\nTHREE\nz\nmore', 'one\nx\ny\nthree\nz'];
    expect(taken(theirs, mine, [0])).toBe('ONE\nx\ny\nthree\nz');
    expect(taken(theirs, mine, [1])).toBe('one\nx\ny\nTHREE\nz');
    expect(taken(theirs, mine, [2])).toBe('one\nx\ny\nthree\nz\nmore');
    expect(taken(theirs, mine, [0, 2])).toBe('ONE\nx\ny\nthree\nz\nmore');
  });

  it('a difference in nothing but spaces is a difference', () => {
    expect(diffLines(['  if x:'], ['    if x:'])).toHaveLength(1);
  });
});

describe('every line that differs is in a difference', () => {
  // Leaving one out trips a check of Monaco's own, which it reports by throwing in a
  // timer. The answer it gives all the same is what this is about.
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** nothing between two differences, or around them, is different */
  function check(theirs: string[], mine: string[]): void {
    const hunks = diffLines(theirs, mine);
    let [t, m] = [1, 1];
    for (const h of [...hunks, { theirs: { start: theirs.length + 1, end: 0 }, mine: { start: mine.length + 1, end: 0 } }]) {
      expect(theirs.slice(t - 1, h.theirs.start - 1)).toEqual(mine.slice(m - 1, h.mine.start - 1));
      [t, m] = [h.theirs.end, h.mine.end];
    }
    expect(taken(theirs.join('\n'), mine.join('\n'), 'all')).toBe(theirs.join('\n'));
  }

  it('also beside lines of nothing but spaces, where the diff leaves one out', () => {
    check(['  }', '    ', '  ', '  }', ''], ['  }', '    ', '']);
  });

  it('whatever the two texts are', () => {
    let seed = 7;
    const next = (below: number): number => (seed = (seed * 48271) % 2147483647) % below;
    const some = ['', '  ', '    ', '  }'];
    const text = (): string[] => Array.from({ length: 1 + next(7) }, () => some[next(some.length)]);
    for (let i = 0; i < 3000; i += 1) check(text(), text());
  });

  it('one that was left out is added, joined to a difference it touches', () => {
    const span = (start: number, end: number) => ({ start, end });
    const [theirs, mine] = [['A', 'B', 'c', 'D'], ['a', 'b', 'c', 'd']];
    const last = { theirs: span(4, 5), mine: span(4, 5) };
    expect(covering(theirs, mine, [{ theirs: span(1, 2), mine: span(1, 2) }, last])).toEqual([
      { theirs: span(1, 3), mine: span(1, 3) },
      last,
    ]);
  });
});

describe('Keep mine', () => {
  const theirs = split('ONE\nx\ny\nTHREE');
  const mine = split('one\nx\ny\nthree');
  const hunks = diffLines(theirs, mine);

  it('is about that difference, and can be taken back', () => {
    const said = keep(none, theirs, mine, [hunks[0]], true);
    expect(hunks.map((h) => isKept(said, h))).toEqual([true, false]);
    expect(nextOpen(hunks, said, 0)).toBe(1);
    expect(nextOpen(hunks, said, 1)).toBe(1);
    const all = keep(said, theirs, mine, hunks, true);
    expect(all.kept).toHaveLength(2);
    expect(nextOpen(hunks, all, -1)).toBe(-1);
    expect(nextOpen(hunks, keep(all, theirs, mine, [hunks[0]], false), 1)).toBe(0);
  });

  it('holds while mine is typed in further, there or above', () => {
    const said = keep(none, theirs, mine, [hunks[1]], true);
    const typed = split('one\nmore\nx\ny\nthree and more');
    const next = diffLines(theirs, typed);
    const still = stillKept(next, theirs, typed, { hash: 'v1', version: 2 }, said);
    expect(next.map((h) => isKept(still, h))).toEqual([false, true]);
  });

  it('when the disk moves on, holds only for a difference that is the same one', () => {
    const said = keep(none, theirs, mine, hunks, true);
    // lines added at their top, and their last line changed again
    const newer = split('added\nONE\nx\ny\nthree!');
    const next = diffLines(newer, mine);
    const still = stillKept(next, newer, mine, { hash: 'v2', version: 1 }, said);
    expect(still.hash).toBe('v2');
    expect(still.kept).toHaveLength(0);
    const middle = split('ONE\nx\ny\nthree!');
    const after = stillKept(diffLines(middle, mine), middle, mine, { hash: 'v2', version: 1 }, said);
    expect(diffLines(middle, mine).map((h) => isKept(after, h))).toEqual([true, false]);
  });
});

describe('an answer is never taken for one about something else', () => {
  it('their lines gone, and then one empty line there', () => {
    const mine = split('a\nmine\nb');
    const first = split('a\nb');
    const said = keep(none, first, mine, diffLines(first, mine), true);
    expect(said.kept).toHaveLength(1);
    const second = split('a\n\nb');
    const next = diffLines(second, mine);
    expect(next).toHaveLength(1);
    expect(stillKept(next, second, mine, { hash: 'v2', version: 1 }, said).kept).toHaveLength(0);
  });

  it('both texts moved on since: the same place and the same lines of theirs say nothing', () => {
    const theirs = split('a\nX\nb');
    const mine = split('a\nm\nb');
    const said = keep(none, theirs, mine, diffLines(theirs, mine), true);
    const [newTheirs, newMine] = [split('a\nX\nb\nend'), split('a\nm\nb\n')];
    const next = diffLines(newTheirs, newMine);
    expect(stillKept(next, newTheirs, newMine, { hash: 'v2', version: 2 }, said).kept).toHaveLength(0);
  });
});

it('says who made a change, and "both" when it cannot tell', () => {
  const base = split('a\nb\nc\nd\ne\nf\ng');
  const theirs = split('a\nB\nc\nd!\ne\nf\ng');
  const mine = split('a\nb\nc\nd?\ne\nf\nG');
  const hunks = diffLines(theirs, mine);
  expect(changedBy(diffLines, base, theirs, mine, hunks)).toEqual(['theirs', 'both', 'mine']);
});

it('finds the difference the cursor is in; one with no lines of mine is at the lines around it', () => {
  const hunks = diffLines(split('a\nnew\nb\nc\nD'), split('a\nb\nc\nd'));
  expect([1, 2, 3, 4].map((line) => hunkAtLine(hunks, line))).toEqual([0, 0, -1, 1]);
});

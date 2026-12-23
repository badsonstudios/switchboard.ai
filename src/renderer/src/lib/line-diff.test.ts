// The line diff every caller shares (issue 2123): nothing left out, nothing thrown late.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from 'monaco-editor/esm/vs/base/common/errors.js';
import { linesDiffComputers } from 'monaco-editor/esm/vs/editor/common/diff/linesDiffComputers.js';
import { lineDiff, lineHunks } from './line-diff';
import { counted, fewest, LEFT_OUT, leftOut, randomPairs } from './line-diff.samples';

const hunks = (o: string[], m: string[], ignoreWhitespace = false) =>
  lineHunks(o, m, { ignoreWhitespace, budgetMs: 0 }).hunks;

/** what Monaco says by itself */
const monaco = (o: string[], m: string[], ignoreWhitespace = false) =>
  linesDiffComputers
    .getDefault()
    .computeDiff([...o], [...m], { ignoreTrimWhitespace: ignoreWhitespace, maxComputationTimeMs: 0, computeMoves: false })
    .changes.map((c) => ({
      originalStart: c.original.startLineNumber,
      originalEnd: c.original.endLineNumberExclusive,
      modifiedStart: c.modified.startLineNumber,
      modifiedEnd: c.modified.endLineNumberExclusive,
    }));

describe('a changed line Monaco leaves out', () => {
  // Monaco's complaint is thrown in a timer: held here, so it can be counted
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it.each(LEFT_OUT)('is put back, and nothing is thrown later: %s', (_name, o, m) => {
    // the premise: when a new Monaco fails this line, it has mended the fault itself
    const raw = monaco(o, m);
    expect(leftOut(o, m, raw)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);
    vi.clearAllTimers();

    expect(leftOut(o, m, hunks(o, m))).toEqual([]);
    // and counted once: Monaco's own number is too high here
    expect(counted(hunks(o, m))).toBe(fewest(o, m));
    expect(counted(raw)).toBeGreaterThan(fewest(o, m));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('whatever the two texts are, and the count is never further off than Monaco’s own', () => {
    let faults = 0;
    for (const [o, m] of randomPairs(3000)) {
      for (const ignore of [false, true]) {
        const ours = hunks(o, m, ignore);
        expect(vi.getTimerCount()).toBe(0);
        const raw = monaco(o, m, ignore);
        faults += vi.getTimerCount();
        vi.clearAllTimers();
        const least = fewest(o, m, ignore);
        const further = Math.abs(counted(ours) - least) > Math.abs(counted(raw) - least);
        expect({ o, m, left: leftOut(o, m, ours, ignore), further }).toEqual({ o, m, left: [], further: false });
        // where Monaco leaves nothing out, its answer is the answer
        if (leftOut(o, m, raw, ignore).length === 0) expect(ours).toEqual(raw);
      }
    }
    // the search has to reach the fault to say anything about it
    expect(faults).toBeGreaterThan(20);
  });

  it('Compare and merge keeps the whole of the difference, the last line with it', () => {
    expect(lineDiff(['x();', '    ', ''], ['x();', ''], { ignoreWhitespace: false, budgetMs: 0 }).hunks).toEqual([
      { theirs: { start: 2, end: 4 }, mine: { start: 2, end: 3 } },
    ]);
  });
});

it('ignoring whitespace, a line that only moved in or out is no difference', () => {
  expect(hunks(['a', '  b', 'c'], ['a', '    b', 'C'], true)).toEqual([
    { originalStart: 3, originalEnd: 4, modifiedStart: 3, modifiedEnd: 4 },
  ]);
});

it('Monaco keeps its own way of reporting everything else, also after a diff that throws', () => {
  const was = errorHandler.unexpectedErrorHandler;
  hunks(['x();', '    ', ''], ['x();', '']);
  expect(errorHandler.unexpectedErrorHandler).toBe(was);
  // Monaco cannot take a text of no lines at all
  expect(() => hunks([], ['a', 'b'])).toThrow();
  expect(errorHandler.unexpectedErrorHandler).toBe(was);
});

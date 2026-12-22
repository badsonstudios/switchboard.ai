// The line diff behind Compare and merge (E43 step 6b, issue 2107): Monaco's own,
// the one its diff editor runs in a worker, so the differences with buttons are
// the ones on screen. Run here at once instead of waiting for that worker,
// because a press or a save has to be about the text as it is now.
import { linesDiffComputers } from 'monaco-editor/esm/vs/editor/common/diff/linesDiffComputers.js';
import { covering, type Hunk } from './merge-hunks';

/**
 * This is the window's own thread, after every pause in the typing. Out of time,
 * the answer is coarser and still right: `covering` sees to that.
 */
const DIFF_BUDGET_MS = 500;

/** Whitespace always counts: a difference that is not shown cannot be chosen. */
export function diffLines(a: readonly string[], b: readonly string[]): Hunk[] {
  const { changes } = linesDiffComputers.getDefault().computeDiff([...a], [...b], {
    ignoreTrimWhitespace: false,
    maxComputationTimeMs: DIFF_BUDGET_MS,
    computeMoves: false,
  });
  const hunks = changes.map((c) => ({
    theirs: { start: c.original.startLineNumber, end: c.original.endLineNumberExclusive },
    mine: { start: c.modified.startLineNumber, end: c.modified.endLineNumberExclusive },
  }));
  return covering(a, b, hunks);
}

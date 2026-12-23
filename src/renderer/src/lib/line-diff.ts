// Monaco's line diff, put right (issue 2123): the one way this app asks for it.
//
// Monaco 0.55.1 now and then leaves a changed line out of its answer, beside lines
// of nothing but spaces. MEASURED on 324,500 random pairs of texts, 118 of them
// hit: always ONE blank line, always after the last difference, and only with
// whitespace counted. So no code went missing, and no real change was called
// comment-only. `covering` puts the line back, whatever it is.
//
// TWO ANSWERS, because the line comes back together with a last line that is the
// same on both sides. Compare and merge has the whole of it (`lineDiff`). What is
// COUNTED or folded has those equal lines taken off again (`lineHunks`). Monaco's
// own count was too high in every one of 56,652 texts with the fault; this one is
// the smallest there is in 56,118 of them, and further off than Monaco's in none.
import { errorHandler } from 'monaco-editor/esm/vs/base/common/errors.js';
import { linesDiffComputers } from 'monaco-editor/esm/vs/editor/common/diff/linesDiffComputers.js';
import type { LineHunk } from './comment-only';
import { covering, type Hunk } from './merge-hunks';

export interface LineDiffOptions {
  /** as Monaco's Ignore whitespace: spaces around a line do not make it another line */
  readonly ignoreWhitespace: boolean;
  /** out of time, the answer is coarser: bigger differences, and none left out */
  readonly budgetMs: number;
}

/** In file order, with every line that differs in one of `hunks`. */
export interface LineDiffAnswer<H> {
  readonly hunks: H[];
  readonly hitTimeout: boolean;
}

type SameLine = (a: string, b: string) => boolean;
const exactly: SameLine = (a, b) => a === b;
const butForSpaces: SameLine = (a, b) => a.trim() === b.trim();
const ruleOf = (options: LineDiffOptions): SameLine => (options.ignoreWhitespace ? butForSpaces : exactly);

/** For Compare and merge: `theirs` in the answer is `a`, and `mine` is `b`. */
export function lineDiff(
  a: readonly string[],
  b: readonly string[],
  options: LineDiffOptions
): LineDiffAnswer<Hunk> {
  const { hunks, hitTimeout } = monacoDiff(a, b, options);
  return { hunks: covering(a, b, hunks, ruleOf(options)), hitTimeout };
}

/**
 * For what counts or folds the changes. A difference Monaco gave is left as it is;
 * one that `covering` had to add to loses the equal lines at its two ends.
 */
export function lineHunks(
  original: readonly string[],
  modified: readonly string[],
  options: LineDiffOptions
): LineDiffAnswer<LineHunk> {
  const { hunks, hitTimeout } = monacoDiff(original, modified, options);
  const same = ruleOf(options);
  const known = new Set(hunks);
  const smaller = covering(original, modified, hunks, same)
    .map((h) => (known.has(h) ? h : withoutEqualEnds(original, modified, h, same)))
    .filter((h) => h.theirs.end > h.theirs.start || h.mine.end > h.mine.start);
  return {
    hunks: smaller.map(({ theirs, mine }) => ({
      originalStart: theirs.start,
      originalEnd: theirs.end,
      modifiedStart: mine.start,
      modifiedEnd: mine.end,
    })),
    hitTimeout,
  };
}

function withoutEqualEnds(a: readonly string[], b: readonly string[], { theirs, mine }: Hunk, same: SameLine): Hunk {
  let [t, tEnd, m, mEnd] = [theirs.start, theirs.end, mine.start, mine.end];
  // the end first: that is where the equal line comes from
  while (tEnd > t && mEnd > m && same(a[tEnd - 2], b[mEnd - 2])) [tEnd, mEnd] = [tEnd - 1, mEnd - 1];
  while (t < tEnd && m < mEnd && same(a[t - 1], b[m - 1])) [t, m] = [t + 1, m + 1];
  return { theirs: { start: t, end: tEnd }, mine: { start: m, end: mEnd } };
}

function monacoDiff(a: readonly string[], b: readonly string[], options: LineDiffOptions): LineDiffAnswer<Hunk> {
  const { changes, hitTimeout } = withoutLateErrors(() =>
    linesDiffComputers.getDefault().computeDiff([...a], [...b], {
      ignoreTrimWhitespace: options.ignoreWhitespace,
      maxComputationTimeMs: options.budgetMs,
      computeMoves: false,
    })
  );
  const hunks = changes.map((c) => ({
    theirs: { start: c.original.startLineNumber, end: c.original.endLineNumberExclusive },
    mine: { start: c.modified.startLineNumber, end: c.modified.endLineNumberExclusive },
  }));
  return { hunks, hitTimeout };
}

/**
 * Monaco notices the line it left out, and says so by throwing in a timer: too late
 * for any `catch`. In the window that is an uncaught error in the app's log; in the
 * Review map's worker it is an `error` event, which the map takes for a failed
 * worker if it ever arrives before the answer. The line is put back above, so the
 * complaint is dropped. A real throw from the diff still reaches the caller.
 */
function withoutLateErrors<T>(run: () => T): T {
  const was = errorHandler.unexpectedErrorHandler;
  errorHandler.unexpectedErrorHandler = () => undefined;
  try {
    return run();
  } finally {
    errorHandler.unexpectedErrorHandler = was;
  }
}

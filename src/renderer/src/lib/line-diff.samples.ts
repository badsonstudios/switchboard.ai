// Texts for the tests of everything that uses `line-diff.ts` (issue 2123), and the
// rules its answer must keep. Not part of the app.
import { hunkSize, type LineHunk } from './comment-only';

/** Pairs Monaco 0.55.1 leaves a changed line out of, with whitespace counted. */
export const LEFT_OUT: ReadonlyArray<readonly [name: string, original: string[], modified: string[]]> = [
  ['a line of spaces removed at the end', ['x();', '    ', ''], ['x();', '']],
  ['a line of spaces added at the end', ['x();', ''], ['x();', '    ', '']],
  ['one of several removed', ['  }', '    ', '  ', '  }', ''], ['  }', '    ', '']],
  ['one of two removed', ['// a', '    ', '    ', ''], ['// a', '    ', '']],
  ['comments and blank lines added', ['  ', ''], ['  ', '  ', '// a', '// a', '    ', '']],
];

const LINES = ['', '  ', '    ', '  }', '// a', '  // b', 'x();', '  y();'];

/** The same `count` pairs every time: two texts, a text and an edit of it, or an edit at its end. */
export function* randomPairs(count: number): Generator<[original: string[], modified: string[]]> {
  let seed = 7;
  const next = (below: number): number => (seed = (seed * 48271) % 2147483647) % below;
  for (let i = 0; i < count; i += 1) {
    // mostly blank lines in every other round: that is where the fault is
    const some = i % 4 < 2 ? LINES : LINES.slice(0, 5);
    const text = (most: number): string[] => Array.from({ length: next(most + 1) }, () => some[next(some.length)]);
    const original = [...text(7), some[next(some.length)]];
    if (i % 2 === 0) {
      yield [original, [...text(7), some[next(some.length)]]];
      continue;
    }
    // the last lines, before a line break: where Monaco leaves one out
    const atEnd = i % 4 === 3;
    if (atEnd) original.push(LINES[next(3)], '');
    const modified = [...original];
    for (let edits = atEnd ? 1 : 1 + next(3); edits > 0; edits -= 1) {
      const from = atEnd ? modified.length - 1 - next(3) : next(modified.length + 1);
      modified.splice(from, atEnd ? modified.length - 1 - from : next(2), ...text(2));
    }
    yield [original, modified.length > 0 ? modified : ['']];
  }
}

/** Lines that differ and are in none of `hunks`: there must never be one. */
export function leftOut(
  original: readonly string[],
  modified: readonly string[],
  hunks: readonly LineHunk[],
  ignoreWhitespace = false
): string[] {
  const read = (line: string): string => (ignoreWhitespace ? line.trim() : line);
  const out: string[] = [];
  let [o, m] = [1, 1];
  const end = { originalStart: original.length + 1, originalEnd: 0, modifiedStart: modified.length + 1, modifiedEnd: 0 };
  for (const h of [...hunks, end]) {
    const before = original.slice(o - 1, h.originalStart - 1).map(read);
    const after = modified.slice(m - 1, h.modifiedStart - 1).map(read);
    for (let i = 0; i < Math.max(before.length, after.length); i += 1) {
      if (before[i] !== after[i]) out.push(before[i] ?? after[i]);
    }
    [o, m] = [h.originalEnd, h.modifiedEnd];
  }
  return out;
}

/** Changed lines in `hunks`, both sides together. */
export const counted = (hunks: readonly LineHunk[]): number => hunks.reduce((n, h) => n + hunkSize(h), 0);

/** The fewest changed lines that make one text the other, both sides together. */
export function fewest(original: readonly string[], modified: readonly string[], ignoreWhitespace = false): number {
  const read = (line: string): string => (ignoreWhitespace ? line.trim() : line);
  const [o, m] = [original.map(read), modified.map(read)];
  // the longest run of lines both have, in order: one row of the table at a time
  let row = new Array<number>(m.length + 1).fill(0);
  for (const line of o) {
    const next = [0];
    m.forEach((other, i) => next.push(line === other ? row[i] + 1 : Math.max(row[i + 1], next[i])));
    row = next;
  }
  return o.length + m.length - 2 * row[m.length];
}

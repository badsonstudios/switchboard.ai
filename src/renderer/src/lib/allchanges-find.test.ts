// Find across the all-changes panel (issue 1656) — the search and the grouping.
import { describe, it, expect } from 'vitest';
import {
  hitsByFile,
  keptLines,
  searchChanges,
  searchDiff,
  type SearchableFile,
} from './allchanges-find';

const lines = (...l: string[]): string => l.join('\n');

describe('keptLines — which lines are unchanged', () => {
  it('pairs the unchanged lines and leaves the edits out', () => {
    const { originalKept, modifiedKept } = keptLines(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd', 'e']);
    expect([...originalKept]).toEqual([1, 0, 1, 1]);
    expect([...modifiedKept]).toEqual([1, 0, 1, 1, 0]);
  });

  it('finds the longest run in the middle, not just the shared head and tail', () => {
    const { originalKept, modifiedKept } = keptLines(['p', 'a', 'b', 'c', 'q'], ['r', 'a', 'b', 'c', 's']);
    expect([...originalKept]).toEqual([0, 1, 1, 1, 0]);
    expect([...modifiedKept]).toEqual([0, 1, 1, 1, 0]);
  });

  it('an added file and a deleted file keep nothing', () => {
    expect([...keptLines([], ['a', 'b']).modifiedKept]).toEqual([0, 0]);
    expect([...keptLines(['a', 'b'], []).originalKept]).toEqual([0, 0]);
  });

  it('⚠️ PAST THE EDIT BUDGET the middle is all-changed — it never hangs, and never loses a line', () => {
    const before = Array.from({ length: 50 }, (_, i) => `old ${i}`);
    const after = Array.from({ length: 50 }, (_, i) => (i % 2 ? `old ${i}` : `new ${i}`));
    const tight = keptLines(before, after, 3);
    // only the shared last line (49 is odd, so unchanged) — the middle gave up
    expect([...tight.modifiedKept].filter(Boolean)).toHaveLength(1);
    expect(tight.modifiedKept[49]).toBe(1);
    const roomy = keptLines(before, after);
    expect([...roomy.modifiedKept].filter(Boolean)).toHaveLength(25);
  });
});

describe('searchDiff — one file', () => {
  const original = lines('const zebra = 1;', 'remove zebra here', 'keep');
  const modified = lines('const zebra = 1;', 'keep', 'added zebra line');

  it('finds added, removed AND unchanged lines, and an unchanged line ONCE', () => {
    const found = searchDiff(original, modified, { term: 'zebra' })!;
    expect(found.map((m) => [m.kind, m.side, m.line])).toEqual([
      ['context', 'modified', 1],
      ['removed', 'original', 2],
      ['added', 'modified', 3],
    ]);
  });

  it('a removed line is anchored to where it was removed from, for the inline view', () => {
    const removed = searchDiff(original, modified, { term: 'remove' })!;
    expect(removed[0]).toMatchObject({ side: 'original', line: 2, anchor: 2 });
  });

  it('columns are 1-based and every match on a line counts', () => {
    const found = searchDiff('', 'ab ab ab', { term: 'ab' })!;
    expect(found.map((m) => m.column)).toEqual([1, 4, 7]);
    expect(found.every((m) => m.length === 2 && m.kind === 'added')).toBe(true);
  });

  it('case and whole word mean what the other finds mean', () => {
    expect(searchDiff('', 'Zebra zebra', { term: 'zebra' })).toHaveLength(2);
    expect(searchDiff('', 'Zebra zebra', { term: 'zebra', caseSensitive: true })).toHaveLength(1);
    expect(searchDiff('', 'zebras zebra', { term: 'zebra', wholeWord: true })).toHaveLength(1);
  });

  it('a deleted file is all removed lines, and its anchor never points past the empty side', () => {
    const found = searchDiff(lines('zebra', 'zebra'), '', { term: 'zebra' })!;
    expect(found.map((m) => [m.kind, m.line, m.anchor])).toEqual([
      ['removed', 1, 1],
      ['removed', 2, 1],
    ]);
  });

  it('CRLF files are lines, not one long line', () => {
    const found = searchDiff('', 'a zebra\r\nb zebra\r\n', { term: 'zebra' })!;
    expect(found.map((m) => m.line)).toEqual([1, 2]);
  });

  it('an empty term searches nothing', () => {
    expect(searchDiff('a', 'b', { term: '   ' })).toBeNull();
  });
});

describe('searchChanges — the whole stack, grouped', () => {
  const files: SearchableFile[] = [
    { key: 'unstaged:a.ts', path: 'a.ts', sides: { original: 'zebra\n', modified: 'zebra\nzebra two\n' } },
    { key: 'unstaged:b.ts', path: 'b.ts', sides: { original: 'nothing\n', modified: 'still nothing\n' } },
    { key: 'unstaged:lock.json', path: 'lock.json', sides: { original: '{}', modified: '{"zebra": 1}' } },
    { key: 'unstaged:big.bin', path: 'big.bin', sides: null },
  ];

  it('counts matches AND the files they are in, in stack order', () => {
    const res = searchChanges(files, { term: 'zebra' });
    expect(res.total).toBe(3);
    expect(res.files).toBe(2);
    expect(res.truncated).toBe(false);
    expect(res.hits.map((h) => h.path)).toEqual(['a.ts', 'a.ts', 'lock.json']);
  });

  it('⚠️ a file it could not read is counted, not silently dropped', () => {
    expect(searchChanges(files, { term: 'zebra' }).unreadable).toBe(1);
  });

  it('the list stops at the cap; the count does not', () => {
    const res = searchChanges(files, { term: 'zebra' }, 2);
    expect(res.hits).toHaveLength(2);
    expect(res.total).toBe(3);
    expect(res.truncated).toBe(true);
  });

  it('hitsByFile hands each editor only its own matches', () => {
    const byFile = hitsByFile(searchChanges(files, { term: 'zebra' }).hits);
    expect(byFile.get('unstaged:a.ts')).toHaveLength(2);
    expect(byFile.get('unstaged:lock.json')).toHaveLength(1);
    expect(byFile.has('unstaged:b.ts')).toBe(false);
  });
});

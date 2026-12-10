import { describe, it, expect } from 'vitest';
import { linesDiffComputers } from 'monaco-editor/esm/vs/editor/common/diff/linesDiffComputers.js';
import {
  commentTagCandidates,
  hunkSize,
  isCommentOnlyHunk,
  isCommentTokenType,
  lineKind,
  planCommentFolds,
  settleFolds,
  splitModelLines,
  unchangedLinesAgree,
  type LineHunk,
  type LineKind,
} from './comment-only';

// Issue 1652. The rules are the issue's own: a hunk folds only if EVERY changed
// line is a comment or blank (and at least one is a comment), and a language
// with no comment tokens folds nothing.

const tok = (offset: number, type: string) => ({ offset, type });

describe('isCommentTokenType — Monarch types are dotted, with the language last', () => {
  it('knows a comment in any of its spellings', () => {
    for (const t of ['comment.ts', 'comment.doc.ts', 'comment.content.html', 'comment']) {
      expect(isCommentTokenType(t)).toBe(true);
    }
  });

  it('is not fooled by a word that merely contains "comment"', () => {
    for (const t of ['', 'keyword.ts', 'string.ts', 'identifier.commented.ts', 'commentary']) {
      expect(isCommentTokenType(t)).toBe(false);
    }
  });
});

describe('lineKind', () => {
  it('calls a whitespace-only line blank, whatever its tokens', () => {
    expect(lineKind('', [])).toBe('blank');
    expect(lineKind('   \t', [tok(0, 'keyword.ts')])).toBe('blank');
  });

  it('calls a line of comment tokens (and whitespace between them) a comment', () => {
    // `  // note` — leading whitespace is its own token in Monarch
    expect(lineKind('  // note', [tok(0, ''), tok(2, 'comment.ts')])).toBe('comment');
    expect(lineKind(' * @param x', [tok(0, ''), tok(1, 'comment.doc.ts')])).toBe('comment');
  });

  it('calls a line with ANY non-comment token code — a trailing comment does not hide the code', () => {
    expect(
      lineKind('const a = 1; // why', [tok(0, 'keyword.ts'), tok(5, 'identifier.ts'), tok(13, 'comment.ts')])
    ).toBe('code');
  });

  it('calls a line with no tokens code: an untokenizable language folds nothing', () => {
    expect(lineKind('// looks like a comment', undefined)).toBe('code');
    expect(lineKind('// looks like a comment', [])).toBe('code');
    // what Monaco's null tokenizer gives plain text: one token, no type
    expect(lineKind('// looks like a comment', [tok(0, '')])).toBe('code');
  });

  it('treats text before the first token as unclaimed, so code', () => {
    expect(lineKind('x // c', [tok(2, 'comment.ts')])).toBe('code');
    expect(lineKind('  // c', [tok(2, 'comment.ts')])).toBe('comment');
  });
});

describe('isCommentOnlyHunk — every changed line, both sides', () => {
  const kinds =
    (list: LineKind[]) =>
    (line: number): LineKind | undefined =>
      list[line - 1];
  const hunk = (o: [number, number], m: [number, number]): LineHunk => ({
    originalStart: o[0],
    originalEnd: o[1],
    modifiedStart: m[0],
    modifiedEnd: m[1],
  });

  it('folds a reworded comment', () => {
    expect(isCommentOnlyHunk(hunk([1, 2], [1, 2]), kinds(['comment']), kinds(['comment']))).toBe(true);
  });

  it('folds comments plus blank lines', () => {
    expect(
      isCommentOnlyHunk(hunk([1, 2], [1, 4]), kinds(['comment']), kinds(['comment', 'blank', 'comment']))
    ).toBe(true);
  });

  it('folds an added comment (nothing removed) and a removed one (nothing added)', () => {
    expect(isCommentOnlyHunk(hunk([3, 3], [3, 5]), kinds([]), kinds(['code', 'code', 'comment', 'comment']))).toBe(
      true
    );
    expect(isCommentOnlyHunk(hunk([2, 3], [2, 2]), kinds(['code', 'comment']), kinds([]))).toBe(true);
  });

  it('shows a MIXED hunk whole — one line of code is enough', () => {
    expect(
      isCommentOnlyHunk(hunk([1, 3], [1, 3]), kinds(['comment', 'code']), kinds(['comment', 'comment']))
    ).toBe(false);
    expect(isCommentOnlyHunk(hunk([1, 2], [1, 2]), kinds(['comment']), kinds(['code']))).toBe(false);
  });

  it('does not call a blank-lines-only hunk a comment change', () => {
    expect(isCommentOnlyHunk(hunk([1, 2], [1, 3]), kinds(['blank']), kinds(['blank', 'blank']))).toBe(false);
  });

  it('counts a line it could not classify as code', () => {
    expect(isCommentOnlyHunk(hunk([1, 2], [1, 2]), kinds(['comment']), () => undefined)).toBe(false);
  });

  it('hunkSize counts both sides', () => {
    expect(hunkSize(hunk([2, 4], [2, 5]))).toBe(5);
  });
});

/** Monaco's own line diff — the same one the diff editor runs in its worker. */
function hunksOf(original: string[], modified: string[]): LineHunk[] {
  return linesDiffComputers
    .getDefault()
    .computeDiff(original, modified, { ignoreTrimWhitespace: true, maxComputationTimeMs: 0, computeMoves: false })
    .changes.map((c) => ({
      originalStart: c.original.startLineNumber,
      originalEnd: c.original.endLineNumberExclusive,
      modifiedStart: c.modified.startLineNumber,
      modifiedEnd: c.modified.endLineNumberExclusive,
    }));
}

describe('planCommentFolds — the original side is rewritten so Monaco sees no change there', () => {
  // three hunks: a comment reworded (1 → 3 lines), a code change, a comment deleted
  const ORIGINAL = [
    '// one-line note', //            1  hunk A (comment, grows to 3)
    'const a = 1;', //                2
    'const b = 2;', //                3  hunk B (code)
    'const c = 3;', //                4
    '// stale note', //               5  hunk C (comment, removed)
    'const d = 4;', //                6
  ];
  const MODIFIED = [
    '// a longer note', //            1  hunk A
    '// over three', //               2
    '// lines', //                    3
    'const a = 1;', //                4
    'const b = 20;', //               5  hunk B
    'const c = 3;', //                6
    'const d = 4;', //                7
  ];
  const hunks = hunksOf(ORIGINAL, MODIFIED);
  const commentOnly = [true, false, true];

  it('reads the fixture as three hunks (the premise of every test below)', () => {
    expect(hunks).toEqual([
      { originalStart: 1, originalEnd: 2, modifiedStart: 1, modifiedEnd: 4 },
      { originalStart: 3, originalEnd: 4, modifiedStart: 5, modifiedEnd: 6 },
      { originalStart: 5, originalEnd: 6, modifiedStart: 7, modifiedEnd: 7 },
    ]);
  });

  it('folds the two comment hunks and leaves the code hunk alone', () => {
    const plan = planCommentFolds(ORIGINAL, MODIFIED, hunks, commentOnly, new Set());
    expect(plan.folds.map((f) => f.key)).toEqual([0, 1]);
    expect(plan.folds[0]).toMatchObject({ modifiedStart: 1, modifiedEnd: 4, displayStart: 1, displayEnd: 4 });
    expect(plan.folds[0]).toMatchObject({ removed: 1, added: 3 });
    // a deletion folds to nothing on either side: a marker, no hidden lines
    expect(plan.folds[1]).toMatchObject({ modifiedStart: 7, modifiedEnd: 7, removed: 1, added: 0 });
    expect(plan.folds[1].displayEnd).toBe(plan.folds[1].displayStart);
  });

  it('⚠️ THE TRICK: the drawn original differs from the file ONLY by the visible hunks', () => {
    const plan = planCommentFolds(ORIGINAL, MODIFIED, hunks, commentOnly, new Set());
    // what Monaco will compute once the original side carries the plan's text
    const redrawn = hunksOf([...plan.displayOriginal], MODIFIED);
    expect(redrawn).toHaveLength(1);
    expect(redrawn[0]).toMatchObject({ modifiedStart: 5, modifiedEnd: 6 }); // hunk B, the code change
    // and a folded range is identical line for line on both sides, so hiding it
    // on both keeps the side-by-side alignment exact
    for (const f of plan.folds) {
      expect(plan.displayOriginal.slice(f.displayStart - 1, f.displayEnd - 1)).toEqual(
        MODIFIED.slice(f.modifiedStart - 1, f.modifiedEnd - 1)
      );
    }
  });

  it('maps the drawn original back to the REAL line numbers', () => {
    const plan = planCommentFolds(ORIGINAL, MODIFIED, hunks, commentOnly, new Set());
    // drawn: 1-3 fold A, then real 2, 3, 4, (5 removed and folded), 6
    expect([1, 2, 3].map((n) => plan.originalLineAt(n))).toEqual([null, null, null]);
    expect([4, 5, 6, 7].map((n) => plan.originalLineAt(n))).toEqual([2, 3, 4, 6]);
    expect(plan.originalLineAt(8)).toBeNull();
    expect(plan.originalLineAt(0)).toBeNull();
  });

  it('a revealed fold is drawn as the real change again, and the others keep their keys', () => {
    const plan = planCommentFolds(ORIGINAL, MODIFIED, hunks, commentOnly, new Set([0]));
    expect(plan.folds.map((f) => f.key)).toEqual([1]);
    expect(plan.displayOriginal.slice(0, 1)).toEqual(['// one-line note']);
    expect(hunksOf([...plan.displayOriginal], MODIFIED)).toHaveLength(2);
    expect(plan.originalLineAt(1)).toBe(1);
  });

  it('with nothing eligible, the drawn original IS the original', () => {
    const plan = planCommentFolds(ORIGINAL, MODIFIED, hunks, [false, false, false], new Set());
    expect(plan.folds).toEqual([]);
    expect(plan.displayOriginal).toEqual(ORIGINAL);
    expect(ORIGINAL.map((_, i) => plan.originalLineAt(i + 1))).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('a new file of nothing but comments folds whole', () => {
    const mod = ['// only', '// comments'];
    const h = hunksOf([''], mod);
    const plan = planCommentFolds([''], mod, h, [true], new Set());
    expect(plan.folds).toHaveLength(1);
    expect(plan.displayOriginal).toEqual(mod);
  });
});

describe('splitModelLines — the same lines Monaco’s model has', () => {
  it('splits on every line ending and keeps the trailing empty line', () => {
    expect(splitModelLines('a\r\nb\rc\nd\n')).toEqual(['a', 'b', 'c', 'd', '']);
    expect(splitModelLines('')).toEqual(['']);
  });
});

describe('commentTagCandidates — which Changes-tab rows are worth a file read', () => {
  it('asks once per path, and skips untracked, conflicted, binary and half-staged files', () => {
    const f = (path: string, over: object = {}) => ({
      path,
      staged: false,
      unstaged: true,
      untracked: false,
      ...over,
    });
    expect(
      commentTagCandidates({
        isRepo: true,
        files: [
          f('a.ts'),
          f('a.ts'),
          f('half.ts', { staged: true }),
          f('staged.ts', { staged: true, unstaged: false }),
          f('new.ts', { untracked: true }),
          f('both.ts', { conflicted: true }),
          f('img.png'),
          f('b.ts'),
        ],
        stats: { 'img.png': { unstaged: { insertions: 0, deletions: 0, binary: true } } },
      })
    ).toEqual(['a.ts', 'staged.ts', 'b.ts']);
  });
});

describe('unchangedLinesAgree — a comment delimiter that moves turns UNCHANGED lines into code', () => {
  const kinds =
    (list: LineKind[]) =>
    (line: number): LineKind | undefined =>
      list[line - 1];

  it('⚠️ catches /* and */ deleted around code: both hunks are "comments", the line between is not', () => {
    // original: const a / "/* start" / const b / "*/" / const c   (b is commented out)
    // modified: const a / const b / const c                       (b is live code)
    const original = ['const a = 1;', '/* start', 'const b = 2;', '*/', 'const c = 3;'];
    const modified = ['const a = 1;', 'const b = 2;', 'const c = 3;'];
    const hunks = hunksOf(original, modified);
    const ok = kinds(['code', 'comment', 'comment', 'comment', 'code']);
    const mk = kinds(['code', 'code', 'code']);
    // each hunk on its own passes the changed-lines rule — that is the hole
    expect(hunks.every((h) => isCommentOnlyHunk(h, ok, mk))).toBe(true);
    // and the unchanged line between them is what gives it away
    expect(unchangedLinesAgree(hunks, original.length, ok, mk)).toBe(false);
  });

  it('⚠️ catches an unclosed /* that turns the rest of the file into a comment', () => {
    const original = ['// a', 'const b = 2;', 'const c = 3;'];
    const modified = ['/* a', 'const b = 2;', 'const c = 3;'];
    const hunks = hunksOf(original, modified);
    expect(
      unchangedLinesAgree(
        hunks,
        original.length,
        kinds(['comment', 'code', 'code']),
        kinds(['comment', 'comment', 'comment'])
      )
    ).toBe(false);
  });

  it('passes an ordinary comment edit', () => {
    const original = ['// old', 'const b = 2;'];
    const modified = ['// new', 'const b = 2;'];
    expect(
      unchangedLinesAgree(hunksOf(original, modified), 2, kinds(['comment', 'code']), kinds(['comment', 'code']))
    ).toBe(true);
  });
});

describe('settleFolds — a fold is kept only if Monaco will really draw it as unchanged', () => {
  const O = ['// one', 'a();', 'b();', 'c();', '// two', 'd();'];
  const M = ['// ONE', 'a();', 'B();', 'c();', '// TWO', 'd();'];
  const hunks = hunksOf(O, M);
  const real = (a: string[], b: string[]): LineHunk[] => hunksOf(a, b);

  it('keeps every fold when the redrawn diff leaves them alone (the common case)', () => {
    expect(hunks).toHaveLength(3);
    expect(settleFolds(O, M, hunks, [true, false, true], real)).toEqual([true, false, true]);
  });

  it('drops a fold that a change in the redrawn diff touches — it is shown, not hidden', () => {
    // a diff that (as a slide would) reports a change reaching into the first fold
    let calls = 0;
    const sliding = (a: string[], b: string[]): LineHunk[] => {
      calls += 1;
      const base = hunksOf(a, b);
      return calls === 1 ? [{ originalStart: 1, originalEnd: 2, modifiedStart: 1, modifiedEnd: 2 }, ...base] : base;
    };
    expect(settleFolds(O, M, hunks, [true, false, true], sliding)).toEqual([false, false, true]);
  });

  it('drops every fold a change covers, and gives up when the diff cannot be had', () => {
    const a = ['// 1', 'x', '// 2', 'x', '// 3', 'x', '// 4'];
    const b = ['// i', 'x', '// ii', 'x', '// iii', 'x', '// iv'];
    const many = hunksOf(a, b);
    expect(many).toHaveLength(4);
    const all = many.map(() => true);
    expect(settleFolds(a, b, many, all, () => null)).toBeNull();
    const covering = (x: string[], y: string[]): LineHunk[] => [
      { originalStart: 1, originalEnd: 8, modifiedStart: 1, modifiedEnd: 8 },
      ...hunksOf(x, y),
    ];
    expect(settleFolds(a, b, many, all, covering)).toEqual([false, false, false, false]);
  });

  it('folds nothing (null) when dropping one fold at a time never settles', () => {
    const a = ['// 1', 'x', '// 2', 'x', '// 3', 'x', '// 4'];
    const b = ['// i', 'x', '// ii', 'x', '// iii', 'x', '// iv'];
    const many = hunksOf(a, b);
    // each round a "slide" reaches into the next fold down: lines 1, 3, 5, 7
    let round = 0;
    const creeping = (x: string[], y: string[]): LineHunk[] => {
      const at = 1 + 2 * round;
      round += 1;
      return [{ originalStart: at, originalEnd: at + 1, modifiedStart: at, modifiedEnd: at + 1 }, ...hunksOf(x, y)];
    };
    expect(settleFolds(a, b, many, many.map(() => true), creeping)).toBeNull();
  });
});

// Picking individual lines (issue 1056). The arithmetic, asserted exactly.
//
// ⚠️ **THESE TESTS PROVE THE HEADERS SAY WHAT WAS MEANT; THEY DO NOT PROVE GIT
// AGREES.** A zero-context patch whose numbers are merely off is not refused — git
// puts the line somewhere else and says nothing. `main/git/git-service.test.ts`
// drives these same patches through real `git apply --cached --unidiff-zero` and
// reads the index back with `git show :path`, which is the assertion that counts.
import { describe, it, expect } from 'vitest';
import { lineKey, isPickable, selectedLinesPatch, type LineDiff } from './git-line-patch';

const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);
const NOTE = `${String.fromCharCode(92)} No newline at end of file`;
const HEADER = ['diff --git a/f.txt b/f.txt', '--- a/f.txt', '+++ b/f.txt'];

function diff(...hunks: Array<{ oldStart: number; oldCount: number; lines: string[] }>): LineDiff {
  return { header: HEADER, hunks };
}

/** Pick lines by their exact text (marker included); each must be unique. */
function pick(d: LineDiff, ...texts: string[]): Set<string> {
  const out = new Set<string>();
  for (const t of texts) {
    let found = 0;
    d.hunks.forEach((h, hi) =>
      h.lines.forEach((l, li) => {
        if (l === t) {
          out.add(lineKey(hi, li));
          found++;
        }
      })
    );
    if (found !== 1) throw new Error(`${t} matched ${found} lines`);
  }
  return out;
}

/** The hunks of a patch, as [header, ...body] groups, without the file header. */
function hunksOf(patch: string): string[][] {
  const lines = patch.split(LF);
  expect(lines.slice(0, HEADER.length)).toEqual(HEADER);
  const out: string[][] = [];
  for (const l of lines.slice(HEADER.length)) {
    if (l.startsWith('@@')) out.push([l]);
    else if (l !== '') out[out.length - 1].push(l);
  }
  return out;
}

function patchOf(d: LineDiff, sel: Set<string>): string {
  const r = selectedLinesPatch(d, sel);
  if (!r.ok) throw new Error(`refused: ${r.why}`);
  return r.patch;
}

/** git's real output for `one two three` → `ONE TWO three`. */
const BLOCK = diff({ oldStart: 1, oldCount: 3, lines: ['-one', '-two', '+ONE', '+TWO', ' three'] });

describe('one zero-context hunk per picked line (the done-when)', () => {
  it('⚠️ THE ISSUE’S EXAMPLE: delete `one`, add `ONE` — `ONE` takes `one`’s place', () => {
    // The case the edited-body algorithm got wrong: it put `two` between them.
    expect(hunksOf(patchOf(BLOCK, pick(BLOCK, '-one', '+ONE')))).toEqual([
      ['@@ -1,1 +0,0 @@', '-one'],
      ['@@ -1,0 +1,1 @@', '+ONE'],
    ]);
  });

  it('⚠️ AND ITS MIRROR: the SECOND change of the block, which reordering could not fix', () => {
    expect(hunksOf(patchOf(BLOCK, pick(BLOCK, '-two', '+TWO')))).toEqual([
      ['@@ -2,1 +1,0 @@', '-two'],
      ['@@ -2,0 +2,1 @@', '+TWO'],
    ]);
  });

  it('every hunk is zero-context: no line of it starts with a space', () => {
    const p = patchOf(BLOCK, pick(BLOCK, '-one', '-two', '+ONE', '+TWO'));
    for (const h of hunksOf(p)) {
      expect(h).toHaveLength(2);
      expect(h[1][0] === '+' || h[1][0] === '-').toBe(true);
    }
  });

  it('writes git’s own `-U0` spelling: a zero-length range names the line BEFORE it', () => {
    // Measured: `git diff -U0` for "delete line 3" is `@@ -3 +2,0 @@`, and for "add
    // a line after line 2" is `@@ -2,0 +3 @@`. The issue's sketch (`+3,0`, `-3,0`)
    // also applies, to the same place, but this is the form git itself writes.
    const del = diff({ oldStart: 2, oldCount: 3, lines: [' two', '-three', ' four'] });
    expect(hunksOf(patchOf(del, pick(del, '-three')))).toEqual([['@@ -3,1 +2,0 @@', '-three']]);
    const add = diff({ oldStart: 2, oldCount: 2, lines: [' two', '+X', ' three'] });
    expect(hunksOf(patchOf(add, pick(add, '+X')))).toEqual([['@@ -2,0 +3,1 @@', '+X']]);
  });

  it('ends with a newline, or apply reports a corrupt patch', () => {
    expect(patchOf(BLOCK, pick(BLOCK, '-one')).endsWith(LF)).toBe(true);
  });

  it('carries the file header verbatim', () => {
    expect(patchOf(BLOCK, pick(BLOCK, '-one')).startsWith(HEADER.join(LF) + LF)).toBe(true);
  });
});

describe('⚠️ line numbers are tracked across earlier picks in the same file', () => {
  // Measured: apply places each hunk at its NEW-side number in the file as patched
  // so far. A second hunk whose number ignored the first put the line one row too
  // low, and git accepted it.
  const TWO = diff(
    { oldStart: 1, oldCount: 4, lines: ['-one', '+ONE', '+ONE-B', ' two', ' three', ' four'] },
    { oldStart: 7, oldCount: 4, lines: [' seven', ' eight', ' nine', '-ten', '+TEN'] }
  );

  it('an addition in the first hunk moves every later new-side number down one', () => {
    expect(hunksOf(patchOf(TWO, pick(TWO, '+ONE-B', '-ten', '+TEN')))).toEqual([
      ['@@ -1,0 +2,1 @@', '+ONE-B'],
      ['@@ -10,1 +10,0 @@', '-ten'],
      ['@@ -10,0 +11,1 @@', '+TEN'],
    ]);
  });

  it('a deletion in the first hunk moves them up one', () => {
    expect(hunksOf(patchOf(TWO, pick(TWO, '-one', '+TEN')))).toEqual([
      ['@@ -1,1 +0,0 @@', '-one'],
      ['@@ -10,0 +10,1 @@', '+TEN'],
    ]);
  });

  it('picks come out in FILE order whatever order they were made in', () => {
    const sel = new Set([...pick(TWO, '+TEN'), ...pick(TWO, '-one')]);
    expect(hunksOf(patchOf(TWO, sel)).map((h) => h[1])).toEqual(['-one', '+TEN']);
  });
});

describe('where an added line goes when the line it replaces is kept', () => {
  it('the k-th `+` of a block goes straight after the k-th `-`', () => {
    // `+TWO` alone, `two` kept: it lands after `two`, i.e. `one two TWO three`.
    expect(hunksOf(patchOf(BLOCK, pick(BLOCK, '+TWO')))).toEqual([['@@ -2,0 +3,1 @@', '+TWO']]);
    // `+ONE` alone: after `one`, i.e. `one ONE two three`.
    expect(hunksOf(patchOf(BLOCK, pick(BLOCK, '+ONE')))).toEqual([['@@ -1,0 +2,1 @@', '+ONE']]);
  });

  it('a `+` past the last `-` goes after that last one, where git itself puts it', () => {
    const d = diff({ oldStart: 1, oldCount: 2, lines: ['-a', '+A', '+B', '+C', ' z'] });
    expect(hunksOf(patchOf(d, pick(d, '+C')))).toEqual([['@@ -1,0 +2,1 @@', '+C']]);
  });

  it('a PURE ADDITION keeps git’s position, after the context above it', () => {
    const d = diff({ oldStart: 1, oldCount: 3, lines: [' a', '+X', '+Y', ' b', ' c'] });
    expect(hunksOf(patchOf(d, pick(d, '+Y')))).toEqual([['@@ -1,0 +2,1 @@', '+Y']]);
    // two picks at the same spot are ONE hunk — see the next test for why
    expect(hunksOf(patchOf(d, pick(d, '+X', '+Y')))).toEqual([['@@ -1,0 +2,2 @@', '+X', '+Y']]);
  });

  it('⚠️⚠️ TWO ADDITIONS ABOVE LINE 1 ARE ONE HUNK, or git stages them in REVERSE', () => {
    // Found in review, then measured: with `--unidiff-zero` an old start of 0
    // pins a hunk to the top whatever its new-side number says, so
    // `@@ -0,0 +1,1 @@ +a` then `@@ -0,0 +2,1 @@ +b` staged `b a c`. One hunk —
    // git's own `-U0` shape — stages `a b c`.
    const d = diff({ oldStart: 1, oldCount: 1, lines: ['+a', '+b', ' c'] });
    expect(hunksOf(patchOf(d, pick(d, '+a', '+b')))).toEqual([['@@ -0,0 +1,2 @@', '+a', '+b']]);
  });

  it('a run that ends in a no-newline line is written last as a whole', () => {
    const d = diff({ oldStart: 1, oldCount: 2, lines: [' a', '-b', '+X', '+Y', NOTE] });
    expect(hunksOf(patchOf(d, pick(d, '-b', '+X', '+Y')))).toEqual([
      ['@@ -2,1 +1,0 @@', '-b'],
      ['@@ -2,0 +2,2 @@', '+X', '+Y', NOTE],
    ]);
  });

  it('a PURE DELETION is one hunk per removed line', () => {
    const d = diff({ oldStart: 1, oldCount: 4, lines: [' a', '-b', '-c', ' d'] });
    expect(hunksOf(patchOf(d, pick(d, '-c')))).toEqual([['@@ -3,1 +2,0 @@', '-c']]);
    expect(hunksOf(patchOf(d, pick(d, '-b', '-c')))).toEqual([
      ['@@ -2,1 +1,0 @@', '-b'],
      ['@@ -3,1 +1,0 @@', '-c'],
    ]);
  });

  it('a hunk against an EMPTY old file (`@@ -0,0`) inserts from the top', () => {
    const d = diff({ oldStart: 0, oldCount: 0, lines: ['+a', '+b'] });
    expect(hunksOf(patchOf(d, pick(d, '+b')))).toEqual([['@@ -0,0 +1,1 @@', '+b']]);
  });
});

describe('⚠️ a missing final newline', () => {
  it('the `\\` note travels with its line', () => {
    const d = diff({ oldStart: 1, oldCount: 2, lines: [' a', '-b', NOTE, '+B', '+c'] });
    expect(hunksOf(patchOf(d, pick(d, '-b', '+B')))).toEqual([
      ['@@ -2,1 +1,0 @@', '-b', NOTE],
      ['@@ -2,0 +2,1 @@', '+B'],
    ]);
  });

  it('⚠️ REFUSES an added line after a KEPT last line with no newline (git would glue them)', () => {
    // Measured: git accepted it and the index read `a\nbc\n`.
    const d = diff({ oldStart: 1, oldCount: 2, lines: [' a', '-b', NOTE, '+B', '+c'] });
    expect(selectedLinesPatch(d, pick(d, '+c'))).toEqual({ ok: false, why: 'no-newline' });
    // …and deleting that line too makes it fine
    expect(selectedLinesPatch(d, pick(d, '-b', '+c')).ok).toBe(true);
  });

  it('⚠️ REFUSES a no-newline line that would not end up LAST', () => {
    // Measured: git accepted it and the index read `a\nBb\nc\n`.
    const d = diff({ oldStart: 1, oldCount: 3, lines: [' a', '-b', '-c', '+B', NOTE] });
    expect(selectedLinesPatch(d, pick(d, '+B'))).toEqual({ ok: false, why: 'no-newline' });
    expect(selectedLinesPatch(d, pick(d, '-b', '+B'))).toEqual({ ok: false, why: 'no-newline' });
    // with every old line after it deleted, it IS last — and it is WRITTEN last,
    // after the deletion that sorts after it, numbered as if that had not run
    expect(hunksOf(patchOf(d, pick(d, '-c', '+B')))).toEqual([
      ['@@ -3,1 +2,0 @@', '-c'],
      ['@@ -2,0 +3,1 @@', '+B', NOTE],
    ]);
  });

  it('a later ADDITION after a no-newline line is refused too', () => {
    const d = diff(
      { oldStart: 1, oldCount: 1, lines: ['-a', '+A', NOTE] },
      { oldStart: 3, oldCount: 0, lines: ['+Z'] }
    );
    expect(selectedLinesPatch(d, pick(d, '-a', '+A', '+Z'))).toEqual({ ok: false, why: 'no-newline' });
  });

  it('a no-newline line appended after the old last line is allowed — it is last', () => {
    const d = diff({ oldStart: 1, oldCount: 3, lines: [' a', ' b', '-c', '+C', NOTE] });
    expect(hunksOf(patchOf(d, pick(d, '+C')))).toEqual([['@@ -3,0 +4,1 @@', '+C', NOTE]]);
  });

  it('a kept old line between hunks after it counts as kept', () => {
    const d = diff(
      { oldStart: 1, oldCount: 2, lines: ['-a', '+A', NOTE, ' b'] },
      { oldStart: 5, oldCount: 1, lines: ['-e'] }
    );
    expect(selectedLinesPatch(d, pick(d, '+A', '-e'))).toEqual({ ok: false, why: 'no-newline' });
  });
});

describe('CRLF and odd selections', () => {
  it('⚠️ A CRLF FILE’S CARRIAGE RETURNS ARE CARRIED, byte for byte', () => {
    const d = diff({ oldStart: 1, oldCount: 2, lines: [`-one${CR}`, `+ONE${CR}`, ` two${CR}`] });
    const p = patchOf(d, pick(d, `-one${CR}`, `+ONE${CR}`));
    expect(p).toContain(`${LF}-one${CR}${LF}`);
    expect(p).toContain(`${LF}+ONE${CR}${LF}`);
  });

  it('nothing picked is a refusal, not an empty patch', () => {
    expect(selectedLinesPatch(BLOCK, new Set())).toEqual({ ok: false, why: 'nothing-picked' });
  });

  it('a context line in the selection is ignored, never staged', () => {
    const sel = new Set([lineKey(0, 4)]); // ' three'
    expect(selectedLinesPatch(BLOCK, sel)).toEqual({ ok: false, why: 'nothing-picked' });
    expect(isPickable(' three')).toBe(false);
    expect(isPickable(NOTE)).toBe(false);
    expect(isPickable('-one')).toBe(true);
    expect(isPickable('+ONE')).toBe(true);
  });

  it('counts what it picked', () => {
    const r = selectedLinesPatch(BLOCK, pick(BLOCK, '-one', '+ONE', '+TWO'));
    expect(r.ok && r.picked).toBe(3);
  });
});

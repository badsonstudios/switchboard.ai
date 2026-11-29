// Staging individual LINES of a file (issue 1056, split from E24 Git v2 item 14).
//
// ⚠️⚠️ **ONE ZERO-CONTEXT HUNK PER PICKED LINE, NEVER AN EDITED HUNK BODY.** The
// edited-body algorithm (drop an unpicked `+`, turn an unpicked `-` into context)
// was built for item 14, applied cleanly, and put the WRONG CONTENT in the index:
// git writes all of a block's deletions before its additions, so the converted
// context line lands between a picked `-` and a picked `+`. The counter-example is
// pinned in `main/git/git-hunks.test.ts`. What this module does instead is say,
// for every picked line on its own, "delete old line N" or "insert this line after
// old line N", and let `git apply --unidiff-zero` place each one.
//
// ⚠️ **WHAT WAS MEASURED BEFORE THIS WAS WRITTEN** (git 2.51, scratch repos,
// `apply --cached --unidiff-zero`, index content read back with `git show :f`):
//
//  1. **The NEW-side number is what places a hunk.** apply guesses position
//     `newpos - 1` in the image AS PATCHED SO FAR and searches outward from there
//     for the old lines. For an insertion the old lines are empty, which match
//     anywhere, so the guess IS the answer. Two picks whose second new-side number
//     ignored the first put the added line one row too low — and git accepted it.
//     Hence the running `delta` below: "line numbers tracked across earlier picks".
//  2. **Both header spellings land in the same place.** The issue's sketch,
//     `@@ -N,1 +N,0 @@`, and git's own `-U0` spelling, `@@ -N,1 +N-1,0 @@` (a
//     zero-length range names the line AFTER WHICH it sits), gave identical index
//     content. This module writes git's spelling, so a patch reads exactly like
//     `git diff -U0` would.
//     (With git's spelling apply tries the line BEFORE the target first; if that
//     line has the same text it deletes that one instead, which leaves identical
//     content.)
//  3. **A missing final newline can be corrupted SILENTLY.** Inserting a line after
//     a kept last line that has no newline gave `a\nbc\n`; inserting a no-newline
//     line anywhere but the end gave `a\nBb\nc\n`. git accepted both. So those two
//     selections are REFUSED here, with a reason, rather than handed to git.
//  4. **An old start of 0 pins a hunk to the TOP**, whatever its new-side number
//     says (found in review, then measured): two separate insertions above line 1
//     staged in REVERSE order. So picked additions that sit at the same spot are
//     written as ONE hunk — still zero-context — which is also how `git diff -U0`
//     writes them. "One hunk per picked line" is otherwise exact.

/** The parts of a hunk this module reads. Structural, so main's `Hunk` and the
 * renderer's `HunkDto` both fit. */
export interface LineHunk {
  /** body lines, each still carrying its leading ' ', '-', '+' or '\' */
  readonly lines: readonly string[];
  readonly oldStart: number;
  readonly oldCount: number;
}

/** One file's diff: the verbatim `diff --git` / `---` / `+++` lines and its hunks. */
export interface LineDiff {
  readonly header: readonly string[];
  readonly hunks: readonly LineHunk[];
}

/** Which lines are picked, as `lineKey(hunkIndex, lineIndex)` strings. */
export type LineSelection = ReadonlySet<string>;

export type LinePatch =
  | { ok: true; patch: string; picked: number }
  | {
      ok: false;
      /**
       * `nothing-picked` — no `+`/`-` line was in the selection.
       * `no-newline` — the selection would put text after a line that has no
       * newline at its end, which git accepts and gets wrong (see 3 above).
       */
      why: 'nothing-picked' | 'no-newline';
    };

/** The key one line of one hunk is picked by. */
export function lineKey(hunk: number, line: number): string {
  return `${hunk}:${line}`;
}

/** Only an added or removed line can be picked; context and `\` notes cannot. */
export function isPickable(line: string): boolean {
  return line[0] === '+' || line[0] === '-';
}

interface Pick {
  readonly kind: '-' | '+';
  /** the body line, marker included */
  readonly line: string;
  /** the `\ No newline at end of file` note that travels with it, if any */
  readonly note: string | undefined;
  /** a deletion: the old line number. An addition: the old line it goes AFTER. */
  readonly old: number;
  /** file order, so ties keep the order git wrote them in */
  readonly seq: number;
}

/**
 * The patch that stages exactly the picked lines of one file.
 *
 * ⚠️ **WHERE AN ADDED LINE GOES WHEN THE LINE IT REPLACES IS KEPT.** git writes a
 * change block as all its `-` lines then all its `+` lines, and reads them as
 * pairs: the k-th added line replaces the k-th removed one. So the k-th `+` of a
 * block is placed straight AFTER the k-th `-` (any `+` past the last `-` goes after
 * that last one, where git itself puts them; a block with no `-` keeps git's
 * position). Picking `-one` and `+ONE` from `-one -two +ONE +TWO` therefore gives
 * `ONE two`, and its mirror gives `one TWO` — the two cases no edited hunk body can
 * get right together. An added line's landing spot depends only on the diff, never
 * on what else is picked.
 */
export function selectedLinesPatch(diff: LineDiff, selection: LineSelection): LinePatch {
  const picks: Pick[] = [];
  /** old lines with no newline at their end that the selection KEEPS */
  const keptNoEol: number[] = [];
  /** every old line number the diff covers, and which of them are deleted */
  let lastOld = 0;
  const deleted = new Set<number>();
  let seq = 0;

  diff.hunks.forEach((hunk, h) => {
    const { lines } = hunk;
    // ⚠️ A ZERO-COUNT RANGE NAMES THE LINE BEFORE IT (`@@ -0,0 +1,3 @@` is "before
    // line 1"), while a non-empty one names its own first line.
    let oldBefore = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1;
    let i = 0;
    while (i < lines.length) {
      const first = lines[i][0];
      if (first !== '-' && first !== '+') {
        // context (both sides), or a `\` note belonging to context
        if (first === ' ') oldBefore++;
        i++;
        continue;
      }
      // A change block: a run of `-`/`+` lines (and their `\` notes).
      const blockBefore = oldBefore;
      const dels: number[] = [];
      let adds = 0;
      while (i < lines.length && (lines[i][0] === '-' || lines[i][0] === '+' || lines[i][0] === '\\')) {
        const line = lines[i];
        const kind = line[0];
        if (kind === '\\') {
          i++;
          continue;
        }
        const note = lines[i + 1]?.[0] === '\\' ? lines[i + 1] : undefined;
        const picked = selection.has(lineKey(h, i));
        if (kind === '-') {
          oldBefore++;
          dels.push(oldBefore);
          if (picked) {
            picks.push({ kind: '-', line, note, old: oldBefore, seq: seq++ });
            deleted.add(oldBefore);
          } else if (note !== undefined) {
            keptNoEol.push(oldBefore);
          }
        } else {
          const anchor = dels.length > 0 ? dels[Math.min(adds, dels.length - 1)] : blockBefore;
          adds++;
          if (picked) picks.push({ kind: '+', line, note, old: anchor, seq: seq++ });
        }
        i++;
      }
    }
    lastOld = Math.max(lastOld, oldBefore);
  });

  if (picks.length === 0) return { ok: false, why: 'nothing-picked' };

  // File order: a deletion of line N sorts at N, an insertion after line N at
  // N + ½ — so it lands after a deletion of N and before a deletion of N + 1.
  const sortKey = (p: Pick): number => (p.kind === '-' ? p.old : p.old + 0.5);
  picks.sort((a, b) => sortKey(a) - sortKey(b) || a.seq - b.seq);

  // ⚠️ THE TWO SELECTIONS GIT WOULD ACCEPT AND GET WRONG (measured, see the top).
  for (const [n, p] of picks.entries()) {
    if (p.kind !== '+') continue;
    // (a) text inserted after a kept old line that has no newline is glued onto it
    if (keptNoEol.some((o) => p.old >= o)) return { ok: false, why: 'no-newline' };
    if (p.note === undefined) continue;
    // (b) a line with no newline must end up LAST: no later addition, and every
    // old line after its anchor deleted
    if (picks.slice(n + 1).some((q) => q.kind === '+')) return { ok: false, why: 'no-newline' };
    for (let o = p.old + 1; o <= lastOld; o++) {
      if (!deleted.has(o)) return { ok: false, why: 'no-newline' };
    }
  }

  const out = [...diff.header];
  /**
   * An added line with no newline (and any run it ends) is written LAST, after any deletions that sort
   * after it, so the patch never has a newline-less line in the middle of the
   * file even for a moment. Its number is taken at its own place in file order:
   * everything after that place is being deleted, so the place is the end of the
   * file either way — and it does NOT move `delta`, because the deletions written
   * before it run while it is not there yet.
   */
  let last: string[] = [];
  // How far the image apply is patching has moved from the old file, so far.
  let delta = 0;
  for (let n = 0; n < picks.length; ) {
    const p = picks[n];
    if (p.kind === '-') {
      const at = p.old + delta;
      out.push(`@@ -${p.old},1 +${at - 1},0 @@`, p.line);
      if (p.note !== undefined) out.push(p.note);
      delta--;
      n++;
      continue;
    }
    /**
     * ⚠️⚠️ **ADDITIONS THAT SHARE AN ANCHOR GO IN ONE HUNK — and a review caught
     * what happens otherwise, at the top of a file.** With `--unidiff-zero`, apply
     * treats an old start of 0 as "must match at the BEGINNING" and ignores the
     * new-side number. Two picked lines above line 1, written as two
     * `@@ -0,0 +1,1 @@` / `@@ -0,0 +2,1 @@` hunks, BOTH went to the top: measured,
     * base `c`, picks `+a` `+b`, index `b a c`. Accepted by git. Written as one
     * `@@ -0,0 +1,2 @@` hunk — git's own `-U0` shape — they land `a b c`. It is
     * the ordinary case of adding two imports, so it is done for every shared
     * anchor rather than only for 0.
     */
    const run: Pick[] = [];
    while (n < picks.length && picks[n].kind === '+' && picks[n].old === p.old) run.push(picks[n++]);
    const hunk = [`@@ -${p.old},0 +${p.old + delta + 1},${run.length} @@`];
    for (const q of run) {
      hunk.push(q.line);
      if (q.note !== undefined) hunk.push(q.note);
    }
    // only the LAST line of a run can carry a note — (b) refused anything after it
    if (run[run.length - 1].note !== undefined) last = hunk;
    else {
      out.push(...hunk);
      delta += run.length;
    }
  }
  out.push(...last);
  // ⚠️ The trailing newline is load-bearing: without it apply says "corrupt patch".
  return { ok: true, patch: `${out.join('\n')}\n`, picked: picks.length };
}

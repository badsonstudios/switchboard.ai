// "Hide comment-only changes" (issue 1652): which hunks of a diff change only
// comments, and how the diff panel folds them.
//
// ⚠️ **PURE, AND NO MONACO IN HERE.** The two Monaco facts this needs — the hunks
// and the tokens — are fetched by `comment-only-monaco.ts` and handed in, so
// every rule below is tested as a rule. The rules are the issue's own:
//
//  - a LINE is comment-only when every non-whitespace token on it is a comment
//    token; a line with nothing but whitespace is blank;
//  - a HUNK is hidden only if ALL its changed lines, on both sides, are comment
//    or blank — and at least one of them is a comment. One line of code in a
//    hunk and the whole hunk shows: a mixed hunk is exactly the one a reviewer
//    must not skip;
//  - a language Monaco cannot tokenize gives no comment tokens at all, so
//    nothing in it is ever hidden. Showing everything is the safe direction.
//
// ⚠️ **WHY THE ORIGINAL SIDE IS REWRITTEN, NOT JUST HIDDEN.** The obvious build
// — Monaco hidden areas over the changed lines on both sides — was read against
// monaco 0.55's diff editor and does not survive it. The editor pads the shorter
// side of a change from LINE COUNTS (`computeRangeAlignment`), not drawn
// heights, so a hidden 2-line → 5-line change still gets three blank padding
// lines on the left; and inline mode draws deleted lines in a view zone marked
// `showInHiddenAreas: true`, so they show however hidden their anchor is. So a
// fold is built in two steps: the ORIGINAL side's text carries the MODIFIED
// side's lines for that hunk (Monaco then sees no change there at all), and the
// now-identical lines are hidden on both sides — equal lengths, so the
// alignment stays exact. The MODIFIED side is never touched: it is the real
// file, which is what Open file, the scroll memory and Ctrl+F all read. The
// original side's line numbers are mapped back to the real ones
// (`originalLineAt`).
import type { GitStatusDto } from './git-status';

/** One changed line, as the fold rule sees it. */
export type LineKind = 'blank' | 'comment' | 'code';

/** The part of Monaco's `Token` this reads: where it starts, and its type. */
export interface TokenLike {
  readonly offset: number;
  readonly type: string;
}

/**
 * Is this a comment token?
 *
 * Monarch types are dotted and carry the language as a postfix — `comment.ts`,
 * `comment.doc.ts`, `comment.content.html` — so the test is "one of the dotted
 * parts is `comment`", which is also the scope rule a theme uses to colour one.
 */
export function isCommentTokenType(type: string): boolean {
  return type.split('.').includes('comment');
}

/**
 * What kind of line this is.
 *
 * No tokens at all is CODE, never comment: it is what an untokenizable
 * language gives, and the fold must fail towards showing.
 */
export function lineKind(text: string, tokens: readonly TokenLike[] | undefined): LineKind {
  if (text.trim() === '') return 'blank';
  if (!tokens || tokens.length === 0) return 'code';
  // anything before the first token is text no token claimed
  if (text.slice(0, Math.max(0, tokens[0].offset)).trim() !== '') return 'code';
  for (let i = 0; i < tokens.length; i += 1) {
    const end = i + 1 < tokens.length ? tokens[i + 1].offset : text.length;
    if (text.slice(tokens[i].offset, end).trim() === '') continue;
    if (!isCommentTokenType(tokens[i].type)) return 'code';
  }
  return 'comment';
}

/**
 * One hunk, as Monaco's line diff reports it: 1-based line numbers, END
 * EXCLUSIVE on both sides (Monaco's `LineRange`). An empty side is a pure
 * insertion or deletion, and its start is where the lines would be.
 */
export interface LineHunk {
  readonly originalStart: number;
  readonly originalEnd: number;
  readonly modifiedStart: number;
  readonly modifiedEnd: number;
}

/** Changed lines it covers, both sides together. */
export function hunkSize(h: LineHunk): number {
  return h.originalEnd - h.originalStart + (h.modifiedEnd - h.modifiedStart);
}

/**
 * Does this hunk change only comments (and whitespace)?
 *
 * The kinds are looked up per side by 1-based line number; a line the caller
 * could not classify (`undefined`) counts as code, for the same fail-towards-
 * showing reason as `lineKind`.
 */
export function isCommentOnlyHunk(
  h: LineHunk,
  originalKind: (line: number) => LineKind | undefined,
  modifiedKind: (line: number) => LineKind | undefined
): boolean {
  let sawComment = false;
  const walk = (from: number, to: number, kind: (line: number) => LineKind | undefined): boolean => {
    for (let line = from; line < to; line += 1) {
      const k = kind(line);
      if (k === undefined || k === 'code') return false;
      if (k === 'comment') sawComment = true;
    }
    return true;
  };
  if (!walk(h.originalStart, h.originalEnd, originalKind)) return false;
  if (!walk(h.modifiedStart, h.modifiedEnd, modifiedKind)) return false;
  // a hunk of nothing but blank lines is a whitespace change, not a comment one
  return sawComment;
}

/**
 * Do the UNCHANGED lines mean the same thing on both sides?
 *
 * ⚠️ **THE HOLE IN "EVERY CHANGED LINE IS A COMMENT" (found in review).** Delete
 * a `/* start` line and a later `*\/` line and both hunks are comment-only — but
 * every unchanged line between them has just turned from comment into live
 * code. An unclosed `/*` does the opposite to the rest of the file. Neither shows
 * in the changed lines; both show here, as an unchanged line whose kind differs
 * between the sides. Any such line and the caller folds NOTHING in the file.
 *
 * Unchanged lines pair one for one between hunks, which is what a line diff is.
 */
export function unchangedLinesAgree(
  hunks: readonly LineHunk[],
  originalCount: number,
  originalKind: (line: number) => LineKind | undefined,
  modifiedKind: (line: number) => LineKind | undefined
): boolean {
  let o = 1;
  let m = 1;
  const walk = (originalEnd: number): boolean => {
    for (; o < originalEnd; o += 1, m += 1) {
      if (originalKind(o) !== modifiedKind(m)) return false;
    }
    return true;
  };
  for (const h of hunks) {
    if (!walk(h.originalStart)) return false;
    o = h.originalEnd;
    m = h.modifiedEnd;
  }
  return walk(originalCount + 1);
}

/** One folded hunk. */
export interface CommentFold {
  /**
   * Its place among this diff's comment-only hunks, 0-based — what a click on
   * its marker reveals. Counted over the ELIGIBLE hunks, revealed or not, so
   * opening one never renumbers the others.
   */
  readonly key: number;
  /** the real lines it hides on the modified side (end exclusive; empty for a deletion) */
  readonly modifiedStart: number;
  readonly modifiedEnd: number;
  /** the real ORIGINAL line it starts at (issue 1656: a find match on a removed line inside it) */
  readonly originalStart: number;
  /** the same lines' place in the DRAWN original (same length as the modified range) */
  readonly displayStart: number;
  readonly displayEnd: number;
  /** lines it stands for, as the marker counts them */
  readonly removed: number;
  readonly added: number;
}

export interface CommentFoldPlan {
  readonly folds: readonly CommentFold[];
  /** the original side as drawn: each folded hunk's lines are the modified side's */
  readonly displayOriginal: readonly string[];
  /** the real original line a drawn line shows, or `null` inside a fold */
  originalLineAt(displayLine: number): number | null;
}

/** A stretch of the drawn original that is the real original, line for line. */
interface Run {
  displayStart: number;
  realStart: number;
  length: number;
}

/**
 * Build the folds.
 *
 * `commentOnly[i]` says whether `hunks[i]` is eligible; `revealed` holds the
 * keys the reader has opened. Hunks must be in file order, which is how Monaco
 * returns them.
 */
export function planCommentFolds(
  originalLines: readonly string[],
  modifiedLines: readonly string[],
  hunks: readonly LineHunk[],
  commentOnly: readonly boolean[],
  revealed: ReadonlySet<number>
): CommentFoldPlan {
  const out: string[] = [];
  const runs: Run[] = [];
  const folds: CommentFold[] = [];
  /** the next real original line not yet copied */
  let cursor = 1;
  const copyTo = (endExclusive: number): void => {
    if (endExclusive <= cursor) return;
    runs.push({ displayStart: out.length + 1, realStart: cursor, length: endExclusive - cursor });
    for (let line = cursor; line < endExclusive; line += 1) out.push(originalLines[line - 1] ?? '');
    cursor = endExclusive;
  };
  let key = 0;
  hunks.forEach((h, i) => {
    if (!commentOnly[i]) return;
    const k = key;
    key += 1;
    if (revealed.has(k)) return;
    copyTo(h.originalStart);
    const displayStart = out.length + 1;
    for (let line = h.modifiedStart; line < h.modifiedEnd; line += 1) out.push(modifiedLines[line - 1] ?? '');
    folds.push({
      key: k,
      modifiedStart: h.modifiedStart,
      modifiedEnd: h.modifiedEnd,
      originalStart: h.originalStart,
      displayStart,
      displayEnd: out.length + 1,
      removed: h.originalEnd - h.originalStart,
      added: h.modifiedEnd - h.modifiedStart,
    });
    cursor = h.originalEnd;
  });
  copyTo(originalLines.length + 1);
  return {
    folds,
    displayOriginal: out,
    originalLineAt(displayLine: number): number | null {
      // binary search: this runs for every line number Monaco paints
      let lo = 0;
      let hi = runs.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const r = runs[mid];
        if (displayLine < r.displayStart) hi = mid - 1;
        else if (displayLine >= r.displayStart + r.length) lo = mid + 1;
        else return r.realStart + (displayLine - r.displayStart);
      }
      return null;
    },
  };
}

/**
 * Keep only the folds Monaco will really draw as unchanged.
 *
 * ⚠️ **A FOLD IS AN ASSUMPTION ABOUT MONACO'S NEXT DIFF** (found in review): once
 * the drawn original carries the modified side's lines, the editor is expected
 * to pair them as unchanged. Its diff slides change boundaries to read well,
 * and a neighbouring code change could slide into the now-identical lines — the
 * hidden area would then cover part of a real change. So the drawn text is
 * diffed again here, exactly as the editor will diff it, and any fold a change
 * touches is dropped (shown). A few rounds at most, because dropping one fold
 * changes the text; `null` if it will not settle, which folds nothing.
 */
export function settleFolds(
  originalLines: readonly string[],
  modifiedLines: readonly string[],
  hunks: readonly LineHunk[],
  commentOnly: readonly boolean[],
  diff: (original: string[], modified: string[]) => LineHunk[] | null
): boolean[] | null {
  let eligible = [...commentOnly];
  for (let round = 0; round < 3; round += 1) {
    const plan = planCommentFolds(originalLines, modifiedLines, hunks, eligible, new Set());
    if (plan.folds.length === 0) return eligible;
    const redrawn = diff([...plan.displayOriginal], [...modifiedLines]);
    if (redrawn === null) return null;
    const touched = new Set<number>();
    for (const f of plan.folds) {
      if (f.modifiedEnd === f.modifiedStart) continue; // hides no line
      const hit = redrawn.some((c) =>
        c.modifiedEnd > c.modifiedStart
          ? c.modifiedStart < f.modifiedEnd && f.modifiedStart < c.modifiedEnd
          : c.modifiedStart > f.modifiedStart && c.modifiedStart < f.modifiedEnd
      );
      if (hit) touched.add(f.key);
    }
    if (touched.size === 0) return eligible;
    let key = 0;
    eligible = eligible.map((v) => {
      if (!v) return false;
      const k = key;
      key += 1;
      return !touched.has(k);
    });
  }
  return null;
}

/** Split text into lines the way Monaco's text model does. */
export function splitModelLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

/** What a diff host is told about the folds. */
export interface CommentFoldState {
  /** hunks folded right now */
  hidden: number;
  /** every hunk of this file is comment-only (and there is at least one) */
  wholeFile: boolean;
}

/**
 * The paths worth classifying: tracked, not in conflict, not binary. Untracked
 * files are left out — a brand-new file that is nothing but comments is rare,
 * and every one would cost a read — and each path is asked once.
 *
 * ⚠️ **A FILE WITH STAGED AND UNSTAGED CHANGES IS LEFT OUT TOO** (found in
 * review). The tag is read off HEAD versus the disk, and such a file is two
 * rows: a staged code change undone on disk plus a comment edit reads as
 * "comments only" overall, and the Staged row would wear the tag while
 * committing it commits code.
 */
export function commentTagCandidates(status: GitStatusDto): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const f of status.files) {
    if (f.untracked || f.conflicted || (f.staged && f.unstaged) || seen.has(f.path)) continue;
    const st = status.stats?.[f.path];
    if (st?.staged?.binary || st?.unstaged?.binary) continue;
    seen.add(f.path);
    out.push(f.path);
  }
  return out;
}

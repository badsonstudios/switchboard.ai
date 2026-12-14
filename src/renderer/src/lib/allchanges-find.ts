// Find across every file in the all-changes panel (issue 1656, §5.31).
//
// The panel stacks every changed file as its own Monaco diff editor, and folds
// the ones it cannot afford to open. Monaco's find searches ONE editor, and a
// folded file has no editor at all — so "where else did the agent touch this
// name?" had no answer short of opening each file. This module is the search
// itself: plain text in, grouped hits out, no editor and no DOM, so the rules
// are tested here rather than through seventeen mounted editors.
//
// WHAT COUNTS AS ONE MATCH. A diff shows an unchanged line on BOTH sides, so
// searching both texts raw would count every unchanged line twice — "17
// matches" that are really 12. So each file's two sides are lined up first
// (a line diff, below) and the search runs over:
//
//   • the MODIFIED side, every line — the added ones and the unchanged ones;
//   • the ORIGINAL side, only the lines that were removed.
//
// Which is exactly what a reader sees once: every line of the new file, plus
// the red lines that are gone.
//
// THE LINE DIFF IS OURS, NOT MONACO'S, because a folded file has no editor to
// ask. It is Myers' algorithm over interned lines with an edit budget; past the
// budget the middle of the file is treated as all-changed. That degrades only
// the LABEL of a line (a moved block reads as removed-and-added) and can count
// an unchanged line on both sides — never miss a match. Monaco's own diff may
// pair a few lines differently from this one; a hit still names a real line on
// a real side, so revealing it lands where it says.
import type { FindQuery } from '../extensibility/contributions';
import { matcher } from './document-find';
import { splitModelLines } from './comment-only';

/** What a line is in the diff. */
export type ChangeLineKind = 'added' | 'removed' | 'context';

/** One match inside one file's diff. Lines and columns are 1-based, like Monaco's. */
export interface DiffLineMatch {
  /** which editor the line lives in: removed lines are the original's, the rest the modified's */
  side: 'original' | 'modified';
  /** the line on that side */
  line: number;
  /**
   * The MODIFIED line this sits at — itself for a modified-side match, and for
   * a removed line the line it was removed from above. The inline layout draws
   * removed lines inside the modified editor, so that is where a reveal goes.
   */
  anchor: number;
  column: number;
  length: number;
  kind: ChangeLineKind;
  /** the whole line, for the results list */
  text: string;
}

/** A match, with the file it was found in. */
export interface AllChangesHit extends DiffLineMatch {
  /** the stack's key for the file (`group:path`) */
  fileKey: string;
  path: string;
}

/** One file's two sides, or why there are none. */
export interface SearchableFile {
  key: string;
  path: string;
  /** `null` = the file could not be read or is not text, and was not searched */
  sides: { original: string; modified: string } | null;
}

export interface AllChangesSearch {
  /** in reading order: file by file down the stack, line by line inside each */
  hits: AllChangesHit[];
  /** every match found — `hits` stops at the cap, this does not */
  total: number;
  /** files with at least one match */
  files: number;
  /** `hits` is shorter than `total` */
  truncated: boolean;
  /** files that could not be searched (too large, binary, unreadable) */
  unreadable: number;
}

/**
 * How many hits are LISTED. The count goes on past it; the list and the marks
 * stop, for `lib/document-find`'s reason — tens of thousands of decorations is
 * a pane that stops responding.
 */
export const HIT_CAP = 2000;

/**
 * The most edits the line diff will look for before giving up on a file's
 * middle. Memory is about this squared over two, in 32-bit numbers: ~2 MB.
 */
export const EDIT_BUDGET = 1000;

/**
 * And a bound on the WORK, which is lines times edits: this runs on the
 * renderer's main thread, and a regenerated 100,000-line lockfile at the full
 * edit budget would hold it for seconds. A large, heavily changed file gets
 * fewer edits looked for — so its middle reads as all-changed sooner — rather
 * than a frozen window.
 */
export const WORK_BUDGET = 20_000_000;

/**
 * Which lines of each side are unchanged — the two arrays are "kept" flags,
 * and the kept lines pair up in order.
 */
export function keptLines(
  original: readonly string[],
  modified: readonly string[],
  budget = EDIT_BUDGET
): { originalKept: Uint8Array; modifiedKept: Uint8Array } {
  const n = original.length;
  const m = modified.length;
  const originalKept = new Uint8Array(n);
  const modifiedKept = new Uint8Array(m);
  // the common head and tail first: an ordinary edit is a few lines in the
  // middle of a long file, and these cost nothing
  let head = 0;
  while (head < n && head < m && original[head] === modified[head]) {
    originalKept[head] = 1;
    modifiedKept[head] = 1;
    head += 1;
  }
  let tail = 0;
  while (
    tail < n - head &&
    tail < m - head &&
    original[n - 1 - tail] === modified[m - 1 - tail]
  ) {
    originalKept[n - 1 - tail] = 1;
    modifiedKept[m - 1 - tail] = 1;
    tail += 1;
  }
  // the middle, as numbers: one string comparison per distinct line, not per step
  const ids = new Map<string, number>();
  const intern = (s: string): number => {
    let id = ids.get(s);
    if (id === undefined) {
      id = ids.size;
      ids.set(s, id);
    }
    return id;
  };
  const a = Int32Array.from(original.slice(head, n - tail), intern);
  const b = Int32Array.from(modified.slice(head, m - tail), intern);
  markMyers(a, b, budget, (i, j) => {
    originalKept[head + i] = 1;
    modifiedKept[head + j] = 1;
  });
  return { originalKept, modifiedKept };
}

/**
 * Myers' O(ND) diff over two id arrays, calling `keep` for every pair on the
 * shortest edit script's diagonals. Gives up (keeps nothing) past `budget` edits.
 */
function markMyers(
  a: Int32Array,
  b: Int32Array,
  budget: number,
  keep: (i: number, j: number) => void
): void {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return;
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  // per step, the slice of `v` the backtrack needs: k-1 and k+1 for every k in [-d, d]
  const trace: Int32Array[] = [];
  let found = -1;
  const limit = Math.min(max, budget, Math.floor(WORK_BUDGET / max));
  outer: for (let d = 0; d <= limit; d += 1) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break outer;
      }
    }
  }
  if (found < 0) return;
  let x = n;
  let y = m;
  for (let d = found; d > 0; d -= 1) {
    const snap = trace[d];
    const at = (k: number): number => snap[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
      keep(x, y);
    }
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    x -= 1;
    y -= 1;
    keep(x, y);
  }
}

/** One file's lines, and which of them are unchanged — everything a search needs but the term. */
export interface PreparedDiff {
  before: string[];
  after: string[];
  originalKept: Uint8Array;
  modifiedKept: Uint8Array;
}

/** Split and line up one file's two sides. Independent of the term, so worth keeping. */
export function prepareDiff(original: string, modified: string, budget = EDIT_BUDGET): PreparedDiff {
  // A side that is not there at all (an added or a deleted file) has NO lines,
  // where splitting '' would give it one empty one.
  const before = original === '' ? [] : splitModelLines(original);
  const after = modified === '' ? [] : splitModelLines(modified);
  return { before, after, ...keptLines(before, after, budget) };
}

/**
 * Prepared diffs by the SIDES OBJECT they came from. The panel keeps one sides
 * object per file per status, so typing a word — several searches — lines each
 * file up once instead of once per keystroke; a new status brings new objects,
 * and the old entries go with them.
 */
const prepared = new WeakMap<object, PreparedDiff>();

function preparedFor(sides: { original: string; modified: string }, budget: number): PreparedDiff {
  if (budget !== EDIT_BUDGET) return prepareDiff(sides.original, sides.modified, budget);
  let p = prepared.get(sides);
  if (!p) {
    p = prepareDiff(sides.original, sides.modified, budget);
    prepared.set(sides, p);
  }
  return p;
}

/**
 * Every match in one file's diff, in reading order: down the file, a removed
 * line above the line that replaced it (the order the inline view draws them).
 *
 * `null` for a term that searches nothing (empty, or one that will not compile).
 */
export function searchDiff(
  original: string,
  modified: string,
  query: FindQuery,
  budget = EDIT_BUDGET
): DiffLineMatch[] | null {
  return searchPrepared(prepareDiff(original, modified, budget), query);
}

/** `searchDiff` over a file already lined up. */
export function searchPrepared(diff: PreparedDiff, query: FindQuery): DiffLineMatch[] | null {
  const re = matcher(query.term, query);
  if (!re) return null;
  const { before, after, originalKept, modifiedKept } = diff;
  const out: DiffLineMatch[] = [];
  const scan = (
    text: string,
    side: DiffLineMatch['side'],
    line: number,
    anchor: number,
    kind: ChangeLineKind
  ): void => {
    re.lastIndex = 0;
    for (const hit of text.matchAll(re)) {
      if (hit[0].length === 0) continue;
      out.push({ side, line, anchor, column: (hit.index ?? 0) + 1, length: hit[0].length, kind, text });
    }
  };
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && !originalKept[i]) {
      // removed: it sat above the modified line `j` is on now (clamped for a
      // removal at the very end, or a deleted file)
      scan(before[i], 'original', i + 1, Math.max(1, Math.min(j + 1, after.length)), 'removed');
      i += 1;
    } else if (j < after.length) {
      const kept = !!modifiedKept[j];
      scan(after[j], 'modified', j + 1, j + 1, kept ? 'context' : 'added');
      // an unchanged line steps both sides: its original twin is the same text
      if (kept) i += 1;
      j += 1;
    } else {
      // only kept original lines remain, which cannot happen with paired flags —
      // but a loop that cannot advance must not spin
      i += 1;
    }
  }
  return out;
}

/**
 * Search every file in the stack, in stack order, and group the answer.
 *
 * Files that could not be read are COUNTED, not dropped silently: "no
 * results" over a stack with an unreadable lockfile is not the same statement
 * as "no results", and the bar says which.
 */
export function searchChanges(
  files: readonly SearchableFile[],
  query: FindQuery,
  cap = HIT_CAP,
  budget = EDIT_BUDGET
): AllChangesSearch {
  const hits: AllChangesHit[] = [];
  let total = 0;
  let matched = 0;
  let unreadable = 0;
  for (const f of files) {
    if (!f.sides) {
      unreadable += 1;
      continue;
    }
    const found = searchPrepared(preparedFor(f.sides, budget), query);
    if (!found || found.length === 0) continue;
    matched += 1;
    total += found.length;
    for (const m of found) {
      if (hits.length >= cap) break;
      hits.push({ ...m, fileKey: f.key, path: f.path });
    }
  }
  return { hits, total, files: matched, truncated: hits.length < total, unreadable };
}

/** The hits for each file, by its stack key — what each editor is handed to mark. */
export function hitsByFile(hits: readonly AllChangesHit[]): Map<string, AllChangesHit[]> {
  const out = new Map<string, AllChangesHit[]>();
  for (const h of hits) {
    const list = out.get(h.fileKey);
    if (list) list.push(h);
    else out.set(h.fileKey, [h]);
  }
  return out;
}

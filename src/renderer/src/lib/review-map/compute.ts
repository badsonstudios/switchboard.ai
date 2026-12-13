// One changed file's facts for the Review map (issue 1116): its hunks and, for a
// script, the functions on each side. Runs inside `review-map.worker.ts`; the
// tests call it directly.
//
// ⚠️ **THE HUNKS ARE MONACO'S OWN LINE DIFF**, `DefaultLinesDiffComputer`, which
// is what the Changes tab's diff editor runs in its worker. A box on the map
// therefore opens at a line where the viewer really shows a change. Two
// differences, both deliberate: whitespace is NOT ignored (a re-indent is a
// change worth a box; the viewer's Ignore whitespace toggle may hide it), and
// the time budget is shorter, because a map that waits 5 s per file is not a map.
import { linesDiffComputers } from 'monaco-editor/esm/vs/editor/common/diff/linesDiffComputers.js';
import { splitModelLines, type LineHunk } from '../comment-only';
import { buildReviewMap, type ChangeKind, type FileFacts, type MapNode } from './model';
import { isScriptPath, outlineOf, type OutlineItem } from './outline';

/** What the renderer sends for one file. */
export interface FileInput {
  path: string;
  kind: ChangeKind;
  /** HEAD's text; '' when the file is new */
  original: string;
  /** the working tree's text; '' when the file is deleted */
  modified: string;
  /** the app would not load this file (too large, binary): file level only */
  unread?: boolean;
}

/** Longest side outlined. Above it the file is drawn without functions. */
export const MAX_OUTLINE_LINES = 20_000;
/** One file's line diff; past it Monaco answers with coarser hunks, which is fine. */
const DIFF_BUDGET_MS = 1000;
/**
 * The whole map's budget. Files not reached by then are drawn at the file level
 * with no numbers (`late`), and the worker still answers well inside the
 * client's 30 s timeout — so a change with many huge files loses detail on the
 * last of them instead of losing the whole map (found in review).
 */
export const COMPUTE_DEADLINE_MS = 15_000;

export interface ComputeStats {
  diffMs: number;
  parseMs: number;
  outlinedFiles: number;
  /** files the deadline left at the file level */
  lateFiles: number;
}

function lineHunks(o: string[], m: string[]): LineHunk[] {
  const diff = linesDiffComputers.getDefault().computeDiff(o, m, {
    ignoreTrimWhitespace: false,
    maxComputationTimeMs: DIFF_BUDGET_MS,
    computeMoves: false,
  });
  // A diff that ran out of time still returns changes — coarser ones — and
  // coarse hunks are fine for a map: they only make boxes bigger.
  return diff.changes.map((c) => ({
    originalStart: c.original.startLineNumber,
    originalEnd: c.original.endLineNumberExclusive,
    modifiedStart: c.modified.startLineNumber,
    modifiedEnd: c.modified.endLineNumberExclusive,
  }));
}

/** Lines a side really has: a final newline does not start one more. */
function lineCount(lines: readonly string[]): number {
  // an empty file is `['']` and has no lines at all
  if (lines.length === 1 && lines[0] === '') return 0;
  return lines.length > 1 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
}

/**
 * The one hunk of a file that exists on one side only.
 *
 * NOT asked of Monaco: its diff wants a model on each side, and a model always
 * has at least one line, so "nothing" has to be spelled `['']` — which it then
 * reports as a deleted empty line, and an empty ARRAY is a thrown
 * `BugIndicatingError` (measured). The whole file is the change; say so.
 */
function wholeFileHunk(lines: readonly string[], side: 'added' | 'removed'): LineHunk {
  const n = lineCount(lines);
  return side === 'added'
    ? { originalStart: 1, originalEnd: 1, modifiedStart: 1, modifiedEnd: 1 + n }
    : { originalStart: 1, originalEnd: 1 + n, modifiedStart: 1, modifiedEnd: 1 };
}

export function computeFile(input: FileInput, stats?: ComputeStats): FileFacts {
  const base = { path: input.path, kind: input.kind };
  if (input.unread) return { ...base, hunks: [], before: null, after: null, noFunctions: 'unread' };
  const hasBefore = input.kind !== 'added';
  const hasAfter = input.kind !== 'removed';
  const o = splitModelLines(input.original);
  const m = splitModelLines(input.modified);
  let t = performance.now();
  const hunks = !hasBefore
    ? [wholeFileHunk(m, 'added')]
    : !hasAfter
      ? [wholeFileHunk(o, 'removed')]
      : lineHunks(o, m);
  if (stats) stats.diffMs += performance.now() - t;
  if (!isScriptPath(input.path)) return { ...base, hunks, before: null, after: null, noFunctions: 'not-script' };
  if (o.length > MAX_OUTLINE_LINES || m.length > MAX_OUTLINE_LINES) {
    return { ...base, hunks, before: null, after: null, noFunctions: 'unread' };
  }
  t = performance.now();
  const side = (text: string, exists: boolean): OutlineItem[] | null | 'failed' => {
    if (!exists) return null;
    return outlineOf(input.path, text) ?? 'failed';
  };
  const before = side(input.original, hasBefore);
  const after = side(input.modified, hasAfter);
  if (stats) {
    stats.parseMs += performance.now() - t;
    stats.outlinedFiles += 1;
  }
  if (before === 'failed' || after === 'failed') {
    return { ...base, hunks, before: null, after: null, noFunctions: 'unparsed' };
  }
  return { ...base, hunks, before, after };
}

/** The whole map from the files the renderer read. */
export function computeMap(
  files: readonly FileInput[],
  deadlineMs: number = COMPUTE_DEADLINE_MS,
  now: () => number = () => performance.now()
): { map: MapNode; stats: ComputeStats } {
  const stats: ComputeStats = { diffMs: 0, parseMs: 0, outlinedFiles: 0, lateFiles: 0 };
  const end = now() + deadlineMs;
  const facts = files.map((f): FileFacts => {
    if (now() < end) return computeFile(f, stats);
    stats.lateFiles += 1;
    return { path: f.path, kind: f.kind, hunks: [], before: null, after: null, noFunctions: 'late' };
  });
  return { map: buildReviewMap(facts), stats };
}

// The two Monaco facts "Hide comment-only changes" needs (issue 1652): the
// hunks, and the tokens of the lines they change. The rules that turn those into
// folds are in `comment-only.ts`, which has no Monaco in it and is tested alone.
//
// ⚠️ **THE HUNKS COME FROM MONACO'S OWN LINE DIFF**, the `DefaultLinesDiffComputer`
// the diff editor runs in its worker, with the same Ignore whitespace setting —
// so the hunks classified here are the hunks the reader sees. Run on the main
// thread, under a time budget: a diff that runs out of time folds nothing.
//
// ⚠️ **AND THE TOKENIZER IS AWAITED BEFORE IT IS USED.** `monaco-languages`
// registers every grammar lazily, and `editor.tokenize` on a language whose
// grammar has not loaded yet quietly tokenizes as plain text — every line
// "code", nothing folded, and a toggle that seems not to work on the first file
// of each language. `editor.colorize` is the public call that waits for the
// grammar, so it is called once on an empty string first.
import * as monaco from 'monaco-editor/esm/vs/editor/edcore.main';
import { linesDiffComputers } from 'monaco-editor/esm/vs/editor/common/diff/linesDiffComputers.js';
import { PLAINTEXT } from './diff-language';
import {
  isCommentOnlyHunk,
  lineKind,
  settleFolds,
  splitModelLines,
  unchangedLinesAgree,
  type LineHunk,
  type LineKind,
} from './comment-only';

/**
 * Longest file (either side) that is classified at all. Above it nothing is
 * folded: tokenizing is main-thread work, and a generated file this long is
 * not where comment churn hides anyway.
 */
export const MAX_CLASSIFY_LINES = 20_000;
/** the main-thread diff's budget; Monaco's worker gets 5 s, this is a sideline */
const DIFF_BUDGET_MS = 1000;

export interface CommentOnlyAnswer {
  hunks: LineHunk[];
  /** `commentOnly[i]` is whether `hunks[i]` may be folded */
  commentOnly: boolean[];
  /**
   * Every change in the file is to comments, judged WITH whitespace (found in
   * review): with Ignore whitespace on, an indentation-only change to code is
   * no hunk at all — and in Python that is a change of behaviour. The tag says
   * "comments only", so it is never decided with whitespace ignored.
   */
  wholeFile: boolean;
}

/** Monaco's own line diff, or `null` when it ran out of time. */
function lineHunks(o: string[], m: string[], ignoreWhitespace: boolean): LineHunk[] | null {
  const diff = linesDiffComputers.getDefault().computeDiff(o, m, {
    ignoreTrimWhitespace: ignoreWhitespace,
    maxComputationTimeMs: DIFF_BUDGET_MS,
    computeMoves: false,
  });
  if (diff.hitTimeout) return null;
  return diff.changes.map((c) => ({
    originalStart: c.original.startLineNumber,
    originalEnd: c.original.endLineNumberExclusive,
    modifiedStart: c.modified.startLineNumber,
    modifiedEnd: c.modified.endLineNumberExclusive,
  }));
}

/**
 * Classify a diff's hunks, or `null` when this file cannot be classified —
 * plain text, too long, a diff that ran out of time, or comment delimiters that
 * moved (see `unchangedLinesAgree`). `null` means "fold nothing, tag nothing",
 * never "nothing to fold".
 */
export async function findCommentOnlyHunks(
  original: string,
  modified: string,
  language: string,
  ignoreWhitespace: boolean
): Promise<CommentOnlyAnswer | null> {
  if (!language || language === PLAINTEXT) return null;
  const o = splitModelLines(original);
  const m = splitModelLines(modified);
  if (o.length > MAX_CLASSIFY_LINES || m.length > MAX_CLASSIFY_LINES) return null;
  try {
    const hunks = lineHunks(o, m, ignoreWhitespace);
    if (hunks === null) return null;
    if (hunks.length === 0) return { hunks, commentOnly: [], wholeFile: false };
    await monaco.editor.colorize('', language, {});
    // EVERY line, both sides: the unchanged ones are checked too
    const kinds = (lines: string[]): LineKind[] => {
      const tokens = monaco.editor.tokenize(lines.join(String.fromCharCode(10)), language);
      return lines.map((text, i) => lineKind(text, tokens[i]));
    };
    const originalKinds = kinds(o);
    const modifiedKinds = kinds(m);
    const ok = (line: number): LineKind | undefined => originalKinds[line - 1];
    const mk = (line: number): LineKind | undefined => modifiedKinds[line - 1];
    if (!unchangedLinesAgree(hunks, o.length, ok, mk)) return null;
    const eligible = settleFolds(
      o,
      m,
      hunks,
      hunks.map((h) => isCommentOnlyHunk(h, ok, mk)),
      (a, b) => lineHunks(a, b, ignoreWhitespace)
    );
    if (eligible === null) return null;
    const strict = ignoreWhitespace ? lineHunks(o, m, false) : hunks;
    const wholeFile =
      strict !== null &&
      strict.length > 0 &&
      unchangedLinesAgree(strict, o.length, ok, mk) &&
      strict.every((h) => isCommentOnlyHunk(h, ok, mk));
    return { hunks, commentOnly: eligible, wholeFile };
  } catch {
    return null; // fail-open: fold nothing
  }
}

/** Every change in the file is to comments (and it has at least one). */
export function wholeFileCommentOnly(answer: CommentOnlyAnswer | null): boolean {
  return !!answer && answer.wholeFile;
}

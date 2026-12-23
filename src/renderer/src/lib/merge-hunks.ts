// Taking a clash apart, difference by difference (E43 step 6b, issue 2107, §5.37).
//
// Two texts as lines: THEIRS is what the disk has, MINE is what is being edited
// and what a save writes. Nothing here knows Monaco or React.
//
// AN ANSWER IS EITHER A CHANGE OR A NOTE. "Use theirs" puts their lines in mine,
// and the difference is gone. "Keep mine" changes no text, so it has to be
// remembered: that is `Answers`, and it is about one version of the disk.

/** Whole lines, 1-based, the end not included; empty is a place between two lines. */
export interface LineSpan {
  readonly start: number;
  readonly end: number;
}

export interface Hunk {
  readonly theirs: LineSpan;
  readonly mine: LineSpan;
}

/** One replacement in a text model. */
export interface LineEdit {
  readonly range: {
    readonly startLineNumber: number;
    readonly startColumn: number;
    readonly endLineNumber: number;
    readonly endColumn: number;
  };
  readonly text: string;
}

/** A line diff, as `lib/merge-diff.ts` runs it: the lines of `b` that are not those of `a`. */
export type LineDiff = (a: readonly string[], b: readonly string[]) => Hunk[];

export interface Kept extends Hunk {
  /** the lines on both sides at the time, to know the difference by when the disk moves on */
  readonly lines: string;
}

/** The differences "Keep mine" was said about. */
export interface Answers {
  /** the version of the disk they were said about */
  readonly hash: string;
  /** the version of mine they were last checked against */
  readonly version: number;
  readonly kept: readonly Kept[];
}

const NEWLINE = '\n';
const same = (a: LineSpan, b: LineSpan): boolean => a.start === b.start && a.end === b.end;
export const sameHunk = (a: Hunk, b: Hunk): boolean => same(a.theirs, b.theirs) && same(a.mine, b.mine);
const linesIn = (lines: readonly string[], span: LineSpan): readonly string[] =>
  lines.slice(span.start - 1, span.end - 1);

/** Both sides of a difference, told apart from any other: no lines is not one empty line. */
const linesOf = (theirs: readonly string[], mine: readonly string[], h: Hunk): string =>
  JSON.stringify([linesIn(theirs, h.theirs), linesIn(mine, h.mine)]);

/**
 * `hunks` made to cover every line that differs. Monaco's diff now and then leaves
 * one out beside lines of nothing but spaces, and what is in no difference is
 * never asked about. `sameLine` is the rule the diff was made with.
 */
export function covering(
  theirs: readonly string[],
  mine: readonly string[],
  hunks: readonly Hunk[],
  sameLine: (a: string, b: string) => boolean = (a, b) => a === b
): Hunk[] {
  const out: Hunk[] = [];
  const add = (h: Hunk): void => {
    const last = out[out.length - 1];
    if (last && last.theirs.end === h.theirs.start && last.mine.end === h.mine.start) {
      out[out.length - 1] = {
        theirs: { start: last.theirs.start, end: h.theirs.end },
        mine: { start: last.mine.start, end: h.mine.end },
      };
    } else out.push(h);
  };
  let [t, m] = [1, 1];
  for (const h of [...hunks, null]) {
    let [tEnd, mEnd] = h ? [h.theirs.start, h.mine.start] : [theirs.length + 1, mine.length + 1];
    while (t < tEnd && m < mEnd && sameLine(theirs[t - 1], mine[m - 1])) [t, m] = [t + 1, m + 1];
    while (tEnd > t && mEnd > m && sameLine(theirs[tEnd - 2], mine[mEnd - 2])) [tEnd, mEnd] = [tEnd - 1, mEnd - 1];
    if (t < tEnd || m < mEnd) add({ theirs: { start: t, end: tEnd }, mine: { start: m, end: mEnd } });
    if (!h) break;
    add(h);
    [t, m] = [h.theirs.end, h.mine.end];
  }
  return out;
}

/** The edit that puts `lines` where `span` is in `text`, which always has a line. */
export function lineEdit(text: readonly string[], span: LineSpan, lines: readonly string[]): LineEdit {
  const last = text.length;
  const endOf = (line: number): number => text[line - 1].length + 1;
  const edit = (from: number, fromCol: number, to: number, toCol: number, put: string): LineEdit => ({
    range: { startLineNumber: from, startColumn: fromCol, endLineNumber: to, endColumn: toCol },
    text: put,
  });
  const put = lines.join(NEWLINE);
  const { start, end } = span;
  if (start === end) {
    // between two lines, or after the last one
    if (start <= last) return edit(start, 1, start, 1, put + NEWLINE);
    return edit(last, endOf(last), last, endOf(last), NEWLINE + put);
  }
  if (lines.length > 0) return edit(start, 1, end - 1, endOf(end - 1), put);
  // lines go, and one line break with them
  if (end <= last) return edit(start, 1, end, 1, '');
  if (start > 1) return edit(start - 1, endOf(start - 1), last, endOf(last), '');
  return edit(1, 1, last, endOf(last), '');
}

/** Their lines in place of mine, for each of `hunks`. Last one first, so none moves another. */
export function takeTheirLines(theirs: readonly string[], mine: readonly string[], hunks: readonly Hunk[]): LineEdit[] {
  return [...hunks]
    .sort((a, b) => b.mine.start - a.mine.start)
    .map((h) => lineEdit(mine, h.mine, linesIn(theirs, h.theirs)));
}

/**
 * Which of `hunks` are still answered. Against the version they were said about,
 * a difference is known by the lines of theirs it covers, so mine may be typed in
 * further. When only the disk has moved on, one in the same place in mine with the
 * same lines on both sides is the same one. When both have, nothing says which is
 * which, and every one is asked about again.
 */
export function stillKept(
  hunks: readonly Hunk[],
  theirs: readonly string[],
  mine: readonly string[],
  now: { readonly hash: string; readonly version: number },
  was: Answers | null
): Answers {
  const kept: Kept[] = [];
  for (const h of was && (was.hash === now.hash || was.version === now.version) ? hunks : []) {
    const lines = linesOf(theirs, mine, h);
    const known = was?.kept.some((k) =>
      was.hash === now.hash ? same(k.theirs, h.theirs) : same(k.mine, h.mine) && k.lines === lines
    );
    if (known) kept.push({ ...h, lines });
  }
  return { hash: now.hash, version: now.version, kept };
}

export const isKept = (answers: Answers, hunk: Hunk): boolean => answers.kept.some((k) => same(k.theirs, hunk.theirs));

/** Say, or take back, "Keep mine" about these. */
export function keep(
  answers: Answers,
  theirs: readonly string[],
  mine: readonly string[],
  hunks: readonly Hunk[],
  on: boolean
): Answers {
  const others = answers.kept.filter((k) => !hunks.some((h) => same(h.theirs, k.theirs)));
  const added = on ? hunks.map((h) => ({ ...h, lines: linesOf(theirs, mine, h) })) : [];
  return { ...answers, kept: [...others, ...added] };
}

export type ChangedBy = 'mine' | 'theirs' | 'both';

/** Side by side counts as touching: when it is not certain, the answer is "both". */
const touches = (a: LineSpan, b: LineSpan): boolean => a.start <= b.end && b.start <= a.end;

/**
 * Who made each difference, going by the text the edit started from. Only ever a
 * hint beside the two buttons: nothing is answered by it.
 */
export function changedBy(
  diff: LineDiff,
  base: readonly string[],
  theirs: readonly string[],
  mine: readonly string[],
  hunks: readonly Hunk[]
): ChangedBy[] {
  const inTheirs = diff(base, theirs).map((h) => h.mine);
  const inMine = diff(base, mine).map((h) => h.mine);
  return hunks.map((h) => {
    const byThem = inTheirs.some((s) => touches(s, h.theirs));
    const byMe = inMine.some((s) => touches(s, h.mine));
    return byThem === byMe ? 'both' : byThem ? 'theirs' : 'mine';
  });
}

/** The difference the cursor is in, or -1. One with no lines of mine is at the lines around it. */
export function hunkAtLine(hunks: readonly Hunk[], line: number): number {
  return hunks.findIndex(({ mine }) =>
    mine.start === mine.end ? line === mine.start || line === mine.start - 1 : line >= mine.start && line < mine.end
  );
}

/** The next one still open after `at`, going round; -1 when every one is answered. */
export function nextOpen(hunks: readonly Hunk[], answers: Answers, at: number): number {
  for (let i = 1; i <= hunks.length; i += 1) {
    const j = (at + i + hunks.length) % hunks.length;
    if (!isKept(answers, hunks[j])) return j;
  }
  return -1;
}

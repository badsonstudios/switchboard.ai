// Every line break of a file being edited, one by one (E43 step 5, §5.37).
//
// Monaco gives a model ONE line ending: a file that mixes them is made uniform
// as it is loaded, and saving the model's own text would rewrite lines nobody
// touched. So a mixed file's breaks are kept here, beside the model, and moved
// about as it is edited. A file with one kind of ending needs no list.

export type LineBreak = '\n' | '\r\n' | '\r';

export interface LineBreaks {
  /** what a new line gets */
  readonly usual: LineBreak;
  /** one per line break, in order; null when every one of them is `usual` */
  readonly each: readonly LineBreak[] | null;
}

/** The part of a Monaco content change this needs. */
export interface TextChange {
  readonly range: { readonly startLineNumber: number; readonly endLineNumber: number };
  readonly text: string;
}

/** where a line ends: the same three Monaco splits a text at */
export const BREAK = /\r\n|\n|\r/g;

/** The breaks of `text`. `fallback` is for a file with only one line. */
export function lineBreaksOf(text: string, fallback: LineBreak): LineBreaks {
  const each = (text.match(BREAK) ?? []) as LineBreak[];
  if (each.length === 0) return { usual: fallback, each: null };
  const count = (b: LineBreak): number => each.filter((e) => e === b).length;
  const usual = (['\n', '\r\n', '\r'] as const).reduce((best, b) => (count(b) > count(best) ? b : best));
  return each.every((b) => b === usual) ? { usual, each: null } : { usual, each };
}

/**
 * The breaks after an edit. `changes` is Monaco's list, whose line numbers are
 * all from BEFORE the edit, so they are applied last one first.
 */
export function editLineBreaks(breaks: LineBreaks, changes: readonly TextChange[]): LineBreaks {
  if (!breaks.each) return breaks;
  let each: LineBreak[] | null = null;
  const bottomUp = [...changes].sort((a, b) => b.range.startLineNumber - a.range.startLineNumber);
  for (const { range, text } of bottomUp) {
    const added = (text.match(BREAK) ?? []).length;
    const removed = range.endLineNumber - range.startLineNumber;
    const at = range.startLineNumber - 1;
    // what stays the same in number stays as it was: an edit across two lines
    // that keeps both does not change the ending between them
    const kept = Math.min(added, removed);
    if (added === removed) continue;
    const fresh = new Array<LineBreak>(added - kept).fill(breaks.usual);
    each ??= [...breaks.each];
    each.splice(at + kept, removed - kept, ...fresh);
  }
  // the same object when no break came or went: the caller compares by identity
  return each ? { usual: breaks.usual, each } : breaks;
}

/** The file's text: `lines` with their own breaks between them. */
export function joinLines(lines: readonly string[], breaks: LineBreaks): string {
  if (!breaks.each) return lines.join(breaks.usual);
  let out = lines[0] ?? '';
  for (let i = 1; i < lines.length; i += 1) out += (breaks.each[i - 1] ?? breaks.usual) + lines[i];
  return out;
}

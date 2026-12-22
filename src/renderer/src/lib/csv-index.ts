// Where the cells are in a CSV or TSV file's text (issue 2089, DESIGN §5.37).
//
// Positions, like `json-index`: a cell is a place in the text and is drawn as it
// is written. Nothing is a number, a date, a formula or a link here.
//
// The rules are RFC 4180's: a cell that starts with a double quote runs to the
// next lone one, over separators and line breaks, and `""` in it is one quote.
// Where a file breaks them it is read the way spreadsheets do: rows may be short
// or long, and text after a closing quote belongs to the cell.
import { IntColumn } from './int-column';
import type { Work } from './sliced-work';

export type Separator = ',' | ';' | '\t' | '|';

export interface CsvIndex {
  readonly text: string;
  /** the file goes on past `text` */
  readonly cut: boolean;
  /** any one character, when the file's own `sep=` line names it */
  readonly separator: string;
  /** rows, the header among them; blank lines are not rows */
  readonly rows: number;
  /** row r's cells are `first[r]` up to `first[r + 1]` */
  readonly first: Int32Array;
  /** the line each row starts on */
  readonly line: Int32Array;
  readonly start: Int32Array;
  readonly end: Int32Array;
  /** cells in the longest row */
  readonly columns: number;
  /**
   * The line of a quote that is never closed, which swallows the rest; or 0. In
   * a file that is cut, one that swallowed whole lines: it may be closed further on.
   */
  readonly openQuote: number;
}

const LF = 10;
const CR = 13;
const QUOTE = 34;
const BOM = 0xfeff;

/** How much of a file decides its separator. */
const SAMPLE_ROWS = 10;
const SAMPLE_CHARS = 64 * 1024;
/**
 * The order they are tried in. A comma is last: a file that uses another often
 * has decimal commas in it, and the other way round is rare.
 */
const CANDIDATES: readonly Separator[] = ['\t', ';', '|', ','];

function* read(
  text: string,
  cut: boolean,
  separator: string,
  from: number,
  fromLine: number,
  most: number
): Work<CsvIndex> {
  const room = (text.length >> 1) + 2;
  const first = new IntColumn(room);
  const lines = new IntColumn(room);
  const start = new IntColumn(room);
  const end = new IntColumn(room);
  const sep = separator.charCodeAt(0);
  const n = text.length;
  let columns = 0;
  let line = fromLine;
  let openQuote = 0;
  let i = from;
  /** past a line break at `at`, or `at` when there is none */
  const pastBreak = (at: number): number => {
    const c = text.charCodeAt(at);
    if (c === LF) return at + 1;
    if (c !== CR) return at;
    return text.charCodeAt(at + 1) === LF ? at + 2 : at + 1;
  };
  let turn = 0;
  while (i < n && lines.length < most) {
    const past = pastBreak(i);
    if (past > i) {
      i = past;
      line += 1;
      turn += 1;
      if (turn % 2048 === 0) yield;
      continue;
    }
    const firstCell = start.length;
    first.push(firstCell);
    lines.push(line);
    let ended = false;
    for (;;) {
      turn += 1;
      if (turn % 2048 === 0) yield;
      start.push(i);
      if (text.charCodeAt(i) === QUOTE) {
        const opened = line;
        i += 1;
        for (;;) {
          if (i >= n) {
            openQuote = opened;
            break;
          }
          const c = text.charCodeAt(i);
          if (c === QUOTE) {
            if (text.charCodeAt(i + 1) !== QUOTE) {
              i += 1;
              break;
            }
            i += 2;
          } else if (c === LF || c === CR) {
            i = pastBreak(i);
            line += 1;
          } else i += 1;
        }
      }
      while (i < n) {
        const c = text.charCodeAt(i);
        if (c === sep || c === LF || c === CR) break;
        i += 1;
      }
      end.push(i);
      if (i < n && text.charCodeAt(i) === sep) {
        i += 1;
        continue;
      }
      if (i < n) {
        i = pastBreak(i);
        line += 1;
        ended = true;
      }
      break;
    }
    if (!ended && cut) {
      // within one line that is the cap's doing, not the file's
      if (openQuote === line) openQuote = 0;
      // half a row is not a row, unless it is all there is
      if (lines.length > 1) {
        lines.length -= 1;
        first.length -= 1;
        start.length = end.length = firstCell;
        break;
      }
    }
    columns = Math.max(columns, start.length - firstCell);
  }
  first.push(start.length);
  return {
    text,
    cut,
    separator,
    rows: lines.length,
    first: first.done(),
    line: lines.done(),
    start: start.done(),
    end: end.done(),
    columns,
    openQuote,
  };
}

/**
 * Which character separates the cells of a `.csv`: it does not say, and where a
 * comma is the decimal point spreadsheets write semicolons. The first one that
 * cuts each of the first ten rows into the same number of cells, more than one;
 * if none does, the one that cuts the first row into the most.
 */
function* guessSeparator(text: string, from: number): Work<Separator> {
  const sample = text.slice(from, from + SAMPLE_CHARS);
  const cut = sample.length < text.length - from;
  let best: Separator = ',';
  let most = 1;
  for (const candidate of CANDIDATES) {
    const { rows, first } = yield* read(sample, cut, candidate, 0, 1, SAMPLE_ROWS);
    if (rows === 0) continue;
    const width = first[1];
    if (width > 1 && rows > 1) {
      let even = true;
      for (let r = 1; r < rows && even; r += 1) even = first[r + 1] - first[r] === width;
      if (even) return candidate;
    }
    if (width > most || (width === most && width > 1)) {
      best = candidate;
      most = width;
    }
  }
  return best;
}

/** `tabs`: the name says the separator is a tab (`.tsv`), so nothing is guessed. */
export function* indexCsv(text: string, cut: boolean, tabs: boolean): Work<CsvIndex> {
  const from = text.charCodeAt(0) === BOM ? 1 : 0;
  if (tabs) return yield* read(text, cut, '\t', from, 1, Infinity);
  // Excel's own way of saying it, on a line of its own ahead of the header
  const said = /^sep=([^\r\n"])(\r\n|\n|\r)/i.exec(text.slice(from, from + 16));
  if (said) return yield* read(text, cut, said[1], from + said[0].length, 2, Infinity);
  const separator = yield* guessSeparator(text, from);
  return yield* read(text, cut, separator, from, 1, Infinity);
}

/** The cell at `row` and `column`, or -1 where the row is too short to have one. */
export function cellAt(index: CsvIndex, row: number, column: number): number {
  const cell = index.first[row] + column;
  return cell < index.first[row + 1] ? cell : -1;
}

/** What a cell says: without the quotes around it, and with `""` in it as `"`. */
export function cellText(index: CsvIndex, cell: number): string {
  const { text } = index;
  const from = index.start[cell];
  const to = index.end[cell];
  if (text.charCodeAt(from) !== QUOTE) return text.slice(from, to);
  let close = from + 1;
  while (close < to) {
    if (text.charCodeAt(close) !== QUOTE) close += 1;
    else if (close + 1 < to && text.charCodeAt(close + 1) === QUOTE) close += 2;
    else break;
  }
  return text.slice(from + 1, close).replaceAll('""', '"') + text.slice(close + 1, to);
}

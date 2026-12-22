// Where everything is in a JSON file's text (issue 2089, DESIGN §5.37).
//
// POSITIONS, NOT VALUES. `JSON.parse` would change what the reader sees: a
// number past 2^53 loses digits, `1.0` becomes `1`, `1e400` becomes Infinity, a
// repeated key loses all but its last value, and keys that look like numbers
// move to the front. So nothing is converted. A node is a place in the text and
// the tree draws that piece of it.
//
// What is accepted is what `JSON.parse` accepts, with one addition for the many
// config files that have them: comments and trailing commas are read past and
// REPORTED (`extras`), for the view to say so.
//
// The files are untrusted. Nothing recurses, so no depth can overflow the stack,
// and the work can be put down every thousand steps (`sliced-work`).
import { IntColumn } from './int-column';
import type { Work } from './sliced-work';

export const OBJECT = 0;
export const ARRAY = 1;
export const STRING = 2;
export const NUMBER = 3;
/** true, false and null */
export const WORD = 4;
/** a line of a JSON Lines file that is not JSON */
export const BAD = 5;
/** the lines of a JSON Lines file: node 0, never drawn */
export const LINES = 6;

export type JsonFault =
  | 'empty'
  | 'end'
  | 'value'
  | 'key'
  | 'colon'
  | 'comma'
  | 'string'
  | 'control'
  | 'escape'
  | 'number'
  | 'extra'
  | 'comment';

export interface JsonProblem {
  readonly fault: JsonFault;
  /** where in the text */
  readonly at: number;
}

/** A file's nodes in the order they are written, each a row of these columns. */
export interface JsonIndex {
  readonly text: string;
  /** the file goes on past `text` */
  readonly cut: boolean;
  readonly count: number;
  readonly kind: Uint8Array;
  readonly start: Int32Array;
  readonly end: Int32Array;
  /** the property's name, quotes included; -1 for one that has none */
  readonly keyStart: Int32Array;
  readonly keyEnd: Int32Array;
  /** how many children */
  readonly size: Int32Array;
  /** the first node that is not inside this one */
  readonly after: Int32Array;
  /** -1 for the top */
  readonly parent: Int32Array;
  /** JSON Lines: the line each child of node 0 is on */
  readonly line: Int32Array;
  /** set when the whole file is not JSON; there is then no tree */
  readonly problem: JsonProblem | null;
  /** JSON Lines: how many lines are BAD; `faultOf` says what is wrong with one */
  readonly bad: number;
  /** the first of each thing plain JSON does not have */
  readonly extras: { comment: number; trailingComma: number };
  /** 1 for a node that was still open where a file too large to show was cut off */
  readonly unfinished: Uint8Array;
}

export const isContainer = (kind: number): boolean => kind === OBJECT || kind === ARRAY || kind === LINES;

class Builder {
  readonly kind: IntColumn;
  readonly start: IntColumn;
  readonly end: IntColumn;
  readonly keyStart: IntColumn;
  readonly keyEnd: IntColumn;
  readonly size: IntColumn;
  readonly after: IntColumn;
  readonly parent: IntColumn;
  readonly line: IntColumn;
  readonly unfinished = new IntColumn(16);
  bad = 0;
  comment = -1;
  trailingComma = -1;

  constructor(
    readonly text: string,
    readonly cut: boolean,
    // a value and the comma after it: only brackets inside brackets need more
    room = (text.length >> 1) + 2
  ) {
    const column = (): IntColumn => new IntColumn(room);
    this.kind = column();
    this.start = column();
    this.end = column();
    this.keyStart = column();
    this.keyEnd = column();
    this.size = column();
    this.after = column();
    this.parent = column();
    this.line = column();
  }

  get count(): number {
    return this.kind.length;
  }

  add(kind: number, start: number, end: number, parent: number, keyStart: number, keyEnd: number): number {
    const node = this.count;
    this.kind.push(kind);
    this.start.push(start);
    this.end.push(end);
    this.keyStart.push(keyStart);
    this.keyEnd.push(keyEnd);
    this.size.push(0);
    this.after.push(node + 1);
    this.parent.push(parent);
    if (parent >= 0) this.size.data[parent] += 1;
    return node;
  }

  close(node: number, end: number): void {
    this.end.data[node] = end;
    this.after.data[node] = this.count;
  }

  /** Forget everything from `count` on; the first of it was a child of `parent`. */
  back(count: number, parent: number): void {
    if (this.count > count) this.size.data[parent] -= 1;
    for (const column of [
      this.kind,
      this.start,
      this.end,
      this.keyStart,
      this.keyEnd,
      this.size,
      this.after,
      this.parent,
    ]) {
      column.length = count;
    }
  }

  done(problem: JsonProblem | null): JsonIndex {
    const unfinished = new Uint8Array(this.count);
    for (let i = 0; i < this.unfinished.length; i += 1) unfinished[this.unfinished.data[i]] = 1;
    return {
      text: this.text,
      cut: this.cut,
      count: this.count,
      kind: new Uint8Array(this.kind.done()),
      start: this.start.done(),
      end: this.end.done(),
      keyStart: this.keyStart.done(),
      keyEnd: this.keyEnd.done(),
      size: this.size.done(),
      after: this.after.done(),
      parent: this.parent.done(),
      line: this.line.done(),
      problem,
      bad: this.bad,
      extras: { comment: this.comment, trailingComma: this.trailingComma },
      unfinished,
    };
  }
}

const TAB = 9;
const LF = 10;
const CR = 13;
const SPACE = 32;
const QUOTE = 34;
const PLUS = 43;
const COMMA = 44;
const MINUS = 45;
const DOT = 46;
const SLASH = 47;
const STAR = 42;
const COLON = 58;
const OPEN_ARRAY = 91;
const BACKSLASH = 92;
const CLOSE_ARRAY = 93;
const OPEN_OBJECT = 123;
const CLOSE_OBJECT = 125;
const BOM = 0xfeff;

const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const isHex = (c: number): boolean => isDigit(c) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
/** what may follow a backslash, `u` apart */
const ESCAPES = new Set([...'"\\/bfnrt'].map((c) => c.charCodeAt(0)));
const LETTER_U = 117;
const WORDS = ['true', 'false', 'null'];

/** A scan's answer: where it ended, or what stopped it. */
type Scan = { end: number } | JsonProblem;
const failed = (scan: Scan): scan is JsonProblem => 'fault' in scan;

/** `from` is the opening quote. */
function scanString(text: string, from: number, to: number): Scan {
  let i = from + 1;
  while (i < to) {
    const c = text.charCodeAt(i);
    if (c === QUOTE) return { end: i + 1 };
    if (c === LF || c === CR) return { fault: 'string', at: from };
    if (c < SPACE) return { fault: 'control', at: i };
    if (c !== BACKSLASH) {
      i += 1;
      continue;
    }
    if (i + 1 >= to) break;
    const next = text.charCodeAt(i + 1);
    if (next === LETTER_U) {
      for (let k = i + 2; k < i + 6; k += 1) {
        if (k >= to) return { fault: 'end', at: to };
        if (!isHex(text.charCodeAt(k))) return { fault: 'escape', at: i };
      }
      i += 6;
    } else if (ESCAPES.has(next)) i += 2;
    else return { fault: 'escape', at: i };
  }
  return { fault: 'end', at: to };
}

function scanNumber(text: string, from: number, to: number): Scan {
  let i = from;
  const at = (): number => (i < to ? text.charCodeAt(i) : -1);
  const digits = (): boolean => {
    const first = i;
    while (isDigit(at())) i += 1;
    return i > first;
  };
  const wrong = (): JsonProblem => (i >= to ? { fault: 'end', at: to } : { fault: 'number', at: from });
  if (at() === MINUS) i += 1;
  if (at() === 48) i += 1;
  else if (!digits()) return wrong();
  if (at() === DOT) {
    i += 1;
    if (!digits()) return wrong();
  }
  if (at() === 69 || at() === 101) {
    i += 1;
    if (at() === PLUS || at() === MINUS) i += 1;
    if (!digits()) return wrong();
  }
  // `01`, `1.2.3`, `12px`: one wrong number, not a number and something after it
  const next = at();
  const lower = next | 32;
  if (isDigit(next) || next === DOT || (lower >= 97 && lower <= 122)) return { fault: 'number', at: from };
  return { end: i };
}

function scanWord(text: string, from: number, to: number): Scan {
  for (const word of WORDS) {
    if (text.startsWith(word, from) && from + word.length <= to) return { end: from + word.length };
    if (to - from < word.length && word.startsWith(text.slice(from, to))) return { fault: 'end', at: to };
  }
  return { fault: 'value', at: from };
}

// what may come next
const VALUE = 0;
const VALUE_OR_CLOSE = 1;
const KEY = 2;
const COLON_NEXT = 3;
const COMMA_OR_CLOSE = 4;
const NOTHING = 5;

/** Where a value that is being read has got to. */
interface Reading {
  readonly to: number;
  /** what the value is a child of */
  readonly parent: number;
  /** may comments and trailing commas be read past? */
  readonly extras: boolean;
  at: number;
  open: number;
  expect: number;
  keyStart: number;
  keyEnd: number;
  /** the comma just read, while nothing has followed it */
  comma: number;
}
const reading = (at: number, to: number, parent: number, extras: boolean): Reading => ({
  to,
  parent,
  extras,
  at,
  open: parent,
  expect: VALUE,
  keyStart: -1,
  keyEnd: -1,
  comma: -1,
});

/** One turn of the loop below for each token; this many and it stops for breath. */
const TURNS = 1024;

/**
 * Read a value: null when it is whole, a problem when it is wrong, `undefined`
 * when there is more to do. Not a generator, because a JSON Lines file can have
 * a million values, and a generator each is most of a second.
 */
function read(b: Builder, r: Reading): JsonProblem | null | undefined {
  const { text } = b;
  const { to, parent, extras } = r;
  let { at: i, open, expect, keyStart, keyEnd, comma } = r;
  const cutHere = b.cut && to === text.length;

  /** The text ran out. That is only a fault when the FILE ran out. */
  const ranOut = (scalar: number, kind: number): JsonProblem | null => {
    if (!cutHere) return { fault: 'end', at: to };
    if (scalar >= 0) b.unfinished.push(b.add(kind, scalar, to, open, keyStart, keyEnd));
    for (; open !== parent; open = b.parent.data[open]) {
      b.close(open, to);
      b.unfinished.push(open);
    }
    return null;
  };

  for (let turn = 0; turn < TURNS; turn += 1) {
    // spaces and comments
    for (;;) {
      const c = i < to ? text.charCodeAt(i) : -1;
      if (c === SPACE || c === LF || c === CR || c === TAB) {
        i += 1;
        continue;
      }
      if (c !== SLASH || !extras) break;
      const next = i + 1 < to ? text.charCodeAt(i + 1) : -1;
      // half of a comment's first two characters
      if (next < 0 && cutHere) i = to;
      if (next !== SLASH && next !== STAR) break;
      if (b.comment < 0) b.comment = i;
      if (next === SLASH) {
        i += 2;
        while (i < to && text.charCodeAt(i) !== LF && text.charCodeAt(i) !== CR) i += 1;
      } else {
        const close = text.indexOf('*/', i + 2);
        if (close < 0 || close + 2 > to) {
          if (cutHere) i = to;
          else return { fault: 'comment', at: i };
        } else i = close + 2;
      }
    }
    if (i >= to) return expect === NOTHING ? null : ranOut(-1, 0);

    const c = text.charCodeAt(i);
    if (expect === NOTHING) return { fault: 'extra', at: i };

    if (expect === COLON_NEXT) {
      if (c !== COLON) return { fault: 'colon', at: i };
      expect = VALUE;
      i += 1;
      continue;
    }

    const inObject = open >= 0 && b.kind.data[open] === OBJECT;
    if (expect === COMMA_OR_CLOSE && c === COMMA) {
      comma = i;
      expect = inObject ? KEY : VALUE_OR_CLOSE;
      i += 1;
      continue;
    }

    if (c === (inObject ? CLOSE_OBJECT : CLOSE_ARRAY) && expect !== VALUE) {
      if (comma >= 0) {
        if (!extras) return { fault: inObject ? 'key' : 'value', at: i };
        if (b.trailingComma < 0) b.trailingComma = comma;
        comma = -1;
      }
      i += 1;
      b.close(open, i);
      open = b.parent.data[open];
      expect = open === parent ? NOTHING : COMMA_OR_CLOSE;
      continue;
    }
    if (expect === COMMA_OR_CLOSE) return { fault: 'comma', at: i };
    comma = -1;

    if (expect === KEY) {
      if (c !== QUOTE) return { fault: 'key', at: i };
      const key = scanString(text, i, to);
      // half a name names nothing
      if (failed(key)) return key.fault === 'end' ? ranOut(-1, 0) : key;
      keyStart = i;
      keyEnd = key.end;
      i = key.end;
      expect = COLON_NEXT;
      continue;
    }

    if (c === OPEN_OBJECT || c === OPEN_ARRAY) {
      open = b.add(c === OPEN_OBJECT ? OBJECT : ARRAY, i, i + 1, open, keyStart, keyEnd);
      keyStart = keyEnd = -1;
      expect = c === OPEN_OBJECT ? KEY : VALUE_OR_CLOSE;
      i += 1;
      continue;
    }

    const kind = c === QUOTE ? STRING : c === MINUS || isDigit(c) ? NUMBER : WORD;
    const scan =
      kind === STRING ? scanString(text, i, to) : kind === NUMBER ? scanNumber(text, i, to) : scanWord(text, i, to);
    if (failed(scan)) return scan.fault === 'end' ? ranOut(i, kind) : scan;
    // `12` where the file was cut may be the start of `123`
    if (cutHere && kind === NUMBER && scan.end === to) return ranOut(i, kind);
    b.add(kind, i, scan.end, open, keyStart, keyEnd);
    keyStart = keyEnd = -1;
    i = scan.end;
    expect = open === parent ? NOTHING : COMMA_OR_CLOSE;
  }
  r.at = i;
  r.open = open;
  r.expect = expect;
  r.keyStart = keyStart;
  r.keyEnd = keyEnd;
  r.comma = comma;
  return undefined;
}

/** One JSON value: a `.json` file. */
export function* indexJson(text: string, cut: boolean): Work<JsonIndex> {
  const b = new Builder(text, cut);
  const from = text.charCodeAt(0) === BOM ? 1 : 0;
  const value = reading(from, text.length, -1, true);
  let problem = read(b, value);
  for (; problem === undefined; problem = read(b, value)) yield;
  const nothing = b.count === 0 && b.comment < 0 && (!problem || problem.fault === 'end') && text.slice(from).trim() === '';
  return b.done(nothing ? { fault: 'empty', at: 0 } : problem);
}

/** One JSON value a line: `.jsonl`. A line that is not JSON is marked, and only that line. */
export function* indexJsonLines(text: string, cut: boolean): Work<JsonIndex> {
  const b = new Builder(text, cut);
  const lines = b.add(LINES, 0, text.length, -1, -1, -1);
  let i = text.charCodeAt(0) === BOM ? 1 : 0;
  for (let line = 1; i < text.length; line += 1) {
    if (line % 256 === 0) yield;
    let to = i;
    let blank = true;
    for (; to < text.length; to += 1) {
      const c = text.charCodeAt(to);
      if (c === LF || c === CR) break;
      if (c !== SPACE && c !== TAB) blank = false;
    }
    if (!blank) {
      const before = b.count;
      const value = reading(i, to, lines, false);
      let problem = read(b, value);
      for (; problem === undefined; problem = read(b, value)) yield;
      if (problem) {
        b.back(before, lines);
        b.add(BAD, i, to, lines, -1, -1);
        b.bad += 1;
      }
      b.line.push(line);
    }
    i = text.charCodeAt(to) === CR && text.charCodeAt(to + 1) === LF ? to + 2 : to + 1;
  }
  b.close(lines, text.length);
  return b.done(null);
}

/** The faults that have been asked for: a tree draws its rows again at every scroll. */
const faults = new WeakMap<JsonIndex, Map<number, JsonProblem | null>>();

/** What is wrong with a BAD line. Read when asked: a million of them need not be kept. */
export function faultOf(index: JsonIndex, node: number): JsonProblem | null {
  const known = faults.get(index) ?? new Map<number, JsonProblem | null>();
  faults.set(index, known);
  const before = known.get(node);
  if (before !== undefined) return before;
  const b = new Builder(index.text.slice(index.start[node], index.end[node]), false, 16);
  const value = reading(0, b.text.length, -1, false);
  let problem = read(b, value);
  while (problem === undefined) problem = read(b, value);
  const fault = problem && { fault: problem.fault, at: problem.at + index.start[node] };
  known.set(node, fault);
  return fault;
}

/** The line and column of a place in the text, both from 1, as the editor counts them. */
export function placeOf(text: string, at: number): { line: number; column: number } {
  let line = 1;
  let start = 0;
  for (let i = 0; i < at; i += 1) {
    const c = text.charCodeAt(i);
    if (c === LF || (c === CR && text.charCodeAt(i + 1) !== LF)) {
      line += 1;
      start = i + 1;
    }
  }
  return { line, column: at - start + 1 };
}

// --- the rows on show --------------------------------------------------------

/** One entry for each row the tree has, top to bottom. */
export interface TreeRows {
  readonly count: number;
  readonly node: Int32Array;
  /** 0 for the top */
  readonly depth: Int32Array;
  /** which child of its parent it is, from 0 */
  readonly position: Int32Array;
  /** there are more than can be drawn, and these are the first */
  readonly more: boolean;
}

/**
 * The most rows a tree has. A browser draws no box taller than 33 million
 * pixels; 2 MB of nothing but brackets would need more.
 */
export const MAX_ROWS = 1_500_000;

/** What is open to begin with: the top, and no line of a JSON Lines file. */
export function openAtFirst(index: JsonIndex): Uint8Array {
  const open = new Uint8Array(index.count);
  if (index.count > 0) open[0] = 1;
  return open;
}

export function treeRows(index: JsonIndex, open: Uint8Array): TreeRows {
  const node = new IntColumn(1024);
  const depth = new IntColumn(1024);
  const position = new IntColumn(1024);
  /** the open containers this row is inside: where each ends, and its next child */
  const ends: number[] = [];
  const next: number[] = [];
  const lines = index.count > 0 && index.kind[0] === LINES;
  if (lines) {
    ends.push(index.count);
    next.push(0);
  }
  let n = lines ? 1 : 0;
  while (n < index.count && node.length < MAX_ROWS) {
    while (ends.length > 0 && n >= ends[ends.length - 1]) {
      ends.pop();
      next.pop();
    }
    const inside = ends.length;
    node.push(n);
    depth.push(lines ? inside - 1 : inside);
    position.push(inside === 0 ? 0 : next[inside - 1]++);
    if (open[n] === 1 && index.size[n] > 0) {
      ends.push(index.after[n]);
      next.push(0);
      n += 1;
    } else n = index.after[n];
  }
  return { count: node.length, node: node.done(), depth: depth.done(), position: position.done(), more: n < index.count };
}

/** The row a node is on, or -1 while something it is in is shut. */
export function rowOf(rows: TreeRows, node: number): number {
  let low = 0;
  let high = rows.count - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (rows.node[mid] === node) return mid;
    if (rows.node[mid] < node) low = mid + 1;
    else high = mid - 1;
  }
  return -1;
}

/** `open` with everything `node` is inside opened as well. */
export function openAround(index: JsonIndex, open: Uint8Array, node: number): Uint8Array {
  const out = open.slice();
  for (let p = index.parent[node]; p >= 0; p = index.parent[p]) out[p] = 1;
  return out;
}

export function openAll(index: JsonIndex): Uint8Array {
  return new Uint8Array(index.count).fill(1);
}

// --- the same place in a file that was written again ---------------------------

const nameOf = (index: JsonIndex, node: number): string =>
  index.text.slice(index.keyStart[node], index.keyEnd[node]);

/**
 * What was open in `was`, opened in `now`: the same names, and in a list the same
 * position. Only what is inside something open is looked at, and names are
 * looked up only once the two objects stop agreeing in order.
 */
export function* carryOpen(was: JsonIndex, open: Uint8Array, now: JsonIndex): Work<Uint8Array> {
  const out = openAtFirst(now);
  if (was.count === 0 || now.count === 0 || was.kind[0] !== now.kind[0]) return out;
  out[0] = open[0];
  const pairs: number[] = open[0] === 1 ? [0, 0] : [];
  let turn = 0;
  while (pairs.length > 0) {
    const b = pairs.pop()!;
    const a = pairs.pop()!;
    const named = was.kind[a] === OBJECT;
    /** the names still to find: each with its nodes in order, and how many are used */
    let byName: Map<string, { nodes: number[]; used: number }> | null = null;
    let x = a + 1;
    let y = b + 1;
    while (y < now.after[b]) {
      turn += 1;
      if (turn % 1024 === 0) yield;
      let from = -1;
      if (byName) {
        const same = byName.get(nameOf(now, y));
        if (same && same.used < same.nodes.length) from = same.nodes[same.used++];
      } else if (x < was.after[a]) {
        if (!named || nameOf(was, x) === nameOf(now, y)) {
          from = x;
          x = was.after[x];
        } else {
          byName = new Map();
          for (let k = x; k < was.after[a]; k = was.after[k]) {
            turn += 1;
            if (turn % 1024 === 0) yield;
            const same = byName.get(nameOf(was, k));
            if (same) same.nodes.push(k);
            else byName.set(nameOf(was, k), { nodes: [k], used: 0 });
          }
          continue;
        }
      }
      if (from >= 0 && open[from] === 1 && was.kind[from] === now.kind[y] && isContainer(now.kind[y])) {
        out[y] = 1;
        pairs.push(from, y);
      }
      y = now.after[y];
    }
  }
  return out;
}

/** The node of `now` in the place of `node` in `was`, or the nearest thing around it. */
export function sameNode(was: JsonIndex, node: number, now: JsonIndex): number {
  if (now.count === 0) return -1;
  const path: number[] = [];
  for (let n = node; n > 0; n = was.parent[n]) path.push(n);
  let at = 0;
  while (path.length > 0) {
    const n = path.pop()!;
    const from = was.parent[n];
    if (was.kind[from] !== now.kind[at]) break;
    const named = was.kind[from] === OBJECT;
    const name = named ? nameOf(was, n) : '';
    // which of its name, or which of all
    let nth = 0;
    for (let k = from + 1; k < n; k = was.after[k]) if (!named || nameOf(was, k) === name) nth += 1;
    let found = -1;
    for (let k = at + 1; k < now.after[at] && found < 0; k = now.after[k]) {
      if (named && nameOf(now, k) !== name) continue;
      if (nth === 0) found = k;
      nth -= 1;
    }
    if (found < 0) break;
    at = found;
  }
  return at;
}

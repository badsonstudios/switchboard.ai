// Lists and bold in the prompt box (issue 1669).
//
// Small, familiar editing behaviour for a plain textarea: type `1. ` or `- ` at
// the start of a line and Enter continues the list, Tab and Shift+Tab nest an
// item, numbers keep themselves in order, and Ctrl/Cmd+B or +I wraps the
// selection in `**` or `*`. What the box holds, and what is sent, is still
// plain Markdown text: P7, nothing about the prompt changes.
//
// Everything here is pure (text and selection in, text and selection out), so
// it is tested without a DOM. The composer applies the result as ONE edit the
// browser makes, so Ctrl+Z takes it back like typing (`FeedView`'s
// `replaceInBox`).
//
// THE FLOOR (Dan, 2026-12-14): Enter OUTSIDE a list sends, exactly as before.
// So every function answers `null` when the key is not ours, and the caller
// falls through to what it always did.

/** The box's words and selection, before or after an edit. */
export interface ComposerEdit {
  text: string;
  start: number;
  end: number;
}

/** The key, reduced to what the rules read. `mod` is Ctrl, or Cmd on a Mac. */
export interface ComposerKey {
  key: string;
  shift: boolean;
  mod: boolean;
  alt: boolean;
}

interface Item {
  /** leading whitespace */
  indent: string;
  /** the digits of a numbered item, or null for a bullet */
  num: string | null;
  /** `.` or `)` after the digits, or the bullet character */
  mark: string;
  /** the whitespace between the marker and the words */
  gap: string;
  /** indent + marker + gap: where the item's words begin */
  prefixLen: number;
}

// A list item is a marker and at least one space at the start of a line:
// `- `, `* `, `+ `, `1. `, `1) `. `-word` and `1.5` are not items.
const ITEM = /^([ \t]*)(?:(\d{1,9})([.)])|([-*+]))([ \t]+)/;
const FENCE = /^[ \t]*(```|~~~)/;

function parseItem(line: string): Item | null {
  const m = ITEM.exec(line);
  if (!m) return null;
  return {
    indent: m[1],
    num: m[2] ?? null,
    mark: m[3] ?? m[4],
    gap: m[5],
    prefixLen: m[0].length,
  };
}

/** Lines of `text`, and where each starts. */
function linesOf(text: string): { lines: string[]; starts: number[] } {
  const lines = text.split('\n');
  const starts: number[] = [];
  let at = 0;
  for (const l of lines) {
    starts.push(at);
    at += l.length + 1;
  }
  return { lines, starts };
}

function lineIndexAt(starts: number[], pos: number): number {
  let i = 0;
  while (i + 1 < starts.length && starts[i + 1] <= pos) i++;
  return i;
}

/** A `- ` typed inside a fenced code block is code, not a list. */
function insideFence(lines: string[], index: number): boolean {
  let open = false;
  for (let i = 0; i < index; i++) if (FENCE.test(lines[i])) open = !open;
  return open;
}

/**
 * The run of lines around `index` that belong to one list: item lines, plus
 * indented non-blank lines (an item's continuation). A blank line, or an
 * unindented line that is not an item, ends it. `null` when `index` is not in
 * a list at all.
 */
function blockAround(lines: string[], index: number): { from: number; to: number } | null {
  const inBlock = (l: string): boolean => parseItem(l) !== null || /^[ \t]+\S/.test(l);
  if (index < 0 || index >= lines.length || !inBlock(lines[index])) return null;
  let from = index;
  while (from > 0 && inBlock(lines[from - 1])) from--;
  let to = index;
  while (to + 1 < lines.length && inBlock(lines[to + 1])) to++;
  // a block that is only continuation lines (indented prose) is not a list
  for (let i = from; i <= to; i++) if (parseItem(lines[i])) return { from, to };
  return null;
}

/**
 * Put the numbers of one block back in order, in place. Each run of numbered
 * items at one depth counts up by one. A nested run starts at 1; the run at
 * the top keeps the number its first item has (a list typed from `3.` stays
 * from 3), or `topStart` when given. Bullets and continuation lines are left
 * as they are; only digits ever change.
 */
function renumberBlock(lines: string[], from: number, to: number, topStart?: number): void {
  const stack: { indent: number; numbered: boolean; next: number }[] = [];
  let topSeen = false;
  for (let i = from; i <= to; i++) {
    const item = parseItem(lines[i]);
    if (!item) continue;
    const depth = item.indent.length;
    while (stack.length > 0 && stack[stack.length - 1].indent > depth) stack.pop();
    const top = stack[stack.length - 1];
    if (item.num === null) {
      if (top && top.indent === depth) top.numbered = false;
      else stack.push({ indent: depth, numbered: false, next: 1 });
      continue;
    }
    let n: number;
    if (top && top.indent === depth && top.numbered) {
      n = top.next++;
    } else {
      const nested = stack.length > (top && top.indent === depth ? 1 : 0);
      if (nested) n = 1;
      else {
        n = !topSeen && topStart !== undefined ? topStart : Number(item.num);
        topSeen = true;
      }
      if (top && top.indent === depth) stack.pop();
      stack.push({ indent: depth, numbered: true, next: n + 1 });
    }
    const digits = String(n);
    if (digits !== item.num) {
      lines[i] = item.indent + digits + item.mark + item.gap + lines[i].slice(item.prefixLen);
    }
  }
}

/**
 * Where a position lands after lines changed ONLY in their prefix (indent,
 * marker, gap): words keep their place relative to the words, a position
 * inside the old prefix stays inside the new one.
 */
function mapPos(oldLines: string[], newLines: string[], pos: number): number {
  const { starts } = linesOf(oldLines.join('\n'));
  const i = lineIndexAt(starts, pos);
  const col = pos - starts[i];
  const oldPre = parseItem(oldLines[i])?.prefixLen ?? leadLen(oldLines[i]);
  const newPre = parseItem(newLines[i])?.prefixLen ?? leadLen(newLines[i]);
  const newCol = col >= oldPre ? col - oldPre + newPre : Math.min(col, newPre);
  let at = 0;
  for (let k = 0; k < i; k++) at += newLines[k].length + 1;
  return at + newCol;
}

function leadLen(line: string): number {
  return /^[ \t]*/.exec(line)![0].length;
}

function nextMarker(item: Item): string {
  return item.num === null ? item.mark : String(Number(item.num) + 1) + item.mark;
}

/** Enter inside a list: the next item, or, on an empty item, the end of it. */
function enterInList(text: string, start: number, end: number): ComposerEdit | null {
  // a selection is replaced first, as typing would
  const base = text.slice(0, start) + text.slice(end);
  const { lines, starts } = linesOf(base);
  const i = lineIndexAt(starts, start);
  const item = parseItem(lines[i]);
  if (!item || insideFence(lines, i)) return null;
  const lineStart = starts[i];
  const words = lines[i].slice(item.prefixLen);
  if (words.trim() === '') {
    // AN EMPTY ITEM ENDS THE LIST. A nested one steps out a level first, as
    // in every notes app: the next Enter then ends the outer list.
    if (item.indent.length > 0) return outdent(base, start, start);
    lines[i] = '';
    return { text: lines.join('\n'), start: lineStart, end: lineStart };
  }
  const col = Math.max(start - lineStart, item.prefixLen);
  const head = lines[i].slice(0, col);
  const tail = lines[i].slice(col).replace(/^[ \t]+/, '');
  const marker = item.indent + nextMarker(item) + ' ';
  lines.splice(i, 1, head, marker + tail);
  const block = blockAround(lines, i + 1);
  if (block) renumberBlock(lines, block.from, block.to);
  // Renumbering can widen the new item's number and any line above it (`9.`
  // to `10.`), so the caret is read off the FINAL lines, never the old ones.
  let caret = 0;
  for (let k = 0; k <= i; k++) caret += lines[k].length + 1;
  caret += parseItem(lines[i + 1])?.prefixLen ?? marker.length;
  return { text: lines.join('\n'), start: caret, end: caret };
}

/** The item lines from `first` to `last`, the ones Tab moves. */
function selectedItemLines(lines: string[], first: number, last: number): number[] {
  const out: number[] = [];
  for (let k = first; k <= last; k++) if (parseItem(lines[k])) out.push(k);
  return out;
}

function lineSpan(text: string, start: number, end: number): { lines: string[]; first: number; last: number } {
  const { lines, starts } = linesOf(text);
  const first = lineIndexAt(starts, start);
  let last = lineIndexAt(starts, end);
  // a selection ending at the very start of a line does not take that line
  if (last > first && starts[last] === end) last--;
  return { lines, first, last };
}

function indent(text: string, start: number, end: number): ComposerEdit | null {
  const { lines, first, last } = lineSpan(text, start, end);
  const item = parseItem(lines[first])!;
  const depth = item.indent.length;
  // Nesting needs something to nest UNDER: the item above at the same depth.
  // Its marker's width is how far in a child goes (Markdown's own rule), so a
  // `1. ` parent nests by three and a `- ` parent by two.
  let parent: Item | null = null;
  for (let k = first - 1; k >= 0; k--) {
    const above = parseItem(lines[k]);
    if (above === null) {
      if (/^[ \t]+\S/.test(lines[k])) continue; // continuation of an item
      break;
    }
    if (above.indent.length < depth) break;
    if (above.indent.length === depth) {
      parent = above;
      break;
    }
  }
  // The first item has nothing to nest under, so Tab is not ours here and
  // moves focus as it always did: swallowing it would trap a keyboard user in
  // a box that holds only `- a`.
  if (parent === null) return null;
  const pad = ' '.repeat(parent.prefixLen - parent.indent.length);
  const before = [...lines];
  for (const k of selectedItemLines(lines, first, last)) lines[k] = pad + lines[k];
  const block = blockAround(lines, first);
  if (block) renumberBlock(lines, block.from, block.to);
  return { text: lines.join('\n'), start: mapPos(before, lines, start), end: mapPos(before, lines, end) };
}

function outdent(text: string, start: number, end: number): ComposerEdit | null {
  const { lines, first, last } = lineSpan(text, start, end);
  const item = parseItem(lines[first])!;
  const depth = item.indent.length;
  // already at the top: not ours, Shift+Tab moves focus back as before
  if (depth === 0) return null;
  // back out to the depth of the item it is nested under, or the margin
  let target = 0;
  for (let k = first - 1; k >= 0; k--) {
    const above = parseItem(lines[k]);
    if (above === null) {
      if (/^[ \t]+\S/.test(lines[k])) continue;
      break;
    }
    if (above.indent.length < depth) {
      target = above.indent.length;
      break;
    }
  }
  const by = depth - target;
  const before = [...lines];
  for (const k of selectedItemLines(lines, first, last)) {
    lines[k] = lines[k].slice(Math.min(by, leadLen(lines[k])));
  }
  const block = blockAround(lines, first);
  if (block) renumberBlock(lines, block.from, block.to);
  return { text: lines.join('\n'), start: mapPos(before, lines, start), end: mapPos(before, lines, end) };
}

/** How many `*` sit immediately before `pos` (or after it), up to three. */
function starsBefore(text: string, pos: number): number {
  let n = 0;
  while (n < 3 && pos - n - 1 >= 0 && text[pos - n - 1] === '*') n++;
  return n;
}
function starsAfter(text: string, pos: number): number {
  let n = 0;
  while (n < 3 && pos + n < text.length && text[pos + n] === '*') n++;
  return n;
}

/**
 * Ctrl/Cmd+B (`**`) or +I (`*`) on the selection. A selection already wrapped
 * is unwrapped, so the chord toggles. With nothing selected the markers go in
 * as a pair with the caret between them, ready to type into. Spaces at the
 * edges of a selection (a double-clicked word takes its trailing space) stay
 * outside the markers: `** bold **` is not bold in Markdown.
 */
export function toggleEmphasis(text: string, start: number, end: number, marks: '**' | '*'): ComposerEdit {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  const w = marks.length;
  // bold is on at 2 or 3 stars, italic at 1 or 3 (`***x***` is both)
  const isOn = (n: number): boolean => (w === 2 ? n >= 2 : n === 1 || n === 3);
  // A selection that took the stars with it (`**hi**` selected whole) comes
  // off the same way: the stars inside its own edges.
  const inner = Math.min(starsAfter(text, s), starsBefore(text, e));
  if (e - s > 2 * inner && isOn(inner)) {
    return {
      text: text.slice(0, s) + text.slice(s + w, e - w) + text.slice(e),
      start: s,
      end: e - 2 * w,
    };
  }
  const around = Math.min(starsBefore(text, s), starsAfter(text, e));
  if (isOn(around)) {
    return {
      text: text.slice(0, s - w) + text.slice(s, e) + text.slice(e + w),
      start: s - w,
      end: e - w,
    };
  }
  return {
    text: text.slice(0, s) + marks + text.slice(s, e) + marks + text.slice(e),
    start: s + w,
    end: e + w,
  };
}

/**
 * What a key does to the prompt box, or `null` when it is not ours and the
 * box should do what it always did (Enter sends, Tab moves focus or accepts).
 *
 * The caller runs this AFTER the `/` and `@` lists and the suggestion have had
 * their keys, and never for an IME composition or a held Enter.
 */
export function composerKeyEdit(text: string, start: number, end: number, k: ComposerKey): ComposerEdit | null {
  if (k.mod && !k.alt && !k.shift) {
    const key = k.key.toLowerCase();
    if (key === 'b') return toggleEmphasis(text, start, end, '**');
    if (key === 'i') return toggleEmphasis(text, start, end, '*');
    return null;
  }
  if (k.mod || k.alt) return null;
  if (k.key === 'Enter') return k.shift ? null : enterInList(text, start, end);
  if (k.key === 'Tab') {
    const { lines, first } = lineSpan(text, start, end);
    if (!parseItem(lines[first]) || insideFence(lines, first)) return null;
    return k.shift ? outdent(text, start, end) : indent(text, start, end);
  }
  return null;
}

/**
 * After the user deleted something (a line, a selection, a character), put the
 * numbers of the list around the caret back in order, or `null` when nothing
 * needs to change.
 *
 * `before` is the box's text before the delete: the list there says what
 * number it started from, so deleting the first item of `1. 2. 3.` gives
 * `1. 2.`, while a list the user started at 5 still starts at 5.
 */
export function renumberAfterDelete(before: string, text: string, caret: number): ComposerEdit | null {
  const { lines, starts } = linesOf(text);
  const i = lineIndexAt(starts, caret);
  if (insideFence(lines, i)) return null;
  const block = blockAround(lines, i);
  if (!block) return null;
  // Everything before the caret is unchanged by a delete, so the list's first
  // line has the same index in the old text. The old start number only
  // counts when that first item went (its words are not the words there now):
  // a person who edited the first number itself (`10.` to `1.`) meant it.
  const old = linesOf(before).lines;
  let topStart: number | undefined;
  const oldBlock = blockAround(old, Math.min(block.from, old.length - 1));
  const wordsOf = (line: string): string => line.slice(parseItem(line)?.prefixLen ?? 0);
  const firstWent = wordsOf(old[block.from] ?? '') !== wordsOf(lines[block.from]);
  if (oldBlock && oldBlock.from === block.from && firstWent) {
    for (let k = oldBlock.from; k <= oldBlock.to; k++) {
      const item = parseItem(old[k]);
      if (item?.num != null && item.indent.length === leadLen(old[oldBlock.from])) {
        topStart = Number(item.num);
        break;
      }
    }
  }
  const was = [...lines];
  renumberBlock(lines, block.from, block.to, topStart);
  if (lines.every((l, k) => l === was[k])) return null;
  const at = mapPos(was, lines, caret);
  return { text: lines.join('\n'), start: at, end: at };
}

/**
 * The smallest replacement that turns `from` into `to`, for applying an edit
 * as one browser edit (one undo step) without rewriting the whole box.
 */
export function smallestChange(from: string, to: string): { at: number; remove: number; insert: string } {
  let head = 0;
  const max = Math.min(from.length, to.length);
  while (head < max && from[head] === to[head]) head++;
  let tail = 0;
  while (tail < max - head && from[from.length - 1 - tail] === to[to.length - 1 - tail]) tail++;
  return { at: head, remove: from.length - head - tail, insert: to.slice(head, to.length - tail) };
}

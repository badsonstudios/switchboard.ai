// Lists and bold in the prompt box (issue 1669).
//
// Small, familiar editing behaviour for a plain textarea: type `1. ` or `- ` at
// the start of a line and Enter or Shift+Enter continues the list, Tab and
// Shift+Tab nest an item, numbers keep themselves in order, and Ctrl/Cmd+B or +I
// wraps the selection in `**` or `*`. What the box holds, and what is sent, is
// still plain Markdown text: P7, nothing about the prompt changes.
//
// Everything here is pure (text and selection in, text and selection out), so
// it is tested without a DOM. The composer applies the result as ONE edit the
// browser makes, so Ctrl+Z takes it back like typing (`FeedView`'s
// `replaceInBox`).
//
// THE FLOOR (Dan, 2026-12-14): Enter OUTSIDE a list sends, exactly as before.
// So every function answers `null` when the key is not ours, and the caller
// falls through to what it always did.
//
// SHIFT+ENTER (Dan, issue 2141) is for answering questions one by one, so the
// numbers are the QUESTIONS' and it is careful with them where Enter tidies up:
// it counts on from the number the caret is on, changes nothing at or above it,
// and below it moves only the numbers the new one runs into. It also counts on
// from a number alone on its line (`1`, `1.`), and from an empty item the user
// typed. An empty item the APP added is taken away again. Which of the two an
// empty item is cannot be read off the text: `ListMarks` remembers it.

/** The box's words and selection, before or after an edit. */
export interface ComposerEdit {
  text: string;
  start: number;
  end: number;
  /** what is known of the markers after it, where the edit itself can say */
  marks?: ListMarks;
}

/** A piece of the text: from one position up to another. */
export interface Span {
  from: number;
  to: number;
}

/** An item the app put in, and the numbers below it that moved up for it. */
export interface AddedItem {
  /** its number or bullet, or what is left of it; empty once it is erased */
  at: Span;
  /** as the app wrote it: `2.`, `2)`, `2` or `-` */
  marker: string;
  /**
   * The numbers that are up by one for it, that nobody has changed since: those it
   * moved, and those the app counted on later from it or from one of them.
   */
  moved: readonly Span[];
  /** its line went too: `now`, with the last change, from `list` if that one was in order */
  gone?: { list: List | null; now?: true };
}

/**
 * One list, as a thing of its own: which numbers were together before a delete
 * or a blank line cannot be read off the text. Compared by identity.
 */
export interface List {
  /** its numbers were not 1, 2, 3 in order when the user wrote them */
  readonly chosen: boolean;
}

/**
 * What is known of the markers in the box besides the text. A marker that is
 * not in `adds` is the user's: so is every one in a text nothing is known of
 * (`marksOf`), because taking away or changing what a user typed is the worse
 * mistake.
 */
export interface ListMarks {
  /** the items the app added, the oldest first */
  adds: readonly AddedItem[];
  /** for each line, the list its item is in; `null` where there is none */
  lists: readonly (List | null)[];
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
// A number alone on its line: `1`, `1.`, `1)`. A list only to Shift+Enter.
const NUMBER_ALONE = /^([ \t]*)(\d{1,9})([.)]?)([ \t]*)$/;
// With no `.` or `)` only a short one counts on: `2141` is a ticket and `2026`
// a year.
const MAX_BARE_DIGITS = 2;
const FENCE = /^[ \t]*(```|~~~)/;

// The marker of a line for following it: words may stand right behind it.
const WRITTEN = /^([ \t]*)(\d{1,9}[.)]?(?![\d.)])|[-*+])/;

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

/** An item, or a number alone on its line (`mark` is '' with no `.` or `)`). */
function parseMarker(line: string): Item | null {
  const item = parseItem(line);
  if (item) return item;
  const m = NUMBER_ALONE.exec(line);
  return m && { indent: m[1], num: m[2], mark: m[3], gap: m[4], prefixLen: m[0].length };
}

/** The marker of a line as written, without its indent. */
function markerOf(line: string): string | null {
  const item = parseMarker(line);
  return item && (item.num ?? '') + item.mark;
}

interface Lines {
  lines: string[];
  starts: number[];
}

/** Lines of `text`, and where each starts. */
function linesOf(text: string): Lines {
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

const inBlock = (line: string): boolean => parseItem(line) !== null || /^[ \t]+\S/.test(line);

/**
 * The run of lines around `index` that belong to one list: item lines, plus
 * indented non-blank lines (an item's continuation). A blank line, or an
 * unindented line that is not an item, ends it. `null` when `index` is not in
 * a list at all.
 */
function blockAround(lines: string[], index: number): { from: number; to: number } | null {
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

/** Where the marker of line `k` is in the text, or `null` for no marker. */
function markerSpan({ lines, starts }: Lines, k: number): Span | null {
  const item = parseMarker(lines[k]);
  if (!item) return null;
  const from = starts[k] + item.indent.length;
  return { from, to: from + (item.num ?? '').length + item.mark.length };
}

/**
 * The same for FOLLOWING a marker, which stays what it was with words typed
 * against it (`2 foo`, `2.x`) but not with a digit, a dot or a bracket there.
 */
function writtenSpan({ lines, starts }: Lines, k: number): Span | null {
  const m = WRITTEN.exec(lines[k]);
  if (!m) return null;
  const from = starts[k] + m[1].length;
  return { from, to: from + m[2].length };
}

const sameSpan = (a: Span | null, b: Span | null): boolean => a?.from === b?.from && a?.to === b?.to;

const isErased = (item: AddedItem): boolean => item.at.from === item.at.to;

/** Is its line gone, and all it moved given back? */
const isSpent = (item: AddedItem): boolean => item.gone !== undefined && item.moved.length === 0;

/** The lines from `from` to `to` that are items. */
function itemLines(lines: string[], from: number, to: number): number[] {
  const out: number[] = [];
  for (let k = from; k <= to; k++) if (parseItem(lines[k])) out.push(k);
  return out;
}

function inOrder(lines: string[], from: number, to: number): boolean {
  const tidy = lines.slice(from, to + 1);
  renumberBlock(tidy, 0, tidy.length - 1);
  return tidy.every((l, k) => l === lines[from + k]);
}

/** The lines with an item of the app's, as it wrote it or half erased. */
function appLines(text: Lines, adds: readonly AddedItem[]): Set<number> {
  return new Set(adds.filter((a) => !isErased(a)).map((a) => lineIndexAt(text.starts, a.at.from)));
}

/**
 * Would the numbers of the lines `chosen` be in order without the app's items (the
 * lines `app`), each `less` than it is now by what was moved for those? The other
 * numbers are right as they are.
 */
function chosenInOrder(
  lines: string[],
  items: readonly number[],
  app: ReadonlySet<number>,
  chosen: (k: number) => boolean,
  less: (k: number) => number
): boolean {
  /** the number that comes next at each depth: `null` for any, 0 for none */
  const stack: { indent: number; next: number | null }[] = [];
  for (const k of items) {
    const item = parseItem(lines[k])!;
    const depth = item.indent.length;
    while (stack.length > 0 && stack[stack.length - 1].indent > depth) stack.pop();
    if (stack[stack.length - 1]?.indent !== depth) stack.push({ indent: depth, next: stack.length > 0 ? 1 : null });
    if (app.has(k)) continue;
    const top = stack[stack.length - 1];
    const n = Number(item.num) - less(k);
    // Behind a bullet any number begins a run. That makes no chosen one right.
    if (item.num !== null && chosen(k) && top.next !== null && top.next !== n) return false;
    top.next = item.num === null ? 0 : n + 1;
  }
  return true;
}

/**
 * Say of the items around the lines `touched` which list each is in, once
 * `followed` was brought along to `text`.
 *
 * ONLY WHAT THE USER WROTE CAN MAKE A LIST A CHOSEN ONE. It is in order when it
 * is so now and would be with the app's items taken out and what they moved
 * given back: `1. 2. 4.` with a 3 added is not. An item with no list yet was just
 * written. Out of order, it is the one that is chosen, and the list around it is
 * as it was once that item has gone; unless it was `rewritten` over a number of
 * that list, which then is chosen as a whole.
 *
 * A delete (`judge` false) never puts a chosen list in order: half erased, or
 * without its 4, `1. 2. 4.` can look so.
 */
function withLists(
  text: Lines,
  adds: readonly AddedItem[],
  followed: readonly (List | null)[],
  touched: (k: number) => boolean,
  judge = true,
  rewritten = false
): ListMarks {
  const lists = [...followed];
  const { lines } = text;
  const app = appLines(text, adds);
  const shift = new Map<number, number>();
  for (const m of adds.flatMap((a) => a.moved)) {
    const k = lineIndexAt(text.starts, m.from);
    shift.set(k, (shift.get(k) ?? 0) + 1);
  }
  const less = (k: number): number => shift.get(k) ?? 0;
  for (let from = 0, to = 0; from < lines.length; from = to + 1) {
    to = from;
    if (!inBlock(lines[from])) continue;
    let here = touched(from);
    while (to + 1 < lines.length && inBlock(lines[to + 1])) here = touched(++to) || here;
    if (!here) continue;
    const items = itemLines(lines, from, to);
    const users = items.filter((k) => !app.has(k));
    const isChosen = (k: number): boolean => lists[k]?.chosen === true;
    const sorted = inOrder(lines, from, to);
    if (
      sorted &&
      (judge || !users.some(isChosen)) &&
      chosenInOrder(lines, items, app, isChosen, less)
    ) {
      const ordinary = (k: number): boolean => lists[k]?.chosen === false;
      const one = lists[users.find(ordinary) ?? items.find(ordinary) ?? -1] ?? { chosen: false };
      // The app's above all of the user's were put under a number alone on its
      // line. They are a list of their own: its first number is not the user's.
      const own = users.find((k) => lists[k]) ?? users[0] ?? 0;
      const theirs = (k: number): boolean => app.has(k) && k < own && ordinary(k) && lists[k] !== one;
      const head = lists[items.find(theirs) ?? -1] ?? { chosen: false };
      for (const k of items) {
        if (users.length === 0) lists[k] ??= one;
        else if (k < own && app.has(items[0])) lists[k] = ordinary(k) ? lists[k] : head;
        else if (!theirs(k)) lists[k] = one;
      }
      continue;
    }
    const fresh = { chosen: true };
    for (const k of items) {
      if (app.has(k)) lists[k] ??= { chosen: !sorted };
      else if (!lists[k] || rewritten) lists[k] = fresh;
    }
    // what is in order no longer, also without the chosen numbers, he made so
    const theirs = new Set(users.map((k) => lists[k]));
    const rest = items.filter((k) => !isChosen(k) && theirs.has(lists[k])).map((k) => lines[k]);
    if ((judge || users.some(isChosen)) && !inOrder(rest, 0, rest.length - 1)) {
      for (const k of users) lists[k] = fresh;
    }
  }
  return { adds, lists };
}

/** The one list the items from line `from` to `to` are in, `null` for none that may be put in order. */
function oneList(text: Lines, { adds, lists }: ListMarks, from: number, to: number): List | null {
  const app = appLines(text, adds);
  const items = itemLines(text.lines, from, to);
  const there = new Set(items.filter((k) => !app.has(k) || lists[k]?.chosen).map((k) => lists[k]));
  if (there.size === 0 && items.length > 0) return lists[items[0]];
  const [list] = there;
  return there.size === 1 && list && !list.chosen ? list : null;
}

/** What is known of a text that came from somewhere else: only what it says. */
export function marksOf(text: string): ListMarks {
  const parts = linesOf(text);
  return withLists(parts, [], parts.lines.map(() => null), () => true);
}

/**
 * The items still known, once each was followed to the new text (`null`: it
 * could not be, or the user wrote on it). What a lost one had moved is lost to
 * the others too: with its number there to stay, those numbers are right. Not to
 * one that was up for it itself: that one is still above them.
 */
function settle(followed: readonly { item: AddedItem; known: boolean }[]): AddedItem[] {
  const lost = followed.filter((f) => !f.known).map((f) => new Set(f.item.moved.map((m) => m.from)));
  const isLost = (item: AddedItem, m: Span): boolean =>
    lost.some((them) => them.has(m.from) && (isErased(item) || !them.has(item.at.from)));
  return followed
    .filter((f) => f.known)
    .map(({ item }) => ({ ...item, moved: item.moved.filter((m) => !isLost(item, m)) }));
}

/**
 * Follow the items through an edit of the app's that keeps lines whole: line `k`
 * went to `where(k)`. A number the edit changed is the user's no longer to give
 * back, except on the lines of `moved`.
 */
function followLines(
  adds: readonly AddedItem[],
  before: string,
  after: string,
  where: (k: number) => number,
  moved: ReadonlySet<number>
): AddedItem[] {
  const old = linesOf(before);
  const now = linesOf(after);
  const follow = (s: Span, sameNumber: boolean): { at: Span; marker: string } | null => {
    const k = lineIndexAt(old.starts, s.from);
    const at = sameSpan(writtenSpan(old, k), s) ? writtenSpan(now, where(k)) : null;
    if (!at) return null;
    const marker = after.slice(at.from, at.to);
    if (sameNumber && marker !== before.slice(s.from, s.to) && !moved.has(where(k))) return null;
    return { at, marker };
  };
  return settle(
    adds.map((a) => {
      const to = isErased(a) ? null : follow(a.at, false);
      const whole = before.slice(a.at.from, a.at.to) === a.marker;
      // where an erased one was: at the same place in its line
      const k = lineIndexAt(old.starts, a.at.from);
      const gone = now.starts[where(k)] + Math.min(a.at.from - old.starts[k], now.lines[where(k)].length);
      return {
        item: {
          at: to?.at ?? { from: gone, to: gone },
          marker: to && whole ? to.marker : a.marker,
          moved: a.moved.flatMap((m) => follow(m, true)?.at ?? []),
          gone: a.gone,
        },
        known: isErased(a) ? !isSpent(a) : to !== null,
      };
    })
  );
}

/** Is line `k` one whose marker the app put there? */
function isOurs(adds: readonly AddedItem[], text: Lines, k: number): boolean {
  const at = markerSpan(text, k);
  return at !== null && adds.some((a) => !isErased(a) && a.at.from === at.from);
}

/** A line with its number down by one. */
const oneLess = (line: string): string => line.replace(/\d+/, (digits) => String(Number(digits) - 1));

/**
 * Of the lines below those that went down (`now`, not `was`) by one, each that came
 * right after the number above it, and does no longer, goes down too: when it is up
 * for an item that is still there. That one has less in its way now. In place, and
 * in `left` it is up for that one no more.
 *
 * A number of the same list that is up for nothing is as the user wrote it, and
 * `stays`.
 */
function closeBelow(
  was: readonly string[],
  now: string[],
  starts: readonly number[],
  left: AddedItem[],
  lists: readonly (List | null)[],
  down: ReadonlySet<number>
): { went: number[]; stays: number[] } {
  const out = { went: [] as number[], stays: [] as number[] };
  /** by depth: is the number above here one that went down, what was it, and in which list */
  let above: { indent: number; num: number; down: boolean; list: List | null }[] = [];
  for (let k = Math.min(...down); k < was.length; k++) {
    const item = parseMarker(was[k]);
    if (!item) continue;
    const indent = item.indent.length;
    const last = above.find((a) => a.indent === indent);
    above = above.filter((a) => a.indent < indent);
    if (item.num === null) continue;
    const num = Number(item.num);
    let isDown = down.has(k);
    if (!isDown && last?.down && num === last.num + 1) {
      // of more than one, the highest: the others go down when it does
      const holds = (a: AddedItem): boolean => a.moved.some((m) => m.from === starts[k] + indent);
      const [top] = left.filter(holds).sort((a, b) => a.at.from - b.at.from);
      if (top) {
        left[left.indexOf(top)] = { ...top, moved: top.moved.filter((m) => m.from !== starts[k] + indent) };
        now[k] = oneLess(now[k]);
        isDown = true;
        out.went.push(k);
      } else if (lists[k] === last.list) out.stays.push(k);
    }
    above.push({ indent, num, down: isDown, list: lists[k] });
  }
  return out;
}

/**
 * Has item `j` been erased, with nothing to wait for? It waits while a number that
 * counted on from it is still there: a newer one below it that moved the same lines,
 * and does not go down with them.
 */
function mayGiveBack(adds: readonly AddedItem[], j: number): boolean {
  const { at, moved } = adds[j];
  if (!isErased(adds[j])) return false;
  const waitsFor = (b: AddedItem): boolean => b.at.from > at.from && !moved.some((m) => m.from === b.at.from);
  const newer = adds.slice(j + 1).filter(waitsFor).flatMap((b) => b.moved);
  return !newer.some((m) => moved.some((n) => n.from === m.from));
}

/**
 * What is known after Ctrl+Z came back to a text. If that took back what erased
 * numbers had given back, he wants those numbers as they are: they are not given
 * back again with the next Backspace.
 */
export function marksAfterUndo({ adds, lists }: ListMarks): ListMarks {
  const left = [...adds];
  for (let j = left.length - 1; j >= 0; j--) if (mayGiveBack(left, j)) left[j] = { ...left[j], moved: [] };
  return { adds: left, lists };
}

/**
 * Erased numbers give back what they moved: each of those goes down by one. The
 * newest first. `null` when there is nothing to give back.
 */
function giveBack(text: string, { adds, lists }: ListMarks): { text: string; marks: ListMarks } | null {
  const { lines, starts } = linesOf(text);
  const left = [...adds];
  const changed = new Set<number>();
  // with a gap above it now, a number the user wrote is one he chose
  const chosen = new Set<number>();
  for (let j = left.length - 1; j >= 0; j--) {
    if (!mayGiveBack(left, j)) continue;
    const { moved } = left[j];
    left[j] = { ...left[j], moved: [] };
    if (moved.length === 0) continue;
    const was = [...lines];
    const down = new Set(moved.map((m) => lineIndexAt(starts, m.from)));
    for (const k of down) lines[k] = oneLess(lines[k]);
    const { went, stays } = closeBelow(was, lines, starts, left, lists, down);
    for (const k of [...down, ...went]) changed.add(k);
    for (const k of stays) chosen.add(k);
  }
  if (changed.size === 0) return null;
  const after = lines.join('\n');
  const followed = followLines(left, text, after, (k) => k, changed);
  const known = lists.map((list, k) => (chosen.has(k) ? null : list));
  return { text: after, marks: withLists(linesOf(after), followed, known, (k) => changed.has(k), false) };
}

/**
 * The plain lines a list goes on below: one the app's number was erased from, with
 * what is written right under it, and one between a number of the app's and those
 * that are up for it.
 */
function plainInList({ lines, starts }: Lines, adds: readonly AddedItem[]): Set<number> {
  const lineOf = (s: Span): number => lineIndexAt(starts, s.from);
  const erased = new Set(adds.filter((a) => isErased(a) && !a.gone).map((a) => lineOf(a.at)));
  const over = adds.filter((a) => !isErased(a)).map((a) => [lineOf(a.at), Math.max(...a.moved.map(lineOf))]);
  const out = new Set<number>();
  lines.forEach((line, k) => {
    if (parseMarker(line)) return;
    const under = out.has(k - 1) && line.trim() !== '' && lines[k - 1].trim() !== '';
    if (erased.has(k) || under || over.some(([from, to]) => from < k && k < to)) out.add(k);
  });
  return out;
}

/** What there is below an item the app puts in, by the lines of the text with it. */
interface Below {
  /** a plain line in the middle of its list */
  plain: (k: number) => boolean;
  /** is the number on line `k` one of its list, seen from above the plain line `from` */
  isOurs: (k: number, from: number) => boolean;
}

/**
 * That for an item put on line `line` at `depth`, line `k` of `text` having gone to
 * `where(k)`. Below a plain line there may be anything, a list of something else or
 * code. Of this list is what was in it before, or is up for a number of it.
 */
function belowOf(text: Lines, { adds, lists }: ListMarks, line: number, depth: number, where: (k: number) => number): Below {
  const old = new Map(text.lines.map((_, k) => [where(k), k]));
  const plain = new Set([...plainInList(text, adds)].map(where));
  let above = Math.min(line, text.lines.length) - 1;
  while (above >= 0 && parseMarker(text.lines[above])?.indent.length !== depth) above--;
  const list = lists[above] ?? null;
  const isOurs = (k: number, from: number): boolean => {
    const was = old.get(k)!;
    if (insideFence(text.lines, was)) return false;
    const at = writtenSpan(text, was);
    const up = (a: AddedItem): boolean =>
      !isErased(a) && where(lineIndexAt(text.starts, a.at.from)) < from && a.moved.some((m) => sameSpan(m, at));
    return (list !== null && lists[was] === list) || adds.some(up);
  };
  return { plain: (k) => plain.has(k), isOurs };
}

/**
 * Make room for the number `first` on the line above `from`: the numbers below
 * that it runs into move up by one, in place. The lines that moved. Only numbers
 * at the depth of `like` count; what is nested under them is passed over, and so are
 * plain lines in the list and what there is below them that is not of it. It stops at
 * the first that is not next or is written like `02`, so numbers somebody chose are
 * left alone.
 */
function makeRoom(lines: string[], from: number, like: Item, first: number, below: Below): number[] {
  let plain: number | null = null;
  const moved: number[] = [];
  for (let k = from; k < lines.length; k++) {
    if (below.plain(k)) {
      plain ??= k;
      continue;
    }
    const item = parseMarker(lines[k]);
    if (plain !== null && item && !below.isOurs(k, plain)) continue;
    if (item && item.indent.length === like.indent.length) {
      const next = first + moved.length;
      if ((item.mark === '') !== (like.mark === '') || item.num !== String(next)) break;
      lines[k] = item.indent + String(next + 1) + lines[k].slice(item.indent.length + item.num.length);
      moved.push(k);
    } else if (
      like.mark === '' ||
      !/^[ \t]+\S/.test(lines[k]) ||
      (item && item.indent.length < like.indent.length)
    ) {
      break;
    }
  }
  return moved;
}

/** What is known after the app put an item on line `line` and moved `moved`. */
function withAdded(
  { adds, lists }: ListMarks,
  before: string,
  after: string,
  where: (k: number) => number,
  line: number,
  moved: readonly number[]
): ListMarks {
  const now = linesOf(after);
  const followed: (List | null)[] = now.lines.map(() => null);
  lists.forEach((list, k) => (followed[where(k)] = list));
  followed[line] ??= parseItem(now.lines[line - 1] ?? '') ? followed[line - 1] : null;
  const known = followLines(adds, before, after, where, new Set(moved));
  const at = markerSpan(now, line);
  if (at) {
    const marker = after.slice(at.from, at.to);
    known.push({ at, marker, moved: moved.map((k) => writtenSpan(now, k)!) });
  }
  const marks = withLists(now, known, followed, (k) => k === line);
  // It counted on from the number above. What that one is up for, it is up for too,
  // and for that one, when it is the app's (issue 2234).
  const from = at && /\d/.test(after.slice(at.from, at.to)) ? countedFrom(now, line) : null;
  if (!from) return marks;
  const up = (a: AddedItem): boolean =>
    a.moved.some((m) => sameSpan(m, from)) || (sameSpan(a.at, from) && after.slice(from.from, from.to) === a.marker);
  return { ...marks, adds: marks.adds.map((a) => (up(a) ? { ...a, moved: [...a.moved, at!] } : a)) };
}

/** Where the number is that the one on line `line` counted on from: an item, or alone on its line. */
function countedFrom(text: Lines, line: number): Span | null {
  const depth = leadLen(text.lines[line]);
  for (let k = line - 1; k >= 0; k--) {
    const above = parseMarker(text.lines[k])?.indent.length;
    if (above === depth) return writtenSpan(text, k);
    if (above === undefined ? !inBlock(text.lines[k]) : above < depth) return null;
  }
  return null;
}

/** Shift+Enter on a list line (see the top of this file), or `null`. */
function shiftEnterInList(text: string, start: number, end: number, marks: ListMarks): ComposerEdit | null {
  // a selection is replaced first, as typing would
  const base = text.slice(0, start) + text.slice(end);
  const parts = linesOf(base);
  const cut = marksAfter(marks, text, base, 'delete', start);
  const i = lineIndexAt(parts.starts, start);
  // what he wrote or took away since is judged now: the app adds to it as it is
  let known = withLists(parts, cut.adds, cut.lists, (k) => k === i);
  let { lines } = parts;
  if (insideFence(lines, i)) return null;
  const line = lines[i];
  const item = parseMarker(line);
  if (!item) return null;
  const caretCol = start - parts.starts[i];
  const ours = isOurs(known.adds, parts, i);
  if (!parseItem(line)) {
    // a number alone: only with the caret behind it, or it is cut like words
    if (caretCol !== line.length) return null;
    if (item.mark === '' && item.num!.length > MAX_BARE_DIGITS && !ours) return null;
  }
  /** `like` on line `at`, which was made for it, before `words` */
  const put = (before: string, where: (k: number) => number, at: number, like: Item, words: string): ComposerEdit => {
    const prefix = like.indent + (like.num ?? '') + like.mark + like.gap;
    lines[at] = prefix + words;
    const below = belowOf(linesOf(before), known, at, like.indent.length, where);
    const moved = like.num === null ? [] : makeRoom(lines, at + 1, like, Number(like.num), below);
    const after = lines.join('\n');
    const caret = linesOf(after).starts[at] + prefix.length;
    return { text: after, start: caret, end: caret, marks: withAdded(known, before, after, where, at, moved) };
  };

  if (ours && line.slice(item.prefixLen).trim() === '') {
    const from = markerSpan(parts, i)!.from;
    const adds = known.adds.map((a) => (a.at.from === from && !isErased(a) ? { ...a, at: { from, to: from } } : a));
    lines[i] = '';
    let gone = lines.join('\n');
    known = withLists(linesOf(gone), followLines(adds, base, gone, (k) => k, new Set()), known.lists, (k) => k === i, false);
    const back = giveBack(gone, known);
    if (back) {
      ({ text: gone, marks: known } = back);
      lines = gone.split('\n');
    }
    if (item.indent.length > 0 && item.mark !== '') {
      // a nested one steps out a level first, as with Enter
      const parent = parentOf(lines, i, item.indent.length);
      const num = item.num && String(parent?.num ? Number(parent.num) + 1 : item.num);
      return put(gone, (k) => k, i, { ...item, indent: parent?.indent ?? '', num, gap: ' ' }, '');
    }
    const at = linesOf(gone).starts[i];
    return { text: gone, start: at, end: at, marks: known };
  }
  // The spaces at a cut stay on the line above (Enter drops them), so that
  // taking the new number away again gives back exactly what was there.
  let col = Math.max(caretCol, item.prefixLen);
  while (/[ \t]/.test(line.charAt(col))) col++;
  lines.splice(i, 1, line.slice(0, col), '');
  const next: Item = {
    ...item,
    num: item.num && String(Number(item.num) + 1),
    gap: item.mark === '' ? item.gap : ' ',
  };
  return put(base, (k) => (k <= i ? k : k + 1), i + 1, next, line.slice(col));
}

/** The item that one at `depth` on line `index` is nested under, if any. */
function parentOf(lines: string[], index: number, depth: number): Item | null {
  for (let k = index - 1; k >= 0; k--) {
    const above = parseItem(lines[k]);
    if (above && above.indent.length < depth) return above;
    if (!above && !/^[ \t]+\S/.test(lines[k])) return null; // not a continuation
  }
  return null;
}

/**
 * A number the app put in order is not one the user chose: of the lines `old`, now
 * `now`, those with another number forget what list they were in.
 */
function withoutRenumbered(
  lists: readonly (List | null)[],
  old: readonly string[],
  now: (k: number) => string
): (List | null)[] {
  return lists.map((list, k) => (parseItem(old[k])?.num === parseItem(now(k))?.num ? list : null));
}

/**
 * What is known after Enter: it numbers a list its own way, so read it off. That is up
 * to the first plain line; below one in the middle of the list, room is made here.
 */
function afterEnter(marks: ListMarks, text: string, start: number, end: number, edit: ComposerEdit): ComposerEdit {
  const base = text.slice(0, start) + text.slice(end);
  const parts = linesOf(base);
  const old = parts.lines;
  const { lines, starts } = linesOf(edit.text);
  if (lines.length !== old.length + 1) return edit;
  const line = lineIndexAt(starts, edit.start);
  const item = parseItem(lines[line]);
  if (!item) return edit;
  const cut = marksAfter(marks, text, base, 'delete', start);
  const known = withLists(parts, cut.adds, cut.lists, (k) => k === lineIndexAt(parts.starts, start));
  const where = (k: number): number => (k < line ? k : k + 1);
  const below = belowOf(parts, known, line, item.indent.length, where);
  const moved: number[] = [];
  for (let k = line + 1; k < lines.length; k++) {
    if (below.plain(k) && !inBlock(lines[k])) {
      // the last one above it has the number now that the next one had to have
      const last = parseItem(lines[moved[moved.length - 1] ?? line])!;
      if (last.num !== null) moved.push(...makeRoom(lines, k, item, Number(last.num), below));
      break;
    }
    const now = parseItem(lines[k]);
    if (!now || now.indent.length > item.indent.length) {
      if (/^[ \t]+\S/.test(lines[k])) continue;
      break;
    }
    const was = parseItem(old[k - 1]);
    if (now.indent.length < item.indent.length || now.num === null || !was?.num) break;
    // one that stayed what it was took up the new one, in a gap above it
    if (now.num === was.num) break;
    if (now.num === String(Number(was.num) + 1)) moved.push(k);
  }
  const after = lines.join('\n');
  const lists = withoutRenumbered(known.lists, old, (k) => (moved.includes(where(k)) ? old[k] : lines[where(k)]));
  const added = withAdded({ ...known, lists }, base, after, where, line, moved);
  const other = old.flatMap((l, k) =>
    moved.includes(where(k)) || parseItem(l)?.num === parseItem(lines[where(k)])?.num ? [] : where(k)
  );
  return { ...edit, text: after, marks: withLinks(linesOf(after), added, other) };
}

/**
 * The numbers on the lines `given` were put in order by the app: each is up by one for
 * every item of the app's above it in its run (issue 2234).
 */
function withLinks(text: Lines, { adds, lists }: ListMarks, given: readonly number[]): ListMarks {
  const own = new Map(adds.filter((a) => !isErased(a)).map((a) => [lineIndexAt(text.starts, a.at.from), a]));
  const links = new Map<AddedItem, Span[]>();
  const plain = plainInList(text, adds);
  for (const line of given) {
    const at = parseItem(text.lines[line])?.num ? writtenSpan(text, line) : null;
    if (!at) continue;
    const depth = leadLen(text.lines[line]);
    for (let k = line - 1; k >= 0 && (inBlock(text.lines[k]) || plain.has(k)); k--) {
      const above = parseItem(text.lines[k]);
      if (!above || above.indent.length > depth) continue;
      if (above.indent.length < depth || above.num === null) break;
      const a = own.get(k);
      if (a && !a.moved.some((m) => sameSpan(m, at))) links.set(a, [...(links.get(a) ?? []), at]);
    }
  }
  return { lists, adds: adds.map((a) => ({ ...a, moved: [...a.moved, ...(links.get(a) ?? [])] })) };
}

/**
 * Who changed the box: `app` is an edit of its own, `insert` and `delete` are
 * the user's, `undo` is Ctrl+Z or its opposite.
 */
export type BoxChange = 'app' | 'insert' | 'delete' | 'undo';

/** The one span a change replaced. The caret says where, if text repeats. */
function changeAt(before: string, after: string, caret: number): { at: number; remove: number; insert: number } {
  const grown = after.length - before.length;
  const at = grown > 0 ? caret - grown : caret;
  const remove = Math.max(-grown, 0);
  const insert = Math.max(grown, 0);
  if (at >= 0 && before.slice(0, at) === after.slice(0, at) && before.slice(at + remove) === after.slice(at + insert)) {
    return { at, remove, insert };
  }
  const change = smallestChange(before, after);
  const found = { at: change.at, remove: change.remove, insert: change.insert.length };
  // Between lines that begin alike the same change can be read in several places
  // (`9. q` out of `9. q`, `9. u`): take the one that is whole lines, if one is.
  const [text, size] = grown > 0 ? [after, grown] : [before, -grown];
  if (Math.max(found.remove, found.insert) !== size) return found;
  for (let from = found.at; ; from--) {
    if (text[from] === '\n' || (text[from + size - 1] === '\n' && (from === 0 || text[from - 1] === '\n'))) {
      return { ...found, at: from };
    }
    if (from === 0 || text[from - 1] !== text[from + size - 1]) return found;
  }
}

/**
 * What is known of the markers after the box went from `before` to `after`, with
 * the caret now at `caret`. A number is forgotten, and so the user's, as soon as
 * he writes on it or it cannot be followed.
 */
export function marksAfter(
  marks: ListMarks,
  before: string,
  after: string,
  by: BoxChange,
  caret: number
): ListMarks {
  if (before === after) return marks;
  const now = linesOf(after);
  const old = before.split('\n');
  if (by === 'app' && old.length === now.lines.length) {
    const adds = followLines(marks.adds, before, after, (k) => k, new Set());
    const lists = withoutRenumbered(marks.lists, old, (k) => now.lines[k]);
    // at another depth it is in another run, also with the same number
    const given = now.lines.flatMap((l, k) => (startOf(l) === startOf(old[k]) ? [] : k));
    const from = new Set(given.map((k) => writtenSpan(now, k)?.from));
    const kept = adds.map((a) => ({ ...a, moved: a.moved.filter((m) => !from.has(m.from)) }));
    return withLinks(now, withLists(now, kept, lists, (k) => old[k] !== now.lines[k]), given);
  }
  const { adds, lists, first, last, rewritten, retyped } = followChange(marks, before, after, by, caret);
  // only words changed, as with nearly every key: no list did
  const words =
    adds.length === marks.adds.length && first === last && old.length === now.lines.length;
  if (words && startOf(old[first]) === startOf(now.lines[first])) return { adds, lists };
  if (by === 'delete') {
    const left = withLists(now, adds, lists, (k) => k >= first && k <= last, retyped);
    return withoutClosedLists(after, caret, left);
  }
  return withLists(now, adds, lists, (k) => k >= first && k <= last, true, rewritten);
}

/** What of a line decides whether it is in a list, and as what. */
function startOf(line: string): string {
  return ITEM.exec(line)?.[0] ?? String(inBlock(line));
}

interface Followed extends ListMarks {
  adds: AddedItem[];
  /** the lines of the new text that changed */
  first: number;
  last: number;
  /** he wrote a number over one of his own */
  rewritten: boolean;
  /** he took digits off one of his own */
  retyped: boolean;
}

/** The items and the lists after a change that was not one of whole lines. */
function followChange(
  marks: ListMarks,
  before: string,
  after: string,
  by: BoxChange,
  caret: number
): Followed {
  const old = linesOf(before);
  const now = linesOf(after);
  const { at, remove, insert } = changeAt(before, after, caret);
  const grown = insert - remove;
  const first = lineIndexAt(old.starts, at);
  const last = lineIndexAt(now.starts, at + insert);
  const oldLast = lineIndexAt(old.starts, at + remove);

  // the lists: line by line, and in the lines that changed marker by marker
  const ourLines = appLines(old, marks.adds);
  let retyped = false;
  const listOf = (k: number): List | null => {
    const s = writtenSpan(now, k);
    // a line with no marker keeps in mind that one of the user's was there
    if (!s) return k === first && !ourLines.has(first) ? marks.lists[first] : null;
    if (s.to <= at && sameSpan(writtenSpan(old, first), s)) return marks.lists[first];
    const was = { from: s.from - grown, to: s.to - grown };
    if (s.from >= at + insert && sameSpan(writtenSpan(old, oldLast), was)) return marks.lists[oldLast];
    // a marker he wrote is judged by the text
    if (by !== 'delete') return null;
    // he took digits off one, or made two of a list into one
    if (first === oldLast && !ourLines.has(first)) retyped = true;
    if (writtenSpan(old, oldLast)?.to === was.to) return marks.lists[oldLast];
    if (s.to <= at && writtenSpan(old, first)?.from === s.from) return marks.lists[first];
    if (oldLast > first && marks.lists[first] === marks.lists[oldLast]) return marks.lists[first];
    // or the words after a marker look like one
    retyped = false;
    return { chosen: true };
  };
  const changed = now.lines.slice(first, last + 1).map((_, n) => listOf(first + n));
  const lists = [...marks.lists.slice(0, first), ...changed, ...marks.lists.slice(oldLast + 1)];
  const carried = changed.some((l) => l !== null && l === marks.lists[first]);
  const rewritten = by !== 'delete' && !ourLines.has(first) && marks.lists[first]?.chosen === false && !carried;

  const follow = ({ from, to }: Span): Span => {
    if (to <= at) return { from, to };
    if (from >= at + remove) return { from: from + grown, to: to + grown };
    return { from: Math.min(from, at), to: to > at + remove ? to + grown : at };
  };
  const writtenAt = (from: number): Span | null => writtenSpan(now, lineIndexAt(now.starts, from));

  // a marker the user wrote takes the place of one he erased on that line
  const wrote = (item: AddedItem): boolean => {
    if (by === 'delete' || lineIndexAt(old.starts, item.at.from) !== first) return false;
    const marker = markerOf(now.lines[lineIndexAt(now.starts, follow(item.at).from)]);
    return marker !== null && marker !== markerOf(old.lines[first]);
  };
  const adds = settle(
    marks.adds.map((a) => {
      const to = isErased(a) ? { from: follow(a.at).from, to: follow(a.at).from } : follow(a.at);
      const k = lineIndexAt(old.starts, a.at.from);
      const list = by === 'delete' && marks.lists[k]?.chosen === false ? marks.lists[k] : null;
      const waits = by === 'delete' && isErased(a);
      // whole lines above it went, up to where it starts: its own is still there
      const stays = k === oldLast && at === old.starts[first] && at + remove === old.starts[k];
      const lineWent = old.lines.length > now.lines.length && k >= first && k <= oldLast && !stays;
      const gone = lineWent && to.from === to.to ? { list, now: true as const } : undefined;
      // Where he chose a number, a line that goes takes no number along that only
      // counted on from it. Those are the added ones that are newer.
      const newer = gone ? marks.adds.slice(marks.adds.indexOf(a) + 1) : [];
      const countedOn = new Set(newer.filter((b) => !isErased(b)).map((b) => b.at.from));
      const byChoice = (m: Span): boolean => {
        if (marks.lists[k]?.chosen) return true;
        const block = blockAround(old.lines, lineIndexAt(old.starts, m.from));
        const his = a.moved.some((n) => n.from < m.from && !countedOn.has(n.from));
        return !his && block !== null && marks.lists.slice(block.from, block.to + 1).some((l) => l?.chosen);
      };
      const moved = a.moved.flatMap((m) => {
        if (countedOn.has(m.from) && byChoice(m)) return [];
        const next = follow(m);
        const same = sameSpan(writtenAt(next.from), next);
        if (!same || after.slice(next.from, next.to) !== before.slice(m.from, m.to)) return [];
        const n = lineIndexAt(now.starts, next.from);
        const wasItem = parseItem(old.lines[lineIndexAt(old.starts, m.from)]) !== null;
        // `closeUp` sees to a list in order: what is no item of it now stays as it is,
        // also for one that was erased before, or it would change under his Backspace
        const closes = lists[n] === list ? list !== null : waits && lists[n]?.chosen === false;
        return closes && wasItem && !parseItem(now.lines[n]) ? [] : next;
      });
      if (isErased(a)) return { item: { ...a, at: to, moved, gone: a.gone ? { list: null } : gone }, known: !isSpent(a) && !wrote(a) };
      if (by === 'delete') return { item: { ...a, at: to, moved, gone }, known: true };
      const marker = writtenAt(to.from);
      const whole = marker !== null && after.slice(marker.from, marker.to) === a.marker;
      return { item: { ...a, at: marker ?? to, moved }, known: whole };
    })
  );
  return { adds, lists, first, last, rewritten, retyped };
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
 * their keys, and never for an IME composition or a held Enter. `marks` is what
 * `marksAfter` says of `text`.
 */
export function composerKeyEdit(
  text: string,
  start: number,
  end: number,
  k: ComposerKey,
  marks: ListMarks = marksOf(text)
): ComposerEdit | null {
  if (k.mod && !k.alt && !k.shift) {
    const key = k.key.toLowerCase();
    if (key === 'b') return toggleEmphasis(text, start, end, '**');
    if (key === 'i') return toggleEmphasis(text, start, end, '*');
    return null;
  }
  if (k.mod || k.alt) return null;
  if (k.key === 'Enter') {
    if (k.shift) return shiftEnterInList(text, start, end, marks);
    const edit = enterInList(text, start, end);
    return edit && afterEnter(marks, text, start, end, edit);
  }
  if (k.key === 'Tab') {
    const { lines, first } = lineSpan(text, start, end);
    if (!parseItem(lines[first]) || insideFence(lines, first)) return null;
    return k.shift ? outdent(text, start, end) : indent(text, start, end);
  }
  return null;
}

/**
 * After the user deleted something (a line, a selection, a character), put the
 * numbers around it right, or `null` when nothing needs to change.
 *
 * `before` is the box's text before the delete: the list there says what
 * number it started from, so deleting the first item of `1. 2. 3.` gives
 * `1. 2.`, while a list the user started at 5 still starts at 5. `was` is what
 * was known of it.
 *
 * A LIST THAT WAS IN ORDER CLOSES UP. IN ANY OTHER NO NUMBER CHANGES (issue
 * 2141): not in one whose numbers the user chose (`1. 4.`, two questions
 * skipped), and not where the delete joined two lists. There, and where the line
 * of an erased item is still there, an item the app had added only gives back
 * what it moved.
 */
export function renumberAfterDelete(
  before: string,
  text: string,
  caret: number,
  was: ListMarks = marksOf(before)
): ComposerEdit | null {
  const { adds, lists } = followChange(was, before, text, 'delete', caret);
  const parts = linesOf(text);
  const line = lineIndexAt(parts.starts, caret);
  // one of the app's that is being erased, key by key
  const erasing = adds.some(
    (a) =>
      lineIndexAt(parts.starts, a.at.from) === line &&
      (!parseItem(parts.lines[line]) || text.slice(a.at.from, a.at.to) !== a.marker)
  );
  const closed =
    erasing && was.lists.length === parts.lines.length
      ? null
      : closeUp(before, text, caret, was.lists, { adds, lists });
  const from = closed?.text ?? text;
  const back = giveBack(from, withoutClosedLists(from, closed?.start ?? caret, closed?.marks ?? { adds, lists }));
  if (!back) return closed;
  const at = mapPos(from.split('\n'), back.text.split('\n'), closed?.start ?? caret);
  return { text: back.text, start: at, end: at, marks: back.marks };
}

/**
 * What the list around the caret is, if there is one. `place` is a number alone on
 * its line there that the first item of the app's takes the place of.
 */
function blockToClose(
  text: Lines,
  caret: number,
  adds: readonly AddedItem[]
): { from: number; to: number; place: Item | null } | null {
  const { lines, starts } = text;
  const i = lineIndexAt(starts, caret);
  // An item of the app's under a number alone, erased key by key: the next of
  // the app's takes its place.
  const above = adds.find((a) => isErased(a) && a.gone && lineIndexAt(starts, a.at.from) === i);
  const place = above && !parseItem(lines[i]) && parseMarker(lines[i]) ? parseMarker(above.marker) : null;
  const next = place?.num && isOurs(adds, text, i + 1) ? parseItem(lines[i + 1]) : null;
  // it is the next one still, or was that and had its number moved back already
  const takesOver = next !== null && [place!.num, String(Number(place!.num) + 1)].includes(next.num);
  const block = blockAround(lines, takesOver ? i + 1 : i);
  // indented, the number alone is in the block of what is above it: not the first there
  return block && { ...block, place: takesOver && block.from === i + 1 ? place : null };
}

/**
 * A list that may be put in order was, by `closeUp`: an item whose line is gone
 * from it has nothing there to give back. Behind a plain line nothing was.
 */
function withoutClosedLists(text: string, caret: number, marks: ListMarks): ListMarks {
  const parts = linesOf(text);
  const block = blockToClose(parts, caret, marks.adds);
  const closed = block && oneList(parts, marks, block.from, block.to) ? block : null;
  const closes = (k: number, list: List): boolean =>
    closed !== null && k >= closed.from && k <= closed.to && marks.lists[k] === list;
  const adds = marks.adds.map((a) => {
    const list = a.gone?.list;
    return list ? { ...a, moved: a.moved.filter((m) => !closes(lineIndexAt(parts.starts, m.from), list)) } : a;
  });
  return { ...marks, adds };
}

const numberOf = (line: string): number => Number(parseItem(line)?.num ?? 0);

/**
 * A number that closed up by `down(line)` over items of the app's has that much
 * less to give back: first for those that went just now, then for the newest. What
 * closed up over the user's own takes nothing off it.
 */
function withoutClosed(
  adds: readonly AddedItem[],
  starts: number[],
  down: (k: number) => number
): AddedItem[] {
  const used = new Map<number, number>();
  const gone = (at: Span): number => adds.filter((a) => a.gone?.now && a.moved.some((m) => sameSpan(m, at))).length;
  const left = (a: AddedItem): AddedItem => {
    const moved = a.moved.filter((m) => {
      const k = lineIndexAt(starts, m.from);
      const n = used.get(k) ?? 0;
      if (down(k) >= 0 && n >= Math.min(down(k), gone(m))) return true;
      used.set(k, n + 1);
      return false;
    });
    return { ...a, moved };
  };
  const out = [...adds];
  for (const free of [true, false]) {
    for (let j = out.length - 1; j >= 0; j--) if (!!out[j].gone?.now === free) out[j] = left(out[j]);
  }
  return out;
}

/** Put the list around the caret in order, if it is one and may be. */
function closeUp(
  before: string,
  text: string,
  caret: number,
  oldLists: readonly (List | null)[],
  { adds, lists }: ListMarks
): ComposerEdit | null {
  const { lines, starts } = linesOf(text);
  const i = lineIndexAt(starts, caret);
  if (insideFence(lines, i)) return null;
  const block = blockToClose({ lines, starts }, caret, adds);
  if (!block) return null;
  const list = oneList({ lines, starts }, { adds, lists }, block.from, block.to);
  if (!list) return null;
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
        // the number of another list says nothing about this one
        const head = itemLines(lines, block.from, block.to).find((n) => parseItem(lines[n])!.num !== null);
        if (head !== undefined && oldLists[k] === lists[head]) topStart = Number(item.num);
        break;
      }
    }
  }
  if (block.place) topStart = Number(block.place.num);
  const were = [...lines];
  // The app's items under a number alone close up by themselves. The list the
  // user has below them starts where it did, less what they had moved it.
  const items = itemLines(lines, block.from, block.to);
  const own = items.find((k) => lists[k] === list)!;
  if (own > items[0]) {
    renumberBlock(lines, block.from, own - 1, topStart);
    for (const m of adds.flatMap((a) => (a.gone?.now ? a.moved : []))) {
      const k = lineIndexAt(starts, m.from);
      if (k >= own && k <= block.to && parseItem(lines[k])?.num) lines[k] = oneLess(lines[k]);
    }
    const first = oldBlock ? itemLines(old, oldBlock.from, oldBlock.to).find((k) => oldLists[k] === list) : undefined;
    const went = first !== undefined && wordsOf(old[first]) !== wordsOf(lines[own]);
    renumberBlock(lines, own, block.to, went ? numberOf(old[first]) || undefined : undefined);
  } else {
    renumberBlock(lines, block.from, block.to, topStart);
  }
  if (lines.every((l, k) => l === were[k])) return null;
  const changed = new Set(lines.flatMap((l, k) => (l === were[k] ? [] : [k])));
  const at = mapPos(were, lines, caret);
  const after = lines.join('\n');
  const left = withoutClosed(adds, starts, (k) => numberOf(were[k]) - numberOf(lines[k]));
  const followed = followLines(left, text, after, (k) => k, changed);
  const marks = withLists(linesOf(after), followed, lists, (k) => changed.has(k), false);
  return { text: after, start: at, end: at, marks };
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

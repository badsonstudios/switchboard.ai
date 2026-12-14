// A long paste folds into a short chip (issue 1661).
//
// THE PROBLEM. A 3,000-line log pasted into the prompt box took the box over:
// the words typed around it scrolled out of sight, and the sent turn in the
// conversation was the same wall of text. P3 (calm) and P5 (what you typed
// stays in view).
//
// THE RULE, AND WHAT IT MUST NEVER CHANGE. This is DISPLAY ONLY (P7). The CLI
// receives exactly the prompt it would have received with no folding, byte for
// byte, each paste in its place among the typed words. Everything below is
// built around that one sentence:
//
//   - The prompt box stays a plain `<textarea>`. The paste goes into it as a
//     short TOKEN (`[Pasted text #1 · 240 lines]`) and the full text is kept
//     beside the draft, keyed by the token. A token is ordinary text in the
//     box, so the box sizes, wraps and scales with the conversation text size
//     exactly as it does for anything typed.
//   - At Enter, `expandPastes` swaps every token back for its text BEFORE any
//     other step looks at the prompt (normalising, `@` mentions, forwarded
//     messages, the too-long check of issue 499). So every later step sees the
//     string an unfolded box would have held.
//   - A paste is stored as the TEXTAREA would have stored it: a textarea turns
//     CRLF and a lone CR into LF (HTML's value normalisation). Without that, a
//     Windows clipboard would send CRLF folded and LF unfolded.
//
// THE SENT TURN. The conversation only ever has the full text: after a window
// reload, or a conversation resumed from its transcript, there is no token
// anywhere. So at send the app records a FINGERPRINT of each folded paste (its
// first characters, its length, a hash), and the prompt pill looks for those
// in the prompt's text (`findPastes`). A fingerprint is a few dozen bytes; the
// paste itself is never stored twice. A prompt nobody folded here has no
// fingerprint and renders as it always has.
//
// Pure, apart from the fingerprint store at the bottom, so the whole model is
// a unit test.

import { uiGet, uiSet } from './ui-state';

/** One folded paste in the prompt box. */
export interface FoldedPaste {
  /** per-draft number, shown in the token so two pastes can be told apart */
  id: number;
  /**
   * The exact text in the box that stands for this paste. Stored, not rebuilt,
   * because the label is translated: a language switch between the paste and
   * the send must not turn a token into words that no longer match.
   */
  token: string;
  /** the full text, normalised the way a textarea normalises a paste */
  text: string;
}

/**
 * About one line of prose at a normal session width: the same 100 the prompt
 * pill's own fold uses (`ONE_LINE_CHARS`, issue 717). A paste folds at N lines
 * OR at N of these, so one enormous line (minified code, a JSON blob) folds
 * too: it is just as much text, and it has no line breaks to count.
 */
export const PASTE_LINE_CHARS = 100;

/** A textarea's value normalisation: CRLF and a lone CR both become LF. */
export function normalisePaste(raw: string): string {
  return raw.replace(/\r\n?/g, '\n');
}

/**
 * How many lines a paste is, as the chip says it. Trailing line breaks are not
 * lines (a file copied whole ends with one), and nothing at all is zero.
 */
export function pasteLines(text: string): number {
  const t = text.replace(/\n+$/, '');
  if (t === '') return 0;
  let n = 1;
  for (let i = 0; i < t.length; i += 1) if (t.charCodeAt(i) === 10) n += 1;
  return n;
}

/**
 * Does this paste fold? `threshold` is the setting: a line count, or 0 for
 * "never fold". At or over it in lines, or in characters (`PASTE_LINE_CHARS`
 * per line).
 */
export function shouldFold(text: string, threshold: number): boolean {
  if (!(threshold > 0)) return false;
  return pasteLines(text) >= threshold || text.length >= threshold * PASTE_LINE_CHARS;
}

/** The next free paste number in a draft: one past the highest in use. */
export function nextPasteId(pastes: readonly FoldedPaste[]): number {
  let max = 0;
  for (const p of pastes) if (p.id > max) max = p.id;
  return max + 1;
}

/** One token's place in the box. */
export interface TokenSpan {
  start: number;
  end: number;
  paste: FoldedPaste;
}

/**
 * Every token in `draft`, left to right, never overlapping.
 *
 * ONE SCAN, not a replace per paste: a paste's own text can contain another
 * token's words (someone pasting a draft of this very app), and replacing one
 * token at a time would expand inside text that was already expanded.
 */
export function tokenSpans(draft: string, pastes: readonly FoldedPaste[]): TokenSpan[] {
  const out: TokenSpan[] = [];
  const live = pastes.filter((p) => p.token !== '');
  if (live.length === 0) return out;
  let at = 0;
  for (;;) {
    let best: TokenSpan | null = null;
    for (const p of live) {
      const i = draft.indexOf(p.token, at);
      if (i < 0) continue;
      // earliest wins; at the same place, the longer token (one may prefix another)
      if (!best || i < best.start || (i === best.start && p.token.length > best.end - best.start)) {
        best = { start: i, end: i + p.token.length, paste: p };
      }
    }
    if (!best) return out;
    out.push(best);
    at = best.end;
  }
}

/**
 * The draft as the CLI must receive it: every token replaced by its full text.
 * What is not a whole token (a typed bracket, a token someone broke) stays as
 * the words it is.
 */
export function expandPastes(draft: string, pastes: readonly FoldedPaste[]): string {
  const spans = tokenSpans(draft, pastes);
  if (spans.length === 0) return draft;
  let out = '';
  let at = 0;
  for (const s of spans) {
    out += draft.slice(at, s.start) + s.paste.text;
    at = s.end;
  }
  return out + draft.slice(at);
}

/** The pastes whose token is still in the draft, in the order they appear. */
export function livePastes(draft: string, pastes: readonly FoldedPaste[]): FoldedPaste[] {
  const seen = new Set<number>();
  const out: FoldedPaste[] = [];
  for (const s of tokenSpans(draft, pastes)) {
    if (seen.has(s.paste.id)) continue;
    seen.add(s.paste.id);
    out.push(s.paste);
  }
  return out;
}

/** The token a caret or a range touches, if any. Inside means strictly inside. */
export function spanInside(spans: readonly TokenSpan[], pos: number): TokenSpan | null {
  for (const s of spans) if (pos > s.start && pos < s.end) return s;
  return null;
}

/**
 * The whole token Backspace (`back`) or Delete would cut into from a collapsed
 * caret at `pos`, or null. Backspace at a token's end, Delete at its start, or
 * either from inside it.
 */
export function tokenToDelete(
  spans: readonly TokenSpan[],
  pos: number,
  back: boolean
): TokenSpan | null {
  for (const s of spans) {
    if (pos > s.start && pos < s.end) return s;
    if (back && pos === s.end) return s;
    if (!back && pos === s.start) return s;
  }
  return null;
}

/**
 * An edit that cut INTO a token, made whole (the token is one piece).
 *
 * `prev` is the box before the change, `next` after it, `caret` where the
 * caret landed. The change is worked out as one replaced stretch, ANCHORED ON
 * THE CARET: the inserted text ends at the caret, so the common end is found
 * first and may not pass it, and the common start may not pass the common
 * end. (Found the other way round, a `[` typed just before a token matches the
 * token's own `[` and the edit reads as a cut into it.) If the removed stretch
 * covers part of a token, the removal is widened to the whole token; if text
 * was put strictly inside a token with nothing removed, it moves to just after
 * it.
 *
 * Only for edits the PERSON made. The box's own edits (a folded paste going
 * in, Expand, Remove) know exactly what they replace and never come here: a
 * paste whose text starts with `[` would otherwise share a character with the
 * token it replaces, and no diff can tell which `[` is which.
 *
 * Null when nothing needs fixing, which is every ordinary keystroke.
 */
export function snapEdit(
  prev: string,
  next: string,
  caret: number,
  pastes: readonly FoldedPaste[]
): { value: string; caret: number } | null {
  if (prev === next) return null;
  const spans = tokenSpans(prev, pastes);
  if (spans.length === 0) return null;
  const at = Math.max(0, Math.min(caret, next.length));
  // the common END first: the inserted text ends at the caret
  const maxTail = Math.min(prev.length, next.length - at);
  let tail = 0;
  while (
    tail < maxTail &&
    prev.charCodeAt(prev.length - 1 - tail) === next.charCodeAt(next.length - 1 - tail)
  ) {
    tail += 1;
  }
  // then the common start, which may not run into the common end
  const maxHead = Math.min(prev.length, next.length) - tail;
  let head = 0;
  while (head < maxHead && prev.charCodeAt(head) === next.charCodeAt(head)) head += 1;
  const remFrom = head;
  const remTo = prev.length - tail;
  const inserted = next.slice(head, next.length - tail);
  if (remFrom === remTo) {
    // a pure insertion: only one landing strictly inside a token is wrong
    const inside = spanInside(spans, remFrom);
    if (!inside) return null;
    const value = prev.slice(0, inside.end) + inserted + prev.slice(inside.end);
    return { value, caret: inside.end + inserted.length };
  }
  let from = remFrom;
  let to = remTo;
  for (const s of spans) {
    const overlaps = s.start < to && s.end > from;
    if (!overlaps) continue;
    if (s.start < from) from = s.start;
    if (s.end > to) to = s.end;
  }
  if (from === remFrom && to === remTo) return null;
  return { value: prev.slice(0, from) + inserted + prev.slice(to), caret: from + inserted.length };
}

// ── THE SENT TURN ────────────────────────────────────────────────────────────

/** A folded paste, recognisable later from the full text alone. */
export interface PasteMark {
  /** the paste's first few characters: where to look */
  head: string;
  /** its length, trailing line breaks left off (see `markOf`) */
  len: number;
  /** a hash of its last few characters: a cheap check before the full one */
  end: string;
  /** a hash of all of it: whether what was found is really it */
  hash: string;
  /** its line count, for the chip */
  lines: number;
}

/**
 * How much of a paste's start is kept, in plain text, to find it by. SHORT ON
 * PURPOSE: the fingerprints outlive the draft in the workspace file, and a
 * pasted `.env` or a log with a secret in its first line should not leave
 * that line on disk. The length and two hashes do the real matching.
 */
const HEAD_CHARS = 16;
/** the stretch at the end hashed into `end` */
const END_CHARS = 16;

/**
 * A 53-bit string hash (cyrb53, public domain). Not a security boundary: it
 * only has to tell one paste from another in one person's prompts, and the
 * first characters and the exact length must match before it is even asked.
 */
export function hashText(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * The fingerprint of one paste.
 *
 * TRAILING LINE BREAKS ARE LEFT OFF, because the send trims the end of the
 * whole prompt: a paste that is the last thing in the box loses its final
 * newline on the way out, and must still be found.
 */
export function markOf(text: string): PasteMark {
  const t = text.replace(/\n+$/, '');
  return {
    head: t.slice(0, HEAD_CHARS),
    len: t.length,
    end: hashText(t.slice(-END_CHARS)),
    hash: hashText(t),
    lines: pasteLines(t),
  };
}

/** A recognised paste in a sent prompt's text. */
export interface PasteRange {
  start: number;
  end: number;
  lines: number;
}

/**
 * Where the recorded pastes are in `text`, left to right, never overlapping.
 * A mark found twice (the same log pasted twice) is two ranges.
 */
export function findPastes(text: string, marks: readonly PasteMark[]): PasteRange[] {
  const found: PasteRange[] = [];
  for (const m of marks) {
    if (m.len === 0 || m.head === '' || m.len > text.length) continue;
    let from = 0;
    for (;;) {
      const i = text.indexOf(m.head, from);
      if (i < 0 || i + m.len > text.length) break;
      // the end first: a log whose lines all start alike puts the head
      // everywhere, and hashing the whole length at every one is quadratic
      const endAt = i + m.len;
      if (
        hashText(text.slice(Math.max(i, endAt - END_CHARS), endAt)) === m.end &&
        hashText(text.slice(i, endAt)) === m.hash
      ) {
        found.push({ start: i, end: i + m.len, lines: m.lines });
        from = i + m.len;
      } else {
        from = i + 1;
      }
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: PasteRange[] = [];
  for (const r of found) {
    const last = out[out.length - 1];
    if (last && r.start < last.end) continue;
    out.push(r);
  }
  return out;
}

/** A sent prompt cut into what was typed and what was pasted. */
export type PromptPart =
  | { kind: 'text'; text: string; at: number }
  | { kind: 'paste'; text: string; lines: number; at: number };

/** `at` is where each part starts in `text`: a stable key for it. */
export function promptParts(text: string, ranges: readonly PasteRange[]): PromptPart[] {
  const out: PromptPart[] = [];
  let at = 0;
  for (const r of ranges) {
    if (r.start > at) out.push({ kind: 'text', text: text.slice(at, r.start), at });
    out.push({ kind: 'paste', text: text.slice(r.start, r.end), lines: r.lines, at: r.start });
    at = r.end;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at), at });
  return out;
}

/**
 * A recalled prompt (prompt history's "Use again") folded the way it was sent:
 * each recognised paste becomes a token again, numbered from `firstId`.
 * `tokenFor` writes the token's words (they are translated).
 */
export function refold(
  text: string,
  marks: readonly PasteMark[],
  firstId: number,
  tokenFor: (id: number, lines: number) => string
): { draft: string; pastes: FoldedPaste[] } {
  const ranges = findPastes(text, marks);
  if (ranges.length === 0) return { draft: text, pastes: [] };
  const pastes: FoldedPaste[] = [];
  let draft = '';
  let at = 0;
  let id = firstId;
  for (const r of ranges) {
    const token = tokenFor(id, r.lines);
    pastes.push({ id, token, text: text.slice(r.start, r.end) });
    draft += text.slice(at, r.start) + token;
    at = r.end;
    id += 1;
  }
  return { draft: draft + text.slice(at), pastes };
}

// ── THE FINGERPRINT STORE ───────────────────────────────────────────────────
//
// In the workspace `ui` blob, like every other renderer preference: it
// survives a reload and a restart, and a popout (a second document in the same
// renderer) reads the same copy. Workspace-wide, not per card: a conversation
// resumed into a new card must still find its pastes.

/** The ui-blob key. Named, because a key is a contract on disk. */
export const PASTE_MARKS_KEY = 'pasteFoldMarks';

/**
 * How many fingerprints are kept, newest last. Each is under a hundred bytes;
 * past this the oldest go, and a very old prompt simply shows unfolded.
 */
export const MAX_PASTE_MARKS = 300;

function isMark(v: unknown): v is PasteMark {
  const m = v as PasteMark;
  return (
    !!m &&
    typeof m === 'object' &&
    typeof m.head === 'string' &&
    typeof m.end === 'string' &&
    typeof m.hash === 'string' &&
    typeof m.len === 'number' &&
    typeof m.lines === 'number'
  );
}

let cachedRaw: unknown = undefined;
let cached: PasteMark[] = [];

/**
 * Every recorded fingerprint. Tolerant of a hand-edited blob.
 *
 * THE SAME ARRAY until the blob's value changes: this is a
 * `useSyncExternalStore` snapshot, and a fresh array per read (an absent key
 * read with a `[]` fallback would be one) re-renders the pill for ever.
 */
export function getPasteMarks(): PasteMark[] {
  const raw = uiGet<unknown>(PASTE_MARKS_KEY, undefined);
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  cached = Array.isArray(raw) ? raw.filter(isMark) : [];
  return cached;
}

const listeners = new Set<() => void>();

/** Remember these pastes, so their sent turn can fold them. */
export function recordPastes(texts: readonly string[]): void {
  if (texts.length === 0) return;
  const add = texts.map(markOf).filter((m) => m.len > 0);
  if (add.length === 0) return;
  const key = (m: PasteMark): string => `${m.hash}:${m.len}`;
  const fresh = new Set(add.map(key));
  const kept = getPasteMarks().filter((m) => !fresh.has(key(m)));
  const next = [...kept, ...add].slice(-MAX_PASTE_MARKS);
  uiSet(PASTE_MARKS_KEY, next);
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      /* fail-open: a bad subscriber costs its own update */
    }
  }
}

/** For `useSyncExternalStore`. */
export function subscribePasteMarks(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// What ripgrep prints with `--json`, one message to a line, turned into hits
// (issue 2094, §5.37). Measured on 15.0.0; `spike/findings/2094-ripgrep-contract.md`.
//
// OFFSETS ARE BYTES of the line as ripgrep holds it: UTF-8, also for a UTF-16 file,
// which it converts, and without a byte order mark. The editor counts characters,
// so every offset is converted here and none leaves this file as it came.
import { MAX_HIT_CHARS, type FileSearchHit } from '../../../shared/ipc/file-search';
import { decodeLegacy, detectLegacyEncoding } from '../text-encoding';

/**
 * How much of one message is read: the line, and then a list of every match in it.
 * A line of `a`s is forty times as long in the list as in the file, so the list is
 * cut (`withFewMatches`) and only a line longer than this is given up.
 */
const MAX_MESSAGE_BYTES = 1024 * 1024;
/** More matches in one line than the part of it that is shown has room for. */
const MATCHES_BYTES = 64 * 1024;
/** Enough of a line to tell which old encoding it is in. */
const ENCODING_SAMPLE = 16 * 1024;
/**
 * How much of a line is kept in front of its first match, when that is far in. The
 * column shows about thirty characters, and the match is what the row is for.
 */
const LEAD_CHARS = 14;
const FAR_IN = 20;
const NEWLINE = 10;

/** ripgrep's way of sending text: as it is, or base64 when it is not UTF-8. */
type Sent = { readonly text?: string; readonly bytes?: string };

interface MatchMessage {
  readonly line_number: number | null;
  readonly lines: Sent;
  readonly submatches: ReadonlyArray<{ readonly start: number; readonly end: number }>;
}

/** Cuts a stream into lines. Of one that will not end, only the start is kept. */
export class LineSplitter {
  private parts: Buffer[] = [];
  private held = 0;
  private skipping = false;

  constructor(
    private readonly onLine: (line: Buffer, whole: boolean) => void,
    private readonly max = MAX_MESSAGE_BYTES
  ) {}

  push(chunk: Buffer): void {
    let from = 0;
    for (;;) {
      const end = chunk.indexOf(NEWLINE, from);
      const piece = chunk.subarray(from, end === -1 ? undefined : end);
      if (!this.skipping && piece.length > 0) {
        this.skipping = this.held + piece.length > this.max;
        const kept = this.skipping ? piece.subarray(0, this.max - this.held) : piece;
        this.parts.push(kept);
        this.held += kept.length;
        // at once, not when the rest has gone by
        if (this.skipping) this.give(false);
      }
      if (end === -1) return;
      if (!this.skipping && this.held > 0) this.give(true);
      this.skipping = false;
      from = end + 1;
    }
  }

  private give(whole: boolean): void {
    const line = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts, this.held);
    this.parts = [];
    this.held = 0;
    this.onLine(line, whole);
  }
}

/**
 * A match message with only the first matches in its list, or null when the start
 * of one does not reach that far. The quotes in these marks are not escaped, so
 * they are the message's own and never the text of a line.
 */
export function withFewMatches(message: Buffer, whole: boolean): Buffer | null {
  const list = message.indexOf(',"submatches":[');
  if (list === -1) return whole ? message : null;
  if (whole && message.length - list <= MATCHES_BYTES) return message;
  const NEXT = '},{"match":{';
  let cut = message.lastIndexOf(NEXT, list + MATCHES_BYTES);
  if (cut <= list) cut = message.indexOf(NEXT, list);
  if (cut === -1) return whole ? message : null;
  return Buffer.concat([message.subarray(0, cut), Buffer.from('}]}}')]);
}

type LegacyEncoding = ReturnType<typeof detectLegacyEncoding>;
/** The viewer's own guess, made on one line. */
const guess = (line: Buffer): LegacyEncoding => detectLegacyEncoding(line.subarray(0, ENCODING_SAMPLE));

/** Not in the middle of a character that takes two. */
function wholeCharacter(text: string, at: number): number {
  const code = text.charCodeAt(at);
  return at > 0 && at < text.length && code >= 0xdc00 && code <= 0xdfff ? at - 1 : at;
}

/** One matching line as the view shows it, or null when the message has no line in it. */
export function hitOf(
  m: MatchMessage,
  encodingOf: (line: Buffer) => LegacyEncoding = guess
): FileSearchHit | null {
  if (m.line_number === null || m.submatches.length === 0) return null;
  let bytes: Buffer;
  let decode: (part: Buffer) => string;
  if (m.lines.text !== undefined) {
    bytes = Buffer.from(m.lines.text, 'utf8');
    decode = (part) => part.toString('utf8');
  } else if (m.lines.bytes !== undefined) {
    bytes = Buffer.from(m.lines.bytes, 'base64');
    const encoding = encodingOf(bytes);
    decode = (part) => (encoding === 'utf-8' ? part.toString('utf8') : decodeLegacy(part, encoding));
  } else return null;
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] === 10 || bytes[end - 1] === 13)) end -= 1;
  const line = decode(bytes.subarray(0, end));

  // each offset from the one before it, so a line with many matches is read once
  let doneBytes = 0;
  let doneChars = 0;
  const charAt = (offset: number): number => {
    const to = Math.min(offset, end);
    if (to > doneBytes) {
      doneChars += decode(bytes.subarray(doneBytes, to)).length;
      doneBytes = to;
    }
    return doneChars;
  };

  const first = charAt(m.submatches[0].start);
  const indent = Math.min(first, line.length - line.trimStart().length);
  let from = indent;
  if (first - indent > FAR_IN) from = wholeCharacter(line, first - LEAD_CHARS);
  const to = wholeCharacter(line, Math.min(line.length, from + MAX_HIT_CHARS));
  const ranges: Array<readonly [number, number]> = [];
  for (const [i, s] of m.submatches.entries()) {
    const start = i === 0 ? first : charAt(s.start);
    if (start >= to) break;
    const stop = Math.min(charAt(s.end), to);
    // a match of no width (`^`, `x*`) is a place and not a stretch to colour
    if (stop > start) ranges.push([start - from, stop - from]);
  }
  return {
    line: m.line_number,
    column: first + 1,
    text: line.slice(from, to),
    at: first - from,
    ranges,
    cutBefore: from > indent,
    cutAfter: to < line.length,
  };
}

/** Reads the whole stream, one file after another. */
export class RgReader {
  /** the file whose matches are arriving; null while they are not wanted */
  private file: string | null = null;
  /** what that file is in, once a line of it was not UTF-8. One file, one guess. */
  private encoding: LegacyEncoding | null = null;
  private readonly lines: LineSplitter;
  /** it said it is finished: whatever went wrong was one file and not the search */
  finished = false;

  constructor(
    private readonly on: {
      /** is this file one to show? */
      wants(path: string): boolean;
      hit(path: string, hit: FileSearchHit): void;
      tooLong(): void;
      /** the file whose hits came was not read to its end */
      unread(): void;
    }
  ) {
    this.lines = new LineSplitter((line, whole) => this.message(line, whole));
  }

  push(chunk: Buffer): void {
    this.lines.push(chunk);
  }

  private message(line: Buffer, whole: boolean): void {
    let text: Buffer | null = line;
    if (line.toString('latin1', 0, 15) === '{"type":"match"') {
      // not parsed at all: a file nobody asked for can have thousands of matches
      if (this.file === null) return;
      text = withFewMatches(line, whole);
      if (text === null) {
        this.on.tooLong();
        return;
      }
    }
    let m: { type?: string; data?: unknown };
    try {
      m = JSON.parse(text.toString('utf8')) as typeof m;
    } catch {
      return;
    }
    if (m.type === 'begin') {
      const name = (m.data as { path?: Sent }).path?.text;
      // a name that is not text cannot be asked for again, so it cannot be opened
      this.file = name !== undefined && this.on.wants(name) ? name : null;
      this.encoding = null;
    } else if (m.type === 'end') {
      // a zero byte far into it: ripgrep takes the rest for something that is not text
      if (this.file !== null && ((m.data as { binary_offset?: number | null }).binary_offset ?? null) !== null) this.on.unread();
      this.file = null;
    } else if (m.type === 'summary') this.finished = true;
    else if (m.type === 'match' && this.file !== null) {
      const hit = hitOf(m.data as MatchMessage, (bytes) => (this.encoding ??= guess(bytes)));
      if (hit) this.on.hit(this.file, hit);
    }
  }
}

/**
 * Does this pattern ask for a line break? Then it can match nothing. ripgrep's own
 * engine says so, but `--engine=auto` goes on to PCRE2, which takes the pattern and
 * finds nothing. In brackets (`[^\n]`) it is about the characters of one line.
 */
export function wantsLineBreak(pattern: string): boolean {
  let set = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '\\') {
      i += 1;
      if (!set && pattern[i] === 'n') return true;
    } else if (set) set = c !== ']';
    else if (c === '[') {
      set = true;
      // a bracket that comes first in the brackets is one of the characters
      if (pattern[i + 1] === '^') i += 1;
      if (pattern[i + 1] === ']') i += 1;
    }
  }
  return false;
}

/** The reason in what ripgrep says about a pattern it cannot use, or null when it is not about one. */
export function patternProblem(stderr: string): string | null {
  // both engines were asked, and PCRE2 knows everything the other one does and more
  const pcre = /PCRE2: error compiling pattern at offset \d+: (.+)/.exec(stderr);
  if (pcre) return pcre[1].trim();
  if (!/regex|pattern|look-around|literal/i.test(stderr)) return null;
  const said = /^error: (.+)$/m.exec(stderr) ?? /^rg: (.+)$/m.exec(stderr);
  return said ? said[1].trim() : stderr.trim().split('\n')[0];
}

// ripgrep's messages into hits (issue 2094). The real program is in
// `file-search.test.ts`; here are the shapes it is hard to make it produce.
import { describe, expect, it } from 'vitest';
import { MAX_HIT_CHARS } from '../../../shared/ipc/file-search';
import { hitOf, LineSplitter, patternProblem, RgReader, wantsLineBreak, withFewMatches } from './rg-output';

const bytesOf = (s: string): number => Buffer.byteLength(s, 'utf8');
/** a match message for every place `needle` is in `line` */
function message(line: string, needle: string, no = 1) {
  const submatches: Array<{ start: number; end: number }> = [];
  for (let i = line.indexOf(needle); i !== -1; i = line.indexOf(needle, i + needle.length)) {
    submatches.push({ start: bytesOf(line.slice(0, i)), end: bytesOf(line.slice(0, i + needle.length)) });
  }
  return { line_number: no, lines: { text: line }, submatches };
}
const marked = (hit: ReturnType<typeof hitOf>): string[] => (hit?.ranges ?? []).map(([a, b]) => hit!.text.slice(a, b));

describe('hitOf', () => {
  it('counts characters, not bytes', () => {
    const smile = String.fromCodePoint(0x1f600);
    const hit = hitOf(message(`h${String.fromCharCode(0xe9)}llo ${smile} needle and needle\r\n`, 'needle'));
    // the smile is two characters to the editor, and four bytes to ripgrep
    expect(hit).toMatchObject({ line: 1, column: 10, cutBefore: false, cutAfter: false });
    expect(marked(hit)).toEqual(['needle', 'needle']);
    expect(hit?.text.endsWith('needle')).toBe(true);
  });

  it('leaves the indent out of the text and in the column', () => {
    const hit = hitOf(message('\t\t  needle\n', 'needle'));
    expect(hit).toMatchObject({ column: 5, text: 'needle', at: 0, cutBefore: false });
  });

  it('shows a long line around its first match, and never half a character', () => {
    const smiles = String.fromCodePoint(0x1f600).repeat(400);
    const hit = hitOf(message(`${smiles}needle${smiles}\n`, 'needle'))!;
    expect(hit.column).toBe(801);
    expect(hit.text.slice(hit.at, hit.at + 6)).toBe('needle');
    expect(hit.text.length).toBeLessThanOrEqual(MAX_HIT_CHARS);
    expect([hit.cutBefore, hit.cutAfter]).toEqual([true, true]);
    expect([...hit.text].every((c) => c.length === 2 || c.charCodeAt(0) < 0xd800)).toBe(true);
  });

  it('cuts the front of a line when the match would be off the side of the column', () => {
    const near = hitOf(message(`${'x'.repeat(19)} needle`, 'needle'))!;
    expect(near).toMatchObject({ at: 20, cutBefore: false });
    const far = hitOf(message(`${'x'.repeat(60)} needle and more`, 'needle'))!;
    expect(far).toMatchObject({ column: 62, cutBefore: true, cutAfter: false });
    expect(far.at).toBeLessThan(20);
    expect(marked(far)).toEqual(['needle']);
  });

  it('a match longer than what is shown stops where the text does', () => {
    const hit = hitOf(message('x'.repeat(5000), 'x'.repeat(5000)))!;
    expect(hit.ranges).toEqual([[0, MAX_HIT_CHARS]]);
  });

  it('a match of no width is a place with nothing to colour', () => {
    const hit = hitOf({ line_number: 3, lines: { text: 'abc\n' }, submatches: [{ start: 1, end: 1 }, { start: 2, end: 2 }] });
    expect(hit).toMatchObject({ line: 3, column: 2, at: 1, ranges: [] });
  });

  it('reads a line that is not UTF-8 the way the viewer would', () => {
    const raw = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65, 0x0a]);
    const hit = hitOf({ line_number: 1, lines: { bytes: raw.toString('base64') }, submatches: [{ start: 5, end: 11 }] });
    expect(hit?.text).toBe(`caf${String.fromCharCode(0xe9)} needle`);
    expect(hit?.column).toBe(6);
    expect(marked(hit)).toEqual(['needle']);
  });
});

describe('LineSplitter', () => {
  it('puts lines together however the pieces are cut', () => {
    const text = 'one\ntwo three\n\nfour\n';
    for (let size = 1; size <= text.length; size += 1) {
      const out: string[] = [];
      const lines = new LineSplitter((l, whole) => out.push(`${l.toString()}${whole ? '' : '!'}`));
      for (let i = 0; i < text.length; i += size) lines.push(Buffer.from(text.slice(i, i + size)));
      expect(out).toEqual(['one', 'two three', 'four']);
    }
  });

  it('keeps the start of a line that does not end, once and at once, and reads the next', () => {
    const out: string[] = [];
    const lines = new LineSplitter((l, whole) => out.push(`${l.toString()}${whole ? '' : '!'}`), 10);
    lines.push(Buffer.from('ok\n'));
    lines.push(Buffer.from('12345678'));
    expect(out).toEqual(['ok']);
    lines.push(Buffer.from('9abcdef'));
    expect(out).toEqual(['ok', '123456789a!']);
    for (const piece of ['x'.repeat(80), 'x\nfine\n', 'y'.repeat(11), '\n1234567890\n']) lines.push(Buffer.from(piece));
    expect(out).toEqual(['ok', '123456789a!', 'fine', `${'y'.repeat(10)}!`, '1234567890']);
  });
});

describe('withFewMatches', () => {
  const json = (line: string, needle: string): Buffer =>
    Buffer.from(JSON.stringify({ type: 'match', data: { path: { text: 'a' }, ...withMatched(message(line, needle)) } }));
  /** in ripgrep's own order, with what matched first */
  const withMatched = (m: ReturnType<typeof message>) => ({
    lines: m.lines,
    line_number: m.line_number,
    absolute_offset: 0,
    submatches: m.submatches.map((s) => ({ match: { text: 'x' }, ...s })),
  });
  const read = (b: Buffer | null) => JSON.parse(b!.toString()) as { data: ReturnType<typeof message> };

  it('cuts the list and nothing else, also when the end of the message is missing', () => {
    // a line that tries to look like the message around it
    const line = `"submatches":[ },{"match":{ ${'x'.repeat(20_000)}\n`;
    const all = json(line, 'x');
    expect(all.length).toBeGreaterThan(900_000);
    for (const [bytes, whole] of [[all, true], [all.subarray(0, 100_000), false]] as const) {
      const { data } = read(withFewMatches(bytes, whole));
      expect(data.lines.text).toBe(line);
      expect(data.submatches.length).toBeGreaterThan(1_000);
      expect(data.submatches.length).toBeLessThan(2_000);
      expect(hitOf(data)).toEqual(hitOf(message(line, 'x')));
    }
  });

  it('loses no match when it is the line that is long', () => {
    const long = json(`needle needle needle ${'y'.repeat(70_000)}\n`, 'needle');
    expect(withFewMatches(long, true)).toBe(long);
  });

  it('leaves a short one alone, and says so when there is no match to keep', () => {
    const short = json('needle\n', 'needle');
    expect(withFewMatches(short, true)).toBe(short);
    expect(withFewMatches(json(`${'y'.repeat(200_000)}x\n`, 'x').subarray(0, 100_000), false)).toBeNull();
    // one match, of the whole line: nothing to cut at
    const one = json('x'.repeat(100_000), 'x'.repeat(100_000));
    expect(withFewMatches(one, true)).toBe(one);
    expect(withFewMatches(one.subarray(0, one.length - 5), false)).toBeNull();
  });
});

describe('RgReader', () => {
  const line = (type: string, data: unknown): string => `${JSON.stringify({ type, data })}\n`;

  it('passes on the files that are wanted, and lives through nonsense', () => {
    const got: string[] = [];
    const reader = new RgReader({
      wants: (p) => p !== 'no.ts',
      hit: (p, h) => got.push(`${p}:${h.line}`),
      tooLong: () => undefined,
      unread: () => got.push('unread'),
    });
    for (const file of ['yes.ts', 'no.ts', 'also.ts']) {
      reader.push(Buffer.from(line('begin', { path: { text: file } })));
      reader.push(Buffer.from(line('match', message('needle\n', 'needle', 7))));
      reader.push(Buffer.from(`not json\n${line('context', {})}`));
      reader.push(Buffer.from(line('end', { path: { text: file } })));
    }
    expect(reader.finished).toBe(false);
    // a zero byte in one that is wanted, and in one that is not
    for (const file of ['yes.ts', 'no.ts']) reader.push(Buffer.from(line('begin', { path: { text: file } }) + line('end', { binary_offset: 9 })));
    reader.push(Buffer.from(line('summary', {})));
    expect(reader.finished).toBe(true);
    // a name that is not text, so there is no path to open
    reader.push(Buffer.from(line('begin', { path: { bytes: 'AAAA' } }) + line('match', message('needle\n', 'needle'))));
    expect(got).toEqual(['yes.ts:7', 'also.ts:7', 'unread']);
  });
});

describe('patternProblem', () => {
  it('takes the reason out of what ripgrep says', () => {
    expect(patternProblem('PCRE2 regex engine error:\nPCRE2: error compiling pattern at offset 5: missing closing parenthesis\n')).toBe(
      'missing closing parenthesis'
    );
    expect(patternProblem('rg: regex parse error:\n    (?:()\n    ^\nerror: unclosed group\n')).toBe('unclosed group');
    expect(patternProblem('rg: out of memory')).toBeNull();
  });
});

describe('wantsLineBreak', () => {
  it.each([
    ['a\\nb', true],
    ['[^\\n]*', false],
    ['[^]\\n]\\n', true],
    ['[]\\n]', false],
    ['\\\\n', false],
    ['\\[\\n', true],
    ['new', false],
  ])('%s: %s', (pattern, wants) => {
    expect(wantsLineBreak(pattern)).toBe(wants);
  });

  it('costs nothing to ask, whatever is typed', () => {
    // as a regular expression over the pattern, the first of these did not finish
    for (const piece of ['[]', '[^', '\\', '[a']) expect(wantsLineBreak(piece.repeat(5_000))).toBe(false);
  });
});

// The legacy-encoding detector (issue 2022).
//
// EVERY non-ASCII fixture is built from numeric code points, never typed: a
// test file that relies on its own bytes surviving an editor, a shell and git
// is a test of those, not of the detector. The legacy bytes come from
// `encodeAs`, which inverts the platform's own WHATWG decoder tables, and a
// few known byte pairs pin that inversion to the published code pages.
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  isValidUtf8,
  detectLegacyEncoding,
  chooseTextEncoding,
  decodeLegacy,
  decodeDiffSides,
  DETECT_SAMPLE_BYTES,
} from './text-encoding';
import { LEGACY_TEXT_ENCODINGS, isOfferedTextEncoding } from '../../shared/text-encodings';

const cps = (...points: number[]): string => String.fromCodePoint(...points);

const RU = cps(
  0x41f, 0x440, 0x438, 0x432, 0x435, 0x442, 0x2c, 0x20, 0x43c, 0x438, 0x440, 0x21, 0x20, 0x42d, 0x442, 0x43e,
  0x20, 0x43f, 0x440, 0x43e, 0x432, 0x435, 0x440, 0x43a, 0x430, 0x20, 0x43a, 0x43e, 0x434, 0x438, 0x440, 0x43e,
  0x432, 0x43a, 0x438, 0x20, 0x444, 0x430, 0x439, 0x43b, 0x430, 0x2e, 0x20, 0x41d, 0x430, 0x441, 0x442, 0x440,
  0x43e, 0x439, 0x43a, 0x438, 0x20, 0x437, 0x430, 0x433, 0x440, 0x443, 0x436, 0x435, 0x43d, 0x44b, 0x2e
);
const JA = cps(
  0x3053, 0x308c, 0x306f, 0x65e5, 0x672c, 0x8a9e, 0x306e, 0x30c6, 0x30ad, 0x30b9, 0x30c8, 0x3067, 0x3059,
  0x3002, 0x8a2d, 0x5b9a, 0x30d5, 0x30a1, 0x30a4, 0x30eb, 0x3092, 0x8aad, 0x307f, 0x8fbc, 0x307f, 0x307e,
  0x3059, 0x3002
);
const ZH = cps(
  0x8fd9, 0x662f, 0x4e00, 0x4e2a, 0x4e2d, 0x6587, 0x6587, 0x672c, 0x6587, 0x4ef6, 0xff0c, 0x6211, 0x4eec,
  0x5728, 0x8fd9, 0x91cc, 0x6d4b, 0x8bd5, 0x7f16, 0x7801, 0x7684, 0x68c0, 0x6d4b, 0x3002
);
const KO = cps(
  0xc774, 0xac83, 0xc740, 0x20, 0xd55c, 0xad6d, 0xc5b4, 0x20, 0xd14d, 0xc2a4, 0xd2b8, 0x20, 0xd30c, 0xc77c,
  0xc785, 0xb2c8, 0xb2e4, 0x2e, 0x20, 0xc778, 0xcf54, 0xb529, 0x20, 0xac10, 0xc9c0, 0xb97c, 0x20, 0xd14c,
  0xc2a4, 0xd2b8, 0xd569, 0xb2c8, 0xb2e4, 0x2e
);
const EL = cps(
  0x391, 0x3c5, 0x3c4, 0x3cc, 0x20, 0x3b5, 0x3af, 0x3bd, 0x3b1, 0x3b9, 0x20, 0x3ad, 0x3bd, 0x3b1, 0x20, 0x3b5,
  0x3bb, 0x3bb, 0x3b7, 0x3bd, 0x3b9, 0x3ba, 0x3cc, 0x20, 0x3ba, 0x3b5, 0x3af, 0x3bc, 0x3b5, 0x3bd, 0x3bf, 0x20,
  0x3b3, 0x3b9, 0x3b1, 0x20, 0x3c4, 0x3b7, 0x20, 0x3b4, 0x3bf, 0x3ba, 0x3b9, 0x3bc, 0x3ae, 0x2e
);
const PL = cps(
  0x5a, 0x61, 0x17c, 0xf3, 0x142, 0x107, 0x20, 0x67, 0x119, 0x15b, 0x6c, 0x105, 0x20, 0x6a, 0x61, 0x17a,
  0x144, 0x2e, 0x20, 0x141, 0xf3, 0x64, 0x17a, 0x20, 0x6a, 0x65, 0x73, 0x74, 0x20, 0x64, 0x75, 0x17c, 0x79,
  0x6d, 0x20, 0x6d, 0x69, 0x61, 0x73, 0x74, 0x65, 0x6d, 0x2e
);
const FR = cps(
  0x4c, 0x65, 0x20, 0x63, 0x61, 0x66, 0xe9, 0x20, 0x65, 0x73, 0x74, 0x20, 0x70, 0x72, 0xea, 0x74, 0x2c, 0x20,
  0xe0, 0x20, 0x63, 0xf4, 0x74, 0xe9, 0x20, 0x64, 0x65, 0x20, 0x6c, 0x61, 0x20, 0x66, 0x65, 0x6e, 0xea, 0x74,
  0x72, 0x65, 0x2e, 0x20, 0xc9, 0x6c, 0xe8, 0x76, 0x65, 0x20, 0x74, 0x72, 0xe8, 0x73, 0x20, 0x73, 0xe9, 0x72,
  0x69, 0x65, 0x75, 0x78, 0x2e
);
/** He said “hello” — it’s fine. */
const CURLY = `He said ${cps(0x201c)}hello${cps(0x201d)} ${cps(0x2014)} it${cps(0x2019)}s fine.`;

/** The text inside the kind of file it turns up in: a C source with a comment. */
const inSource = (text: string): string =>
  `/* ${text} */\n#include <stdio.h>\nint main(void) {\n  puts("${text}");\n  return 0;\n}\n`;

// --- encoding fixtures by inverting the platform's decoder tables ---------------

const tables = new Map<string, Map<string, number[]>>();
const MULTI = new Set(['shift_jis', 'euc-jp', 'gbk', 'big5', 'euc-kr']);

function tableFor(label: string): Map<string, number[]> {
  const cached = tables.get(label);
  if (cached) return cached;
  const map = new Map<string, number[]>();
  const d = new TextDecoder(label, { fatal: true });
  const put = (bytes: number[]): void => {
    try {
      // Windows-1252 through our own table: Node 22's decoder reads it as Latin-1
      const s =
        label === 'windows-1252'
          ? decodeLegacy(Uint8Array.from(bytes), 'windows-1252')
          : d.decode(Uint8Array.from(bytes));
      if (Array.from(s).length === 1 && !map.has(s)) map.set(s, bytes);
    } catch {
      // not a character in this encoding
    }
  };
  for (let b = 0x80; b <= 0xff; b += 1) put([b]);
  if (MULTI.has(label)) {
    for (let lead = 0x81; lead <= 0xfe; lead += 1) {
      for (let trail = 0x40; trail <= 0xfe; trail += 1) put([lead, trail]);
    }
  }
  tables.set(label, map);
  return map;
}

/** `text` as `label` would have saved it. Throws on a character the code page lacks. */
function encodeAs(label: string, text: string): Uint8Array {
  const map = tableFor(label);
  const out: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x80) {
      out.push(cp);
      continue;
    }
    const bytes = map.get(ch);
    if (!bytes) throw new Error(`${label} has no U+${cp.toString(16)}`);
    out.push(...bytes);
  }
  return Uint8Array.from(out);
}

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('the fixture encoder agrees with the published code pages', () => {
  it('pins a few known bytes', () => {
    // “ and ” are 0x93 0x94 in Windows-1252; П is 0xCF in Windows-1251
    expect(Array.from(encodeAs('windows-1252', cps(0x201c, 0x201d)))).toEqual([0x93, 0x94]);
    expect(Array.from(encodeAs('windows-1251', cps(0x41f)))).toEqual([0xcf]);
    // あ is 0x82 0xA0 in Shift_JIS and 日 is 0x93 0xFA
    expect(Array.from(encodeAs('shift_jis', cps(0x3042, 0x65e5)))).toEqual([0x82, 0xa0, 0x93, 0xfa]);
    // 中 is 0xD6 0xD0 in GBK; 한 is 0xC7 0xD1 in EUC-KR
    expect(Array.from(encodeAs('gbk', cps(0x4e2d)))).toEqual([0xd6, 0xd0]);
    expect(Array.from(encodeAs('euc-kr', cps(0xd55c)))).toEqual([0xc7, 0xd1]);
  });
});

describe('decodeLegacy', () => {
  it('Windows-1252 0x80-0x9F are the curly quotes, on every runtime', () => {
    // measured: Node 22's own decoder answers U+0093 U+0094 here
    expect(decodeLegacy(Uint8Array.from([0x93, 0x41, 0x94, 0x80]), 'windows-1252')).toBe(
      cps(0x201c, 0x41, 0x201d, 0x20ac)
    );
  });

  it('the other encodings go straight to the platform decoder', () => {
    expect(decodeLegacy(Uint8Array.from([0xcf, 0xf0]), 'windows-1251')).toBe(cps(0x41f, 0x440));
    expect(decodeLegacy(Uint8Array.from([0x82, 0xa0]), 'shift_jis')).toBe(cps(0x3042));
  });

  it('stream mode leaves a cut multi-byte character out instead of a replacement glyph', () => {
    expect(decodeLegacy(Uint8Array.from([0x41, 0x82]), 'shift_jis', true)).toBe('A');
    expect(decodeLegacy(Uint8Array.from([0x41, 0x82]), 'shift_jis')).toBe(`A${cps(0xfffd)}`);
  });
});

describe('isValidUtf8', () => {
  it('ASCII and well-formed UTF-8 are valid', () => {
    expect(isValidUtf8(utf8('plain ascii'))).toBe(true);
    expect(isValidUtf8(utf8(inSource(RU)))).toBe(true);
    expect(isValidUtf8(new Uint8Array(0))).toBe(true);
  });

  it('a character the read CAP cut in two at the end is still valid', () => {
    const bytes = utf8(`ok ${cps(0x65e5)}`);
    expect(isValidUtf8(bytes.subarray(0, bytes.length - 1), true)).toBe(true);
    expect(isValidUtf8(bytes.subarray(0, bytes.length - 2), true)).toBe(true);
  });

  it('...but a WHOLE file ending in a lone lead byte is not: that is Windows-1252 "caf\u00e9"', () => {
    const cafe = Uint8Array.from([0x63, 0x61, 0x66, 0xe9]);
    expect(isValidUtf8(cafe)).toBe(false);
    expect(chooseTextEncoding(cafe)).toEqual({ encoding: 'windows-1252', guessed: true });
    // the cap only forgives the tail when the cap is what cut it
    expect(chooseTextEncoding(cafe, true)).toEqual({ encoding: 'utf-8', guessed: false });
  });

  it('a broken sequence before the tail is invalid even when the cap cut the tail', () => {
    expect(isValidUtf8(Uint8Array.from([0x41, 0x93, 0x42, 0xe6]), true)).toBe(false);
  });

  it('a Windows-1252 quote is not', () => {
    expect(isValidUtf8(Uint8Array.from([0x41, 0x93, 0x42]))).toBe(false);
  });
});

describe('detectLegacyEncoding', () => {
  const cases: Array<[string, string, string]> = [
    ['English with curly quotes and a dash', 'windows-1252', CURLY],
    ['French accents', 'windows-1252', FR],
    ['Russian', 'windows-1251', RU],
    ['Russian in KOI8-R', 'koi8-r', RU],
    ['Greek', 'windows-1253', EL],
    ['Polish', 'windows-1250', PL],
    ['Japanese', 'shift_jis', JA],
    ['Japanese in EUC-JP', 'euc-jp', JA],
    ['Simplified Chinese', 'gbk', ZH],
    ['Korean', 'euc-kr', KO],
  ];
  for (const [what, label, text] of cases) {
    it(`${what} reads as ${label}`, () => {
      expect(detectLegacyEncoding(encodeAs(label, inSource(text)))).toBe(label);
    });
    it(`${what} reads as ${label} in a single short line, too`, () => {
      expect(detectLegacyEncoding(encodeAs(label, text))).toBe(label);
    });
  }

  it('an English file whose only non-ASCII bytes are apostrophes is Windows-1252', () => {
    // a CJK decoder swallows 0x92 with the letter after it, without an error
    const text = `don${cps(0x2019)}t, it${cps(0x2019)}s, we${cps(0x2019)}re`;
    expect(detectLegacyEncoding(encodeAs('windows-1252', text))).toBe('windows-1252');
  });

  it('UTF-8 with one stray Windows-1252 byte stays UTF-8, not mojibake for every good character', () => {
    const good = utf8(inSource(FR));
    const bytes = Uint8Array.from([...good, 0x93, 0x0a]);
    expect(isValidUtf8(bytes)).toBe(false);
    expect(detectLegacyEncoding(bytes)).toBe('utf-8');
  });

  it('finds the non-ASCII bytes wherever they start, not only in the first sample', () => {
    const ascii = 'x'.repeat(DETECT_SAMPLE_BYTES * 2);
    const bytes = Uint8Array.from([...utf8(ascii), ...encodeAs('windows-1251', RU)]);
    expect(detectLegacyEncoding(bytes)).toBe('windows-1251');
  });

  it('scores several chunks as ONE question, so a diff gets one answer', () => {
    // each alone is ambiguous-ish; together they are clearly Cyrillic
    const a = encodeAs('windows-1251', RU.slice(0, 20));
    const b = encodeAs('windows-1251', RU.slice(20));
    expect(detectLegacyEncoding(a, b)).toBe('windows-1251');
  });

  it('every encoding it can answer is one the menu offers', () => {
    for (const e of LEGACY_TEXT_ENCODINGS) expect(isOfferedTextEncoding(e)).toBe(true);
  });
});

describe('chooseTextEncoding', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('valid UTF-8 is UTF-8 and is NOT a guess: the viewer shows nothing new', () => {
    expect(chooseTextEncoding(utf8(inSource(JA)))).toEqual({ encoding: 'utf-8', guessed: false });
    expect(chooseTextEncoding(utf8('plain'))).toEqual({ encoding: 'utf-8', guessed: false });
  });

  it('bytes that are not UTF-8 are a guess, and say what was guessed', () => {
    expect(chooseTextEncoding(encodeAs('windows-1252', CURLY))).toEqual({
      encoding: 'windows-1252',
      guessed: true,
    });
  });

  it('fails open: a detector that throws answers lossy UTF-8, as before this existed', () => {
    const Real = TextDecoder;
    class Broken extends Real {
      constructor(label?: string, opts?: TextDecoderOptions) {
        if (label !== 'utf-8') throw new RangeError('no such decoder');
        super(label, opts);
      }
    }
    vi.stubGlobal('TextDecoder', Broken);
    expect(chooseTextEncoding(Uint8Array.from([0x41, 0x93, 0x42]))).toEqual({
      encoding: 'utf-8',
      guessed: false,
    });
  });
});

describe('decodeDiffSides', () => {
  it('two UTF-8 sides decode exactly as Buffer#toString always did, BOM and all', () => {
    const a = Uint8Array.from([0xef, 0xbb, 0xbf, 0x41]);
    const b = utf8(`x${cps(0xe9)}`);
    expect(decodeDiffSides([a, b])).toEqual([Buffer.from(a).toString('utf8'), Buffer.from(b).toString('utf8')]);
  });

  it('two legacy sides get ONE guess, so the unchanged text is unchanged on both sides', () => {
    const before = encodeAs('windows-1251', RU.slice(0, 30));
    const after = encodeAs('windows-1251', RU);
    expect(decodeDiffSides([before, after])).toEqual([RU.slice(0, 30), RU]);
  });

  it('a side that became UTF-8 keeps UTF-8: the encoding change is what the diff shows', () => {
    const before = encodeAs('windows-1252', CURLY);
    const after = utf8(CURLY);
    expect(decodeDiffSides([before, after])).toEqual([CURLY, CURLY]);
  });

  it('an empty side (a new or deleted file) stays empty', () => {
    expect(decodeDiffSides([new Uint8Array(0), encodeAs('windows-1252', CURLY)])).toEqual(['', CURLY]);
  });
});

describe('decodeDiffSides — a whole side ending in a lone legacy byte', () => {
  it('is a legacy side, not UTF-8 with a replacement glyph: git and the disk never cut a side short', () => {
    const cafe = Uint8Array.from([0x63, 0x61, 0x66, 0xe9]);
    expect(decodeDiffSides([cafe, cafe])).toEqual([`caf${cps(0xe9)}`, `caf${cps(0xe9)}`]);
  });
});

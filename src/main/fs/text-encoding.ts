// Which encoding a file that is NOT valid UTF-8 was written in (issue 2022).
//
// The viewer used to decode everything without a BOM as UTF-8, so a file saved
// by an old Windows editor showed a replacement glyph for every curly quote,
// accented letter or Cyrillic word. This module answers two questions, in this
// order, and the order is the whole design:
//
//  1. IS IT VALID UTF-8? Then it is UTF-8, decoded exactly as before. A strict
//     check, not a guess: random legacy bytes almost never form well-formed
//     UTF-8 sequences, so a file that passes is UTF-8 for every practical
//     purpose, and the common case pays one native decode and nothing else.
//  2. If not, WHICH LEGACY ENCODING reads most like text? Each candidate
//     decodes a bounded sample, and what comes out is scored. The score is
//     about the decoded CHARACTERS, not byte statistics: a right decode gives
//     words in one alphabet, the usual punctuation, and common characters; a
//     wrong one gives alphabets glued together, control characters,
//     replacement glyphs, and runs of accented letters no language writes.
//
// NOT A DEPENDENCY, deliberately. The decoders are `TextDecoder`'s (measured:
// Electron 43's main process has all of them), and the scoring is a hundred
// lines that are cheaper to own than a statistical detector's tables. A wrong
// guess is cheap: the header names the encoding and offers the others.
//
// FAIL-OPEN: any throw in here falls back to what the viewer did before this
// existed, lossy UTF-8. And it never writes anything: this is read-only display.
import { isUtf8 } from 'node:buffer';
import { LEGACY_TEXT_ENCODINGS, LegacyTextEncoding } from '../../shared/text-encodings';

/**
 * How many bytes of a file the detector decodes per candidate.
 *
 * 32 KiB is plenty for a decision (a few hundred non-ASCII characters is
 * already unambiguous), and it bounds the cost: sixteen candidates over this
 * is a few milliseconds, paid only by files that failed the UTF-8 check.
 */
export const DETECT_SAMPLE_BYTES = 32 * 1024;

/** How much ASCII in front of the first high byte the sample keeps, for context. */
const LEAD_IN_BYTES = 256;

/**
 * Windows-1252's 0x80–0x9F block, as the WHATWG Encoding Standard defines it
 * (index-windows-1252). The five bytes Windows leaves undefined map to the C1
 * control of the same number, as the standard says.
 *
 * WHY WE CARRY IT, MEASURED: Node 22.20's `TextDecoder('windows-1252')` takes
 * a Latin-1 fast path and answers U+0093 for 0x93 where the standard says “.
 * Electron 43's main process (Node 24.18) gets it right, the unit suite runs
 * on Node 22, and the curly quote is the single most common character this
 * whole feature exists for. So 1252 output is passed through this table: on a
 * correct runtime it changes nothing, on a wrong one it is the fix.
 */
const WINDOWS_1252_C1 = [
  0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d,
  0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a,
  0x153, 0x9d, 0x17e, 0x178,
];

// a character class over U+0080–U+009F, built from code points (no escapes in source)
const C1_RUN = new RegExp(`[${String.fromCharCode(0x80)}-${String.fromCharCode(0x9f)}]`, 'g');

/**
 * Decode `bytes` as a legacy encoding, never throwing on a bad byte.
 *
 * `stream: true` leaves an incomplete multi-byte character at the end
 * undecoded rather than turning it into U+FFFD: what a sample needs, whose
 * end is wherever the sample stopped.
 */
export function decodeLegacy(bytes: Uint8Array, encoding: LegacyTextEncoding, stream = false): string {
  const text = new TextDecoder(encoding, { fatal: false }).decode(bytes, { stream });
  if (encoding !== 'windows-1252') return text;
  return text.replace(C1_RUN, (c) => String.fromCodePoint(WINDOWS_1252_C1[c.charCodeAt(0) - 0x80]));
}

/**
 * How many bytes at the end are the START of a multi-byte UTF-8 character
 * whose rest is missing: 0 to 3.
 */
function cutTailLength(bytes: Uint8Array): number {
  for (let back = 1; back <= 3 && back <= bytes.length; back += 1) {
    const b = bytes[bytes.length - back];
    if ((b & 0xc0) === 0x80) continue; // a continuation byte: keep looking for its lead
    const need = b >= 0xc2 && b <= 0xdf ? 2 : b >= 0xe0 && b <= 0xef ? 3 : b >= 0xf0 && b <= 0xf4 ? 4 : 1;
    return need > back ? back : 0;
  }
  return 0;
}

/**
 * Is this well-formed UTF-8?
 *
 * `cutTail`: the read cap stopped this buffer short of the file's end, so an
 * incomplete character at the very end is the cap's doing, not the file's,
 * and is left out of the check. Only then: a WHOLE file ending in a lone
 * 0xE9 is a Windows-1252 "é" (found in review), and calling that UTF-8 would
 * show a replacement glyph with no menu to fix it.
 *
 * `isUtf8` validates without building the string, so the common case (a
 * valid UTF-8 file, decoded once afterwards) does not decode twice.
 */
export function isValidUtf8(bytes: Uint8Array, cutTail = false): boolean {
  const end = cutTail ? bytes.length - cutTailLength(bytes) : bytes.length;
  return isUtf8(bytes.subarray(0, end));
}

/**
 * Counts of well-formed and broken UTF-8 sequences.
 *
 * For the file that is UTF-8 with a few stray bytes — one Windows-1252 quote
 * pasted into a UTF-8 document. Decoding all of it as Windows-1252 would turn
 * every correct "é" into "Ã©" to fix one quote, so a file whose multi-byte
 * sequences are mostly well-formed stays UTF-8. Not a validator: it only
 * needs to count, and a truncated sequence at the end is neither.
 */
function utf8Tally(bytes: Uint8Array): { good: number; bad: number } {
  let good = 0;
  let bad = 0;
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b < 0x80) {
      i += 1;
      continue;
    }
    const need = b >= 0xc2 && b <= 0xdf ? 1 : b >= 0xe0 && b <= 0xef ? 2 : b >= 0xf0 && b <= 0xf4 ? 3 : 0;
    if (need === 0) {
      bad += 1;
      i += 1;
      continue;
    }
    if (i + need >= bytes.length) break;
    let whole = true;
    for (let k = 1; k <= need; k += 1) {
      if ((bytes[i + k] & 0xc0) !== 0x80) {
        whole = false;
        break;
      }
    }
    if (whole) {
      good += 1;
      i += need + 1;
    } else {
      bad += 1;
      i += 1;
    }
  }
  return { good, bad };
}

/** The bytes worth looking at: from just before the first non-ASCII byte. */
function sampleOf(bytes: Uint8Array): Uint8Array {
  let first = -1;
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] >= 0x80) {
      first = i;
      break;
    }
  }
  if (first < 0) return bytes.subarray(0, 0);
  const start = Math.max(0, first - LEAD_IN_BYTES);
  return bytes.subarray(start, start + DETECT_SAMPLE_BYTES);
}

// --- the scoring --------------------------------------------------------------

const LATIN = 1;
const GREEK = 2;
const CYRILLIC = 3;
const HEBREW = 4;
const ARABIC = 5;
const THAI = 6;
const HAN = 7;
const KANA = 8;
const HANGUL = 9;

/** The script a code point's letter belongs to, or 0 when it is not a letter we score. */
function scriptOf(cp: number): number {
  if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) return LATIN;
  if (cp < 0xc0) return 0;
  if (cp <= 0x24f) return cp === 0xd7 || cp === 0xf7 ? 0 : LATIN;
  if (cp >= 0x370 && cp <= 0x3ff) return GREEK;
  if (cp >= 0x400 && cp <= 0x4ff) return CYRILLIC;
  if (cp >= 0x590 && cp <= 0x5ff) return HEBREW;
  if (cp >= 0x600 && cp <= 0x6ff) return ARABIC;
  if (cp >= 0xe00 && cp <= 0xe7f) return THAI;
  if (cp >= 0x1e00 && cp <= 0x1eff) return LATIN;
  if ((cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0xff66 && cp <= 0xff9f)) return KANA;
  if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0xf900 && cp <= 0xfaff)) {
    return HAN;
  }
  if ((cp >= 0xac00 && cp <= 0xd7af) || (cp >= 0x3130 && cp <= 0x318f)) return HANGUL;
  return 0;
}

const isThaiConsonant = (cp: number): boolean => cp >= 0xe01 && cp <= 0xe2e;
/** the vowel and tone marks written above or below a consonant */
const isThaiMark = (cp: number): boolean =>
  cp === 0xe31 || (cp >= 0xe34 && cp <= 0xe3a) || (cp >= 0xe47 && cp <= 0xe4e);

/** an alphabet, where a word is written in one of them at a time */
const isAlphabet = (s: number): boolean => s >= LATIN && s <= THAI;
const isAsciiLetter = (cp: number): boolean => (cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a);

/**
 * Latin letters that a wrong decode produces far more often than any language
 * writes them: ƒ, ð, þ, Ð, Þ. Windows-1252's reading of Russian, Turkish and
 * Shift_JIS bytes is full of them. Icelandic pays for this; it has the menu.
 */
const RARE_LATIN = new Set([0x192, 0xf0, 0xfe, 0xd0, 0xde]);

/**
 * Punctuation and signs that ordinary prose uses: curly quotes, dashes, the
 * ellipsis, the bullet, the no-break space, ©, ®, °, ±, «, », €, ™, ·, §, ×,
 * ¿, ¡ and £. These are most of what a Windows-1252 English file's non-ASCII
 * bytes are.
 */
const TYPOGRAPHIC = new Set([
  0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2013, 0x2014, 0x2026, 0x2022, 0xa0, 0xa9, 0xae, 0xb0,
  0xb1, 0xab, 0xbb, 0x20ac, 0x2122, 0xb7, 0xa7, 0xd7, 0xbf, 0xa1, 0xa3,
]);

/** signs that may sit INSIDE a word: apostrophes, the middle dot, hyphens, the soft hyphen */
const IN_WORD = new Set([0x2018, 0x2019, 0xb7, 0x2010, 0x2011, 0x2013, 0x2014, 0xad]);

/**
 * The most frequent Chinese characters, simplified and traditional, plus 日
 * and 本. A right CJK decode hits these constantly; a wrong one produces valid
 * but random characters. It is what separates GBK from Big5 from EUC-KR's
 * hanja, which can all decode each other's bytes without an error.
 */
const COMMON_HAN = new Set([
  0x7684, 0x4e00, 0x662f, 0x4e0d, 0x4e86, 0x5728, 0x4eba, 0x6709, 0x6211, 0x4ed6, 0x4e2d, 0x4e0a, 0x5927,
  0x548c, 0x5730, 0x5230, 0x4ee5, 0x5c31, 0x51fa, 0x53ef, 0x4e5f, 0x4f60, 0x751f, 0x80fd, 0x800c, 0x5b50,
  0x90a3, 0x5f97, 0x4e0b, 0x81ea, 0x4e4b, 0x5e74, 0x4f5c, 0x8fd9, 0x4e2a, 0x4eec, 0x6765, 0x4e3a, 0x56fd,
  0x8bf4, 0x65f6, 0x4f1a, 0x5bf9, 0x4e8e, 0x7740, 0x8fc7, 0x53d1, 0x540e, 0x91cc, 0x9019, 0x500b, 0x5011,
  0x4f86, 0x70ba, 0x570b, 0x8aaa, 0x6642, 0x6703, 0x5c0d, 0x65bc, 0x8457, 0x904e, 0x767c, 0x5f8c, 0x88e1,
  0x65e5, 0x672c,
]);

/**
 * The most frequent Hangul syllables. Needed because GBK's most common rows
 * decode under EUC-KR as Hangul: without this, Chinese text read as Korean
 * would score as well as Korean does.
 */
const COMMON_HANGUL = new Set([
  0xc774, 0xb2e4, 0xb294, 0xc758, 0xc5d0, 0xace0, 0xd558, 0xac00, 0xc744, 0xb97c, 0xc9c0, 0xc0ac, 0xc11c,
  0xae30, 0xb85c, 0xd55c, 0xb300, 0xb3c4, 0xb9ac, 0xc790, 0xb2c8, 0xc218, 0xc5b4, 0xc544, 0xc2dc, 0xac8c,
  0xd574, 0xc778, 0xc694, 0xad6d, 0xc815, 0xb098,
]);

const MULTI_BYTE: ReadonlySet<LegacyTextEncoding> = new Set(['shift_jis', 'euc-jp', 'gbk', 'big5', 'euc-kr']);

/**
 * Upper case, answered once per code point rather than by allocating a
 * string per letter of every candidate's sample. 0 = not asked yet, 1 =
 * upper, 2 = not. Every code point the legacy decoders produce is in the BMP.
 *
 * Measured with this and the loop in `plausibility`, on a 2 MiB file that is
 * not UTF-8, on a heavily loaded desktop: 17 to 30 ms warm, 88 ms for the
 * very first call. Only files that fail the UTF-8 check pay it.
 */
const UPPER = new Uint8Array(0x10000);
const isUpper = (cp: number): boolean => {
  if (cp >= 0x10000) return false;
  let known = UPPER[cp];
  if (known === 0) {
    const c = String.fromCharCode(cp);
    known = c !== c.toLowerCase() ? 1 : 2;
    UPPER[cp] = known;
  }
  return known === 1;
};

/** A non-letter's points: prose punctuation is good, a sign glued inside a word is not. */
function signScore(cp: number, prev: number, next: number, cjk: boolean): number {
  if (scriptOf(prev) !== 0 && scriptOf(next) !== 0 && !IN_WORD.has(cp)) {
    // Polish "ł" read as Windows-1252 is "³": a superscript between letters
    return -2;
  }
  if (TYPOGRAPHIC.has(cp)) return 1;
  // full-width punctuation is two bytes too, so it scores per byte like CJK letters
  if ((cp >= 0x3000 && cp <= 0x303f) || (cp >= 0xff01 && cp <= 0xff60) || cp === 0x30fb) return cjk ? 2 : -1;
  if (cp >= 0xff61 && cp <= 0xff65) return -1; // halfwidth punctuation: see halfwidth katakana
  if (cp >= 0x2500 && cp <= 0x259f) return -1; // box drawing: KOI8-R's reading of Windows-1251
  if (cp >= 0x300 && cp <= 0x36f) return scriptOf(prev) !== 0 ? 0 : -1; // a combining mark needs a letter
  if (cp >= 0xa0 && cp <= 0xbf) return -1; // ¤ ¦ ¨ ¬ ¯ ´ ¸ ¹ ² ³ ¼ ½ ¾ and kin
  return 0;
}

/**
 * How much `text` reads like something a person wrote. Higher is better; the
 * scale only has to compare candidates against each other on the same bytes.
 */
function plausibility(text: string, encoding: LegacyTextEncoding): number {
  // A plain loop into a typed array, not `Array.from(text, ...)`: measured,
  // that one call was two thirds of the detector's time.
  const all = new Int32Array(text.length);
  let count = 0;
  for (let k = 0; k < text.length; ) {
    const point = text.codePointAt(k) ?? 0;
    all[count] = point;
    count += 1;
    k += point > 0xffff ? 2 : 1;
  }
  const cps = all.subarray(0, count);
  const japanese = encoding === 'shift_jis' || encoding === 'euc-jp';
  const cjk = MULTI_BYTE.has(encoding);
  let score = 0;
  for (let i = 0; i < cps.length; i += 1) {
    const cp = cps[i];
    if (cp < 0x80) continue;
    // a replacement glyph or a C1 control is a byte this decoder had no
    // character for: the strongest "wrong encoding" there is
    if (cp === 0xfffd || cp <= 0x9f) {
      score -= 10;
      continue;
    }
    if (cp >= 0xe000 && cp <= 0xf8ff) {
      score -= 5; // private use: a code page's undefined corner
      continue;
    }
    const prev = i > 0 ? cps[i - 1] : 0x20;
    const next = i + 1 < cps.length ? cps[i + 1] : 0x20;
    const script = scriptOf(cp);
    if (script === 0) {
      score += signScore(cp, prev, next, cjk);
      continue;
    }
    const before = scriptOf(prev);
    const after = scriptOf(next);
    if (isAlphabet(script)) {
      // one word, two alphabets: "Пpивет" does not happen, "Ïðèâåò" read as
      // Greek next to Latin does
      if ((isAlphabet(before) && before !== script) || (isAlphabet(after) && after !== script)) {
        score -= 4;
        continue;
      }
      if (script === LATIN) {
        if (RARE_LATIN.has(cp)) {
          score -= 2;
          continue;
        }
        // "café", "Müller": an accented letter beside a plain one is a word.
        // A run of accented letters with no plain letter in reach is what
        // Cyrillic or Greek bytes look like read as Windows-1252.
        if (isAsciiLetter(prev) || isAsciiLetter(next)) score += 1;
        else if (before === LATIN || after === LATIN) score -= 1;
      } else if (script === THAI && isThaiMark(cp) && !isThaiConsonant(prev) && !isThaiMark(prev)) {
        // a Thai vowel or tone mark sits on a consonant (a tone mark may sit
        // on the vowel mark above one); anything else is another encoding's
        // bytes read as Windows-874
        score -= 3;
      } else {
        score += 1;
      }
      // "пРИВЕТ": KOI8-R read as Windows-1251 (or the reverse) swaps the
      // case of every letter, so most words come out with capitals inside
      // them. Real prose has those only in acronyms.
      if (before === script && isUpper(cp)) score -= 1;
      // ς only ends a word. Windows-1251's "т", one of the commonest Russian
      // letters, is the same byte; read as Greek it lands mid-word all the time.
      if (cp === 0x3c2 && after === GREEK) score -= 3;
      continue;
    }
    // CJK characters below score PER BYTE: one of them is two bytes, which a
    // single-byte reading would have scored as two letters. Without this, any
    // Korean file reads better as Thai.
    if (script === KANA) {
      // Halfwidth katakana is what Shift_JIS makes of single bytes 0xA1–0xDF,
      // i.e. of every other CJK encoding's text; modern Japanese barely uses it.
      if (cp >= 0xff66) score -= 1;
      else score += japanese ? 4 : -2;
      continue;
    }
    if (script === HANGUL) {
      score += COMMON_HANGUL.has(cp) ? 5 : 2;
      continue;
    }
    // HAN. Glued to the end of an English word ("don" + one ideograph) is a
    // Windows-1252 apostrophe that a CJK decoder swallowed with the next byte.
    if (COMMON_HAN.has(cp)) score += 5;
    else score += isAsciiLetter(prev) ? -2 : 2;
  }
  return score;
}

/**
 * The likeliest legacy encoding for these bytes, or `utf-8` when they are
 * mostly well-formed UTF-8 after all.
 *
 * Several chunks are scored TOGETHER (the two sides of a diff), so they get
 * one answer: a diff whose sides were decoded with different guesses would
 * show every non-ASCII character as changed.
 *
 * Ties go to the earlier encoding in `LEGACY_TEXT_ENCODINGS`, which puts
 * Windows-1252 first.
 */
export function detectLegacyEncoding(...chunks: Uint8Array[]): LegacyTextEncoding | 'utf-8' {
  const samples = chunks.map(sampleOf).filter((s) => s.length > 0);
  if (samples.length === 0) return 'utf-8';
  let good = 0;
  let bad = 0;
  for (const s of samples) {
    const t = utf8Tally(s);
    good += t.good;
    bad += t.bad;
  }
  if (good > 0 && good >= bad * 2) return 'utf-8';
  let best: LegacyTextEncoding = LEGACY_TEXT_ENCODINGS[0];
  let bestScore = -Infinity;
  for (const encoding of LEGACY_TEXT_ENCODINGS) {
    let score = 0;
    for (const s of samples) {
      // `stream: true` so the sample's cut end costs no replacement glyph;
      // a fresh decoder per chunk, because `stream` carries state
      score += plausibility(decodeLegacy(s, encoding, true), encoding);
    }
    if (score > bestScore) {
      best = encoding;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Decode the two sides of a diff so that they AGREE (issue 2022).
 *
 * A side that is valid UTF-8 (or starts with a UTF-8 BOM) decodes exactly as
 * the diff always decoded it, `Buffer#toString('utf8')`. The sides that are
 * not share ONE detection over both: two separate guesses could differ, and
 * then every non-ASCII character in the file would be drawn as changed.
 *
 * A side that is valid UTF-8 while the other is not keeps UTF-8: that is a
 * file whose encoding changed between the versions, and showing it is the
 * diff's job. Any throw decodes every side the old way.
 */
export function decodeDiffSides(sides: readonly Uint8Array[]): string[] {
  const asUtf8 = (b: Uint8Array): string => Buffer.from(b.buffer, b.byteOffset, b.length).toString('utf8');
  try {
    const hasBom = (b: Uint8Array): boolean => b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
    const legacy = sides.map((b) => !hasBom(b) && !isValidUtf8(b));
    if (!legacy.includes(true)) return sides.map(asUtf8);
    const encoding = detectLegacyEncoding(...sides.filter((_, i) => legacy[i]));
    return sides.map((b, i) => (legacy[i] && encoding !== 'utf-8' ? decodeLegacy(b, encoding) : asUtf8(b)));
  } catch {
    return sides.map(asUtf8);
  }
}

/**
 * What a reader should decode BOM-less bytes with.
 *
 * `guessed` is true when the bytes were NOT valid UTF-8, i.e. when the answer
 * is a detection (even one that came back `utf-8`), which is when the viewer
 * names the encoding and offers the others. Valid UTF-8 is `guessed: false`
 * and the viewer shows nothing new.
 *
 * Any throw answers lossy UTF-8, which is what every reader did before.
 */
export function chooseTextEncoding(
  bytes: Uint8Array,
  cutTail = false
): {
  encoding: LegacyTextEncoding | 'utf-8';
  guessed: boolean;
} {
  try {
    if (isValidUtf8(bytes, cutTail)) return { encoding: 'utf-8', guessed: false };
    return { encoding: detectLegacyEncoding(bytes), guessed: true };
  } catch {
    return { encoding: 'utf-8', guessed: false };
  }
}

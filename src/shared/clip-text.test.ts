import { describe, it, expect } from 'vitest';
import { clipCodePoints, clipCodeUnits, clipOutput, clipPathStart, clipToEnd, OUTPUT_CUT_LINE } from './clip-text';

// Built from code points, never typed: an escape in test source has been
// decoded into the wrong bytes in this repo more than once.
const EMOJI = String.fromCodePoint(0x1f600); // two UTF-16 units
const HIGH = String.fromCharCode(0xd83d); // a lone high surrogate

/** true when `s` holds a surrogate half that is not part of a pair */
function hasLoneSurrogate(s: string): boolean {
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0xd800 && cp <= 0xdfff) return true;
  }
  return false;
}

describe('clipCodeUnits (#1715)', () => {
  it('returns text that fits unchanged', () => {
    expect(clipCodeUnits('abc', 3)).toBe('abc');
    expect(clipCodeUnits('', 5)).toBe('');
    expect(clipCodeUnits(EMOJI, 2)).toBe(EMOJI);
  });

  it('cuts plain text exactly where slice would', () => {
    expect(clipCodeUnits('abcdef', 4)).toBe('abcd');
  });

  it('drops an emoji whose pair straddles the cap instead of splitting it', () => {
    // 'abc' + emoji is 5 units; a cap of 4 lands between the halves
    const text = 'abc' + EMOJI + 'z';
    expect(text.slice(0, 4).endsWith(HIGH)).toBe(true); // the bug this exists for
    const out = clipCodeUnits(text, 4);
    expect(out).toBe('abc');
    expect(hasLoneSurrogate(out)).toBe(false);
  });

  it('keeps an emoji that ends exactly at the cap', () => {
    expect(clipCodeUnits('abc' + EMOJI + 'z', 5)).toBe('abc' + EMOJI);
  });

  it('never returns more than max units, at every cut through a run of emoji', () => {
    const text = EMOJI.repeat(10);
    for (let max = 0; max <= 21; max++) {
      const out = clipCodeUnits(text, max);
      expect(out.length).toBeLessThanOrEqual(max);
      expect(out.length).toBeGreaterThanOrEqual(Math.min(text.length, max) - 1);
      expect(hasLoneSurrogate(out)).toBe(false);
    }
  });

  it('answers empty for a cap of zero or less (never counts from the end)', () => {
    expect(clipCodeUnits('abc', 0)).toBe('');
    expect(clipCodeUnits('abc', -1)).toBe('');
  });
});

describe('clipCodePoints (#1715)', () => {
  it('returns text that fits unchanged', () => {
    expect(clipCodePoints('abc', 3)).toBe('abc');
    expect(clipCodePoints(EMOJI.repeat(3), 3)).toBe(EMOJI.repeat(3));
  });

  it('counts an emoji as one character', () => {
    expect(clipCodePoints(EMOJI.repeat(5), 2)).toBe(EMOJI.repeat(2));
    expect(clipCodePoints('ab' + EMOJI + 'cd', 3)).toBe('ab' + EMOJI);
  });

  it('never splits an emoji at any cap', () => {
    const text = 'a' + EMOJI + 'b' + EMOJI + EMOJI + 'c';
    for (let max = 0; max <= 8; max++) {
      const out = clipCodePoints(text, max);
      expect(Array.from(out).length).toBe(Math.min(max, Array.from(text).length));
      expect(hasLoneSurrogate(out)).toBe(false);
    }
  });

  it('answers empty for a cap of zero or less', () => {
    expect(clipCodePoints('abc', 0)).toBe('');
    expect(clipCodePoints('abc', -2)).toBe('');
  });
});

describe('clipPathStart (issue 2397)', () => {
  it('keeps the end, from a folder on', () => {
    expect(clipPathStart('src/a.ts', 8)).toBe('src/a.ts');
    expect(clipPathStart('C:/one/two/three/a.ts', 12)).toBe('…/three/a.ts');
    expect(clipPathStart('C:/one/two/three/a.ts', 11)).toBe('…/a.ts');
  });

  it('a name longer than the room keeps its end, and no half of a character', () => {
    expect(clipPathStart('C:/abcdefghij.ts', 7)).toBe('…hij.ts');
    const cut = clipPathStart('x'.repeat(9) + EMOJI + '.ts', 5);
    expect(hasLoneSurrogate(cut)).toBe(false);
    expect(cut).toBe('….ts');
  });
});

describe('keeping the end (issue 2347)', () => {
  it('clipToEnd keeps the last ones, and never half a character', () => {
    expect(clipToEnd('abcdef', 2)).toBe('ef');
    expect(clipToEnd('ab', 5)).toBe('ab');
    expect(clipToEnd('a' + EMOJI + 'bc', 3)).toBe('bc');
    expect(clipToEnd('abc', 0)).toBe('');
  });

  it('clipOutput says that the start is gone, once, within the limit', () => {
    const long = 'x'.repeat(300) + 'the end';
    const once = clipOutput(long, 200);
    expect(once.startsWith(`${OUTPUT_CUT_LINE}\nx`)).toBe(true);
    expect(once.endsWith('the end')).toBe(true);
    expect(once).toHaveLength(200);
    const twice = clipOutput(once, 100);
    expect(twice).toHaveLength(100);
    expect(twice.split(OUTPUT_CUT_LINE)).toHaveLength(2);
    expect(clipOutput('short', 200)).toBe('short');
    expect(clipOutput('short', 200, true)).toBe(`${OUTPUT_CUT_LINE}\nshort`);
  });
});

describe('both helpers at the edges (#1715)', () => {
  it('an Infinity cap keeps everything; NaN keeps nothing (as slice does)', () => {
    expect(clipCodeUnits('abc' + EMOJI, Infinity)).toBe('abc' + EMOJI);
    expect(clipCodePoints('abc' + EMOJI, Infinity)).toBe('abc' + EMOJI);
    expect(clipCodeUnits('abc', NaN)).toBe('');
    expect(clipCodePoints('abc', NaN)).toBe('');
  });

  it('a fractional cap rounds down', () => {
    expect(clipCodeUnits('abcdef', 2.5)).toBe('ab');
    expect(clipCodePoints('abcdef', 2.5)).toBe('ab');
  });

  it('passes a lone surrogate already in the text through untouched when it is not at the cut', () => {
    const text = 'a' + HIGH + 'bcdef';
    expect(clipCodeUnits(text, 4)).toBe('a' + HIGH + 'bc');
    expect(clipCodePoints(text, 4)).toBe('a' + HIGH + 'bc');
  });
});

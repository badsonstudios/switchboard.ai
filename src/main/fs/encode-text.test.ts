// Text back into bytes (E43 step 5): the same bytes, or a refusal.
import { describe, it, expect } from 'vitest';
import { LEGACY_TEXT_ENCODINGS } from '../../shared/text-encodings';
import { encodeText, readsBackAs, roundTrips } from './encode-text';
import { decodeLegacy } from './text-encoding';

const REPLACEMENT = String.fromCharCode(0xfffd);

describe('encodeText', () => {
  it.each(LEGACY_TEXT_ENCODINGS.map((e) => [e] as const))('%s: every single byte comes back as itself', (encoding) => {
    for (let b = 0; b < 256; b += 1) {
      const bytes = Uint8Array.from([b]);
      const text = decodeLegacy(bytes, encoding);
      if (text === '' || text.includes(REPLACEMENT)) continue;
      const back = encodeText(text, encoding, false);
      expect(back.ok && [...back.bytes], `byte ${b}`).toEqual([b]);
    }
  });

  // "Japanese", in Japanese, as each encoding writes it
  const NIHONGO = String.fromCharCode(0x65e5, 0x672c, 0x8a9e);
  it.each([
    ['shift_jis', [0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea]],
    ['euc-jp', [0xc6, 0xfc, 0xcb, 0xdc, 0xb8, 0xec]],
  ] as const)('%s: two-byte characters', (encoding, bytes) => {
    expect(encodeText(NIHONGO, encoding, false)).toEqual({ ok: true, bytes: Buffer.from(bytes) });
    expect(roundTrips(Uint8Array.from(bytes), NIHONGO, encoding, false)).toBe(true);
  });

  it('refuses half a character instead of writing a replacement mark', () => {
    const half = String.fromCharCode(0xd83d);
    for (const encoding of ['utf-8', 'utf-16le', 'utf-16be'] as const) {
      expect(encodeText(`a\n${half}b`, encoding, false)).toEqual({ ok: false, char: REPLACEMENT, line: 2 });
    }
  });

  it('writes each mark, and reads past it', () => {
    for (const [encoding, mark] of [['utf-8', 'efbbbf'], ['utf-16le', 'fffe'], ['utf-16be', 'feff']] as const) {
      const r = encodeText('hi', encoding, true);
      if (!r.ok) throw new Error('refused');
      expect(r.bytes.toString('hex').startsWith(mark)).toBe(true);
      expect(readsBackAs(r.bytes, encoding, true)).toBe('hi');
    }
  });
});

describe('roundTrips', () => {
  it('is false for bytes that decoded to a replacement mark', () => {
    expect(roundTrips(Uint8Array.from([0x61, 0xff]), `a${REPLACEMENT}`, 'utf-8', false)).toBe(false);
  });
  it('is false for half a UTF-16 character at the end', () => {
    expect(roundTrips(Uint8Array.from([0x61, 0x00, 0x62]), 'a', 'utf-16le', false)).toBe(false);
  });
});

// Text back into the bytes it was read from (E43 step 5, §5.37).
//
// THE ENCODERS ARE THE DECODERS, INVERTED. `TextEncoder` only writes UTF-8, so
// for the older encodings every byte sequence is put through the same
// `decodeLegacy` the read uses and the answers are turned round. The two can
// then never disagree about a character, which an encoder from a library could
// (Windows-1252's 0x80 block is a known one: see `text-encoding.ts`).
//
// NOTHING IS EVER REPLACED. A character the encoding does not have is reported,
// not written as "?".
import type { FileTextEncoding } from '../../shared/ipc/fs';
import type { LegacyTextEncoding } from '../../shared/text-encodings';
import { decodeText } from './read-file';
import { decodeLegacy } from './text-encoding';

export type EncodeResult =
  | { readonly ok: true; readonly bytes: Buffer }
  /** `char` is the first one that does not fit, `line` the 1-based line it is on */
  | { readonly ok: false; readonly char: string; readonly line: number };

/** what a decoder shows for bytes it has no character for */
const REPLACEMENT = String.fromCharCode(0xfffd);

const BOMS: Partial<Record<FileTextEncoding, readonly number[]>> = {
  'utf-8': [0xef, 0xbb, 0xbf],
  'utf-16le': [0xff, 0xfe],
  'utf-16be': [0xfe, 0xff],
};

/** The byte ranges a multi-byte encoding's characters can be made of. */
const LEADS: Partial<Record<LegacyTextEncoding, readonly (readonly number[])[]>> = {
  shift_jis: [[]],
  gbk: [[]],
  big5: [[]],
  'euc-kr': [[]],
  // 0x8F leads a third byte: the supplementary kanji
  'euc-jp': [[], [0x8f]],
};

const tables = new Map<LegacyTextEncoding, ReadonlyMap<string, readonly number[]>>();

/** Every character `encoding` has, with its bytes. Built once, on first use. */
function tableFor(encoding: LegacyTextEncoding): ReadonlyMap<string, readonly number[]> {
  const known = tables.get(encoding);
  if (known) return known;
  const table = new Map<string, readonly number[]>();
  const add = (bytes: readonly number[]): void => {
    const char = decodeLegacy(Uint8Array.from(bytes), encoding);
    // exactly one character, and not the "no such character" mark
    if (char.length === 0 || char === REPLACEMENT || [...char].length !== 1) return;
    // the first spelling wins; a file that uses another one does not come back
    // as the same bytes, so `edit-state.ts` leaves it read-only
    if (!table.has(char)) table.set(char, bytes);
  };
  for (let b = 0; b < 256; b += 1) add([b]);
  for (const prefix of LEADS[encoding] ?? []) {
    for (let lead = 0x81; lead <= 0xfe; lead += 1) {
      for (let trail = 0x40; trail <= 0xfe; trail += 1) add([...prefix, lead, trail]);
    }
  }
  tables.set(encoding, table);
  return table;
}

/** The first UTF-16 unit that is half a character on its own, or -1. */
function loneSurrogateAt(text: string): number {
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit < 0xd800 || unit > 0xdfff) continue;
    const next = text.charCodeAt(i + 1);
    if (unit <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) i += 1;
    else return i;
  }
  return -1;
}

const misfit = (text: string, at: number, char: string): EncodeResult => ({
  ok: false,
  char,
  line: text.slice(0, at).split(/\r\n|\r|\n/).length,
});

/** `text` as bytes in `encoding`, with its byte-order mark when `bom` is set. */
export function encodeText(text: string, encoding: FileTextEncoding, bom: boolean): EncodeResult {
  const mark = bom ? Buffer.from(BOMS[encoding] ?? []) : Buffer.alloc(0);
  if (encoding === 'utf-8' || encoding === 'utf-16le' || encoding === 'utf-16be') {
    // half a character has no bytes in any of the three: `Buffer.from` would
    // write the replacement mark in its place
    const lone = loneSurrogateAt(text);
    if (lone >= 0) return misfit(text, lone, REPLACEMENT);
    const body = Buffer.from(text, encoding === 'utf-8' ? 'utf8' : 'utf16le');
    if (encoding === 'utf-16be') body.swap16();
    return { ok: true, bytes: Buffer.concat([mark, body]) };
  }
  const table = tableFor(encoding);
  const out: number[] = [];
  let at = 0;
  for (const char of text) {
    const bytes = table.get(char);
    if (!bytes) return misfit(text, at, char);
    for (const b of bytes) out.push(b);
    at += char.length;
  }
  return { ok: true, bytes: Buffer.from(out) };
}

/**
 * Do these bytes decode to `text` and encode back to exactly themselves?
 *
 * The ONE test of "this file can be edited without changing what was not
 * edited". It fails for a file cut off in the middle of a character, for bytes
 * that decoded to replacement marks, for a second byte-order mark, and for a
 * character an encoding can spell two ways where the file used the other one.
 */
export function roundTrips(bytes: Uint8Array, text: string, encoding: FileTextEncoding, bom: boolean): boolean {
  const back = encodeText(text, encoding, bom);
  return back.ok && back.bytes.equals(bytes);
}

/** What a later read of these bytes, in the same encoding, would show. */
export function readsBackAs(bytes: Buffer, encoding: FileTextEncoding, bom: boolean): string {
  return decodeText(bytes.subarray(bom ? (BOMS[encoding]?.length ?? 0) : 0), encoding);
}

// The text encodings the document viewer can decode a file with (issue 2022).
//
// Shared because both halves need the same list: MAIN detects and decodes, and
// validates an override against this list before handing it to `TextDecoder`;
// the RENDERER offers it as the header's encoding menu. Two copies would be a
// menu offering an encoding main refuses.
//
// The ids are WHATWG Encoding Standard labels, so they go to `TextDecoder`
// as they are. Measured in Electron 43's main process (Node 24.18, ICU 78.2),
// every one of them decodes; see the issue's plan comment for the probe.

/**
 * The legacy encodings, in the order the menu lists them AND the order the
 * detector breaks ties in. Windows-1252 is first: it is what "an old Windows
 * text file" means for most of the world, and a file whose only non-ASCII
 * bytes are a pair of curly quotes is a tie between most single-byte code
 * pages.
 *
 * Not offered: the ISO-8859 family (WHATWG maps ISO-8859-1 to Windows-1252,
 * and the rest are near-supersets of their Windows twins for display), and
 * ISO-2022-JP (a 7-bit encoding that is valid UTF-8, so it never reaches
 * detection). `gbk` decodes as GB18030, which WHATWG defines as its superset.
 */
export const LEGACY_TEXT_ENCODINGS = [
  'windows-1252',
  'windows-1250',
  'windows-1251',
  'koi8-r',
  'windows-1253',
  'windows-1254',
  'windows-1255',
  'windows-1256',
  'windows-1257',
  'windows-1258',
  'windows-874',
  'shift_jis',
  'euc-jp',
  'gbk',
  'big5',
  'euc-kr',
] as const;

export type LegacyTextEncoding = (typeof LEGACY_TEXT_ENCODINGS)[number];

/** Every encoding the header menu offers: UTF-8 first, then the legacy ones. */
export const OFFERED_TEXT_ENCODINGS = ['utf-8', ...LEGACY_TEXT_ENCODINGS] as const;

export type OfferedTextEncoding = (typeof OFFERED_TEXT_ENCODINGS)[number];

/**
 * The name as people write it. Proper nouns, so not translated; the region
 * each one is for is (`document.encoding.region.<id>`).
 */
export const TEXT_ENCODING_NAMES: Readonly<Record<OfferedTextEncoding | 'utf-16le' | 'utf-16be', string>> = {
  'utf-8': 'UTF-8',
  'utf-16le': 'UTF-16 LE',
  'utf-16be': 'UTF-16 BE',
  'windows-1252': 'Windows-1252',
  'windows-1250': 'Windows-1250',
  'windows-1251': 'Windows-1251',
  'koi8-r': 'KOI8-R',
  'windows-1253': 'Windows-1253',
  'windows-1254': 'Windows-1254',
  'windows-1255': 'Windows-1255',
  'windows-1256': 'Windows-1256',
  'windows-1257': 'Windows-1257',
  'windows-1258': 'Windows-1258',
  'windows-874': 'Windows-874',
  shift_jis: 'Shift_JIS',
  'euc-jp': 'EUC-JP',
  gbk: 'GBK',
  big5: 'Big5',
  'euc-kr': 'EUC-KR',
};

/**
 * Is this an encoding the menu offers? The guard main puts in front of an
 * override that arrived over IPC: an untyped caller can send anything, and
 * `TextDecoder` would accept any of the WHATWG labels — including
 * `replacement`, which decodes every file to one U+FFFD.
 */
export function isOfferedTextEncoding(value: unknown): value is OfferedTextEncoding {
  return typeof value === 'string' && (OFFERED_TEXT_ENCODINGS as readonly string[]).includes(value);
}

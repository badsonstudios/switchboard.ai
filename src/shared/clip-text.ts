/**
 * Cutting text to a cap without cutting a character in half (#1715).
 *
 * `text.slice(0, n)` counts UTF-16 code units. A character outside the Basic
 * Multilingual Plane (every emoji, most CJK extension blocks) is TWO units, a
 * surrogate pair, and a cut that lands between them leaves a lone high
 * surrogate at the end, which every renderer shows as a broken-character box
 * (U+FFFD). In a notification that box is often the only thing anyone reads.
 *
 * Two shapes, because callers cap for two different reasons:
 *
 * - `clipCodeUnits` is the drop-in for `slice(0, n)` where the cap is a SIZE
 *   BOUND measured in `.length`: a platform's documented limit, a stored
 *   field's ceiling. The result still satisfies `.length <= max`; it is just
 *   one unit shorter when the last pair would have been split.
 * - `clipCodePoints` is for a cap that means "this many characters on screen":
 *   an emoji counts as one, so emoji-heavy text is not cut sooner than plain
 *   text. The result can be up to `2 * max` units long.
 *
 * KNOWN LIMIT: neither looks at grapheme clusters. A joined emoji sequence (a
 * family, a flag, a skin-tone modifier) can still be cut between its parts,
 * which shows as the parts rather than the whole. It never shows a broken box.
 * `Intl.Segmenter` would close that, at a cost the feed's hot paths do not
 * need to pay for a cosmetic difference.
 */

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/**
 * At most `max` UTF-16 code units of `text`, never ending on a high surrogate.
 *
 * Constant time. `text` is returned as-is when it already fits. A `max` of zero
 * or less gives `''` (unlike `slice`, a negative cap never counts from the end).
 */
export function clipCodeUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  if (!(max > 0)) return '';
  const end = isHighSurrogate(text.charCodeAt(max - 1)) ? max - 1 : max;
  return text.slice(0, end);
}

/**
 * At most `max` code points of `text`.
 *
 * Walks only as far as the cut, so a short cap on a long string costs the cap,
 * not the string. `text` is returned as-is when it already fits.
 */
export function clipCodePoints(text: string, max: number): string {
  // A string can never hold more code points than code units.
  if (text.length <= max) return text;
  if (!(max > 0)) return '';
  const limit = Math.floor(max); // a fractional cap rounds down, as `slice` does
  let units = 0;
  let points = 0;
  for (const ch of text) {
    if (points >= limit) return text.slice(0, units);
    units += ch.length;
    points++;
  }
  return text;
}

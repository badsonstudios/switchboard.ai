// Where a search hit is NOW (issue 2094, §5.37).
//
// The search reads the disk. A file open with unsaved text may have lines added or
// taken away above the hit, so its line number points at something else. Then the
// nearest line that still holds the found text is the place. When there is none the
// text was edited away, and the line number is the best that is left.
import type { FileSearchHit } from '../../../shared/ipc/file-search';

const BREAKS = /\r\n|\r|\n/;

export function placeOf(
  hit: Pick<FileSearchHit, 'line' | 'column' | 'text' | 'at'>,
  unsaved: string | null
): { readonly line: number; readonly column: number } {
  const same = { line: hit.line, column: hit.column };
  if (unsaved === null || hit.text === '') return same;
  const lines = unsaved.split(BREAKS);
  // not moved, and nothing changed in front of it: main's column is exact, also
  // when the same words are on the line twice
  if (lines[hit.line - 1]?.startsWith(hit.text, hit.column - 1 - hit.at)) return same;
  for (let away = 0; away < Math.max(lines.length, hit.line); away += 1) {
    for (const line of away === 0 ? [hit.line] : [hit.line - away, hit.line + away]) {
      const at = lines[line - 1]?.indexOf(hit.text) ?? -1;
      if (at !== -1) return { line, column: at + hit.at + 1 };
    }
  }
  return same;
}

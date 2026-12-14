// "Open this box at its change" (issue 1116): the Review map's click-through to
// the EXISTING diff view, which is the Changes tab.
//
// ⚠️ **NO NEW MECHANISM.** The Changes tab already reopens where a card left it
// (#562, `lib/diff-places`): the selected file, and the first visible line of
// the modified side. Writing that place and switching the view IS "open the
// file at the hunk" — the tab mounts, selects the file, and `MonacoDiff`
// scrolls to the line once the model is in. A second route into the diff
// viewer would be a second place for its edge cases to drift.
import { rememberDiffPlace } from '../diff-places';

/** Lines of context left above the change, so it is not glued to the top edge. */
export const LINES_ABOVE = 3;

/** The Changes tab's panel id (`panels.tsx`), the view a click switches to. */
export const CHANGES_PANEL_ID = 'diff';

export function openAtChange(
  cardId: string | undefined,
  setView: (id: string) => void,
  path: string,
  line: number
): void {
  // A card with no durable id has no place to write; the tab still opens, on
  // its file list, which is the honest fallback rather than a dead click.
  rememberDiffPlace(cardId, { selected: path, line: Math.max(1, line - LINES_ABOVE) });
  setView(CHANGES_PANEL_ID);
}

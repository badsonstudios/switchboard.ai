// How the document viewer's header folds into "…" in a narrow pane (#1408).
//
// The header is a single row — Back/Forward, then Rendered|Source|Split, Outline,
// Readable width, Open externally, Reveal in folder and pop-out — and none of it
// can shrink. When this was written the file's name, folder and session were on
// it too and a 348px pane needed 448px; since E43 step 2 those have a row of
// their own (`EditorBreadcrumb`), and Split has taken some of the room back.
//
// THE RULE IS THE DIFF TOOLBAR'S (`lib/diff-toolbar-fit`, #1384), not a second
// one: the same arithmetic, the same slack, the same "0×0 is not a measurement".
// What is specific to this header is only WHICH groups fold and in what order:
//
//   1. the file actions — Open externally, Reveal in folder. The widest pair,
//      and the least used: they leave the viewer.
//   2. the view controls — Rendered|Source|Split, Outline, Readable width.
//
// Never folded: Back/Forward and pop-out.
//
// So this file holds only what the fold needs that the diff toolbar does not:
// the thresholds at which two of the folded chips would not be on the row at
// all, which the "…" menu has to honour too.

/**
 * The pane widths under which `tokens.css` hides the Outline and Readable width
 * chips (`@container doc-pane (max-width: …)`, #1010 and #1404). A folded chip
 * lives in a menu that is NOT inside that container, so the menu asks the same
 * question in numbers — the CSS and these are pinned together by a test that
 * reads `tokens.css`.
 */
export const OUTLINE_CHIP_MAX_HIDDEN_PX = 420;
export const MEASURE_CHIP_MAX_HIDDEN_PX = 600;

/** Is a chip hidden by `@container doc-pane (max-width: <max>px)` at this pane width? */
export function chipHiddenAt(paneWidth: number, max: number): boolean {
  return paneWidth <= max;
}

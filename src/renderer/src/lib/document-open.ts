// "Open this file in the viewer", from anywhere in the renderer (P2-E16-02).
//
// §5.30 says a viewer opens "from wherever a path already appears" — a path in
// a Session-view block, the Changes tab's file list, the Files tree, a drop on
// the window, `Open file…` in the palette. Those surfaces have nothing in
// common: some are React components deep inside a dockview panel, some are
// command callbacks, and the thing that actually opens a panel is a
// `DockviewApi` held in a ref inside `SessionGrid`.
//
// So the seam is a module, not a prop and not a context. It is the same shape
// as `extensibility/registry-instance.ts` — one instance, set once during
// mount, read by whoever needs it — and it is chosen over threading a callback
// through `PanelContext` for a reason that outlives this item: every future
// caller (a feed block, a drop target, the §5.7 tree) would otherwise be
// another prop through another surface's props, and each of those is a shared
// file that a parallel worker is also editing.
//
// FAIL-OPEN: with no opener registered, `openDocument` reports false and does
// nothing. A click on a path before the grid is ready must not throw.

import { requestDocumentFocus, requestDocumentLine } from './document-reveal';

/**
 * What actually opens a panel — installed by `App` from the grid controller.
 *
 * `attributionCardId` is the CARD the request came from, when there was one
 * (P2-E16-03, §5.24): the viewer wears that session's accent and a `↳ session`
 * chip. It is
 * attribution, not ownership — the viewer outlives the session and belongs to
 * no group of its own — so it is optional at every call site, and the palette's
 * `Open file…` passes nothing on purpose.
 */
export type DocumentOpener = (absolutePath: string, attributionCardId?: string, side?: boolean) => void;

/** Where in the file, and where on screen. All optional. */
export interface DocumentOpenHow {
  /** put this line in view, with the cursor on it (`lib/document-reveal`) */
  readonly line?: number;
  readonly column?: number;
  /** in a group beside the documents already open, not among them (issue 2093) */
  readonly side?: boolean;
  /** give the file the keyboard once it is on screen */
  readonly focus?: boolean;
}

let opener: DocumentOpener | null = null;

/**
 * `folder` + git's forward-slash relative path, in the folder's own spelling.
 *
 * git reports `src/main/index.ts` on every platform; main resolves whatever it is
 * handed, so the only thing that matters is that the two halves are joined with a
 * separator the OS will accept — and both accept `/` on Windows. (Moved here from
 * `ScmSidebar` when the diff panel's Open file (#1384) became its second caller.)
 */
export function joinFolderPath(folder: string, relative: string): string {
  const sep = folder.includes('\\') && !folder.includes('/') ? '\\' : '/';
  return `${folder.replace(/[\\/]+$/, '')}${sep}${relative}`;
}

/** Install (or, with null, remove) the opener. Called from App's mount effect. */
export function setDocumentOpener(next: DocumentOpener | null): void {
  opener = next;
}

/** Is there somewhere to open a document right now? */
export function canOpenDocuments(): boolean {
  return opener !== null;
}

/**
 * Open `absolutePath` in a document viewer.
 *
 * Returns false when nothing is listening, so a caller can leave its own
 * affordance disabled rather than offering a click that does nothing.
 */
/**
 * THE SECOND ARGUMENT IS A CARD ID, AND SINCE #1055 IT IS NAMED FOR ONE.
 *
 * §5.24 attribution is resolved by `sessionStore.getCardTitle` /
 * `getCardAccent`, which match on `sessions[].id` — the card id. A LIVE session
 * id resolves to nothing there, and "nothing" is exactly what absence looks
 * like: the chip is simply not drawn, the viewer works, and nobody reports it.
 *
 * Every hop on this path used to call the value `sessionId`, and it went wrong
 * three times because of the name alone: two call sites passed
 * `PanelContext.sessionId` (*"the LIVE session id — churns on resume"*) and
 * attributed nothing for months, and a reviewer read the name on a correct call
 * site and had it removed. A fourth was found doing the rename — the History
 * tab was passing the live id into a diff target, harmlessly only because no
 * diff panel reads it yet.
 *
 * ONE PLACE STILL SAYS `sessionId`, ON PURPOSE: the dockview panel's persisted
 * `params.sessionId`. See `openDocumentPanel` in `SessionGrid.tsx`.
 */
export function openDocument(
  absolutePath: string,
  attributionCardId?: string,
  how: DocumentOpenHow = {}
): boolean {
  if (!opener || typeof absolutePath !== 'string' || absolutePath.length === 0) return false;
  try {
    // THE ONE ROUTE for "this file at this line": left for the viewer before the
    // open, so one that already shows the file and one about to mount both take it
    if (how.line !== undefined) requestDocumentLine(absolutePath, how.line, Date.now(), how.column);
    if (how.side) opener(absolutePath, attributionCardId, true);
    else opener(absolutePath, attributionCardId);
    if (how.focus) requestDocumentFocus(absolutePath);
    return true;
  } catch {
    // The grid throwing must not take the surface that asked with it.
    return false;
  }
}

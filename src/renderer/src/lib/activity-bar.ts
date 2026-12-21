// The activity bar's state (E43 step 1, DESIGN §5.37) — the rules, not the
// rendering. The bar is the thin strip at the window's far left; each icon on
// it is a view that can fill the left column.
//
// THE SESSIONS LIST IS ONE OF THOSE VIEWS, AND THE ONE THAT CAN LIVE SOMEWHERE
// ELSE. Since #1143 it is either the rail down the left or a strip across the
// top, and it can be put away in both. So two questions are kept apart: is the
// sessions list put away, and is ANOTHER view over the left column. The first
// two fields keep their saved keys and their meaning from before the bar
// existed, which is why no saved layout changes on upgrade.
import type { SessionsPlacement } from './sessions-placement';

/** An `activity-view` contribution's id. Open: whatever is registered. */
export type ActivityViewId = string;

/** The sessions list: the one view the host treats specially (see above). */
export const SESSIONS_VIEW: ActivityViewId = 'sessions';
export const EXPLORER_VIEW: ActivityViewId = 'explorer';
export const SEARCH_VIEW: ActivityViewId = 'search';

/** the ui-blob key `view` is stored under, beside `railHidden` */
export const ACTIVITY_VIEW_KEY = 'activityView';

export interface LeftColumnState {
  /** where the sessions are listed (#1143) */
  readonly placement: SessionsPlacement;
  /** the sessions list is put away, wherever it is listed */
  readonly listHidden: boolean;
  /** the view over the left column that is NOT the sessions list, or null */
  readonly view: ActivityViewId | null;
}

/** Can the user see the sessions list right now, in either placement? */
export function listShown(s: LeftColumnState): boolean {
  if (s.listHidden) return false;
  return s.placement === 'top' || s.view === null;
}

/** What fills the left column, or null when it is collapsed. */
export function columnView(s: LeftColumnState): ActivityViewId | null {
  if (s.view !== null) return s.view;
  return s.placement === 'left' && listShown(s) ? SESSIONS_VIEW : null;
}

/** Is this view's icon lit? */
export function viewShown(s: LeftColumnState, id: ActivityViewId): boolean {
  return id === SESSIONS_VIEW ? listShown(s) : s.view === id;
}

/** Show or put away the sessions list: its icon, and Ctrl+B. */
export function toggleList(s: LeftColumnState): LeftColumnState {
  if (listShown(s)) return { ...s, listHidden: true };
  // listed down the left, it needs the column back from whatever has it
  return { ...s, listHidden: false, view: s.placement === 'left' ? null : s.view };
}

/** What one click on an activity-bar icon does. */
export function toggleView(s: LeftColumnState, id: ActivityViewId): LeftColumnState {
  if (id === SESSIONS_VIEW) return toggleList(s);
  if (s.view !== id) return { ...s, view: id };
  // Clicking the view that is showing COLLAPSES the column. Down the left that
  // has to put the sessions list away too, or the list would drop into the
  // space the user just asked to have back.
  return { ...s, view: null, listHidden: s.placement === 'left' ? true : s.listHidden };
}

/** List the sessions somewhere, shown or put away (the title bar, Settings). */
export function placeList(
  s: LeftColumnState,
  placement: SessionsPlacement,
  hidden: boolean
): LeftColumnState {
  return { placement, listHidden: hidden, view: placement === 'left' && !hidden ? null : s.view };
}

/**
 * The stored view, as one this build can show.
 *
 * The ui blob may have been written by a newer build with more views, so an id
 * nothing answers to reads as "no other view", never as an empty column.
 */
export function storedView(raw: unknown, available: readonly ActivityViewId[]): ActivityViewId | null {
  return typeof raw === 'string' && raw !== SESSIONS_VIEW && available.includes(raw) ? raw : null;
}

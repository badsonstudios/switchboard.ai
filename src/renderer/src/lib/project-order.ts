// Where a project goes when it is moved in the Sessions list (#1714).
//
// The projects are drawn in the order main keeps them, and main moves one by
// being told "put it just BEFORE this other one, or last" (`projects:move`).
// These turn the two gestures, a step from the menu and a drop from a drag, into
// that answer.
//
// `null` means THERE IS NOTHING TO DO: it is already at that end, was dropped
// where it already sits, or is not in the list. The caller uses that to grey the
// menu item and to draw no drop line, so an offer that would do nothing is never
// made.
//
// Pure, because "one above" and "just after" are each one off-by-one away from
// wrong, and the wrong answer here is silent: the project lands one place off and
// looks as if the drag was sloppy.

/** What `projects:move` is asked for. `beforeId: null` is "last". */
export interface ProjectMove {
  id: string;
  beforeId: string | null;
}

/** One step up or down the list: the menu's Move up / Move down. */
export function stepProject(ids: readonly string[], id: string, direction: 'up' | 'down'): ProjectMove | null {
  const at = ids.indexOf(id);
  if (at < 0) return null;
  if (direction === 'up') return at === 0 ? null : { id, beforeId: ids[at - 1] };
  if (at === ids.length - 1) return null;
  // "down one" is "before the one after the next", or last, if the next one is
  // the end of the list
  return { id, beforeId: ids[at + 2] ?? null };
}

/** A project dropped on the top (`after: false`) or the bottom half of another one's card. */
export function dropProject(
  ids: readonly string[],
  id: string,
  targetId: string,
  after: boolean
): ProjectMove | null {
  const from = ids.indexOf(id);
  const target = ids.indexOf(targetId);
  if (from < 0 || target < 0 || id === targetId) return null;
  // the slot, counted in the list as it is now: 0 is above the first one
  const slot = after ? target + 1 : target;
  // on either side of where it already sits: nothing would move
  if (slot === from || slot === from + 1) return null;
  return { id, beforeId: ids[slot] ?? null };
}

/**
 * The list as it will be once `move` has landed: what main answers when it
 * takes the move. `null` when the move names an id that is not in the list.
 */
export function movedProjects(ids: readonly string[], move: ProjectMove): string[] | null {
  if (!ids.includes(move.id)) return null;
  const rest = ids.filter((x) => x !== move.id);
  if (move.beforeId === null) return [...rest, move.id];
  const at = rest.indexOf(move.beforeId);
  if (at < 0) return null;
  return [...rest.slice(0, at), move.id, ...rest.slice(at)];
}

/**
 * A move from the keyboard waiting for main's answer. `from` is the order it was
 * asked from, `to` the order it asked for (issue 1731).
 */
export interface PendingMove {
  id: string;
  from: string;
  to: readonly string[] | null;
}

/** ids are UUIDs main minted, so a comma cannot occur inside one */
export const orderKey = (ids: readonly string[]): string => ids.join(',');

export function pendingMoveOf(ids: readonly string[], move: ProjectMove): PendingMove {
  return { id: move.id, from: orderKey(ids), to: movedProjects(ids, move) };
}

/**
 * Did the order that arrived come from this move? Compared over the ids both
 * lists have: a project added or removed while the move was on its way does not
 * make a move that landed look refused. A refused move leaves the moved one where
 * it was, so the order then differs from `to`, and the change that arrived is
 * somebody else's (issue 1731).
 */
export function moveLanded(p: PendingMove, now: readonly string[]): boolean {
  if (!p.to || !now.includes(p.id)) return false;
  const want = p.to;
  const shared = (xs: readonly string[], other: readonly string[]): string[] => xs.filter((x) => other.includes(x));
  return orderKey(shared(want, now)) === orderKey(shared(now, want));
}

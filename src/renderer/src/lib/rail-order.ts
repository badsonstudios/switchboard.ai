// THE ORDER OF THE PLAIN SESSIONS (#559, §5.8): the one the user arranged by hand.
//
// Three layers, applied in this order (`railOrder` in lib/list-order):
//
//   1. THE USER'S ORDER. The ids they arranged come first, in that order; a
//      session opened after that follows, in arrival order. One list since issue
//      2257: before that there was one per group, and `lib/plain-order` makes the
//      first list out of those.
//   2. PINNED FIRST, applied after it. A pinned session forms a leading block:
//      you reorder freely among the pinned and freely among the others, and no
//      drag moves a session across the boundary. Dragging an unpinned row ABOVE a
//      pinned one lands it at the top of the UNPINNED block; when it is there
//      already, `planReorder` answers `null` and no line is drawn: a drop that
//      would snap back is never offered.
//   3. NESTING (#951): a session started for another stands under it.
//
// The list never sorts by attention. That is what Needs you and Ctrl+Space are.
//
// Stored in the ui blob (`plainOrder`), by CARD id: a live session id changes on
// every resume.
import { LineageMap, NestedIds, nestWithin, NO_LINEAGE } from './dispatch-lineage';
import { NO_PINS, PinSet, sortPinnedFirst } from './pinning';
import { withoutCircles } from './session-tree';
import { insertIndex } from './strip-drag';

/** Nothing arranged. SHARED: the store's first value must be ONE stable object. */
export const NO_PLAIN_ORDER: readonly string[] = [];

/** ui-blob key: an arrangement survives a relaunch */
export const PLAIN_ORDER_KEY = 'plainOrder';

/**
 * The sessions in the order the user arranged.
 *
 * Known ids first, in the stored order; anything the stored order has never
 * heard of — a session opened since — after them, in the order it arrived.
 * A stored id with no member is skipped rather than leaving a hole: an order
 * outlives the sessions it names, and a prune that has not run yet must not
 * cost the user their arrangement.
 *
 * Returns the SAME array when there is nothing to do, so React and the store's
 * identity checks both see an untouched list as untouched.
 */
export function applyManualOrder<T extends { id: string }>(
  members: T[],
  order: readonly string[] | undefined
): T[] {
  if (!order || order.length === 0 || members.length < 2) return members;
  const rank = new Map<string, number>();
  order.forEach((id, i) => rank.set(id, i));
  // none of these was ever arranged: hand the very same array back
  if (!members.some((m) => rank.has(m.id))) return members;
  const known: T[] = [];
  const fresh: T[] = [];
  for (const m of members) (rank.has(m.id) ? known : fresh).push(m);
  known.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  return [...known, ...fresh];
}

/** ids through lib/pinning's one sort rule. Ids and not rows because that is
 *  what an order IS here; the mapping is cheaper than a second copy of the
 *  rule, and a second copy is how "sorts first" ends up meaning two things. */
function pinnedFirstIds(ids: readonly string[], pins: PinSet, pms: ReadonlySet<string>): string[] {
  return sortFirst(
    ids.map((id) => ({ id })),
    pins,
    pms
  ).map((o) => o.id);
}

/** No PM sessions: the common case, and one shared value for it. */
export const NO_PMS: ReadonlySet<string> = new Set<string>();

/**
 * What stands first whatever the user arranged: the pinned
 * sessions, then the PM sessions (issue 2144: a PM session is first in its
 * project, because it speaks for the sessions listed under it). A pin is the
 * user's own word, so it still wins. Stable, and the same array when there is
 * nothing to lift.
 */
export function sortFirst<T extends { id: string }>(members: T[], pins: PinSet, pms: ReadonlySet<string>): T[] {
  const pinned = sortPinnedFirst(members, pins);
  if (pms.size === 0 || !pinned.some((m) => pms.has(m.id) && !pins.has(m.id))) return pinned;
  const rank = (m: T): number => (pins.has(m.id) ? 0 : pms.has(m.id) ? 1 : 2);
  return [...pinned].sort((a, b) => rank(a) - rank(b));
}

/**
 * LAYER 4 (#951): dispatch nesting, applied so it cannot cross the
 * pinned/unpinned boundary.
 *
 * ⚠️ `ids` MUST ALREADY BE PIN-SORTED. The boundary is found as the first
 * unpinned id, which is only the boundary in a list `sortPinnedFirst` has been
 * through — the same precondition `SessionsRail`'s `bucketRows` rests on when it
 * lifts the pinned prefix into the sticky block. Both callers here sort
 * immediately before calling.
 *
 * Splitting first and nesting each side separately is what enforces §5.8 rather
 * than merely hoping for it: `nestWithin` only ever adopts a parent that is IN
 * THE RUN IT WAS HANDED, so a child on the other side of the boundary is not
 * found, stays where it is, and — because depth comes out of the placement — is
 * reported at depth 0 with no connector. There is no second check to keep in
 * step.
 *
 * `lib/list-order`' `railOrder` and `planReorder` below both come through here, which
 * is the property that matters: what the rail paints and what a drag is planned
 * against are the same function, so a drop can never be offered at a position the
 * rail would immediately undo.
 *
 * `carried` (issue 2183): sessions another session STARTED. A pinned starter
 * takes these with it, as a pinned PM session does: they are its tree, and the
 * pin is on the tree's top. The other way round the pin still wins: a pinned
 * one leaves an unpinned starter and stands at the top.
 */
export function nestPinAware(
  ids: readonly string[],
  pins: PinSet,
  lineage: LineageMap,
  carried: ReadonlySet<string> = NO_CARRIED
): NestedIds {
  if (lineage.size === 0 || ids.length < 2) return { ids, depth: EMPTY_DEPTH };
  const cut = ids.findIndex((id) => !pins.has(id));
  if (cut > 0 && carried.size > 0) {
    // one pass over the whole list, with the links that may not cross taken
    // out: the pinned tops are first in it, each with everything it carries
    const kept = new Map(
      [...lineage].filter(([c, p]) => pins.has(c) === pins.has(p) || (carried.has(c) && !pins.has(c)))
    );
    return nestWithin(ids, withoutCircles(kept));
  }
  // no pinned prefix, or nothing BUT one: there is only one block, so the split
  // would be a copy of the list and a merge of one map
  if (cut <= 0) return nestWithin(ids, lineage);
  const head = nestWithin(ids.slice(0, cut), lineage);
  const tail = nestWithin(ids.slice(cut), lineage);
  const depth = new Map(head.depth);
  for (const [id, d] of tail.depth) depth.set(id, d);
  return { ids: [...head.ids, ...tail.ids], depth: depth.size > 0 ? depth : EMPTY_DEPTH };
}

/** Nothing another session started. */
export const NO_CARRIED: ReadonlySet<string> = new Set<string>();

/** Shared for the identity reason `NO_PLAIN_ORDER` is shared. */
const EMPTY_DEPTH: ReadonlyMap<string, number> = new Map<string, number>();

/**
 * How many painted rows this row's SUBTREE covers — itself, plus the nested rows
 * under it (#951). `1` for an ordinary row, which is every row on a workspace
 * that has never dispatched.
 *
 * ⚠️ WHY A STEP NEEDS THIS AT ALL, and it is not an optimisation. The row
 * immediately below an author is its own child, so "move down one" computed
 * naively aims at the position the author already occupies — the nesting pass
 * puts the child straight back underneath — and `planReorder` correctly answers
 * `null`. The visible symptom would be **Move down greyed out on any session that
 * has dispatched one**, with no reason a user could see. Stepping over the
 * subtree is what "down one" means in every tree a human has ever reordered.
 *
 * `displayIds` must be the list AS PAINTED, `nestPinAware`'s own precondition —
 * the span is read off the depths that pass computes, so a list in some other
 * order would measure a run that is not on screen.
 */
export function subtreeSpan(
  displayIds: readonly string[],
  cardId: string,
  lineage: LineageMap,
  pins: PinSet = NO_PINS,
  carried: ReadonlySet<string> = NO_CARRIED
): number {
  if (lineage.size === 0) return 1;
  const at = displayIds.indexOf(cardId);
  if (at < 0) return 1;
  const { depth } = nestPinAware(displayIds, pins, lineage, carried);
  const base = depth.get(cardId) ?? 0;
  let span = 1;
  while (at + span < displayIds.length && (depth.get(displayIds[at + span]) ?? 0) > base) span++;
  return span;
}

/** Do these two id lists say the same thing? */
function same(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/**
 * What the order becomes when `cardId` is dropped at `toIndex`, or
 * `null` when the answer is "nothing changes".
 *
 * `displayIds` is the list EXACTLY AS PAINTED — pins already promoted —
 * because that is the list the user is dragging in, and an operation computed
 * against a list nobody can see is an operation that lands somewhere else.
 *
 * `toIndex` is an insertion point in that painted list with the dragged row
 * REMOVED (0 = first, `length - 1` = last), which is the index a drop-above /
 * drop-below hit test naturally produces.
 *
 * The pin sort is re-applied to the result, which is what makes §5.8 win: a
 * move that would cross the pinned/unpinned boundary is settled back to the
 * near side of it, and a move that pinning would undo entirely comes back as
 * `null` — no write, no announcement, and (in the rail) no insertion line
 * offering it. Because the input was already pin-sorted, re-sorting is
 * idempotent for every move that does not touch the boundary, so this costs
 * nothing except the cases it exists to catch.
 *
 * ⚠️ AND THE NESTING IS RE-APPLIED AFTER IT (#951), for exactly the same reason
 * and with exactly the same consequence. A drag that would tear a dispatched
 * session off the session that dispatched it settles straight back beside it and
 * therefore answers `null`: no write, and no insertion line offering a drop that
 * would visibly snap back. Dragging the PARENT moves its whole subtree, because
 * the pass rebuilds it under the parent's new position — which is what a user
 * dragging a row with children under it means by the gesture.
 */
export function planReorder(
  displayIds: readonly string[],
  cardId: string,
  toIndex: number,
  pins: PinSet = NO_PINS,
  /** #951's dispatch nesting — see `nestPinAware` */
  lineage: LineageMap = NO_LINEAGE,
  /** the PM sessions, which stand first — see `sortFirst` */
  pms: ReadonlySet<string> = NO_PMS,
  /** the ones another session started — see `nestPinAware` */
  carried: ReadonlySet<string> = NO_CARRIED
): string[] | null {
  const from = displayIds.indexOf(cardId);
  if (from < 0) return null;
  const rest = displayIds.filter((id) => id !== cardId);
  const at = Math.max(0, Math.min(rest.length, Math.trunc(toIndex)));
  const moved = [...rest.slice(0, at), cardId, ...rest.slice(at)];
  const settled = nestPinAware(pinnedFirstIds(moved, pins, pms), pins, lineage, carried).ids;
  // Copied on the way out because `NestedIds.ids` is readonly and a plan is a list
  // its caller persists: handing back the pass's own array would let an order
  // be mutated behind the function that computed it.
  return same(settled, displayIds) ? null : [...settled];
}

/** A place in the list: on this side of this row. */
export interface DropSpot {
  rowId: string;
  edge: 'before' | 'after';
}

/**
 * What a dragged row does when it is let go on this side of `spot.rowId`: the
 * new order, and where to draw the line that says so. `null` when
 * nothing would change.
 *
 * ONE ANSWER FOR BOTH (issue 2188). A row lands among its own siblings, which
 * is not always where the pointer is: one dragged out of its starter's tree
 * settles at the end of it, and one let go between a starter and its first
 * session settles past the last of them. So the line is read off the order that
 * will be written, and never off the pointer.
 *
 * `line` names a row at the dragged one's own level, so the line is drawn as
 * far in as the row will be. `after` a row that has others under it is after
 * all of those.
 */
export function planDrop(
  displayIds: readonly string[],
  cardId: string,
  spot: DropSpot,
  pins: PinSet = NO_PINS,
  lineage: LineageMap = NO_LINEAGE,
  pms: ReadonlySet<string> = NO_PMS,
  carried: ReadonlySet<string> = NO_CARRIED
): { ids: string[]; line: DropSpot } | null {
  // a row let go on ITSELF has no position to be relative to: with it taken out
  // of the list there is no index to find, and "not found" reads as "the end"
  if (cardId === spot.rowId || !displayIds.includes(spot.rowId)) return null;
  const to = insertIndex(displayIds, cardId, spot.rowId, spot.edge);
  const ids = planReorder(displayIds, cardId, to, pins, lineage, pms, carried);
  if (!ids) return null;
  const { depth } = nestPinAware(ids, pins, lineage, carried);
  const level = (i: number): number => depth.get(ids[i]) ?? 0;
  const at = ids.indexOf(cardId);
  /** the nearest row at its level that way, unless its starter's tree ends first */
  const sibling = (step: -1 | 1): string | undefined => {
    let i = at + step;
    while (i >= 0 && i < ids.length && level(i) > level(at)) i += step;
    return i >= 0 && i < ids.length && level(i) === level(at) ? ids[i] : undefined;
  };
  const above = sibling(-1);
  const below = sibling(1);
  const lines: DropSpot[] = [];
  if (above !== undefined) lines.push({ rowId: above, edge: 'after' });
  if (below !== undefined) lines.push({ rowId: below, edge: 'before' });
  // the row under the pointer when it is one of the two; else the one that is on
  // the same side of the pinned block, which stays put while the list scrolls
  const line =
    lines.find((l) => l.rowId === spot.rowId && l.edge === spot.edge) ??
    lines.find((l) => pins.has(l.rowId) === pins.has(cardId)) ??
    lines[0];
  // an order that changed has a sibling in it; without one there is nothing to show
  return line ? { ids, line } : null;
}

/**
 * One step up (`-1`) or down (`+1`) — the keyboard's whole vocabulary here.
 *
 * `null` at the ends, and `null` at the pinned/unpinned boundary, which is the
 * same answer for the same reason: the menu item reads this to decide whether
 * it is `aria-disabled`, so "can't" is computed by the rule rather than by a
 * second guess at the rule's edges.
 */
export function stepReorder(
  displayIds: readonly string[],
  cardId: string,
  delta: -1 | 1,
  pins: PinSet = NO_PINS,
  lineage: LineageMap = NO_LINEAGE,
  pms: ReadonlySet<string> = NO_PMS,
  carried: ReadonlySet<string> = NO_CARRIED
): string[] | null {
  const from = displayIds.indexOf(cardId);
  if (from < 0) return null;
  // ⚠️ BOTH DIRECTIONS NEED THE SUBTREE, and the first draft only adjusted DOWN on
  // the reasoning that "the rows above a subtree are not inside it" — which is
  // false, and review caught it. Moving DOWN, the row in the way is your own
  // child; moving UP, the row in the way is somebody ELSE's child, and landing
  // between a parent and its child is a position the nesting pass immediately
  // undoes. Both produce `planReorder` → `null`, i.e. a command greyed out for no
  // reason a user can see. So a step always aims at a SIBLING boundary:
  //
  //   down  past the end of my own subtree
  //   up    to the top of the sibling immediately above me, whose subtree the
  //         rows in between are (issue 2183: at any depth, not only the top)
  //
  // The span is 1 and the walk is a single decrement for every row on a workspace
  // that has never dispatched, so this is the arithmetic it has always been.
  const to =
    delta === 1
      ? from + subtreeSpan(displayIds, cardId, lineage, pins, carried)
      : siblingAbove(displayIds, from, lineage, pins, carried);
  return planReorder(displayIds, cardId, to, pins, lineage, pms, carried);
}

/**
 * The index of the row's nearest SIBLING above it.
 *
 * `from - 1` on a workspace with no lineage. Otherwise it walks back over the
 * rows nested deeper than this one to the row they belong to, so "move up"
 * lands ABOVE that whole group rather than inside it. `from` itself, a move
 * that changes nothing, when the row above is its own parent.
 */
function siblingAbove(
  displayIds: readonly string[],
  from: number,
  lineage: LineageMap,
  pins: PinSet,
  carried: ReadonlySet<string>
): number {
  if (lineage.size === 0 || from <= 0) return from - 1;
  const { depth } = nestPinAware(displayIds, pins, lineage, carried);
  const own = depth.get(displayIds[from]) ?? 0;
  let at = from - 1;
  while (at > 0 && (depth.get(displayIds[at]) ?? 0) > own) at--;
  return (depth.get(displayIds[at]) ?? 0) < own ? from : at;
}

/** The stored order, made usable: card ids, each once (the first place wins). Anything else is skipped (§4, fail-open). */
export function plainOrderFrom(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((id): id is string => typeof id === 'string' && id !== ''))];
}

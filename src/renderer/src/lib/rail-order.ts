// MANUAL RAIL ORDER (#559, §5.8) — the order the user arranged by hand.
//
// Dan, dogfooding v0.6.0: dragging a session that is already in a group should
// move it UP or DOWN inside that group, not only between groups. So the rail
// gains a second, weaker authority over order — one the user writes, one that
// survives relaunch, and one that has to say out loud how it sits beside the
// two rules §5.8 already gave the rail.
//
// ── WHERE IT SITS, AND WHY (the decision #559 delegated) ────────────────────
//
// Three layers, applied in this order, and only the middle one is new:
//
//   1. BUCKET ORDER — persistent groups in their stored order, then the
//      emergent auto-groups, then the loose sessions (lib/groups' railOrder).
//      A manual order NEVER crosses a bucket: it is a list per group, exactly
//      as the request was worded.
//   2. MANUAL ORDER — this module. Within one bucket, the ids the user
//      arranged come first in the order they arranged them; a session that
//      arrived after the arrangement follows, in arrival order. That is what
//      "plus the new one at the bottom" means in every list a human has ever
//      dragged.
//   3. PINNED FIRST — unchanged, and still applied LAST (lib/pinning's
//      `sortPinnedFirst`, called by railOrder).
//
// (#951 added a FOURTH, after the pin sort: dispatch nesting, `lib/dispatch-
// lineage`'s `nestWithin`. It reads as a fourth layer here and as one extra rule
// in `planReorder` below; that module's header carries the decision and the
// reason it goes last rather than anywhere else.)
//
// Layer 3 last is the whole of the interaction question, so: **§5.8's "a
// pinned session sorts first in the rail" wins over a manual order.** A pinned
// session forms a leading block inside its group; you reorder freely among the
// pinned block and freely among the unpinned block, and no drag moves a session
// across the boundary between them. Those are VS Code's pinned-tab
// semantics, they are what §5.8's PROTECTION framing already promises ("pinning
// protects existence and position"), and they are the only reading under which
// the shipped pinning e2e stays true. The alternative — a drag beating a pin —
// would have made "sorts first" mean "sorts first until someone drags", which
// is a rule with an exception nobody wrote down.
//
// What that costs at the boundary is spelled out rather than left to the
// arithmetic, because it is the one thing a user will do by accident: dragging
// an unpinned row ABOVE a pinned one lands it at the top of the UNPINNED block
// instead. The gesture still does the most it legally can — "drag it to the
// top" keeps meaning something in a group that happens to hold a pin — and the
// pin is not displaced. Only when that is already where the row was does
// `planReorder` answer `null`, and the rail then draws no insertion line at
// all: a drop that would visibly snap back is never offered.
//
// ── AND ATTENTION? ──────────────────────────────────────────────────────────
//
// It does not compete, and that is a fact about the app rather than a decision
// taken here: **the rail has never sorted by attention.** §5.8's attention
// ordering is two OTHER lists — the Ctrl+Space queue (lib/queue) and the
// urgency strip — plus the loud row treatment (lib/rail-view's `needsYou`),
// which changes how a row LOOKS and never where it is. A manual order therefore
// takes nothing away from attention routing: a session that needs you is still
// tinted, still barred, still next in the queue, wherever you filed it. If a
// future item ever does sort the rail by attention, this module is the baseline
// it should sort — not the other way round.
//
// ── WHAT IS PERSISTED, AND WHERE ────────────────────────────────────────────
//
// The ui blob (P2-E15-06 / §5.25), which is the WORKSPACE STORE over IPC and
// deliberately not localStorage: the packaged renderer's loopback origin
// changes port every launch, so a localStorage order would reset every run —
// the exact bug E15-06 was filed for. Keyed by CARD id, like pins,
// presentation, policies and layout, because a live session id churns on every
// resume and an order keyed by one would shuffle itself on restart.
import { LineageMap, NestedIds, nestWithin, NO_LINEAGE } from './dispatch-lineage';
import { NO_PINS, PinSet, sortPinnedFirst } from './pinning';
import { withoutCircles } from './session-tree';
import { insertIndex } from './strip-drag';

/** bucket key -> the card ids in that bucket, in the order the user left them */
export type ManualOrder = ReadonlyMap<string, readonly string[]>;

/**
 * The empty order — SHARED, for the reason `NO_PINS` is: the store's initial
 * value must be ONE stable object or every `useSyncExternalStore` snapshot over
 * it re-renders for ever.
 */
export const NO_ORDER: ManualOrder = new Map<string, readonly string[]>();

/** ui-blob key (§5.25: an arrangement survives relaunch). */
export const ORDER_KEY = 'railOrder';

/**
 * The bucket key for the trailing "everything else" list.
 *
 * These three functions are the ONE definition of a bucket key, and they must
 * keep matching the `key` the rail hands `groupCard` — the order is stored
 * under it, the drop handler looks it up by it, and two spellings of the same
 * bucket would persist an arrangement the rail never reads back. `railOrder`
 * builds the keyed map from here for exactly that reason.
 */
export const LOOSE_BUCKET = 'ungrouped';

/** A persistent group's bucket key is its id — a function so the call sites
 *  read the same as the other two rather than reaching for `g.id` raw. */
export const groupBucket = (groupId: string): string => groupId;

/** An emergent repo/folder group's bucket key (E12-05). */
const AUTO_PREFIX = 'auto:';
export const autoBucket = (autoKey: string): string => `${AUTO_PREFIX}${autoKey}`;

/**
 * What to call a bucket in a sentence somebody is going to read out loud.
 *
 * THE INVERSE OF THE THREE BUILDERS ABOVE, and it lives beside them for the same
 * reason they live together. The rail had this as a local `bucketName`, which was
 * fine while the rail's own menu was the only thing that spoke; #581 gave the
 * `Mod+Alt+Arrow` CHORD a voice from outside the rail, and a second copy of "what
 * is this bucket called" is exactly how two paths for one gesture end up
 * announcing different words for the same move. §5.32's rule (a) is about that
 * drift for the state change; this is the same rule applied to the sentence.
 *
 * `looseLabel` is passed in rather than resolved here so the module stays free of
 * i18next — the caller has a `t`, and this has the bucket rules.
 */
export function bucketLabel(
  bucket: string,
  groups: ReadonlyArray<{ id: string; name: string }>,
  looseLabel: string,
  /** what a project's "somewhere in this repo" section is called (#1637) */
  unplacedLabel: string = looseLabel
): string {
  const g = groups.find((x) => x.id === bucket);
  if (g) return g.name;
  // a project's worktree (E42, #1637): `project:<id>:<path key>`. The worktree
  // folder's name is what its section shows beside the branch; '' is the
  // "somewhere in this repo" section, which has no folder to name.
  if (bucket.startsWith('project:')) {
    const rest = bucket.slice('project:'.length);
    const path = rest.slice(rest.indexOf(':') + 1);
    return path.split('/').pop() || unplacedLabel;
  }
  if (bucket.startsWith(AUTO_PREFIX)) {
    // the same trim the auto-group's own header does, so the words in the
    // announcement are the words on the card
    const leaf = bucket
      .slice(AUTO_PREFIX.length)
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop();
    // `|| bucket` and not `?? bucket`: a session opened at a DRIVE ROOT has no
    // leaf, and `pop()` hands back the empty string rather than undefined — so
    // the nullish form would have announced a move into nothing at all. The key
    // is ugly to read out; silence dressed as a sentence is worse.
    return leaf || bucket;
  }
  return looseLabel;
}

/**
 * One bucket's members, in the order the user arranged.
 *
 * Known ids first, in the stored order; anything the stored order has never
 * heard of — a session opened since — after them, in the order it arrived.
 * A stored id with no member is skipped rather than leaving a hole: an order
 * outlives the sessions it names, and a prune that has not run yet must not
 * cost the user their arrangement.
 *
 * Returns the SAME array when there is nothing to do, so React and the store's
 * identity checks both see an untouched bucket as untouched.
 */
export function applyManualOrder<T extends { id: string }>(
  members: T[],
  order: readonly string[] | undefined
): T[] {
  if (!order || order.length === 0 || members.length < 2) return members;
  const rank = new Map<string, number>();
  order.forEach((id, i) => rank.set(id, i));
  // nothing in this bucket was ever arranged: hand the very same array back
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
 * What stands at the front of a bucket whatever the user arranged: the pinned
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
 * lifts a bucket's pinned prefix into the sticky block. Both callers here sort
 * immediately before calling.
 *
 * Splitting first and nesting each side separately is what enforces §5.8 rather
 * than merely hoping for it: `nestWithin` only ever adopts a parent that is IN
 * THE RUN IT WAS HANDED, so a child on the other side of the boundary is not
 * found, stays where it is, and — because depth comes out of the placement — is
 * reported at depth 0 with no connector. There is no second check to keep in
 * step.
 *
 * `lib/groups`' `railOrder` and `planReorder` below both come through here, which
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

/** Shared for the identity reason `NO_ORDER` is shared. */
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
 * `displayIds` must be the bucket AS PAINTED, `nestPinAware`'s own precondition —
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
 * What the bucket's order becomes when `cardId` is dropped at `toIndex`, or
 * `null` when the answer is "nothing changes".
 *
 * `displayIds` is the bucket EXACTLY AS PAINTED — pins already promoted —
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
  // its caller persists: handing back the pass's own array would let a bucket order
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
 * bucket's new order, and where to draw the line that says so. `null` when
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

/**
 * Record one bucket's order.
 *
 * Returns the SAME map when nothing changed — identity is the store's change
 * signal, and a no-op write would re-derive rail order and re-render every row.
 * A bucket of fewer than two sessions stores nothing and DROPS what it had:
 * there is no arrangement to remember about a list of one, and a workspace must
 * not accrete a record per bucket it ever painted.
 */
export function withBucketOrder(
  order: ManualOrder,
  bucket: string,
  ids: readonly string[]
): ManualOrder {
  const prior = order.get(bucket);
  if (ids.length < 2) {
    if (!prior) return order;
    const next = new Map(order);
    next.delete(bucket);
    return next;
  }
  if (prior && same(prior, ids)) return order;
  const next = new Map(order);
  next.set(bucket, [...ids]);
  return next;
}

/**
 * Drop ids for cards that no longer exist, and buckets left with nothing worth
 * remembering.
 *
 * `null` when there is nothing to drop, so the caller can skip a pointless
 * write and re-render — the same contract `prunePins`, `prunePresentation` and
 * `pruneLayout` use, called from the same boot sweep.
 *
 * It prunes CARDS and not BUCKETS: a group can be empty and still be a group
 * (E12's "empty ≠ gone"), and an auto-group whose folder has no sessions open
 * right now is one folder away from having them again. Only the cards are
 * knowable here, so only the cards are retired.
 */
export function pruneManualOrder(
  order: ManualOrder,
  knownCardIds: Iterable<string>
): ManualOrder | null {
  const known = new Set(knownCardIds);
  let changed = false;
  const next = new Map<string, readonly string[]>();
  for (const [bucket, ids] of order) {
    const kept = ids.filter((id) => known.has(id));
    if (kept.length !== ids.length) changed = true;
    // a bucket down to one remembered session has no order left to remember
    if (kept.length < 2) changed = changed || kept.length !== ids.length;
    else next.set(bucket, kept);
  }
  return changed ? next : null;
}

/**
 * One ui-blob record -> a manual order.
 *
 * Anything unrecognised is skipped rather than throwing: a blob outlives the
 * code that wrote it, and a stale value must never cost the user their
 * workspace (§4, fail-open). Buckets that survive the filter with fewer than
 * two ids are dropped for the reason `withBucketOrder` never writes them.
 */
export function loadManualOrder(raw: unknown): ManualOrder {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return NO_ORDER;
  const out = new Map<string, readonly string[]>();
  for (const [bucket, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!bucket || !Array.isArray(value)) continue;
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const id of value) {
      // duplicates would give one card two ranks; the first one wins
      if (typeof id === 'string' && id && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    if (ids.length >= 2) out.set(bucket, ids);
  }
  return out.size > 0 ? out : NO_ORDER;
}

/**
 * The order, reduced to what goes in the blob. A workspace nobody has arranged
 * writes nothing at all — `null` means "delete the key". Bucket keys are
 * sorted, so an unchanged order does not rewrite the file in a different order
 * each launch (the ids inside are the DATA and keep their order, obviously).
 */
export function persistableManualOrder(order: ManualOrder): Record<string, string[]> | null {
  if (order.size === 0) return null;
  const out: Record<string, string[]> = {};
  for (const bucket of [...order.keys()].sort()) out[bucket] = [...order.get(bucket)!];
  return out;
}

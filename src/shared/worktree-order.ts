// The order of the worktree sections inside a project card (issue 1869).
//
// ONE STORED ORDER, THE ARRANGEMENT DERIVED FROM IT, as the project cards'
// own order is (issue 1714, `project-groups.ts`). The project keeps one list,
// `worktreeOrder`: the user's own sections, by `pathKey`, in the order he put
// them. Everything on screen is read off that list and git's (`orderSections`),
// and every move comes out as that list again (`moveSection`). There is no
// second list that could name a worktree that is gone.
//
// - NEVER REORDERED (no list): git's order, exactly as before this ticket.
// - A section the list does not name (a new worktree, a worker's worktree whose
//   starter has gone) goes at the END, in git's order. A name in the list that
//   is not there any more is skipped.
// - A PLACED section takes no slot. It holds sessions and every one of them was
//   started by a session that is still open (an orchestrator's workers): the
//   app places it, the user does not.
// - UNDER ITS STARTER (issue 1868): a placed section whose sessions were all
//   started by one session in this project (`headOf` names that session's
//   section) is drawn directly under that section, wherever the user put it.
//   Moving the starter's section carries its workers' along, because they
//   take no slot of their own.
//   To any depth (issue 2183): a worker's own worker is under the worker.
// - Any other placed section (mixed starters, a starter in another project)
//   stays just after the section it follows in git's order (`anchorOf`), as
//   issue 1869 left it.
//
// CONSTANT-ONLY: main, the window and the tests all read it. `pathKey` is the
// one import, and it is constant-only too.

import { pathKey } from './projects';

/** The most paths an order keeps; a longer one (hand-edited) is cut. */
export const WORKTREE_ORDER_MAX = 256;

/** The fewest a section needs to be ordered by: its folder. */
export interface OrderedSection {
  path: string;
}

/** Where a moved section lands: just before another, or last (`null`). */
export interface SectionMoveTarget {
  before: string | null;
}

/** The section under a drag: which one, and which half of its header. */
export interface SectionDropSpot {
  path: string;
  edge: 'before' | 'after';
}

/**
 * A saved order made usable (fail-open): strings that look like paths, in
 * `pathKey` form, each once, at most `WORKTREE_ORDER_MAX`. Undefined when
 * nothing is left, which reads as "never reordered".
 */
export function worktreeOrderOf(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    if (typeof x !== 'string' || x.length === 0 || x.length > 1024) continue;
    const k = pathKey(x);
    if (k === '' || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    if (out.length >= WORKTREE_ORDER_MAX) break;
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Where a placed section with no starter's section to sit under is drawn: the
 * movable section it follows in git's order, or null for "before every
 * movable one" (issue 1869's rule, kept for the cases issue 1868 leaves).
 */
function anchorOf<S extends OrderedSection>(
  gitOrder: readonly S[],
  placed: (s: S) => boolean
): Map<S, S | null> {
  const out = new Map<S, S | null>();
  let last: S | null = null;
  for (const s of gitOrder) {
    if (placed(s)) out.set(s, last);
    else last = s;
  }
  return out;
}

/**
 * The placed sections that sit under a head (issue 1868), each to its head's
 * `pathKey`. A head is another section in the list, and may sit under one
 * itself (issue 2183). Never a loop: a section that would end up under itself
 * is under nothing.
 */
export function headsOf<S extends OrderedSection>(
  gitOrder: readonly S[],
  placed: (s: S) => boolean,
  headOf: (s: S) => string | undefined
): Map<S, string> {
  const keys = new Set(gitOrder.map((s) => pathKey(s.path)));
  const wanted = new Map<S, string>();
  for (const s of gitOrder) {
    const h = headOf(s);
    if (h === undefined || !placed(s)) continue;
    const k = pathKey(h);
    if (k !== pathKey(s.path) && keys.has(k)) wanted.set(s, k);
  }
  const up = new Map([...wanted].map(([s, k]) => [pathKey(s.path), k]));
  const loops = (s: S): boolean => {
    const start = pathKey(s.path);
    const seen = new Set<string>();
    for (let k = up.get(start); k !== undefined && !seen.has(k); k = up.get(k)) {
      if (k === start) return true;
      seen.add(k);
    }
    return false;
  };
  return new Map([...wanted].filter(([s]) => !loops(s)));
}

/**
 * The sections as they are drawn, from git's order and the saved one.
 * `placed` says which ones the app places (they take no slot); `headOf` names
 * the section a placed one sits under (issue 1868), if any.
 */
export function orderSections<S extends OrderedSection>(
  gitOrder: readonly S[],
  saved: readonly string[] | undefined,
  placed: (s: S) => boolean,
  headOf: (s: S) => string | undefined = () => undefined
): S[] {
  const heads = headsOf(gitOrder, placed, headOf);
  // a project with no workers under a starter and never reordered: git's order
  if ((!saved || saved.length === 0) && heads.size === 0) return [...gitOrder];
  const slot = new Map<string, number>();
  (saved ?? []).forEach((k, i) => {
    const key = pathKey(k);
    if (!slot.has(key)) slot.set(key, i);
  });
  const movable = gitOrder
    .filter((s) => !placed(s))
    .map((s, i) => ({ s, i, at: slot.get(pathKey(s.path)) }))
    // named ones in the saved order, then the rest in git's order
    .sort((a, b) => {
      if (a.at !== undefined && b.at !== undefined) return a.at - b.at;
      if (a.at !== undefined) return -1;
      if (b.at !== undefined) return 1;
      return a.i - b.i;
    })
    .map((x) => x.s);
  // a section under a head is drawn with its head ONLY: it is neither anchored
  // nor an anchor, or what followed it in git's order would never be drawn
  const anchors = anchorOf(
    gitOrder.filter((s) => !heads.has(s)),
    placed
  );
  // a section, then the workers' sections under it, in git's order, each with its own
  const withWorkers = (h: S): S[] => [
    h,
    ...gitOrder.filter((s) => heads.get(s) === pathKey(h.path)).flatMap(withWorkers),
  ];
  const after = (anchor: S | null): S[] =>
    gitOrder.filter((s) => anchors.has(s) && anchors.get(s) === anchor).flatMap(withWorkers);
  return [...after(null), ...movable.flatMap((s) => [...withWorkers(s), ...after(s)])];
}

/** The movable sections' paths, in the order they are drawn. */
function movableKeys<S extends OrderedSection>(drawn: readonly S[], placed: (s: S) => boolean): string[] {
  return drawn.filter((s) => !placed(s)).map((s) => pathKey(s.path));
}

/**
 * The order to SAVE after moving one section: every movable section's path,
 * in the new order. NULL when the move names something that is not movable or
 * not there, or would change nothing.
 *
 * `saved` is the order as it stands. A path it names that is not DRAWN now (a
 * hidden worktree, one whose folder is missing for the moment) keeps its place
 * among the others: it was not part of this move. A section the app places IS
 * drawn, and is left out, because a placed section takes no slot.
 */
export function moveSection<S extends OrderedSection>(
  drawn: readonly S[],
  placed: (s: S) => boolean,
  path: string,
  to: SectionMoveTarget,
  saved?: readonly string[]
): string[] | null {
  const keys = movableKeys(drawn, placed);
  const k = pathKey(path);
  const from = keys.indexOf(k);
  if (from < 0) return null;
  const before = to.before === null ? null : pathKey(to.before);
  if (before === k) return null;
  const rest = keys.filter((x) => x !== k);
  const at = before === null ? rest.length : rest.indexOf(before);
  if (at < 0) return null;
  const next = [...rest.slice(0, at), k, ...rest.slice(at)];
  if (next.every((x, i) => x === keys[i])) return null;
  return keepUndrawn(next, saved, new Set(drawn.map((s) => pathKey(s.path))));
}

/**
 * `next` with every path of `saved` that is not drawn put back, each just
 * before the first path that followed it in `saved` and is still in `next`
 * (or last).
 */
function keepUndrawn(next: string[], saved: readonly string[] | undefined, drawn: ReadonlySet<string>): string[] {
  if (!saved || saved.length === 0) return next;
  const keys = saved.map(pathKey);
  const inNext = new Set(next);
  const out = [...next];
  for (let i = keys.length - 1; i >= 0; i--) {
    const k = keys[i];
    if (drawn.has(k) || inNext.has(k) || out.includes(k)) continue;
    const follower = keys.slice(i + 1).find((x) => out.includes(x));
    const at = follower === undefined ? out.length : out.indexOf(follower);
    out.splice(at, 0, k);
  }
  return out;
}

/**
 * Where the drop LINE goes for a spot (issue 1869): "after" a section that has
 * placed sections following it means after the last of them, because that is
 * where the moved one lands.
 */
export function shownSectionSpot<S extends OrderedSection>(
  drawn: readonly S[],
  placed: (s: S) => boolean,
  spot: SectionDropSpot
): SectionDropSpot {
  if (spot.edge !== 'after') return spot;
  let i = drawn.findIndex((s) => pathKey(s.path) === pathKey(spot.path));
  if (i < 0) return spot;
  while (i + 1 < drawn.length && placed(drawn[i + 1])) i++;
  return { path: drawn[i].path, edge: 'after' };
}

/**
 * Move worktree up / Move worktree down: one step among the MOVABLE sections
 * (a placed one is stepped over). NULL at either end, and for a section that
 * is not movable.
 */
export function stepSection<S extends OrderedSection>(
  drawn: readonly S[],
  placed: (s: S) => boolean,
  path: string,
  direction: 'up' | 'down'
): SectionMoveTarget | null {
  const keys = movableKeys(drawn, placed);
  const i = keys.indexOf(pathKey(path));
  if (i < 0) return null;
  if (direction === 'up') return i === 0 ? null : { before: keys[i - 1] };
  if (i >= keys.length - 1) return null;
  return { before: keys[i + 2] ?? null };
}

/**
 * What a drop on a section's header means. One answer for the drop line and
 * the landing, so the two cannot disagree. NULL when the drop would change
 * nothing or cannot be made (on a placed section, or by one that is not
 * movable), and then no line is drawn.
 */
export function dropSection<S extends OrderedSection>(
  drawn: readonly S[],
  placed: (s: S) => boolean,
  dragged: string,
  spot: SectionDropSpot
): SectionMoveTarget | null {
  const keys = movableKeys(drawn, placed);
  const target = pathKey(spot.path);
  if (!keys.includes(target) || !keys.includes(pathKey(dragged))) return null;
  let before: string | null = target;
  if (spot.edge === 'after') {
    const i = keys.indexOf(target);
    before = keys.slice(i + 1).find((x) => x !== pathKey(dragged)) ?? null;
  }
  const to = { before };
  return moveSection(drawn, placed, dragged, to) ? to : null;
}

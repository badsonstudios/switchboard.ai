import { LineageMap, NO_LINEAGE } from './dispatch-lineage';
import { NO_PINS, PinSet } from './pinning';
import { drawnParents, isLineNode, lineNode, NO_PARENTS, NO_WORK, NONE_STAY, rootOf, type WorkByPm } from './session-tree';
import { pmsOf } from '../../../shared/project-pms';
import { pathKey, worktreeFor, type WorktreeInfo } from '../../../shared/projects';
import { applyManualOrder, nestPinAware, NO_CARRIED, NO_PLAIN_ORDER, NO_PMS, sortFirst } from './rail-order';

// WHAT IS IN THE SESSIONS LIST, AND IN WHICH ORDER. One function, `railOrder`: the
// list draws from it, and the list across the top, the badge on the app's icon and
// Ctrl+1..9 count over it, so the eye and the keyboard cannot disagree.

/** What the list needs to know about a session. */
export interface Listable {
  id: string;
  /** the top of the checkout its folder is in, as git prints it, or the folder */
  autoKey?: string;
  folder?: string;
  /** git common dir, `pathKey` form (E42, #1637): how a session finds its project */
  repoKey?: string;
  /** where its agent works now, when it moved into a worktree (#1616) */
  workFolder?: string;
  /** main's status word */
  status?: string;
}

/**
 * Where a session is WORKING (#1616): the worktree its agent moved into, else
 * the folder it started in. What the Changes, history and diff views and the
 * project card's worktree section read; `folder` stays the start folder.
 */
export function workFolderOf(s: { folder?: string; workFolder?: string }): string | undefined {
  return s.workFolder || s.folder;
}

/**
 * The path of the worktree a session is in, of a project it is in. Undefined
 * when git could not list them, or the session is in none.
 *
 * GIT'S answer first: `autoKey` is the folder's toplevel as git printed it,
 * which is the worktree's own path in git's spelling. Comparing the session's
 * folder string instead misses whenever the two spellings of one folder differ,
 * which on Windows they do: a temp folder under an 8.3 short name (`RUNNER~1`)
 * against git's long one (CI, #1637). The folder comparison stays as the
 * fallback for a card with no key yet.
 */
export function worktreeOfSession(
  s: Pick<Listable, 'autoKey' | 'folder' | 'workFolder'>,
  worktrees: readonly WorktreeInfo[] | null
): string | undefined {
  const top = s.autoKey ? pathKey(s.autoKey) : null;
  const byTop = top && worktrees?.find((w) => pathKey(w.path) === top)?.path;
  const at = workFolderOf(s);
  return byTop || (at && worktrees && worktreeFor(at, worktrees)) || undefined;
}

/** What `railOrder` needs to know about a project (E42, #1637). */
export interface ProjectForOrder {
  id: string;
  commonDir: string;
  /** its PMs (issue 2352), and what version 0.9.0 saved: read with `pmsOf` */
  pms?: string[];
  pm?: string;
}

/** No session was started by another: the common case, and `railOrder`'s default. */
export const NO_STARTERS: ReadonlyMap<string, string> = new Map();

/** A session drawn in a PM's tree (issues 2144 and 2183): one the PM started, or one further down. */
export interface UnderPm {
  /** the PM's card: the top of the tree, not always the row just above */
  pm: string;
}

/** Nobody is in a project: `railOrder`'s default. */
export const NO_PLACES: ReadonlyMap<string, string> = new Map();

/** One line under a PM (issue 2256): an item of its jobs that is still running. */
export interface ItemLine<T> {
  /** `jobId/itemId`, as the board's rows are keyed */
  key: string;
  /** the item's worker session, when it has an open one: the line is that session's row */
  lead?: T;
  /** with no worker session open: what is left of the item's sessions, one step in under the line */
  under: T[];
}

/** What stands under a PM, in the order it is drawn. */
export interface PmBody<T> {
  lines: Array<ItemLine<T>>;
  /** what it started that is on no item, or was started for one that has ended */
  rest: T[];
}

/** Rows that can change places with each other, as they are drawn. */
export interface RowPlace {
  of: 'pms' | 'own';
  /** absent: the plain sessions */
  project?: string;
  ids: readonly string[];
}

/** The rows this one can be moved among; undefined for one the app places. */
export function placeOf(order: { places: readonly RowPlace[] }, cardId: string): RowPlace | undefined {
  return order.places.find((p) => p.ids.includes(cardId));
}

/**
 * The stored order after a move in one place: its rows take the positions they
 * had between them, in their new order, and every other row keeps its own.
 */
export function withPlace(all: readonly string[], moved: readonly string[]): string[] {
  const mine = new Set(moved);
  const next = [...moved];
  return all.map((id) => (mine.has(id) ? next.shift()! : id));
}

export interface RailOrderResult<T> {
  /**
   * Projects (E42, #1637), in their stored order. Drawn FIRST, and counted
   * first by Ctrl+1..9. A project's row is a heading (issue 2354). Under it are
   * its PMs (`pms`), each with its work, and then the user's own sessions in it
   * (`own`), each with what was started for it. `members` is all of them, in
   * the order they are drawn.
   */
  projects: Array<{ id: string; pms: T[]; own: T[]; members: T[] }>;
  /** every PM in the list -> what stands under it */
  bodyOf: ReadonlyMap<string, PmBody<T>>;
  /** the worker sessions whose row IS their item's line: number, title, stage */
  leads: ReadonlySet<string>;
  /**
   * The plain sessions: the ones in no project (issue 2354), in one list. The
   * tree of a PM that is in no project is in it, after that PM.
   */
  plain: T[];
  /**
   * Every session the list has a row for, in the order it paints them. WHAT IS
   * COUNTED for the user is counted over this one: the list's own totals, the
   * list across the top, the badge on the app's icon and the number keys.
   */
  listed: T[];
  /** `listed`, and then the open sessions that have no row (`offList`) */
  flat: T[];
  /**
   * The sessions of items that have ended (issue 2256). They are on the board
   * and not in the list, but for those that stay (`stayingOf`): a session that
   * runs, or that needs the user, is never out of sight.
   */
  offList: ReadonlySet<string>;
  /**
   * The rows the user can put in an order (#559, issue 2354), place by place: a
   * project's PMs, its own sessions, and the plain sessions. A row moves within
   * its place and never out of it (`placeOf`). All but the rows of a PM's tree,
   * which the app places.
   */
  places: readonly RowPlace[];
  /**
   * The user's own sessions of every place, in the one order that is stored: a
   * move in one place leaves the others as they were (`withPlace`).
   */
  plainIds: readonly string[];
  /**
   * card id -> how deep it is drawn under the session it was started for,
   * whichever way that was done (issues 951, 2183 and 2256): 1 for a PM's
   * worker session, 2 for that one's reviewer. Absent means top level.
   *
   * ⚠️ IT IS THE PLACEMENT, NOT THE LINEAGE. A row appears here only if
   * it really was put under another row — so a card with nobody open above it is
   * simply absent and hangs off nothing.
   */
  depthOf: ReadonlyMap<string, number>;
  /**
   * card id -> the PM session whose tree it is in (issue 2144). These rows
   * are in `flat`, directly after their PM, and not in `plainIds`: the app places
   * them, so there is nothing to reorder.
   */
  underPm: ReadonlyMap<string, UnderPm>;
  /**
   * card id -> the row it is nested under (issue 2183). The placement, like
   * `depthOf`: exactly the rows that have a depth are in it. One under an item
   * with no worker session open has the PM here, and is two steps in.
   */
  parentOf: ReadonlyMap<string, string>;
  /** card id -> the rows directly under it, in the order they are drawn */
  childrenOf: ReadonlyMap<string, readonly T[]>;
  /** what nests among the plain sessions, as `planReorder` and `stepReorder` need it: a move is planned by the rule that draws */
  nesting: { links: LineageMap; carried: ReadonlySet<string> };
}

export function railOrder<T extends Listable>(
  sessions: readonly T[],
  /** §5.8's "a pinned session sorts first" (P2-E9-09) */
  pins: PinSet = NO_PINS,
  /** the plain sessions as the user arranged them (#559), see lib/rail-order; a pin still wins */
  order: readonly string[] = NO_PLAIN_ORDER,
  /**
   * Which session dispatched which (#951, §5.15). It counts as `starters` does
   * (issue 2256): one rule, whichever way a session was started for another.
   */
  lineage: LineageMap = NO_LINEAGE,
  /** Projects (E42, #1637), the FIFTH input, and which PMs are theirs */
  projects: readonly ProjectForOrder[] = [],
  /**
   * Who started whom (#1800), card id -> the starter's card id: the SIXTH
   * input. The list is a tree of it (`lib/session-tree`): a session started for
   * another is drawn under it and nowhere else, wherever it works. Empty:
   * every session is the user's own.
   */
  starters: ReadonlyMap<string, string> = NO_STARTERS,
  /**
   * The cards that are PMs (issue 2144), the SEVENTH input. One that is no
   * project's PM (an older version's) stands first among the plain
   * sessions. The tree of either is drawn under it: the job is one thing in the list, not eight.
   */
  pms: ReadonlySet<string> = NO_PMS,
  /** review session -> the worker session it reviews (issue 2183), the EIGHTH input */
  reviews: ReadonlyMap<string, string> = NO_PARENTS,
  /** each PM's items that are still running, and the sessions of those that are not (issue 2256): the NINTH */
  work: WorkByPm = NO_WORK,
  /** of those sessions, the ones that stay in the list all the same (`stayingOf`): the TENTH */
  staying: ReadonlySet<string> = NONE_STAY,
  /**
   * The project each session is in, by card id: the ELEVENTH (issue 2354). It is
   * the workspaces' answer (`lib/workspaces`), so a session is listed under the
   * project whose cards it is on screen with.
   */
  inProject: ReadonlyMap<string, string> = NO_PLACES
): RailOrderResult<T> {
  const every = new Set(sessions.map((s) => s.id));
  const offList = new Set<string>();
  for (const [pm, w] of every.size > 0 ? work : []) {
    if (!every.has(pm) || w.ended.size === 0) continue;
    for (const s of sessions) {
      if (w.ended.has(s.id) && !staying.has(s.id)) offList.add(s.id);
    }
  }
  const shown = offList.size === 0 ? sessions : sessions.filter((s) => !offList.has(s.id));
  const openIds = offList.size === 0 ? every : new Set(shown.map((s) => s.id));
  const standing = new Set(projects.flatMap(pmsOf));
  const pmIds = standing.size === 0 ? pms : new Set([...pms, ...standing]);
  const parents = drawnParents(openIds, starters, reviews, pmIds, lineage, work);
  const projectOf = new Map<string, ProjectForOrder>();
  for (const p of projects) {
    const k = pathKey(p.commonDir);
    if (!projectOf.has(k)) projectOf.set(k, p);
  }
  // a second record of one repository has no row: what is in it is in the first
  const drawnAs = new Map(projects.map((p) => [p.id, projectOf.get(pathKey(p.commonDir))!.id]));
  const rowPms = new Set([...projectOf.values()].flatMap(pmsOf));
  const byAnyId = new Map(sessions.map((s) => [s.id, s] as const));
  // the user's own sessions, and what was started for one of them: that stands
  // where the session it was started for does
  const own: T[] = [];
  const underPm = new Map<string, UnderPm>();
  // the rows directly under each session of a PM's tree, and under each of its items
  const pmKids = new Map<string, T[]>();
  for (const s of shown) {
    const above = parents.get(s.id);
    if (above === undefined) {
      if (!rowPms.has(s.id)) own.push(s);
      continue;
    }
    const top = rootOf(s.id, parents);
    if (!pmIds.has(top)) {
      own.push(s);
      continue;
    }
    underPm.set(s.id, { pm: top });
    const kids = pmKids.get(above);
    if (kids) kids.push(s);
    else pmKids.set(above, [s]);
  }
  const depthOf = new Map<string, number>();
  const parentOf = new Map<string, string>();
  // only what nests among the plain sessions: a PM's tree is placed, not nested
  const links = new Map([...parents].filter(([id, up]) => !underPm.has(id) && !isLineNode(id) && !isLineNode(up)));
  const nesting: RailOrderResult<T>['nesting'] =
    links.size === 0 ? { links: NO_LINEAGE, carried: NO_CARRIED } : { links, carried: new Set(links.keys()) };
  /** what is under this row (or this item) of a PM's tree, each row followed by its own */
  const treeUnder = (node: string, row: string, depth: number): T[] =>
    sortFirst(pmKids.get(node) ?? [], pins, NO_PMS).flatMap((s) => {
      depthOf.set(s.id, depth);
      parentOf.set(s.id, row);
      return [s, ...treeUnder(s.id, s.id, depth + 1)];
    });
  const bodyOf = new Map<string, PmBody<T>>();
  const leads = new Set<string>();
  /** the PM, its items that are still running, and what else it started */
  const withTree = (pm: T): T[] => {
    const kids = sortFirst(pmKids.get(pm.id) ?? [], pins, NO_PMS);
    const lines = (work.get(pm.id)?.lines ?? []).map((l) => ({ l, lead: kids.find((k) => l.work.includes(k.id)) }));
    // a pinned one is first here too, and otherwise they stand as the PM has them
    const rank = (x: (typeof lines)[number]): number => (x.lead && pins.has(x.lead.id) ? 0 : 1);
    lines.sort((a, b) => rank(a) - rank(b));
    const drawn: T[] = [pm];
    const body: PmBody<T> = { lines: [], rest: [] };
    const row = (s: T): void => {
      depthOf.set(s.id, 1);
      parentOf.set(s.id, pm.id);
      drawn.push(s, ...treeUnder(s.id, s.id, 2));
    };
    const led = new Set<string>();
    for (const { l, lead } of lines) {
      if (lead) {
        led.add(lead.id);
        leads.add(lead.id);
        row(lead);
        body.lines.push({ key: l.key, lead, under: [] });
        continue;
      }
      const node = lineNode(pm.id, l.key);
      const under = treeUnder(node, pm.id, 2);
      drawn.push(...under);
      body.lines.push({ key: l.key, under: under.filter((s) => parents.get(s.id) === node) });
    }
    for (const s of kids) {
      if (led.has(s.id)) continue;
      body.rest.push(s);
      row(s);
    }
    bodyOf.set(pm.id, body);
    return drawn;
  };
  // which project each of the user's own is in: a session that was started for
  // another one is where that one is
  const arranged = applyManualOrder(own, order);
  const byPlace = new Map<string | undefined, T[]>();
  for (const s of arranged) {
    const at = drawnAs.get(inProject.get(rootOf(s.id, parents)) ?? '');
    const here = byPlace.get(at);
    if (here) here.push(s);
    else byPlace.set(at, [s]);
  }
  /** the user's order, then the pin over it, then the nesting: see lib/rail-order */
  const settle = (members: T[]): T[] => {
    const sorted = sortFirst(members, pins, pmIds);
    if (nesting.links.size === 0 || sorted.length < 2) return sorted;
    const nested = nestPinAware(
      sorted.map((s) => s.id),
      pins,
      nesting.links,
      nesting.carried
    );
    for (const [id, d] of nested.depth) {
      depthOf.set(id, d);
      parentOf.set(id, nesting.links.get(id)!);
    }
    // every id it was handed, exactly once: `nestPinAware`'s own contract
    return nested.ids.map((id) => byAnyId.get(id)!);
  };
  const rows = (members: T[]): T[] => members.flatMap((s) => (pmIds.has(s.id) ? withTree(s) : [s]));
  const places: RowPlace[] = [];
  const place = (of: RowPlace['of'], members: T[], project?: string): T[] => {
    places.push({ of, ...(project !== undefined ? { project } : {}), ids: members.map((s) => s.id) });
    return members;
  };
  const orderedProjects = projects
    .filter((p) => projectOf.get(pathKey(p.commonDir)) === p)
    .map((p) => {
      const its = pmsOf(p).flatMap((id) => (openIds.has(id) ? [byAnyId.get(id)!] : []));
      const pmRows = place('pms', sortFirst(its, pins, NO_PMS), p.id);
      const ownRows = place('own', settle(byPlace.get(p.id) ?? []), p.id);
      const ownDrawn = rows(ownRows);
      return { id: p.id, pms: pmRows, own: ownDrawn, members: [...pmRows.flatMap(withTree), ...ownDrawn] };
    });
  const placed = place('own', settle(byPlace.get(undefined) ?? []));
  const plain = rows(placed);
  const listed = [...orderedProjects.flatMap((p) => p.members), ...plain];
  const flat = offList.size === 0 ? listed : [...listed, ...sessions.filter((s) => offList.has(s.id))];
  const childrenOf = new Map<string, T[]>();
  for (const s of parentOf.size > 0 ? flat : []) {
    const up = parentOf.get(s.id);
    if (up === undefined) continue;
    const kids = childrenOf.get(up);
    if (kids) kids.push(s);
    else childrenOf.set(up, [s]);
  }
  return {
    projects: orderedProjects,
    bodyOf,
    leads,
    offList,
    plain,
    places,
    // as each place shows them now, so that a step goes from what is on screen
    plainIds: places.filter((p) => p.of === 'own').reduce((all, p) => withPlace(all, p.ids), arranged.map((s) => s.id)),
    listed,
    flat,
    depthOf,
    underPm,
    parentOf,
    childrenOf,
    nesting,
  };
}

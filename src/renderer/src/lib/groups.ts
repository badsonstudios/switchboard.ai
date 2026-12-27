import { LineageMap, NO_LINEAGE } from './dispatch-lineage';
import { NO_PINS, PinSet } from './pinning';
import { drawnParents, isLineNode, lineNode, NO_PARENTS, NO_WORK, NONE_STAY, rootOf, type WorkByPm } from './session-tree';
import { pathKey, worktreeFor, type WorktreeInfo } from '../../../shared/projects';
import { orderSections } from '../../../shared/worktree-order';
import {
  applyManualOrder,
  autoBucket,
  groupBucket,
  LOOSE_BUCKET,
  ManualOrder,
  nestPinAware,
  NO_CARRIED,
  NO_ORDER,
  NO_PMS,
  sortFirst,
} from './rail-order';

// Emergent repo/folder auto-groups (E12-05, §7): sessions sharing an autoKey
// (repo toplevel, else folder) cluster visually — computed, never persisted.
// User-made groups always win (S4): an explicitly-grouped session never
// auto-groups. Singletons don't group; empty means gone by construction.
export interface AutoGroupable {
  id: string;
  groupId?: string;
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
  s: Pick<AutoGroupable, 'autoKey' | 'folder' | 'workFolder'>,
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
  hiddenWorktrees: readonly string[];
  /** null when git could not be read */
  worktrees: readonly WorktreeInfo[] | null;
  /** the user's order for the worktrees (issue 1869); unset = git's */
  worktreeOrder?: readonly string[];
  /** the card of its standing PM (issue 2254), which is the project's row */
  pm?: string;
}

/** No session was started by another: the common case, and `railOrder`'s default. */
export const NO_STARTERS: ReadonlyMap<string, string> = new Map();

export interface AutoGroup {
  key: string;
  memberIds: string[];
}

export function computeAutoGroups(sessions: AutoGroupable[]): AutoGroup[] {
  const buckets = new Map<string, string[]>();
  for (const s of sessions) {
    if (s.groupId) continue; // explicit membership overrides (S4)
    const key = s.autoKey ?? s.folder;
    if (!key) continue;
    const list = buckets.get(key) ?? [];
    list.push(s.id);
    buckets.set(key, list);
  }
  return [...buckets.entries()]
    .filter(([, ids]) => ids.length >= 2)
    .map(([key, memberIds]) => ({ key, memberIds }));
}

/**
 * What an automatic group is called: its folder's own name, which is what
 * makes an emergent group legible. One function because the rail's card and
 * the strip's entry (#1143) both name the same group and must agree.
 */
export function autoGroupName(key: string): string {
  return key.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? key;
}

// The rail's VISUAL order (P2-E9-01): persistent groups in their stored order,
// each followed by its members, then the emergent auto-groups and their
// members, then everything loose. "Jump to session N" (Ctrl+1..9) counts
// against exactly this list, so the rail renders FROM it — one function, no
// chance of the keyboard and the eye disagreeing.
/** A session drawn in a PM's tree (issues 2144 and 2183): one the PM started, or one further down. */
export interface UnderPm {
  /** the PM's card: the top of the tree, not always the row just above */
  pm: string;
}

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

export interface RailOrderResult<T> {
  /**
   * Projects (E42, #1637), in their stored order. Drawn FIRST, and counted
   * first by Ctrl+1..9. A project's row is its PM (issue 2256): `members` is
   * the PM and all that is drawn under it. The user's own sessions are not in
   * it, whichever folder they are in. `worktrees` are the ones that are not
   * hidden; no session is drawn in them.
   */
  projects: Array<{ id: string; pm?: T; members: T[]; worktrees: WorktreeInfo[] }>;
  /** every PM in the list -> what stands under it */
  bodyOf: ReadonlyMap<string, PmBody<T>>;
  /** the worker sessions whose row IS their item's line: number, title, stage */
  leads: ReadonlySet<string>;
  /** persistent groups paired with their members, in render order */
  groups: Array<{ id: string; members: T[] }>;
  /** emergent auto-groups paired with their members, in render order */
  autoGroups: Array<{ key: string; members: T[] }>;
  /** ungrouped sessions that didn't land in an auto-group */
  loose: T[];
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
   * bucket key -> its members' card ids, in the order the rail paints them
   * (#559). The reorder handlers need "the list this row is being dragged
   * inside", and deriving it at the call site means re-implementing the
   * bucketing above — which is how the thing you drag and the thing you
   * persist end up being two different lists.
   */
  buckets: ReadonlyMap<string, string[]>;
  /** card id -> the bucket key its row renders in (#559) */
  bucketOf: ReadonlyMap<string, string>;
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
   * are in `flat` and in their PM session's list of members, directly after it,
   * and in NO bucket: the app places them, so there is nothing to reorder.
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
  /** what nests inside a bucket, as `planReorder` and `stepReorder` need it: a move is planned by the rule that draws */
  nesting: { links: LineageMap; carried: ReadonlySet<string> };
}

export function railOrder<T extends AutoGroupable>(
  sessions: readonly T[],
  groups: ReadonlyArray<{ id: string }>,
  /** §5.8's "a pinned session sorts first in the rail" (P2-E9-09) */
  pins: PinSet = NO_PINS,
  /** the order the user arranged by hand (#559) — see lib/rail-order for how
   *  it layers with the pin sort, which still wins */
  manual: ManualOrder = NO_ORDER,
  /**
   * Which session dispatched which (#951, §5.15). It counts as `starters` does
   * (issue 2256): one rule, whichever way a session was started for another.
   */
  lineage: LineageMap = NO_LINEAGE,
  /**
   * Projects (E42, #1637), the FIFTH input: which PM is a project's row, and
   * its worktrees. The user's own session in a project's folder is a plain
   * session like any other (issue 2256).
   */
  projects: readonly ProjectForOrder[] = [],
  /**
   * Who started whom (#1800), card id -> the starter's card id: the SIXTH
   * input. The list is a tree of it (`lib/session-tree`): a session started for
   * another is drawn under it and nowhere else, wherever it works and whatever
   * group it was filed in. Empty: every session is the user's own.
   */
  starters: ReadonlyMap<string, string> = NO_STARTERS,
  /**
   * The cards that are PMs (issue 2144), the SEVENTH input. One that is no
   * project's PM (an older version's) stands first in its bucket. The tree of
   * either is drawn under it: the job is one thing in the list, not eight.
   */
  pms: ReadonlySet<string> = NO_PMS,
  /** review session -> the worker session it reviews (issue 2183), the EIGHTH input */
  reviews: ReadonlyMap<string, string> = NO_PARENTS,
  /** each PM's items that are still running, and the sessions of those that are not (issue 2256): the NINTH */
  work: WorkByPm = NO_WORK,
  /** of those sessions, the ones that stay in the list all the same (`stayingOf`): the TENTH */
  staying: ReadonlySet<string> = NONE_STAY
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
  const standing = new Set(projects.flatMap((p) => (p.pm !== undefined ? [p.pm] : [])));
  const pmIds = standing.size === 0 ? pms : new Set([...pms, ...standing]);
  const parents = drawnParents(openIds, starters, reviews, pmIds, lineage, work);
  // §5.8's "a pinned session sorts first" is applied PER BUCKET, and applied
  // LAST — after membership and after bucket order are both settled.
  //
  // Per bucket, because a pinned session sorts to the front of the group it is
  // in rather than being torn out into a leading section of its own. That is VS
  // Code's semantics (pinning a tab moves it to the front of ITS editor group,
  // never across groups) and it is the only reading that does not empty the
  // count on the header the user deliberately filed the session under. On a
  // workspace with no persistent or emergent groups — the default, and by far
  // the common shape — the loose list IS the rail, so a pinned session is
  // literally first.
  //
  // Applied LAST is the subtler half, and it is what keeps lib/pinning's
  // promise honest: "pinning promotes, it never shuffles". Pre-sorting the
  // INPUT would have been one line shorter and would have quietly hoisted whole
  // auto-groups — `computeAutoGroups` buckets in the order it is handed, so
  // pinning one member would lift its emergent group above another one and move
  // strangers past each other. Nobody asked for that, and a rule with an
  // exception nobody wrote down is how "sorts first" ends up meaning three
  // different things. Membership and bucket order are computed from the
  // sessions exactly as they arrived; the pin only reorders WITHIN a bucket.
  const projectOf = new Map<string, ProjectForOrder>();
  for (const p of projects) {
    const k = pathKey(p.commonDir);
    if (!projectOf.has(k)) projectOf.set(k, p);
  }
  // a second record of one repository has no row, so its PM stands with the others
  const rowPms = new Set([...projectOf.values()].flatMap((p) => (p.pm !== undefined ? [p.pm] : [])));
  const byAnyId = new Map(sessions.map((s) => [s.id, s] as const));
  const grouped = new Map<string, T[]>();
  for (const g of groups) grouped.set(g.id, []);
  // the user's own sessions that are in no group, and what goes with each:
  // whatever was started for a session stands where that one does
  const ungrouped: T[] = [];
  const listOf = new Map<string, T[]>();
  const following: T[] = [];
  const underPm = new Map<string, UnderPm>();
  // the rows directly under each session of a PM's tree, and under each of its items
  const pmKids = new Map<string, T[]>();
  for (const s of shown) {
    const above = parents.get(s.id);
    if (above === undefined) {
      if (rowPms.has(s.id)) continue;
      const list = (s.groupId && grouped.get(s.groupId)) || ungrouped;
      list.push(s);
      listOf.set(s.id, list);
      continue;
    }
    const top = rootOf(s.id, parents);
    if (!pmIds.has(top)) {
      following.push(s);
      continue;
    }
    underPm.set(s.id, { pm: top });
    const kids = pmKids.get(above);
    if (kids) kids.push(s);
    else pmKids.set(above, [s]);
  }
  // two of the user's own in one folder outside every project are an automatic
  // group. A session and the ones started for it are not: those are its tree
  const auto = computeAutoGroups(ungrouped.filter((s) => !(s.repoKey && projectOf.has(s.repoKey))));
  const autoOf = new Map(auto.flatMap((g) => g.memberIds.map((id) => [id, g] as const)));
  if (following.length > 0) {
    for (const s of following) {
      const top = rootOf(s.id, parents);
      listOf.get(top)?.push(s);
      autoOf.get(top)?.memberIds.push(s.id);
    }
    // ...and then in the order they were opened, as every list here starts out
    const nth = new Map(sessions.map((s, i) => [s.id, i]));
    for (const list of new Set(listOf.values())) list.sort((a, b) => nth.get(a.id)! - nth.get(b.id)!);
    for (const g of auto) g.memberIds.sort((a, b) => nth.get(a)! - nth.get(b)!);
  }
  const autoMemberIds = new Set(auto.flatMap((g) => g.memberIds));
  const byId = new Map(ungrouped.map((s) => [s.id, s]));
  // #559's manual order goes on BETWEEN membership and the pin sort, per
  // bucket, and the pin sort still runs last — see lib/rail-order's header for
  // the decision and why it went that way rather than the other.
  const buckets = new Map<string, string[]>();
  const bucketOf = new Map<string, string>();
  const depthOf = new Map<string, number>();
  const parentOf = new Map<string, string>();
  // only what nests inside a bucket: a PM's tree is in none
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
  const settle = (key: string, members: T[]): T[] => {
    const sorted = sortFirst(applyManualOrder(members, manual.get(key)), pins, pmIds);
    let out = sorted;
    // #951's layer 4. Re-ordered by IDS and mapped back, because `nestPinAware`
    // is shared with `planReorder` — which has only ids to work with — and one
    // function is the whole point: a drop cannot be planned at a position the
    // paint would immediately undo.
    //
    // Skipped outright on a workspace that has never dispatched, which is the
    // common shape: no map allocation, and `out` stays the very array
    // `sortPinnedFirst` handed back.
    //
    // Precise about what that buys, because the first version of this comment
    // overstated it: ONCE ANY LINEAGE EXISTS, every bucket of more than one member
    // is rebuilt by the `map` below even where the nesting changed nothing. That is
    // deliberately not guarded — `railOrder` recomputes the whole result on every
    // derive anyway (`flat`, `buckets` and `bucketOf` are fresh each time), so a
    // `same()` check here would buy one array's identity inside an object that is
    // new regardless. The store's memoisation is `derivedRail` itself.
    if (nesting.links.size > 0 && sorted.length > 1) {
      const nested = nestPinAware(
        sorted.map((s) => s.id),
        pins,
        nesting.links,
        nesting.carried
      );
      const byIdHere = new Map(sorted.map((s) => [s.id, s]));
      // `nestPinAware` returns every id it was handed, exactly once — its own
      // contract, cycles included — so this cannot drop a row, and the `!` is over
      // that guarantee rather than over a hope.
      out = nested.ids.map((id) => byIdHere.get(id)!);
      for (const [id, d] of nested.depth) {
        depthOf.set(id, d);
        parentOf.set(id, nesting.links.get(id)!);
      }
    }
    buckets.set(
      key,
      out.map((s) => s.id)
    );
    for (const s of out) bucketOf.set(s.id, key);
    return out.some((s) => pmIds.has(s.id)) ? out.flatMap((s) => (pmIds.has(s.id) ? withTree(s) : [s])) : out;
  };
  const orderedProjects = projects
    .filter((p) => projectOf.get(pathKey(p.commonDir)) === p)
    .map((p) => {
      const pm = p.pm !== undefined && openIds.has(p.pm) ? byAnyId.get(p.pm) : undefined;
      const hidden = new Set(p.hiddenWorktrees.map(pathKey));
      // a bare repo's entry is its git dir, not a checkout: its ⊕ would start a
      // session inside .git (#1637 review)
      const seen = (p.worktrees ?? []).filter((w) => !w.bare && !hidden.has(pathKey(w.path)));
      return {
        id: p.id,
        ...(pm ? { pm } : {}),
        members: pm ? withTree(pm) : [],
        // issue 1869: the user's order over git's
        worktrees: orderSections(seen, p.worktreeOrder, () => false),
      };
    });
  const orderedGroups = groups.map((g) => ({
    id: g.id,
    members: settle(groupBucket(g.id), grouped.get(g.id) ?? []),
  }));
  const orderedAuto = auto.map((ag) => ({
    key: ag.key,
    members: settle(
      autoBucket(ag.key),
      ag.memberIds.map((id) => byId.get(id)).filter((s): s is T => !!s)
    ),
  }));
  const loose = settle(
    LOOSE_BUCKET,
    ungrouped.filter((s) => !autoMemberIds.has(s.id))
  );
  const listed = [
    ...orderedProjects.flatMap((p) => p.members),
    ...orderedGroups.flatMap((g) => g.members),
    ...orderedAuto.flatMap((g) => g.members),
    ...loose,
  ];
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
    groups: orderedGroups,
    autoGroups: orderedAuto,
    loose,
    listed,
    flat,
    buckets,
    bucketOf,
    depthOf,
    underPm,
    parentOf,
    childrenOf,
    nesting,
  };
}

/**
 * Did a `groups:*` mutation land? (#326)
 *
 * `groups:create` and `groups:update` resolve `null` when main refused the
 * change — a blank name, a color that is not in the palette, an unknown group. They
 * no longer THROW for it, so an ordinary UI gesture can no longer become an
 * unhandled renderer rejection over one of App's uncaught `void
 * bridge.groups...then(...)` calls. See `main/workspace/group-ipc.ts` for why
 * that shape was chosen over catching at the call sites.
 *
 * The trade a result shape makes is that "refused" now looks exactly like
 * "done" unless somebody reads it, which is what this exists to prevent: the
 * refusal always leaves a line in the renderer console, next to main's own line
 * carrying the reason. There is deliberately NO new UI — the caller re-reads
 * the store either way, so a refused edit simply reverts to what is really
 * there, which is the idiom the rail's rename field already has for an edit
 * that goes nowhere (Escape, blur, #311's blank guard).
 */
export function groupChangeLanded(what: string, result: unknown): boolean {
  if (result === null || result === undefined) {
    console.warn(`[groups] ${what} was refused — nothing changed (reason is in the app log)`);
    return false;
  }
  return true;
}

/**
 * What a session dropped on an AUTOMATIC folder group does (#1603, Dan
 * 2026-11-17: "yes, convert it").
 *
 *   none     it is already in the group, or it cannot be regrouped at all
 *            (a card main has never heard of, #687)
 *   ungroup  it belongs to this folder but sits in a group you made: taking
 *            it out of that group is all it needs, and the folder rule puts it
 *            back in this one
 *   promote  anything else: the automatic group becomes a group you own, with
 *            its members in their order and the dropped session last
 *
 * One function for the rail and the strip, so the two lists cannot answer the
 * same drop differently.
 */
export type AutoDrop = 'none' | 'ungroup' | 'promote';

export function autoGroupDrop(
  dragged: (AutoGroupable & { status?: string }) | undefined,
  group: { key: string; memberIds: readonly string[] }
): AutoDrop {
  if (!dragged || dragged.status === 'not-started') return 'none';
  if (group.memberIds.includes(dragged.id)) return 'none';
  const key = dragged.autoKey ?? dragged.folder;
  if (dragged.groupId && key === group.key) return 'ungroup';
  return 'promote';
}

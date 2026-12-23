import { LineageMap, NO_LINEAGE } from './dispatch-lineage';
import { NO_PINS, PinSet } from './pinning';
import { pathKey, worktreeFor, type WorktreeInfo } from '../../../shared/projects';
import { headsOf, orderSections } from '../../../shared/worktree-order';
import {
  applyManualOrder,
  autoBucket,
  groupBucket,
  LOOSE_BUCKET,
  ManualOrder,
  nestPinAware,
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
}

/**
 * Where a session is WORKING (#1616): the worktree its agent moved into, else
 * the folder it started in. What the Changes, history and diff views and the
 * project card's worktree section read; `folder` stays the start folder.
 */
export function workFolderOf(s: { folder?: string; workFolder?: string }): string | undefined {
  return s.workFolder || s.folder;
}

/** What `railOrder` needs to know about a project (E42, #1637). */
export interface ProjectForOrder {
  id: string;
  commonDir: string;
  hiddenWorktrees: readonly string[];
  /** null when git could not be read: members still land, in `unplaced` */
  worktrees: readonly WorktreeInfo[] | null;
  /** the user's order for the worktree sections (issue 1869); unset = git's */
  worktreeOrder?: readonly string[];
}

/** One worktree section of a project card, in render order. */
export interface ProjectWorktreeRows<T> {
  /** as git printed it; '' for the "could not tell which worktree" section */
  path: string;
  info: WorktreeInfo | null;
  /** the manual-order bucket these rows reorder within */
  bucket: string;
  members: T[];
  /**
   * The app places this section, not the user (issue 1869): every session in
   * it was started by another session that is still open. It takes no slot in
   * the saved order and cannot be moved by hand.
   */
  placed?: boolean;
  /**
   * The folder of the section this one is drawn under (issue 1868): the
   * section of the session that started every session in it. Set only on a
   * placed section that really is drawn there.
   */
  under?: string;
}

/**
 * The session at the top of the "who started whom" chain above `id`, inside
 * one project: walk up while the starter is open and sits in the project
 * (issue 1868). A worker's own workers end at the same top, so nesting is one
 * level deep. Undefined for a session nobody open in the project started.
 */
export function topStarterOf(
  id: string,
  starters: ReadonlyMap<string, string>,
  open: ReadonlySet<string>,
  inProject: (id: string) => boolean
): string | undefined {
  let at = id;
  const seen = new Set([id]);
  for (;;) {
    const by = starters.get(at);
    if (by === undefined || seen.has(by) || !open.has(by) || !inProject(by)) break;
    seen.add(by);
    at = by;
  }
  return at === id ? undefined : at;
}

/**
 * The one top starter of every session in a section (issue 1868), or
 * undefined when there is none, or more than one.
 */
export function sharedTopStarter(
  members: ReadonlyArray<{ id: string }>,
  starters: ReadonlyMap<string, string>,
  open: ReadonlySet<string>,
  inProject: (id: string) => boolean
): string | undefined {
  let top: string | undefined;
  for (const m of members) {
    const t = topStarterOf(m.id, starters, open, inProject);
    if (t === undefined || (top !== undefined && t !== top)) return undefined;
    top = t;
  }
  return top;
}

/**
 * Is a worktree section PLACED by the app (issue 1869)? It holds sessions, and
 * each one was started by a session that is still open. An empty section, or
 * one the user started a session of his own in, or one whose starter is gone,
 * is his.
 */
export function isPlacedSection(
  members: ReadonlyArray<{ id: string }>,
  starters: ReadonlyMap<string, string>,
  open: ReadonlySet<string>
): boolean {
  if (members.length === 0 || starters.size === 0) return false;
  return members.every((m) => {
    const by = starters.get(m.id);
    return by !== undefined && by !== m.id && open.has(by);
  });
}

/**
 * Is a session with this `repoKey` drawn in a project (E42, #1637)? Then the
 * project, not its group, decides where it sits, so a group move would change
 * a `groupId` nobody can see. Every surface that offers one asks this first.
 */
export const isProjectMember = (
  repoKey: string | undefined,
  projects: ReadonlyArray<{ commonDir: string }>
): boolean => !!repoKey && projects.some((p) => pathKey(p.commonDir) === repoKey);

/** No session was started by another: the common case, and `railOrder`'s default. */
export const NO_STARTERS: ReadonlyMap<string, string> = new Map();
const NO_IDS: ReadonlySet<string> = new Set();

/** A project's manual-order bucket for one worktree (`path` '' = unplaced). */
export const projectBucket = (projectId: string, path: string): string =>
  `project:${projectId}:${path === '' ? '' : pathKey(path)}`;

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
/**
 * A worker session drawn under the PM session that started it (issue 2144)
 * instead of in a place of its own.
 */
export interface UnderPm {
  /** the PM session's card */
  pm: string;
  /**
   * The worktree section that is left out because every session in it is under
   * a PM session: its menu is reached from the worker session's row instead.
   */
  section?: { projectId: string; path: string; info: WorktreeInfo };
}

export interface RailOrderResult<T> {
  /**
   * Projects (E42, #1637), in their stored order, each with its worktree
   * sections. Drawn FIRST, and counted first by Ctrl+1..9. A worktree the user
   * hid is left out unless a session is in it: a session is never hidden.
   */
  projects: Array<{ id: string; worktrees: Array<ProjectWorktreeRows<T>> }>;
  /** persistent groups paired with their members, in render order */
  groups: Array<{ id: string; members: T[] }>;
  /** emergent auto-groups paired with their members, in render order */
  autoGroups: Array<{ key: string; members: T[] }>;
  /** ungrouped sessions that didn't land in an auto-group */
  loose: T[];
  /** every session, flattened in the order the rail paints it */
  flat: T[];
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
   * card id -> how deep this pass NESTED it under the session that dispatched
   * it (#951, §5.15). Absent means top level.
   *
   * ⚠️ IT IS THE PLACEMENT, NOT THE LINEAGE. A row appears here only if
   * `nestWithin` really put it under its parent's subtree in this bucket and on
   * this side of the pin boundary — so a card whose author has been closed, or
   * whose author is in another group, is simply absent and the rail draws no
   * `↳`. That is what makes "no orphan with a dangling connector" true by
   * construction; see `lib/dispatch-lineage`'s header.
   */
  depthOf: ReadonlyMap<string, number>;
  /**
   * worker card id -> the PM session it is drawn under (issue 2144). These rows
   * are in `flat` and in their PM session's list of members, directly after it,
   * and in NO bucket: the app places them, so there is nothing to reorder.
   */
  underPm: ReadonlyMap<string, UnderPm>;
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
   * Which session dispatched which (#951, §5.15) — the FOURTH layer, applied
   * after the pin sort and inside each bucket.
   *
   * It goes in HERE rather than in a pass of its own beside the rail, and the
   * issue is explicit about why: rail order is derived, there is exactly one
   * derivation, and `Ctrl+1..9` counts against this call. A parallel nesting pass
   * is how the rail and the keyboard end up disagreeing about what is third.
   */
  lineage: LineageMap = NO_LINEAGE,
  /**
   * Projects (E42, #1637), the FIFTH input. A session whose `repoKey` is a
   * project's common dir is drawn in that project and nowhere else: the project
   * wins over a group the session is filed in (its `groupId` is kept, and used
   * again if the project is removed) and over the automatic folder group.
   */
  projects: readonly ProjectForOrder[] = [],
  /**
   * Who started whom (#1800), card id -> the starter's card id: the SIXTH
   * input, read only to tell a worktree section the app places from one the
   * user moves (issue 1869). Empty: every section is the user's.
   */
  starters: ReadonlyMap<string, string> = NO_STARTERS,
  /**
   * The cards that are PM sessions (issue 2144), the SEVENTH input. One stands
   * first in its bucket, and the sessions it started are drawn under it,
   * wherever they work: the job is one thing in the list, not eight.
   */
  pms: ReadonlySet<string> = NO_PMS
): RailOrderResult<T> {
  const openIds = starters.size > 0 ? new Set(sessions.map((s) => s.id)) : NO_IDS;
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
  // project id -> worktree path ('' = could not place) -> members, arrival order
  const inProject = new Map<string, Map<string, T[]>>();
  const grouped = new Map<string, T[]>();
  for (const g of groups) grouped.set(g.id, []);
  const ungrouped: T[] = [];
  const underPm = new Map<string, UnderPm>();
  const workersOf = new Map<string, T[]>();
  // project id -> worktree path -> the worker sessions taken out of it
  const takenFrom = new Map<string, Map<string, string[]>>();
  for (const s of sessions) {
    const p = s.repoKey ? projectOf.get(s.repoKey) : undefined;
    const by = pms.size > 0 ? starters.get(s.id) : undefined;
    // a PM session of its own is never under another one
    const pm = by !== undefined && by !== s.id && pms.has(by) && openIds.has(by) && !pms.has(s.id) ? by : undefined;
    if (pm !== undefined) {
      underPm.set(s.id, { pm });
      workersOf.set(pm, [...(workersOf.get(pm) ?? []), s]);
    }
    if (p) {
      // GIT'S answer first: `autoKey` is the folder's toplevel as git printed
      // it, which is the worktree's own path in git's spelling. Comparing the
      // session's folder string instead misses whenever the two spellings of
      // one folder differ, which on Windows they do: a temp folder under an
      // 8.3 short name (`RUNNER~1`) against git's long one (CI, #1637). The
      // folder comparison stays as the fallback for a card with no key yet.
      const top = s.autoKey ? pathKey(s.autoKey) : null;
      const byTop = top && p.worktrees?.find((w) => pathKey(w.path) === top)?.path;
      const at = workFolderOf(s);
      const wt = byTop || (at && p.worktrees && worktreeFor(at, p.worktrees)) || '';
      if (pm !== undefined) {
        const taken = takenFrom.get(p.id) ?? new Map<string, string[]>();
        taken.set(wt, [...(taken.get(wt) ?? []), s.id]);
        takenFrom.set(p.id, taken);
        continue;
      }
      const byWt = inProject.get(p.id) ?? new Map<string, T[]>();
      const list = byWt.get(wt) ?? [];
      list.push(s);
      byWt.set(wt, list);
      inProject.set(p.id, byWt);
    } else if (pm !== undefined) continue;
    else if (s.groupId && grouped.has(s.groupId)) grouped.get(s.groupId)!.push(s);
    else ungrouped.push(s);
  }
  const auto = computeAutoGroups(ungrouped);
  const autoMemberIds = new Set(auto.flatMap((g) => g.memberIds));
  const byId = new Map(ungrouped.map((s) => [s.id, s]));
  // #559's manual order goes on BETWEEN membership and the pin sort, per
  // bucket, and the pin sort still runs last — see lib/rail-order's header for
  // the decision and why it went that way rather than the other.
  const buckets = new Map<string, string[]>();
  const bucketOf = new Map<string, string>();
  const depthOf = new Map<string, number>();
  const settle = (key: string, members: T[]): T[] => {
    const sorted = sortFirst(applyManualOrder(members, manual.get(key)), pins, pms);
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
    if (lineage.size > 0 && sorted.length > 1) {
      const nested = nestPinAware(
        sorted.map((s) => s.id),
        pins,
        lineage
      );
      const byIdHere = new Map(sorted.map((s) => [s.id, s]));
      // `nestPinAware` returns every id it was handed, exactly once — its own
      // contract, cycles included — so this cannot drop a row, and the `!` is over
      // that guarantee rather than over a hope.
      out = nested.ids.map((id) => byIdHere.get(id)!);
      for (const [id, d] of nested.depth) depthOf.set(id, d);
    }
    buckets.set(
      key,
      out.map((s) => s.id)
    );
    for (const s of out) bucketOf.set(s.id, key);
    if (workersOf.size === 0) return out;
    return out.flatMap((s) => [s, ...sortFirst(workersOf.get(s.id) ?? [], pins, NO_PMS)]);
  };
  const orderedProjects = projects
    .filter((p) => projectOf.get(pathKey(p.commonDir)) === p)
    .map((p) => {
      const byWt = inProject.get(p.id) ?? new Map<string, T[]>();
      const hidden = new Set(p.hiddenWorktrees.map(pathKey));
      const inGitOrder: Array<ProjectWorktreeRows<T>> = [];
      for (const info of p.worktrees ?? []) {
        // a bare repo's entry is its git dir, not a checkout: no section, or
        // its ⊕ would start a session inside .git (#1637 review)
        if (info.bare) continue;
        const members = byWt.get(info.path) ?? [];
        const taken = members.length === 0 ? takenFrom.get(p.id)?.get(info.path) : undefined;
        if (taken) {
          for (const id of taken) underPm.get(id)!.section = { projectId: p.id, path: info.path, info };
          continue;
        }
        if (hidden.has(pathKey(info.path)) && members.length === 0) continue;
        const bucket = projectBucket(p.id, info.path);
        const placed = isPlacedSection(members, starters, openIds);
        inGitOrder.push({
          path: info.path,
          info,
          bucket,
          members: settle(bucket, members),
          ...(placed ? { placed } : {}),
        });
      }
      // issue 1868: a placed section whose sessions share one top starter in
      // this project is drawn under that starter's section
      const sectionOfId = new Map<string, string>();
      for (const s of inGitOrder) for (const m of s.members) sectionOfId.set(m.id, s.path);
      const headOf = (s: ProjectWorktreeRows<T>): string | undefined => {
        if (!s.placed) return undefined;
        const top = sharedTopStarter(s.members, starters, openIds, (id) => sectionOfId.has(id));
        return top === undefined ? undefined : sectionOfId.get(top);
      };
      const isPlaced = (s: ProjectWorktreeRows<T>): boolean => !!s.placed;
      for (const [s] of headsOf(inGitOrder, isPlaced, headOf)) s.under = headOf(s);
      // issue 1869: the user's order over git's; none saved and no workers
      // under a starter = git's, untouched. The "could not tell" section below
      // is never in it and stays last.
      const sections = orderSections(inGitOrder, p.worktreeOrder, isPlaced, (s) => s.under);
      const unplaced = byWt.get('') ?? [];
      if (unplaced.length > 0) {
        const bucket = projectBucket(p.id, '');
        sections.push({ path: '', info: null, bucket, members: settle(bucket, unplaced) });
      }
      return { id: p.id, worktrees: sections };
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
  return {
    projects: orderedProjects,
    groups: orderedGroups,
    autoGroups: orderedAuto,
    loose,
    flat: [
      ...orderedProjects.flatMap((p) => p.worktrees.flatMap((w) => w.members)),
      ...orderedGroups.flatMap((g) => g.members),
      ...orderedAuto.flatMap((g) => g.members),
      ...loose,
    ],
    buckets,
    bucketOf,
    depthOf,
    underPm,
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

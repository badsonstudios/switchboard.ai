// Project groups (#1801): several projects under one heading that folds, for
// one product spread over several repos.
//
// ONE LEVEL. A group holds projects; it never holds a group, and it has
// nothing to do with SESSION groups, which hold sessions. A project is in one
// group at most. A group with no project left does not exist: taking out the
// last one deletes it (unlike a session group, which stays when empty).
//
// THE ORDER IS NOT STORED TWICE. The Sessions list draws the Projects block
// in one order, groups and loose projects together. That order is the order
// of the stored project list (`state.projects`, as before this ticket) with
// one invariant added: a group's projects sit TOGETHER in that list, in the
// order of the group's own `projectIds`, and the group is drawn where its
// first project is. So the top-level order is read off the project list
// (`arrange`), and there is no second list of ids that could name something
// that is gone. Every change goes through this module (`moveItem` and the
// helpers on it) and comes out as the two things main stores: the project
// ids in order, and the groups.
//
// CONSTANT-ONLY, NO IMPORTS: main, the window and the tests all read it.

/** A group's name, at most. */
export const PROJECT_GROUP_NAME_MAX = 80;

export interface ProjectGroupRecord {
  id: string;
  name: string;
  color: string;
  /** its projects, in the order they are drawn inside it */
  projectIds: string[];
}

/** One thing in the Projects block's top-level order. */
export interface ProjectTopRef {
  kind: 'project' | 'projectGroup';
  id: string;
}

/** The Projects block as it is drawn: the top-level order, and each group's members. */
export interface ProjectArrangement {
  top: ProjectTopRef[];
  groups: ProjectGroupRecord[];
}

/** Where a moved thing goes: into a group or to the top level, before something or last. */
export interface ProjectMoveTarget {
  /** the group to put a PROJECT in; null = the top level */
  groupId: string | null;
  /** what it lands just before, in that container; null = last */
  before: ProjectTopRef | null;
}

/** The fold key of a project group in the list's `collapsed` set. */
export function projectGroupFoldKey(id: string): string {
  return `projectGroup:${id}`;
}

export function sameRef(a: ProjectTopRef | null, b: ProjectTopRef | null): boolean {
  return a === b || (!!a && !!b && a.kind === b.kind && a.id === b.id);
}

/** A name as it is kept: one line, trimmed, capped; '' when there is nothing left. */
export function projectGroupNameOf(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, PROJECT_GROUP_NAME_MAX);
}

/**
 * Groups read back from disk, made usable (fail-open): an id of a project
 * that no longer exists is dropped, a project named by two groups stays in the
 * FIRST only, a group left with no project is dropped, and anything that is
 * not a group at all is skipped. `isColor` says whether a colour is one the
 * app draws; a group whose colour is not gets `fallbackColor`.
 */
export function sanitizeProjectGroups(
  raw: unknown,
  projectIds: readonly string[],
  isColor: (c: unknown) => boolean = (c) => typeof c === 'string' && c !== '',
  fallbackColor = ''
): ProjectGroupRecord[] {
  if (!Array.isArray(raw)) return [];
  const known = new Set(projectIds);
  const taken = new Set<string>();
  const ids = new Set<string>();
  const out: ProjectGroupRecord[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const g = entry as Record<string, unknown>;
    if (typeof g.id !== 'string' || g.id === '' || g.id.length > 200 || ids.has(g.id)) continue;
    const name = projectGroupNameOf(g.name);
    if (!name || !Array.isArray(g.projectIds)) continue;
    const members: string[] = [];
    for (const pid of g.projectIds) {
      if (typeof pid !== 'string' || !known.has(pid) || taken.has(pid)) continue;
      taken.add(pid);
      members.push(pid);
    }
    if (members.length === 0) continue;
    ids.add(g.id);
    out.push({
      id: g.id,
      name,
      color: isColor(g.color) ? (g.color as string) : fallbackColor,
      projectIds: members,
    });
  }
  return out;
}

/**
 * The Projects block from what is stored: the project ids in their stored
 * order, and the groups (already sane). A group is drawn where its first
 * project stands in the stored order.
 */
export function arrange(projectIds: readonly string[], groups: readonly ProjectGroupRecord[]): ProjectArrangement {
  const groupOf = new Map<string, ProjectGroupRecord>();
  for (const g of groups) for (const pid of g.projectIds) if (!groupOf.has(pid)) groupOf.set(pid, g);
  const known = new Set(projectIds);
  const top: ProjectTopRef[] = [];
  const emitted = new Set<string>();
  for (const pid of projectIds) {
    const g = groupOf.get(pid);
    if (!g) top.push({ kind: 'project', id: pid });
    else if (!emitted.has(g.id)) {
      emitted.add(g.id);
      top.push({ kind: 'projectGroup', id: g.id });
    }
  }
  return {
    top,
    groups: groups
      .filter((g) => emitted.has(g.id))
      .map((g) => ({ ...g, projectIds: g.projectIds.filter((pid) => known.has(pid) && groupOf.get(pid) === g) })),
  };
}

/** The project ids in the order the block draws them: what main stores as the project list's order. */
export function flatten(a: ProjectArrangement): string[] {
  const byId = new Map(a.groups.map((g) => [g.id, g]));
  return a.top.flatMap((r) => (r.kind === 'project' ? [r.id] : (byId.get(r.id)?.projectIds ?? [])));
}

/** The group a project is in, or null. */
export function groupOfProject(a: ProjectArrangement, projectId: string): ProjectGroupRecord | null {
  return a.groups.find((g) => g.projectIds.includes(projectId)) ?? null;
}

/** Take a project out of wherever it is. A group left empty goes; `at` is where it stood at the top level. */
function lift(a: ProjectArrangement, projectId: string): { next: ProjectArrangement; at: number } | null {
  const loose = a.top.findIndex((r) => r.kind === 'project' && r.id === projectId);
  if (loose >= 0) return { next: { top: a.top.filter((_, i) => i !== loose), groups: a.groups }, at: loose };
  const g = groupOfProject(a, projectId);
  if (!g) return null;
  const gi = a.top.findIndex((r) => r.kind === 'projectGroup' && r.id === g.id);
  const rest = g.projectIds.filter((p) => p !== projectId);
  if (rest.length === 0) {
    return {
      next: { top: a.top.filter((_, i) => i !== gi), groups: a.groups.filter((x) => x.id !== g.id) },
      at: gi,
    };
  }
  return {
    next: { top: a.top, groups: a.groups.map((x) => (x.id === g.id ? { ...x, projectIds: rest } : x)) },
    // just after the group it left
    at: gi + 1,
  };
}

/**
 * Move a project or a group. Answers the new arrangement, or NULL for a move
 * that names something that is not there or makes no sense (a group into a
 * group, a thing before itself, a `before` that is not in the target).
 * A move to where the thing already is answers an arrangement equal to `a`.
 */
export function moveItem(a: ProjectArrangement, item: ProjectTopRef, to: ProjectMoveTarget): ProjectArrangement | null {
  if (sameRef(item, to.before)) return null;
  if (item.kind === 'projectGroup') {
    if (to.groupId !== null) return null;
    const from = a.top.findIndex((r) => sameRef(r, item));
    if (from < 0) return null;
    const rest = a.top.filter((_, i) => i !== from);
    const at = to.before === null ? rest.length : rest.findIndex((r) => sameRef(r, to.before));
    if (at < 0) return null;
    return { top: [...rest.slice(0, at), item, ...rest.slice(at)], groups: a.groups };
  }
  // a project
  if (to.groupId !== null) {
    if (!a.groups.some((g) => g.id === to.groupId)) return null;
    if (to.before !== null && to.before.kind !== 'project') return null;
    const lifted = lift(a, item.id);
    if (!lifted) return null;
    // the target group can only have gone if the project was its last member
    const target = lifted.next.groups.find((g) => g.id === to.groupId);
    if (!target) {
      // alone in its own group, moved "into" it: where it already is
      return to.before === null ? a : null;
    }
    const before = to.before;
    const at = before === null ? target.projectIds.length : target.projectIds.indexOf(before.id);
    if (at < 0) return null;
    const members = [...target.projectIds.slice(0, at), item.id, ...target.projectIds.slice(at)];
    return {
      top: lifted.next.top,
      groups: lifted.next.groups.map((g) => (g.id === target.id ? { ...g, projectIds: members } : g)),
    };
  }
  // to the top level
  if (to.before !== null && !a.top.some((r) => sameRef(r, to.before))) return null;
  const lifted = lift(a, item.id);
  if (!lifted) return null;
  const top = lifted.next.top;
  let at = to.before === null ? top.length : top.findIndex((r) => sameRef(r, to.before));
  // "before the group I was the last member of": that group is gone, so where it stood
  if (at < 0) at = Math.min(lifted.at, top.length);
  return { top: [...top.slice(0, at), item, ...top.slice(at)], groups: lifted.next.groups };
}

/** Put a project in a group (last), or take it out (`null`: it lands just after the group it left). */
export function setProjectGroup(a: ProjectArrangement, projectId: string, groupId: string | null): ProjectArrangement | null {
  const current = groupOfProject(a, projectId);
  if ((current?.id ?? null) === groupId) return a;
  if (groupId !== null) return moveItem(a, { kind: 'project', id: projectId }, { groupId, before: null });
  const lifted = lift(a, projectId);
  if (!lifted) return null;
  const top = lifted.next.top;
  const at = Math.min(lifted.at, top.length);
  return {
    top: [...top.slice(0, at), { kind: 'project', id: projectId }, ...top.slice(at)],
    groups: lifted.next.groups,
  };
}

/**
 * A new group holding one project. It takes the project's own place when the
 * project was loose, and goes just after the group the project left otherwise.
 */
export function createProjectGroup(
  a: ProjectArrangement,
  group: { id: string; name: string; color: string },
  projectId: string
): ProjectArrangement | null {
  if (a.groups.some((g) => g.id === group.id)) return null;
  const lifted = lift(a, projectId);
  if (!lifted) return null;
  const top = lifted.next.top;
  const at = Math.min(lifted.at, top.length);
  return {
    top: [...top.slice(0, at), { kind: 'projectGroup', id: group.id }, ...top.slice(at)],
    groups: [...lifted.next.groups, { ...group, projectIds: [projectId] }],
  };
}

/** Delete a group. Its projects stay, loose, where the group was, in their order. */
export function removeProjectGroup(a: ProjectArrangement, groupId: string): ProjectArrangement | null {
  const g = a.groups.find((x) => x.id === groupId);
  const at = a.top.findIndex((r) => r.kind === 'projectGroup' && r.id === groupId);
  if (!g || at < 0) return null;
  return {
    top: [
      ...a.top.slice(0, at),
      ...g.projectIds.map((id): ProjectTopRef => ({ kind: 'project', id })),
      ...a.top.slice(at + 1),
    ],
    groups: a.groups.filter((x) => x.id !== groupId),
  };
}

/**
 * Move up / Move down, one step. A project INSIDE a group steps among that
 * group's projects and stops at its ends (leaving a group is a different
 * action). A loose project or a group steps over its neighbour at the top
 * level, whichever kind that is. NULL when the step would do nothing.
 */
export function stepTarget(
  a: ProjectArrangement,
  item: ProjectTopRef,
  direction: 'up' | 'down'
): ProjectMoveTarget | null {
  const g = item.kind === 'project' ? groupOfProject(a, item.id) : null;
  const list: ProjectTopRef[] = g ? g.projectIds.map((id) => ({ kind: 'project', id })) : a.top;
  const i = list.findIndex((r) => sameRef(r, item));
  if (i < 0) return null;
  const groupId = g ? g.id : null;
  if (direction === 'up') return i === 0 ? null : { groupId, before: list[i - 1] };
  if (i >= list.length - 1) return null;
  return { groupId, before: list[i + 2] ?? null };
}

/** Are two arrangements the same thing on screen? (order and membership; names and colours are not moves) */
export function sameArrangement(a: ProjectArrangement, b: ProjectArrangement): boolean {
  if (a.top.length !== b.top.length || a.groups.length !== b.groups.length) return false;
  if (!a.top.every((r, i) => sameRef(r, b.top[i]))) return false;
  const byId = new Map(b.groups.map((g) => [g.id, g]));
  return a.groups.every((g) => {
    const o = byId.get(g.id);
    return !!o && o.projectIds.length === g.projectIds.length && o.projectIds.every((p, i) => p === g.projectIds[i]);
  });
}

/** A move target off a channel, or nothing. */
export function moveTargetOf(raw: unknown): ProjectMoveTarget | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (r.groupId !== null && typeof r.groupId !== 'string') return undefined;
  if (r.before === null) return { groupId: r.groupId, before: null };
  const before = topRefOf(r.before);
  return before ? { groupId: r.groupId, before } : undefined;
}

/** A ref off a channel, or nothing. */
export function topRefOf(raw: unknown): ProjectTopRef | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if ((r.kind !== 'project' && r.kind !== 'projectGroup') || typeof r.id !== 'string' || r.id === '') return undefined;
  return { kind: r.kind, id: r.id };
}

/** Where a dragged card is held: over a project card, over a group's heading, or over the mark that closes a group. */
export type ProjectDropSpot =
  | { on: 'project'; id: string; edge: 'before' | 'after' }
  | { on: 'groupHeader'; id: string; edge: 'before' | 'after' }
  | { on: 'groupEnd'; id: string };

/** the item after `ref` in `list`, not counting the one being dragged */
function nextAfter(list: readonly ProjectTopRef[], ref: ProjectTopRef, dragged: ProjectTopRef): ProjectTopRef | null {
  const i = list.findIndex((r) => sameRef(r, ref));
  if (i < 0) return null;
  return list.slice(i + 1).find((r) => !sameRef(r, dragged)) ?? null;
}

/**
 * What a drop means. One answer for the drop line and for the landing, so the
 * two cannot disagree. NULL when the drop would change nothing or makes no
 * sense, and then no line is drawn.
 *
 * - A project on a project: beside it, in whatever list that card is in (so a
 *   drop inside a group joins the group, and a drop on a loose card leaves one).
 * - A project on the LOWER half of a group's heading: it joins the group,
 *   last. On the UPPER half it goes just above the group, at the top level:
 *   without that, nothing could be dragged above a group that is first.
 * - A group on a project inside another group: beside that group.
 * - Anything on a group's closing mark: just after the group, at the top level.
 */
export function dropTarget(a: ProjectArrangement, dragged: ProjectTopRef, spot: ProjectDropSpot): ProjectMoveTarget | null {
  let to: ProjectMoveTarget | null = null;
  const groupRef = (id: string): ProjectTopRef => ({ kind: 'projectGroup', id });
  const besideTop = (ref: ProjectTopRef, edge: 'before' | 'after'): ProjectMoveTarget => ({
    groupId: null,
    before: edge === 'before' ? ref : nextAfter(a.top, ref, dragged),
  });
  if (spot.on === 'groupEnd') {
    to = besideTop(groupRef(spot.id), 'after');
  } else if (spot.on === 'groupHeader') {
    const joins = dragged.kind === 'project' && spot.edge === 'after';
    to = joins ? { groupId: spot.id, before: null } : besideTop(groupRef(spot.id), spot.edge);
    // already in it: dropping on its own heading is not a move to the end
    if (joins && groupOfProject(a, dragged.id)?.id === spot.id) return null;
  } else {
    const target: ProjectTopRef = { kind: 'project', id: spot.id };
    const g = groupOfProject(a, spot.id);
    if (!g) to = besideTop(target, spot.edge);
    else if (dragged.kind === 'projectGroup') to = besideTop(groupRef(g.id), spot.edge);
    else {
      const members = g.projectIds.map((id): ProjectTopRef => ({ kind: 'project', id }));
      to = { groupId: g.id, before: spot.edge === 'before' ? target : nextAfter(members, target, dragged) };
    }
  }
  if (sameRef(dragged, to.before)) return null;
  const moved = moveItem(a, dragged, to);
  return moved && !sameArrangement(moved, a) ? to : null;
}

/** One string per arrangement on screen: changes exactly when order or membership does. */
export function arrangementKey(a: ProjectArrangement): string {
  const byId = new Map(a.groups.map((g) => [g.id, g]));
  return a.top
    .map((r) => (r.kind === 'project' ? r.id : `[${r.id}:${(byId.get(r.id)?.projectIds ?? []).join(',')}]`))
    .join('|');
}

/**
 * Where the drop LINE belongs for a spot, which is not always the thing under
 * the pointer: a dragged GROUP never lands inside another group, so over a
 * member card or an open heading it is shown against that group's own edges.
 * `open` says whether the group's cards are drawn (a folded one has no closing
 * mark to draw a line on).
 */
export function shownSpot(
  a: ProjectArrangement,
  dragged: ProjectTopRef,
  spot: ProjectDropSpot,
  open: (groupId: string) => boolean
): ProjectDropSpot {
  if (dragged.kind !== 'projectGroup') return spot;
  if (spot.on === 'project') {
    const g = groupOfProject(a, spot.id);
    if (!g) return spot;
    return spot.edge === 'before' ? { on: 'groupHeader', id: g.id, edge: 'before' } : { on: 'groupEnd', id: g.id };
  }
  if (spot.on === 'groupHeader' && spot.edge === 'after' && open(spot.id)) return { on: 'groupEnd', id: spot.id };
  return spot;
}

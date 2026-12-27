// The order the plain sessions start out in (issue 2257).
//
// 0.8.167 kept one order per list: one for each worktree of a project, one for
// each group the user made, one for each folder two sessions shared, and one for
// the rest. Now there is one list. It is made ONCE, on the first start of a
// version without groups, out of what 0.8.167 had on the screen, from top to
// bottom: the projects as they are stored, each one's worktrees as the user had
// put them and then as git has them, then the groups, the folders, the others.
// After that the new order is the user's and this is not read.
//
// SO IT IS THE RULE OF 0.8.167, whole: `plain-order.recorded.json` holds what its
// own code answered. The pins, and who is drawn under whom, are put on top of an
// order by `railOrder`, there as here, so they are not in this one.
//
// The old order (`railOrder`), the groups, each session's `groupId` and a
// project's `worktreeOrder` are only read here. The groups come from what the
// upgrade noted before it took them out (`OrderFrom`, issue 2260).
import { pathKey, worktreeFor, type WorktreeInfo } from '../../../shared/projects';
import { workFolderOf, worktreeOfSession, type Listable } from './list-order';
import { applyManualOrder } from './rail-order';
import { drawnParents, rootOf, type Parents } from './session-tree';

/** Where the order of 0.8.167 is in the ui blob: list -> card ids. */
export const OLD_ORDER_KEY = 'railOrder';

/** A session, and the group 0.8.167 had it in. */
export type OldSession = Pick<Listable, 'id' | 'autoKey' | 'folder' | 'repoKey' | 'workFolder'> & { groupId?: string };

export interface OldProject {
  id: string;
  commonDir: string;
  primaryPath?: string;
  hiddenWorktrees: readonly string[];
  /** null when git could not be read */
  worktrees: readonly WorktreeInfo[] | null;
  /** the user's order for them; unset = git's */
  worktreeOrder?: readonly string[];
}

export interface OldArrangement {
  /** the groups' ids, from top to bottom */
  groupIds: readonly string[];
  /** what `railOrder` held: anything that is not a list of ids is skipped */
  order: unknown;
  /** in their stored order */
  projects: readonly OldProject[];
  /** who started whom, who reviews whom, and which cards are PMs: a started session went where its starter was */
  starters: Parents;
  reviews: Parents;
  pms: ReadonlySet<string>;
}

/** The saved list of one place, or an empty one. */
function savedList(order: unknown, list: string): string[] {
  const all = order && typeof order === 'object' ? (order as Record<string, unknown>) : {};
  const ids: unknown = Object.hasOwn(all, list) ? all[list] : undefined;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
}

/** A worktree's list; `path` '' is for the sessions whose worktree git did not name. */
const worktreeList = (projectId: string, path: string): string => `project:${projectId}:${pathKey(path)}`;

export function firstPlainOrder(sessions: readonly OldSession[], old: OldArrangement): string[] {
  const { pms } = old;
  const parents = drawnParents(new Set(sessions.map((s) => s.id)), old.starters, old.reviews, pms);
  const arranged = (list: string, members: OldSession[]): OldSession[] => applyManualOrder(members, savedList(old.order, list));

  const projectOf = new Map<string, OldProject>();
  for (const p of old.projects) if (!projectOf.has(pathKey(p.commonDir))) projectOf.set(pathKey(p.commonDir), p);
  // project -> worktree -> who is in it, and the worktrees whose sessions were all in a PM's tree
  const inProject = new Map([...projectOf.values()].map((p) => [p, new Map<string, OldSession[]>()]));
  const onlyWorkers = new Map([...projectOf.values()].map((p) => [p, new Set<string>()]));
  const inGroup = new Map<string, OldSession[]>(old.groupIds.map((id) => [id, []]));
  const others: OldSession[] = [];
  // the list a session with a place of its own was in
  const homeOf = new Map<string, OldSession[]>();
  const following: OldSession[] = [];
  const inPmTree: OldSession[] = [];
  const settleIn = (list: OldSession[], s: OldSession): void => {
    list.push(s);
    homeOf.set(s.id, list);
  };
  for (const s of sessions) {
    const p = s.repoKey ? projectOf.get(s.repoKey) : undefined;
    const underPm = parents.has(s.id) && pms.has(rootOf(s.id, parents));
    const group = s.groupId ? inGroup.get(s.groupId) : undefined;
    if (underPm) inPmTree.push(s);
    if (p) {
      const at = worktreeOfSession(s, p.worktrees) ?? '';
      if (underPm) {
        onlyWorkers.get(p)!.add(at);
        continue;
      }
      const lists = inProject.get(p)!;
      if (!lists.has(at)) lists.set(at, []);
      settleIn(lists.get(at)!, s);
    } else if (underPm) continue;
    else if (group) settleIn(group, s);
    else if (parents.has(s.id)) following.push(s);
    else others.push(s);
  }

  // One that was started, and has no place of its own, is in its starter's; with
  // a loose starter the folder rule spoke first
  const folderOf = (s: OldSession): string | undefined => s.autoKey ?? s.folder;
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const besideLoose = new Map<string, OldSession[]>();
  for (const s of following) {
    let up = parents.get(s.id)!;
    while (!homeOf.has(up) && parents.has(up)) up = parents.get(up)!;
    const home = homeOf.get(up);
    if (home) home.push(s);
    else if (folderOf(s) === folderOf(byId.get(up)!)) others.push(s);
    else besideLoose.set(up, [...(besideLoose.get(up) ?? []), s]);
  }
  // ...in the order they were opened, as every list started out
  const nth = new Map(sessions.map((s, i) => [s.id, i]));
  for (const list of new Set([...homeOf.values(), others])) list.sort((a, b) => nth.get(a.id)! - nth.get(b.id)!);

  const inFolder = new Map<string, OldSession[]>();
  for (const s of others) {
    const folder = folderOf(s);
    // one that names a group is in no folder's, also when that group is gone
    if (folder && !s.groupId) inFolder.set(folder, [...(inFolder.get(folder) ?? []), s]);
  }
  // one session alone in its folder was not a group
  const folders = [...inFolder]
    .filter(([, members]) => members.length > 1)
    .map(([folder, members]): [string, OldSession[]] => [folder, [...members, ...members.flatMap((s) => besideLoose.get(s.id) ?? [])]]);
  const placed = new Set(folders.flatMap(([, members]) => members));
  const loose = [...others, ...[...besideLoose.values()].flat()].filter((s) => !placed.has(s));

  return [
    ...[...inProject].flatMap(([p, lists]) => {
      const members = (path: string): OldSession[] => arranged(worktreeList(p.id, path), lists.get(path) ?? []);
      return [...worktreesAsDrawn(p, members, onlyWorkers.get(p)!, parents), ''].flatMap(members);
    }),
    ...[...inGroup].flatMap(([id, members]) => arranged(id, members)),
    ...folders.flatMap(([folder, members]) => arranged(`auto:${folder}`, members)),
    ...arranged('ungrouped', loose),
    // a PM's tree is placed by the app, there and here
    ...inPmTree,
  ].map((s) => s.id);
}

/**
 * A project's worktrees from top to bottom (issues 1868 and 1869): the ones the
 * user had put in an order, then the rest as git has them. One in which every
 * session was started by another was the app's to place: under the worktree of
 * those they were started for, else after the one git has before it.
 */
function worktreesAsDrawn(
  p: OldProject,
  members: (path: string) => OldSession[],
  onlyWorkers: ReadonlySet<string>,
  parents: Parents
): string[] {
  const hidden = new Set(p.hiddenWorktrees.map(pathKey));
  const drawn = (p.worktrees ?? [])
    .filter((w) => !w.bare && (members(w.path).length > 0 || (!onlyWorkers.has(w.path) && !hidden.has(pathKey(w.path)))))
    .map((w) => w.path);
  const at = new Map(drawn.flatMap((path) => members(path).map((s) => [s.id, path] as const)));
  const placed = new Set(drawn.filter((path) => members(path).length > 0 && members(path).every((s) => parents.has(s.id))));

  /** the nearest worktree that all of these sessions lead up to */
  const above = (path: string): string | undefined => {
    const ways = members(path).map((s) => {
      const way: string[] = [];
      for (let up = parents.get(s.id); up !== undefined && at.has(up); up = parents.get(up)) {
        if (at.get(up) !== path) way.push(at.get(up)!);
      }
      return way;
    });
    return ways[0]?.find((x) => ways.every((way) => way.includes(x)));
  };
  const wanted = new Map([...placed].flatMap((path) => ((up) => (up === undefined ? [] : [[path, up] as const]))(above(path))));
  /** one that would end up under itself is under nothing */
  const inCircle = (path: string): boolean => {
    const seen = new Set<string>();
    let up = wanted.get(path);
    while (up !== undefined && up !== path && !seen.has(up)) {
      seen.add(up);
      up = wanted.get(up);
    }
    return up === path;
  };
  const under = new Map([...wanted].filter(([path]) => !inCircle(path)));

  const slot = new Map<string, number>();
  for (const [i, path] of (p.worktreeOrder ?? []).entries()) if (!slot.has(pathKey(path))) slot.set(pathKey(path), i);
  const slotOf = (path: string): number => slot.get(pathKey(path)) ?? Infinity;
  const own = drawn.filter((path) => !placed.has(path)).sort((a, b) => (slotOf(a) === slotOf(b) ? 0 : slotOf(a) - slotOf(b)));
  // the one of the user's that git has before each of the app's
  const after = new Map<string | undefined, string[]>();
  let last: string | undefined;
  for (const path of drawn) {
    if (!placed.has(path)) last = path;
    else if (!under.has(path)) after.set(last, [...(after.get(last) ?? []), path]);
  }
  const whole = (path: string): string[] => [path, ...drawn.filter((x) => under.get(x) === path).flatMap(whole)];
  return [undefined, ...own].flatMap((path) => [
    ...(path === undefined ? [] : whole(path)),
    ...(after.get(path) ?? []).flatMap(whole),
  ]);
}

/**
 * Where git has not said what the order needs: the folders it should have
 * answered for. While one of them is there, git may still answer (it was too
 * slow, or it failed once), and an order made now could be a wrong one. When
 * they are all gone from the disk there is no answer to wait for, and 0.8.167
 * had none either.
 */
export function unansweredFolders(sessions: readonly OldSession[], old: Pick<OldArrangement, 'order' | 'projects'>): string[] {
  const out = new Set<string>();
  const all = old.order && typeof old.order === 'object' ? Object.keys(old.order) : [];
  const isIn = (folder: string | undefined, top: string | undefined): boolean =>
    !!folder && !!top && `${pathKey(folder)}/`.startsWith(`${pathKey(top)}/`);
  for (const p of old.projects) {
    const lists = all.filter((k) => k.startsWith(`project:${p.id}:`)).map((k) => new Set(savedList(old.order, k)));
    for (const s of sessions) {
      const folder = workFolderOf(s);
      if (p.worktrees === null) {
        const itsOwn = s.repoKey === pathKey(p.commonDir);
        const maybe = !s.repoKey && (isIn(folder, p.primaryPath) || lists.some((l) => l.has(s.id)));
        if (itsOwn || maybe) for (const f of [p.primaryPath, p.commonDir]) if (f) out.add(f);
      } else if (!s.repoKey && folder && worktreeFor(folder, p.worktrees)) out.add(folder);
    }
  }
  // it was arranged among the sessions of a repository, and git names none now
  const folderLists = all.filter((k) => k.startsWith('auto:'));
  for (const s of sessions) {
    const folder = workFolderOf(s);
    if (s.repoKey || !folder) continue;
    const lists = folderLists.filter((k) => savedList(old.order, k).includes(s.id));
    if (lists.some((k) => isIn(folder, k.slice(5))) && !lists.includes(`auto:${s.autoKey ?? s.folder}`)) out.add(folder);
  }
  return [...out];
}

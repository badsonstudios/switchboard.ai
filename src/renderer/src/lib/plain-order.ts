// The order the plain sessions start out in (issue 2257).
//
// 0.8.167 kept one order per list: one for each group the user made, one for
// each folder two sessions shared, and one for the rest. Now there is one list.
// It is made ONCE, on the first start of a version without groups, out of what
// was on the screen: the groups' sessions from top to bottom, then the folders',
// then the others. After that the new order is the user's and this is not read.
//
// The old order (`railOrder`), the groups and each session's `groupId` are only
// read here. They stay as they are for the version before and for issue 2260.
import { applyManualOrder } from './rail-order';

/** Where the order of 0.8.167 is in the ui blob: list -> card ids. */
export const OLD_ORDER_KEY = 'railOrder';

export interface OldArrangement {
  /** the groups' ids, from top to bottom */
  groupIds: readonly string[];
  /** what `railOrder` held: anything that is not a list of ids is skipped */
  order: unknown;
  /** the projects' `commonDir`s: two sessions in a project's folder were not a folder group */
  repoKeys: ReadonlySet<string>;
}

export function firstPlainOrder(
  sessions: ReadonlyArray<{ id: string; groupId?: string; autoKey?: string; folder?: string; repoKey?: string }>,
  old: OldArrangement
): string[] {
  const stored = old.order && typeof old.order === 'object' ? (old.order as Record<string, unknown>) : {};
  const arranged = (members: Array<{ id: string }>, list: string): string[] => {
    const ids: unknown = Object.hasOwn(stored, list) ? stored[list] : undefined;
    const order = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
    return applyManualOrder(members, order).map((m) => m.id);
  };
  const inGroup = new Map<string, Array<{ id: string }>>(old.groupIds.map((id) => [id, []]));
  const inFolder = new Map<string, Array<{ id: string }>>();
  const others: Array<{ id: string }> = [];
  for (const s of sessions) {
    const group = s.groupId === undefined ? undefined : inGroup.get(s.groupId);
    if (group) {
      group.push(s);
      continue;
    }
    others.push(s);
    const folder = s.repoKey && old.repoKeys.has(s.repoKey) ? undefined : (s.autoKey ?? s.folder);
    if (folder) inFolder.set(folder, [...(inFolder.get(folder) ?? []), s]);
  }
  // one session alone in its folder was not a group
  const folders = [...inFolder].filter(([, members]) => members.length > 1);
  const placed = new Set(folders.flatMap(([, members]) => members));
  return [
    ...[...inGroup].flatMap(([id, members]) => arranged(members, id)),
    ...folders.flatMap(([folder, members]) => arranged(members, `auto:${folder}`)),
    ...arranged(
      others.filter((s) => !placed.has(s)),
      'ungrouped'
    ),
  ];
}

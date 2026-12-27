// The groups that 0.8.167 and before kept in the workspace file (issue 2257).
//
// Nothing in the app shows or changes a group any more. What the file holds is
// carried as it is, so that going back to that version works; and this is the
// one place that reads it, for the order the plain sessions start out in
// (`groups:list`) and for the step that turns the groups into the new shape
// (issue 2260). It never writes, and it never changes what it is handed.
import { GROUP_PALETTE, RETIRED_GROUP_COLORS } from '../../shared/group-palette';
import { outOfReserved } from '../../shared/reserved-hue';
import { sanitizeProjectGroups, type ProjectGroupRecord } from '../../shared/project-groups';

/** A group of sessions the user made. A session names its group in `groupId`. */
export interface PersistedGroup {
  id: string;
  name: string;
  color: string;
  notifyScope?: 'all' | 'important' | 'muted';
}

/** Stand-in name for a group with a blank one (#327). */
export const PLACEHOLDER_GROUP_NAME = 'Untitled group';

function isSaneGroup(g: unknown): g is PersistedGroup {
  const x = g as Partial<PersistedGroup> | null;
  return typeof x?.id === 'string' && typeof x.name === 'string' && typeof x.color === 'string';
}

/** The groups that can be read, in the order the list had them. A retired colour comes out as the one that took its place (#1165). */
export function storedGroupsOf(raw: unknown): PersistedGroup[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isSaneGroup).map((g) => ({
    ...g,
    name: g.name.trim() === '' ? PLACEHOLDER_GROUP_NAME : g.name,
    color: outOfReserved(g.color, GROUP_PALETTE, RETIRED_GROUP_COLORS),
  }));
}

/** The groups of projects (#1801) that can be read, each with those of its projects that are still there. */
export function storedProjectGroupsOf(raw: unknown, projectIds: readonly string[]): ProjectGroupRecord[] {
  const palette = GROUP_PALETTE as readonly string[];
  return sanitizeProjectGroups(
    raw,
    projectIds,
    (c) => typeof c === 'string' && palette.includes(c.toLowerCase()),
    GROUP_PALETTE[0]
  );
}

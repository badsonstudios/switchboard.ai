// Project groups (#1801): several projects under one heading, in 0.8.167 and
// before. Nothing draws them any more (issue 2257). What the workspace file
// holds of them stays there, and this is how it is read, for the step that
// turns them into products (issue 2260).
//
// CONSTANT-ONLY, NO IMPORTS.

/** A group's name, at most. */
const PROJECT_GROUP_NAME_MAX = 80;

export interface ProjectGroupRecord {
  id: string;
  name: string;
  color: string;
  /** its projects, in the order they were drawn inside it */
  projectIds: string[];
}

/** A name as it is kept: one line, trimmed, capped; '' when there is nothing left. */
function projectGroupNameOf(raw: unknown): string {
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

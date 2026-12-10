// What is folded in the Sessions list, and folding many things at once
// (issue 1725).
//
// ONE SET, as it has always been: a group's id, `auto:<folder>`, `ungrouped`,
// `project:<id>` for a project card, and now `worktree:<projectId>:<folder>`
// for one worktree's section inside a card. It is persisted whole as the
// `railCollapsed` ui key. The bulk actions are bulk EDITS of that set, not a
// second kind of state: after "collapse all", opening one card by hand is the
// same single toggle it always was, and what the heading shows is read back
// off the set.
import { pathKey } from '../../../shared/projects';

/** a project card's key in the set */
export const projectFoldKey = (projectId: string): string => `project:${projectId}`;

/**
 * One worktree section's key. `path` '' is the "could not tell which
 * worktree" section, which folds like the others.
 */
export const worktreeFoldKey = (projectId: string, path: string): string =>
  `worktree:${projectId}:${path === '' ? '' : pathKey(path)}`;

/**
 * Where a set of keys stands: all open, all folded, some of each, or nothing
 * there to fold at all.
 */
export type FoldState = 'open' | 'folded' | 'mixed' | 'none';

export function foldState(keys: readonly string[], collapsed: ReadonlySet<string>): FoldState {
  if (keys.length === 0) return 'none';
  const n = keys.filter((k) => collapsed.has(k)).length;
  return n === 0 ? 'open' : n === keys.length ? 'folded' : 'mixed';
}

/** would folding (or opening) these keys change anything? */
export function canFold(keys: readonly string[], collapsed: ReadonlySet<string>, fold: boolean): boolean {
  return keys.some((k) => collapsed.has(k) !== fold);
}

/**
 * The set with every key folded (or opened), or `null` when that changes
 * nothing, so the caller writes nothing.
 */
export function foldKeys(
  collapsed: ReadonlySet<string>,
  keys: readonly string[],
  fold: boolean
): Set<string> | null {
  if (!canFold(keys, collapsed, fold)) return null;
  const next = new Set(collapsed);
  for (const k of keys) {
    if (fold) next.add(k);
    else next.delete(k);
  }
  return next;
}

/**
 * The set without the folds of worktrees git no longer lists, or `null` when
 * there are none to drop.
 *
 * FAIL-OPEN: only a project whose worktrees were READ can drop anything. A
 * project git could not read just now (`worktrees: null`) keeps every fold it
 * had, so a moment of git trouble does not unfold the list; so does a project
 * the list does not know (yet). The "could not tell which worktree" section's
 * fold is kept as well: it has no folder for git to list.
 */
export function pruneWorktreeFolds(
  collapsed: ReadonlySet<string>,
  projects: ReadonlyArray<{ id: string; worktrees: ReadonlyArray<{ path: string }> | null }>
): Set<string> | null {
  const drop: string[] = [];
  for (const p of projects) {
    if (!p.worktrees) continue;
    const prefix = `worktree:${p.id}:`;
    const live = new Set(p.worktrees.map((w) => pathKey(w.path)));
    for (const k of collapsed) {
      if (!k.startsWith(prefix)) continue;
      const folder = k.slice(prefix.length);
      if (folder !== '' && !live.has(folder)) drop.push(k);
    }
  }
  if (drop.length === 0) return null;
  const next = new Set(collapsed);
  for (const k of drop) next.delete(k);
  return next;
}

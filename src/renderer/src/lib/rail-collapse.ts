// What is folded in the Sessions list, and folding many things at once
// (issue 1725).
//
// ONE SET, as it has always been: a group's id, `auto:<folder>`, `ungrouped`,
// `project:<id>` for a project card, and now `worktree:<projectId>:<folder>`
// for one worktree's section inside a card (and `worktree-open:…` for a
// worker's box, which reads the other way round: issue 1893, below). It is
// persisted whole as the
// `railCollapsed` ui key. The bulk actions are bulk EDITS of that set, not a
// second kind of state: after "collapse all", opening one card by hand is the
// same single toggle it always was, and what the heading shows is read back
// off the set.
import { pathKey } from '../../../shared/projects';

/** the worker sessions under a PM session's row (issue 2144); its summary and bar stay when they are folded */
export const pmFoldKey = (cardId: string): string => `pm:${cardId}`;

/** the sessions drawn under any other session's row (issue 2183); they start out open */
export const treeFoldKey = (cardId: string): string => `tree:${cardId}`;

/** a project card's key in the set */
export const projectFoldKey = (projectId: string): string => `project:${projectId}`;

/**
 * One worktree section's key. `path` '' is the "could not tell which
 * worktree" section, which folds like the others.
 */
export const worktreeFoldKey = (projectId: string, path: string): string =>
  `worktree:${projectId}:${path === '' ? '' : pathKey(path)}`;

/**
 * Issue 1893: a worker's box (a section drawn under the session that started
 * its worker) STARTS FOLDED. Its key reads the other way round: in the set, it
 * means the user OPENED it. Still one set, still one toggle: a click adds or
 * removes the key, exactly as for every other one.
 *
 * The key names the box's sessions as well as its folder, so a pool folder
 * that gets its next worker starts folded again rather than inheriting the
 * last worker's "open". `|` cannot be in a Windows path and no card id has
 * one, so the folder is read back off the key's last `|`.
 */
const OPEN_PREFIX = 'worktree-open:';
export const workerBoxOpenKey = (projectId: string, path: string, sessionIds: readonly string[]): string =>
  `${OPEN_PREFIX}${projectId}:${pathKey(path)}|${[...sessionIds].sort().join(',')}`;

/** One worktree section, as much of it as its fold key needs. */
export interface FoldableSection {
  path: string;
  /** set when it is drawn under its worker's starter (issue 1868) */
  under?: string;
  members: ReadonlyArray<{ id: string }>;
}

/** The key that folds this section: a worker's box opens by its own (issue 1893). */
export function sectionFoldKey(projectId: string, s: FoldableSection): string {
  return s.under !== undefined && s.path !== '' && s.members.length > 0
    ? workerBoxOpenKey(
        projectId,
        s.path,
        s.members.map((m) => m.id)
      )
    : worktreeFoldKey(projectId, s.path);
}

/** Is the thing this key stands for folded? An "opened" key reads backwards. */
export function foldedIn(key: string, collapsed: ReadonlySet<string>): boolean {
  return key.startsWith(OPEN_PREFIX) ? !collapsed.has(key) : collapsed.has(key);
}

/**
 * Where a set of keys stands: all open, all folded, some of each, or nothing
 * there to fold at all.
 */
export type FoldState = 'open' | 'folded' | 'mixed' | 'none';

export function foldState(keys: readonly string[], collapsed: ReadonlySet<string>): FoldState {
  if (keys.length === 0) return 'none';
  const n = keys.filter((k) => foldedIn(k, collapsed)).length;
  return n === 0 ? 'open' : n === keys.length ? 'folded' : 'mixed';
}

/** would folding (or opening) these keys change anything? */
export function canFold(keys: readonly string[], collapsed: ReadonlySet<string>, fold: boolean): boolean {
  return keys.some((k) => foldedIn(k, collapsed) !== fold);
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
    // an "opened" key is IN the set when its box is open
    const present = k.startsWith(OPEN_PREFIX) ? !fold : fold;
    if (present) next.add(k);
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
    // a worker's box opened by hand (issue 1893) goes with its folder too
    const openPrefix = `${OPEN_PREFIX}${p.id}:`;
    const live = new Set(p.worktrees.map((w) => pathKey(w.path)));
    for (const k of collapsed) {
      if (k.startsWith(prefix)) {
        const folder = k.slice(prefix.length);
        if (folder !== '' && !live.has(folder)) drop.push(k);
      } else if (k.startsWith(openPrefix)) {
        const rest = k.slice(openPrefix.length);
        const bar = rest.lastIndexOf('|');
        const folder = bar < 0 ? rest : rest.slice(0, bar);
        if (!live.has(folder)) drop.push(k);
      }
    }
  }
  if (drop.length === 0) return null;
  const next = new Set(collapsed);
  for (const k of drop) next.delete(k);
  return next;
}

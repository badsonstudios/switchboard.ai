// What is folded in the Sessions list, and folding many things at once
// (issue 1725).
//
// ONE SET, as it has always been: `project:<id>` for a project's row, `pm:<card>`
// and `tree:<card>` for what is under another session, `awaiting-prs` for the
// block over the list (issue 2323), `plain-sessions` for the sessions in no
// project (issue 2374). One kind of key reads the other way round,
// because what it stands for STARTS FOLDED (issue 2256): in the set,
// `helpers-open:<card>` means the user OPENED it. It is persisted whole as the
// `railCollapsed` ui key. Keys of an older version (a group's id,
// `auto:<folder>`, `ungrouped`, `worktrees-open:…`) are left in it, unread.
//
// The bulk actions are bulk EDITS of that set, not a second kind of state:
// after "collapse all", opening one card by hand is the same single toggle it
// always was, and what the heading shows is read back off the set.

/** what is under a PM that is no project's row (issue 2144); its summary and bar stay when that is folded */
export const pmFoldKey = (cardId: string): string => `pm:${cardId}`;

/** the sessions drawn under any other session's row (issue 2183); they start out open */
export const treeFoldKey = (cardId: string): string => `tree:${cardId}`;

/** a project's row, and with it its PM's: the two are one */
export const projectFoldKey = (projectId: string): string => `project:${projectId}`;

/** the lines of a session's helpers: folded until the user opens them */
export const helpersKey = (cardId: string): string => `helpers-open:${cardId}`;

/** the Awaiting PRs block; no part of "Collapse everything", which is about the list under it */
export const AWAITING_PRS_KEY = 'awaiting-prs';

/** the plain sessions under their heading (issue 2374); read only while there is a heading to open it with */
export const PLAIN_KEY = 'plain-sessions';

const startsFolded = (key: string): boolean => key.startsWith('helpers-open:');

/** Is the thing this key stands for folded? */
export function foldedIn(key: string, collapsed: ReadonlySet<string>): boolean {
  return startsFolded(key) ? !collapsed.has(key) : collapsed.has(key);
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
    const present = startsFolded(k) ? !fold : fold;
    if (present) next.add(k);
    else next.delete(k);
  }
  return next;
}

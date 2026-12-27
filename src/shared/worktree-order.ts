// The order the user put a project's worktrees in (issue 1869), in 0.8.167 and
// before. Nothing draws or changes it any more (issue 2257): the project keeps
// the list as it was, and the upgrade leaves it alone (issue 2260). It is read for
// the order the plain sessions start out in (`lib/plain-order`).
import { pathKey } from './projects';

/** The most paths an order keeps; a longer one (hand-edited) is cut. */
export const WORKTREE_ORDER_MAX = 256;

/**
 * A saved order made usable (fail-open): strings that look like paths, in
 * `pathKey` form, each once, at most `WORKTREE_ORDER_MAX`. Undefined when
 * nothing is left, which reads as "never reordered".
 */
export function worktreeOrderOf(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    if (typeof x !== 'string' || x.length === 0 || x.length > 1024) continue;
    const k = pathKey(x);
    if (k === '' || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    if (out.length >= WORKTREE_ORDER_MAX) break;
  }
  return out.length > 0 ? out : undefined;
}

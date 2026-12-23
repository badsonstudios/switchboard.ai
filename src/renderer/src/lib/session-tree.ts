// The Sessions list is a tree (issue 2183): which open session is this one
// drawn under?
//
// ONE ANSWER, worked out here and read by `railOrder`, which stays the only
// thing that orders the list. The rule, for each session:
//
//   1. a REVIEW in a PM session's job goes under the worker session it reviews
//      (`reviewTargets`, read from the job record and nothing else);
//   2. otherwise it goes under the session that started it;
//   3. when that session is closed, under whatever THAT one was under, and so
//      on up. Nothing open above it: the top level of its place;
//   4. a circle, or a starter nobody knows (hand-edited or lost data): the top
//      level of its place. No session is ever left out.
//
// IT IS FOR DRAWING. Who may message, read or close whom, and what "Close
// finished worker sessions" closes, go by who STARTED whom (`StartedBy.cardId`,
// main and `lib/started-sessions`), never by this.
import type { PmRecord } from '../../../shared/pm';

/** child card id -> the open card it is drawn under */
export type Parents = ReadonlyMap<string, string>;

/** Nobody started anybody: the common case, and one shared value for it. */
export const NO_PARENTS: Parents = new Map<string, string>();

/** The links without the ones that go round in a circle; the same map when none does. */
export function withoutCircles(links: Parents): Parents {
  const settled = new Set<string>();
  const bad: string[] = [];
  for (const start of links.keys()) {
    const path: string[] = [];
    const at = new Map<string, number>();
    let id: string | undefined = start;
    while (id !== undefined && !settled.has(id) && !at.has(id)) {
      at.set(id, path.length);
      path.push(id);
      id = links.get(id);
    }
    // back at a session of this very walk: from there on it is the circle
    if (id !== undefined && at.has(id)) bad.push(...path.slice(at.get(id)));
    for (const x of path) settled.add(x);
  }
  if (bad.length === 0) return links;
  const out = new Map(links);
  for (const id of bad) out.delete(id);
  return out;
}

/**
 * Who each open session is drawn under. Only open sessions are in the answer,
 * on both sides, and it never holds a circle.
 *
 * `starters`: who started whom. The window keeps a closed card's link until it
 * is reloaded, which is what rule 3 climbs. `pms`: a PM session is never under
 * another session.
 */
export function drawnParents(
  open: ReadonlySet<string>,
  starters: Parents,
  reviews: Parents = NO_PARENTS,
  pms: ReadonlySet<string> = new Set()
): Parents {
  if (starters.size === 0) return NO_PARENTS;
  const above = (id: string): string | undefined => {
    const reviewed = reviews.get(id);
    return reviewed !== undefined && reviewed !== id && open.has(reviewed) ? reviewed : starters.get(id);
  };
  const out = new Map<string, string>();
  for (const id of open) {
    if (pms.has(id)) continue;
    const seen = new Set([id]);
    let up = above(id);
    while (up !== undefined && !open.has(up) && !seen.has(up)) {
      seen.add(up);
      up = above(up);
    }
    if (up !== undefined && !seen.has(up)) out.set(id, up);
  }
  return out.size === 0 ? NO_PARENTS : withoutCircles(out);
}

/** The session at the very top of the tree this one is in: itself when nothing is above it. */
export function rootOf(id: string, parents: Parents): string {
  let at = id;
  for (let up = parents.get(at); up !== undefined; up = parents.get(at)) at = up;
  return at;
}

/**
 * Every review session, and the worker session whose work it reviews: the
 * newest one started to work on the same item before the review was. With a
 * first try and a retry, each review stays with the one it was started for.
 * A review nothing was worked on before is not in it.
 */
export function reviewTargets(records: Iterable<PmRecord>): Parents {
  const out = new Map<string, string>();
  for (const r of records) {
    for (const job of [...r.past, ...(r.job ? [r.job] : [])]) {
      for (const item of job.items) {
        // oldest first, as the record keeps them
        let worker: string | undefined;
        for (const s of item.sessions) {
          if (s.purpose === 'work') worker = s.cardId;
          else if (worker !== undefined && worker !== s.cardId) out.set(s.cardId, worker);
        }
      }
    }
  }
  return out.size === 0 ? NO_PARENTS : out;
}

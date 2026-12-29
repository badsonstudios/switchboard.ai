// The Sessions list is a tree (issue 2183): which open session is this one
// drawn under?
//
// ONE ANSWER, worked out here and read by `railOrder`, which stays the only
// thing that orders the list. The rule, for each session:
//
//   1. a REVIEW in a PM's job goes under the worker session it reviews
//      (`reviewTargets`, read from the job record and nothing else);
//   2. any other session on an item that is still running goes to that item's
//      line (issue 2256): the newest open worker session IS the line, and the
//      rest are under it. With none open they are under the line itself;
//   3. otherwise it goes under the session it was started for, whichever way
//      that was done: by the session itself, or by the user's Dispatch;
//   4. when that session is closed, under whatever THAT one was under, and so
//      on up. Nothing open above it: the top level of its place;
//   5. a circle, or a starter nobody knows (hand-edited or lost data): the top
//      level of its place. No session is ever left out.
//
// IT IS FOR DRAWING. Who may message, read or close whom, and what "Close
// finished worker sessions" closes, go by who STARTED whom (`StartedBy.cardId`,
// main and `lib/started-sessions`), never by this.
import { allJobs, currentJobs, type PmRecord } from '../../../shared/pm';
import { isItemOpen } from '../../../shared/pm-board';

/** child card id -> the open card it is drawn under, or the line of an item (`lineNode`) */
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

/** An item of a PM's job that is still running, as the list needs it (issue 2256). */
export interface WorkLine {
  /** `jobId/itemId`, as the board's rows are keyed */
  key: string;
  /** its worker sessions, newest first */
  work: readonly string[];
  /** every session on it, the reviewers too */
  cards: readonly string[];
}
export interface PmWork {
  /** in the PM's own order, which does not move while the items do */
  lines: readonly WorkLine[];
  /** the sessions of items that have ended, and of no other */
  ended: ReadonlySet<string>;
}
/** PM card -> its work */
export type WorkByPm = ReadonlyMap<string, PmWork>;
export const NO_WORK: WorkByPm = new Map<string, PmWork>();

const NODE = 'item\n';
/** What the sessions of an item are under when none of its worker sessions is open. */
export const lineNode = (pm: string, key: string): string => `${NODE}${pm}\n${key}`;
export const isLineNode = (id: string): boolean => id.startsWith(NODE);

/** What each PM has running, for the list. */
export function pmWork(records: Iterable<PmRecord>): WorkByPm {
  const out = new Map<string, PmWork>();
  for (const r of records) {
    const items = currentJobs(r).flatMap((job) =>
      job.items.filter(isItemOpen).map((item) => ({ key: `${job.id}/${item.id}`, item }))
    );
    // a session that went from one item to another is on one line: that of the
    // first that has not ended, which is the one its own row speaks of
    const lineOf = new Map<string, string>();
    for (const ending of [false, true]) {
      for (const { key, item } of items) {
        if (!!item.ending !== ending) continue;
        for (const s of item.sessions) if (!lineOf.has(s.cardId)) lineOf.set(s.cardId, key);
      }
    }
    const lines = items.map(({ key, item }): WorkLine => {
      const mine = item.sessions.filter((s) => lineOf.get(s.cardId) === key);
      return {
        key,
        work: mine.filter((s) => s.purpose === 'work').map((s) => s.cardId).reverse(),
        cards: [...new Set(mine.map((s) => s.cardId))],
      };
    });
    const ended = new Set(
      allJobs(r).flatMap((job) => job.items.flatMap((i) => i.sessions.map((s) => s.cardId))).filter((id) => !lineOf.has(id))
    );
    if (lines.length > 0 || ended.size > 0) out.set(r.cardId, { lines, ended });
  }
  return out.size === 0 ? NO_WORK : out;
}

/** No session of an ended item stays: the common case, and one shared value for it. */
export const NONE_STAY: ReadonlySet<string> = new Set();

/** Main's words for a session that runs, or that has stopped to ask. */
const AT_WORK: ReadonlySet<string | undefined> = new Set(['starting', 'working', 'needs-permission', 'needs-input']);

/**
 * The sessions of ended items that stay in the list (issue 2256): one the user
 * pinned, one in which anything still runs, and one that calls the user, for
 * whatever reason. THE ONE ANSWER: the list, its totals, the list across the
 * top, the badge on the app's icon, the number keys and Needs you all go by it,
 * so none of them counts a session that another says is not there.
 *
 * `calling`: the cards that call the user (`callingCards`), so a crash, a returned
 * review and a session going round in circles are in it. `background`: what runs on
 * after a turn. `held`: the requests Needs you has a line for.
 */
export function stayingOf(
  sessions: ReadonlyArray<{ id: string; status?: string; liveId?: string }>,
  work: WorkByPm,
  by: {
    pinned: ReadonlySet<string>;
    calling: ReadonlyMap<string, unknown>;
    background: ReadonlyMap<string, readonly unknown[]>;
    held: ReadonlyArray<{ cardId?: string; sessionId: string }>;
  }
): ReadonlySet<string> {
  const ended = [...work.values()].filter((w) => w.ended.size > 0);
  if (ended.length === 0) return NONE_STAY;
  const asks = (s: { id: string; liveId?: string }): boolean =>
    by.held.some((r) => r.cardId === s.id || (s.liveId !== undefined && r.sessionId === s.liveId));
  const stay = sessions.filter(
    (s) =>
      ended.some((w) => w.ended.has(s.id)) &&
      (by.pinned.has(s.id) || by.calling.has(s.id) || by.background.has(s.id) || AT_WORK.has(s.status) || asks(s))
  );
  return stay.length === 0 ? NONE_STAY : new Set(stay.map((s) => s.id));
}

/** Would the list be drawn the same from either? */
export function sameWork(a: WorkByPm, b: WorkByPm): boolean {
  const flat = (w: WorkByPm): string => JSON.stringify([...w].map(([pm, x]) => [pm, x.lines, [...x.ended]]));
  return a === b || (a.size === b.size && flat(a) === flat(b));
}

/**
 * Who each open session is drawn under. Only open sessions are in the answer,
 * on both sides, but for the line of an item with no worker session open
 * (`lineNode`), which is under its PM; and it never holds a circle.
 *
 * `starters`: who started whom. The window keeps a closed card's link until it
 * is reloaded, which is what rule 4 climbs. `pms`: a PM is never under another
 * session. `sent`: who dispatched whom, which counts the same.
 */
export function drawnParents(
  open: ReadonlySet<string>,
  starters: Parents,
  reviews: Parents = NO_PARENTS,
  pms: ReadonlySet<string> = new Set(),
  sent: Parents = NO_PARENTS,
  work: WorkByPm = NO_WORK
): Parents {
  const out = new Map<string, string>();
  // session -> the row its item's line is: a worker session, or the line itself
  const lineOf = new Map<string, string>();
  const leads = new Map<string, string>();
  for (const [pm, { lines }] of work) {
    if (!open.has(pm)) continue;
    for (const line of lines) {
      const lead = line.work.find((id) => open.has(id) && !pms.has(id));
      const node = lead ?? lineNode(pm, line.key);
      if (lead) leads.set(lead, pm);
      else out.set(node, pm);
      for (const id of line.cards) lineOf.set(id, node);
    }
  }
  if (starters.size === 0 && sent.size === 0 && lineOf.size === 0) return NO_PARENTS;
  const above = (id: string): string | undefined => {
    const lead = leads.get(id);
    if (lead !== undefined) return lead;
    const reviewed = reviews.get(id);
    if (reviewed !== undefined && reviewed !== id && open.has(reviewed)) return reviewed;
    return lineOf.get(id) ?? starters.get(id) ?? sent.get(id);
  };
  for (const id of open) {
    if (pms.has(id)) continue;
    const seen = new Set([id]);
    let up = above(id);
    while (up !== undefined && !open.has(up) && !isLineNode(up) && !seen.has(up)) {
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
    for (const job of allJobs(r)) {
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

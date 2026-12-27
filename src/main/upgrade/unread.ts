// The records of a workspace file that its reader left out (issue 2260). The
// reader drops what it cannot read, which is right for running the app and
// would be the end of the record at the next save. The upgrade keeps them.
import { allJobs, type PmRecord } from '../../shared/pm';
import type { UnreadRecord } from '../../shared/upgrade';
import { storedGroupsOf } from '../workspace/stored-groups';
import type { WorkspaceState } from '../workspace/store';

const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? (v as unknown[]) : v === undefined || v === null ? [] : [v]);
const fieldOf = (v: unknown, key: string): unknown =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>)[key] : undefined;

/** Those of `raw` that are not among `read`, by their id; the second of two with one id is not there either. */
function missing(what: string, raw: unknown, read: Iterable<string>, idOf = (r: unknown): unknown => fieldOf(r, 'id')): UnreadRecord[] {
  const left = new Set(read);
  return listOf(raw).flatMap((record) => {
    const id = idOf(record);
    return typeof id === 'string' && left.delete(id) ? [] : [{ what, record }];
  });
}

export function unreadOf(body: string, state: WorkspaceState): UnreadRecord[] {
  const raw: unknown = JSON.parse(body);
  const out = [
    ...missing('session', fieldOf(raw, 'sessions'), state.sessions.map((s) => s.id)),
    ...missing('project', fieldOf(raw, 'projects'), state.projects.map((p) => p.id)),
    ...missing('group', fieldOf(raw, 'groups'), storedGroupsOf(state.groups).map((g) => g.id)),
  ];
  // a project group whose projects are all gone is one too: it has a name, and nothing to write under it
  const products = new Set(state.projects.map((p) => p.id));
  for (const g of listOf(fieldOf(raw, 'projectGroups'))) {
    const named = typeof fieldOf(g, 'id') === 'string' && typeof fieldOf(g, 'name') === 'string' && (fieldOf(g, 'name') as string).trim() !== '';
    if (!named || !listOf(fieldOf(g, 'projectIds')).some((id) => typeof id === 'string' && products.has(id))) out.push({ what: 'project-group', record: g });
  }
  const records = new Map<unknown, PmRecord>(state.pmRecords.map((r) => [r.cardId, r]));
  for (const record of listOf(fieldOf(raw, 'pmRecords'))) {
    const cardId = fieldOf(record, 'cardId');
    const read = records.get(cardId);
    const jobs = [fieldOf(record, 'job'), ...listOf(fieldOf(record, 'also')), ...listOf(fieldOf(record, 'past'))].filter((j) => j !== undefined);
    // its card is gone, or it is not a record: whole, when there is anything in it
    if (!read) {
      if (typeof cardId !== 'string' || jobs.length > 0) out.push({ what: 'pm-record', record });
      continue;
    }
    records.delete(cardId);
    const has = new Map(allJobs(read).map((j) => [j.id, j]));
    for (const job of jobs) {
      const id = fieldOf(job, 'id');
      const same = typeof id === 'string' ? has.get(id) : undefined;
      if (!same) {
        out.push({ what: 'job', record: { cardId, job } });
        continue;
      }
      has.delete(same.id);
      // an id is cleaned as it is read, so the items are compared by how many there are of each title
      const left = same.items.map((i) => i.title);
      for (const item of listOf(fieldOf(job, 'items'))) {
        const title = fieldOf(item, 'title');
        const at = typeof title === 'string' ? left.findIndex((t) => title.replace(/\s+/g, ' ').trim().startsWith(t.replace(/…$/, ''))) : -1;
        if (at >= 0 && fieldOf(item, 'id') !== undefined) left.splice(at, 1);
        else out.push({ what: 'item', record: { cardId, jobId: same.id, item } });
      }
    }
  }
  return out;
}

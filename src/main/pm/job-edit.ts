// The settings a job goes by, and changing them while it runs (issue 2194; a
// change is asked for in words since issue 2254, through `update_job`). Pure.
import { jobSettings, ranInOwnTree, type Job, type JobItem, type JobSettings } from '../../shared/pm';
import { saysNoCommand } from './job-record';

const recordOf = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

const text = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => {
    const o = recordOf(x);
    return o ? Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))) : x;
  });

export function sameSettings(a: JobSettings, b: JobSettings): boolean {
  return text(jobSettings(a)) === text(jobSettings(b));
}

/** Its worker sessions made worktrees of their own: written on them, because the job may have another command from here on. */
function inOwnTree(job: Job, item: JobItem): JobItem {
  if (!ranInOwnTree(job, item) || saysNoCommand(item)) return item;
  return { ...item, sessions: item.sessions.map((s) => (s.purpose === 'work' && !s.folder ? { ...s, ownTree: true as const } : s)) };
}

/**
 * The job with these settings. It remembers what the PM session was last told
 * to go by, until that one has heard of the change.
 */
export function withSettings(job: Job, settings: JobSettings): Job {
  const next: Job = { ...job, items: job.items.map((i) => inOwnTree(job, i)), editedFrom: job.editedFrom ?? jobSettings(job) };
  // one that is not in the new settings is none now
  delete next.start;
  delete next.finish;
  delete next.wrapUp;
  delete next.unread;
  return { ...next, ...jobSettings(settings) };
}

/** The PM session goes by these settings now. The job may have others already: that is still to be said. */
export function settingsTold(job: Job, told: JobSettings = job): Job | undefined {
  if (job.editedFrom === undefined) return undefined;
  if (!sameSettings(job, told)) return { ...job, editedFrom: jobSettings(told) };
  const next = { ...job };
  delete next.editedFrom;
  return next;
}

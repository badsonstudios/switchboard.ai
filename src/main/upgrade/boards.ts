// Two or more PMs of one project onto one board (issue 2260): the jobs of the
// ones that step back go behind the PM's own, as if they had been started there.
// Pure: `change.ts` says which PM stays, this says what its record is then.
import { allJobs, currentJobs, nextJobNo, withJobs, PAST_JOBS_READ_MAX, projectAtOnce, type Job, type JobItem, type PmRecord, type PmSettings } from '../../shared/pm';
import { ITEM_ID_MAX } from '../../shared/pm-tools';
import { isOver } from '../pm/job-ends';
import { itemIn } from '../pm/job-record';

export interface MovedJob {
  job: Job;
  /** the PM card it came from */
  from: string;
  /** the ids its items had, where the board had that one already */
  renamed: { was: string; now: string }[];
}

export interface MergedBoard {
  record: PmRecord;
  moved: MovedJob[];
  /** jobs that were running, and are paused because another one was */
  stopped: Job[];
  /** finished jobs that came along */
  past: number;
  /** the oldest ones, that the list has no room for */
  over: Job[];
}

const timeOf = (j: Job): string => j.finishedAt ?? j.startedAt;

/** The id for an item of a job that comes to a board where that one is taken: "12" is "12.2" there. */
function freeId(id: string, jobs: readonly Pick<Job, 'items'>[]): string {
  for (let n = 2; ; n++) {
    const end = `.${n}`;
    const next = `${id.slice(0, ITEM_ID_MAX - end.length)}${end}`;
    if (!jobs.some((j) => itemIn(j, next))) return next;
  }
}

/** A job as it stands on the board of another PM. */
function arriving(job: Job, beside: readonly Job[], project: { id: string; name: string }): Omit<MovedJob, 'from'> {
  const renamed: MovedJob['renamed'] = [];
  const next: Job = { ...job, project: job.project ?? { id: project.id, name: project.name }, items: [] };
  // about the session it came from, which is a PM no more: a turn of ITS that was
  // cut off, and what IT had not been told of a change to the job
  delete next.turn;
  delete next.editedFrom;
  // asked for by a session that will not write it now: the PM is asked, as if nobody had been
  if (next.report === 'asked') next.report = 'owed';
  for (const item of job.items) {
    if (!beside.some((j) => itemIn(j, item.id))) {
      next.items.push(item);
      continue;
    }
    const now = freeId(item.id, [...beside, job, next]);
    renamed.push({ was: item.id, now });
    // its commands, a ticket number for one, go on with the id it was given
    const kept: JobItem = { ...item, id: now, was: item.was ?? item.id };
    next.items.push(kept);
  }
  return { job: next, renamed };
}

export function mergeBoards(
  own: PmRecord,
  others: readonly PmRecord[],
  project: { id: string; name: string },
  settings: Pick<PmSettings, 'atOnce'>
): MergedBoard {
  const mine = currentJobs(own);
  const board: Job[] = mine.filter((j) => !isOver(j));
  const moved: MovedJob[] = [];
  // the order they came in, whichever session they came to
  const coming = others
    .flatMap((r) => currentJobs(r).map((job) => ({ job, from: r.cardId })))
    .filter((c) => !isOver(c.job))
    .sort((a, b) => a.job.startedAt.localeCompare(b.job.startedAt));
  for (const c of coming) {
    const at = arriving(c.job, board, project);
    board.push(at.job);
    moved.push({ ...at, from: c.from });
  }
  // the pause is the project's (`PmSessions.begin`): work the user held up stays held up, and the button ends it for all
  // the user's own word goes before the week's: what they stopped does not go on by itself at the reset
  const pauses = board.flatMap((j) => (j.state === 'paused' && j.paused ? [j.paused] : []));
  const users = pauses.find((p) => p.why !== 'week');
  const held = users ?? pauses[0];
  const stopped = new Set<string>();
  if (held && moved.length > 0) {
    for (const [i, j] of board.entries()) {
      if (j.state === 'running') stopped.add(j.id);
      else if (!users || j.paused?.why !== 'week') continue;
      // `stop` also asked for a wrap-up, and nobody asked these
      board[i] = { ...j, state: 'paused', paused: held.why === 'stop' ? { why: 'user', at: held.at } : held };
      for (const m of moved) if (m.job === j) m.job = board[i];
    }
  }

  const theirPast = others.flatMap((r) => [...r.past, ...currentJobs(r).filter(isOver)]);
  const past = [...own.past, ...mine.filter(isOver), ...theirPast].sort((a, b) => timeOf(a).localeCompare(timeOf(b)));
  const room = past.slice(-PAST_JOBS_READ_MAX);
  let record = withJobs({ ...own, past: room }, board);

  // a number for each, none of them twice: the PM's own keep theirs
  const ownNos = new Set<number>();
  const keeps = new Set<Job>();
  const isOwn = new Set([...own.past, ...mine].map((j) => j.id));
  for (const j of allJobs(record)) {
    if (j.no === undefined || !isOwn.has(j.id) || ownNos.has(j.no)) continue;
    ownNos.add(j.no);
    keeps.add(j);
  }
  const all = allJobs(record).map((j) => {
    if (keeps.has(j)) return j;
    const next = { ...j };
    delete next.no;
    return next;
  });
  record = { ...withJobs(record, all.slice(room.length)), past: all.slice(0, room.length) };
  const numbered = new Map<string, number>();
  let no = nextJobNo(record);
  for (const j of [...all].sort((a, b) => a.startedAt.localeCompare(b.startedAt))) {
    if (j.no === undefined) numbered.set(j.id, no++);
  }
  const withNo = (j: Job): Job => (numbered.has(j.id) ? { ...j, no: numbered.get(j.id)! } : j);
  // oldest first, as every board has them (`currentJobs`)
  const inOrder = currentJobs(record).map(withNo).sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
  record = { ...withJobs(record, inOrder), past: record.past.map(withNo) };

  // each PM had its own number of sessions at once; the project has one, and it is the highest of them
  if (moved.length > 0) {
    record.atOnce = Math.max(...[own, ...others].filter((r) => currentJobs(r).length > 0).map((r) => projectAtOnce(r, settings)));
  }
  return {
    record,
    moved: moved.map((m) => ({ ...m, job: withNo(m.job) })),
    stopped: inOrder.filter((j) => stopped.has(j.id)),
    past: theirPast.length,
    over: past.slice(0, past.length - room.length),
  };
}

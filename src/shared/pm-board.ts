// The board, before anybody draws it (issue 2144): a job record in, rows,
// counts and bar segments out. The list, the columns, the PM's row in the
// Sessions list and its bar all read THIS, so they cannot disagree about how
// many items need the user or how many are done.
//
// EVERY ITEM IS COUNTED ONCE: that it needs the user, else how it ended, else
// the stage it stands at. So the parts always add up to "of N".
//
// Pure: no window, no words for a person (the drawing side has those).
import { currentJobs, jobRunning, openJobs, pausedAlone, workerOf, type ItemSession, type Job, type JobControl, type JobItem, type PmRecord } from './pm';

/** What a worker session's own state adds to the record's "needs you". */
export type WorkerWait = 'question' | 'approval';
/** Is this card's session waiting on the user right now? */
export type WaitingOf = (cardId: string) => WorkerWait | undefined;

/** Why an item needs the user: the PM session said so, or a session on it is waiting. */
export type NeedsYou = { why: 'said'; reason: string } | { why: WorkerWait; cardId: string };

/**
 * The colour an item is drawn in. A tone never travels alone: whoever paints
 * it also writes the word.
 */
export type Tone = 'queued' | 'working' | 'review' | 'pr' | 'done' | 'needs' | 'failed' | 'cancelled';

export interface BoardRow {
  /** the job it came from; ids of items are used once per board, and can be in a finished job too */
  job: Job;
  item: JobItem;
  needsYou?: NeedsYou;
  tone: Tone;
  /** where it stands in the job's own list of stages */
  stageIndex: number;
  /** the worker session that has it, and the one that is reviewing it */
  worker?: ItemSession;
  reviewer?: ItemSession;
}

/** The stage where nothing has started yet. Same rule as `stageOnStart`: by name. */
const isQueued = (stage: string): boolean => stage.toLowerCase() === 'queued';

const KNOWN: Readonly<Record<string, Tone | undefined>> = {
  queued: 'queued',
  working: 'working',
  qa: 'review',
  review: 'review',
  'in review': 'review',
  pr: 'pr',
  'pull request': 'pr',
};
const BY_PLACE = ['working', 'review', 'pr'] as const;

/** The tone of a stage: the names switchboard ships have their own, others take one by place. */
export function stageTone(stages: readonly string[], index: number): Tone {
  if (index >= stages.length - 1) return 'done';
  const known = KNOWN[(stages[index] ?? '').toLowerCase()];
  if (known) return known;
  const before = stages.slice(0, index).filter((s) => !isQueued(s)).length;
  return BY_PLACE[before % BY_PLACE.length];
}

/** A stage's name in the middle of a sentence: "working", but "QA" and "PR". */
export function stageWord(stage: string): string {
  return /^.+\p{Lu}/u.test(stage) ? stage : stage.toLowerCase();
}

/**
 * Does this item need the user? The PM session's own word first (it says what
 * to do), else a session on the item that is waiting on a question or an
 * approval: the PM session may not have heard of that yet, and the session's
 * own row is already lit for it. An item that has ended needs nobody, unless
 * its finish command did not go through (issue 2147), which the record says, or
 * is running and has asked something: the reviewer's sessions do not count then.
 */
export function needsYouOf(item: JobItem, waiting: WaitingOf): NeedsYou | undefined {
  const step = item.ending ? item.after?.step : undefined;
  if (item.ending && step !== 'stuck' && step !== 'finish') return undefined;
  if (item.needsYou) return { why: 'said', reason: item.needsYou.reason };
  if (step === 'stuck') return undefined;
  // a finish command never runs in a reviewer's session
  for (const s of item.sessions.filter((x) => step !== 'finish' || x.purpose === 'work').reverse()) {
    const why = waiting(s.cardId);
    if (why) return { why, cardId: s.cardId };
  }
  return undefined;
}

/**
 * Is this item's work still running? Not once it has ended, unless its finish
 * command is running or did not go through (issue 2147): that is not over. The
 * Sessions list has a line for each of these, and for no other (issue 2256).
 */
export function isItemOpen(item: JobItem): boolean {
  return !item.ending || item.after?.step === 'finish' || item.after?.step === 'stuck';
}

export function boardRow(job: Job, item: JobItem, waiting: WaitingOf): BoardRow {
  const stages = job.template.stages;
  const stageIndex = Math.max(0, stages.indexOf(item.stage));
  const needsYou = needsYouOf(item, waiting);
  const worker = workerOf(item);
  const last = item.sessions.at(-1);
  return {
    job,
    item,
    ...(needsYou ? { needsYou } : {}),
    tone: needsYou ? 'needs' : (item.ending?.kind ?? stageTone(stages, stageIndex)),
    stageIndex,
    ...(worker ? { worker } : {}),
    // only while it is the newest: once the work goes on, the review is over
    ...(last?.purpose === 'review' ? { reviewer: last } : {}),
  };
}

/** One row, whatever other row has an item of the same id: for a React key. */
export const rowKey = (row: BoardRow): string => `${row.job.id}/${row.item.id}`;

/** The rows as they are drawn: what needs the user, then what is open, then what has ended, of whichever job. */
export function boardRows(jobs: readonly Job[], waiting: WaitingOf): BoardRow[] {
  const rank = (r: BoardRow): number => (r.needsYou ? 0 : r.item.ending ? 2 : 1);
  // the sort is stable, so within each the jobs stand in their order, and a job's items in the PM's
  return jobs.flatMap((j) => j.items.map((i) => boardRow(j, i, waiting))).sort((a, b) => rank(a) - rank(b));
}

/** What the Jobs strip says of a job: its items that have not ended, and those that need the user. */
export function jobStands(job: Job, waiting: WaitingOf): { left: number; needs: number } {
  return {
    left: job.items.filter((i) => !i.ending).length,
    needs: job.items.filter((i) => needsYouOf(i, waiting)).length,
  };
}

export interface CountPart {
  tone: Tone;
  /** the stage this counts; absent for needs you, failed, cancelled and done */
  stage?: string;
  count: number;
}

export interface JobCounts {
  /** in reading order, without the empty ones and without done */
  parts: CountPart[];
  done: number;
  total: number;
  /** every item, as the bar draws it: done first, what has not started last */
  bar: CountPart[];
}

export function jobCounts(job: Job, waiting: WaitingOf): JobCounts {
  const stages = job.template.stages;
  const at = stages.map(() => 0);
  const flat = { needs: 0, failed: 0, cancelled: 0, done: 0 };
  for (const item of job.items) {
    const { tone, stageIndex } = boardRow(job, item, waiting);
    if (tone === 'needs' || tone === 'failed' || tone === 'cancelled' || tone === 'done') flat[tone]++;
    else at[stageIndex]++;
  }
  const stagePart = (stage: string, i: number): CountPart => ({ tone: stageTone(stages, i), stage, count: at[i] });
  const all = stages.slice(0, -1).map(stagePart);
  const moving = all.filter((p) => !isQueued(p.stage ?? ''));
  const queued = all.filter((p) => isQueued(p.stage ?? ''));
  const ended = (tone: 'failed' | 'cancelled'): CountPart => ({ tone, count: flat[tone] });
  const needs: CountPart = { tone: 'needs', count: flat.needs };
  const done: CountPart = { tone: 'done', count: flat.done };
  const some = (list: CountPart[]): CountPart[] => list.filter((p) => p.count > 0);
  return {
    parts: some([...moving, needs, ended('failed'), ended('cancelled'), ...queued]),
    done: flat.done,
    total: job.items.length,
    bar: some([done, ...[...moving].reverse(), needs, ended('failed'), ended('cancelled'), ...queued]),
  };
}

/** How one PM stands, for its row (issues 2256 and 2353): "1 needs you · 3 working", else one word. */
export interface PmStands {
  /** the sessions that need the user, and the items the PM says so of with no such session */
  needs: number;
  /** the items at a stage where something is being done (every stage but Queued), and that do not need the user */
  working: number;
  /** nothing new is started, until the user says so or the week is over. Of a project: for none of its PMs */
  paused: boolean;
  /** only when nothing is counted: a PM itself is busy; there is work and none of it moves; there is none */
  word?: 'working' | 'calm' | 'idle';
}

/** ...and all of a project's PMs together, with the user's own sessions there (issue 2353). */
export interface ProjectStands extends PmStands {
  /** how many of its PMs are paused, when others go on; 0 when `paused` says it of all */
  pausedPms: number;
}

/**
 * `waiting`, for the row of a project: an item whose session needs the user for
 * another reason (it crashed, it goes round in circles, a review came back) is
 * not one that is worked on either. The row says it, because it stands for what
 * is folded away under it; the board shows the session itself.
 */
export const needingOf =
  (waiting: WaitingOf, needy: readonly string[]): WaitingOf =>
  (cardId) =>
    waiting(cardId) ?? (needy.includes(cardId) ? 'question' : undefined);

/** One PM, and what of the list is its own. */
export interface PmFacts {
  record: PmRecord | undefined;
  /**
   * The PM itself and the sessions under it that need the user, for whatever
   * reason. Counted one by one, as the list's own total and Needs you count
   * them, so two on one item are two.
   */
  needy: readonly string[];
  /** its own session is at work */
  busy: boolean;
}

interface Tally extends Pick<PmStands, 'needs' | 'working' | 'paused'> {
  /** a job of it goes on */
  going: boolean;
  /** an item of it has not ended */
  open: boolean;
}

/**
 * The stages are COUNTED BY `countsOf`, as the board and the Jobs strip are.
 * `counted`: every session that is counted by itself, whichever PM it is under,
 * so an item it is on is not counted once more.
 */
function tallyOf({ record, needy }: PmFacts, waiting: WaitingOf, counted: readonly string[] = needy): Tally {
  const jobs = currentJobs(record);
  const asks = needingOf(waiting, counted);
  const parts = jobs.length > 0 ? countsOf(jobs, asks).parts : [];
  const items = jobs.flatMap((j) => j.items);
  const said = items.filter((i) => needsYouOf(i, asks) && !i.sessions.some((s) => counted.includes(s.cardId)));
  const needs = needy.length + said.length;
  const working = parts.reduce((n, p) => n + (p.stage !== undefined && !isQueued(p.stage) ? p.count : 0), 0);
  const open = openJobs(record);
  const paused = open.length > 0 && open.every((j) => j.state === 'paused');
  return { needs, working, paused, going: open.length > 0 && !paused, open: items.some(isItemOpen) };
}

/** What is said when there is nothing to count. */
const wordOf = (busy: boolean, open: boolean): NonNullable<PmStands['word']> => (busy ? 'working' : open ? 'calm' : 'idle');

/** THE ONE COUNT of a PM's work. A project's is the sum of these (`projectStands`). */
export function pmStands(pm: PmFacts, waiting: WaitingOf): PmStands {
  const { needs, working, paused, open } = tallyOf(pm, waiting);
  return { needs, working, paused, ...(needs + working > 0 || paused ? {} : { word: wordOf(pm.busy, open) }) };
}

/** Every PM of a project added up. `ownNeedy`: the user's own sessions in it that need them. */
export function projectStands(pms: readonly PmFacts[], waiting: WaitingOf, ownNeedy: readonly string[] = []): ProjectStands {
  const counted = [...ownNeedy, ...pms.flatMap((pm) => pm.needy)];
  const all = pms.map((pm) => tallyOf(pm, waiting, counted));
  const needs = all.reduce((n, x) => n + x.needs, ownNeedy.length);
  const working = all.reduce((n, x) => n + x.working, 0);
  const held = all.filter((x) => x.paused).length;
  // one with no job open has nothing that could go on
  const paused = held > 0 && !all.some((x) => x.going);
  const word = wordOf(pms.some((pm) => pm.busy), all.some((x) => x.open));
  return { needs, working, paused, pausedPms: paused ? 0 : held, ...(needs + working + held > 0 ? {} : { word }) };
}

/** What the user can do with this PM's work now: the board's buttons, and the PM's menu. */
export function jobControls(record: PmRecord | undefined): JobControl[] {
  const open = openJobs(record);
  if (open.length === 0) return [];
  // the pause is the PM's: its jobs are paused together
  if (!open.every((j) => j.state === 'paused')) return ['pause', 'stop'];
  return open.every((j) => j.paused?.why === 'stop') ? ['resume'] : ['resume', 'stop'];
}

/** What can be done with all PMs of a project at once (issue 2353). */
export interface ProjectControls {
  /** Pause all, Resume all, Stop all: those that would change something */
  can: JobControl[];
  /** how many the user has paused by themselves: Resume all leaves those as they are */
  alone: number;
}

/** ...for the project's menu. `records`: its PMs. One PM has its own three, and there is no "all". */
export function projectControls(records: readonly (PmRecord | undefined)[]): ProjectControls {
  if (records.length < 2) return { can: [], alone: 0 };
  const each = records.map(jobControls);
  const pauses = records.map((r) => openJobs(r).find((j) => j.state === 'paused')?.paused);
  const can: JobControl[] = [];
  if (each.some((c) => c.includes('pause'))) can.push('pause');
  if (pauses.some((p) => p !== undefined && !pausedAlone(p))) can.push('resume');
  if (each.some((c) => c.includes('stop'))) can.push('stop');
  return { can, alone: pauses.filter(pausedAlone).length };
}

/** ...of several jobs together, for the PM's one row: two jobs with a stage of the same name count it once. */
export function countsOf(jobs: readonly Job[], waiting: WaitingOf): JobCounts {
  const all = jobs.map((j) => jobCounts(j, waiting));
  if (all.length === 1) return all[0];
  const FLAT: readonly Tone[] = ['needs', 'failed', 'cancelled'];
  const rank = (p: CountPart): number =>
    p.tone === 'done' ? 0 : FLAT.includes(p.tone) ? 2 + FLAT.indexOf(p.tone) : isQueued(p.stage ?? '') ? 9 : 1;
  const together = (lists: CountPart[][]): CountPart[] => {
    const by = new Map<string, CountPart>();
    for (const p of lists.flat()) {
      const key = `${FLAT.includes(p.tone) || p.tone === 'done' ? p.tone : ''}:${(p.stage ?? '').toLowerCase()}`;
      const had = by.get(key);
      by.set(key, had ? { ...had, count: had.count + p.count } : p);
    }
    return [...by.values()].sort((a, b) => rank(a) - rank(b));
  };
  const sum = (of: (c: JobCounts) => number): number => all.reduce((n, c) => n + of(c), 0);
  return { parts: together(all.map((c) => c.parts)), done: sum((c) => c.done), total: sum((c) => c.total), bar: together(all.map((c) => c.bar)) };
}

/**
 * The item a session is on, and its job. An item that is still open before one
 * that has ended: a session can go from one to the next. The jobs on the board
 * first, then the finished ones, newest first: a session can stay open after its
 * job has left the board. `onBoard`: not those.
 */
export function workOfSession(record: PmRecord | undefined, cardId: string, onBoard = false): { job: Job; item: JobItem } | undefined {
  let found: { job: Job; item: JobItem } | undefined;
  for (const job of [...currentJobs(record), ...(onBoard ? [] : [...(record?.past ?? [])].reverse())]) {
    for (const item of job.items) {
      if (!item.sessions.some((s) => s.cardId === cardId)) continue;
      if (!item.ending) return { job, item };
      found ??= { job, item };
    }
  }
  return found;
}

/** What a PM session has to show for itself. */
export function pmState(record: PmRecord | undefined): 'no-job' | 'running' | 'finished' {
  return jobRunning(record) ? 'running' : countedJobs(record).length > 0 ? 'finished' : 'no-job';
}

/**
 * The jobs the PM's own row speaks for: those on the board. With none, the one
 * that finished last, so that the row still says what came of the work.
 */
export function countedJobs(record: PmRecord | undefined): Job[] {
  const on = currentJobs(record);
  return on.length > 0 ? on : (record?.past ?? []).slice(-1);
}

export interface BoardColumn {
  stage: string;
  tone: Tone;
  rows: BoardRow[];
}

const sameStage = (a: string) => (b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * The items under each stage, for the columns: every stage, also the empty ones.
 *
 * Jobs can go by different lists of stages. A stage of the same name is one
 * column. One that only a later job has stands right after the stage it follows
 * in that job's own list; the last ones, where a done item stands, stay last.
 */
export function boardColumns(jobs: readonly Job[], waiting: WaitingOf): BoardColumn[] {
  const cols: BoardColumn[] = [];
  const lasts: BoardColumn[] = [];
  for (const { template } of jobs) {
    // before the first stage of a list nothing stands but what waits its turn
    let at = cols.findIndex((c) => !isQueued(c.stage));
    if (at < 0) at = cols.length;
    template.stages.forEach((stage, i) => {
      const had = cols.findIndex((c) => sameStage(stage)(c.stage));
      if (had >= 0) return void (at = had + 1);
      const col: BoardColumn = { stage, tone: stageTone(template.stages, i), rows: [] };
      if (i < template.stages.length - 1) cols.splice(at++, 0, col);
      else if (!lasts.some((c) => sameStage(stage)(c.stage))) lasts.push(col);
    });
  }
  // the last stage of one job can be on the way in another
  const all = [...cols, ...lasts.filter((l) => !cols.some((c) => sameStage(l.stage)(c.stage)))];
  for (const row of boardRows(jobs, waiting)) {
    const stage = row.job.template.stages[row.stageIndex] ?? '';
    all.find((c) => sameStage(stage)(c.stage))?.rows.push(row);
  }
  return all;
}

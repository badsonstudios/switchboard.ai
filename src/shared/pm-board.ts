// The board, before anybody draws it (issue 2144): a job record in, rows,
// counts and bar segments out. The list, the columns, the PM's row in the
// Sessions list and its bar all read THIS, so they cannot disagree about how
// many items need the user or how many are done.
//
// "NEEDS YOU" IS ONLY FOR AN APPROVAL OR A QUESTION that a session holds open
// right now (issue 2341). Everything else that is the user's move has a word of
// its own: `userMoveOf` for an item, `SessionCall` for a session.
//
// EVERY ITEM IS COUNTED ONCE: whose move it is when it is the user's, else how it
// ended, else the stage it stands at. So the parts always add up to "of N".
//
// Pure: no window, no words for a person (the drawing side has those).
import { currentJobs, jobRunning, markOf, openJobs, pausedAlone, workerOf, type ItemSession, type Job, type JobControl, type JobItem, type PmRecord } from './pm';

/** What a session can hold open for the user: the two things that are "needs you". */
export type WorkerWait = 'question' | 'approval';
/** Is this card's session waiting on the user right now? */
export type WaitingOf = (cardId: string) => WorkerWait | undefined;

/**
 * What of an item is the user's move. `needs`: a session on it holds a question or
 * an approval. `stuck`: something broke, and it does not go on by itself.
 * `waiting`: the PM says what the user has to do, and that can be to say when.
 */
export type UserMove = { tone: 'needs'; why: WorkerWait; cardId: string } | { tone: 'stuck' | 'waiting'; reason: string };

/** Why a session calls the user, by the word that is said of it; the most urgent first. A finished turn is not one of them. */
export const SESSION_CALLS = ['needs', 'crashed', 'looping', 'waiting'] as const;
export type SessionCall = (typeof SESSION_CALLS)[number];

/**
 * The colour an item is drawn in. A tone never travels alone: whoever paints
 * it also writes the word.
 */
export type Tone = 'queued' | 'working' | 'review' | 'pr' | 'done' | UserMove['tone'] | 'failed' | 'cancelled';

export interface BoardRow {
  /** the job it came from; ids of items are used once per board, and can be in a finished job too */
  job: Job;
  item: JobItem;
  move?: UserMove;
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
 * THE ONE RULE for whether an item is the user's move, and what that is called.
 * A session on it that holds a question or an approval comes first: only that is
 * "needs you", and that session's own row is lit for it already. Else what the
 * record says (`markOf`). An item that has ended is nobody's move, unless its
 * finish command did not go through (issue 2147) or is running: then what the
 * session it runs in asks counts, and a reviewer's does not.
 */
export function userMoveOf(item: JobItem, waiting: WaitingOf): UserMove | undefined {
  const mark = markOf(item);
  const open = !item.ending || item.after?.step === 'finish' || (item.after?.step === 'stuck' && mark !== undefined);
  if (!open) return undefined;
  // a finish command never runs in a reviewer's session
  for (const s of item.sessions.filter((x) => !item.ending || x.purpose === 'work').reverse()) {
    const why = waiting(s.cardId);
    if (why) return { tone: 'needs', why, cardId: s.cardId };
  }
  return mark;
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
  const move = userMoveOf(item, waiting);
  const worker = workerOf(item);
  const last = item.sessions.at(-1);
  return {
    job,
    item,
    ...(move ? { move } : {}),
    tone: move?.tone ?? item.ending?.kind ?? stageTone(stages, stageIndex),
    stageIndex,
    ...(worker ? { worker } : {}),
    // only while it is the newest: once the work goes on, the review is over
    ...(last?.purpose === 'review' ? { reviewer: last } : {}),
  };
}

/** One row, whatever other row has an item of the same id: for a React key. */
export const rowKey = (row: BoardRow): string => `${row.job.id}/${row.item.id}`;

const MOVE_ORDER: readonly Tone[] = ['needs', 'stuck', 'waiting'];

/** The rows as they are drawn: what is the user's move, then what is open, then what has ended, of whichever job. */
export function boardRows(jobs: readonly Job[], waiting: WaitingOf): BoardRow[] {
  const rank = (r: BoardRow): number => (r.move ? MOVE_ORDER.indexOf(r.move.tone) : r.item.ending ? 9 : 5);
  // the sort is stable, so within each the jobs stand in their order, and a job's items in the PM's
  return jobs.flatMap((j) => j.items.map((i) => boardRow(j, i, waiting))).sort((a, b) => rank(a) - rank(b));
}

/** What the Jobs strip says of a job: its items that have not ended, and those that are the user's move, by what that is. */
export function jobStands(job: Job, waiting: WaitingOf): { left: number } & Record<UserMove['tone'], number> {
  const moves = job.items.map((i) => userMoveOf(i, waiting)?.tone);
  const count = (tone: UserMove['tone']): number => moves.filter((m) => m === tone).length;
  return { left: job.items.filter((i) => !i.ending).length, needs: count('needs'), stuck: count('stuck'), waiting: count('waiting') };
}

export interface CountPart {
  tone: Tone;
  /** the stage this counts; absent for what is the user's move, failed, cancelled and done */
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

/** What is counted by itself and not by its stage, in reading order; `done` is said apart. */
const FLAT = ['needs', 'stuck', 'waiting', 'failed', 'cancelled'] as const;
const isFlat = (tone: Tone): tone is (typeof FLAT)[number] => (FLAT as readonly Tone[]).includes(tone);

export function jobCounts(job: Job, waiting: WaitingOf): JobCounts {
  const stages = job.template.stages;
  const at = stages.map(() => 0);
  const flat = { needs: 0, stuck: 0, waiting: 0, failed: 0, cancelled: 0, done: 0 };
  for (const item of job.items) {
    const { tone, stageIndex } = boardRow(job, item, waiting);
    if (isFlat(tone) || tone === 'done') flat[tone]++;
    else at[stageIndex]++;
  }
  const stagePart = (stage: string, i: number): CountPart => ({ tone: stageTone(stages, i), stage, count: at[i] });
  const all = stages.slice(0, -1).map(stagePart);
  const moving = all.filter((p) => !isQueued(p.stage ?? ''));
  const queued = all.filter((p) => isQueued(p.stage ?? ''));
  const apart = FLAT.map((tone): CountPart => ({ tone, count: flat[tone] }));
  const done: CountPart = { tone: 'done', count: flat.done };
  const some = (list: CountPart[]): CountPart[] => list.filter((p) => p.count > 0);
  return {
    parts: some([...moving, ...apart, ...queued]),
    done: flat.done,
    total: job.items.length,
    bar: some([done, ...[...moving].reverse(), ...apart, ...queued]),
  };
}

/** What calls the user, counted by what is said of it. Only `needs` is "needs you" (issue 2341). */
export interface CallCounts extends Record<SessionCall, number> {
  /** items on which something broke */
  stuck: number;
}
/** ...in the order it is said, the most urgent first */
export const CALLS = ['needs', 'crashed', 'stuck', 'looping', 'waiting'] as const satisfies readonly (keyof CallCounts)[];
export type Call = (typeof CALLS)[number];
const callsIn = (c: CallCounts): number => CALLS.reduce((n, k) => n + c[k], 0);

/** How one PM stands, for its row (issues 2256 and 2353): "1 needs you · 3 working", else one word. */
export interface PmStands extends CallCounts {
  /** the items at a stage where something is being done (every stage but Queued), and on which nothing calls the user */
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

/** A session in the list that calls the user, and why. */
export interface CallingSession {
  id: string;
  call: SessionCall;
}

/** One PM, and what of the list is its own. */
export interface PmFacts {
  record: PmRecord | undefined;
  /**
   * The PM itself and the sessions under it that call the user. Counted one by
   * one, as the list's own total and Needs you count them, so two on one item
   * are two.
   */
  calls: readonly CallingSession[];
  /** its own session is at work */
  busy: boolean;
}

interface Tally extends Pick<PmStands, 'working' | 'paused'> {
  counts: CallCounts;
  /** a job of it goes on */
  going: boolean;
  /** an item of it has not ended */
  open: boolean;
}

/** How many of these sessions call the user for each reason. */
function sessionsCounted(calls: readonly CallingSession[]): CallCounts {
  const n: CallCounts = { needs: 0, crashed: 0, stuck: 0, looping: 0, waiting: 0 };
  for (const c of calls) n[c.call]++;
  return n;
}

/**
 * The items go by `boardRow`, as the board and the Jobs strip do. `counted`:
 * every session that is counted by itself, whichever PM it is under, so an item
 * is not counted once more for the same thing. An item whose session calls the
 * user for whatever reason is not one that is being worked on.
 */
function tallyOf({ record, calls }: PmFacts, waiting: WaitingOf, counted: readonly CallingSession[] = calls): Tally {
  const rows = currentJobs(record).flatMap((j) => j.items.map((i) => boardRow(j, i, waiting)));
  const has = (row: BoardRow, call?: Call): boolean =>
    counted.some((c) => (call === undefined || c.call === call) && row.item.sessions.some((s) => s.cardId === c.id));
  const counts = sessionsCounted(calls);
  for (const row of rows) if (row.move && !has(row, row.move.tone)) counts[row.move.tone]++;
  const working = rows.filter((r) => !isFlat(r.tone) && r.tone !== 'done' && !isQueued(r.job.template.stages[r.stageIndex] ?? '') && !has(r)).length;
  const open = openJobs(record);
  const paused = open.length > 0 && open.every((j) => j.state === 'paused');
  return { counts, working, paused, going: open.length > 0 && !paused, open: rows.some((r) => isItemOpen(r.item)) };
}

/** What is said when there is nothing to count. */
const wordOf = (busy: boolean, open: boolean): NonNullable<PmStands['word']> => (busy ? 'working' : open ? 'calm' : 'idle');

/** THE ONE COUNT of a PM's work. A project's is the sum of these (`projectStands`). */
export function pmStands(pm: PmFacts, waiting: WaitingOf): PmStands {
  const { counts, working, paused, open } = tallyOf(pm, waiting);
  return { ...counts, working, paused, ...(callsIn(counts) + working > 0 || paused ? {} : { word: wordOf(pm.busy, open) }) };
}

/** Every PM of a project added up. `own`: the user's own sessions in it that call them. */
export function projectStands(pms: readonly PmFacts[], waiting: WaitingOf, own: readonly CallingSession[] = []): ProjectStands {
  const counted = [...own, ...pms.flatMap((pm) => pm.calls)];
  const all = pms.map((pm) => tallyOf(pm, waiting, counted));
  const calls = sessionsCounted(own);
  for (const x of all) for (const k of CALLS) calls[k] += x.counts[k];
  const working = all.reduce((n, x) => n + x.working, 0);
  const held = all.filter((x) => x.paused).length;
  // one with no job open has nothing that could go on
  const paused = held > 0 && !all.some((x) => x.going);
  const word = wordOf(pms.some((pm) => pm.busy), all.some((x) => x.open));
  return { ...calls, working, paused, pausedPms: paused ? 0 : held, ...(callsIn(calls) + working + held > 0 ? {} : { word }) };
}

/** One thing a count counts: the item or the session, and why (issue 2298). */
export interface Called {
  call: Call;
  /** the PM whose board it is on; absent for a session of the user's own */
  pm?: string;
  /** the item, as its row on the board */
  row?: BoardRow;
  /** the session that calls */
  cardId?: string;
}

/**
 * What the counts of these PMs count, in the order of their boards: the first of
 * a kind is the one a click on its count goes to. `tallyOf`'s rule, by name.
 */
export function calledOf(pms: readonly (PmFacts & { cardId: string })[], waiting: WaitingOf, own: readonly CallingSession[] = []): Called[] {
  const out: Called[] = [];
  const counted = [...own, ...pms.flatMap((pm) => pm.calls)];
  for (const pm of pms) {
    const left = new Map(pm.calls.map((c) => [c.id, c.call]));
    for (const row of boardRows(currentJobs(pm.record), waiting)) {
      const on = row.item.sessions.filter((s) => left.has(s.cardId));
      for (const { cardId } of on) {
        out.push({ call: left.get(cardId)!, pm: pm.cardId, row, cardId });
        left.delete(cardId);
      }
      const { move } = row;
      if (move && !counted.some((c) => c.call === move.tone && row.item.sessions.some((s) => s.cardId === c.id))) {
        out.push({ call: move.tone, pm: pm.cardId, row, ...(move.tone === 'needs' ? { cardId: move.cardId } : {}) });
      }
    }
    // the PM itself, and what is under it and on no item
    for (const [cardId, call] of left) out.push({ call, pm: pm.cardId, cardId });
  }
  return [...out, ...own.map(({ id, call }): Called => ({ call, cardId: id }))];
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
  const rank = (p: CountPart): number =>
    p.tone === 'done' ? 0 : isFlat(p.tone) ? 2 + FLAT.indexOf(p.tone) : isQueued(p.stage ?? '') ? 9 : 1;
  const together = (lists: CountPart[][]): CountPart[] => {
    const by = new Map<string, CountPart>();
    for (const p of lists.flat()) {
      const key = `${isFlat(p.tone) || p.tone === 'done' ? p.tone : ''}:${(p.stage ?? '').toLowerCase()}`;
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

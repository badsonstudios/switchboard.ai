// What may happen to a job (issue 2143). Pure: a job goes in, a changed COPY or
// a plain-sentence refusal comes out, and nothing is saved, pushed or written
// here. Every sentence is read by the AI that called the tool.
import crypto from 'crypto';
import {
  ITEM_HISTORY_MAX,
  ITEM_SESSIONS_MAX,
  WORKER_TRIES,
  ranInOwnTree,
  FOLDER_GONE,
  lineOf,
  openJobs,
  saysNoCommand,
  stageNamed,
  stageOnStart,
  webAddressOf,
  workerAiOf,
  type ItemSession,
  type ItemStart,
  type Job,
  type JobItem,
  pausedWeeks,
  type JobPause,
  type PmRecord,
} from '../../shared/pm';
import {
  ITEM_ENDINGS,
  ITEM_ID_ARG,
  ITEM_ID_MAX,
  ITEM_LINK_ARG,
  ITEM_NEEDS_YOU_ARG,
  ITEM_PR_ARG,
  ITEM_REASON_MAX,
  ITEM_STAGE_ARG,
  ITEM_TITLE_ARG,
  ITEM_TITLE_MAX,
  JOB_ITEMS_MAX,
  isItemEnding,
} from '../../shared/pm-tools';

import type { ItemFrom } from '../../shared/pm-branch';
import { CLAUDE_AI_ID } from '../../shared/ais';
import { ITEM_SLOT, itemIdFits } from '../../shared/pm-rules';

export type Changed = { ok: true; job: Job; item: JobItem } | { ok: false; reason: string };

const copy = (job: Job): Job => JSON.parse(JSON.stringify(job)) as Job;
const no = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

export function newJob(init: Omit<Job, 'id' | 'state' | 'items'>): Job {
  return { ...init, id: crypto.randomUUID(), state: 'running', items: [] };
}

/**
 * The open jobs of a project as ONE (issue 2254): every item of them, held up
 * when any of them is, in a turn when any of them is. For what is said or done
 * once for the whole board of a PM: a pause, a resume, picking the work up after a
 * relaunch. READ ONLY: a change goes to the job that has the item (`JobBook`).
 * Undefined when nothing is open.
 */
export function boardJob(r: Pick<PmRecord, 'job' | 'also'> | undefined): Job | undefined {
  const jobs = openJobs(r);
  if (jobs.length < 2) return jobs[0];
  const held = jobs.find((j) => j.state === 'paused');
  const next: Job = { ...jobs[0], state: held ? 'paused' : 'running', items: jobs.flatMap((j) => j.items) };
  delete next.paused;
  delete next.turn;
  delete next.weekOk;
  delete next.weekOks;
  const weekOk = jobs.flatMap((j) => j.weekOk ?? []).sort().at(-1);
  const weekOks: Record<string, string> = {};
  for (const [ai, until] of jobs.flatMap((j) => Object.entries(j.weekOks ?? {}))) {
    if (weekOks[ai] === undefined || weekOks[ai] < until) weekOks[ai] = until;
  }
  return {
    ...next,
    ...(held?.paused ? { paused: held.paused } : {}),
    ...(jobs.some((j) => j.turn) ? { turn: true as const } : {}),
    ...(weekOk ? { weekOk } : {}),
    ...(Object.keys(weekOks).length > 0 ? { weekOks } : {}),
  };
}

/** The job of these that has the item, an open one first: an id is used once among them. */
export function jobWithItem(jobs: readonly Job[], id: unknown): Job | undefined {
  const has = jobs.filter((j) => itemIn(j, id));
  return has.find((j) => j.state !== 'finished') ?? has[0];
}

/** The item called `id`, whatever its letter case, and with or without a leading '#'. */
export function itemIn(job: Pick<Job, 'items'>, id: unknown): JobItem | undefined {
  if (typeof id !== 'string' && typeof id !== 'number') return undefined;
  const bare = (s: string): string => s.replace(/^#/, '').toLowerCase();
  const want = bare(lineOf(String(id), ITEM_ID_MAX * 2));
  return want === '' ? undefined : job.items.find((i) => bare(i.id) === want);
}

/** "There is no item X. This job has: ..." */
export function noSuchItem(job: Pick<Job, 'items'>, id: unknown, where = 'this job'): string {
  const have = job.items.map((i) => i.id);
  const asked = typeof id === 'string' || typeof id === 'number' ? `"${lineOf(String(id), ITEM_ID_MAX)}"` : 'that';
  if (have.length === 0) return `there is no item ${asked}: ${where} has no items yet. Add them with add_items`;
  const shown = have.slice(0, 50).join(', ');
  return `there is no item ${asked} in ${where}. Its items are: ${shown}${have.length > 50 ? ', ...' : ''}`;
}

/** The same, for a board with one job on it or several. */
export function noSuchItemOn(jobs: readonly Job[], id: unknown): string {
  return jobs.length === 1 ? noSuchItem(jobs[0], id) : noSuchItem({ items: jobs.flatMap((j) => j.items) }, id, 'the jobs on the board');
}

/** The state follows the items: every item ended is a finished job, an open one reopens it. */
function settle(job: Job, now: string): Job {
  const ended = job.items.length > 0 && job.items.every((i) => i.ending);
  if (ended && job.state !== 'finished') finish(job, now);
  else if (!ended && job.state === 'finished') {
    job.state = 'running';
    delete job.finishedAt;
    // it will finish again, and that is a report of its own
    delete job.report;
    delete job.reportNote;
  }
  return job;
}

/** What the user reads on an item whose start command Claude does not have (issue 2145). */
export function noCommandReason(name: string): string {
  return lineOf(
    `Claude has no command /${name} in this project, so nothing was sent to the worker session. Add the command ` +
      'and commit it, so that a new worktree has it too, then tell the PM to start this item again. To use another ' +
      'command, change it in Project settings and tell the PM that this job is to follow it',
    ITEM_REASON_MAX
  );
}

function finish(job: Job, now: string): void {
  job.state = 'finished';
  job.finishedAt = now;
  delete job.paused;
  // the turn it ends in is not one to go on with
  delete job.turn;
}

// ── Pause, Resume and Stop ──────────────────────────────────────────────────

export function pauseJob(job: Job, pause: JobPause): Job {
  return { ...copy(job), state: 'paused', paused: pause };
}

/** `ok`: the user goes on past the weekly threshold of these AIs, by id, until that reset. What they said of others stands. */
export function resumeJob(job: Job, ok: Readonly<Record<string, string>> = {}): Job {
  const { [CLAUDE_AI_ID]: weekOk, ...others } = ok;
  const next: Job = { ...copy(job), state: 'running', ...(weekOk ? { weekOk } : {}) };
  if (Object.keys(others).length > 0) next.weekOks = { ...next.weekOks, ...others };
  delete next.paused;
  return next;
}

/** A job that never had an item: there is nothing to wrap up, so stopping it ends it. */
export function endEmptyJob(job: Job, now: string): Job {
  const next = copy(job);
  finish(next, now);
  return next;
}

/**
 * Until when the user goes on past this AI's week, as an ISO time; undefined = they have
 * not said so.
 */
export const weekOkOf = (job: Pick<Job, 'weekOk' | 'weekOks'>, ai: string): string | undefined =>
  ai === CLAUDE_AI_ID ? job.weekOk : job.weekOks?.[ai];

const andList = (words: readonly string[]): string =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/** Whose weekly limits these are: "with Claude Code". */
export const weeksWith = (weeks: readonly { ai: string }[], nameOf: (ai: string) => string): string =>
  `with ${andList(weeks.map((w) => nameOf(w.ai)))}`;

/**
 * Why nothing new may be started, for the PM; undefined when it may. The pause is the PM's,
 * so it counts for every open job of it. `nameOf`: what an AI is called.
 */
export function pausedWords(job: Pick<Job, 'state' | 'paused'>, nameOf: (ai: string) => string = (ai) => ai): string | undefined {
  if (job.state !== 'paused') return undefined;
  const p = job.paused;
  const wait =
    'You can still answer the worker sessions that are running and take in their reports. When there is nothing left to do, ' +
    'end your turn: switchboard tells you when the work goes on';
  if (p?.why === 'stop') {
    return `the user has STOPPED your work on this project, so nothing new is started, for any job. ${wait}`;
  }
  if (p?.why === 'week') {
    const weeks = pausedWeeks(p);
    const each = weeks.map(
      (w) =>
        `the user's weekly usage limit with ${nameOf(w.ai)} is nearly used up${w.percent !== undefined ? ` (${w.percent}% is used)` : ''}`
    );
    const resets = weeks.flatMap((w) => w.resetsAt ?? []).sort();
    return (
      `your work on this project is PAUSED because ${andList(each)}, so nothing new is started. It goes ` +
      `on when ${weeks.length > 1 ? 'each of these limits has reset' : 'the limit resets'}${resets.length > 0 ? ` (${resets.at(-1)})` : ''}, ` +
      `or when the user presses Resume. ${wait}`
    );
  }
  return `the user has PAUSED your work on this project, so nothing new is started, for any job, until they press Resume. ${wait}`;
}

// ── one retry, then Failed ──────────────────────────────────────────────────

const workOn = (item: JobItem): ItemSession[] => item.sessions.filter((s) => s.purpose === 'work');
const failedTries = (item: JobItem): number => workOn(item).filter((s) => s.failed).length;
/**
 * The sessions that had their go: one that reported (a reviewer may have sent
 * its "done" back until the rounds ran out), or whose process ended by itself.
 * One the user closed, or that ended with the app, has not had it.
 */
const goes = (item: JobItem): number => workOn(item).filter((s) => s.failed || s.tried).length;

/**
 * May this item end as Failed? Only after a second worker session has tried
 * it. `state` is what a session is doing, in a word (`startedStateOf`).
 */
export function failedTooSoon(
  job: Job,
  item: JobItem,
  state: (cardId: string) => string,
  /** does the retry have to be in this folder? A worktree that is gone, or is none any more, holds nothing */
  holds: (folder: string) => boolean
): string | undefined {
  const tries = workOn(item);
  const last = tries.at(-1);
  if (!last) {
    return (
      `item "${item.id}" has had no worker session, so it cannot end as failed. Start one for it; or, if it cannot be started ` +
      'without the user, say what they have to do with update_item (needs_you); or, if the user no longer wants it, end it as ' +
      'cancelled'
    );
  }
  const now = state(last.cardId);
  if (now === 'working' || now === 'waiting') {
    return `the worker session "${last.name}" is still on item "${item.id}" and has not reported, so the item cannot end as failed yet`;
  }
  if (now === 'idle') {
    return (
      `the worker session "${last.name}" on item "${item.id}" is open and has not reported. Send it a message that asks it to ` +
      'finish, or to report that it cannot. If it does not answer, set needs_you on the item and ask the user to look at that ' +
      'session: they can restart it, or close it, which ends the item as cancelled'
    );
  }
  const had = goes(item);
  if (had < WORKER_TRIES) {
    const retry = retryOf(item);
    const folder = (retry.ok && retry.back) || last.folder;
    const where = job.start?.ownBranch
      ? ' (leave "folder" and "branch" out, and say in "prompt" which branch and worktree the first one made)'
      : !folder && ranInOwnTree(job, item)
        ? ' in the worktree the start command made for the first one (pass it as "folder", and no "branch")'
      : !folder
        ? ' in the same worktree'
        : holds(folder)
          ? ` in the same folder (${folder})`
          : '';
    return (
      `${had === 0 ? 'no worker session has' : 'only one worker session has'} had a full try at item "${item.id}" (one the user ` +
      'closed, or that ended with switchboard, does not count), and an item gets one retry before it ends as failed. Start a fresh worker ' +
      `session for it${where}, tell it what went wrong ` +
      'and to build on what is there. End the item as failed only when that one cannot finish it either' +
      (job.state === 'paused' ? '. The work is paused now, so leave the item open until it goes on' : '')
    );
  }
  return undefined;
}

/** May another worker session be started to work on this item? `back`: the folder the retry has to be in. */
export function retryOf(item: JobItem): { ok: true; back?: string } | { ok: false; reason: string } {
  if (failedTries(item) >= WORKER_TRIES) {
    return no(
      `item "${item.id}" has had its one retry, and that worker session could not finish it either. End it as failed with ` +
        'end_item and say why in one line. If the user wants another try, add a new item for it'
    );
  }
  // not simply the last one: one that was closed since, or was given nothing to do, left nothing behind
  const first = workOn(item).find((s) => s.failed);
  return { ok: true, ...(first?.folder ? { back: first.folder } : {}) };
}

/**
 * Whether a worker session could not finish its item: it said so (`reported`),
 * or its process ended without a report (`died`). `undefined` takes the mark
 * off. Undefined back when that changes nothing.
 */
export function markFailed(job: Job, cardId: string, failed: ItemSession['failed']): Job | undefined {
  const had = sessionIn(job, cardId);
  if (!had || had.failed === failed) return undefined;
  const next = copy(job);
  const s = sessionIn(next, cardId)!;
  if (failed) s.failed = failed;
  else delete s.failed;
  return next;
}

/**
 * Yes-or-no facts of a worker session. `tried`: it has reported, so it had its
 * go. `wrapUp`: asked to save its work and stop. `asking`: its question is still
 * the user's. `closed`: the user closed it before it had reported. Undefined
 * back when that changes nothing.
 */
export function setFlag(job: Job, cardId: string, flag: 'tried' | 'wrapUp' | 'asking' | 'closed', on: boolean): Job | undefined {
  const had = sessionIn(job, cardId);
  if (!had || (had[flag] === true) === on) return undefined;
  const next = copy(job);
  const s = sessionIn(next, cardId)!;
  if (on) s[flag] = true;
  else delete s[flag];
  return next;
}

/** The AI a session of an item is on (issue 2344), which the user may have moved. Undefined when that changes nothing. */
export function setSessionAi(job: Job, cardId: string, ai: string): Job | undefined {
  const had = sessionIn(job, cardId);
  if (!had || had.ai === workerAiOf(ai)) return undefined;
  const next = copy(job);
  const s = sessionIn(next, cardId)!;
  delete s.ai;
  Object.assign(s, onAi(ai));
  return next;
}

/** The AI as an item's record keeps it: nothing for Claude, as before there was another. */
export function onAi(ai: string | undefined): Pick<ItemSession, 'ai'> {
  const other = workerAiOf(ai);
  return other ? { ai: other } : {};
}

// ── what was under way, for the day the app is closed in the middle of it (issue 2148) ──

/** A turn of the PM session, or its end. Undefined back when that changes nothing. */
export function setTurn(job: Job, on: boolean): Job | undefined {
  if (job.state === 'finished' || (job.turn === true) === on) return undefined;
  const next: Job = { ...job, turn: true };
  if (!on) delete next.turn;
  return next;
}

/** A turn of a worker session, or its end. An ended item has nothing left to go on with. */
export function setWorking(job: Job, cardId: string, on: boolean): Job | undefined {
  const had = sessionIn(job, cardId);
  if (!had || (had.working === true) === on || (on && itemOfSession(job, cardId)?.ending)) return undefined;
  const next = copy(job);
  const s = sessionIn(next, cardId)!;
  if (on) s.working = true;
  else delete s.working;
  return next;
}

/** A start of a worker session is under way for this item, or no longer is. */
export function setStarting(job: Job, itemId: string, starting: ItemStart | undefined): Job | undefined {
  const had = itemIn(job, itemId);
  if (!had || (starting ? had.ending !== undefined : had.starting === undefined)) return undefined;
  const next = copy(job);
  const item = itemIn(next, itemId)!;
  if (starting) item.starting = starting;
  else delete item.starting;
  return next;
}

/** What the user reads on an item whose worktree is gone. */
export function folderGoneReason(folder: string, who = 'the PM'): string {
  return lineOf(
    `${FOLDER_GONE}${folder}. Nothing was started for it. Put the folder back, or tell ${who} what to do with this item`,
    ITEM_REASON_MAX
  );
}

/** Is it that sentence? A version before the standing PM wrote it into the record in its own words. */
const saysFolderGone = (reason: string | undefined, folder: string): boolean =>
  reason === folderGoneReason(folder) || reason === folderGoneReason(folder, 'the PM session');

/**
 * The folder an item's session works in is not there. `gone` undefined: it is
 * there, and an item that said otherwise no longer does. What somebody else
 * wrote in "needs you" is left alone.
 */
export function setFolderGone(job: Job, itemId: string, folders: readonly string[], gone: string | undefined, now: string): Job | undefined {
  const had = itemIn(job, itemId);
  if (!had || had.ending) return undefined;
  const ours = had.needsYou !== undefined && folders.some((f) => saysFolderGone(had.needsYou?.reason, f));
  if (gone === undefined ? !ours : had.needsYou !== undefined) return undefined;
  const next = copy(job);
  const item = itemIn(next, itemId)!;
  if (gone === undefined) delete item.needsYou;
  else item.needsYou = { reason: folderGoneReason(gone), at: now };
  return next;
}

/**
 * Folders a job names are somewhere else now (issue 2190). `whole`: the PM
 * session's own card moved, so every folder in the job follows; else only the
 * ones of the worker sessions in `moved`. An item that waited for its folder
 * no longer does. `undefined`: nothing in it changed.
 */
export function jobInNewFolder(
  job: Job,
  whole: boolean,
  moved: ReadonlyMap<string, string>,
  where: (folder: string) => string | undefined,
  now: string
): Job | undefined {
  let next = copy(job);
  let changed = false;
  // an item's reason names the folder its session's card was in
  const old = new Set<string>(moved.values());
  const follow = <T extends { folder?: string }>(at: T): void => {
    const to = at.folder === undefined ? undefined : where(at.folder);
    if (to === undefined) return;
    old.add(at.folder!);
    at.folder = to;
    changed = true;
  };
  if (whole) follow(next);
  for (const item of next.items) {
    for (const s of item.sessions) if (whole || moved.has(s.cardId)) follow(s);
    if (whole && item.starting) follow(item.starting);
    for (const l of item.after?.left ?? []) if (whole && l.what === 'worktree') follow(l);
  }
  for (const item of job.items) {
    const cleared = setFolderGone(next, item.id, [...old], undefined, now);
    if (cleared) [next, changed] = [cleared, true];
  }
  return changed ? next : undefined;
}

/** For a PM that was still splitting it up when the user pressed Stop. */
export const STOPPED_EMPTY = 'the user stopped this job before it had any items, so it is over. Add nothing; wait for what the user asks next';

/** `add_items`: all of them or none, so a refused call can simply be sent again. */
export function addItems(
  job: Job,
  raw: unknown,
  now: string,
  /** the other jobs on the board: an id is used once among all of them, because the tools name an item by its id alone */
  beside: readonly Job[] = []
): { ok: true; job: Job; items: JobItem[] } | { ok: false; reason: string } {
  if (!Array.isArray(raw) || raw.length === 0) return no('give "items": a list with at least one item, each with a title');
  // a PM session that was still splitting it up must not bring it back to life
  if (job.state === 'finished' && job.items.length === 0) {
    return no(STOPPED_EMPTY);
  }
  if (job.items.length + raw.length > JOB_ITEMS_MAX) {
    return no(`a job holds at most ${JOB_ITEMS_MAX} items, and this one has ${job.items.length}`);
  }
  const next = copy(job);
  const added: JobItem[] = [];
  const elsewhere = beside.flatMap((j) => j.items);
  const taken = (id: string): boolean => !!itemIn(next, id) || !!itemIn({ items: elsewhere }, id);
  for (const [n, entry] of (raw as unknown[]).entries()) {
    const which = `item ${n + 1} in the list`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return no(`${which} is not an object with a title`);
    const e = entry as Record<string, unknown>;
    const title = typeof e[ITEM_TITLE_ARG] === 'string' ? lineOf(e[ITEM_TITLE_ARG], ITEM_TITLE_MAX) : '';
    if (title === '') return no(`${which} has no title`);
    const askedId = e[ITEM_ID_ARG];
    let id = typeof askedId === 'string' || typeof askedId === 'number' ? lineOf(String(askedId), ITEM_ID_MAX + 1) : '';
    if (id.length > ITEM_ID_MAX) return no(`the id of ${which} is longer than ${ITEM_ID_MAX} characters`);
    if (id !== '' && taken(id)) {
      const other = itemIn(next, id) ? undefined : jobWithItem(beside, id);
      return no(
        other
          ? `there is already an item "${id}" in job ${other.no ?? '?'}, which is on the board too; every id is used once. If this ` +
              'is the same work, leave it there; if it is not, give another id'
          : `there is already an item "${id}" in this job; every id is used once`
      );
    }
    if (id === '') {
      let k = next.items.length + 1;
      while (taken(String(k))) k++;
      id = String(k);
    }
    const into = [next.start?.command, next.finish].find((c) => c?.includes(ITEM_SLOT));
    if (into && !itemIdFits(id)) {
      return no(
        `the id "${id}" cannot be used: it goes into the project's command (${into}) as one word. Use letters, ` +
          'digits and . _ - / # only, such as the ticket number, and put the rest in the title'
      );
    }
    const askedLink = e[ITEM_LINK_ARG];
    const link = webAddressOf(askedLink);
    if (!link && askedLink !== undefined && askedLink !== null && askedLink !== '') {
      return no(`the link of ${which} must be a full http or https address`);
    }
    const stage = next.template.stages[0];
    const item: JobItem = { id, title, ...(link ? { link } : {}), stage, history: [{ stage, at: now }], sessions: [] };
    next.items.push(item);
    added.push(item);
  }
  return { ok: true, job: settle(next, now), items: added };
}

function arrive(item: JobItem, stage: string, now: string): void {
  if (item.stage === stage) return;
  item.stage = stage;
  item.history.push({ stage, at: now });
  if (item.history.length > ITEM_HISTORY_MAX) item.history.splice(0, item.history.length - ITEM_HISTORY_MAX);
}

const endedAlready = (item: JobItem): string =>
  `item "${item.id}" has already ended (${item.ending?.kind}), so its stage and its ending no longer change. ` +
  'If there is more to do, add a new item for it';

/** Move an item to a stage of the job's template, forwards or backwards. */
export function moveStage(job: Job, itemId: unknown, name: unknown, now: string): Changed {
  const found = itemIn(job, itemId);
  if (!found) return no(noSuchItem(job, itemId));
  if (found.ending) return no(endedAlready(found));
  const stage = stageNamed(job.template.stages, name);
  if (!stage) {
    const said = typeof name === 'string' ? `"${lineOf(name, 80)}" is` : 'that is';
    return no(`${said} not a stage of this job. Its stages are: ${job.template.stages.join(', ')}`);
  }
  const next = copy(job);
  const item = itemIn(next, itemId)!;
  arrive(item, stage, now);
  return { ok: true, job: next, item };
}

const stuckUntilUserWrites = (item: JobItem): string =>
  `item "${item.id}" is done, but its finish command did not get through, and the user has not written to you since. Clearing ` +
  `"${ITEM_NEEDS_YOU_ARG}" closes its sessions, so that waits for the user. Tell them what has to be put right, ask them to type it here as a ` +
  'message once it is, and end your turn. Clear it when they have. Give the other changes of this call again without it';

/** The user has written to the PM session: what was stuck by then may be cleared. */
export function userWrote(job: Job): Job | undefined {
  const waits = (i: JobItem): boolean => i.after?.step === 'stuck' && !i.after.userWrote;
  if (!job.items.some(waits)) return undefined;
  const next = copy(job);
  for (const i of next.items.filter(waits)) i.after!.userWrote = true;
  return next;
}

/** `update_item`: every field that was given, or none of them. */
export function updateItem(job: Job, itemId: unknown, args: Record<string, unknown>, now: string): Changed {
  const found = itemIn(job, itemId);
  if (!found) return no(noSuchItem(job, itemId));
  let next = copy(job);
  const given = (k: string): boolean => args[k] !== undefined && args[k] !== null;
  const fields = [ITEM_TITLE_ARG, ITEM_LINK_ARG, ITEM_STAGE_ARG, ITEM_PR_ARG, ITEM_NEEDS_YOU_ARG];
  if (!fields.some(given)) return no(`give at least one of: ${fields.join(', ')}`);
  if (given(ITEM_STAGE_ARG)) {
    const moved = moveStage(next, itemId, args[ITEM_STAGE_ARG], now);
    if (!moved.ok) return moved;
    next = moved.job;
  }
  const item = itemIn(next, itemId)!;
  if (given(ITEM_TITLE_ARG)) {
    const title = typeof args[ITEM_TITLE_ARG] === 'string' ? lineOf(args[ITEM_TITLE_ARG], ITEM_TITLE_MAX) : '';
    if (title === '') return no('the title must be text, and not empty');
    item.title = title;
  }
  for (const [arg, field] of [
    [ITEM_LINK_ARG, 'link'],
    [ITEM_PR_ARG, 'pr'],
  ] as const) {
    if (!given(arg)) continue;
    if (args[arg] === '') {
      delete item[field];
      continue;
    }
    const address = webAddressOf(args[arg]);
    if (!address) return no(`"${arg}" must be a full http or https address, or empty to clear it`);
    item[field] = address;
  }
  if (given(ITEM_NEEDS_YOU_ARG)) {
    const raw = args[ITEM_NEEDS_YOU_ARG];
    if (typeof raw !== 'string') return no(`"${ITEM_NEEDS_YOU_ARG}" must be text: what the user has to do, or empty to clear it`);
    const reason = lineOf(raw, ITEM_REASON_MAX);
    if (reason === '') {
      // clearing it closes the item's sessions and may remove its worktree, and
      // nobody is asked before this tool runs (issue 2172)
      if (item.after?.step === 'stuck' && !item.after.userWrote) return no(stuckUntilUserWrites(item));
      delete item.needsYou;
    } else if (item.ending) return no(endedAlready(item));
    else item.needsYou = { reason, at: now };
  }
  return { ok: true, job: next, item };
}

/** `end_item`: Done stands at the template's last stage; Failed and Cancelled stay where they were, with a reason. */
export function endItem(job: Job, itemId: unknown, ending: unknown, reason: unknown, now: string): Changed {
  const found = itemIn(job, itemId);
  if (!found) return no(noSuchItem(job, itemId));
  if (found.ending) return no(endedAlready(found));
  if (!isItemEnding(ending)) return no(`the ending must be one of: ${ITEM_ENDINGS.join(', ')}`);
  const why = typeof reason === 'string' ? lineOf(reason, ITEM_REASON_MAX) : '';
  if (why === '' && ending !== 'done') return no(`say why in "reason": one line the user reads beside a ${ending} item`);
  const next = copy(job);
  const item = itemIn(next, itemId)!;
  if (ending === 'done') arrive(item, next.template.stages[next.template.stages.length - 1], now);
  delete item.needsYou;
  delete item.starting;
  item.ending = { kind: ending, ...(why ? { reason: why } : {}), at: now };
  return { ok: true, job: settle(next, now), item };
}

/**
 * A worker session has started for an item. The first one to WORK on it takes
 * it off the waiting stage. `noCommand`: it is open, but the start command does
 * not exist there, so nobody works on the item and the user has to act.
 */
export function linkSession(job: Job, itemId: string, session: ItemSession, noCommand?: string): Changed {
  if (!itemIn(job, itemId)) return no(noSuchItem(job, itemId));
  const next = copy(job);
  const item = itemIn(next, itemId)!;
  item.sessions = [...item.sessions.filter((s) => s.cardId !== session.cardId), session].slice(-ITEM_SESSIONS_MAX);
  delete item.starting;
  if (session.purpose !== 'work' || item.ending) return { ok: true, job: next, item };
  if (noCommand !== undefined) item.needsYou = { reason: noCommandReason(noCommand), at: session.at };
  else {
    arrive(item, stageOnStart(next.template.stages, item.stage), session.at);
    settled(item);
  }
  return { ok: true, job: next, item };
}

/**
 * The branch an item's work started from and goes back to (issue 2355). A session
 * that goes on in the worktree that is there changes nothing about that; one with a
 * new branch does.
 */
export function cameFrom(job: Job, itemId: string, from: ItemFrom): Job {
  return { ...job, items: job.items.map((i) => (i.id === itemId && (from.base !== undefined || !i.from) ? { ...i, from } : i)) };
}

/** The start command ran after all: what the item said it needed is no longer so. True when that changed it. */
function settled(item: JobItem): boolean {
  if (!saysNoCommand(item)) return false;
  delete item.needsYou;
  return true;
}

/** The user has typed into a worker session that was given nothing to do: its item is being worked on now. */
export function takenUp(job: Job, cardId: string): Job | undefined {
  const next = copy(job);
  const item = itemOfSession(next, cardId);
  return item && settled(item) ? next : undefined;
}

/**
 * Who a worker session last heard from: the user, or not them (its PM session
 * wrote to it, or it has reported). Undefined when that changes nothing, so the
 * record is saved on the turn of it and not on every message.
 */
export function lastWord(job: Job, cardId: string, user: boolean, now: string): Job | undefined {
  const had = sessionIn(job, cardId);
  if (!had || user === (had.youAt !== undefined)) return undefined;
  const next = copy(job);
  const s = sessionIn(next, cardId)!;
  if (user) s.youAt = now;
  else delete s.youAt;
  return next;
}

/** The item a worker session's card was started for, or undefined. */
export function itemOfSession(job: Job | undefined, cardId: string): JobItem | undefined {
  return job?.items.find((i) => i.sessions.some((s) => s.cardId === cardId));
}

export function sessionIn(job: Job | undefined, cardId: string): ItemSession | undefined {
  return itemOfSession(job, cardId)?.sessions.find((s) => s.cardId === cardId);
}

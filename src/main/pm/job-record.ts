// What may happen to a job (issue 2143). Pure: a job goes in, a changed COPY or
// a plain-sentence refusal comes out, and nothing is saved, pushed or written
// here. Every sentence is read by the AI that called the tool.
import crypto from 'crypto';
import {
  ITEM_HISTORY_MAX,
  ITEM_SESSIONS_MAX,
  lineOf,
  stageNamed,
  stageOnStart,
  webAddressOf,
  type ItemSession,
  type Job,
  type JobItem,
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

import { ITEM_SLOT, commandName, itemIdFits } from '../../shared/pm-rules';

export type Changed = { ok: true; job: Job; item: JobItem } | { ok: false; reason: string };

const copy = (job: Job): Job => JSON.parse(JSON.stringify(job)) as Job;
const no = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

export function newJob(init: Omit<Job, 'id' | 'state' | 'items'>): Job {
  return { ...init, id: crypto.randomUUID(), state: 'running', items: [] };
}

/** The item called `id`, whatever its letter case, and with or without a leading '#'. */
export function itemIn(job: Job, id: unknown): JobItem | undefined {
  if (typeof id !== 'string' && typeof id !== 'number') return undefined;
  const bare = (s: string): string => s.replace(/^#/, '').toLowerCase();
  const want = bare(lineOf(String(id), ITEM_ID_MAX * 2));
  return want === '' ? undefined : job.items.find((i) => bare(i.id) === want);
}

/** "There is no item X. This job has: ..." */
export function noSuchItem(job: Job, id: unknown): string {
  const have = job.items.map((i) => i.id);
  const asked = typeof id === 'string' || typeof id === 'number' ? `"${lineOf(String(id), ITEM_ID_MAX)}"` : 'that';
  if (have.length === 0) return `there is no item ${asked}: this job has no items yet. Add them with add_items`;
  const shown = have.slice(0, 50).join(', ');
  return `there is no item ${asked} in this job. Its items are: ${shown}${have.length > 50 ? ', ...' : ''}`;
}

/** The state follows the items: every item ended is a finished job, an open one reopens it. */
function settle(job: Job, now: string): Job {
  const ended = job.items.length > 0 && job.items.every((i) => i.ending);
  if (ended && job.state !== 'finished') {
    job.state = 'finished';
    job.finishedAt = now;
  } else if (!ended && job.state === 'finished') {
    job.state = 'running';
    delete job.finishedAt;
  }
  return job;
}

/** What the user reads on an item whose start command Claude does not have (issue 2145). */
export function noCommandReason(name: string): string {
  return lineOf(
    `Claude has no command /${name} in this project, so nothing was sent to the worker session. Add the command ` +
      'and commit it, so that a new worktree has it too, then tell the PM session to start this item again. A job keeps the start ' +
      'command it began with: to use another one, start a new job',
    ITEM_REASON_MAX
  );
}

/** `add_items`: all of them or none, so a refused call can simply be sent again. */
export function addItems(
  job: Job,
  raw: unknown,
  now: string
): { ok: true; job: Job; items: JobItem[] } | { ok: false; reason: string } {
  if (!Array.isArray(raw) || raw.length === 0) return no('give "items": a list with at least one item, each with a title');
  if (job.items.length + raw.length > JOB_ITEMS_MAX) {
    return no(`a job holds at most ${JOB_ITEMS_MAX} items, and this one has ${job.items.length}`);
  }
  const next = copy(job);
  const added: JobItem[] = [];
  for (const [n, entry] of (raw as unknown[]).entries()) {
    const which = `item ${n + 1} in the list`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return no(`${which} is not an object with a title`);
    const e = entry as Record<string, unknown>;
    const title = typeof e[ITEM_TITLE_ARG] === 'string' ? lineOf(e[ITEM_TITLE_ARG], ITEM_TITLE_MAX) : '';
    if (title === '') return no(`${which} has no title`);
    const askedId = e[ITEM_ID_ARG];
    let id = typeof askedId === 'string' || typeof askedId === 'number' ? lineOf(String(askedId), ITEM_ID_MAX + 1) : '';
    if (id.length > ITEM_ID_MAX) return no(`the id of ${which} is longer than ${ITEM_ID_MAX} characters`);
    if (id !== '' && itemIn(next, id)) return no(`there is already an item "${id}" in this job; every id is used once`);
    if (id === '') {
      let k = next.items.length + 1;
      while (itemIn(next, String(k))) k++;
      id = String(k);
    }
    if (next.start?.command.includes(ITEM_SLOT) && !itemIdFits(id)) {
      return no(
        `the id "${id}" cannot be used: it goes into the start command (${next.start.command}) as one word. Use letters, ` +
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
    if (reason === '') delete item.needsYou;
    else if (item.ending) return no(endedAlready(item));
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
  if (session.purpose !== 'work' || item.ending) return { ok: true, job: next, item };
  if (noCommand !== undefined) item.needsYou = { reason: noCommandReason(noCommand), at: session.at };
  else {
    arrive(item, stageOnStart(next.template.stages, item.stage), session.at);
    settled(next, item);
  }
  return { ok: true, job: next, item };
}

/** The start command ran after all: what the item said it needed is no longer so. True when that changed it. */
function settled(job: Job, item: JobItem): boolean {
  if (!item.needsYou || item.needsYou.reason !== noCommandReason(commandName(job.start?.command ?? ''))) return false;
  delete item.needsYou;
  return true;
}

/** The user has typed into a worker session that was given nothing to do: its item is being worked on now. */
export function takenUp(job: Job, cardId: string): Job | undefined {
  const next = copy(job);
  const item = itemOfSession(next, cardId);
  return item && settled(next, item) ? next : undefined;
}

/**
 * Who a worker session last heard from: the user, or not them (its PM session
 * wrote to it, or it has reported). Undefined when that changes nothing, so the
 * record is saved on the turn of it and not on every message.
 */
export function lastWord(job: Job, cardId: string, user: boolean, now: string): Job | undefined {
  const had = itemOfSession(job, cardId)?.sessions.find((s) => s.cardId === cardId);
  if (!had || user === (had.youAt !== undefined)) return undefined;
  const next = copy(job);
  const s = itemOfSession(next, cardId)!.sessions.find((x) => x.cardId === cardId)!;
  if (user) s.youAt = now;
  else delete s.youAt;
  return next;
}

/** The item a worker session's card was started for, or undefined. */
export function itemOfSession(job: Job | undefined, cardId: string): JobItem | undefined {
  return job?.items.find((i) => i.sessions.some((s) => s.cardId === cardId));
}

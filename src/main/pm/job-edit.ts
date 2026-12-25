// What the user may change on a job that runs (issue 2194), and what a job's
// commands may be, for the start of a job and for a change alike. Pure.
//
// THE START COMMAND IS SOMETHING THAT GETS RUN. It comes from the user's own
// form and from the project's rules, and from nowhere else: no tool of a
// session reaches anything in here.
import {
  atOnceOf,
  isJobOverride,
  jobOverridesOf,
  jobSettings,
  ranInOwnTree,
  unusableOverrides,
  type Job,
  type JobItem,
  type JobOverrides,
  type JobSettings,
  type JobStart,
  type PmRefusal,
} from '../../shared/pm';
import { COMMAND_FIELDS, commandProblem, type CommandField } from '../../shared/pm-rules';
import { saysNoCommand } from './job-record';

type No = { ok: false; reason: PmRefusal; message: string };
const no = (reason: PmRefusal, message: string): No => ({ ok: false, reason, message });

const COMMAND_WORDS: Record<CommandField, string> = {
  startCommand: 'start command',
  finishCommand: 'finish command',
  wrapUpCommand: 'wrap-up command',
};

export type SaidCommands = Partial<Record<CommandField, string>>;

/** The commands in what the window sent; one that cannot be used refuses all of it. */
export function saidCommands(r: Partial<Record<CommandField, unknown>>): { ok: true; own: SaidCommands } | No {
  const own: SaidCommands = {};
  for (const field of COMMAND_FIELDS) {
    const said = r[field];
    if (said === undefined) continue;
    if (typeof said !== 'string') return no('bad-command', `The ${COMMAND_WORDS[field]} could not be read.`);
    const problem = commandProblem(said.trim(), field);
    if (problem === 'no-item-here') return no('bad-command', 'The wrap-up command runs once for the whole job, so it cannot have {item} in it.');
    if (problem !== null) {
      return no(
        'bad-command',
        `The ${COMMAND_WORDS[field]} must be one line that begins with "/", and not one of Claude's own settings commands.`
      );
    }
    own[field] = said.trim();
  }
  return { ok: true, own };
}

/** Choices that cannot be used, in words; undefined when all of them can. */
export function badChoices(overrides: unknown): No | undefined {
  const bad = unusableOverrides(overrides);
  return bad.length > 0 ? no('bad-request', `This job has choices switchboard cannot read: ${bad.join(', ')}.`) : undefined;
}

const EDIT_KEYS: readonly string[] = ['atOnce', 'ownBranch', 'overrides', ...COMMAND_FIELDS];
const recordOf = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/**
 * The job's settings with this change in them, or why not. All of the change
 * or none of it. What it does not name is left exactly as it is, and what
 * cannot be changed on a job that runs (its stages, its text) is refused.
 */
export function editedSettings(job: Job, raw: unknown): { ok: true; settings: JobSettings } | No {
  const r = recordOf(raw);
  const unread = (what: string): No => no('bad-request', `This change could not be read: ${what}.`);
  if (!r) return unread('it is empty');
  const given = Object.keys(r).filter((k) => r[k] !== undefined);
  const unknown = given.filter((k) => !EDIT_KEYS.includes(k));
  if (unknown.length > 0) return unread(unknown.join(', '));

  const next = jobSettings(job);
  if (r.atOnce !== undefined) {
    const n = atOnceOf(r.atOnce);
    if (n === undefined) return unread('atOnce');
    next.atOnce = n;
  }

  if (r.overrides !== undefined) {
    const said = recordOf(r.overrides);
    const strange = said ? Object.keys(said).filter((k) => !isJobOverride(k)) : ['overrides'];
    if (!said || strange.length > 0) return unread(strange.join(', '));
    const chosen = Object.fromEntries(Object.entries(said).filter(([, v]) => v !== undefined && v !== null));
    const bad = badChoices(chosen);
    if (bad) return bad;
    const overrides: JobOverrides = { ...next.overrides, ...jobOverridesOf(chosen) };
    for (const [key, v] of Object.entries(said)) if (v === null && isJobOverride(key)) delete overrides[key];
    next.overrides = overrides;
  }

  const commands = saidCommands(r);
  if (!commands.ok) return commands;
  const { startCommand, finishCommand, wrapUpCommand } = commands.own;
  if (r.ownBranch !== undefined && typeof r.ownBranch !== 'boolean') return unread('ownBranch');
  // '' in the record is a command that cannot be read any more, which is not "none"
  const command = startCommand ?? next.start?.command;
  if (startCommand === '' || command === undefined) delete next.start;
  else {
    const own = r.ownBranch ?? next.start?.ownBranch === true;
    const start: JobStart = { command, ...(own ? { ownBranch: true } : {}) };
    next.start = start;
  }
  if (finishCommand === '') delete next.finish;
  else if (finishCommand !== undefined) next.finish = finishCommand;
  if (wrapUpCommand === '') delete next.wrapUp;
  else if (wrapUpCommand !== undefined) next.wrapUp = wrapUpCommand;
  // one that was taken away or replaced is not an unreadable one any more
  const left = { ...next.unread };
  if (startCommand !== undefined) delete left.start;
  if (finishCommand !== undefined) delete left.finish;
  if (wrapUpCommand !== undefined) delete left.wrapUp;
  if (Object.keys(left).length > 0) next.unread = left;
  else delete next.unread;
  return { ok: true, settings: next };
}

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

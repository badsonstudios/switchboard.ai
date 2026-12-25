// What is in the form of a job that RUNS (issue 2194).
//
// The form holds only what the user CHANGED, over the job's record as it is
// now. So a box nobody touched goes on following Settings, and shows a number
// that was changed on the board (or in a second window's form) meanwhile
// instead of putting the old one back.
import { atOnceOf, type Job, type JobEdit, type JobOverrides } from '../../../shared/pm';
import { COMMAND_FIELDS, type CommandField, type ProjectRules } from '../../../shared/pm-rules';
import { draftCommand, type JobDraft } from './pm-job-draft';

export interface JobChanges {
  /** as typed */
  atOnce?: string;
  startCommand?: string;
  finishCommand?: string;
  wrapUpCommand?: string;
  ownBranch?: boolean;
  /** `null`: handed back to Settings */
  overrides: { [K in keyof JobOverrides]?: JobOverrides[K] | null };
}

export const noChanges = (): JobChanges => ({ overrides: {} });

/** Is there anything in it that closing the form would lose? */
export const isChanged = (c: JobChanges): boolean => Object.keys(c).length > 1 || Object.keys(c.overrides).length > 0;

const IN_JOB = { startCommand: 'start', finishCommand: 'finish', wrapUpCommand: 'wrapUp' } as const satisfies Record<CommandField, string>;

/** What the job runs now, '' for none; null = there is one that cannot be read any more, and that is not "none". */
const heldCommand = (job: Job, field: CommandField): string | null => {
  const held = field === 'startCommand' ? job.start?.command : field === 'finishCommand' ? job.finish : job.wrapUp;
  return held === undefined ? '' : held === '' ? null : held;
};

/** The commands that cannot be read any more and that nobody has dealt with in the form, each with what is stored for it. */
export function unreadIn(job: Job, c: JobChanges): Partial<Record<CommandField, string>> {
  return Object.fromEntries(
    COMMAND_FIELDS.filter((f) => heldCommand(job, f) === null && c[f] === undefined).map((f) => [f, job.unread?.[IN_JOB[f]] ?? ''])
  );
}

/** The user says "none". For a command that cannot be read an empty box does not say that: it looks the same. */
export const withoutCommand = (job: Job, c: JobChanges, field: CommandField): JobChanges => ({
  ...changesFrom(job, c, { ...shownDraft(job, c), [field]: '' }),
  ...(heldCommand(job, field) === '' ? {} : { [field]: '' }),
});

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const keysOf = (o: object): (keyof JobOverrides)[] => Object.keys(o) as (keyof JobOverrides)[];

/** The job with the changes in it, as the job form draws it. */
export function shownDraft(job: Job, c: JobChanges): JobDraft {
  const overrides: JobOverrides = { ...job.overrides };
  for (const key of keysOf(c.overrides)) {
    if (c.overrides[key] === null) delete overrides[key];
    else Object.assign(overrides, { [key]: c.overrides[key] });
  }
  return {
    text: job.text,
    atOnce: c.atOnce ?? String(job.atOnce),
    overrides,
    ...Object.fromEntries(COMMAND_FIELDS.map((f) => [f, c[f] ?? heldCommand(job, f) ?? ''])),
  };
}

export const shownOwnBranch = (job: Job, c: JobChanges): boolean => c.ownBranch ?? job.start?.ownBranch === true;

/** The changes, once the form shows `next`. A box that is back at what the job has is no change. */
export function changesFrom(job: Job, c: JobChanges, next: JobDraft): JobChanges {
  const out: JobChanges = { overrides: {} };
  if (c.ownBranch !== undefined) out.ownBranch = c.ownBranch;
  if (next.atOnce !== undefined && next.atOnce !== String(job.atOnce)) out.atOnce = next.atOnce;
  for (const f of COMMAND_FIELDS) {
    const said = next[f] ?? '';
    const held = heldCommand(job, f);
    // over one that cannot be read, typed and rubbed out again is a change too: "none"
    if (held === null ? said !== '' || c[f] !== undefined : said !== held) out[f] = said;
  }
  for (const key of new Set([...keysOf(job.overrides), ...keysOf(next.overrides)])) {
    if (same(job.overrides[key], next.overrides[key])) continue;
    Object.assign(out.overrides, { [key]: next.overrides[key] ?? null });
  }
  return out;
}

/** What main is asked, or null when the job is as it was. */
export function jobEditOf(job: Job, c: JobChanges): JobEdit | null {
  const edit: JobEdit = {};
  const n = c.atOnce === undefined ? undefined : atOnceOf(Number(c.atOnce));
  if (n !== undefined && n !== job.atOnce) edit.atOnce = n;
  for (const f of COMMAND_FIELDS) {
    const said = c[f]?.trim();
    if (said !== undefined && said !== heldCommand(job, f)) edit[f] = said;
  }
  // with no start command there is nothing for it to be about
  const none = (c.startCommand ?? heldCommand(job, 'startCommand') ?? '').trim() === '';
  if (!none && c.ownBranch !== undefined && c.ownBranch !== (job.start?.ownBranch === true)) edit.ownBranch = c.ownBranch;
  const overrides = Object.fromEntries(
    keysOf(c.overrides).flatMap((key) => (same(job.overrides[key], c.overrides[key] ?? undefined) ? [] : [[key, c.overrides[key]]]))
  );
  if (Object.keys(overrides).length > 0) edit.overrides = overrides;
  return Object.keys(edit).length > 0 ? edit : null;
}

/** The project's rules say another command than the form does. */
export interface RuleDiffers {
  field: CommandField;
  command: string;
  /** the same start command; only whether it makes its own worktree is different */
  onlyOwnBranch?: true;
}

export function rulesDiffer(rules: ProjectRules | undefined, shown: JobDraft, ownBranch: boolean): RuleDiffers[] {
  if (!rules) return [];
  return COMMAND_FIELDS.flatMap((field): RuleDiffers[] => {
    const command = rules[field].trim();
    if (command === '') return []; // it says nothing, which is not another command
    if (command !== draftCommand(shown, undefined, field)) return [{ field, command }];
    return field === 'startCommand' && rules.ownBranch !== ownBranch ? [{ field, command, onlyOwnBranch: true }] : [];
  });
}

/** Take the project's command, and with a start command what the rules say of it. */
export function withRule(job: Job, c: JobChanges, rules: ProjectRules, field: CommandField): JobChanges {
  const next = changesFrom(job, c, { ...shownDraft(job, c), [field]: rules[field].trim() });
  return field === 'startCommand' ? { ...next, ownBranch: rules.ownBranch } : next;
}

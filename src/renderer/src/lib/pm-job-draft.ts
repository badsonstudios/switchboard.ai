// What is in the job form, and the words kept until a job has really begun
// (issue 2143, part B).
//
// A new PM session's job is held by main for the card that is opening, and it
// is lost if that card never starts or the app quits first. So the form's
// draft is written as it is typed, in the workspace `ui` blob beside the prompt
// drafts (`composer-draft.ts` says why there), and it goes only when
// `pm:changed` shows the job on the card.
//
// The FOLDER of the + PM form's draft is not kept (issue 2193): a draft left over
// from one project sent the next PM session there, whatever project the user had
// gone to since. A job that was GIVEN to a card is another matter: it was started
// for one project, so it keeps that, and is owed to no other.
//
//   `pmJobDraft.new`       the + PM form
//   `pmJobDraft.<cardId>`  a session's own form, or the job a new card was given
import {
  AT_ONCE_MAX,
  AT_ONCE_MIN,
  JOB_TEXT_MAX,
  atOnceOf,
  defaultTemplateOf,
  jobOverridesOf,
  type JobOverrides,
  type JobRequest,
  type PmRecord,
  type PmSettings,
  type StageTemplate,
} from '../../../shared/pm';
import {
  COMMAND_FIELDS,
  commandProblem,
  projectChoices,
  type CommandField,
  type CommandProblem,
  type ProjectRules,
} from '../../../shared/pm-rules';
import { uiAll, uiDelete, uiGet, uiSetSoon } from './ui-state';

export interface JobDraft {
  text: string;
  /** new PM sessions only: where it works. Saved with `sent` only */
  folder?: string;
  /** absent = the project's template, or the default one */
  templateId?: string;
  /** as typed, so a half-typed number is not put right under the user; absent = the setting */
  atOnce?: string;
  /** only what the user chose for this job; everything else follows the project's rules, then Settings */
  overrides: JobOverrides;
  /** the project's commands for this job only, '' = none; absent = the project's rules */
  startCommand?: string;
  finishCommand?: string;
  wrapUpCommand?: string;
  /** given to a NEW card, and not seen to begin yet: owed to the + PM form if that card goes */
  sent?: true;
}

export const emptyDraft = (): JobDraft => ({ text: '', overrides: {} });

/** The same draft, given to nobody. */
export function unsent(d: JobDraft): JobDraft {
  const back = { ...d };
  delete back.sent;
  return back;
}

/** `ending-command`: the finish or the wrap-up command; `endingProblem` says which and why. */
export type JobProblem = 'no-folder' | 'no-text' | 'too-long' | 'at-once' | `command-${CommandProblem}` | 'ending-command';

/** The command this job would run: the draft's own, or the project's. '' = none. */
export function draftCommand(d: JobDraft, rules?: ProjectRules, field: CommandField = 'startCommand'): string {
  return (d[field] ?? rules?.[field] ?? '').trim();
}

/** The two that run at the end of an item and of the job. */
export const ENDING_COMMANDS = ['finishCommand', 'wrapUpCommand'] as const;

/** What is wrong with one of those two. */
export function endingProblem(d: JobDraft, rules?: ProjectRules): { field: CommandField; what: CommandProblem } | null {
  for (const field of ENDING_COMMANDS) {
    const what = commandProblem(draftCommand(d, rules, field), field);
    if (what) return { field, what };
  }
  return null;
}

/** The template a draft names; else the project's, else the default one (issue 2248). */
export function draftTemplate(d: JobDraft, settings: PmSettings, rules?: ProjectRules): StageTemplate {
  const list = settings.stageTemplates;
  const named = rules?.template.toLowerCase();
  return (
    list.find((x) => x.id === d.templateId) ??
    // one that is not in this user's Settings is no template here
    list.find((x) => x.name.toLowerCase() === named) ??
    defaultTemplateOf(settings)
  );
}

/** The template the project names, when it is what this draft would use and Settings has none of that name. */
export function missingTemplate(d: JobDraft, settings: PmSettings, rules?: ProjectRules): string | undefined {
  const named = rules?.template;
  if (!named || d.templateId !== undefined) return undefined;
  return settings.stageTemplates.some((x) => x.name.toLowerCase() === named.toLowerCase()) ? undefined : named;
}

/** What was typed as this job's command; the project's own again when it says the same. */
export function withCommand(d: JobDraft, field: CommandField, typed: string, rules?: ProjectRules): JobDraft {
  const next: JobDraft = { ...d, [field]: typed };
  if (typed === (rules?.[field] ?? '')) delete next[field];
  return next;
}

/** The number in the box: what was typed, or the setting. */
export function draftAtOnce(d: JobDraft, settings: PmSettings): string {
  return d.atOnce ?? String(settings.atOnce);
}

/** What stops this draft from being started, or null. */
export function jobProblem(
  d: JobDraft,
  settings: PmSettings,
  needsFolder: boolean,
  rules?: ProjectRules
): JobProblem | null {
  if (needsFolder && !d.folder) return 'no-folder';
  const text = d.text.trim();
  if (text === '') return 'no-text';
  if (text.length > JOB_TEXT_MAX) return 'too-long';
  const n = draftAtOnce(d, settings).trim();
  if (!/^\d+$/.test(n) || Number(n) < AT_ONCE_MIN || Number(n) > AT_ONCE_MAX) return 'at-once';
  const command = commandProblem(draftCommand(d, rules));
  if (command) return `command-${command}`;
  return endingProblem(d, rules) ? 'ending-command' : null;
}

/**
 * What main is asked, for a draft with no `jobProblem`. With `rules`, the
 * commands and the project's choices are always in it: what the form showed is
 * what runs.
 */
export function jobRequestOf(d: JobDraft, settings: PmSettings, rules?: ProjectRules): JobRequest {
  const atOnce = atOnceOf(Number(draftAtOnce(d, settings)));
  const overrides = { ...projectChoices(rules, settings, draftCommand(d, rules) !== ''), ...d.overrides };
  return {
    text: d.text.trim(),
    templateId: draftTemplate(d, settings, rules).id,
    ...(atOnce === undefined ? {} : { atOnce }),
    ...(Object.keys(overrides).length > 0 ? { overrides } : {}),
    ...Object.fromEntries(
      COMMAND_FIELDS.filter((f) => d[f] !== undefined || rules).map((f) => [f, draftCommand(d, rules, f)])
    ),
    ...(rules ? { ownBranch: rules.ownBranch } : {}),
  };
}

/** One choice made, or handed back to the project's rules and Settings (`undefined`). */
export function withOverride<K extends keyof JobOverrides>(d: JobDraft, key: K, value: JobOverrides[K]): JobDraft {
  const overrides = { ...d.overrides };
  if (value === undefined) delete overrides[key];
  else overrides[key] = value;
  return { ...d, overrides };
}

// ── keeping it ──────────────────────────────────────────────────────────────

const PREFIX = 'pmJobDraft.';
const NEW = 'new';
/** Past this a draft stays in the open form only: every push carries the whole blob. */
const KEEP_MAX = JOB_TEXT_MAX * 2;

const keyOf = (cardId?: string): string => PREFIX + (cardId ?? NEW);

function draftOf(raw: unknown): JobDraft | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.text !== 'string' || r.text.trim() === '') return undefined;
  return {
    text: r.text,
    ...(typeof r.templateId === 'string' ? { templateId: r.templateId } : {}),
    ...(typeof r.atOnce === 'string' ? { atOnce: r.atOnce.slice(0, 10) } : {}),
    overrides: jobOverridesOf(r.overrides),
    ...Object.fromEntries(COMMAND_FIELDS.flatMap((f) => (typeof r[f] === 'string' ? [[f, r[f].slice(0, 1000)]] : []))),
    ...(r.sent === true
      ? { sent: true as const, ...(typeof r.folder === 'string' && r.folder ? { folder: r.folder } : {}) }
      : {}),
  };
}

/** The draft of a session's form; of the + PM form with no card. */
export function loadJobDraft(cardId?: string): JobDraft | undefined {
  return draftOf(uiGet<unknown>(keyOf(cardId), undefined));
}

export function saveJobDraft(d: JobDraft, cardId?: string): void {
  const keep = d.text.trim() !== '' && d.text.length <= KEEP_MAX;
  uiSetSoon(keyOf(cardId), keep ? (d.sent ? d : withoutFolder(d)) : undefined);
}

function withoutFolder(d: JobDraft): JobDraft {
  const kept = { ...d };
  delete kept.folder;
  return kept;
}

export function dropJobDraft(cardId?: string): void {
  if (uiGet<unknown>(keyOf(cardId), undefined) !== undefined) uiDelete([keyOf(cardId)]);
}

/** The + PM form's job was given to the card that has just opened. */
export function handDraftTo(cardId: string, d: JobDraft): void {
  sentAt.set(cardId, Date.now());
  uiSetSoon(keyOf(cardId), { ...d, sent: true });
  dropJobDraft();
}

/** cards given a job in THIS run of the app, until main says what became of it */
const sentAt = new Map<string, number>();
/**
 * How long a card may hold its job with no word from main. Being live is NOT
 * word: main sets the model and effort first (`settingsHoldMs`, up to half a
 * minute), and offering the job in that gap would run it twice.
 */
const OPENING_MS = 120_000;

/** The new card is there and would not take its job. Its form has the words now, and they are still owed. */
export function jobHandedBack(cardId: string, text: string): void {
  sentAt.delete(cardId);
  saveJobDraft({ ...(loadJobDraft(cardId) ?? { ...emptyDraft(), text }), sent: true }, cardId);
}

/** What main has on record when the window loads: a job that is there began, whoever missed the news. */
export function settleJobDrafts(records: readonly PmRecord[]): void {
  for (const r of records) {
    if ((r.job || r.past?.length > 0) && loadJobDraft(r.cardId)?.sent) dropJobDraft(r.cardId);
  }
}

/**
 * A job that was given to a new card and never began, for the + PM form: the
 * card did not start, was closed, would not take it, or the app quit first. A
 * card that is still starting keeps its own, and so does one whose form is open
 * (`inForm`), and one whose job is not `wanted` here.
 *
 * It stays under that card until it is started again or emptied: as the + PM
 * form's own draft it would turn up in any project.
 */
export function undelivered(
  cards: readonly { id: string; status?: string; liveId?: string }[],
  inForm: readonly (string | undefined)[] = [],
  wanted: (d: JobDraft, cardId: string) => boolean = () => true
): { cardId: string; draft: JobDraft } | undefined {
  for (const key of Object.keys(uiAll())) {
    if (!key.startsWith(PREFIX) || key === keyOf()) continue;
    const cardId = key.slice(PREFIX.length);
    const draft = loadJobDraft(cardId);
    const card = cards.find((c) => c.id === cardId);
    if (!draft?.sent) {
      // a session's own unsent form goes with the session. No cards at all is
      // also what "the list has not loaded" looks like: nothing goes then.
      if (!card && cards.length > 0) uiDelete([key]);
      continue;
    }
    const at = sentAt.get(cardId);
    const inTime = at !== undefined && Date.now() - at < OPENING_MS;
    const opening =
      at !== undefined && (card ? card.status !== 'not-started' && (!card.liveId || inTime) : inTime);
    if (!opening && !inForm.includes(cardId) && wanted(draft, cardId)) return { cardId, draft };
  }
  return undefined;
}

export function resetJobDraftsForTest(): void {
  sentAt.clear();
  uiDelete(Object.keys(uiAll()).filter((k) => k.startsWith(PREFIX)));
}

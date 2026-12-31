// PM sessions (epic 2142): the job record, the settings, and the rules both
// sides of the app read them by. Words from GLOSSARY.md; the decision that the
// record is switchboard's own is docs/adr/0001.
//
// PURE: no Electron, no Node, no window. Main owns the record and the settings;
// the window draws what it is sent and never writes one itself.
//
// EVERY READER HERE IS TOLERANT ONE WAY AND STRICT THE OTHER. What comes off
// disk is cleaned, and what cannot be read is dropped (never a throw: a bad
// entry must not cost the user their workspace). What comes from a person or a
// tool goes through the same shapes, and the caller says what was refused.
import { CLAUDE_AI_ID } from './ais';
import type { PmAiNo } from './pm-ai';
import { clipCodeUnits } from './clip-text';
import { branchNameOf, itemFromOf, type ItemFrom } from './pm-branch';
import { normalizeNewlines, stripUnsafeControls } from './sibling-message';
import { isAutonomyMode, type AutonomyMode } from './sessions';
import {
  ITEM_ID_MAX,
  ITEM_LINK_MAX,
  ITEM_REASON_MAX,
  ITEM_TITLE_MAX,
  ITEM_STAGE_ARG,
  JOB_INSTRUCTION_MAX,
  JOB_ITEMS_MAX,
  SET_STAGE_TOOL_FULL,
  isItemEnding,
  isWorkerPurpose,
  type ItemEndingKind,
  type WorkerPurpose,
} from './pm-tools';

// ── stage templates ─────────────────────────────────────────────────────────

/** A named, ordered list of stages. The last one is where a Done item stands. */
export interface StageTemplate {
  id: string;
  name: string;
  stages: string[];
}

export const TEMPLATE_NAME_MAX = 60;
export const STAGE_NAME_MAX = 40;
export const STAGES_MIN = 2;
export const STAGES_MAX = 12;
export const TEMPLATES_MAX = 30;

export const BUILT_IN_STAGE_TEMPLATES: readonly StageTemplate[] = [
  { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'QA', 'PR', 'Done'] },
  { id: 'general', name: 'General', stages: ['Queued', 'Working', 'Review', 'Done'] },
  { id: 'simple', name: 'Simple', stages: ['Queued', 'Working', 'Done'] },
];

/**
 * The first stage that means "nobody is on it yet". An item leaves it by
 * itself when its worker session starts. By NAME, because a template may start
 * with real work (Ingest, Plan, ...) and that must not be skipped over.
 */
const WAITING_STAGE = 'queued';

/** The stage an item stands at once its worker session has started. */
export function stageOnStart(stages: readonly string[], now: string): string {
  if (now !== stages[0] || now.toLowerCase() !== WAITING_STAGE) return now;
  // never into the last stage: that one is an ending
  return stages.length > 2 ? stages[1] : now;
}

/**
 * The stages somebody working on an item has to report. Not "Queued", which the
 * item leaves by itself, and not the last one: the PM session ends the item
 * once its work has landed, and a worker session that said Done earlier would
 * have it counted as done on the board. A template with nothing between the two
 * gives its first, so that there is always one.
 */
export function stagesToReport(stages: readonly string[]): string[] {
  const between = stages.slice(stages[0]?.toLowerCase() === WAITING_STAGE ? 1 : 0, -1);
  return between.length > 0 ? between : stages.slice(0, 1);
}

/**
 * The line a skill's author pastes into the skill, so that it moves its item on
 * the board: for one stage, at the step where it begins, or for all of them.
 * In any other session there is no such tool, and the line does nothing.
 * English whatever the app's language is: it is read by the AI, like a prompt.
 */
export function stageSnippet(stages: readonly string[], at?: string): string {
  const tool = `If the tool \`${SET_STAGE_TOOL_FULL}\` is available, call it`;
  const skip = 'If there is no such tool, skip this.';
  if (at !== undefined) return `${tool} now with \`${ITEM_STAGE_ARG}\` set to "${at}". ${skip}`;
  const names = stagesToReport(stages).map((s) => `"${s}"`).join(', ');
  return (
    `${tool} each time the work moves to another stage, also when it goes back to an earlier one, ` +
    `with \`${ITEM_STAGE_ARG}\` set to one of: ${names}. ${skip}`
  );
}

/** The template's own spelling of a stage name, or undefined when it has none. */
export function stageNamed(stages: readonly string[], name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined;
  const want = lineOf(name, STAGE_NAME_MAX * 4).toLowerCase();
  return want === '' ? undefined : stages.find((s) => s.toLowerCase() === want);
}

export type TemplateProblem =
  | 'no-name'
  | 'name-taken'
  | 'name-too-long'
  | 'too-few-stages'
  | 'too-many-stages'
  | 'empty-stage'
  | 'stage-too-long'
  | 'repeated-stage';

/** What is wrong with a template a person is editing, or null. */
export function templateProblem(t: StageTemplate, others: readonly StageTemplate[] = []): TemplateProblem | null {
  const name = lineOf(t.name, TEMPLATE_NAME_MAX * 4);
  if (name === '') return 'no-name';
  if (name.length > TEMPLATE_NAME_MAX) return 'name-too-long';
  if (others.some((o) => o.id !== t.id && o.name.toLowerCase() === name.toLowerCase())) return 'name-taken';
  if (t.stages.length < STAGES_MIN) return 'too-few-stages';
  if (t.stages.length > STAGES_MAX) return 'too-many-stages';
  const seen = new Set<string>();
  for (const raw of t.stages) {
    const s = lineOf(raw, STAGE_NAME_MAX * 4);
    if (s === '') return 'empty-stage';
    if (s.length > STAGE_NAME_MAX) return 'stage-too-long';
    if (seen.has(s.toLowerCase())) return 'repeated-stage';
    seen.add(s.toLowerCase());
  }
  return null;
}

/** One template out of anything, or undefined when it is not a usable one. */
export function stageTemplateOf(raw: unknown): StageTemplate | undefined {
  const r = recordOf(raw);
  if (!r || typeof r.id !== 'string' || typeof r.name !== 'string' || !Array.isArray(r.stages)) return undefined;
  const id = lineOf(r.id, 100);
  if (id === '' || !r.stages.every((s): s is string => typeof s === 'string')) return undefined;
  const t: StageTemplate = { id, name: lineOf(r.name, 400), stages: r.stages.map((s) => lineOf(s, 400)) };
  return templateProblem(t) === null ? t : undefined;
}

/** A list of templates: ragged entries and repeated ids or names dropped. */
export function stageTemplatesOf(raw: unknown): StageTemplate[] {
  if (!Array.isArray(raw)) return [];
  const out: StageTemplate[] = [];
  for (const entry of raw as unknown[]) {
    const t = stageTemplateOf(entry);
    if (!t || out.some((o) => o.id === t.id) || templateProblem(t, out) !== null) continue;
    out.push(t);
    if (out.length >= TEMPLATES_MAX) break;
  }
  return out;
}

/** The built-in templates back as shipped; the user's own ones are kept. */
export function resetStageTemplates(held: readonly StageTemplate[]): StageTemplate[] {
  const own = held.filter((t) => !BUILT_IN_STAGE_TEMPLATES.some((b) => b.id === t.id));
  // no room for the three: nothing is changed, because one of the user's would go
  if (own.length + BUILT_IN_STAGE_TEMPLATES.length > TEMPLATES_MAX) return stageTemplatesOf(held);
  // a built-in's shipped name wins over a template of the user's that took it
  const taken = new Set([...BUILT_IN_STAGE_TEMPLATES, ...own].map((t) => t.name.toLowerCase()));
  return stageTemplatesOf([...BUILT_IN_STAGE_TEMPLATES, ...own.map((t) => freeName(t, taken))]);
}

/** The template under a name no other has, when a built-in one needs its name back. */
function freeName(t: StageTemplate, taken: Set<string>): StageTemplate {
  if (!BUILT_IN_STAGE_TEMPLATES.some((b) => b.name.toLowerCase() === t.name.toLowerCase())) return t;
  for (let n = 1; ; n++) {
    const tail = n === 1 ? ' (own)' : ` (own ${n})`;
    const name = `${clipCodeUnits(t.name, TEMPLATE_NAME_MAX - tail.length)}${tail}`;
    if (taken.has(name.toLowerCase())) continue;
    taken.add(name.toLowerCase());
    return { ...t, name };
  }
}

// ── settings ────────────────────────────────────────────────────────────────

/** A model and an effort by the names the pickers use. '' = the install's default. */
export interface ModelChoice {
  model: string;
  effort: string;
  /**
   * The AI they belong to (issue 2344), by its id; absent = Claude Code. Only a
   * worker session can be on another one, so `pm` never has it. A project's rules
   * name it in words, and a name nobody knows here is KEPT: the start is refused
   * then, and never goes to another AI unasked.
   */
  ai?: string;
}

/** What happens to an item's branch once its work is good. */
export const MERGE_POLICIES = ['merge-on-green', 'open-pr', 'leave-branch'] as const;
export type MergePolicy = (typeof MERGE_POLICIES)[number];

/** Who checks an item: a fresh worker session, or the one that did it. */
export const QA_MODES = ['reviewer', 'self'] as const;
export type QaMode = (typeof QA_MODES)[number];
export interface QaSettings {
  mode: QaMode;
  /** fix-and-review rounds before the item is given up on */
  maxRounds: number;
}

/** What becomes of an item's worker sessions and their worktree once it has ended. */
export const AFTER_ENDING = ['close-remove', 'close-keep', 'keep'] as const;
export type AfterEnding = (typeof AFTER_ENDING)[number];

export const BOARD_LAYOUTS = ['list', 'columns'] as const;
export type BoardLayout = (typeof BOARD_LAYOUTS)[number];

/** `same`: whatever mode the PM session is in. A worker never gets a looser one than the PM. */
export type WorkerMode = 'same' | AutonomyMode;

export interface SlowDown {
  on: boolean;
  /** start nothing new from this much of the weekly limit on */
  percent: number;
}

/** Settings > PM sessions, without the two texts (they are files: `PmText`). */
export interface PmSettings {
  stageTemplates: StageTemplate[];
  /** the id of the one every project is on that names no other in its rules (issue 2248); always one of the list */
  defaultTemplate: string;
  /** worker sessions one PM session may have running at once */
  atOnce: number;
  /** what a new PM session runs on */
  pm: ModelChoice;
  /** what a worker session runs on unless the PM picks otherwise */
  worker: ModelChoice;
  /** the cheaper choice the PM may pick for routine items */
  light: ModelChoice;
  mergePolicy: MergePolicy;
  qa: QaSettings;
  workerMode: WorkerMode;
  slowDown: SlowDown;
  boardLayout: BoardLayout;
  whenDone: AfterEnding;
  whenFailed: AfterEnding;
  /** a finished worker session's process ends after a quiet while, and it is woken when it is needed (issue 2377) */
  sleepFinished: boolean;
}
export type PmSettingsKey = keyof PmSettings;

export const AT_ONCE_MIN = 1;
export const AT_ONCE_MAX = 20;
export const QA_ROUNDS_MAX = 10;
export const SLOW_DOWN_MIN = 50;
export const SLOW_DOWN_MAX = 99;
const MODEL_NAME_MAX = 80;
/** An AI's id or its name, at most. */
export const AI_NAME_MAX = 80;

export const PM_SETTINGS_DEFAULTS: PmSettings = {
  stageTemplates: BUILT_IN_STAGE_TEMPLATES.map((t) => ({ ...t, stages: [...t.stages] })),
  defaultTemplate: 'code',
  atOnce: 5,
  pm: { model: 'opus', effort: 'high' },
  worker: { model: 'opus', effort: 'high' },
  light: { model: 'sonnet', effort: 'medium' },
  mergePolicy: 'merge-on-green',
  qa: { mode: 'reviewer', maxRounds: 3 },
  workerMode: 'same',
  slowDown: { on: true, percent: 90 },
  boardLayout: 'list',
  whenDone: 'close-remove',
  whenFailed: 'keep',
  sleepFinished: true,
};

export const PM_SETTINGS_KEYS = Object.keys(PM_SETTINGS_DEFAULTS) as PmSettingsKey[];

export function pmDefaults(): PmSettings {
  return JSON.parse(JSON.stringify(PM_SETTINGS_DEFAULTS)) as PmSettings;
}

/** One reader per setting: the value, or undefined when it is not a usable one. */
const READ: { [K in PmSettingsKey]: (v: unknown, base: PmSettings[K]) => PmSettings[K] | undefined } = {
  stageTemplates: (v) => {
    const list = stageTemplatesOf(v);
    return list.length > 0 ? list : undefined;
  },
  // whether there is one with this id is for `withDefaultTemplate`: that takes the list
  defaultTemplate: (v) => (typeof v === 'string' && v !== '' ? v : undefined),
  atOnce: (v) => atOnceOf(v),
  pm: modelChoiceOf,
  worker: workerChoiceOf,
  light: workerChoiceOf,
  mergePolicy: (v) => oneOf(MERGE_POLICIES, v),
  qa: qaOf,
  workerMode: (v) => (v === 'same' || isAutonomyMode(v) ? v : undefined),
  slowDown: (v, base) => {
    const r = recordOf(v);
    if (!r) return undefined;
    return {
      on: typeof r.on === 'boolean' ? r.on : base.on,
      percent: clampInt(r.percent, SLOW_DOWN_MIN, SLOW_DOWN_MAX) ?? base.percent,
    };
  },
  boardLayout: (v) => oneOf(BOARD_LAYOUTS, v),
  whenDone: (v) => oneOf(AFTER_ENDING, v),
  whenFailed: (v) => oneOf(AFTER_ENDING, v),
  sleepFinished: (v) => (typeof v === 'boolean' ? v : undefined),
};

/** Settings out of anything: each one that cannot be read keeps what `base` holds. */
export function pmSettingsOf(raw: unknown, base: PmSettings = PM_SETTINGS_DEFAULTS): PmSettings {
  const r = recordOf(raw) ?? {};
  const out = JSON.parse(JSON.stringify(base)) as PmSettings;
  for (const key of PM_SETTINGS_KEYS) if (r[key] !== undefined) readInto(out, key, r[key]);
  // from before there was a default to name: it was the first of the list
  if (r.stageTemplates !== undefined && r.defaultTemplate === undefined) out.defaultTemplate = out.stageTemplates[0].id;
  return withDefaultTemplate(out);
}

/** The template a project is on that names no other. */
export function defaultTemplateOf(settings: Pick<PmSettings, 'stageTemplates' | 'defaultTemplate'>): StageTemplate {
  return settings.stageTemplates.find((t) => t.id === settings.defaultTemplate) ?? settings.stageTemplates[0];
}

/** The default names a template of the list; when that one is gone, the first takes its place. */
function withDefaultTemplate(s: PmSettings): PmSettings {
  s.defaultTemplate = defaultTemplateOf(s).id;
  return s;
}

function readInto<K extends PmSettingsKey>(out: PmSettings, key: K, raw: unknown): boolean {
  const v = READ[key](raw, out[key]);
  if (v === undefined) return false;
  out[key] = v;
  return true;
}

/** The parts of the settings that are made of parts, and what each part must be. */
const PARTS: Partial<Record<PmSettingsKey, Record<string, (v: unknown) => boolean>>> = {
  pm: { model: isText, effort: isText },
  worker: { model: isText, effort: isText, ai: isText },
  light: { model: isText, effort: isText, ai: isText },
  qa: { mode: (v) => oneOf(QA_MODES, v) !== undefined, maxRounds: Number.isFinite },
  slowDown: { on: (v) => typeof v === 'boolean', percent: Number.isFinite },
};

/** Is every part of this value one that can be used? What is left out keeps what it had. */
function wholeValue(key: PmSettingsKey, v: unknown): boolean {
  if (key === 'stageTemplates') return Array.isArray(v) && stageTemplatesOf(v).length === v.length;
  const parts = PARTS[key];
  if (!parts) return true;
  const r = recordOf(v);
  return !!r && Object.entries(parts).every(([part, usable]) => r[part] === undefined || usable(r[part]));
}

/**
 * A person's change, one setting at a time. A setting that is not usable is
 * REFUSED and named, and keeps what it had; a list of templates is taken whole
 * or not at all, so a template being edited is never quietly dropped.
 */
export function changePmSettings(
  held: PmSettings,
  patch: unknown
): { settings: PmSettings; refused: PmSettingsKey[] } {
  const settings = pmSettingsOf({}, held);
  const refused: PmSettingsKey[] = [];
  const r = recordOf(patch) ?? {};
  for (const key of PM_SETTINGS_KEYS) {
    const v = r[key];
    if (v === undefined) continue;
    if (!wholeValue(key, v) || !readInto(settings, key, v)) refused.push(key);
  }
  if (!refused.includes('defaultTemplate') && r.defaultTemplate !== undefined && defaultTemplateOf(settings).id !== r.defaultTemplate) {
    settings.defaultTemplate = held.defaultTemplate;
    refused.push('defaultTemplate');
  }
  return { settings: withDefaultTemplate(settings), refused };
}

/** The named settings back to their defaults; all of them when none is named. */
export function resetPmSettings(held: PmSettings, keys?: readonly PmSettingsKey[]): PmSettings {
  const out = pmSettingsOf({}, held);
  const fresh = pmDefaults();
  const reset = <K extends PmSettingsKey>(key: K): void => {
    out[key] = fresh[key];
  };
  for (const key of keys ?? PM_SETTINGS_KEYS) {
    if (key === 'stageTemplates') out.stageTemplates = resetStageTemplates(held.stageTemplates);
    else reset(key);
  }
  return withDefaultTemplate(out);
}

export function atOnceOf(v: unknown): number | undefined {
  return clampInt(v, AT_ONCE_MIN, AT_ONCE_MAX);
}

// ── the playbook and the worker brief ───────────────────────────────────────

/** The two texts, each a Markdown file on disk that can be edited outside the app. */
export const PM_TEXTS = ['playbook', 'workerBrief'] as const;
export type PmTextKey = (typeof PM_TEXTS)[number];
export function isPmTextKey(v: unknown): v is PmTextKey {
  return typeof v === 'string' && (PM_TEXTS as readonly string[]).includes(v);
}
/** The longest text a session is handed. */
export const PM_TEXT_MAX = 60_000;

export interface PmText {
  key: PmTextKey;
  /** the file, for "open in editor" */
  path: string;
  text: string;
  /** it says exactly what this version of the app ships */
  builtIn: boolean;
  /**
   * `text` is not all of what is in the file, so the file must not be written
   * from it: it could not be read (`text` is then the shipped one), or it is
   * over `PM_TEXT_MAX` (`text` is then its start).
   */
  problem?: 'unreadable' | 'too-long';
}

/** Two texts that differ only in line endings, or at the very end, are one text. */
export function samePmText(a: string, b: string): boolean {
  return plainPmText(a) === plainPmText(b);
}

/** A text without what an editor adds by itself: a byte order mark, its line endings, a last newline. */
export function plainPmText(text: string): string {
  return normalizeNewlines(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).trimEnd();
}

/** `pm:setText` / `pm:resetText`: what the file says now, and whether the change got there. */
export interface PmTextSave {
  saved: boolean;
  /** not written, because the file no longer says what the caller had been shown */
  changed?: true;
  text: PmText;
}

/** Where `pm:openText` shows a file: the user's editor, or its folder. */
export type PmTextOpenIn = 'editor' | 'folder';
export type PmTextOpened = 'opened' | 'no-editor' | 'no-file';

/** `pm:setSettings`: what is held now, and which of the changes were not usable. */
export interface PmSettingsSave {
  settings: PmSettings;
  refused: PmSettingsKey[];
}

// ── the job record ──────────────────────────────────────────────────────────

/**
 * What a job decides for itself instead of taking from Settings. Absent = the
 * setting, read each time it is needed, so changing a setting reaches a
 * running job that did not choose.
 */
export type JobOverrides = Partial<
  Pick<PmSettings, 'mergePolicy' | 'qa' | 'workerMode' | 'whenDone' | 'whenFailed' | 'worker' | 'light'>
> & {
  /**
   * The AI the project's rules named when the job began (issue 2344), by its id, for
   * the worker default and the light option both. Kept also when Settings had the
   * same one then: Settings can change under a job, and this does not.
   */
  workerAi?: string;
};
const OVERRIDE_KEYS = ['mergePolicy', 'qa', 'workerMode', 'whenDone', 'whenFailed', 'worker', 'light'] as const;

export function jobOverridesOf(raw: unknown): JobOverrides {
  const r = recordOf(raw);
  const out: JobOverrides = {};
  if (!r) return out;
  const read = <K extends (typeof OVERRIDE_KEYS)[number]>(key: K): void => {
    if (r[key] === undefined) return;
    const v = READ[key](r[key], PM_SETTINGS_DEFAULTS[key]);
    if (v !== undefined) (out as PmSettings)[key] = v;
  };
  for (const key of OVERRIDE_KEYS) read(key);
  const ai = typeof r.workerAi === 'string' ? lineOf(r.workerAi, AI_NAME_MAX) : '';
  if (ai !== '') out.workerAi = ai;
  return out;
}

export const isJobOverride = (key: string): key is keyof JobOverrides => (OVERRIDE_KEYS as readonly string[]).includes(key);

/** The choices a person made for a job that cannot be used, by name; `[]` = all of them can. */
export function unusableOverrides(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  const r = recordOf(raw);
  if (!r) return ['overrides'];
  const taken = jobOverridesOf(r);
  return OVERRIDE_KEYS.filter((k) => r[k] !== undefined && (taken[k] === undefined || !wholeValue(k, r[k])));
}

/** One arrival at a stage. The newest is where the item stands now. */
export interface StageStep {
  stage: string;
  /** ISO time */
  at: string;
}

/** A worker session that was started for an item. */
export interface ItemSession {
  /** its card: a card id outlives its process, and the card may be gone */
  cardId: string;
  name: string;
  at: string;
  purpose: WorkerPurpose;
  /** the AI it is on, by id (issue 2344); absent = Claude Code, as in every record from before */
  ai?: string;
  /**
   * The user, not the PM session, was the last to message it, since this ISO
   * time. The PM session leaves it alone until it reports; gone again once the
   * PM session messages it or it has reported.
   */
  youAt?: string;
  /** where it was started: a fresh one carries on there, with what is there */
  folder?: string;
  /** the branch switchboard built a worktree for: another PM of the project keeps off it (issue 2352) */
  branch?: string;
  /**
   * Switchboard built the worktree at `folder` for this start. Only such a
   * worktree is ever removed with nobody watching: any other is somebody's own.
   */
  built?: true;
  /**
   * Its start command made a worktree of its own (issue 2194). Switchboard does not
   * know where, so there is no `folder`; and it never removes that worktree.
   */
  ownTree?: true;
  /**
   * It was asked to save its work and stop (Stop). Its next report is about
   * that, so it is no try at the item. Gone once it has reported, or its PM
   * session has sent it on.
   */
  wrapUp?: true;
  /**
   * It asked the user something, and no person has answered. A quit, a lost
   * window and a deadline refuse a question too, and then its status says
   * nothing of it any more; nor does it after a relaunch.
   */
  asking?: true;
  /**
   * It could not finish the item: it said so, or its process ended without a
   * report. Kept here because the card may be closed: an item gets one fresh
   * worker session after the first, and this is what is counted.
   */
  failed?: 'reported' | 'died';
  /** it has reported, whatever it said: it had its go at the item */
  tried?: true;
  /** the user closed it before it had reported (issue 2223): no other one takes its place unasked */
  closed?: true;
  /**
   * A turn of it began and was not seen to end (issue 2148). Written as it
   * happens, so a crash leaves it as a quit does: still there when the app
   * opens, it says that this turn was cut off.
   */
  working?: true;
}

/** A start of a worker session that is under way, until its card is tied to the item (issue 2148). */
export interface ItemStart {
  at: string;
  name: string;
  purpose: WorkerPurpose;
  folder?: string;
  /** a worktree is being built for this branch */
  branch?: string;
}

/**
 * Why a worker session of an ended item is still open.
 *
 * NOT YET: it is asked again when the session goes quiet. THE USER'S: the
 * session is theirs to close, and it is never asked again.
 */
export const NOT_CLOSED_YET = ['working', 'unreported', 'waiting', 'background', 'unsure'] as const;
export const NOT_CLOSED_USER = ['pinned', 'yours', 'draft'] as const;
/** Why its worktree stayed although the setting is to remove it. */
export const WORKTREE_STAYED = [
  'dirty',
  /** a file of it is open in the app with changes that are not saved */
  'unsaved',
  'in-use',
  /** switchboard did not build it for this job: it is somebody's own */
  'not-made',
  'not-offered',
  'no-branch',
  'no-session',
  'unreadable',
  /** somebody locked it in git */
  'locked',
  /** refused, and a link in it could not be put back */
  'links-out',
  /** git has dropped it, but its folder could not be deleted */
  'folder-left',
  'refused',
  'still-open',
  'failed',
] as const;
export type SessionLeft = (typeof NOT_CLOSED_YET)[number] | (typeof NOT_CLOSED_USER)[number];
export type WorktreeLeft = (typeof WORKTREE_STAYED)[number];

/** One thing the setting said to close or remove, and that is still there. */
export type ItemLeft = { cardId: string; name: string } & (
  | { what: 'session'; why: SessionLeft }
  /** `cardId` is the session that worked in it, closed by now */
  | { what: 'worktree'; why: WorktreeLeft; folder: string }
);

/**
 * What happens to an ended item's worker sessions and worktree (issue 2147).
 * Absent: nothing was to be closed.
 *
 *  * `finish`: the finish command is running. NOTHING is closed before it is over.
 *  * `stuck`: it did not go through. The item says so, and nothing is
 *    closed until the PM session clears that, which it cannot before the user
 *    has written to it (`userWrote`).
 *  * `close`: being closed, or waiting until it can be.
 *  * `over`: no more will be closed.
 */
export const AFTER_STEPS = ['finish', 'stuck', 'close', 'over'] as const;
export interface ItemAfter {
  step: (typeof AFTER_STEPS)[number];
  /** the setting as it stood when the item ended */
  rule: AfterEnding;
  left: ItemLeft[];
  /** `stuck`: the user has written to the PM session since (issue 2172) */
  userWrote?: true;
}

/** The reason beside an item that ended because the user closed its worker session (issue 2223). */
export const YOU_CLOSED_IT = 'you closed its session';

export interface ItemEnding {
  kind: ItemEndingKind;
  /** always there for Failed and Cancelled */
  reason?: string;
  at: string;
}

export interface JobItem {
  /** the PM's own handle for it: a ticket number, or a short name */
  id: string;
  /**
   * The id it was given, when it came to this board from another one that had an
   * item of the same id (issue 2260). The project's commands go on with it.
   */
  was?: string;
  title: string;
  /** an http(s) address */
  link?: string;
  stage: string;
  /** every arrival, oldest first; going back to an earlier stage adds one */
  history: StageStep[];
  /** oldest first; `workerOf` is the one that has it now */
  sessions: ItemSession[];
  /** the pull request's http(s) address */
  pr?: string;
  /** the branch its work started from, and the one it goes back to (issue 2355); absent on an item from before that */
  from?: ItemFrom;
  /** the user's move, by the PM's word or switchboard's own. What it is called on screen: `markOf` */
  needsYou?: { reason: string; at: string };
  starting?: ItemStart;
  ending?: ItemEnding;
  after?: ItemAfter;
}

/** How switchboard's own line on an item begins when the item's folder is not there. */
export const FOLDER_GONE = 'The folder it needs is gone: ';
/** ...and in front of what a session said when the finish command stopped there; its own words are clipped to fit with it. */
export const FINISH_STOPPED = 'The finish command stopped: ';
/** what 0.9.1 and before wrote there, and what is in saved jobs */
const FINISH_STOPPED_ONCE = 'The finish command needs you: ';

/** By its first sentence: the job's command may be another one since, and an older version said the rest differently. */
export function saysNoCommand(item: Pick<JobItem, 'needsYou'>): boolean {
  return /^Claude has no command \/\S+ in this project, so nothing was sent to the worker session\./.test(item.needsYou?.reason ?? '');
}

/**
 * What the record alone says is the user's move (issue 2341). `stuck`: something
 * broke and the work does not go on by itself: a finish command that did not get
 * through, a folder that is gone, a start command that does not exist. Those last
 * two are told by switchboard's own words, which is how a record from before says
 * it too. `waiting`: whatever else the PM wrote in `needs_you`.
 */
export function markOf(item: JobItem): { tone: 'stuck' | 'waiting'; reason: string } | undefined {
  const step = item.after?.step;
  if (!item.needsYou || (item.ending && step !== 'stuck' && step !== 'finish')) return undefined;
  const said = item.needsYou.reason;
  const reason = said.startsWith(FINISH_STOPPED_ONCE) ? FINISH_STOPPED + said.slice(FINISH_STOPPED_ONCE.length) : said;
  return { tone: step === 'stuck' || reason.startsWith(FOLDER_GONE) || saysNoCommand(item) ? 'stuck' : 'waiting', reason };
}

/** What an item is called in the project's own commands. */
export const commandIdOf = (item: Pick<JobItem, 'id' | 'was'>): string => item.was ?? item.id;

export const JOB_STATES = ['running', 'paused', 'finished'] as const;
export type JobState = (typeof JOB_STATES)[number];

/** The job's start command (issue 2145), as it stood when the job started. */
export interface JobStart {
  /** what each worker session's first message is, with the item's id for `{item}` */
  command: string;
  /** it makes its own branch and worktree: worker sessions start in the project's main folder */
  ownBranch?: true;
}

/** Who or what paused a job. `stop` also asked its worker sessions to wrap up. */
export const PAUSE_REASONS = ['user', 'stop', 'week'] as const;
export interface JobPause {
  why: (typeof PAUSE_REASONS)[number];
  at: string;
  /** `week`: how much of the weekly limit was used, in percent */
  percent?: number;
  /** `week`: when it resets, and the job resumes by itself */
  resetsAt?: string;
  /** `week`: the AI whose week it is, by id (issue 2345); absent = Claude's, as in every record from before */
  ai?: string;
  /** `week`: the weeks of other AIs that hold the work up as well; the work goes on when none does */
  also?: WeekHeld[];
  /**
   * The user paused every PM of the project at once (issue 2353). Absent on a
   * pause of theirs: they gave it to this PM alone, and Resume all leaves it.
   */
  all?: true;
}

/** One AI's week that holds the work of a PM up. */
export type WeekHeld = Pick<JobPause, 'ai' | 'percent' | 'resetsAt'>;

/** Every week a pause is for, with the AI's id; none for a pause of the user's. */
export function pausedWeeks(p: JobPause | undefined): (WeekHeld & { ai: string })[] {
  if (p?.why !== 'week') return [];
  return [p, ...(p.also ?? [])].map((w) => ({
    ai: w.ai ?? CLAUDE_AI_ID,
    ...(w.percent !== undefined ? { percent: w.percent } : {}),
    ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt } : {}),
  }));
}

/** The user paused this PM by itself: nothing that is said to all PMs of its project ends that. */
export const pausedAlone = (p: JobPause | undefined): boolean => p !== undefined && p.why !== 'week' && p.all !== true;

/**
 * The final report of a finished job. `wrap-up`: the wrap-up command is
 * running, and the report waits for it. `owed`: the PM session has not been
 * asked for it. `asked`: it has. `written`: the turn after that has ended.
 */
export const REPORT_STEPS = ['wrap-up', 'owed', 'asked', 'written'] as const;
export type ReportStep = (typeof REPORT_STEPS)[number];

export const JOB_ASKERS = ['user', 'operator'] as const;
export type JobAsker = (typeof JOB_ASKERS)[number];

export type UnreadCommands = Partial<Record<'start' | 'finish' | 'wrapUp', string>>;

export interface Job {
  id: string;
  /**
   * Its number on the PM's board, counted up and never used twice (issue
   * 2254): what the PM calls it by, since several can be open. Absent on a job
   * from before that, until a second one opens beside it.
   */
  no?: number;
  /** who asked for it; absent = the user. `operator` is for E45 step 16 */
  by?: JobAsker;
  /** what they said about this job only ("wait for me on this one"), in one line */
  instruction?: string;
  /** what was asked for, in the words it was asked in */
  text: string;
  /** the folder the PM session works in */
  folder: string;
  project?: { id: string; name: string };
  /** a COPY taken when the job started: editing the template later moves nothing */
  template: StageTemplate;
  atOnce: number;
  overrides: JobOverrides;
  /** absent = worker sessions follow the worker brief */
  start?: JobStart;
  /** the project's finish command as it was when the job started; '' = there is one and it cannot be read any more */
  finish?: string;
  /** the same for its wrap-up command */
  wrapUp?: string;
  /**
   * What is stored for each command that cannot be read any more, as text: the
   * user sees it in the job's form, and says what is to be there (issue 2194).
   */
  unread?: UnreadCommands;
  /** no CI was found in the repository when the job started */
  noCi?: true;
  state: JobState;
  /** there exactly while `state` is `paused` */
  paused?: JobPause;
  /** the user resumed it past the weekly threshold of Claude, until this reset */
  weekOk?: string;
  /** the same for the week of another AI, by its id (issue 2345): each is resumed past by itself */
  weekOks?: Record<string, string>;
  /** only on a finished job, until its report is history */
  report?: ReportStep;
  /** what the message that asks for the report has to say about the wrap-up command, until it has gone */
  reportNote?: string;
  /** a turn of the PM session began and was not seen to end: `ItemSession.working`, for the PM session itself */
  turn?: true;
  /**
   * What the PM session still goes by: the user has changed the job since (issue
   * 2194), and it has not been told. Kept with the job, because it may not be
   * running to hear it before the app is closed. Gone once it has been told.
   */
  editedFrom?: JobSettings;
  startedAt: string;
  finishedAt?: string;
  items: JobItem[];
}

/** The part of a job that the user can change while it runs (issue 2194). */
export type JobSettings = Pick<Job, 'atOnce' | 'overrides' | 'start' | 'finish' | 'wrapUp' | 'unread'>;

export function jobSettings(job: JobSettings): JobSettings {
  const { atOnce, overrides, start, finish, wrapUp, unread } = job;
  return {
    atOnce,
    overrides,
    ...(start === undefined ? {} : { start }),
    ...(finish === undefined ? {} : { finish }),
    ...(wrapUp === undefined ? {} : { wrapUp }),
    ...(unread === undefined ? {} : { unread }),
  };
}

/**
 * A PM's jobs. `past` is oldest first.
 *
 * SEVERAL CAN BE OPEN (issue 2254). `job` is the first of them, as it always
 * was, and `also` has the others, in the order they came. Read them with
 * `currentJobs` and write them with `withJobs`: a record from before that has
 * no `also`, and one with nothing beside `job` is written as it was then.
 */
export interface PmRecord {
  /** the PM's card */
  cardId: string;
  job?: Job;
  also?: Job[];
  past: Job[];
  /** worker sessions this PM may have at once, set on its board; absent = as Settings says */
  atOnce?: number;
  /**
   * Its conversation with Claude began with a PM's words in its system prompt; absent =
   * it has to be told (`pmCatchUp`). Says nothing of its conversation with another AI: that
   * one is given the words that are missing by its engine (`acp-brief.ts`).
   */
  standing?: true;
  /**
   * The user moved it back to an AI it was on before (issue 2345): what this
   * conversation last knew of the board is old. The name of the AI it was on
   * meanwhile; gone once it has read the board.
   */
  back?: string;
  /**
   * The user made it a plain session (issue 2352), and what it was told as a PM is
   * still in its conversation: it is told beside their next message. Its jobs stay
   * here, for when it is made a PM again.
   */
  plain?: true;
  /**
   * Made a PM once more after that, on another AI than Claude (issue 2345): its engine sees
   * that this conversation has been given a PM's words, and gives them no second time. It
   * is told that they hold again. Gone once it has read the playbook.
   */
  again?: true;
  /**
   * The branch of its own it was last told it works on (issue 2355), which is how a
   * branch that was switched under it is noticed; absent = none, as in the main folder.
   */
  branch?: string;
}

type HasJobs = Pick<PmRecord, 'job' | 'also'>;

/** The jobs on the board, oldest first: the open ones, and one that has finished and made no room yet. */
export function currentJobs(r: HasJobs | undefined): Job[] {
  return r?.job ? [r.job, ...(r.also ?? [])] : [];
}

/** ...the ones that are not over. A paused one is not. */
export function openJobs(r: HasJobs | undefined): Job[] {
  return currentJobs(r).filter((j) => j.state !== 'finished');
}

/**
 * The AIs in use on a PM's board, its own first (issue 2345): that one, and those its open
 * worker sessions run on. Their weekly limits are the ones that pause its work.
 *
 * A worker session is open until it has reported. One that is not running counts too, or a
 * relaunch would end a pause by itself; one that died or was closed does not, unless
 * somebody has started it again. `card`: undefined when it is gone.
 */
export function aisInUse(
  r: HasJobs | undefined,
  own: string,
  card: (cardId: string) => { ai: string; reported: boolean; running: boolean } | undefined
): string[] {
  const ais = new Set([own]);
  for (const s of openJobs(r).flatMap((j) => j.items.filter((i) => !i.ending).flatMap((i) => i.sessions))) {
    const c = card(s.cardId);
    if (c && !c.reported && (c.running || (!s.failed && !s.closed))) ais.add(c.ai);
  }
  return [...ais];
}

/** Is one of the project's own commands under way for a job on the board: an item's finish command, or the job's wrap-up? */
export function commandsRun(r: HasJobs | undefined): boolean {
  return currentJobs(r).some((j) => j.report === 'wrap-up' || j.items.some((i) => i.after?.step === 'finish'));
}

/** Every job of the record, the past ones first. */
export function allJobs(r: Pick<PmRecord, 'job' | 'also' | 'past'> | undefined): Job[] {
  return r ? [...r.past, ...currentJobs(r)] : [];
}

/** The record with these on its board. */
export function withJobs(r: PmRecord, jobs: readonly Job[]): PmRecord {
  const next = { ...r };
  delete next.job;
  delete next.also;
  const [job, ...also] = jobs;
  return { ...next, ...(job ? { job } : {}), ...(also.length > 0 ? { also } : {}) };
}

/** The number the next job gets. */
export function nextJobNo(r: Pick<PmRecord, 'job' | 'also' | 'past'>): number {
  return Math.max(0, ...allJobs(r).map((j) => j.no ?? 0)) + 1;
}

/**
 * How many worker sessions the project may have at once. One number for all its
 * jobs. A job from before it was the project's has its own, and that is the
 * number its board showed.
 */
export function projectAtOnce(r: PmRecord | undefined, settings: Pick<PmSettings, 'atOnce'>): number {
  if (r?.atOnce !== undefined) return r.atOnce;
  const old = openJobs(r).filter((j) => j.no === undefined).at(-1);
  return old?.atOnce ?? settings.atOnce;
}

/** `pm:changed`: a card's PM role or its record moved. No `record` = not a PM session (any more). */
export interface PmChange {
  cardId: string;
  record?: PmRecord;
  /** a PM started and would not take its first message: the user's words, to send again */
  notSent?: string;
}

export const JOB_TEXT_MAX = 20_000;
/** Finished jobs a project keeps. */
export const PAST_JOBS_MAX = 200;
/** What is read back of them: those, and what the move at launch can put beside them (`PmSessions.makeRoom`). */
export const PAST_JOBS_READ_MAX = PAST_JOBS_MAX + 100;
export const ITEM_HISTORY_MAX = 100;
export const ITEM_SESSIONS_MAX = 20;
/** Worker sessions an item gets before it can end as Failed: the first, and one retry. */
export const WORKER_TRIES = 2;

/** Is a job under way on this record? A paused one is. */
export function jobRunning(r: PmRecord | undefined): boolean {
  return openJobs(r).length > 0;
}

/** The worker session that has the item now: the last one started to work on it. */
export function workerOf(item: JobItem): ItemSession | undefined {
  return item.sessions.filter((s) => s.purpose === 'work').at(-1);
}

/**
 * The open item that ends as Cancelled when the user closes this worker session,
 * which has not reported (issue 2223): it is the last one to work on it, and no
 * other is on its way.
 */
export function itemThatEndsWith(job: Job | undefined, cardId: string): JobItem | undefined {
  return job?.items.find((i) => !i.ending && !i.starting && workerOf(i)?.cardId === cardId);
}

/**
 * Did a worker session of this item run with a start command that makes its own
 * worktree (issue 2194)? Asked of the session, not of the command the job has now.
 * One from before that was written down has no folder, in a job with such a command.
 */
export function ranInOwnTree(job: Pick<Job, 'start'>, item: Pick<JobItem, 'sessions'>): boolean {
  const own = job.start?.ownBranch === true;
  return item.sessions.some((s) => s.ownTree === true || (own && s.purpose === 'work' && !s.folder));
}

/** With a start command, that command's own workflow makes the pull request and merges it. */
export const BY_START_COMMAND = 'start-command';

/** What becomes of an item that ended this way. Cancelled is unfinished work too, so it goes by the Fails setting. */
export function ruleFor(policy: Pick<JobPolicy, 'whenDone' | 'whenFailed'>, ending: ItemEndingKind): AfterEnding {
  return ending === 'done' ? policy.whenDone : policy.whenFailed;
}

/** The settings as they stand for one job. */
export interface JobPolicy {
  mergePolicy: MergePolicy | typeof BY_START_COMMAND;
  /** the policy asked for a merge on green CI, and the repository has no CI: it waits for the user instead */
  mergeFellBack: boolean;
  qa: QaSettings;
  /** the start command's own workflow checks the work; `qa` applies only when the job chose it */
  qaByStartCommand: boolean;
  workerMode: WorkerMode;
  whenDone: AfterEnding;
  whenFailed: AfterEnding;
  worker: ModelChoice;
  light: ModelChoice;
  slowDown: SlowDown;
}

export function effectivePolicy(settings: PmSettings, job?: Pick<Job, 'overrides' | 'noCi' | 'start'>): JobPolicy {
  const o = job?.overrides ?? {};
  const byCommand = job?.start !== undefined;
  const asked = o.mergePolicy ?? settings.mergePolicy;
  const mergeFellBack = !byCommand && asked === 'merge-on-green' && job?.noCi === true;
  // the model and effort in Settings are of the AI in Settings, and say nothing of another one
  const ruled = (key: 'worker' | 'light'): ModelChoice => {
    const c = o[key] ?? settings[key];
    if (o.workerAi === undefined || (c.ai ?? CLAUDE_AI_ID) === o.workerAi) return { ...c };
    return o.workerAi === CLAUDE_AI_ID ? { ...PM_SETTINGS_DEFAULTS[key] } : { model: '', effort: '', ai: o.workerAi };
  };
  return {
    mergePolicy: byCommand ? BY_START_COMMAND : mergeFellBack ? 'open-pr' : asked,
    mergeFellBack,
    qa: { ...(o.qa ?? settings.qa) },
    qaByStartCommand: byCommand && o.qa === undefined,
    workerMode: o.workerMode ?? settings.workerMode,
    whenDone: o.whenDone ?? settings.whenDone,
    whenFailed: o.whenFailed ?? settings.whenFailed,
    worker: ruled('worker'),
    light: ruled('light'),
    slowDown: { ...settings.slowDown },
  };
}

/** One arrival, and which time it was at that stage. */
export interface TrailStep extends StageStep {
  round: number;
}

/**
 * Every arrival at a stage, oldest first, each with its round.
 *
 * WHAT A ROUND IS: round N is the Nth time the item arrives at that stage. So
 * Ingest, Plan, Implement, QA, Implement, QA, Code review ends in "Implement"
 * and "QA" at round 2, and "Code review" at round 1, which nobody is shown.
 * - An item cannot come to a stage again without having gone back, so a round
 *   above 1 always means that it did. A jump back over several stages raises
 *   only those it really comes to again.
 * - The number is always one that can be counted in the trail. Hence an item
 *   that goes back to a stage it had SKIPPED is there for the first time.
 * - The same stage set twice in a row is no arrival (`arrive` in job-record.ts
 *   records none), so a session that repeats itself makes no round.
 * - Who moved it does not matter: its worker session, a reviewer, the PM session.
 * - Only the newest `ITEM_HISTORY_MAX` arrivals are kept, and counted.
 */
export function stageTrail(item: Pick<JobItem, 'history'>): TrailStep[] {
  const seen = new Map<string, number>();
  return item.history.map((h) => {
    const round = (seen.get(h.stage) ?? 0) + 1;
    seen.set(h.stage, round);
    return { ...h, round };
  });
}

/** The round the item is in at the stage it stands at now; see `stageTrail`. */
export function roundOf(item: Pick<JobItem, 'history' | 'stage'>): number {
  return Math.max(1, item.history.filter((h) => h.stage === item.stage).length);
}

/** Has it ever come to a stage a second time? */
export function wentBack(item: Pick<JobItem, 'history'>): boolean {
  return new Set(item.history.map((h) => h.stage)).size < item.history.length;
}

// ── reading a record back ───────────────────────────────────────────────────

/** An http(s) address, or undefined: a link in the record is something the user clicks. */
export function webAddressOf(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (s === '' || s.length > ITEM_LINK_MAX || /\s/.test(s) || stripUnsafeControls(s) !== s) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? s : undefined;
  } catch {
    return undefined;
  }
}

const FOLDER_MAX = 1000;
/** more AIs than this are not on one board */
const WEEKS_MAX = 20;
const folderOf = (v: unknown): string => (typeof v === 'string' && v.length <= FOLDER_MAX ? v : '');

function leftOf(raw: unknown): ItemLeft | undefined {
  const r = recordOf(raw);
  if (!r || typeof r.cardId !== 'string' || r.cardId === '' || r.cardId.length > 200) return undefined;
  const who = { cardId: r.cardId, name: typeof r.name === 'string' ? lineOf(r.name, ITEM_TITLE_MAX) : '' };
  const session = oneOf([...NOT_CLOSED_YET, ...NOT_CLOSED_USER], r.why);
  if (r.what === 'session' && session) return { ...who, what: 'session', why: session };
  const tree = oneOf(WORKTREE_STAYED, r.why);
  return r.what === 'worktree' && tree ? { ...who, what: 'worktree', why: tree, folder: folderOf(r.folder) } : undefined;
}

function afterOf(raw: unknown): ItemAfter | undefined {
  const r = recordOf(raw);
  const step = oneOf(AFTER_STEPS, r?.step);
  const rule = oneOf(AFTER_ENDING, r?.rule);
  // unreadable is nothing to close: never a guess that ends in a removal
  if (!r || !step || !rule) return undefined;
  const left = (Array.isArray(r.left) ? (r.left as unknown[]) : []).flatMap((l) => leftOf(l) ?? []);
  return { step, rule, left, ...(r.userWrote === true ? { userWrote: true } : {}) };
}

const weekAiOf = (r: Record<string, unknown>): { ai?: string } => {
  const ai = typeof r.ai === 'string' ? lineOf(r.ai, 100) : '';
  return ai ? { ai } : {};
};

function weekHeldOf(raw: unknown): WeekHeld[] {
  const r = recordOf(raw);
  const percent = clampInt(r?.percent, 0, 100);
  // without either there is nothing that could end it
  if (!r || (percent === undefined && !isTime(r.resetsAt))) return [];
  return [{ ...weekAiOf(r), ...(percent !== undefined ? { percent } : {}), ...(isTime(r.resetsAt) ? { resetsAt: r.resetsAt } : {}) }];
}

function weekOksOf(raw: unknown): Record<string, string> | undefined {
  const kept = Object.entries(recordOf(raw) ?? {}).filter((e): e is [string, string] => e[0] !== '' && isTime(e[1]));
  return kept.length > 0 ? Object.fromEntries(kept.slice(0, WEEKS_MAX)) : undefined;
}

function pauseOf(raw: unknown, startedAt: string): JobPause {
  const r = recordOf(raw);
  const why = oneOf(PAUSE_REASONS, r?.why);
  // paused and nobody can say why: the user's own pause, which only they end
  if (!r || !why) return { why: 'user', at: startedAt };
  const percent = clampInt(r.percent, 0, 100);
  const also = why === 'week' && Array.isArray(r.also) ? (r.also as unknown[]).slice(0, WEEKS_MAX).flatMap(weekHeldOf) : [];
  return {
    why,
    at: isTime(r.at) ? r.at : startedAt,
    ...(percent !== undefined ? { percent } : {}),
    ...(isTime(r.resetsAt) ? { resetsAt: r.resetsAt } : {}),
    ...(why === 'week' ? weekAiOf(r) : {}),
    ...(also.length > 0 ? { also } : {}),
    ...(r.all === true && why !== 'week' ? { all: true as const } : {}),
  };
}

function startOf(raw: unknown): ItemStart | undefined {
  const s = recordOf(raw);
  if (!s || !isTime(s.at)) return undefined;
  const folder = folderOf(s.folder);
  const branch = typeof s.branch === 'string' ? lineOf(s.branch, 300) : '';
  return {
    at: s.at,
    name: typeof s.name === 'string' ? lineOf(s.name, ITEM_TITLE_MAX) : '',
    purpose: isWorkerPurpose(s.purpose) ? s.purpose : 'work',
    ...(folder ? { folder } : {}),
    ...(branch ? { branch } : {}),
  };
}

function itemOf(raw: unknown, stages: readonly string[]): JobItem | undefined {
  const r = recordOf(raw);
  if (!r || typeof r.id !== 'string' || typeof r.title !== 'string') return undefined;
  const id = lineOf(r.id, ITEM_ID_MAX);
  const title = lineOf(r.title, ITEM_TITLE_MAX);
  if (id === '' || title === '') return undefined;
  const history: StageStep[] = [];
  for (const h of Array.isArray(r.history) ? (r.history as unknown[]) : []) {
    const step = recordOf(h);
    const stage = stageNamed(stages, step?.stage);
    if (stage && isTime(step?.at)) history.push({ stage, at: step.at });
  }
  const stage = stageNamed(stages, r.stage) ?? history.at(-1)?.stage ?? stages[0];
  const sessions: ItemSession[] = [];
  for (const s of Array.isArray(r.sessions) ? (r.sessions as unknown[]) : []) {
    const e = recordOf(s);
    const branch = typeof e?.branch === 'string' ? lineOf(e.branch, 300) : '';
    if (!e || typeof e.cardId !== 'string' || e.cardId === '' || e.cardId.length > 200 || !isTime(e.at)) continue;
    sessions.push({
      cardId: e.cardId,
      name: typeof e.name === 'string' ? lineOf(e.name, ITEM_TITLE_MAX) : '',
      at: e.at,
      purpose: isWorkerPurpose(e.purpose) ? e.purpose : 'work',
      ...(workerAiOf(e.ai) ? { ai: workerAiOf(e.ai) } : {}),
      ...(isTime(e.youAt) ? { youAt: e.youAt } : {}),
      ...(folderOf(e.folder) ? { folder: folderOf(e.folder), ...(e.built === true ? { built: true as const } : {}) } : {}),
      ...(branch ? { branch } : {}),
      ...(e.ownTree === true && !folderOf(e.folder) ? { ownTree: true as const } : {}),
      ...(e.wrapUp === true ? { wrapUp: true as const } : {}),
      ...(e.asking === true ? { asking: true as const } : {}),
      ...(e.failed === 'reported' || e.failed === 'died' ? { failed: e.failed } : {}),
      ...(e.tried === true ? { tried: true as const } : {}),
      ...(e.closed === true ? { closed: true as const } : {}),
      ...(e.working === true ? { working: true as const } : {}),
    });
  }
  const link = webAddressOf(r.link);
  const pr = webAddressOf(r.pr);
  const needs = recordOf(r.needsYou);
  const needsReason = typeof needs?.reason === 'string' ? lineOf(needs.reason, ITEM_REASON_MAX) : '';
  const end = recordOf(r.ending);
  const endReason = typeof end?.reason === 'string' ? lineOf(end.reason, ITEM_REASON_MAX) : '';
  const ended = end && isItemEnding(end.kind) && isTime(end.at);
  const after = ended ? afterOf(r.after) : undefined;
  const starting = ended ? undefined : startOf(r.starting);
  const was = typeof r.was === 'string' ? lineOf(r.was, ITEM_ID_MAX) : '';
  const from = itemFromOf(r.from);
  return {
    id,
    ...(was ? { was } : {}),
    title,
    ...(link ? { link } : {}),
    stage,
    history: history.slice(-ITEM_HISTORY_MAX),
    sessions: sessions.slice(-ITEM_SESSIONS_MAX),
    ...(pr ? { pr } : {}),
    ...(from ? { from } : {}),
    ...(needs && needsReason && isTime(needs.at) ? { needsYou: { reason: needsReason, at: needs.at } } : {}),
    ...(starting ? { starting } : {}),
    ...(end && isItemEnding(end.kind) && isTime(end.at)
      ? { ending: { kind: end.kind, ...(endReason ? { reason: endReason } : {}), at: end.at } }
      : {}),
    ...(after ? { after } : {}),
  };
}

const UNREAD_MAX = 200;

function jobSettingsOf(r: Record<string, unknown>): JobSettings {
  const start = recordOf(r.start);
  const unread: UnreadCommands = {};
  const before = recordOf(r.unread);
  /** '' = there is one and it cannot be read; what is there instead is kept as text */
  const read = (of: keyof UnreadCommands, raw: unknown): string => {
    const said = typeof raw === 'string' ? lineOf(raw, 1000) : '';
    if (said !== '') return said;
    // read before, and saved again as ''
    const kept = before?.[of];
    unread[of] = lineOf(typeof kept === 'string' ? kept : typeof raw === 'string' ? raw : (JSON.stringify(raw) ?? ''), UNREAD_MAX);
    return '';
  };
  // unreadable is still a start command: dropped, the job would go on by the
  // merge policy in Settings, which the user never chose for it
  const command = start && read('start', start.command);
  // the same for these: one that cannot be read is not "none", which would close what it was to finish first
  const finish = r.finish === undefined ? undefined : read('finish', r.finish);
  const wrapUp = r.wrapUp === undefined ? undefined : read('wrapUp', r.wrapUp);
  return {
    atOnce: atOnceOf(r.atOnce) ?? PM_SETTINGS_DEFAULTS.atOnce,
    overrides: jobOverridesOf(r.overrides),
    ...(start && command !== undefined ? { start: { command, ...(start.ownBranch === true ? { ownBranch: true as const } : {}) } } : {}),
    ...(finish === undefined ? {} : { finish }),
    ...(wrapUp === undefined ? {} : { wrapUp }),
    ...(Object.keys(unread).length > 0 ? { unread } : {}),
  };
}

/** A job off disk, or undefined when it is not one. Ragged items are dropped, the job kept. */
export function jobOf(raw: unknown): Job | undefined {
  const r = recordOf(raw);
  if (!r || typeof r.id !== 'string' || !/^[\w-]{1,100}$/.test(r.id)) return undefined;
  if (typeof r.text !== 'string' || typeof r.folder !== 'string' || r.folder === '' || !isTime(r.startedAt)) return undefined;
  const template = stageTemplateOf(r.template);
  if (!template) return undefined;
  const items: JobItem[] = [];
  for (const i of Array.isArray(r.items) ? (r.items as unknown[]) : []) {
    const item = itemOf(i, template.stages);
    if (item && !items.some((x) => x.id.toLowerCase() === item.id.toLowerCase())) items.push(item);
    if (items.length >= JOB_ITEMS_MAX) break;
  }
  const p = recordOf(r.project);
  const editedFrom = recordOf(r.editedFrom);
  const weekOks = weekOksOf(r.weekOks);
  // a finished job none of whose items can be read is still finished: open and
  // empty, it could never be ended
  const ended = items.length > 0 ? items.every((i) => i.ending) : r.state === 'finished';
  // the state follows from the items; only `paused` is a fact of its own
  const state: JobState = ended ? 'finished' : r.state === 'paused' ? 'paused' : 'running';
  const report = state === 'finished' ? oneOf(REPORT_STEPS, r.report) : undefined;
  const instruction = typeof r.instruction === 'string' ? lineOf(r.instruction, JOB_INSTRUCTION_MAX) : '';
  const by = oneOf(JOB_ASKERS, r.by);
  return {
    id: r.id,
    ...(typeof r.no === 'number' && Number.isInteger(r.no) && r.no > 0 ? { no: r.no } : {}),
    ...(by ? { by } : {}),
    ...(instruction ? { instruction } : {}),
    text: clipCodeUnits(r.text, JOB_TEXT_MAX),
    folder: r.folder,
    ...(p && typeof p.id === 'string' && typeof p.name === 'string' ? { project: { id: p.id, name: lineOf(p.name, 200) } } : {}),
    template,
    ...jobSettingsOf(r),
    ...(r.noCi === true ? { noCi: true as const } : {}),
    state,
    ...(state === 'paused' ? { paused: pauseOf(r.paused, r.startedAt) } : {}),
    ...(isTime(r.weekOk) ? { weekOk: r.weekOk } : {}),
    ...(weekOks ? { weekOks } : {}),
    ...(report ? { report } : {}),
    ...(report && typeof r.reportNote === 'string' && r.reportNote ? { reportNote: lineOf(r.reportNote, 1000) } : {}),
    ...(state !== 'finished' && r.turn === true ? { turn: true as const } : {}),
    ...(editedFrom ? { editedFrom: jobSettingsOf(editedFrom) } : {}),
    startedAt: r.startedAt,
    ...(state === 'finished' ? { finishedAt: isTime(r.finishedAt) ? r.finishedAt : r.startedAt } : {}),
    items,
  };
}

/** The saved records of the cards that still exist, one per card; ragged ones dropped. */
export function pmRecordsOf(raw: unknown, cardExists: (cardId: string) => boolean): PmRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: PmRecord[] = [];
  for (const entry of raw as unknown[]) {
    const r = recordOf(entry);
    if (!r || typeof r.cardId !== 'string' || !cardExists(r.cardId)) continue;
    const cardId = r.cardId;
    if (out.some((o) => o.cardId === cardId)) continue;
    // ragged ones are dropped, and the ones after them move up
    const jobs = [r.job, ...(Array.isArray(r.also) ? (r.also as unknown[]) : [])].flatMap((j) => jobOf(j) ?? []);
    const atOnce = atOnceOf(r.atOnce);
    const past = (Array.isArray(r.past) ? (r.past as unknown[]) : []).flatMap((j) => jobOf(j) ?? []).slice(-PAST_JOBS_READ_MAX);
    const standing = r.standing === true;
    const plain = r.plain === true;
    const again = r.again === true;
    const branch = branchNameOf(r.branch);
    const back = typeof r.back === 'string' ? lineOf(r.back, 100) : '';
    if (jobs.length > 0 || past.length > 0 || atOnce !== undefined || standing || back || plain || again || branch) {
      out.push(
        withJobs(
          {
            cardId,
            past,
            ...(atOnce !== undefined ? { atOnce } : {}),
            ...(standing ? { standing } : {}),
            ...(back ? { back } : {}),
            ...(plain ? { plain } : {}),
            ...(again ? { again } : {}),
            ...(branch ? { branch } : {}),
          },
          jobs
        )
      );
    }
  }
  return out;
}

// ── asking for things (the window's side) ───────────────────────────────────

/** Why main would not do it: a code the window has words for, and a plain sentence. */
export type PmRefusal =
  | 'bad-request'
  | 'not-a-pm'
  | 'no-job'
  | 'not-running'
  | 'no-text'
  /** a first message to a PM that has had one */
  | 'already-started'
  | 'starting'
  /** Resume: the PM was closed and could not be opened, so the work is still paused */
  | 'folder-gone'
  | 'not-opened'
  | 'paused-again'
  | 'job-finished'
  // ── a project's PMs (issue 2352) ──
  /** the saved file is from a newer version */
  | 'read-only'
  | 'no-session'
  | 'no-project'
  | 'no-worktree'
  | 'already-a-pm'
  /** its AI cannot be a PM, or not now; `ai` says why (issue 2345) */
  | 'other-ai'
  /** its session is in a turn, and has to be started again to take the role (issue 2345) */
  | 'at-work'
  /** another session started or dispatched it */
  | 'not-yours'
  | 'job-open'
  /** a finish or wrap-up command of the project is under way in its name */
  | 'commands-run'
  | 'not-started';

/** `pm:control`: the three buttons on a board. */
export const JOB_CONTROLS = ['pause', 'resume', 'stop'] as const;
export type JobControl = (typeof JOB_CONTROLS)[number];
export function isJobControl(v: unknown): v is JobControl {
  return oneOf(JOB_CONTROLS, v) !== undefined;
}

export type PmAnswer<T = object> =
  | ({ ok: true } & T)
  /** `ai`: with `other-ai`, which AI it is about and what is in the way */
  | { ok: false; reason: PmRefusal; message: string; ai?: { no: PmAiNo; name: string } };

/** What came of a button on one PM's board. */
export interface JobControlled {
  /** Stop: how many worker sessions were asked to wrap up */
  asked?: number;
  /** ...and the names of those that could not be, because only the user may write to them now (issue 2344) */
  held?: string[];
}

/**
 * `pm:controlProject` (issue 2353): what Pause all, Stop all or Resume all came
 * to. PMs by their cards; one with nothing to pause or resume is in none.
 */
export interface ProjectControlled {
  /** those it was done for */
  done: string[];
  /** Resume all: those the user had paused by themselves, which stay paused */
  left: string[];
  /** those it could not be done for, and why */
  refused: { cardId: string; reason: PmRefusal; message: string }[];
  /** Stop all: how many worker sessions were asked to wrap up */
  asked: number;
  /** ...and the names of those that could not be (`JobControlled.held`) */
  held?: string[];
}

/** `pm:handOver` (issue 2259): a plain session's conversation as a message for the PM, or why there is none. */
export type HandOver =
  | { ok: true; text: string }
  /** nothing was asked there yet, or the session is not running (any more) */
  | { ok: false; reason: 'empty' | 'unreadable' | 'gone' }
  /** no words of the user's own there: only what other sessions sent, attached work, pictures or bare commands */
  | { ok: false; reason: 'notTyped' }
  /** only a part of the talk was read, and there are none in that part */
  | { ok: false; reason: 'notFound' };

/** `pm:firstMessage`: the start main is holding for a PM that has none yet. The window starts the card with it. */
export interface FirstMessage {
  startId: string;
}

// ── small readers ───────────────────────────────────────────────────────────

/** Text as one clean line, clipped. '' for nothing usable. */
export function lineOf(v: string, max: number): string {
  // whitespace first: a lone CR is on the control list, and two words it
  // separates must not run together
  return clipCodeUnits(stripUnsafeControls(v.replace(/\s+/g, ' ')).trim(), max);
}

function recordOf(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function isText(v: unknown): boolean {
  return typeof v === 'string';
}

function isTime(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
}

function oneOf<T extends string>(list: readonly T[], v: unknown): T | undefined {
  return list.find((x) => x === v);
}

function clampInt(v: unknown, min: number, max: number): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : undefined;
}

function modelChoiceOf(v: unknown, base: ModelChoice): ModelChoice | undefined {
  const r = recordOf(v);
  if (!r) return undefined;
  const name = (x: unknown, held: string): string => (typeof x === 'string' ? lineOf(x, MODEL_NAME_MAX) : held);
  return { model: name(r.model, base.model), effort: name(r.effort, base.effort) };
}

/** What a worker session runs on. Another AI has other names, so without one it is on that AI's own default. */
function workerChoiceOf(v: unknown, base: ModelChoice): ModelChoice | undefined {
  const r = recordOf(v);
  if (!r) return undefined;
  const ai = typeof r.ai === 'string' ? workerAiOf(r.ai) : base.ai;
  const choice = modelChoiceOf(v, ai === base.ai ? base : { model: '', effort: '' });
  return choice && { ...choice, ...(ai ? { ai } : {}) };
}

/** An AI as it is kept beside a choice or a session: undefined for Claude Code. */
export function workerAiOf(ai: unknown): string | undefined {
  const named = typeof ai === 'string' ? lineOf(ai, AI_NAME_MAX) : '';
  return named === '' || named === CLAUDE_AI_ID ? undefined : named;
}

function qaOf(v: unknown, base: QaSettings): QaSettings | undefined {
  const r = recordOf(v);
  if (!r) return undefined;
  return {
    mode: oneOf(QA_MODES, r.mode) ?? base.mode,
    maxRounds: clampInt(r.maxRounds, 1, QA_ROUNDS_MAX) ?? base.maxRounds,
  };
}

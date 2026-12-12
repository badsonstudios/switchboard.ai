// Sessions one session started for another (#1800): an orchestrator's real
// workers. The words, caps and shapes every side shares.
//
// CONSTANT-ONLY, NO IMPORTS: the bus child imports this (the cap an agent is
// told must be the cap main enforces), and that process runs under plain Node.

/** The most a `start_session` prompt may hold. */
export const START_PROMPT_CAP = 20_000;
/** The most a `report_to_orchestrator` summary may hold. */
export const REPORT_SUMMARY_CAP = 4_000;
/** A started session's name, at most. */
export const START_NAME_MAX = 80;
/** Sessions one session may have running and unreported, when nobody has set it. */
export const DEFAULT_MAX_STARTED = 4;
/** The highest the setting goes. 0 turns starting off. */
export const MAX_STARTED_LIMIT = 12;

export const START_FOLDER_ARG = 'folder';
export const START_BRANCH_ARG = 'branch';
export const START_BASE_ARG = 'base';
export const START_NAME_ARG = 'name';
export const START_PROMPT_ARG = 'prompt';
export const START_MODEL_ARG = 'model';
export const START_EFFORT_ARG = 'effort';
/** A model or effort name, at most: longer is not a name. */
export const START_SETTING_MAX = 80;
export const REPORT_OUTCOME_ARG = 'outcome';
export const REPORT_SUMMARY_ARG = 'summary';

/** How a started session says its work ended. */
export const WORKER_OUTCOMES = ['done', 'failed', 'blocked'] as const;
export type WorkerOutcome = (typeof WORKER_OUTCOMES)[number];

export function isWorkerOutcome(v: unknown): v is WorkerOutcome {
  return typeof v === 'string' && (WORKER_OUTCOMES as readonly string[]).includes(v);
}

/**
 * Who started a session, kept on the STARTED session's card so it survives a
 * restart. `cardId` is the starter's card (a card id outlives its process).
 */
export interface StartedBy {
  cardId: string;
  /** the starter's name when it started this one: a label, not a lookup */
  name: string;
  /** ISO time it was started */
  at: string;
  /** set once, by the session's own report */
  reported?: WorkerOutcome;
}

/** A card's link, pushed when it is made or changes (`sessions:startedByChanged`). */
export interface StartedByChange {
  cardId: string;
  startedBy: StartedBy | undefined;
}

/**
 * The model and effort a started session was asked to run on (#1809). Both
 * optional: an absent one is the install's default.
 */
export interface StartSettings {
  model?: string;
  effort?: string;
}

/** "model sonnet, effort high", or '' for neither: the one spelling every message uses. */
export function describeStartSettings(s: StartSettings | undefined): string {
  const parts: string[] = [];
  if (s?.model) parts.push(`model ${s.model}`);
  if (s?.effort) parts.push(`effort ${s.effort}`);
  return parts.join(', ');
}

/** Main asking the window to add a card for a session it is about to start. */
export interface StartCardRequest {
  startId: string;
  folder: string;
  title: string;
}

/** A value read back from disk or off a channel, as a link or nothing. */
export function startedByOf(raw: unknown): StartedBy | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.cardId !== 'string' || r.cardId === '' || r.cardId.length > 200) return undefined;
  if (typeof r.name !== 'string' || typeof r.at !== 'string') return undefined;
  return {
    cardId: r.cardId,
    name: r.name.slice(0, START_NAME_MAX * 2),
    at: r.at.slice(0, 40),
    ...(isWorkerOutcome(r.reported) ? { reported: r.reported } : {}),
  };
}

/** The setting as a usable number: whole, 0 to `MAX_STARTED_LIMIT`. */
export function maxStartedOf(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_MAX_STARTED;
  return Math.min(MAX_STARTED_LIMIT, Math.max(0, Math.floor(raw)));
}

/**
 * What a started session is told after its task. It is the whole report-back
 * contract, so it says the three things a worker gets wrong without it: report
 * once, a finished turn is not a report, and questions go to the user.
 */
export function workerPreamble(starterName: string): string {
  return (
    `[switchboard: this session was started by another session, "${starterName}", to do the task above. ` +
    'When the task is finished, or you cannot finish it, call the switchboard tool report_to_orchestrator ' +
    'EXACTLY ONCE with the outcome ("done", "failed" or "blocked") and a short summary of what you did ' +
    `and what is left. That report is how "${starterName}" learns you are finished: ending your turn ` +
    'without it tells it nothing. Do not report progress, and do not report twice. If you need a ' +
    'decision or an approval, ask the user in the normal way; the user sees this session like any other.]'
  );
}

/**
 * The first prompt of a started session: the task, then the contract. The
 * task goes FIRST because the first lines of a first prompt are what a person
 * sees: the folded message at the top of the conversation, and the session's
 * goal wherever switchboard quotes one.
 */
export function startPrompt(starterName: string, task: string): string {
  return `${task}\n\n${workerPreamble(starterName)}`;
}

/** One started session, as a roll-up counts it. */
export type StartedState = 'working' | 'waiting' | 'idle' | 'ended' | WorkerOutcome;

/**
 * What a started session is doing, from its link and its status. A report
 * wins: once it has reported, that is what it is. `status` is the session's
 * own word ('working', 'needs-input', 'needs-permission', 'done', ...);
 * `live` is false for a card whose session is not running.
 */
export function startedStateOf(link: StartedBy, status: string | undefined, live: boolean): StartedState {
  if (link.reported) return link.reported;
  if (!live || status === 'crashed') return 'ended';
  if (status === 'needs-input' || status === 'needs-permission') return 'waiting';
  if (status === 'working' || status === 'starting') return 'working';
  return 'idle';
}

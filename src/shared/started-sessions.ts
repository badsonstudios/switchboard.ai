// Sessions one session started for another (#1800): an orchestrator's real
// workers. The words, caps and shapes every side shares.
//
// CONSTANT-ONLY, NO IMPORTS: the bus child imports this (the cap an agent is
// told must be the cap main enforces), and that process runs under plain Node.

/** The most a `start_session` prompt may hold. */
export const START_PROMPT_CAP = 20_000;
/** The tool a worker session reports with, once. */
export const REPORT_TOOL = 'report_to_pm';
/**
 * What it was called up to 0.8.167 (issue 2258). A worker session from before
 * was told this name in its first prompt, and a brief the user made their own
 * can still have it, so it goes on working. The user is shown `REPORT_TOOL`.
 */
export const OLD_REPORT_TOOL = 'report_to_orchestrator';
/** The two as Claude Code spells an MCP tool: what a call in a conversation is named. */
export const REPORT_TOOL_FULL = `mcp__switchboard__${REPORT_TOOL}`;
export const OLD_REPORT_TOOL_FULL = `mcp__switchboard__${OLD_REPORT_TOOL}`;

/** The most a report's summary may hold. */
export const REPORT_SUMMARY_CAP = 4_000;
/** A started session's name, at most. */
export const START_NAME_MAX = 80;

export const START_FOLDER_ARG = 'folder';
export const START_BRANCH_ARG = 'branch';
export const START_BASE_ARG = 'base';
export const START_NAME_ARG = 'name';
export const START_PROMPT_ARG = 'prompt';
export const START_MODEL_ARG = 'model';
export const START_EFFORT_ARG = 'effort';
/** the AI a started session runs on, by its name (issue 2344) */
export const START_AI_ARG = 'ai';
/** the permission mode a started session begins in (issue 1824) */
export const START_MODE_ARG = 'mode';
/** A model or effort name, at most: longer is not a name. */
export const START_SETTING_MAX = 80;
export const REPORT_OUTCOME_ARG = 'outcome';
export const REPORT_SUMMARY_ARG = 'summary';

/** `close_session` (#1844): also remove the worktree the close leaves empty. */
export const CLOSE_REMOVE_ARG = 'remove_worktree';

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
  /**
   * The report its starter has NOT been given, because the starter was not
   * running when it was made (issue 1821): the summary, kept until the starter
   * is next running and is handed it. Absent: nothing is owed.
   */
  untold?: string;
  /** its starter has been told this one ended without reporting (issue 1821) */
  toldEnded?: true;
  /**
   * Its starter has been told it finished a turn and sat idle without
   * reporting (issue 1864). Cleared when it works again: only a new idle
   * spell after new work is news.
   */
  toldIdle?: true;
  /**
   * It was opened to run a start command Claude does not have there (issue
   * 2145), so nothing was sent to it. Always with `reported: 'blocked'`: it is
   * not at work, and must not hold a place. Both go once it does begin work,
   * because the user typed into it.
   */
  noTask?: true;
  /** the user was the last to write to it (issue 2377). Its report, or a message from its starter, ends that */
  yours?: true;
  /** its turn ended because something was refused (issue 2430). Gone once a turn of it ends by itself */
  refused?: WorkerRefused;
  /** the AI it was last on, other than Claude: its name goes with it when it is taken out of the settings (issue 2344) */
  ai?: { id: string; name: string };
  /** its PM has been told that nothing but the user may set it going (`HeldWorkers`). Gone once that is over */
  toldHeld?: true;
}

function aiOf(raw: unknown): StartedBy['ai'] {
  const r = raw as Record<string, unknown> | null | undefined;
  if (typeof r !== 'object' || r === null || typeof r.id !== 'string' || typeof r.name !== 'string') return undefined;
  return r.id === '' || r.name === '' ? undefined : { id: r.id.slice(0, 200), name: r.name.slice(0, 200) };
}

/** What `WorkerRefused` keeps of a thing that was refused, at most. */
export const REFUSED_TEXT_MAX = 300;
/** ...and of the user's reason: all that fits in the box, `MAX_DENIAL_REASON_CHARS` (a test holds the two together). */
export const REFUSED_REASON_MAX = 500;

/** A no that ended a started session's turn, on an AI that stops there (issue 2430). */
export interface WorkerRefused {
  /** how many in a row: 1, or 2 for the second and any later one */
  n: number;
  /** what was refused, in words */
  what: string;
  /** the user's no, or the app's because nobody answered in time */
  by: 'user' | 'nobody';
  /** what the user wrote with it */
  reason?: string;
  /** the one before it, when it is the second */
  before?: { what: string; by: 'user' | 'nobody'; reason?: string };
  /** who has still to be told. Taken off before the session is told, so a restart never tells it twice */
  owed?: 'worker' | 'pm';
}

function workerRefusedOf(raw: unknown): WorkerRefused | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const by = (v: unknown): 'user' | 'nobody' => (v === 'user' ? 'user' : 'nobody');
  if (typeof r.what !== 'string' || r.what === '') return undefined;
  const before = r.before as Record<string, unknown> | undefined;
  const why = (v: unknown): { reason?: string } => (typeof v === 'string' && v ? { reason: v.slice(0, REFUSED_REASON_MAX) } : {});
  return {
    n: r.n === 1 ? 1 : 2,
    what: r.what.slice(0, REFUSED_TEXT_MAX),
    by: by(r.by),
    ...why(r.reason),
    ...(before && typeof before === 'object' && typeof before.what === 'string'
      ? { before: { what: before.what.slice(0, REFUSED_TEXT_MAX), by: by(before.by), ...why(before.reason) } }
      : {}),
    ...(r.owed === 'worker' || r.owed === 'pm' ? { owed: r.owed } : {}),
  };
}

/**
 * Why the APP ended a session's process (issue 2223). A process that ended by
 * itself has none of these.
 *
 *  * `closed`: its card is closing for good.
 *  * `restarted`, `switched-ai`: the user did that, and it goes on afterwards.
 *  * `torn-down`: something else (its window was closed, another conversation was
 *    opened in it). Nobody is told a cause that is not known for certain.
 *  * `asleep`: it had reported and was quiet, and is opened again when somebody
 *    has something for it (issue 2377).
 */
export type TearDownWhy = 'closed' | 'restarted' | 'switched-ai' | 'torn-down' | 'asleep';

/**
 * The most news one starter keeps about workers whose cards were closed
 * (issue 1865). The oldest goes first.
 */
export const MAX_KEPT_NEWS = 20;

/**
 * News its starter had not been given when a worker's card was closed (issue
 * 1865), kept on the STARTER's card so it outlives the worker's: a report
 * made while the starter was not running, or that the worker stopped without
 * reporting. Dropped once it has really gone in, and with the starter's card.
 */
export interface KeptNews {
  /** the closed worker's card id: what a later delivery of the same news matches on */
  cardId: string;
  /** the worker's name when its card was closed ('' when it had none) */
  name: string;
  /** its outcome, when it reported */
  reported?: WorkerOutcome;
  /** the report its starter was never given. Absent: it stopped without reporting. */
  untold?: string;
  /** the user closed it before it had reported (issue 2223): its work is not to be started again unasked */
  byUser?: true;
}

/** A value read back from disk as a list of kept news, capped; ragged entries are dropped. */
export function keptNewsOf(raw: unknown): KeptNews[] {
  if (!Array.isArray(raw)) return [];
  const out: KeptNews[] = [];
  for (const r of raw as unknown[]) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
    const e = r as Record<string, unknown>;
    if (typeof e.cardId !== 'string' || e.cardId === '' || e.cardId.length > 200) continue;
    if (typeof e.name !== 'string') continue;
    const untold = typeof e.untold === 'string' ? e.untold.slice(0, REPORT_SUMMARY_CAP) : undefined;
    out.push({
      cardId: e.cardId,
      name: e.name.slice(0, START_NAME_MAX * 2),
      ...(isWorkerOutcome(e.reported) ? { reported: e.reported } : {}),
      ...(untold !== undefined ? { untold } : {}),
      ...(e.byUser === true ? { byUser: true as const } : {}),
    });
  }
  return out.slice(-MAX_KEPT_NEWS);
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

/** Main asking the window to open a card's session again with nobody looking at it (issue 2148). */
export interface WakeCardRequest {
  cardId: string;
  folder: string;
  title: string;
  /** not when its conversation cannot be opened again: an empty one would know nothing of its task */
  onlyResume: boolean;
}

/** A value read back from disk or off a channel, as a link or nothing. */
export function startedByOf(raw: unknown): StartedBy | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.cardId !== 'string' || r.cardId === '' || r.cardId.length > 200) return undefined;
  if (typeof r.name !== 'string' || typeof r.at !== 'string') return undefined;
  const refused = workerRefusedOf(r.refused);
  const ai = aiOf(r.ai);
  return {
    cardId: r.cardId,
    name: r.name.slice(0, START_NAME_MAX * 2),
    at: r.at.slice(0, 40),
    ...(isWorkerOutcome(r.reported) ? { reported: r.reported } : {}),
    ...(typeof r.untold === 'string' ? { untold: r.untold.slice(0, REPORT_SUMMARY_CAP) } : {}),
    ...(r.toldEnded === true ? { toldEnded: true as const } : {}),
    ...(r.toldIdle === true ? { toldIdle: true as const } : {}),
    ...(r.noTask === true ? { noTask: true as const } : {}),
    ...(r.yours === true ? { yours: true as const } : {}),
    ...(refused ? { refused } : {}),
    ...(ai ? { ai } : {}),
    ...(r.toldHeld === true ? { toldHeld: true as const } : {}),
  };
}

/**
 * What a started session is told after its task. It is the whole report-back
 * contract, so it says the three things a worker gets wrong without it: report
 * once, a finished turn is not a report, and questions go to the user.
 */
export function workerPreamble(starterName: string, task = 'to do the task above'): string {
  return (
    `[switchboard: this session was started by another session, "${starterName}", ${task}. ` +
    'When the task is finished, or you cannot finish it, call the switchboard tool ' +
    `${REPORT_TOOL} ` +
    'EXACTLY ONCE with the outcome ("done", "failed" or "blocked") and a short summary of what you did ' +
    `and what is left. That report is how "${starterName}" learns you are finished: ending your turn ` +
    'without it tells it nothing. Do not report progress, and do not report twice. If you need a ' +
    'decision or an approval, ask the user in the normal way; the user sees this session like any other.]'
  );
}

/** A command is Claude's, wherever it is written (issue 2344). */
export function onlyOnClaude(command: string): string {
  return `The command /${command} only works on Claude Code.`;
}

/**
 * The same contract for a session whose first message is a start command
 * (issue 2145). These words are not in a message: they are added to its system
 * prompt, so they stand for the whole conversation, and there is no "task
 * above". A later command is part of the same item, not a new thing to report.
 */
export function commandPreamble(starterName: string): string {
  return (
    `[switchboard: this session was started by another session, "${starterName}", to run the command in its first ` +
    'message. When the work that command does is finished, or you cannot finish it, call the switchboard tool ' +
    `${REPORT_TOOL} ` +
    'EXACTLY ONCE with the outcome ("done", "failed" or "blocked") and a short summary of what ' +
    `you did, with the address of the pull request if there is one, and what is left. That report is how "${starterName}" ` +
    'learns you are finished: ending your turn without it tells it nothing. Do not report progress. After your report, ' +
    'run any further command you are given, and report again only when a message says that your report is open again. If ' +
    'you need a decision or an approval, ask the user in the normal way; the user sees this session like any other.]'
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

/** What a starter is told when the start command does not exist where the session opened (issue 2145). */
export function noCommandNote(name: string): string {
  return (
    `Claude has no command "/${name}" there, so NOTHING was sent to it: it is idle, it will not report, and it does not ` +
    'count toward your worker sessions at once. The item is marked as stuck. Do not send it the work another ' +
    'way. Go on with the other items if their command exists; when the user says the command is there, close that ' +
    'session with close_session and start the item again.'
  );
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

// ── closing a started session (#1844) ───────────────────────────────────────

/** Why a started session's card may not be closed for its starter, or null when it may. */
export type CloseBlock =
  /** a question or an approval is waiting on the user */
  | 'waiting'
  /** it is in the middle of a turn, report or no report */
  | 'working'
  /** it is running and has not reported */
  | 'running';

/**
 * May the card of a started session be closed on its starter's behalf (the
 * row's "Close finished worker sessions", and `close_session`)? Only once it has
 * REPORTED or ENDED, and never while a question or an approval waits on the
 * user, report or no report: closing would throw the user's question away.
 * Nor in the middle of a turn: a worker that reported and was then given
 * more to do (by the user, or by its starter) is working, and closing it
 * would cut that off with nobody asked.
 * The one rule both sides read. Arguments as `startedStateOf`.
 */
export function closeBlockOf(link: StartedBy, status: string | undefined, live: boolean): CloseBlock | null {
  if (live && (status === 'needs-input' || status === 'needs-permission')) return 'waiting';
  if (live && (status === 'working' || status === 'starting')) return 'working';
  const state = startedStateOf(link, status, live);
  return state === 'working' || state === 'waiting' || state === 'idle' ? 'running' : null;
}

/** Main asking the window to close a started session's card (`sessions:closeStarted`). */
export interface CloseCardRequest {
  requestId: string;
  cardId: string;
  /** also remove the worktree, when the close leaves it empty and it is clean */
  removeWorktree: boolean;
  /**
   * The ONE folder main decided about, in each spelling main knows for it: as
   * the start wrote it down, and as the filesystem does (Windows has a short
   * name for a folder, git answers with the long one). A card that works
   * anywhere else keeps its worktree (issue 2147).
   */
  folders?: readonly string[];
  /** close NOTHING: only say whether something is waiting in its message box, as `notClosed: 'draft'` (issue 2145), and whether the card is on screen, as `shown` (issue 2377) */
  look?: true;
}

/** Why a worktree stayed after a close that asked for its removal. */
export type WorktreeKept =
  /** not a worktree the close question would offer: the main checkout, a plain folder, or another session works in it */
  | 'not-offered'
  /** uncommitted changes */
  | 'dirty'
  /** a file of it is open in the app with changes that are not saved (issue 2147) */
  | 'unsaved'
  /** git could not say what is in it */
  | 'unreadable'
  /** locked in git; `detail` is the reason somebody gave, if any (issue 2166) */
  | 'locked'
  /** the removal was refused, and a link in it could not be put back; `detail` says which and where */
  | 'links-out'
  /** git has dropped it, but its folder could not be deleted; `detail` says what is left and where */
  | 'folder-left'
  /** main's removal refused; `detail` is its code */
  | 'refused'
  /** a process still held the folder */
  | 'still-open'
  /** it is on no branch, and has commits that would go with it (issue 2147) */
  | 'no-branch'
  | 'failed';

/** The window's answer to a `CloseCardRequest` (`sessions:closeStartedDone`). */
export interface CloseCardResult {
  requestId: string;
  closed: boolean;
  /**
   * Why it was not closed: the card is not in the window, the user pinned it,
   * by the time the window looked it was working or waiting on the user, or
   * something is waiting in its message box: typed, attached, or sent there
   * from elsewhere, and not sent on.
   */
  notClosed?: 'gone' | 'pinned' | 'busy' | 'draft';
  /** only for a `look`: the card is on screen, or in a window of its own */
  shown?: true;
  /**
   * Only when removal was asked for and the card was closed. `pending`: the
   * card is closed and the removal has started (it waits for the process to
   * let go of the folder, then git deletes it, which can take a minute); a
   * second result with the same `requestId` says how it ended.
   */
  worktree?:
    | { pending: true; folder: string }
    | { removed: true; folder: string }
    | { removed: false; why: WorktreeKept; detail?: string };
}

/** A value off the channel as a result, or nothing. */
export function closeCardResultOf(raw: unknown): CloseCardResult | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.requestId !== 'string' || typeof r.closed !== 'boolean') return undefined;
  const out: CloseCardResult = { requestId: r.requestId, closed: r.closed };
  const notClosed = (['gone', 'pinned', 'busy', 'draft'] as const).find((k) => k === r.notClosed);
  if (notClosed) out.notClosed = notClosed;
  if (r.shown === true) out.shown = true;
  const w = r.worktree as Record<string, unknown> | undefined;
  if (w && typeof w === 'object') {
    if (w.pending === true && typeof w.folder === 'string') out.worktree = { pending: true, folder: w.folder.slice(0, 1000) };
    else if (w.removed === true && typeof w.folder === 'string') out.worktree = { removed: true, folder: w.folder.slice(0, 1000) };
    else if (w.removed === false && typeof w.why === 'string') {
      const why = (['not-offered', 'dirty', 'unsaved', 'unreadable', 'locked', 'links-out', 'folder-left', 'refused', 'still-open', 'no-branch', 'failed'] as const).find((k) => k === w.why);
      out.worktree = {
        removed: false,
        why: why ?? 'failed',
        ...(typeof w.detail === 'string' && w.detail ? { detail: w.detail.slice(0, 300) } : {}),
      };
    }
  }
  return out;
}

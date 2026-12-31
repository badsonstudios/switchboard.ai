// Sessions started by sessions (#1800): `start_session`, `report_to_pm` and
// `close_session` (#1844), and what switchboard tells a starter itself.
//
// A PM starts REAL sessions in its own repository's worktrees. Each is a
// session like any other (its own row, tab, approvals); the only things that
// make it a worker session are the link saved on its card and its first prompt,
// which carries the report-back contract.
//
// THE RULES THIS MODULE KEEPS
//
//  * A session can only be started inside the CALLER'S OWN REPOSITORY: an
//    existing worktree of it, or a new one built by the worktree job. Never an
//    arbitrary folder.
//  * Only a PM starts one (issue 2258). Everything ELSE below goes by the link, not by
//    a role; the upgrade takes the link off what a plain session had started
//    (issue 2260).
//  * A started session reports ONCE, and only for itself: the caller comes from
//    its bus token, so there is no argument through which it could report for
//    another.
//  * The starter is told by switchboard about a worker without a report when
//    its process ends, and when its turn ended and it sat idle: each once,
//    recorded on the worker's card so a restart does not say it again, and
//    said again only after the worker has run again. A turn ending is not a
//    report and is not announced as one.
//  * News the starter has not been given (a report made while it was away, a
//    worker that stopped without reporting) outlives the worker's card (issue
//    1865): closing the card moves it to the starter's card, and it is dropped
//    there only once it has really gone in.
//  * A starter may CLOSE a session it started (#1844), and only that: once it
//    has reported or ended, never while a question or an approval waits on
//    the user, never a card the user pinned. Nothing is closed by itself when
//    a worker reports: the user reads what it did first. A worktree goes only
//    when asked, only when the close leaves it empty, and only through the
//    window's own removal path, which is never forced.
//  * When an item of a PM session's job has ended, switchboard closes its
//    worker sessions by the same rules (`closeForItem`, issue 2147).
//  * Fail-open: nothing here throws, and a failed start touches nothing else.
//
// TRANSPORT-FREE like `delivery.ts`: the window, git, the job runner and the
// session manager arrive as functions.
import crypto from 'crypto';
import path from 'path';
import { errorText } from '../../shared/error-text';
import type { Logger } from '../log/logger';
import { AUTONOMY_MODES, isAutonomyMode, type AutonomyMode, type SessionStatus, type SessionSummary } from '../../shared/sessions';
import { pathKey, worktreeFor, type NewWorktreeRequest, type ProjectBranches, type WorktreeJob } from '../../shared/projects';
import {
  cleanSenderName,
  formatSiblingPrompt,
  hasUnsafeControl,
  markerRef,
  normalizeNewlines,
} from '../../shared/sibling-message';
import {
  onlyOnClaude,
  CLOSE_REMOVE_ARG,
  MAX_KEPT_NEWS,
  REPORT_SUMMARY_CAP,
  REPORT_TOOL,
  START_NAME_MAX,
  START_PROMPT_CAP,
  START_SETTING_MAX,
  closeBlockOf,
  describeStartSettings,
  isWorkerOutcome,
  noCommandNote,
  startPrompt,
  type CloseCardRequest,
  type CloseCardResult,
  type KeptNews,
  type TearDownWhy,
  type StartCardRequest,
  type StartSettings,
  type StartedBy,
  type StartedByChange,
  type WorkerOutcome,
} from '../../shared/started-sessions';
import type { QueryResult } from './queries';
import type { ModelChoice, SessionLeft } from '../../shared/pm';
import type { ItemClose } from '../pm/item-close';
import type { StartOffer } from '../../shared/models';
import { CLAUDE_PROVIDER_ID } from '../../shared/claude-extra-args';
import type { CardStart, PmGate, PmStart, WorkerWords } from '../pm/pm-sessions';
import { commandName } from '../../shared/pm-rules';
import type { WorkerAi } from '../pm/prompts';
import { noLimitsWords, type WorkerAis } from './worker-ais';
import { refOfBranch, remoteRefOf, spelledAs, type ItemFrom } from '../../shared/pm-branch';
import { isRev } from '../git/git-log';
import { prTarget } from '../workspace/worktree-finish';
import { notAPmWords } from './start-refusal';

/** How long `start_session` waits for the window to start the session. */
export const START_WAIT_MS = 8_000;
/**
 * How long `close_session` waits for the window (#1844). Inside the bus
 * host's 12 s, like `START_WAIT_MS`. A worktree removal may run past it; the
 * receipt then says it is under way, and the starter is told only if it fails.
 */
export const CLOSE_WAIT_MS = 8_000;
/** ...and how long the close of an ended item's session waits: nobody holds a tool call open for it. */
export const ITEM_CLOSE_WAIT_MS = 10 * 60_000;
/** The window looks into its own memory to answer this one. */
export const LOOK_WAIT_MS = 10_000;
/** A close whose removal never answered is forgotten after this. */
export const CLOSE_LATE_TTL_MS = 10 * 60_000;
/**
 * How long a started session may wait on the user (a permission, a question)
 * before its starter is told (issue 1824). Two minutes: long enough that a
 * person at the desk has answered, short of the five at which an unanswered
 * permission is declined.
 */
export const HELD_NOTICE_MS = 120_000;
/**
 * How long after a session that started others is first ready before it is
 * caught up on what changed while it was not running (issue 1821). Long enough
 * for the sessions it started to come back too after the app is reopened: one
 * that is merely still starting must not be called stopped.
 */
export const RESUME_SUMMARY_MS = 30_000;
/** The most names a notice lists before it says "and N more". */
const MAX_NAMED = 8;
/** The most reports one catch-up carries; the rest follow in the next one. */
const MAX_CATCHUP_REPORTS = 5;
/** How long a finished turn may sit without a report before the starter is told. */
export const IDLE_NOTICE_MS = 90_000;
/** A start nobody picked up is forgotten after this. */
export const PENDING_START_TTL_MS = 15 * 60_000;
/** ...and one waiting on a worktree build after this (a setup command may run for half an hour). */
export const PENDING_BUILD_TTL_MS = 90 * 60_000;
/** Starts held at once, across every starter. */
export const MAX_PENDING_STARTS = 32;
/** Messages waiting for one starter that is not ready to take them. */
export const MAX_QUEUED_NOTICES = 20;

/**
 * Statuses in which a starter takes a report at once (queued behind a running turn,
 * by a CLI that does that itself: `takes`).
 */
const READY: ReadonlySet<SessionStatus> = new Set<SessionStatus>(['idle', 'done', 'working']);

/** A start main is holding until the window's card asks for it. */
export interface PendingStart extends CardStart {
  /** the starter's CARD */
  byCard: string;
  byName: string;
  title: string;
  /** what its starter wrote; `prompt` has it with everything around it */
  task: string;
  /** set while a worktree is being built for it */
  jobId?: string;
  folder: string;
  at: number;
  /** the model and effort it was asked to run on (#1809), already checked */
  settings?: StartSettings;
  /** the permission mode its card starts in (issue 1824), already capped at the starter's */
  mode?: AutonomyMode;
  /** the starter has the user's allow-all, and the new session takes it too (issue 1824) */
  allowAll?: boolean;
  /** a card has taken it and is setting it up; no second card may */
  claimed?: boolean;
  /** what its PM was let start (issue 2143): the item it is for, and the settings that fill what was left out */
  pm: PmStart;
  /** defaults from Settings that could not be used, one clause each; the starter is told */
  notes?: string[];
}

/**
 * A starter's claim on a worktree `start_session` builds for it (issue 1901):
 * `made` when `start` answers that it is building, not `made` when that build
 * made nothing after all. `cardId` is the STARTER's card.
 */
export interface BuildClaimChange {
  cardId: string;
  branch: string;
  made: boolean;
}

/** What `began` tells a `start` call that is still waiting. */
interface Began {
  liveId: string;
  /** the first prompt went in */
  sent: boolean;
  /** what went wrong setting what was asked for, one whole clause each; empty when all took */
  problems: string[];
  /** the start command it was opened to run, which its AI does not have: nothing was sent (issue 2145) */
  noCommand?: string;
}

/** What `applyStartSettings` needs of the session manager; a verdict is `shared/control.ts`'s. */
export interface StartSettingsControls {
  setModel(liveId: string, model: string): Promise<{ ok: true } | { ok: false; reason: string; message: string }>;
  setEffort(liveId: string, level: string): Promise<{ ok: true } | { ok: false; reason: string; message: string }>;
  /** the model took: the card's model chip should say so */
  modelSet(liveId: string, model: string): void;
  /**
   * An effort set was attempted: the card's effort chip should read again.
   * `took` is the level when the session confirmed it (issue 1860): the card
   * keeps it, as it keeps a level picked by hand, so a restart puts it back.
   */
  effortTried(liveId: string, took?: string): void;
}

/**
 * How long ONE settings round trip may take before a held prompt stops
 * waiting for it (issue 1875). The same figure as Claude's control channel
 * gives each request (`CONTROL_TIMEOUT_MS`, kept as a figure here because
 * this layer is provider-neutral).
 */
export const SETTINGS_ROUND_TRIP_MS = 10_000;

/**
 * ...and how much longer they may wait on another AI than Claude (issue 2344): its
 * session has to open before it takes a model, and each of the two sets waits up to
 * a minute for that (`READY_WAIT_MS`). A task that went in before would be done on
 * the wrong model.
 */
export const OTHER_AI_OPENS_MS = 120_000;

/**
 * How long a session's prompts may wait for `applyStartSettings` before they
 * go in anyway (issue 1875): one round trip for a model (the CLI's own answer
 * is the evidence), two for an effort (the set, then the read-back), so a
 * slow model set cannot end the hold before the effort was even written. A
 * session that answers none of them in that time is not running turns
 * either, so the wait costs it nothing; and the hold always lifts (fail-open).
 */
export function settingsHoldMs(want: StartSettings): number {
  const trips = (want.model ? 1 : 0) + (want.effort ? 2 : 0);
  return Math.max(1, trips) * SETTINGS_ROUND_TRIP_MS;
}

/** A CLI's reason, safe to put in front of another session: one line, capped. */
function reasonText(message: string): string {
  return cleanSenderName(message).slice(0, 200);
}

/**
 * Put a started session on the model and effort its starter asked for
 * (#1809), BEFORE its task. Answers what went wrong, one whole clause per
 * setting, for the starter to read; empty when everything took.
 *
 * ONE AT A TIME, MODEL FIRST. Measured (`spike/findings/1809-settings-at-spawn.md`):
 * requests written the instant the CLI is spawned do take, in about half a
 * second, but `set_model` is answered out of order when others are written
 * with it, so each answer is awaited before the next request. The model goes
 * first because which effort levels exist depends on it.
 *
 * WHAT COUNTS AS EVIDENCE differs between the two. An unknown model is refused
 * by the CLI itself, so its answer is believed. An unknown effort level
 * answers `success` and changes nothing, so the provider's control reads the
 * level back, and a level that did not take arrives here as a refusal.
 *
 * A TIMEOUT IS NOT "DID NOT TAKE". The request was written and is ahead of
 * the task in the session's input, so it most likely applies; the starter is
 * told it could not be confirmed, not that the session is on its default.
 *
 * Never throws: a setting that fails must not cost the session its task.
 */
export async function applyStartSettings(
  controls: StartSettingsControls,
  liveId: string,
  want: StartSettings
): Promise<string[]> {
  const problems: string[] = [];
  const failed = (what: string, v: { reason: string; message: string }): string =>
    v.reason === 'timed-out'
      ? `switchboard could not confirm ${what} (the session did not answer in time), so it may or may not be on it`
      : `it did NOT take ${what} (${reasonText(v.message)}) and is on its default for that`;
  if (want.model) {
    try {
      const v = await controls.setModel(liveId, want.model);
      if (v.ok) controls.modelSet(liveId, want.model);
      else problems.push(failed(`the model ${want.model}`, v));
    } catch (err) {
      problems.push(failed(`the model ${want.model}`, { reason: 'failed', message: errorText(err) }));
    }
  }
  if (want.effort) {
    let took = false;
    try {
      const v = await controls.setEffort(liveId, want.effort);
      if (v.ok) took = true;
      else problems.push(failed(`the effort ${want.effort}`, v));
    } catch (err) {
      problems.push(failed(`the effort ${want.effort}`, { reason: 'failed', message: errorText(err) }));
    }
    // even after a failure: a level that lands late would leave the chip stale
    try {
      if (took) controls.effortTried(liveId, want.effort);
      else controls.effortTried(liveId);
    } catch {
      // the chip is decoration
    }
  }
  return problems;
}

/**
 * Where a worker session of a PM with a branch of its own came from (issue 2355).
 * Absent for a PM in the main folder.
 */
export interface StartFrom {
  own: string;
  /** what the new branch started from; absent = its branch or folder was there already */
  base?: string;
  /** commits on the PM's branch that the remote does not have, and so neither does the new worktree */
  unpushed?: number;
  /** no remote has such a branch, so no pull request can go against it yet */
  notOnRemote?: true;
  /** `own` is the branch the item began with, and it is not there any more */
  gone?: true;
}

export type StartReceipt =
  /** `tasked` false: it is open but would not take its first prompt */
  | {
      state: 'started';
      tasked: boolean;
      name: string;
      folder: string;
      session: { id: string; name: string };
      running: number;
      /** what was asked for (#1809); absent when nothing was */
      settings?: StartSettings;
      /** what it would not take, in plain words; absent when everything took */
      settingsProblems?: string[];
      /** the permission mode it starts in (issue 1824); absent when the starter's could not be read */
      mode?: AutonomyMode;
      /** it has the starter's allow-all */
      allowAll?: boolean;
      /** the AI it runs on (issue 2344); absent for a plain start on Claude */
      ai?: string;
      /** the PM's own branch, which its work started from (issue 2355) */
      from?: StartFrom;
      /** sessions that were already running in that folder (issue 1821); absent when none were */
      sharing?: string[];
      /** the start command that does not exist there, so nothing was sent (issue 2145) */
      noCommand?: string;
    }
  /** the card was asked for and has not started yet */
  | {
      state: 'starting';
      name: string;
      folder: string;
      running: number;
      settings?: StartSettings;
      mode?: AutonomyMode;
      allowAll?: boolean;
      ai?: string;
      sharing?: string[];
      from?: StartFrom;
    }
  /** a worktree is being built; the session starts when it is ready */
  | {
      state: 'building';
      name: string;
      folder: string;
      branch: string;
      running: number;
      settings?: StartSettings;
      mode?: AutonomyMode;
      allowAll?: boolean;
      ai?: string;
      from?: StartFrom;
    };

/** What a PM session's receipt says besides (issue 2143). */
export interface PmReceipt {
  /** how many worker sessions it may have at once, this one included */
  atOnce?: number;
  /** the item the session was started for */
  item?: string;
  /** the project's finish command, which cannot run in a session on this AI (issue 2344) */
  noFinish?: string;
  /** it is on another AI than Claude and not in full-auto: it asks where Claude would not (`renderStart` says what) */
  asksFirst?: true;
}

/** What became of a `close_session` (#1844). */
export interface CloseReceipt {
  /** the closed session's name */
  name: string;
  /**
   * `removed`: gone. `pending`: being removed now. `kept`: asked for and not
   * removed, `why` in plain words. Absent: removal was not asked for.
   */
  worktree?: { state: 'removed' | 'pending'; folder: string } | { state: 'kept'; why: string };
  /** cards the caller started that are still open */
  left: number;
}

export interface ReportReceipt {
  outcome: WorkerOutcome;
  starterName: string;
  /** the starter was running and has (or will have) the report */
  told: boolean;
}

export interface StartedSessionsDeps {
  /** `SessionQueries.resolve`: id first */
  resolve(ref: string): QueryResult<SessionSummary>;
  cardIdFor(liveId: string): string | null;
  liveIdFor(cardId: string): string | null;
  store: {
    cardStartedBy(cardId: string): StartedBy | undefined;
    setCardStartedBy(cardId: string, by: StartedBy | undefined): StartedBy | undefined;
    /** every card that has a link; `title` is the card's name (#1844: a closed-down card has no live one) */
    startedCards(): { cardId: string; startedBy: StartedBy; title?: string }[];
    /** what a starter's card keeps about workers whose cards were closed (issue 1865) */
    keptNews(starterCard: string): KeptNews[];
    /** write it, an empty list removing it; FALSE when the starter's card is gone */
    setKeptNews(starterCard: string, list: readonly KeptNews[]): boolean;
  };
  /** the PMs (issue 2143). Absent: there is none, so nobody starts a session */
  pm?: PmGate;
  /** was this card dispatched by another one? Such a one has no "Hand to the PM…" (issue 2259) */
  dispatched?(cardId: string): boolean;
  /** the project this folder is in and what its PMs are called, for a refusal (issue 2258); null = no project */
  projectPms?(folder: string): Promise<{ pms: readonly string[] } | null>;
  /** the repository's worktrees as git lists them, or null when it is not a repository */
  worktrees(folder: string): Promise<readonly { path: string; branch?: string | null }[] | null>;
  /** the project this folder's repository is open as, or null */
  projectFor(folder: string): Promise<{ id: string; primaryPath?: string } | null>;
  branches(folder: string): Promise<ProjectBranches | null>;
  /** the repository's remotes, by name; null = git could not say. Absent: not asked, and no pull request's target is written down */
  remotes?(folder: string): Promise<readonly string[] | null>;
  /** how many commits `rev` has that `base` lacks (issue 2355); null = not known */
  countNotOn?(folder: string, rev: string, base: string): Promise<number | null>;
  startJob(req: NewWorktreeRequest): Promise<WorktreeJob | null>;
  /** ask the window for a card; FALSE when there is no window */
  pushCard(req: StartCardRequest): boolean;
  /** `promptId`: a uuid of ours, which comes back (`promptsOver`) when the turn that took it is over */
  submit(liveId: string, text: string, promptId: string): boolean;
  /** a message sent to it during a turn only waits in the engine, and is gone if the session ends first */
  queuesPrompts?(liveId: string): boolean;
  /**
   * Ask the window to close a started session's card (#1844); FALSE when
   * there is no window. The answer comes back through `closeDone`. Absent:
   * `close_session` refuses.
   */
  pushClose?(req: CloseCardRequest): boolean;
  /**
   * The models the caller's own AI offers, with each one's effort levels
   * (#1809); null when they cannot be read. Absent: no model or effort can be
   * asked for.
   */
  offers?(liveId: string): Promise<StartOffer[] | null>;
  /**
   * The permission mode the CALLER is in now (issue 1824): what it last said,
   * else what its card was started at. Null when it cannot be read. Absent:
   * a started session begins in ask, as it did before, and no mode can be
   * asked for.
   */
  modeOf?(liveId: string): AutonomyMode | null;
  /**
   * Has the user given the CALLER "Allow all (this session)"? (issue 1824)
   * A session started without a `mode` takes that grant too: it is part of
   * what the user gave the starter, and the first real run stalled because
   * the workers did not have it. Absent: never inherited.
   */
  allowAllOf?(liveId: string): boolean;
  /**
   * What a session is waiting on the user for, now (issue 1824): the tool
   * the oldest held request is for, and whether it is a question (which
   * waits for a person and is never declined). Null when nothing is held.
   * Absent: starters are not told about a wait.
   */
  heldFor?(liveId: string): { tool: string; question: boolean; id?: string } | null;
  heldNoticeMs?: number;
  /** the other AIs a session can be started on (issue 2344). Absent: sessions start on Claude only */
  ais?: Pick<WorkerAis, 'idOf' | 'nameOf' | 'words' | 'refusal' | 'unknown' | 'offers'>;
  /** is this mode known on that AI? (`StartedModes`) Absent: no */
  modeAllowed?(ai: string, mode: AutonomyMode): boolean;
  /** can a no end the turn of this session, instead of being told to its AI? (issue 2430) Absent: no, as on Claude */
  noEndsTurn?(liveId: string): boolean;
  /** did its last turn fail? (issue 2430) Absent: not known, and not said */
  lastTurnFailed?(liveId: string): boolean;
  /**
   * Every session there is (issue 1821), to say in a start's receipt that
   * the folder already had one running in it. Absent: nothing is said.
   */
  list?(): readonly SessionSummary[];
  resumeSummaryMs?: number;
  push(change: StartedByChange): void;
  /** one spelling for a folder (Windows short names); identity when absent */
  spell?: (p: string) => string;
  log: Logger;
  now?: () => number;
  startWaitMs?: number;
  idleNoticeMs?: number;
  closeWaitMs?: number;
  /** has this session work running in the background? (issue 2147) Absent: not known, and not asked */
  inBackground?(liveId: string): boolean;
  /** is this card's session being opened again after a relaunch? (issue 2148) It has its place already */
  isWaking?(cardId: string): boolean;
  /** what its starter sent this session and it has not taken yet (issue 2377) */
  unreadFrom?(cardId: string): readonly string[];
}

/** A link with one of its optional marks taken off. */
function without(link: StartedBy, mark: 'untold' | 'toldEnded' | 'toldIdle'): StartedBy {
  const next = { ...link };
  delete next[mark];
  return next;
}

/** The modes from the one that grants least to the one that grants most. */
const STRICTEST_FIRST: readonly AutonomyMode[] = ['plan', 'ask', 'auto-edit', 'full-auto'];

/**
 * How much a permission mode lets a session do without asking, least first
 * (issue 1824). NOT `AUTONOMY_MODES`' order, which is the chip's cycle order
 * and puts ask before plan: plan may change nothing at all, so it is the
 * strictest. Used only to keep a started session at or below its starter.
 */
export function modeRank(mode: AutonomyMode): number {
  switch (mode) {
    case 'plan':
      return 0;
    case 'ask':
      return 1;
    case 'auto-edit':
      return 2;
    case 'full-auto':
      return 3;
  }
}

/** The subset the bus host calls. */
export type BusStarts = Pick<StartedSessions, 'start' | 'report' | 'close'>;

/** A close the window has been asked for. */
interface PendingClose {
  byCard: string;
  /** the card being closed */
  cardId: string;
  name: string;
  at: number;
  /** the `close` call still waiting; null once it has been answered */
  settle: ((r: CloseCardResult | null) => void) | null;
  /** the window said the card is closed and the worktree is being removed */
  closedPending?: CloseCardResult;
}

/** Why a worktree stayed, for the session that asked for it to go. */
function keptWords(w: { why: string; detail?: string }): string {
  switch (w.why) {
    case 'not-offered':
      return 'it is not a worktree that the close left empty (it is the main checkout, it is not part of a project, or another session is still working in it)';
    case 'dirty':
      return 'it has uncommitted changes, and switchboard never removes a worktree that would lose work';
    case 'unsaved':
      return 'the user has a file of it open in switchboard with changes that are not saved';
    case 'unreadable':
      return 'git could not say what is in it, so it was left alone';
    case 'still-open':
      return 'a process was still holding the folder';
    case 'no-branch':
      return 'it is on no branch and has commits that are nowhere else, which would be lost with it';
    case 'locked':
      return `it is locked in git, which somebody did on purpose${w.detail ? ` (their reason: ${reasonText(w.detail)})` : ''}`;
    case 'links-out':
      return `it could not be removed, and a linked folder in it could not be put back${w.detail ? ` (${reasonText(w.detail)})` : ''}`;
    case 'folder-left':
      return `git has dropped it, but its folder could not be deleted${w.detail ? ` (${reasonText(w.detail)})` : ''}`;
    case 'refused':
      return `switchboard's removal refused${w.detail ? ` (${reasonText(w.detail)})` : ''}`;
    default:
      return 'the removal did not go through';
  }
}

function label(s: { name: string; id: string }): string {
  return `${cleanSenderName(s.name)} [id ${s.id}]`;
}

/** Git Bash's `/c/Projects/x` as `C:\Projects\x`; anything else unchanged. */
export function nativeFolder(p: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return p;
  const m = /^\/([a-zA-Z])(\/.*)?$/.exec(p);
  return m ? `${m[1].toUpperCase()}:${(m[2] ?? '/').replace(/\//g, '\\')}` : p;
}

/** A prompt that begins with a command: "/review 12", not "/src/app is where it is". */
const SLASH_COMMAND = /^\s*\/([\p{L}\p{N}_][\p{L}\p{N}_:.-]*)(?=\s|$)/u;

const named = (c: { title?: string }): string => (c.title ? `"${cleanSenderName(c.title)}"` : 'a session with no name');

/** Names for a catch-up, a few of them in full. */
const listed = (names: readonly string[]): string =>
  names.slice(0, MAX_NAMED).join(', ') + (names.length > MAX_NAMED ? ` and ${names.length - MAX_NAMED} more` : '');

/** What a starter reads about a session that ended before it had reported, by how it ended (issue 2223). */
function endedWords(why: TearDownWhy | undefined): string {
  if (why === 'restarted' || why === 'switched-ai') {
    return (
      `was STOPPED by the user, who ${why === 'restarted' ? 'restarted it' : 'switched it to another AI'}. It has not reported. It may ` +
      'still carry on with its task and report, so do not start this work again.'
    );
  }
  return (
    `has ENDED without reporting. Its process is gone (${
      why === undefined ? 'it exited or crashed by itself' : 'it exited, crashed, or the user closed or restarted it'
    }), so no report is coming unless the user starts it again.`
  );
}

/** ...and about one the user closed. `item`: the item of its job that ended with it. */
function closedWords(item: string | undefined): string {
  return (
    'is CLOSED, and had not reported. The user closed this worker session. Do not start this work again unless the user asks.' +
    (item === undefined
      ? ''
      : ` Its item "${item}" has ended as cancelled, so do not end it yourself. Leave its branch and its worktree as they are, and ` +
        'go on with the other items. If the user asks for this work again, add a new item for it.')
  );
}

/** The most of a message nobody read that is quoted back to who sent it. */
const UNREAD_QUOTE_MAX = 300;

/** What is said of messages that go with a closed card (issue 2377); undefined for none. */
function unreadWords(texts: readonly string[]): string | undefined {
  if (texts.length === 0) return undefined;
  const last = texts[texts.length - 1].replace(/\s+/g, ' ').trim();
  const quote = last.length > UNREAD_QUOTE_MAX ? `${last.slice(0, UNREAD_QUOTE_MAX)}…` : last;
  return (
    (texts.length === 1
      ? `Your message to it was NOT delivered, and is gone with it: "${quote}".`
      : `Your last ${texts.length} messages to it were NOT delivered, and are gone with it. The last one: "${quote}".`) +
    ' Do not count on that work. Ask the user whether it is still wanted before you start it again.'
  );
}

/**
 * A report its starter gets after the fact. The live report's own framing:
 * begin and end markers nobody can forge, and "@" made harmless. A summary is
 * the worker's words, and must not read as switchboard's or pull a file into
 * the prompt.
 */
function lateReport(id: string, title: string | undefined, reported: WorkerOutcome | undefined, untold: string, closed: boolean): string {
  return formatSiblingPrompt(
    { id, name: title ? cleanSenderName(title) : 'a session with no name' },
    `Report from ${named({ title })}, a session you started` +
      `${closed ? ' (its session has since been closed)' : ''}. Outcome: ${reported ? reported.toUpperCase() : 'UNKNOWN'}.\n\n${untold}`,
    'report',
    markerRef(crypto.randomUUID())
  );
}

/**
 * What a session is told. One that has to wait is told when it can be, and by
 * then the words may be out of date: a function is asked for them at the moment
 * they go in (issue 2194). `undefined` = there is nothing to say any more: the
 * notice is dropped, and its `onLost` runs.
 */
export type NoticeText = string | (() => string | undefined);

interface Notice {
  text: NoticeText;
  onSent?: () => void;
  onLost?: () => void;
  wanted?: () => boolean;
}

/** A PM on a branch switchboard cannot name to git, and that did not name it itself (issue 2355). */
const unusableOwn = (own: string): string =>
  `nothing was started: your own branch is called "${cleanSenderName(own)}", and switchboard starts a new worktree only from a name of ` +
  'plain letters, digits and . _ / + @ -. Tell the user, who can rename the branch (git branch -m), or pass another branch, a tag or a ' +
  'commit as "base"; the commit your folder is on is one';

export class StartedSessions {
  private readonly pending = new Map<string, PendingStart>();
  /** startId → the `start` call waiting to hear the session began */
  private readonly waiting = new Map<string, (r: Began | null) => void>();
  private stopped = false;
  /** starter card → messages it was not ready for, oldest first */
  private readonly outbox = new Map<string, Notice[]>();
  /**
   * The reports that went in to a starter whose turn with them is not known to be over, by
   * starter card (issue 2345). When the user moves it to another AI before that, nobody
   * has acted on them, and the new AI never saw them: they are owed again. One that went
   * in during a turn may be read in the next one, so it is that prompt's own end that
   * counts (`promptsOver`), not the end of a turn.
   */
  private readonly inTurn = new Map<string, { news: KeptNews; promptId: string | undefined }[]>();
  /** starter card → the id of the last message that went in to it */
  private readonly lastPrompt = new Map<string, string>();
  /** worker cards whose starter has been told it ended without reporting */
  private readonly toldEnded = new Set<string>();
  /** how the last run of a started session ended, where that is known (issue 2223); this run of the app only */
  private readonly endedAs = new Map<string, 'itself' | TearDownWhy>();
  /** a card that is closing, as its starter knows it: by then its live session is gone */
  private readonly closingAs = new Map<string, string>();
  /** cards a starter asked to have closed where the window did not answer in time: it may still do it */
  private readonly closeUnsure = new Map<string, { byCard: string; at: number }>();
  /** worker cards whose starter has been told it sat idle, or has it queued to be said */
  private readonly toldIdle = new Set<string>();
  /**
   * Worker cards whose idle notice could not be given (issue 1872): the
   * starter was not running, or the notice waited for it and was dropped. The
   * starter's next catch-up carries it. Gone when the quiet spell is over.
   */
  private readonly idleOwed = new Set<string>();
  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** worker card → the timer for the wait it is in (issue 1824); one notice per wait */
  private readonly heldTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** worker card -> the request its running timer was set for ('' = not known) */
  private readonly heldWatching = new Map<string, string>();
  /** worker card -> the request its starter was last told about */
  private readonly heldTold = new Map<string, string>();
  /** live sessions that have been ready at least once (issue 1821): the first time is when a resumed starter is caught up */
  private readonly seenReady = new Set<string>();
  /** starter card -> the timer for its catch-up */
  private readonly resumeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** jobs whose failed setup has been announced */
  private readonly toldSetup = new Set<string>();
  /** request id → a close the window has been asked for (#1844) */
  private readonly closing = new Map<string, PendingClose>();
  /** `unsentIn`'s questions the window has not answered yet */
  private readonly looks = new Map<string, (r: CloseCardResult | null) => void>();
  /**
   * Builds `start` answered "building" for (issue 1901): job id → the
   * starter's card and the branch, so the claim that card made the worktree
   * can be taken back if the build never makes it. Gone when the job is.
   */
  private readonly builds = new Map<string, { cardId: string; branch: string; discarding?: boolean }>();
  private readonly buildClaimListeners = new Set<(c: BuildClaimChange) => void>();

  constructor(private readonly deps: StartedSessionsDeps) {}

  /**
   * A starter claims the worktree it asked `start_session` to build, or the
   * claim is taken back (issue 1901). Said HERE, not read off the starter's
   * stream: a build can fail before the CLI has even written the "building"
   * answer back, and the drop must never come before the claim.
   */
  onBuildClaim(cb: (c: BuildClaimChange) => void): () => void {
    this.buildClaimListeners.add(cb);
    return () => this.buildClaimListeners.delete(cb);
  }

  private buildClaim(c: BuildClaimChange): void {
    for (const cb of this.buildClaimListeners) {
      try {
        cb(c);
      } catch (err) {
        // fail-open: a maker line is never worth a start
        this.deps.log.warn('started-sessions: a build-claim listener threw', { error: errorText(err) });
      }
    }
  }

  // ── start_session ─────────────────────────────────────────────────────────

  async start(callerId: string, args: Record<string, unknown>): Promise<QueryResult<StartReceipt & PmReceipt>> {
    try {
      return await this.startInner(callerId, args);
    } catch (err) {
      this.deps.log.error('start_session threw', { sessionId: callerId, error: errorText(err) });
      return { ok: false, reason: 'switchboard could not start the session' };
    }
  }

  private async startInner(callerId: string, args: Record<string, unknown>): Promise<QueryResult<StartReceipt & PmReceipt>> {
    const me = this.deps.resolve(callerId);
    const byCard = this.deps.cardIdFor(callerId);
    if (!me.ok || me.value.id !== callerId || !byCard) {
      return { ok: false, reason: 'switchboard could not tell which session is asking' };
    }
    const caller = me.value;
    const gate = this.deps.pm;
    if (!gate || !this.isPm(byCard)) return { ok: false, reason: await this.notAPm(caller, byCard) };

    const rawPrompt = args.prompt;
    if (typeof rawPrompt !== 'string' || rawPrompt.trim() === '') {
      return { ok: false, reason: 'a prompt is required: the task the new session should do, as plain text' };
    }
    const task = normalizeNewlines(rawPrompt);
    if (hasUnsafeControl(task)) {
      return { ok: false, reason: 'the prompt contains control characters; send it again as plain text' };
    }
    if (task.length > START_PROMPT_CAP) {
      return {
        ok: false,
        reason:
          `the prompt is ${task.length.toLocaleString('en-US')} characters, and the limit is ` +
          `${START_PROMPT_CAP.toLocaleString('en-US')}; shorten it, or point the session at a file`,
      };
    }
    const hasFolder = typeof args.folder === 'string' && args.folder.trim() !== '';
    const hasBranch = typeof args.branch === 'string' && args.branch.trim() !== '';
    if (args.name !== undefined && typeof args.name !== 'string') {
      return { ok: false, reason: 'the name must be text' };
    }
    if (args.base !== undefined && typeof args.base !== 'string') {
      return { ok: false, reason: 'the base must be text' };
    }
    {
      const v = args.mode;
      if (v !== undefined && v !== null && (typeof v !== 'string' || v.length > START_SETTING_MAX)) {
        return { ok: false, reason: `the mode must be one of: ${AUTONOMY_MODES.join(', ')}` };
      }
    }
    for (const arg of ['model', 'effort', 'ai'] as const) {
      const v = args[arg];
      // `null` is how some callers spell an optional argument they left out
      if (v === undefined || v === null) continue;
      if (typeof v !== 'string' || v.length > START_SETTING_MAX || hasUnsafeControl(v)) {
        return { ok: false, reason: `the ${arg} must be a short name, as plain text` };
      }
    }

    const saidAi = typeof args.ai === 'string' ? args.ai.trim() : '';
    const namedAi = saidAi ? this.aiNamed(saidAi) : undefined;
    if (saidAi && !namedAi) return { ok: false, reason: await this.unknownAi(saidAi) };

    this.sweep();
    if (this.pending.size >= MAX_PENDING_STARTS) {
      return { ok: false, reason: 'too many sessions are being started at once; try again shortly' };
    }

    // Before the slot is taken and with no await between, so each of ten starts
    // in one breath sees the ones before it.
    const admitted = gate.admit(byCard, args, this.runningFor(byCard), (card) => this.busy(card));
    if (!admitted.ok) return admitted;
    const pm = admitted.value;
    const item = pm.item;
    const twin = [...this.pending.values()].find(
      (p) => item && p.byCard === byCard && p.pm.item?.id === item.id && p.pm.item.purpose === item.purpose
    );
    if (twin) {
      return { ok: false, reason: `a worker session for item "${item?.id}" is already being started ("${twin.title}")` };
    }
    if (pm.inMain ? hasBranch : hasFolder === hasBranch) {
      return {
        ok: false,
        reason: pm.inMain
          ? 'the start command of this job makes its own branch and worktree, so switchboard builds none. Leave out ' +
            '"branch" and "folder": the worker session opens in the project\'s main folder'
          : 'give exactly one of "folder" (an existing worktree of this repository) or "branch" (switchboard ' +
            'builds a new worktree for it)',
      };
    }

    // ── the AI (issue 2344): the one it named, else the one the item's last worker
    // session was on, else the worker default. Never one that nobody asked for:
    // a default this app does not know is refused like a name of the PM's. And a
    // default that is another AI than Claude has to be named: what the PM asks for is
    // what the user reads in the question about this start.
    const byDefault = pm.worker.ai ? this.aiNamed(pm.worker.ai) : CLAUDE_PROVIDER_ID;
    const ai = namedAi ?? pm.lastAi ?? byDefault;
    if (!ai) return { ok: false, reason: `the worker default names an AI that is not here: ${await this.unknownAi(pm.worker.ai ?? '')}` };
    const other = this.otherAi(ai);
    if (other && !namedAi && !pm.lastAi) {
      // the model it named may be the light option's, which can be on another AI than the default
      const model = typeof args.model === 'string' ? args.model.trim().toLowerCase() : '';
      const light = model !== '' && model === pm.light.model.toLowerCase() && model !== pm.worker.model.toLowerCase();
      const want = light ? this.nameOfAi((pm.light.ai ? this.aiNamed(pm.light.ai) : undefined) ?? pm.light.ai ?? CLAUDE_PROVIDER_ID) : other.name;
      return {
        ok: false,
        reason:
          `nothing was started yet. The ${light ? 'light option' : 'worker default'} of this job is on ${want}, and with a worker default on ` +
          `another AI than Claude Code each start has to say which AI it is for: call start_session again as you did, with "ai" set to "${want}"`,
      };
    }
    if (ai !== CLAUDE_PROVIDER_ID) {
      const slash = pm.command ? commandName(pm.command) : SLASH_COMMAND.exec(task)?.[1];
      if (slash) {
        return {
          ok: false,
          reason:
            `nothing was started. ${onlyOnClaude(slash)} ` +
            (pm.command
              ? `It is the start command of this job, so its items cannot be done on ${this.nameOfAi(ai)}. Ask the user whether this item is for Claude Code after all`
              : `Write the task out in plain words for a session on ${this.nameOfAi(ai)}`),
        };
      }
      // it went away since the name was looked up, or since the item's last session was on it
      if (!other) return { ok: false, reason: (await this.deps.ais?.refusal(ai)) ?? (await this.unknownAi(this.nameOfAi(ai))) };
    }

    const byName = cleanSenderName(caller.name);
    const named = typeof args.name === 'string' ? cleanSenderName(args.name.trim()).slice(0, START_NAME_MAX) : '';
    const startId = crypto.randomUUID();
    const words = this.workerWords(byCard, pm, byName, task, other);
    if (!words) return { ok: false, reason: 'switchboard could not put the start command of this job together' };

    // The slot is taken HERE, before the first await. An AI starts its workers
    // in one breath: ten calls that each awaited git before counting would all
    // read "0 running" in their receipts, and slip past the in-flight cap. An
    // unplaced entry (no folder) counts as running and cannot be claimed by a card.
    const held: PendingStart = {
      startId,
      byCard,
      byName,
      task,
      title: named || (hasBranch ? (args.branch as string).trim() : 'worker session'),
      ...words,
      folder: '',
      at: this.now(),
      pm,
      // worker sessions run where the PM does, whatever the user's default AI is
      ai,
      worker: true,
    };
    this.pending.set(startId, held);
    // said at once, and again with its folder: another PM of the project that asks
    // for the same ticket, branch or worktree in the same breath has to see it (issue 2352)
    this.underWay(held, hasBranch ? { branch: (args.branch as string).trim() } : hasFolder ? { folder: nativeFolder((args.folder as string).trim()) } : {});
    let placed: QueryResult<StartReceipt>;
    try {
      placed = await this.place(held, caller, args, hasFolder, named);
    } catch (err) {
      this.drop(held);
      throw err;
    }
    if (!placed.ok) {
      this.drop(held);
      return placed;
    }
    // said whenever it is not what goes without saying
    const onAi = ai !== CLAUDE_PROVIDER_ID || namedAi !== undefined || byDefault !== CLAUDE_PROVIDER_ID ? { ai: this.nameOfAi(ai) } : {};
    const noFinish = other && pm.finish ? { noFinish: pm.finish } : {};
    const asksFirst = other && held.mode !== 'full-auto' ? { asksFirst: true as const } : {};
    return { ok: true, value: { ...placed.value, ...onAi, ...noFinish, ...asksFirst, atOnce: pm.atOnce, ...(item ? { item: item.id } : {}) } };
  }

  /** Why this session may not start one (issue 2258). Never throws: with less known, it says less. */
  private async notAPm(caller: SessionSummary, byCard: string): Promise<string> {
    const project = await Promise.resolve(this.deps.projectPms?.(caller.folder)).catch(() => undefined);
    const cards = this.deps.store.startedCards();
    const mine = cards.filter((c) => c.startedBy.cardId === byCard);
    this.deps.log.info('start_session was refused: the caller is not a PM', { sessionId: caller.id, cardId: byCard });
    return notAPmWords({
      ...(project !== undefined ? { project } : {}),
      handOver: caller.providerId === CLAUDE_PROVIDER_ID && this.deps.dispatched?.(byCard) !== true,
      started: cards.some((c) => c.cardId === byCard),
      earlier: mine.length,
      owing: mine.filter((c) => !c.startedBy.reported).length,
    });
  }

  /** Is this card a PM session? Never throws; unreadable is no. */
  private isPm(cardId: string | null): boolean {
    try {
      return !!cardId && this.deps.pm?.isPm(cardId) === true;
    } catch (err) {
      this.deps.log.warn('started-sessions: reading a PM role threw', { error: errorText(err) });
      return false;
    }
  }

  /** Nothing comes of this start. */
  private drop(p: PendingStart): void {
    // already gone: a later start may be under way for the same item
    if (this.pending.delete(p.startId)) this.underWay(p);
  }

  /** The item says that a session is on its way, so that a quit in the middle of it is not lost (issue 2148). */
  private underWay(p: PendingStart, at?: { folder?: string; branch?: string }): void {
    try {
      this.deps.pm?.startUnderWay(p.byCard, p.pm, at && { name: p.title, ...at });
    } catch (err) {
      this.deps.log.warn('started-sessions: noting a start on its item threw', { error: errorText(err) });
    }
  }

  /** A PM session's worker gets the brief and its item too; without them it still gets its task. */
  private workerWords(byCard: string, pm: PmStart, byName: string, task: string, other?: WorkerAi): WorkerWords | null {
    try {
      const words = this.deps.pm?.workerPromptFor(byCard, pm, byName, task, ...(other ? [other] : []));
      if (words) return words;
    } catch (err) {
      this.deps.log.error('started-sessions: a worker brief could not be put together', { error: errorText(err) });
    }
    // not with a start command: the project chose how its items are done, and
    // doing one some other way is worse than not starting
    return pm.command ? null : { prompt: startPrompt(byName, task) };
  }

  /** What a session on another AI is told about it; undefined for Claude, and when it is not set up. Never throws. */
  private otherAi(ai: string | undefined): WorkerAi | undefined {
    if (ai === undefined || ai === CLAUDE_PROVIDER_ID) return undefined;
    try {
      return this.deps.ais?.words(ai);
    } catch (err) {
      this.deps.log.warn('started-sessions: reading an AI threw', { ai, error: errorText(err) });
      return undefined;
    }
  }

  /** The AI somebody means by this name; undefined = none that is set up here. */
  private aiNamed(said: string): string | undefined {
    if (said.toLowerCase() === CLAUDE_PROVIDER_ID) return CLAUDE_PROVIDER_ID;
    return this.deps.ais?.idOf(said);
  }

  private nameOfAi(ai: string): string {
    return this.deps.ais?.nameOf(ai) ?? ai;
  }

  private async unknownAi(said: string): Promise<string> {
    return (await this.deps.ais?.unknown(said)) ?? 'nothing was started: sessions can be started on Claude Code only';
  }

  /** Everything `start` awaits. A refusal here gives the slot back (the caller does it). */
  private async place(
    held: PendingStart,
    caller: SessionSummary,
    args: Record<string, unknown>,
    hasFolder: boolean,
    named: string
  ): Promise<QueryResult<StartReceipt>> {
    const { startId, byCard } = held;
    const callerId = caller.id;

    // ── is its AI there, and signed in? (issue 2344) Claude is not asked for a PM that runs on it ──
    const ai = held.ai ?? CLAUDE_PROVIDER_ID;
    if (ai !== CLAUDE_PROVIDER_ID || caller.providerId !== CLAUDE_PROVIDER_ID) {
      const no = await this.deps.ais?.refusal(ai);
      if (no) return { ok: false, reason: no };
    }

    // ── the model and effort, checked before anything is built (#1809) ──
    const wanted = await this.pmSettingsFor(caller, args, held.pm, held);
    if (!wanted.ok) return wanted;
    const settings = wanted.value;
    if (settings) held.settings = settings;

    // ── the permission mode: the starter's, or a stricter one it asked for (issue 1824) ──
    const moded = this.modeFor(callerId, this.withPmMode(callerId, args, held.pm));
    if (!moded.ok) return moded;
    const mode = moded.value.mode;
    const refused = this.modeRefused(held.ai, mode);
    if (refused) return { ok: false, reason: `nothing was started. ${refused}. Tell the user, and do not start it on another AI unless they say so` };
    if (mode) held.mode = mode;
    // The user's allow-all goes with the starter's own mode, never with a
    // stricter one the starter picked: that is asking for exactly that mode.
    // Naming its own mode is not picking one.
    const allowAll = moded.value.own && this.allowAllNow(callerId);
    if (allowAll) held.allowAll = true;
    const asked = {
      ...(settings ? { settings } : {}),
      ...(mode ? { mode } : {}),
      ...(allowAll ? { allowAll: true } : {}),
    };

    const baseArg = typeof args.base === 'string' ? args.base.trim() : '';
    // Asked right before something is opened or built: Pause may have been pressed
    // while this start was being checked. From there on it is under way (issue 2147).
    const onHold = (): string | undefined => (held.pm.item ? this.deps.pm?.onHold(byCard, ai) : undefined);

    // ── an existing worktree ──
    const inMain = held.pm.inMain === true;
    if (hasFolder || inMain) {
      const trees = await this.deps.worktrees(caller.folder).catch(() => null);
      if (!trees) {
        return {
          ok: false,
          reason: 'this session is not working in a git repository, so there are no worktrees to start a session in',
        };
      }
      const main = inMain ? await this.mainFolder(caller.folder, trees) : undefined;
      const want = this.key(hasFolder ? nativeFolder((args.folder as string).trim()) : (main ?? ''));
      const hit = trees.find((t) => this.key(t.path) === want);
      if (inMain && (!main || (hit && this.key(main) !== want))) {
        return {
          ok: false,
          reason: main
            ? `the start command of this job makes its own worktree, so its worker sessions open in the project's main folder, ${main}. Leave out "folder"`
            : "switchboard could not tell which folder is the project's main one, and this job's start command has to start there",
        };
      }
      // a start command makes the branch itself, and is told which one to start from
      const came = await this.cameFrom(held, caller.folder, inMain ? { command: true } : {});
      if (!came.ok) return came;
      const from = came.value.said ? { from: came.value.said } : {};
      if (!hit) {
        const have = trees.map((t) => t.path).join(', ');
        return {
          ok: false,
          reason:
            'that folder is not a worktree of this repository. A session can only be started in one of its ' +
            `worktrees: ${have}. To make a new one, pass "branch" instead`,
        };
      }
      // Who is already running there (issue 1821). A person starting a second
      // session in a busy folder is asked first; nobody is here to ask, and an
      // unanswered question would block the start, so it is started and the
      // starter is told. Read BEFORE the new one exists, so it is not counted.
      // Not with a start command that makes its own worktree: several are meant
      // to begin in the main folder, and the PM session was told so.
      const sharing = inMain ? [] : this.sharing(hit.path, callerId, trees, held);
      const shared = sharing.length > 0 ? { sharing } : {};
      const title = named || (inMain && held.pm.item?.id) || path.basename(hit.path) || 'worker session';
      held.title = title;
      held.folder = hit.path;
      const wait = onHold();
      if (wait) return { ok: false, reason: wait };
      // with the branch it is on, which another PM may ask for by name
      this.underWay(held, { folder: hit.path, ...(hit.branch ? { branch: hit.branch } : {}) });
      const began = await this.askWindow(held);
      const count = this.runningFor(byCard);
      if (began === 'no-window') {
        return { ok: false, reason: 'no switchboard window is open to show the new session in' };
      }
      if (began) {
        const s = this.deps.resolve(began.liveId);
        return {
          ok: true,
          value: {
            state: 'started',
            tasked: began.sent,
            name: title,
            folder: hit.path,
            session: { id: began.liveId, name: s.ok ? s.value.name : title },
            running: count,
            ...asked,
            ...from,
            ...shared,
            ...(began.problems.length > 0 ? { settingsProblems: began.problems } : {}),
            ...(began.noCommand !== undefined ? { noCommand: began.noCommand } : {}),
          },
        };
      }
      return { ok: true, value: { state: 'starting', name: title, folder: hit.path, running: count, ...asked, ...from, ...shared } };
    }

    // ── a new worktree ──
    const branch = (args.branch as string).trim();
    const project = await this.deps.projectFor(caller.folder).catch(() => null);
    if (!project) {
      return {
        ok: false,
        reason:
          'this repository is not open as a project in switchboard, so switchboard cannot build a worktree ' +
          'for it. Ask the user to open it as a project, or pass "folder" with an existing worktree',
      };
    }
    const branches = await this.deps.branches(caller.folder).catch(() => null);
    const exists = branches?.local.includes(branch) === true;
    const came = await this.cameFrom(held, caller.folder, { branch, isNew: !exists, base: baseArg, branches });
    if (!came.ok) return came;
    const { base } = came.value;
    const from = came.value.said ? { from: came.value.said } : {};
    const title = named || branch;
    const wait = onHold();
    if (wait) return { ok: false, reason: wait };
    this.underWay(held, { branch });
    const job = await this.deps
      .startJob({
        projectId: project.id,
        branch,
        newBranch: !exists,
        ...(!exists && base ? { base } : {}),
        title,
        runSetup: true,
        startId,
      })
      .catch(() => null);
    if (!job) {
      return {
        ok: false,
        reason:
          'switchboard could not start building a worktree for that branch: the branch or base name is not ' +
          'usable, or too many worktrees are being built at once',
      };
    }
    // A build that failed at once has already come through `jobChanged`, which
    // found the entry by its start id, told the starter and dropped it.
    if (this.pending.get(startId) !== held) {
      return { ok: false, reason: 'the worktree for that branch could not be made; switchboard has sent you what git said' };
    }
    held.title = job.title;
    held.jobId = job.id;
    held.folder = job.path;
    this.underWay(held, { branch, folder: job.path });
    this.deps.log.info('start_session: building a worktree', { from: callerId, jobId: job.id });
    // the starter is the worktree's maker from now (issue 1884), until the
    // build says otherwise (issue 1901, `jobChanged`)
    this.builds.set(job.id, { cardId: byCard, branch });
    while (this.builds.size > MAX_PENDING_STARTS) this.builds.delete(this.builds.keys().next().value as string);
    this.buildClaim({ cardId: byCard, branch, made: true });
    return {
      ok: true,
      value: {
        state: 'building',
        name: job.title,
        folder: job.path,
        branch,
        running: this.runningFor(byCard),
        ...asked,
        ...from,
      },
    };
  }

  /**
   * Which branch the work comes from and goes back to (issue 2355), written on the
   * held start: its worker is told, and its item keeps it.
   *
   * A PM in the project's MAIN folder: the base the project has, as ever. A PM in a
   * WORKTREE: the branch it is on, as origin has it (a pull request goes against
   * that one, and what was merged since is only there), else its own copy. A
   * `base` the PM names goes first for the START; the item belongs on the PM's
   * branch all the same, and goes back there. It is refused when the PM does not
   * know that its branch was switched, and when that branch is not there any more:
   * a new worktree from the project's base instead would be the wrong work, unseen.
   *
   * `branch`: a worktree is to be made for it. Neither that nor `command`: the
   * session opens in a worktree that is there, so nothing starts from anything.
   */
  private async cameFrom(
    held: PendingStart,
    folder: string,
    at: { command?: boolean; branch?: string; isNew?: boolean; base?: string; branches?: ProjectBranches | null }
  ): Promise<QueryResult<{ base?: string; said?: StartFrom }>> {
    const { pm, byCard } = held;
    const work = pm.item !== undefined && pm.item.purpose === 'work';
    const makes = at.command === true || at.isNew === true;
    // the build runs in the project's main folder, where "HEAD" is another commit than in the PM's
    const here = at.base === 'HEAD' || at.base === '@';
    let named = here ? undefined : at.base || undefined;
    let own: string | undefined;
    try {
      const start = makes && !named ? this.deps.pm?.startsFrom(byCard) : undefined;
      if (start && !start.ok) return start;
      own = start ? start.value.own : this.deps.pm?.ownBranch(byCard);
    } catch (err) {
      this.deps.log.warn('started-sessions: reading the branch of a PM threw', { error: errorText(err) });
    }
    // in the project's main folder that word is right as it is
    if (here && !own) named = at.base;
    // the item goes on where an earlier worker session began it
    const began = at.isNew ? undefined : pm.had?.own;
    // for a session in a worktree that is there, only what its item will say depends on this
    const branches =
      at.branches !== undefined
        ? at.branches
        : own || began || (work && !at.command)
          ? await this.deps.branches(folder).catch(() => null)
          : null;
    if (own && branches) own = spelledAs(own, branches.local, process.platform);
    if (own && at.branch === own) {
      return {
        ok: false,
        reason: `"${own}" is the branch you work on yourself, and git checks a branch out in one worktree at a time. Give the item a branch of its own`,
      };
    }
    if (own && makes && !named) {
      if (!branches) {
        return { ok: false, reason: `git could not list the branches, so switchboard cannot tell whether "${own}" is still there. Try again shortly` };
      }
      if (!branches.local.includes(own)) {
        return {
          ok: false,
          reason:
            `the branch your folder is on, "${own}", is not there any more: it was deleted. Nothing was started. Tell the user; ` +
            'if they say what to start from instead, pass that as "base"',
        };
      }
      if (!at.command && !isRev(own)) return { ok: false, reason: unusableOwn(own) };
    }
    if (own && named?.includes('@{')) {
      return {
        ok: false,
        reason: `"${cleanSenderName(named)}" is another commit from one day to the next. Pass a branch, a tag or a commit as "base", or leave it out to start from "${own}"`,
      };
    }
    const there = own ? remoteRefOf(own, branches?.remote ?? []) : undefined;
    const mine = (here ? undefined : there) ?? own;
    const base = !makes
      ? undefined
      : named || (mine ?? (at.command ? undefined : (branches?.projectBase ?? branches?.defaultBase ?? undefined)));
    const remotes =
      own || began || (work && !at.command) ? ((await this.deps.remotes?.(folder).catch(() => null)) ?? null) : null;
    const canPush = remotes !== null && remotes.length > 0;
    // a PM's own branch is where its items go, whatever they started from. For one in the
    // main folder, a base that somebody chose says nothing of where the pull request goes.
    const target =
      own ?? (named ? undefined : ((d) => (d ? prTarget(d, remotes ?? []) : undefined))(branches?.projectBase ?? branches?.defaultBase));
    const into = pm.prs && canPush ? target : undefined;
    const from: ItemFrom = {
      // a start command makes its branch itself: that it did as it was told is not known
      ...(base && !at.command ? { base } : {}),
      ...(into && !at.command ? { into } : {}),
      ...(own ? { own } : {}),
    };
    const gone = began !== undefined && branches !== null && refOfBranch(began, branches) === undefined;
    if (gone) pm.gone = true;
    if (remotes?.length === 0) pm.noRemote = true;
    if (Object.keys(from).length > 0 || began) {
      if (Object.keys(from).length > 0) pm.from = from;
      const words = own || began ? this.workerWords(byCard, pm, held.byName, held.task, this.otherAi(held.ai)) : undefined;
      if (words === null) return { ok: false, reason: 'switchboard could not put the start command of this job together' };
      Object.assign(held, words);
    }
    if (gone) return { ok: true, value: { ...(base ? { base } : {}), said: { own: began, gone } } };
    if (!own) return { ok: true, value: base ? { base } : {} };
    const unpushed = makes && there && base === there ? await this.deps.countNotOn?.(folder, own, there).catch(() => null) : null;
    return {
      ok: true,
      value: {
        ...(base ? { base } : {}),
        said: {
          own,
          ...(base ? { base } : {}),
          ...(unpushed ? { unpushed } : {}),
          ...(canPush && branches && !there ? { notOnRemote: true as const } : {}),
        },
      },
    };
  }

  /** The project's main folder, as one of its worktrees; the first in git's list when the project's own is not there. */
  private async mainFolder(folder: string, trees: readonly { path: string }[]): Promise<string | undefined> {
    const project = await this.deps.projectFor(folder).catch(() => null);
    const primary = project?.primaryPath ? this.key(project.primaryPath) : undefined;
    return (trees.find((t) => this.key(t.path) === primary) ?? trees[0])?.path;
  }

  /**
   * The permission mode a started session begins in (issue 1824).
   *
   * THE STARTER'S OWN MODE, unless it asked for a stricter one. A worker that
   * always began in ask, started by a session the user had put in
   * full-auto and then left alone, waited five minutes on every prompt for
   * somebody who was not there. So the worker inherits what the user already
   * gave the session that started it.
   *
   * NEVER LOOSER THAN THE STARTER'S. `start_session` must not be a way for a
   * session to hand out a permission the user did not give it. The order is
   * `modeRank`: plan grants the least, then ask, auto-edit, full-auto.
   *
   * The starter's mode not readable (no `modeOf`, or it answered null): the
   * worker begins in ask as it always did, and a mode that was asked for is
   * refused, since it cannot be checked against anything.
   */
  private modeFor(
    callerId: string,
    args: Record<string, unknown>
  ): QueryResult<{ mode?: AutonomyMode; own: boolean }> {
    const raw = typeof args.mode === 'string' ? args.mode.trim().toLowerCase() : '';
    if (raw && !isAutonomyMode(raw)) {
      return {
        ok: false,
        reason: `"${cleanSenderName(raw)}" is not a permission mode. From strictest to loosest the modes are: ${STRICTEST_FIRST.join(', ')}`,
      };
    }
    // not wired at all (a test, an older caller): no mode is decided here
    if (!this.deps.modeOf) return { ok: true, value: { own: false } };
    const starter = this.modeNow(callerId);
    if (!starter) {
      if (!raw) return { ok: true, value: { mode: 'ask', own: false } };
      return {
        ok: false,
        reason:
          'switchboard could not read which permission mode this session is in, so it cannot check the mode ' +
          'you asked for. Leave "mode" out and the new session starts in ask',
      };
    }
    if (!raw || raw === starter) return { ok: true, value: { mode: starter, own: true } };
    const want = raw as AutonomyMode;
    if (modeRank(want) > modeRank(starter)) {
      const allowed = STRICTEST_FIRST.filter((m) => modeRank(m) <= modeRank(starter));
      return {
        ok: false,
        reason:
          `you are in ${starter} mode, and a session you start cannot have more permission than you do. ` +
          `It can start in: ${allowed.join(', ')}. Leave "mode" out to start it in ${starter}`,
      };
    }
    return { ok: true, value: { mode: want, own: false } };
  }

  /**
   * The mode for a PM session's workers (issue 2143), when the PM named none:
   * the setting, or the PM's own where that is stricter. A setting is not a
   * request to be refused: a user who picked auto-edit for workers and runs one
   * PM session in ask gets ask, not a job that cannot start.
   */
  private withPmMode(callerId: string, args: Record<string, unknown>, pm: PmStart): Record<string, unknown> {
    if (pm.mode === 'same' || (typeof args.mode === 'string' && args.mode.trim() !== '')) return args;
    const own = this.modeNow(callerId);
    return own && modeRank(pm.mode) < modeRank(own) ? { ...args, mode: pm.mode } : args;
  }

  /** The mode a session is in now; null when it cannot be read. Never throws. */
  private modeNow(liveId: string): AutonomyMode | null {
    try {
      return this.deps.modeOf?.(liveId) ?? null;
    } catch (err) {
      this.deps.log.warn('started-sessions: reading a permission mode threw', { error: errorText(err) });
      return null;
    }
  }

  /** Whether a session holds the user's allow-all now. Never throws; unreadable is no. */
  private allowAllNow(liveId: string): boolean {
    try {
      return this.deps.allowAllOf?.(liveId) === true;
    } catch (err) {
      this.deps.log.warn('started-sessions: reading an allow-all grant threw', { error: errorText(err) });
      return false;
    }
  }

  /** Why a session of a PM's cannot run on this AI in this mode (issue 2430); undefined = it can. */
  private modeRefused(ai: string | undefined, mode: AutonomyMode | undefined): string | undefined {
    if (ai === undefined || ai === CLAUDE_PROVIDER_ID || this.deps.modeAllowed?.(ai, mode ?? 'ask')) return undefined;
    return `${noLimitsWords(this.nameOfAi(ai))}, and in full-auto only. This session would be in ${mode ?? 'ask'} mode`;
  }

  /**
   * What a start may still have at the moment a card takes it (issue 1824).
   *
   * The mode and the allow-all were decided when the starter asked, and a
   * card can take the start minutes later (a worktree build). In between the
   * user may have taken allow-all back, or the starter may have moved to a
   * stricter mode or gone. So both are checked again here, against the
   * starter as it is NOW, and only ever tightened: the stricter of the two
   * modes, allow-all only if the starter still holds it and the mode did not
   * move. A starter that is gone leaves at most ask, with no allow-all.
   */
  private capped(p: PendingStart): PendingStart {
    if (!p.mode) return p;
    const starterLive = this.deps.liveIdFor(p.byCard);
    const cap = (starterLive ? this.modeNow(starterLive) : null) ?? 'ask';
    const mode = modeRank(p.mode) <= modeRank(cap) ? p.mode : cap;
    const allowAll = p.allowAll === true && mode === p.mode && !!starterLive && this.allowAllNow(starterLive);
    if (mode === p.mode && allowAll === (p.allowAll === true)) return p;
    this.deps.log.info('a start was tightened: its starter has less permission now than when it asked', {
      startId: p.startId,
      asked: p.mode,
      now: mode,
    });
    const next: PendingStart = { ...p, mode };
    if (allowAll) next.allowAll = true;
    else delete next.allowAll;
    return next;
  }


  /**
   * The model and effort a start asked for, checked against what the caller's
   * own AI offers (#1809). Nothing asked for is `undefined` and reads nothing.
   *
   * CHECKED HERE, NOT LEFT TO THE NEW SESSION. A starter that asked for
   * the cheap model and got the default is the failure these arguments exist
   * to prevent, and by the time the new session could refuse a name a worktree
   * may have been built for it. So a name the install does not offer is
   * refused up front, and the refusal names the ones it does. (The CLI also
   * answers `success` to an effort level it does not know and changes
   * nothing; `claude-effort.ts`.)
   *
   * The caller's list stands in for the new session's: a started session runs
   * on the same install. A PM on another AI has no such list (issue 2345): then that
   * of any running session on Claude does, and with none the name goes in unchecked.
   * Where that guess is wrong, the session itself has the last word when it starts (`applyStartSettings`), and the starter is told.
   *
   * AN EFFORT GIVEN ALONE IS NOT CHECKED AGAINST ANY ONE MODEL (issue 1860).
   * It is for the user's default model, and the list cannot say which that is:
   * its `default` entry is not it when the user has pinned a model in Claude
   * Code's settings, and a refusal made on that guess is one nobody catches.
   * So the level only has to be one SOME offered model takes, which still
   * stops a misspelling before a worktree is built for it; whether the real
   * default takes it is the session's to answer, and a level it lacks is
   * reported as not taken.
   */
  private async settingsFor(
    caller: Pick<SessionSummary, 'id' | 'providerId'>,
    args: Record<string, unknown>,
    ai: string = CLAUDE_PROVIDER_ID
  ): Promise<QueryResult<StartSettings | undefined>> {
    const askedModel = typeof args.model === 'string' ? args.model.trim() : '';
    const askedEffort = typeof args.effort === 'string' ? args.effort.trim() : '';
    if (!askedModel && !askedEffort) return { ok: true, value: undefined };
    const onClaude = ai === CLAUDE_PROVIDER_ID;
    const byClaude = caller.providerId === CLAUDE_PROVIDER_ID;
    const who = onClaude ? 'this install' : this.nameOfAi(ai);
    let offers: StartOffer[] | null = null;
    try {
      offers = (await (onClaude && byClaude ? this.deps.offers?.(caller.id) : this.deps.ais?.offers(ai))) ?? null;
    } catch {
      offers = null;
    }
    if (!offers || offers.length === 0) {
      if (onClaude && !byClaude) {
        this.deps.log.info('started-sessions: no session on Claude runs, so a model goes in unchecked', { model: askedModel, effort: askedEffort });
        return { ok: true, value: { ...(askedModel ? { model: askedModel } : {}), ...(askedEffort ? { effort: askedEffort } : {}) } };
      }
      return {
        ok: false,
        reason:
          `switchboard could not read which models ${onClaude ? "this session's AI" : who} offers, so it cannot check the model or ` +
          'effort you asked for. Leave "model" and "effort" out to start the session on the defaults',
      };
    }
    const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
    let entry: StartOffer | undefined;
    if (askedModel) {
      entry = offers.find((o) => same(o.value, askedModel));
      if (!entry) {
        return {
          ok: false,
          reason:
            `"${cleanSenderName(askedModel)}" is not a model ${who} offers. The ones it offers: ` +
            `${offers.map((o) => cleanSenderName(o.value)).join(', ').slice(0, 600)}`,
        };
      }
    }
    if (!askedEffort) return { ok: true, value: entry ? { model: entry.value } : undefined };
    // no model asked for: every level any offered model takes (issue 1860)
    const efforts = entry ? entry.efforts : [...new Set(offers.flatMap((o) => o.efforts))];
    const onName = entry ? `the model ${entry.value}` : `any model ${who} offers`;
    if (efforts.length === 0) {
      return {
        ok: false,
        reason: entry
          ? `${onName} has no effort levels, so an effort cannot be chosen for it. Leave "effort" out`
          : `no model ${who} offers has effort levels, so an effort cannot be chosen. Leave "effort" out`,
      };
    }
    const level = efforts.find((l) => same(l, askedEffort));
    if (!level) {
      return {
        ok: false,
        reason:
          `"${cleanSenderName(askedEffort)}" is not an effort level ${onName} takes. ` +
          `${entry ? 'The ones it takes' : 'The ones its models take'}: ${efforts.join(', ')}`,
      };
    }
    return { ok: true, value: { ...(entry ? { model: entry.value } : {}), effort: level } };
  }

  /**
   * `settingsFor` for a PM session (issue 2143): what it left out comes from
   * Settings. What it ASKED for is checked and refused as ever. A default that
   * this install does not offer is not its mistake and must not stop a job
   * nobody is watching: the session starts without it, and the PM is told.
   */
  private async pmSettingsFor(
    caller: Pick<SessionSummary, 'id' | 'providerId'>,
    args: Record<string, unknown>,
    pm: PmStart,
    held: PendingStart
  ): Promise<QueryResult<StartSettings | undefined>> {
    const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
    const asked = { model: text(args.model), effort: text(args.effort) };
    const ai = held.ai ?? CLAUDE_PROVIDER_ID;
    // a choice is of the AI it was made for, and says nothing of another one (issue 2344)
    const aiOf = (c: ModelChoice): string | undefined => (c.ai ? this.aiNamed(c.ai) : CLAUDE_PROVIDER_ID);
    const names = (c: ModelChoice): boolean => c.model !== '' && c.model.toLowerCase() === asked.model.toLowerCase();
    const same = (c: ModelChoice): boolean => aiOf(c) === ai && names(c);
    const worker = aiOf(pm.worker) === ai ? pm.worker : { model: '', effort: '' };
    // a model it picked brings the effort Settings has beside that model, if any
    const from = !asked.model || same(pm.worker) ? worker : same(pm.light) ? pm.light : undefined;
    let model = asked.model || worker.model;
    const effort = asked.effort || from?.effort || '';
    const drop = (what: string, reason: string): void => {
      this.deps.log.warn('started-sessions: a worker default from Settings was not used', { what, reason });
      (held.notes ??= []).push(`the worker default ${what} in Settings could not be used (${reason}), so it runs without it`);
    };
    if (!asked.model && model) {
      const alone = await this.settingsFor(caller, { model }, ai);
      if (!alone.ok) {
        drop(`model "${model}"`, alone.reason);
        model = '';
      }
    }
    const both = await this.settingsFor(caller, { model, effort }, ai);
    if (!both.ok && asked.model) {
      // the light option of another AI, passed without that AI
      const owner = [pm.light, pm.worker].filter(names).map(aiOf).find((a) => a !== undefined && a !== ai);
      if (owner) {
        return {
          ok: false,
          reason: `${both.reason}. The settings have "${cleanSenderName(asked.model)}" for ${this.nameOfAi(owner)}: pass "ai" as well to use it there`,
        };
      }
    }
    if (both.ok || asked.effort || !effort) return both;
    const bare = await this.settingsFor(caller, { model }, ai);
    // with the model refused as well, that is the refusal to give
    if (bare.ok) drop(`effort "${effort}"`, both.reason);
    return bare;
  }

  /** Ask the window for the card and wait, briefly, for its session to begin. */
  private askWindow(held: PendingStart): Promise<Began | null | 'no-window'> {
    return new Promise((resolve) => {
      let done = false;
      const settle = (r: Began | null | 'no-window'): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.waiting.delete(held.startId);
        resolve(r);
      };
      const timer = setTimeout(() => settle(null), this.deps.startWaitMs ?? START_WAIT_MS);
      timer.unref?.();
      // registered before the push, for the reason `delivery.hold` gives
      this.waiting.set(held.startId, settle);
      let pushed = false;
      try {
        pushed = this.deps.pushCard({ startId: held.startId, folder: held.folder, title: held.title });
      } catch (err) {
        this.deps.log.error('start_session: asking the window threw', { error: errorText(err) });
      }
      if (!pushed) settle('no-window');
    });
  }

  /** `sessions:create` asking whether this card is a started one. Does not spend it. */
  /**
   * The id comes from the window, so it is checked against what main decided:
   * the card must be opening in the folder the start was for, and must not
   * already be a started session (whose link, and report, it would overwrite).
   */
  peek(startId: unknown, folder?: unknown, cardId?: unknown): PendingStart | undefined {
    if (typeof startId !== 'string' || startId === '') return undefined;
    const p = this.pending.get(startId);
    if (!p || !p.folder || p.claimed) return undefined;
    if (this.expired(p)) {
      this.expire(p);
      return undefined;
    }
    if (typeof folder !== 'string' || this.key(folder) !== this.key(p.folder)) {
      this.deps.log.warn('a card asked for a start that was for another folder; ignored', { startId });
      return undefined;
    }
    if (typeof cardId !== 'string' || this.deps.store.cardStartedBy(cardId)) {
      this.deps.log.warn('a card that was already started asked for another start; ignored', { startId });
      return undefined;
    }
    const start = this.capped(p);
    // The worktree may have taken half an hour to build. In that time the PM can have
    // got stricter, and this AI has no such mode; or the user took the AI away, and
    // the card would open on their usual one instead (issue 2344).
    const refused = this.modeRefused(start.ai, start.mode);
    const gone = start.ai !== undefined && start.ai !== CLAUDE_PROVIDER_ID && !this.otherAi(start.ai);
    if (refused || gone) {
      this.drop(p);
      const why = gone ? `${this.nameOfAi(start.ai ?? '')} is not set up here any more` : `your own mode is stricter now. ${refused}`;
      this.tell(
        p.byCard,
        `[switchboard: the session "${p.title}" that you asked for was NOT given its task: ${why}. ` +
          'No report is coming. Tell the user, and do not start the work on another AI unless they say so.]'
      );
      return undefined;
    }
    return start;
  }

  /**
   * A card has taken this start and is about to set its session up (#1809).
   * `began` comes later, after the model and effort have been applied, and no
   * second card may take the same start in between.
   */
  claim(startId: string): void {
    const p = this.pending.get(startId);
    if (p) p.claimed = true;
  }

  private expired(p: PendingStart): boolean {
    // a claimed start is being set up right now and `began` is on its way:
    // dropping it here would leave a worker with a task and no link
    if (p.claimed) return false;
    return this.now() - p.at > (p.jobId ? PENDING_BUILD_TTL_MS : PENDING_START_TTL_MS);
  }

  /** A start nobody claimed in time: dropped, and whoever asked is told, since they were promised news. */
  private expire(p: PendingStart): void {
    this.drop(p);
    this.deps.log.warn('a start was never claimed by a card; dropped', { startId: p.startId, by: p.byCard });
    this.tell(
      p.byCard,
      `[switchboard: the session "${p.title}" that you asked for was NEVER started: its card did not open, or ` +
        'could not start. Nothing is running for it and no report is coming. Start it again if it is still needed.]'
    );
  }

  /**
   * The session is live: spend the start, save the link, tell the window.
   * `sent` is whether the first prompt went in; when it did not, the starter
   * is told, because a started session with no task will never report.
   * `noCommand`: nothing was sent, because its AI does not have this command.
   */
  began(
    startId: string,
    cardId: string,
    liveId: string,
    sent: boolean,
    setup: readonly string[] = [],
    noCommand?: string
  ): void {
    const p = this.pending.get(startId);
    if (!p) return;
    const problems = [...(p.notes ?? []), ...setup];
    this.pending.delete(startId);
    if (p.jobId) this.toldSetup.delete(p.jobId);
    const by: StartedBy = {
      cardId: p.byCard,
      name: p.byName,
      at: new Date(this.now()).toISOString(),
      // idle for good unless the user types into it: it must not hold one of
      // the PM session's places, and may be closed and started again
      ...(noCommand !== undefined ? { reported: 'blocked' as const, noTask: true as const } : {}),
    };
    try {
      const kept = this.deps.store.setCardStartedBy(cardId, by);
      this.deps.push({ cardId, startedBy: kept });
    } catch (err) {
      this.deps.log.error('could not save who started a session', { cardId, error: errorText(err) });
    }
    try {
      this.deps.pm?.workerBegan(p.byCard, p.pm, cardId, p.title, noCommand, p.jobId !== undefined);
    } catch (err) {
      this.deps.log.error('could not tie a worker session to its item', { cardId, error: errorText(err) });
    }
    this.deps.log.info('session started by a session', {
      cardId,
      sessionId: liveId,
      by: p.byCard,
      sent,
      ...(p.settings ? { settings: describeStartSettings(p.settings), notTaken: problems.length } : {}),
    });
    // a new process on this card may end without reporting like any other
    this.toldEnded.delete(cardId);
    const waiter = this.waiting.get(startId);
    // the `start` call is still waiting: its receipt says whether the task went in
    if (waiter) waiter({ liveId, sent, problems: [...problems], ...(noCommand !== undefined ? { noCommand } : {}) });
    else {
      if (noCommand !== undefined) {
        this.tell(p.byCard, `[switchboard: the session "${p.title}" that you started is open. ${noCommandNote(noCommand)}]`);
      } else if (!sent) {
        this.tell(
          p.byCard,
          `[switchboard: the session "${p.title}" that you started is open, but it would not take its task, so it ` +
            'is sitting idle and will not report. Send it the task with send_to_session.]'
        );
      }
      // nobody is waiting for a receipt to say it (a worktree build, or a slow
      // start): the starter asked for something it did not get, and is told
      if (problems.length > 0) {
        this.tell(
          p.byCard,
          `[switchboard: the session "${p.title}" that you started is running, but not all of what you asked ` +
            `it to run on is in place: ${problems.join('; ')}. If that matters, tell the user.]`
        );
      }
    }
  }

  /**
   * Whether a build `start` claimed still made its worktree (issue 1901).
   * Failed: git made nothing, the claim goes. Discarded (a failed setup the
   * user threw away): the worktree is gone, the claim goes. Ready, started,
   * started anyway after a failed setup, or dismissed with its worktree kept:
   * the worktree is there and the starter made it, the claim stays.
   */
  private buildEnded(job: WorktreeJob): void {
    const b = this.builds.get(job.id);
    if (!b) return;
    const drop = (why: string): void => {
      this.builds.delete(job.id);
      this.deps.log.info('a worktree build made nothing; its starter is not its maker', { jobId: job.id, why });
      this.buildClaim({ cardId: b.cardId, branch: b.branch, made: false });
    };
    switch (job.phase) {
      case 'failed':
        return drop('failed');
      case 'discarding':
        b.discarding = true;
        return;
      case 'setup-failed':
        // a discard that stopped part-way leaves the worktree where it was
        b.discarding = false;
        return;
      case 'done':
        if (b.discarding) return drop('discarded');
        this.builds.delete(job.id);
        return;
      case 'noted':
        // started, with warnings kept on the card: the worktree is there
        this.builds.delete(job.id);
        return;
      default:
        return;
    }
  }

  /** A worktree job changed: a build that failed is news for whoever asked for it. */
  jobChanged(job: WorktreeJob): void {
    try {
      this.buildEnded(job);
    } catch (err) {
      this.deps.log.warn('started-sessions: reading a build for its maker threw', { error: errorText(err) });
    }
    try {
      // by the start id the job carries, so a build that fails before `start`
      // has heard its job id is still found
      const held =
        (job.startId ? this.pending.get(job.startId) : undefined) ??
        [...this.pending.values()].find((p) => p.jobId === job.id);
      if (!held) return;
      if (job.phase === 'failed') {
        this.drop(held);
        this.tell(
          held.byCard,
          `[switchboard: the worktree for "${held.title}" could not be made, so that session was NOT started. ` +
            `git said: ${cleanSenderName(job.detail ?? 'nothing')}]`
        );
      } else if (job.phase === 'setup-failed' && !this.toldSetup.has(job.id)) {
        this.toldSetup.add(job.id);
        this.tell(
          held.byCard,
          `[switchboard: the worktree for "${held.title}" was made at ${job.path}, but the project's setup ` +
            `command failed there, so that session has NOT been started. Its last line: ` +
            `${cleanSenderName(job.detail ?? 'nothing')}. The user can start it anyway or discard it from the ` +
            'project card; do not start it again yourself.]'
        );
      } else if (job.phase === 'done') {
        // claimed with no card of ours taking it (discarded, or dismissed)
        setTimeout(() => {
          if (this.pending.get(held.startId) === held && !held.claimed) this.drop(held);
        }, 60_000).unref?.();
      }
    } catch (err) {
      this.deps.log.warn('started-sessions: reading a job change threw', { error: errorText(err) });
    }
  }

  // ── report_to_pm ──────────────────────────────────────────────────────────

  report(callerId: string, outcome: unknown, summary: unknown): QueryResult<ReportReceipt> {
    try {
      const cardId = this.deps.cardIdFor(callerId);
      const link = cardId ? this.deps.store.cardStartedBy(cardId) : undefined;
      if (!cardId || !link) {
        return {
          ok: false,
          reason:
            'no other session is waiting for a report from this one, so there is nobody to send it to. Write it here ' +
            'as your answer instead: the user reads this conversation',
        };
      }
      if (link.reported) {
        return {
          ok: false,
          reason:
            `this session already reported "${link.reported}" to ${link.name}, and a session reports once. ` +
            'If something changed, tell the user',
        };
      }
      if (!isWorkerOutcome(outcome)) {
        return { ok: false, reason: 'the outcome must be one of "done", "failed" or "blocked"' };
      }
      if (typeof summary !== 'string' || summary.trim() === '') {
        return { ok: false, reason: 'a summary is required: what you did and what is left, as plain text' };
      }
      const text = normalizeNewlines(summary);
      if (hasUnsafeControl(text)) {
        return { ok: false, reason: 'the summary contains control characters; send it again as plain text' };
      }
      if (text.length > REPORT_SUMMARY_CAP) {
        return {
          ok: false,
          reason:
            `the summary is ${text.length.toLocaleString('en-US')} characters, and the limit is ` +
            `${REPORT_SUMMARY_CAP.toLocaleString('en-US')}; shorten it`,
        };
      }
      const kept = this.deps.store.setCardStartedBy(cardId, { ...link, reported: outcome });
      this.deps.push({ cardId, startedBy: kept });
      this.deps.pm?.heard(cardId, { report: outcome });
      this.clearIdle(cardId);
      this.clearHeld(cardId);
      const me = this.deps.resolve(callerId);
      const from = { id: callerId, name: me.ok && me.value.id === callerId ? cleanSenderName(me.value.name) : '(unknown session)' };
      const body = `Report from a session you started. Outcome: ${outcome.toUpperCase()}.\n\n${text}`;
      // Until the starter has really been GIVEN it, the summary is kept on the
      // card (issue 1821). "Given" is not "queued": a starter that is waiting
      // on the user holds the report in memory, and if it is closed or the app
      // quits before it is ready, the report is still owed and is handed over
      // when it is next running.
      let given = false;
      let owed = false;
      const told = this.tell(link.cardId, formatSiblingPrompt(from, body, 'report', markerRef(crypto.randomUUID())), () => {
        given = true;
        this.heardNow(link.cardId, { cardId, name: from.name, reported: outcome, untold: text });
        // ...wherever it is kept by then: the card closed while this waited
        // moved it to the starter's card (issue 1865)
        if (owed) this.given(cardId, link.cardId, 'report');
      });
      if (!given) {
        owed = true;
        try {
          this.relink(cardId, (l) => ({ ...l, untold: text }));
        } catch (err) {
          // the report itself is recorded; only the catch-up copy is lost
          this.deps.log.warn('could not keep a report for a starter that is away', { error: errorText(err) });
        }
      }
      if (!told) this.deps.pm?.owes(link.cardId);
      this.deps.log.info('worker report', { sessionId: callerId, outcome, to: link.cardId, told });
      return { ok: true, value: { outcome, starterName: link.name, told } };
    } catch (err) {
      this.deps.log.error('report_to_pm threw', { sessionId: callerId, error: errorText(err) });
      return { ok: false, reason: 'switchboard could not record the report' };
    }
  }

  // ── close_session (#1844) ─────────────────────────────────────────────────

  /**
   * Close a session the caller started. `ref` is its id (the one
   * `start_session` answered with, or the one in `list_sessions`) or its name.
   *
   * WHO: only the session whose card the link names; the caller comes from its
   * bus token. WHEN: only once the session has reported or ended
   * (`closeBlockOf`, the rule the row's own action reads). WHAT: the card
   * goes exactly as the tab's close does it (the conversation stays in
   * History); the window does it, since the window owns cards. The window
   * reads the rule again before it acts, and adds the one fact it alone has:
   * a card the user pinned is kept.
   *
   * NOT ONLY FOR A PM (issue 2258): a plain session that started some before
   * only a PM could tidies up after itself, which starts nothing.
   */
  async close(callerId: string, ref: unknown, args: Record<string, unknown> = {}): Promise<QueryResult<CloseReceipt>> {
    try {
      return await this.closeInner(callerId, ref, args);
    } catch (err) {
      this.deps.log.error('close_session threw', { sessionId: callerId, error: errorText(err) });
      return { ok: false, reason: 'switchboard could not close the session' };
    }
  }

  private async closeInner(
    callerId: string,
    ref: unknown,
    args: Record<string, unknown>
  ): Promise<QueryResult<CloseReceipt>> {
    const byCard = this.deps.cardIdFor(callerId);
    if (!byCard) return { ok: false, reason: 'switchboard could not tell which session is asking' };
    if (typeof ref !== 'string' || ref.trim() === '') {
      return { ok: false, reason: 'name the session to close: its id, or its name' };
    }
    const remove = args[CLOSE_REMOVE_ARG];
    if (remove !== undefined && remove !== null && typeof remove !== 'boolean') {
      return { ok: false, reason: `"${CLOSE_REMOVE_ARG}" must be true or false` };
    }
    const needle = ref.trim().replace(/^@/, '').trim();

    // every card with a link, with the name and the live session it has now
    const cards = this.deps.store.startedCards().map((c) => {
      const liveId = this.deps.liveIdFor(c.cardId);
      const s = liveId ? this.deps.resolve(liveId) : undefined;
      const session = liveId && s?.ok && s.value.id === liveId ? s.value : undefined;
      return { ...c, liveId, session, name: cleanSenderName(session?.name ?? c.title ?? '') };
    });
    const mine = cards.filter((c) => c.startedBy.cardId === byCard);
    const match = (list: typeof cards): typeof cards => {
      const byId = list.filter((c) => c.cardId === needle || c.liveId === needle);
      if (byId.length > 0) return byId;
      const exact = list.filter((c) => c.name === needle);
      return exact.length > 0 ? exact : list.filter((c) => c.name.toLowerCase() === needle.toLowerCase());
    };
    const hits = match(mine);
    if (hits.length === 0) {
      // someone else's started session, or an ordinary one: say which it is not
      const other = match(cards).length > 0 || this.deps.resolve(needle).ok;
      const have = mine.map((c) => `"${c.name}"`).join(', ');
      return {
        ok: false,
        reason:
          (other
            ? 'you did not start that session, and a session can only close one it started itself.'
            : `no session you started is called "${cleanSenderName(needle)}".`) +
          (have ? ` The ones you started that are still open: ${have}` : ' You have no started sessions open'),
      };
    }
    if (hits.length > 1) {
      return {
        ok: false,
        reason:
          `${hits.length} sessions you started share that name; give the id instead: ` +
          hits.map((c) => `${c.name} [id ${c.liveId ?? c.cardId}]`).join(', '),
      };
    }
    const target = hits[0];
    const live = !!target.session && !target.session.exited;
    const block = closeBlockOf(target.startedBy, target.session?.status, live);
    if (block === 'waiting' || this.deps.pm?.isAsking(target.cardId)) {
      return {
        ok: false,
        reason:
          `"${target.name}" has a question or an approval waiting for the user, and a session in that state is ` +
          'never closed for you. The user answers it, or closes it themselves',
      };
    }
    if (block === 'working') {
      return {
        ok: false,
        reason:
          `"${target.name}" is in the middle of a turn, and a session that is working is never closed for you. ` +
          'Wait until it has stopped, then ask again',
      };
    }
    if (block === 'running') {
      return {
        ok: false,
        reason:
          `"${target.name}" is still running and has not reported. A session you started can be closed once it ` +
          'has reported or its process has ended. If its work is no longer wanted, tell the user',
      };
    }
    if (this.deps.pm?.userIsIn(target.cardId)) {
      return {
        ok: false,
        reason:
          `the user was the last to message "${target.name}", so it is theirs now, and a session the user is in is never ` +
          'closed for you. They close it themselves',
      };
    }
    if (this.deps.pm?.finishing(target.cardId)) {
      return {
        ok: false,
        reason:
          `the project's finish command for the item of "${target.name}" is running there, or did not get through, so nothing ` +
          'in that folder is closed. If it did not get through, clear needs_you on the item once that has been put right',
      };
    }
    if (!this.deps.pushClose) return { ok: false, reason: 'closing a session is not available here' };

    this.sweepCloses();
    if (this.beingClosed(target.cardId)) {
      return { ok: false, reason: `"${target.name}" is already being closed. Do not ask again` };
    }
    const answer = await this.askToClose(byCard, target, remove === true, this.deps.closeWaitMs ?? CLOSE_WAIT_MS);
    if (answer === 'no-window' || answer === null || !answer.closed) {
      if (answer === 'no-window') return { ok: false, reason: 'no switchboard window is open to close the session in' };
      if (answer === null) {
        return {
          ok: false,
          reason:
            `switchboard asked for "${target.name}" to be closed and the window did not confirm in time. It may ` +
            'or may not be closed: check list_sessions before asking again',
        };
      }
      return {
        ok: false,
        reason:
          answer.notClosed === 'pinned'
            ? `the user has pinned "${target.name}", and a pinned session is kept. It was not closed`
            : answer.notClosed === 'draft'
              ? `something is waiting in the message box of "${target.name}" and was not sent, and closing it would lose that. It was ` +
                'not closed; leave it for the user'
              : answer.notClosed === 'busy'
                ? `"${target.name}" started working again, or now has something waiting for the user, so it was ` +
                  'not closed. Look at it with list_sessions before asking again'
                : `"${target.name}" is no longer open in the window, so there was nothing to close`,
      };
    }
    const left = mine.length - 1;
    const w = answer.worktree;
    return {
      ok: true,
      value: {
        name: target.name,
        left,
        ...(w
          ? {
              worktree:
                'pending' in w
                  ? { state: 'pending' as const, folder: w.folder }
                  : w.removed
                    ? { state: 'removed' as const, folder: w.folder }
                    : { state: 'kept' as const, why: keptWords(w) },
            }
          : {}),
      },
    };
  }

  /**
   * A card stays in the store until the window reports it gone, so a second
   * ask for it would pass every check and close it twice.
   */
  beingClosed(cardId: string): boolean {
    return [...this.closing.values()].some((c) => c.cardId === cardId);
  }

  /** Have the window close a card. Null: it did not answer in time, and may or may not have done it. */
  private async askToClose(
    byCard: string,
    target: { cardId: string; name: string },
    /** a string: only when the card works in that folder */
    remove: boolean | string,
    waitMs: number
  ): Promise<CloseCardResult | null | 'no-window'> {
    const requestId = crypto.randomUUID();
    // closing ends its process: that exit is not news for the session that asked for it
    const wasTold = this.toldEnded.has(target.cardId);
    this.toldEnded.add(target.cardId);
    const answer = await new Promise<CloseCardResult | null | 'no-window'>((resolve) => {
      const entry: PendingClose = { byCard, cardId: target.cardId, name: target.name, at: this.now(), settle: null };
      const settle = (r: CloseCardResult | null | 'no-window'): void => {
        if (!entry.settle) return;
        entry.settle = null;
        clearTimeout(timer);
        // kept only while a removal is still to be heard from
        if (r === null || r === 'no-window' || !(r.worktree && 'pending' in r.worktree)) this.closing.delete(requestId);
        resolve(r);
      };
      entry.settle = settle;
      // the window said "closed, removing" and nothing since: that is the answer
      const timer = setTimeout(() => settle(entry.closedPending ?? null), waitMs);
      timer.unref?.();
      this.closing.set(requestId, entry);
      let pushed = false;
      try {
        pushed = this.deps.pushClose!({
          requestId,
          cardId: target.cardId,
          removeWorktree: remove !== false,
          ...(typeof remove === 'string' ? { folders: [...new Set([remove, this.spelled(remove)])] } : {}),
        });
      } catch (err) {
        this.deps.log.error('close_session: asking the window threw', { error: errorText(err) });
      }
      if (!pushed) settle('no-window');
    });

    if (answer === null) this.closeUnsure.set(target.cardId, { byCard, at: this.now() });
    else this.closeUnsure.delete(target.cardId);
    if (answer === 'no-window' || answer === null || !answer.closed) {
      if (!wasTold) this.toldEnded.delete(target.cardId);
      return answer;
    }
    this.clearIdle(target.cardId);
    this.toldIdle.delete(target.cardId);
    const w = answer.worktree;
    this.deps.log.info('a starter closed a session it started', {
      by: byCard,
      cardId: target.cardId,
      worktree: !w ? 'not asked' : 'pending' in w ? 'pending' : w.removed ? 'removed' : w.why,
    });
    return answer;
  }

  /**
   * Is something waiting in this card's message box: typed, attached or put
   * there, and not sent? Only the window knows (issue 2145). Null: it did not
   * say, or has no such card.
   */
  async unsentIn(cardId: string): Promise<boolean | null> {
    const r = await this.lookAt(cardId);
    return r === null ? null : r.unsent;
  }

  /** The same, and whether the card is on screen (issue 2377). Null as above. */
  lookAt(cardId: string): Promise<{ unsent: boolean; shown: boolean } | null> {
    return new Promise((resolve) => {
      const requestId = crypto.randomUUID();
      const settle = (r: CloseCardResult | null): void => {
        clearTimeout(timer);
        this.looks.delete(requestId);
        resolve(r === null || r.notClosed === 'gone' ? null : { unsent: r.notClosed === 'draft', shown: r.shown === true });
      };
      const timer = setTimeout(() => settle(null), LOOK_WAIT_MS);
      timer.unref?.();
      this.looks.set(requestId, settle);
      let pushed = false;
      try {
        pushed = this.deps.pushClose?.({ requestId, cardId, removeWorktree: false, look: true }) ?? false;
      } catch (err) {
        this.deps.log.warn('started-sessions: asking the window about a message box threw', { error: errorText(err) });
      }
      if (!pushed) settle(null);
    });
  }

  /**
   * An item of `byCard`'s job has ended, and the setting says its sessions go
   * (issue 2147): close ONE of them, by every rule `close` keeps. Two things
   * are stricter, because no AI and no user is asking: a session with work in
   * the background stays, and a worktree another session is being started in is
   * not asked for. Waits for the worktree's removal and says how it ended.
   * `removeWorktree`: the folder to remove with it; absent = leave it. A
   * relaunch ends every process, and a session without one looks over: what it
   * was in the middle of is asked of the record.
   */
  async closeForItem(byCard: string, cardId: string, removeWorktree?: string): Promise<ItemClose> {
    const stay = (why: SessionLeft | 'gone'): ItemClose => ({ closed: false, why });
    try {
      const card = this.deps.store.startedCards().find((c) => c.cardId === cardId);
      if (!card || card.startedBy.cardId !== byCard) return stay('gone');
      const liveId = this.deps.liveIdFor(cardId);
      const s = liveId ? this.deps.resolve(liveId) : undefined;
      const session = liveId && s?.ok && s.value.id === liveId ? s.value : undefined;
      const live = !!session && !session.exited;
      const block = closeBlockOf(card.startedBy, session?.status, live);
      if (block) return stay(block === 'running' ? 'unreported' : block);
      if (this.deps.pm?.userIsIn(cardId)) return stay('yours');
      if (this.deps.pm?.isAsking(cardId)) return stay('waiting');
      if (this.deps.pm?.finishing(cardId)) return stay('unsure');
      if (!live) {
        // it never reported, and it did not end by itself either: switchboard was
        // closed under it, or the user ended it. It may be half way.
        if (!card.startedBy.reported && !this.deps.pm?.diedByItself(cardId)) return stay('unreported');
      }
      if (live && liveId && this.deps.inBackground?.(liveId)) return stay('background');
      this.sweepCloses();
      if (this.stopped || !this.deps.pushClose || this.beingClosed(cardId)) return stay('unsure');
      const key = removeWorktree === undefined ? undefined : this.key(removeWorktree);
      const starts = key === undefined ? [] : [...this.pending.values()];
      // a start whose folder is not known yet may be for this one: asked again in a moment
      if (starts.some((p) => !p.folder)) return stay('unsure');
      const coming = starts.some((p) => this.key(p.folder) === key);
      const target = { cardId, name: cleanSenderName(session?.name ?? card.title ?? '') };
      const answer = await this.askToClose(byCard, target, !coming && removeWorktree !== undefined ? removeWorktree : false, ITEM_CLOSE_WAIT_MS);
      if (answer === 'no-window' || answer === null) return stay('unsure');
      if (!answer.closed) {
        switch (answer.notClosed) {
          case 'pinned':
          case 'draft':
            return stay(answer.notClosed);
          case 'busy':
            return stay('working');
          default:
            // the window has no such card, or none yet: it is loading. The next look tells.
            return stay('unsure');
        }
      }
      if (key === undefined) return { closed: true };
      if (coming) return { closed: true, worktree: 'in-use' };
      const w = answer.worktree;
      if (!w || 'pending' in w) return { closed: true, worktree: 'failed' };
      if (w.removed) return { closed: true };
      return { closed: true, worktree: w.why };
    } catch (err) {
      this.deps.log.error('closing the session of an ended item threw', { cardId, error: errorText(err) });
      return stay('unsure');
    }
  }

  /**
   * The window's answer to a close it was asked for. It may answer twice: the
   * card is closed and its worktree is being removed, then how that ended. A
   * removal that ends after `close` has answered is news only when it FAILED.
   */
  closeDone(result: CloseCardResult | undefined): void {
    try {
      if (!result) return;
      const look = this.looks.get(result.requestId);
      if (look) return look(result);
      const entry = this.closing.get(result.requestId);
      if (!entry) return;
      const pending = !!result.worktree && 'pending' in result.worktree;
      if (pending) {
        // not the last word: the call keeps waiting for it, up to its deadline
        entry.closedPending = result;
        return;
      }
      if (entry.settle) return entry.settle(result);
      this.closing.delete(result.requestId);
      const w = result.worktree;
      if (w && !('pending' in w) && !w.removed) {
        this.tell(
          entry.byCard,
          `[switchboard: the session "${entry.name}" that you closed is closed, but its worktree could NOT be ` +
            `removed: ${keptWords(w)}. It is still on disk and in the project card; leave it for the user.]`
        );
      }
    } catch (err) {
      this.deps.log.warn('started-sessions: a close answer threw', { error: errorText(err) });
    }
  }

  private sweepCloses(): void {
    for (const [id, c] of this.closing) if (!c.settle && this.now() - c.at > CLOSE_LATE_TTL_MS) this.closing.delete(id);
  }

  // ── what the sessions themselves do ───────────────────────────────────────

  /** Did `callerId` (a live session) start the session on `targetCardId`? Then its messages go straight in. */
  owns(callerId: string, targetCardId: string): boolean {
    try {
      const mine = this.deps.cardIdFor(callerId);
      return !!mine && this.deps.store.cardStartedBy(targetCardId)?.cardId === mine;
    } catch {
      return false;
    }
  }

  /**
   * A PM session is sending a worker session that has REPORTED more to do
   * (issue 2143): review findings, an answer to `blocked`. Its report is opened
   * again, once per message. Without that it is working and counted by nobody:
   * the at-once number and the one-worker-per-item rule both read `reported`,
   * and the PM, told to end its turn and wait, would wait for ever.
   *
   * Only for a PM session. For any other starter one report stays one report.
   * Null while the first report is still on its way: that one is the news.
   */
  moreWork(callerId: string, workerCard: string): { note: string; sent(): void } | { refused: string } | null {
    try {
      return this.moreWorkFrom(this.deps.cardIdFor(callerId), workerCard);
    } catch (err) {
      this.deps.log.warn('started-sessions: reading a link for more work threw', { error: errorText(err) });
      return null;
    }
  }

  /**
   * The same, by the PM's card. `accepted`: the message was taken for a session
   * that slept (issue 2377), so a job that is held up since does not turn it back.
   */
  moreWorkFrom(mine: string | null, workerCard: string, accepted: true): { note: string; sent(): void } | null;
  moreWorkFrom(mine: string | null, workerCard: string, accepted?: boolean): { note: string; sent(): void } | { refused: string } | null;
  moreWorkFrom(mine: string | null, workerCard: string, accepted = false): { note: string; sent(): void } | { refused: string } | null {
    try {
      const link = this.deps.store.cardStartedBy(workerCard);
      if (!mine || link?.cardId !== mine || !link.reported || link.untold !== undefined || !this.isPm(mine)) return null;
      // more work is new work, and a job that is held up gives out none (issue 2147);
      // a session that was given nothing to do yet is no exception
      const held = accepted ? undefined : this.deps.pm?.moreOnHold(mine, workerCard);
      if (held) return { refused: held };
      if (link.noTask) return null;
      return {
        note:
          '[switchboard: that is more work on the item you already reported. Your report is open again: when this is ' +
          `done, or you cannot finish it, call ${REPORT_TOOL} exactly once more.]`,
        sent: () => {
          try {
            this.toldEnded.delete(workerCard);
            this.relink(workerCard, (l) => {
              const next = without(without(l, 'toldEnded'), 'toldIdle');
              delete next.reported;
              return next;
            });
            this.deps.log.info('a worker session was sent more work; it may report again', { cardId: workerCard, by: mine });
          } catch (err) {
            this.deps.log.error('could not open a report again', { cardId: workerCard, error: errorText(err) });
          }
        },
      };
    } catch (err) {
      this.deps.log.warn('started-sessions: reading a link for more work threw', { error: errorText(err) });
      return null;
    }
  }

  /** The turn that took these prompts is over: what they said has been read. */
  promptsOver(liveId: string, ids: readonly string[]): void {
    if (this.inTurn.size === 0) return;
    const cardId = this.deps.cardIdFor(liveId);
    const kept = cardId === null ? undefined : this.inTurn.get(cardId);
    if (cardId === null || !kept) return;
    const left = kept.filter((n) => n.promptId === undefined || !ids.includes(n.promptId));
    if (left.length > 0) this.inTurn.set(cardId, left);
    else this.inTurn.delete(cardId);
  }

  /** A session's status moved. */
  statusChanged(liveId: string, to: SessionStatus): void {
    try {
      const cardId = this.deps.cardIdFor(liveId);
      if (!cardId) return;
      // a starter that became ready takes what was waiting for it
      // quiet for a while, so nothing it was sent is still to be read; one that is given a
      // message only between its turns has read it with the turn that just ended
      if (to === 'idle' || (to === 'done' && this.waitsForTurn(liveId))) this.inTurn.delete(cardId);
      if (this.takes(liveId, to) && this.outbox.has(cardId)) this.flush(cardId, liveId);
      if (READY.has(to)) this.armResume(cardId, liveId);
      if (this.pending.size > 0) this.sweep();
      let link = this.deps.store.cardStartedBy(cardId);
      if (link?.noTask && to === 'working') {
        // somebody gave it work after all: from here it is a worker session
        // like any other, and it has its report still to make
        const next = { ...link };
        delete next.reported;
        delete next.noTask;
        link = next;
        this.relink(cardId, () => next);
      }
      if (!link || link.reported) return;
      if (to === 'crashed') return this.ended(liveId);
      // waiting on the user: the starter hears once if it lasts (issue 1824)
      if (to === 'needs-permission' || to === 'needs-input') this.armHeld(cardId, liveId, link);
      else this.clearHeld(cardId);
      // `done` settles to `idle` by itself after a minute; that is the same
      // quiet, not the end of it, and must not cancel the notice
      if (to === 'done' || to === 'idle') this.armIdle(cardId, liveId, link);
      else {
        this.clearIdle(cardId);
        // it is running again (the user restarted it): a later death is news,
        // and so is going quiet again after this work (issue 1864)
        if (to === 'working') {
          this.toldEnded.delete(cardId);
          this.endedAs.delete(cardId);
          this.toldIdle.delete(cardId);
          if (link.toldEnded) this.relink(cardId, (l) => without(l, 'toldEnded'));
          if (link.toldIdle) this.relink(cardId, (l) => without(l, 'toldIdle'));
        }
      }
    } catch (err) {
      this.deps.log.warn('started-sessions: a status change threw', { sessionId: liveId, error: errorText(err) });
    }
  }

  /**
   * A session's process is gone. `why`: the app ended it. Absent: it ended by
   * itself. Its starter is told which (issue 2223), because what follows from
   * it is not the same: a session the user stopped is not to be started again,
   * a restarted one may still report, and only a crash is the starter's to mend.
   */
  ended(liveId: string, why?: TearDownWhy): void {
    try {
      this.seenReady.delete(liveId);
      const cardId = this.deps.cardIdFor(liveId);
      if (!cardId) return;
      // what was waiting for this session (as a starter) is lost with it
      const lost = this.outbox.get(cardId) ?? [];
      this.outbox.delete(cardId);
      for (const e of lost) this.run(e.onLost, 'recording a lost notice');
      if (why === 'switched-ai') this.oweAgain(cardId);
      this.inTurn.delete(cardId);
      this.lastPrompt.delete(cardId);
      this.clearIdle(cardId);
      this.clearHeld(cardId);
      this.clearResume(cardId);
      const link = this.deps.store.cardStartedBy(cardId);
      const me = this.deps.resolve(liveId);
      const name = me.ok && me.value.id === liveId ? label(me.value) : undefined;
      // `cardClosing` comes next, and says it: only that one knows who asked for the close
      if (why === 'closed') {
        if (link && name) this.closingAs.set(cardId, name);
        return;
      }
      if (!link || link.reported) return;
      const again = why === 'restarted' || why === 'switched-ai';
      // clearing away a session that had ended before says nothing new
      if (why !== 'torn-down' || !this.endedAs.has(cardId)) this.endedAs.set(cardId, why ?? 'itself');
      if (link.toldEnded || this.toldEnded.has(cardId)) return;
      // it goes into the one message that PM session is about to get (issue 2148)
      if (this.deps.pm?.isPickingUp(link.cardId)) return;
      // one that comes back has not been told of as ended: if it then does end, that is news
      if (!again) this.toldEnded.add(cardId);
      this.tell(
        link.cardId,
        `[switchboard: ${name ?? 'a session'}, which you started, ${endedWords(why)} ` +
          'Its earlier output can still be read with get_session_output.]',
        // kept on the card once it has really been said, so a starter that is
        // resumed later is not told again; one that never got it still is.
        // (Closed while this waited, the news is on the starter's card.)
        again ? undefined : () => this.given(cardId, link.cardId, 'ended')
      );
    } catch (err) {
      this.deps.log.warn('started-sessions: an exit threw', { sessionId: liveId, error: errorText(err) });
    }
  }

  /**
   * A card's session has begun again. If it ended in this run of the app, what its
   * starter was told of the last one is over (issue 2223): this one's end is news,
   * and so is its sitting idle. After a relaunch nothing is known to have ended,
   * and a session that only comes back is no news (issue 1864).
   */
  opened(cardId: string, liveId: string): void {
    try {
      if (!this.endedAs.delete(cardId)) return;
      this.toldEnded.delete(cardId);
      this.toldIdle.delete(cardId);
      const link = this.deps.store.cardStartedBy(cardId);
      if (!link || link.reported) return;
      if (link.toldEnded || link.toldIdle) this.relink(cardId, (l) => without(without(l, 'toldEnded'), 'toldIdle'));
      // its first status may have come before this
      const s = this.deps.resolve(liveId);
      const now = this.deps.store.cardStartedBy(cardId);
      if (now && s.ok && s.value.id === liveId && (s.value.status === 'idle' || s.value.status === 'done')) this.armIdle(cardId, liveId, now);
    } catch (err) {
      this.deps.log.warn('started-sessions: a session that began again threw', { cardId, error: errorText(err) });
    }
  }

  /**
   * A card is about to leave the store for good (issue 1865): the user closed
   * it, by hand or with "Close finished worker sessions", or its starter asked for it.
   * Called after its session was torn down (so `ended` has run) and before the
   * card is removed, while its link can still be read.
   *
   * News its starter has not been GIVEN would go with the card: a report kept
   * because the starter was away (`untold`), or that the user closed it before
   * it had reported. The second is told here, because that settles the work
   * (issue 2223). What could not be given moves to the starter's own card,
   * where the catch-up reads it. Nothing about a close the starter asked for
   * itself: it knows. The idle mark is not news (issue 1864) and goes with the
   * card.
   *
   * What the starter sent it and it never read goes with the card too (issue
   * 2377), and the starter was told that it is kept: so it is told of that.
   *
   * A session that ended by itself, and whose starter has been told so, is only
   * being tidied away: no turn is spent on that. Nor on one that is `left` from
   * an item that has ended or that another session has taken over. `item`: the item of a PM session's job that
   * ends as Cancelled with this close; that is always said.
   *
   * A starter's card takes its own kept list with it: nobody is left to tell.
   */
  cardClosing(cardId: string, item?: string, left = false): void {
    try {
      this.clearIdle(cardId);
      this.clearHeld(cardId);
      const name = this.closingAs.get(cardId);
      const died = this.endedAs.get(cardId) === 'itself';
      this.closingAs.delete(cardId);
      this.endedAs.delete(cardId);
      if (this.deps.store.keptNews(cardId).length > 0) this.deps.store.setKeptNews(cardId, []);
      const link = this.deps.store.cardStartedBy(cardId);
      if (!link) return;
      const report = link.untold !== undefined;
      // told as one of several causes, or as a restart: that the user closed it is still to be said
      const tidied = left || (died && link.toldEnded === true);
      const stopped = !link.reported && !this.askedToClose(cardId) && (!tidied || item !== undefined);
      const unread = this.askedToClose(cardId) ? undefined : unreadWords(this.deps.unreadFrom?.(cardId) ?? []);
      this.closeUnsure.delete(cardId);
      if (!report && !stopped && unread === undefined) return;
      const title = this.deps.store.startedCards().find((c) => c.cardId === cardId)?.title ?? '';
      // while its job is being picked up, that one message carries it (issue 2148)
      if (!report && !this.deps.pm?.isPickingUp(link.cardId)) {
        let said = false;
        const words = [
          stopped ? closedWords(item) : 'is CLOSED. The user closed this worker session after its report.',
          ...(unread === undefined ? [] : [unread]),
        ].join(' ');
        this.tell(link.cardId, `[switchboard: ${name ?? named({ title })}, which you started, ${words}]`, () => {
          said = true;
          this.given(cardId, link.cardId, 'ended');
        });
        if (said) return;
      }
      // what is said of a message nobody read travels as a report does, in front of the report
      const untold = [
        unread === undefined ? undefined : `[switchboard: this session ${stopped ? closedWords(item) : 'was closed by the user.'} ${unread}]`,
        link.untold,
      ]
        .filter((t) => t !== undefined)
        .join('\n\n');
      const entry: KeptNews = {
        cardId,
        name: title,
        ...(link.reported ? { reported: link.reported } : {}),
        ...(untold !== '' ? { untold } : {}),
        ...(stopped ? { byUser: true as const } : {}),
      };
      const list = this.deps.store.keptNews(link.cardId).filter((e) => e.cardId !== cardId);
      list.push(entry);
      const kept = this.deps.store.setKeptNews(link.cardId, list.slice(-MAX_KEPT_NEWS));
      this.deps.log.info('a closed worker\'s news was kept for its starter', {
        cardId,
        starter: link.cardId,
        report,
        kept,
      });
    } catch (err) {
      this.deps.log.warn('started-sessions: keeping a closed card\'s news threw', { cardId, error: errorText(err) });
    }
  }

  /**
   * Did this session's own starter ask for the close that is under way? Then it
   * is not the user's doing (issue 2223). Also when the window did not say in
   * time that it had closed it: a late one is still that one.
   */
  askedToClose(cardId: string): boolean {
    try {
      const starter = this.deps.store.cardStartedBy(cardId)?.cardId;
      if (!starter) return false;
      const late = this.closeUnsure.get(cardId);
      if (late?.byCard === starter && this.now() - late.at <= CLOSE_LATE_TTL_MS) return true;
      return [...this.closing.values()].some((c) => c.cardId === cardId && c.byCard === starter);
    } catch (err) {
      this.deps.log.warn('started-sessions: asking who closes a card threw', { cardId, error: errorText(err) });
      // not known, so nothing is cancelled for it
      return true;
    }
  }

  /**
   * A piece of news about `workerCard` has really gone in to its starter:
   * take it off the worker's card, and off the starter's kept list if the
   * worker's card was closed meanwhile (issue 1865). Each is a no-op when
   * the news is not there.
   */
  private given(workerCard: string, starterCard: string, what: 'report' | 'ended'): void {
    if (what === 'report') {
      const link = this.deps.store.cardStartedBy(workerCard);
      const kept = this.deps.store.keptNews(starterCard).find((k) => k.cardId === workerCard);
      const news = link?.untold !== undefined ? { ...link, cardId: workerCard, name: this.deps.store.startedCards().find((c) => c.cardId === workerCard)?.title ?? '' } : kept;
      if (news?.untold !== undefined) this.heardNow(starterCard, news);
      this.relink(workerCard, (l) => without(l, 'untold'));
    } else {
      this.toldEnded.add(workerCard);
      this.relink(workerCard, (l) => ({ ...l, toldEnded: true }));
    }
    this.dropKept(starterCard, [workerCard]);
  }

  /** A report has gone in to this starter, with the last message it was sent. */
  private heardNow(starterCard: string, { cardId, name, reported, untold }: KeptNews): void {
    const others = (this.inTurn.get(starterCard) ?? []).filter((n) => n.news.cardId !== cardId);
    const news = { cardId, name, ...(reported ? { reported } : {}), ...(untold !== undefined ? { untold } : {}) };
    this.inTurn.set(starterCard, [...others, { news, promptId: this.lastPrompt.get(starterCard) }]);
  }

  /** The user moved this starter to another AI in the middle of a turn: what went into that turn is still to be told. */
  private oweAgain(starterCard: string): void {
    for (const { news: n } of this.inTurn.get(starterCard) ?? []) {
      const link = this.deps.store.cardStartedBy(n.cardId);
      if (link?.cardId === starterCard) {
        if (link.reported && link.untold === undefined) this.relink(n.cardId, (l) => ({ ...l, untold: n.untold }));
      } else if (!link) {
        // the worker session's card was closed meanwhile
        const list = this.deps.store.keptNews(starterCard).filter((e) => e.cardId !== n.cardId);
        this.deps.store.setKeptNews(starterCard, [...list, n].slice(-MAX_KEPT_NEWS));
      }
    }
  }

  /** Take entries for `workerCards` off a starter's kept list. */
  private dropKept(starterCard: string, workerCards: readonly string[]): void {
    const list = this.deps.store.keptNews(starterCard);
    const left = list.filter((e) => !workerCards.includes(e.cardId));
    if (left.length !== list.length) this.deps.store.setKeptNews(starterCard, left);
  }

  /**
   * A started session finished a turn. If it is still idle and has not
   * reported after `IDLE_NOTICE_MS`, its starter is told, once per idle spell.
   * What was said is kept on the card (issue 1864): a worker restored idle
   * when the app is reopened has had no turn since, and is not news again.
   *
   * A notice that could not be given (the starter was not running, or it
   * waited for it and was dropped) is not marked as said in memory either
   * (issue 1872): it is owed, and the starter's next catch-up carries it.
   */
  private armIdle(cardId: string, liveId: string, link: StartedBy): void {
    // owed already: the catch-up says it, and saying it here too would be twice
    if (link.toldIdle || this.toldIdle.has(cardId) || this.idleOwed.has(cardId) || this.idleTimers.has(cardId)) return;
    const timer = setTimeout(() => {
      this.idleTimers.delete(cardId);
      try {
        const now = this.deps.store.cardStartedBy(cardId);
        const s = this.deps.resolve(liveId);
        if (!now || now.reported || now.toldIdle || !s.ok || s.value.id !== liveId || s.value.exited) return;
        if (s.value.status !== 'done' && s.value.status !== 'idle') return;
        // asked again later: that message may say it already (issue 2148)
        if (this.deps.pm?.isPickingUp(link.cardId)) return this.armIdle(cardId, liveId, link);
        // it, or its PM, is about to be told of a refusal, which says more (issue 2430)
        if (now.refused?.owed) return this.armIdle(cardId, liveId, link);
        this.toldIdle.add(cardId);
        const how = this.failedLast(liveId) ? 'had its last turn FAIL a while ago' : 'finished a turn a while ago';
        const given = this.tell(
          link.cardId,
          `[switchboard: ${label(s.value)}, which you started, ${how} and has NOT reported. ` +
            'It is still open and idle, not ended. Read its output with get_session_output, then either send ' +
            'it what it needs with send_to_session or treat its work as unfinished. You will not be told ' +
            'about this session being idle again unless it works again first.]',
          // kept on the card once it has really been said, so reopening the
          // app does not say it again; one that never got it still is. Not
          // when it went in only after the worker worked again (it waited
          // behind a question): that spell is over, and the next is news.
          () => {
            if (this.toldIdle.has(cardId)) this.relink(cardId, (l) => ({ ...l, toldIdle: true }));
          },
          () => this.idleLost(cardId)
        );
        if (!given) this.idleLost(cardId);
      } catch (err) {
        this.deps.log.warn('started-sessions: the idle check threw', { cardId, error: errorText(err) });
      }
    }, this.deps.idleNoticeMs ?? IDLE_NOTICE_MS);
    timer.unref?.();
    this.idleTimers.set(cardId, timer);
  }

  /**
   * A started session began waiting on the user (issue 1824). If it is still
   * waiting after `HELD_NOTICE_MS`, its starter is told ONCE for this wait:
   * which tool, and what will happen. The starter cannot answer for the user;
   * what it can do is stop counting on that worker and say so in its report.
   * By design a starter is not woken for a wait the user answers promptly.
   */
  private armHeld(cardId: string, liveId: string, link: StartedBy): void {
    if (!this.deps.heldFor || this.heldTimers.has(cardId)) return;
    // WHICH request this timer is for. A session can stay "waiting" while one
    // request is answered and the next arrives; timing the status alone would
    // tell the starter about a request the user got seconds ago.
    this.heldWatching.set(cardId, this.heldNow(liveId)?.id ?? '');
    const timer = setTimeout(() => {
      this.heldTimers.delete(cardId);
      try {
        const now = this.deps.store.cardStartedBy(cardId);
        const s = this.deps.resolve(liveId);
        if (!now || now.reported || !s.ok || s.value.id !== liveId || s.value.exited) return this.clearHeld(cardId);
        if (s.value.status !== 'needs-permission' && s.value.status !== 'needs-input') return this.clearHeld(cardId);
        const held = this.heldNow(liveId);
        const id = held?.id ?? '';
        // Still waiting, so keep watching: a later request in the same wait
        // gets its own two minutes. (Re-arming records what is held now.)
        const timed = this.heldWatching.get(cardId) ?? '';
        this.armHeld(cardId, liveId, link);
        // not the request that was timed, or one the starter already knows about
        if (id !== timed || this.heldTold.get(cardId) === id) return;
        this.heldTold.set(cardId, id);
        const minutes = Math.max(1, Math.round((this.deps.heldNoticeMs ?? HELD_NOTICE_MS) / 60_000));
        const waited = `${minutes} minute${minutes === 1 ? '' : 's'}`;
        const after = this.stopsAtNo(liveId)
          ? 'if that ends its turn, switchboard tells it to go on without it, or to report'
          : 'the session carries on without it';
        const what = !held
          ? `has been waiting on the user for ${waited}`
          : held.question
            ? `asked the user a question ${waited} ago and nobody has answered. It waits until somebody does`
            : `has been waiting ${waited} for the user to approve a ${cleanSenderName(held.tool)} call. If nobody answers, switchboard declines it a few minutes after it was asked and ${after}`;
        this.tell(
          link.cardId,
          `[switchboard: ${label(s.value)}, which you started, ${what}. You cannot answer for the user. ` +
            'Do not wait on this session: carry on with your other work, and say in your own report that it ' +
            'was held up. You will not be told about this wait again.]'
        );
      } catch (err) {
        this.deps.log.warn('started-sessions: the waiting check threw', { cardId, error: errorText(err) });
      }
    }, this.deps.heldNoticeMs ?? HELD_NOTICE_MS);
    timer.unref?.();
    this.heldTimers.set(cardId, timer);
  }

  /** Did this session's last turn fail? Never throws; unreadable is no. */
  private failedLast(liveId: string): boolean {
    try {
      return this.deps.lastTurnFailed?.(liveId) === true;
    } catch (err) {
      this.deps.log.warn('started-sessions: reading how a turn ended threw', { error: errorText(err) });
      return false;
    }
  }

  /** Can a no end this session's turn? Never throws; unreadable is no. */
  private stopsAtNo(liveId: string): boolean {
    try {
      return this.deps.noEndsTurn?.(liveId) === true;
    } catch (err) {
      this.deps.log.warn('started-sessions: reading what a no does threw', { error: errorText(err) });
      return false;
    }
  }

  /** What a session is holding for the user now. Never throws; unreadable is "not known". */
  private heldNow(liveId: string): { tool: string; question: boolean; id?: string } | null {
    try {
      return this.deps.heldFor?.(liveId) ?? null;
    } catch (err) {
      this.deps.log.warn('started-sessions: reading a held request threw', { error: errorText(err) });
      return null;
    }
  }

  private clearHeld(cardId: string): void {
    const t = this.heldTimers.get(cardId);
    if (t) clearTimeout(t);
    this.heldTimers.delete(cardId);
    this.heldWatching.delete(cardId);
    this.heldTold.delete(cardId);
  }

  /**
   * An idle notice about `cardId` did not go in (issue 1872): take back the
   * mark that stops it being said, and owe it to the starter's next catch-up.
   * Nothing when that quiet spell is already over (it worked again).
   */
  private idleLost(cardId: string): void {
    if (!this.toldIdle.delete(cardId)) return;
    this.idleOwed.add(cardId);
    const starter = this.deps.store.cardStartedBy(cardId)?.cardId;
    if (starter !== undefined) this.deps.pm?.waitsMoved(starter);
  }

  /** The quiet spell is over (or the card is): no timer, and no notice owed for it. */
  private clearIdle(cardId: string): void {
    const t = this.idleTimers.get(cardId);
    if (t) clearTimeout(t);
    this.idleTimers.delete(cardId);
    this.idleOwed.delete(cardId);
  }

  /** Stop every timer (app shutdown, tests). */
  stop(): void {
    // every session is about to exit; none of those exits is news for a starter
    this.stopped = true;
    for (const t of this.idleTimers.values()) clearTimeout(t);
    this.idleTimers.clear();
    for (const t of this.heldTimers.values()) clearTimeout(t);
    this.heldTimers.clear();
    this.heldWatching.clear();
    this.heldTold.clear();
    for (const t of this.resumeTimers.values()) clearTimeout(t);
    this.resumeTimers.clear();
    for (const settle of [...this.waiting.values()]) settle(null);
    for (const c of [...this.closing.values()]) c.settle?.(null);
    this.closing.clear();
  }

  // ── catching a resumed starter up (issue 1821) ────────────────────────────

  /**
   * A session is ready for the first time in this run of it. If it started
   * others and something is owed to it, it is caught up once, a little later.
   *
   * WHY THIS EXISTS: a starter is only ever told things while it is running.
   * Quit the app, or close the starter and reopen it, and whatever happened
   * meanwhile (a report made to nobody, workers the quit stopped) was never
   * said; the starter went on believing reports were on their way.
   *
   * WHAT IT COSTS, and why it is cut down to this: one prompt is one turn on
   * the user's subscription. So it is sent only when there is NEWS (a report
   * the starter never got, a session that is not running and never
   * reported and that the starter has not been told about, or one that sat
   * idle while the starter was away and was never said; issue 1872), and each piece
   * of news is said once ever: what was said is recorded on the worker's
   * card, so reopening the app every morning does not replay it.
   */
  private armResume(cardId: string, liveId: string): void {
    if (this.seenReady.has(liveId)) return;
    this.seenReady.add(liveId);
    if (
      this.owed(cardId).length === 0 &&
      this.deps.store.keptNews(cardId).length === 0 &&
      this.idleOwedTo(cardId).length === 0
    ) {
      return;
    }
    this.scheduleResume(cardId, liveId);
  }

  /** The worker cards whose idle notice is owed to `starterCard` (issue 1872). */
  private idleOwedTo(starterCard: string): string[] {
    return [...this.idleOwed].filter((id) => this.deps.store.cardStartedBy(id)?.cardId === starterCard);
  }

  private scheduleResume(cardId: string, liveId: string): void {
    if (this.stopped || this.resumeTimers.has(cardId)) return;
    const timer = setTimeout(() => {
      this.resumeTimers.delete(cardId);
      try {
        this.catchUp(cardId, liveId);
      } catch (err) {
        this.deps.log.warn('started-sessions: catching a starter up threw', { cardId, error: errorText(err) });
      }
    }, this.deps.resumeSummaryMs ?? RESUME_SUMMARY_MS);
    timer.unref?.();
    this.resumeTimers.set(cardId, timer);
  }

  /** The cards `starterCard` started that it may be owed news about. */
  private owed(starterCard: string): { cardId: string; startedBy: StartedBy; title?: string }[] {
    return this.deps.store
      .startedCards()
      .filter(
        (c) =>
          c.startedBy.cardId === starterCard &&
          (c.startedBy.untold !== undefined || (!c.startedBy.reported && !c.startedBy.toldEnded))
      );
  }

  private catchUp(starterCard: string, liveId: string): void {
    // only the run of the starter this was armed for
    if (this.stopped || this.deps.liveIdFor(starterCard) !== liveId) return;
    // Something is still waiting to go in (the starter is on a question): a
    // report in there is also still on its card, and would be said twice.
    if ((this.outbox.get(starterCard)?.length ?? 0) > 0) return this.scheduleResume(starterCard, liveId);
    // a PM session with an open job hears it in the terms of that job (issue 2148)
    if (this.deps.pm?.catchUp(starterCard)) return;
    const reports: { cardId: string; text: string }[] = [];
    let moreReports = 0;
    const stoppedCards: string[] = [];
    /** ...by how they ended, as far as that is known (issue 2223) */
    const stoppedNames: string[] = [];
    const diedNames: string[] = [];
    const restartedNames: string[] = [];
    const closedNames: string[] = [];
    /** kept on the starter's card (issue 1865): their own cards are closed */
    const keptSaid: string[] = [];
    const addReport = (
      cardId: string,
      id: string,
      title: string | undefined,
      reported: WorkerOutcome | undefined,
      untold: string,
      closed: boolean
    ): boolean => {
      if (reports.length >= MAX_CATCHUP_REPORTS) {
        moreReports++;
        return false;
      }
      reports.push({ cardId, text: lateReport(id, title, reported, untold, closed) });
      return true;
    };
    for (const c of this.owed(starterCard)) {
      const workerLive = this.deps.liveIdFor(c.cardId);
      if (c.startedBy.untold !== undefined) {
        addReport(c.cardId, workerLive ?? c.cardId, c.title, c.startedBy.reported, c.startedBy.untold, false);
        continue;
      }
      const s = workerLive ? this.deps.resolve(workerLive) : undefined;
      const running = !!workerLive && !!s?.ok && s.value.id === workerLive && !s.value.exited && s.value.status !== 'crashed';
      if (running) continue;
      if (this.wasRestarted(c.cardId)) {
        restartedNames.push(named(c));
        continue;
      }
      stoppedCards.push(c.cardId);
      (this.endedAs.get(c.cardId) === 'itself' ? diedNames : stoppedNames).push(named(c));
    }
    // ...and the news of workers whose cards were closed before it went in
    for (const k of this.deps.store.keptNews(starterCard)) {
      if (k.untold !== undefined) {
        if (addReport(k.cardId, k.cardId, k.name || undefined, k.reported, k.untold, true)) keptSaid.push(k.cardId);
        continue;
      }
      keptSaid.push(k.cardId);
      if (k.byUser) closedNames.push(named({ title: k.name || undefined }));
      else stoppedNames.push(`${named({ title: k.name || undefined })} (closed)`);
    }
    // ...and workers that sat idle while it was away, whose notice was never
    // given (issue 1872). Only those still running and quiet: one that has
    // stopped is named above, and one that reported is not idle news.
    const idleCards: string[] = [];
    const idleNames: string[] = [];
    for (const id of this.idleOwedTo(starterCard)) {
      const link = this.deps.store.cardStartedBy(id);
      if (!link || link.reported || link.toldIdle) {
        this.idleOwed.delete(id);
        continue;
      }
      const workerLive = this.deps.liveIdFor(id);
      const s = workerLive ? this.deps.resolve(workerLive) : undefined;
      if (!workerLive || !s?.ok || s.value.id !== workerLive || s.value.exited) continue;
      if (s.value.status !== 'done' && s.value.status !== 'idle') continue;
      idleCards.push(id);
      idleNames.push(`${label(s.value)}${this.failedLast(workerLive) ? ' (its last turn failed)' : ''}`);
    }
    const stoppedCount = stoppedNames.length + diedNames.length + restartedNames.length + closedNames.length;
    const idleCount = idleNames.length;
    if (reports.length === 0 && stoppedCount === 0 && idleCount === 0) return;
    const parts: string[] = [];
    if (reports.length > 0) {
      parts.push(
        `${reports.length === 1 ? 'One of them reported' : `${reports.length} of them reported`} while you were not ` +
          `running, and ${reports.length === 1 ? 'its report is' : 'their reports are'} below.` +
          (moreReports > 0 ? ` ${moreReports} more will follow in a second message.` : '')
      );
    }
    if (closedNames.length > 0) {
      parts.push(
        `The user closed ${closedNames.length === 1 ? 'this worker session' : 'these worker sessions'} before a report was made: ` +
          `${listed(closedNames)}. Do not start that work again unless the user asks.`
      );
    }
    if (restartedNames.length > 0) {
      const one = restartedNames.length === 1;
      parts.push(
        `The user restarted ${one ? 'this one' : 'these'}, or switched ${one ? 'its' : 'their'} AI, and ${one ? 'it is' : 'they are'} ` +
          `not running yet: ${listed(restartedNames)}. ${one ? 'It' : 'They'} may still carry on and report, so do not start that work again.`
      );
    }
    if (diedNames.length > 0) {
      parts.push(
        `Exited or crashed by itself, and never reported: ${listed(diedNames)}. No report is coming unless the user starts it ` +
          'again. list_sessions shows what is open now.'
      );
    }
    if (stoppedNames.length > 0) {
      parts.push(
        `Not running, and never reported: ${listed(stoppedNames)}. ${stoppedNames.length === 1 ? 'It was' : 'They were'} ` +
          'stopped (the app was quit, or the user closed or restarted it, or it crashed), so no report is coming ' +
          'unless the user starts it again. list_sessions shows what is open now.'
      );
    }
    if (idleCount > 0) {
      const one = idleCount === 1;
      const shown = idleNames.slice(0, MAX_NAMED).join(', ');
      const more = idleNames.length > MAX_NAMED ? ` and ${idleNames.length - MAX_NAMED} more` : '';
      parts.push(
        `Idle, and has not reported: ${shown}${more}. ${one ? 'It' : 'They'} finished a turn a while ago and ` +
          `${one ? 'is' : 'are'} still open and idle, not ended. Read ${one ? 'its' : 'their'} output with ` +
          'get_session_output, then either send what is needed with send_to_session or treat the work as ' +
          `unfinished. You will not be told about ${one ? 'this session' : 'these sessions'} being idle again ` +
          `unless ${one ? 'it works' : 'they work'} again first.`
      );
    }
    const head =
      '[switchboard: this session started other sessions, and this is what changed for them while it was not ' +
      `running. ${parts.join(' ')} You are told this once.]`;
    // Marked as said only once it has really gone in. Queued behind a
    // question and then lost (the starter closed, the app quit), it is
    // still owed.
    const told = this.tell(starterCard, [head, ...reports.map((r) => r.text)].join('\n\n'), () => {
      for (const r of reports) this.given(r.cardId, starterCard, 'report');
      for (const id of stoppedCards) {
        this.toldEnded.add(id);
        this.relink(id, (l) => ({ ...l, toldEnded: true }));
      }
      this.dropKept(starterCard, keptSaid);
      // said, kept on the card so a relaunch does not say it again. Not when
      // the worker worked again while this waited: that spell is over.
      for (const id of idleCards) {
        if (!this.idleOwed.delete(id)) continue;
        this.toldIdle.add(id);
        this.relink(id, (l) => ({ ...l, toldIdle: true }));
      }
    });
    this.deps.log.info('a resumed starter was caught up', {
      cardId: starterCard,
      reports: reports.length,
      stopped: stoppedCount,
      idle: idleCount,
      kept: keptSaid.length,
      told,
    });
    if (told && moreReports > 0) this.scheduleResume(starterCard, liveId);
  }

  // ── picking a PM session's job up (issue 2148) ────────────────────────────

  /** Worker sessions closed without a report that this starter has not been told of. */
  closedUntold(starterCard: string): { cardId: string; name: string; byUser?: true }[] {
    return this.deps.store
      .keptNews(starterCard)
      .filter((k) => k.untold === undefined)
      .map((k) => ({ cardId: k.cardId, name: cleanSenderName(k.name), ...(k.byUser ? { byUser: true as const } : {}) }));
  }

  /**
   * The ones the user closed, for the message that asks for a job's final report:
   * closing the last one is what can finish a job (issue 2223). None while a notice
   * waits to go in, because that one says it.
   */
  closedForReport(starterCard: string): { names: string[]; said(): void } {
    const closed = (this.outbox.get(starterCard)?.length ?? 0) > 0 ? [] : this.closedUntold(starterCard).filter((k) => k.byUser);
    return { names: closed.map((k) => k.name), said: () => this.dropKept(starterCard, closed.map((k) => k.cardId)) };
  }

  /** ...and ones whose card is still there, with no process. */
  stoppedUntold(starterCard: string): { cardId: string; name: string }[] {
    return this.owed(starterCard)
      .filter((c) => c.startedBy.untold === undefined && !this.running(c.cardId))
      .map((c) => ({ cardId: c.cardId, name: cleanSenderName(c.title ?? '') }));
  }

  /** The user restarted it or switched its AI, and it has not been at work since (issue 2223). */
  wasRestarted(workerCard: string): boolean {
    const how = this.endedAs.get(workerCard);
    return how === 'restarted' || how === 'switched-ai';
  }

  /** It sat idle while this starter was away, and the word of that has not been given. */
  isIdleOwed(workerCard: string): boolean {
    return this.idleOwed.has(workerCard);
  }

  /** The reports this starter was never given, to go into a message of the caller's. */
  owedReports(starterCard: string): { texts: string[]; more: number; said(): void } {
    // one that waits in the queue is on its way already
    const all =
      (this.outbox.get(starterCard)?.length ?? 0) > 0
        ? []
        : [
            ...this.owed(starterCard).flatMap((c) =>
              c.startedBy.untold === undefined
                ? []
                : [{ cardId: c.cardId, text: lateReport(this.deps.liveIdFor(c.cardId) ?? c.cardId, c.title, c.startedBy.reported, c.startedBy.untold, false) }]
            ),
            ...this.deps.store
              .keptNews(starterCard)
              .flatMap((k) =>
                k.untold === undefined ? [] : [{ cardId: k.cardId, text: lateReport(k.cardId, k.name || undefined, k.reported, k.untold, true) }]
              ),
          ];
    const now = all.slice(0, MAX_CATCHUP_REPORTS);
    return {
      texts: now.map((r) => r.text),
      more: all.length - now.length,
      said: () => {
        for (const r of now) this.given(r.cardId, starterCard, 'report');
        const liveId = this.deps.liveIdFor(starterCard);
        if (all.length > now.length && liveId) this.scheduleResume(starterCard, liveId);
      },
    };
  }

  /** The caller's message said that this worker session has ended, or sits idle, without a report. */
  saidOf(workerCard: string, starterCard: string, what: 'ended' | 'idle' | 'held'): void {
    if (what === 'ended') {
      // one that was restarted comes back, and what becomes of it then is news
      if (!this.wasRestarted(workerCard)) this.given(workerCard, starterCard, 'ended');
      return;
    }
    this.idleOwed.delete(workerCard);
    this.toldIdle.add(workerCard);
    this.relink(workerCard, (l) => ({ ...l, toldIdle: true, ...(what === 'held' ? { toldHeld: true as const } : {}) }));
  }

  private clearResume(cardId: string): void {
    const t = this.resumeTimers.get(cardId);
    if (t) clearTimeout(t);
    this.resumeTimers.delete(cardId);
  }

  /** Rewrite a card's link and tell the window. Nothing when the card has none. */
  private relink(cardId: string, change: (link: StartedBy) => StartedBy): void {
    const link = this.deps.store.cardStartedBy(cardId);
    if (!link) return;
    const kept = this.deps.store.setCardStartedBy(cardId, change(link));
    if (kept) this.deps.push({ cardId, startedBy: kept });
  }

  /**
   * The sessions already in the worktree at `folder` (issue 1821), as the
   * names a receipt lists; the caller reads as "you". A session belongs to
   * the DEEPEST worktree that holds its folder, so one in a worktree nested
   * inside this one is not counted. Starts still under way in the same folder
   * count too: a PM that starts two in one breath is sharing it.
   * Never throws: an unreadable list is "nobody".
   */
  private sharing(
    folder: string,
    callerId: string,
    trees: readonly { path: string }[],
    self: PendingStart
  ): string[] {
    try {
      const here = this.key(folder);
      const names: string[] = [];
      for (const s of this.deps.list?.() ?? []) {
        if (s.exited || s.status === 'crashed') continue;
        const home = worktreeFor(s.folder, trees);
        if (!home || this.key(home) !== here) continue;
        names.push(s.id === callerId ? 'you' : `"${cleanSenderName(s.name)}"`);
      }
      for (const p of this.pending.values()) {
        if (p === self || p.jobId || !p.folder || this.key(p.folder) !== here) continue;
        names.push(`"${cleanSenderName(p.title ?? '') || 'a session'}" (starting)`);
      }
      if (names.length <= MAX_NAMED) return names;
      return [...names.slice(0, MAX_NAMED), `${names.length - MAX_NAMED} more`];
    } catch (err) {
      this.deps.log.warn('started-sessions: listing who is in a folder threw', { error: errorText(err) });
      return [];
    }
  }

  // ── telling a starter ─────────────────────────────────────────────────────

  /**
   * Put `text` in front of the session on `starterCard` as a prompt: at once
   * when it is ready, queued in memory when it is waiting on the user. FALSE
   * when it is not running at all; then nobody is told and the caller says so.
   * `onLost` runs for a queued message that is dropped instead (the starter
   * ended, or the queue overflowed); not when this returns false. `wanted` is
   * asked when a queued message goes out: by then it may be wrong to say.
   *
   * TRUE IS NOT "it will hear it" for one that only the user may write to
   * (`HeldWorkers`): it waits here for as long as that is so. Who counts on an answer
   * asks that first.
   */
  tell(starterCard: string, text: NoticeText, onSent?: () => void, onLost?: () => void, wanted?: () => boolean): boolean {
    if (this.stopped) return false;
    const liveId = this.deps.liveIdFor(starterCard);
    const s = liveId ? this.deps.resolve(liveId) : undefined;
    if (!liveId || !s?.ok || s.value.id !== liveId || s.value.exited || s.value.status === 'crashed') {
      this.deps.log.info('a starter is not running; it was not told', { cardId: starterCard });
      return false;
    }
    if (this.takes(liveId, s.value.status)) {
      const words = this.wordsOf(text);
      if (words === undefined) {
        this.run(onLost, 'recording a lost notice');
        return true;
      }
      if (this.send(starterCard, liveId, words)) {
        this.run(onSent, 'recording a sent notice');
        return true;
      }
    }
    // `onSent` runs when this really goes in, and NOT when it is dropped (the
    // starter ended, the app quit, or the queue overflowed): whatever it
    // records as said must not be recorded for a message nobody received.
    const q = this.outbox.get(starterCard) ?? [];
    q.push({ text, ...(onSent ? { onSent } : {}), ...(onLost ? { onLost } : {}), ...(wanted ? { wanted } : {}) });
    while (q.length > MAX_QUEUED_NOTICES) this.run(q.shift()?.onLost, 'recording a lost notice');
    this.outbox.set(starterCard, q);
    return true;
  }

  /**
   * Does a message that is sent now go in? Not during a turn of a session whose engine
   * would only keep it until that is over: it is kept here for so long, where what it
   * says is still owed if the session ends first (issue 2345).
   */
  private takes(liveId: string, status: SessionStatus): boolean {
    return READY.has(status) && (status !== 'working' || !this.waitsForTurn(liveId));
  }

  /** Is a message sent to it during a turn only read after that (`queuesPrompts`)? */
  private waitsForTurn(liveId: string): boolean {
    try {
      return this.deps.queuesPrompts?.(liveId) === true;
    } catch (err) {
      this.deps.log.warn('started-sessions: asking whether a message goes in now threw', { sessionId: liveId, error: errorText(err) });
      return false;
    }
  }

  /** Run a notice's bookkeeping; what it throws is logged, never passed on. */
  private run(fn: (() => void) | undefined, what: string): void {
    try {
      fn?.();
    } catch (err) {
      this.deps.log.warn(`started-sessions: ${what} threw`, { error: errorText(err) });
    }
  }

  private flush(starterCard: string, liveId: string): void {
    const q = (this.outbox.get(starterCard) ?? [])
      .filter((e) => this.stillWanted(e.wanted))
      .flatMap((e) => {
        const words = this.wordsOf(e.text);
        if (words !== undefined) return [{ e, words }];
        this.run(e.onLost, 'recording a lost notice');
        return [];
      });
    // out of the queue BEFORE it is sent: a prompt that goes in makes the session
    // `working`, which comes back here before `send` returns and would send it twice
    this.outbox.delete(starterCard);
    if (q.length === 0) return;
    // one prompt, so a starter that was away for five reports takes one turn
    if (!this.send(starterCard, liveId, q.map((n) => n.words).join('\n\n'))) {
      // what it says is asked for again when it does go in
      this.outbox.set(starterCard, [...q.map((n) => n.e), ...(this.outbox.get(starterCard) ?? [])]);
      return;
    }
    for (const { e } of q) this.run(e.onSent, 'recording a sent notice');
  }

  /** The words of a notice as they are now; undefined when it has none (any more). */
  private wordsOf(text: NoticeText): string | undefined {
    if (typeof text === 'string') return text;
    try {
      return text();
    } catch (err) {
      this.deps.log.error('started-sessions: putting a notice together threw', { error: errorText(err) });
      return undefined;
    }
  }

  private stillWanted(wanted: (() => boolean) | undefined): boolean {
    try {
      return wanted?.() !== false;
    } catch (err) {
      this.deps.log.warn('started-sessions: asking whether a notice still counts threw', { error: errorText(err) });
      return true;
    }
  }

  private send(starterCard: string, liveId: string, text: string): boolean {
    try {
      const promptId = crypto.randomUUID();
      if (this.deps.submit(liveId, text, promptId) !== true) return false;
      this.lastPrompt.set(starterCard, promptId);
      return true;
    } catch (err) {
      this.deps.log.error('could not submit to a starter', { sessionId: liveId, error: errorText(err) });
      return false;
    }
  }

  // ── counting ──────────────────────────────────────────────────────────────

  /** Sessions `byCard` started that are running and have not reported, plus starts under way. */
  runningFor(byCard: string): number {
    let n = 0;
    for (const p of this.pending.values()) if (p.byCard === byCard) n++;
    for (const c of this.deps.store.startedCards()) {
      if (c.startedBy.cardId === byCard && !c.startedBy.reported && this.running(c.cardId)) n++;
    }
    return n;
  }

  /** Is a message of switchboard's waiting for this card's session, or is the card being closed? */
  hasComing(cardId: string): boolean {
    return this.outbox.has(cardId) || this.beingClosed(cardId);
  }

  /** Has this card a process that is running? */
  private running(cardId: string): boolean {
    if (this.deps.isWaking?.(cardId)) return true;
    const liveId = this.deps.liveIdFor(cardId);
    const s = liveId ? this.deps.resolve(liveId) : undefined;
    return !!liveId && !!s?.ok && s.value.id === liveId && !s.value.exited && s.value.status !== 'crashed';
  }

  /** A started session that is running and has not reported. */
  private busy(cardId: string): boolean {
    const link = this.deps.store.cardStartedBy(cardId);
    return !!link && !link.reported && this.running(cardId);
  }

  private sweep(): void {
    for (const p of [...this.pending.values()]) if (this.expired(p)) this.expire(p);
  }

  /** The same folder, as the filesystem writes it; as given when that cannot be told. */
  private spelled(p: string): string {
    try {
      return this.deps.spell?.(p) ?? p;
    } catch {
      return p;
    }
  }

  private key(p: string): string {
    return pathKey(path.normalize(this.spelled(p)));
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}

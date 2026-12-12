// Sessions started by sessions (#1800): `start_session`,
// `report_to_orchestrator` and `close_session` (#1844), and what switchboard
// tells an orchestrator itself.
//
// An orchestrator session starts REAL sessions in its own repository's
// worktrees. Each is an ordinary session (its own row, tab, approvals); the
// only things that make it a worker are the link saved on its card and its
// first prompt, which carries the report-back contract.
//
// THE RULES THIS MODULE KEEPS
//
//  * A session can only be started inside the CALLER'S OWN REPOSITORY: an
//    existing worktree of it, or a new one built by the worktree job. Never an
//    arbitrary folder.
//  * At most `maxStarted` sessions per starter that are running and have not
//    reported. 0 turns starting off.
//  * A started session reports ONCE, and only for itself: the caller comes from
//    its bus token, so there is no argument through which it could report for
//    another.
//  * The starter is told by switchboard at most twice per worker without a
//    report: once when the worker's process ends, once when its turn ended and
//    it sat idle. A turn ending is not a report and is not announced as one.
//  * A starter may CLOSE a session it started (#1844), and only that: once it
//    has reported or ended, never while a question or an approval waits on
//    the user, never a card the user pinned. Nothing is closed by itself when
//    a worker reports: the user reads what it did first. A worktree goes only
//    when asked, only when the close leaves it empty, and only through the
//    window's own removal path, which is never forced.
//  * Fail-open: nothing here throws, and a failed start touches nothing else.
//
// TRANSPORT-FREE like `delivery.ts`: the window, git, the job runner and the
// session manager arrive as functions.
import crypto from 'crypto';
import path from 'path';
import { errorText } from '../../shared/error-text';
import type { Logger } from '../log/logger';
import type { SessionStatus, SessionSummary } from '../../shared/sessions';
import { pathKey, type NewWorktreeRequest, type ProjectBranches, type WorktreeJob } from '../../shared/projects';
import {
  cleanSenderName,
  formatSiblingPrompt,
  hasUnsafeControl,
  markerRef,
  normalizeNewlines,
} from '../../shared/sibling-message';
import {
  CLOSE_REMOVE_ARG,
  REPORT_SUMMARY_CAP,
  START_NAME_MAX,
  START_PROMPT_CAP,
  START_SETTING_MAX,
  closeBlockOf,
  describeStartSettings,
  isWorkerOutcome,
  startPrompt,
  type CloseCardRequest,
  type CloseCardResult,
  type StartCardRequest,
  type StartSettings,
  type StartedBy,
  type StartedByChange,
  type WorkerOutcome,
} from '../../shared/started-sessions';
import type { QueryResult } from './queries';

/** How long `start_session` waits for the window to start the session. */
export const START_WAIT_MS = 8_000;
/**
 * How long `close_session` waits for the window (#1844). Inside the bus
 * host's 12 s, like `START_WAIT_MS`. A worktree removal may run past it; the
 * receipt then says it is under way, and the starter is told only if it fails.
 */
export const CLOSE_WAIT_MS = 8_000;
/** A close whose removal never answered is forgotten after this. */
export const CLOSE_LATE_TTL_MS = 10 * 60_000;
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

/** Statuses in which a starter takes a report at once (queued behind a running turn). */
const READY: ReadonlySet<SessionStatus> = new Set<SessionStatus>(['idle', 'done', 'working']);

/** A start main is holding until the window's card asks for it. */
export interface PendingStart {
  startId: string;
  /** the starter's CARD */
  byCard: string;
  byName: string;
  title: string;
  /** the first prompt, contract included */
  prompt: string;
  /** set while a worktree is being built for it */
  jobId?: string;
  folder: string;
  at: number;
  /** the model and effort it was asked to run on (#1809), already checked */
  settings?: StartSettings;
  /** a card has taken it and is setting it up; no second card may */
  claimed?: boolean;
}

/** What `began` tells a `start` call that is still waiting. */
interface Began {
  liveId: string;
  /** the first prompt went in */
  sent: boolean;
  /** what went wrong setting what was asked for, one whole clause each; empty when all took */
  problems: string[];
}

/** What `applyStartSettings` needs of the session manager; a verdict is `shared/control.ts`'s. */
export interface StartSettingsControls {
  setModel(liveId: string, model: string): Promise<{ ok: true } | { ok: false; reason: string; message: string }>;
  setEffort(liveId: string, level: string): Promise<{ ok: true } | { ok: false; reason: string; message: string }>;
  /** the model took: the card's model chip should say so */
  modelSet(liveId: string, model: string): void;
  /** an effort set was attempted: the card's effort chip should read again */
  effortTried(liveId: string): void;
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
    try {
      const v = await controls.setEffort(liveId, want.effort);
      if (!v.ok) problems.push(failed(`the effort ${want.effort}`, v));
    } catch (err) {
      problems.push(failed(`the effort ${want.effort}`, { reason: 'failed', message: errorText(err) }));
    }
    // even after a failure: a level that lands late would leave the chip stale
    try {
      controls.effortTried(liveId);
    } catch {
      // the chip is decoration
    }
  }
  return problems;
}

/**
 * One model the install offers, as `start_session` checks a request against
 * it (#1809). `efforts` is empty for a model with no effort levels.
 */
export interface StartOffer {
  value: string;
  efforts: string[];
}

/**
 * The offers out of a `models.list()` answer. Lenient like `readModels`: an
 * entry with no usable `value` is dropped. `supportedEffortLevels` is the
 * name the Claude CLI's list measured with (`claude-effort.ts`).
 */
export function startOffersOf(response: Record<string, unknown>): StartOffer[] {
  const raw = response.models;
  if (!Array.isArray(raw)) return [];
  const out: StartOffer[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    if (typeof e.value !== 'string' || !e.value) continue;
    const efforts = Array.isArray(e.supportedEffortLevels)
      ? e.supportedEffortLevels.filter((l): l is string => typeof l === 'string' && !!l)
      : [];
    out.push({ value: e.value, efforts });
  }
  return out;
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
      max: number;
      /** what was asked for (#1809); absent when nothing was */
      settings?: StartSettings;
      /** what it would not take, in plain words; absent when everything took */
      settingsProblems?: string[];
    }
  /** the card was asked for and has not started yet */
  | { state: 'starting'; name: string; folder: string; running: number; max: number; settings?: StartSettings }
  /** a worktree is being built; the session starts when it is ready */
  | { state: 'building'; name: string; folder: string; branch: string; running: number; max: number; settings?: StartSettings };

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
    maxStarted(): number;
  };
  /** the repository's worktrees as git lists them, or null when it is not a repository */
  worktrees(folder: string): Promise<readonly { path: string }[] | null>;
  /** the project this folder's repository is open as, or null */
  projectFor(folder: string): Promise<{ id: string } | null>;
  branches(folder: string): Promise<ProjectBranches | null>;
  startJob(req: NewWorktreeRequest): Promise<WorktreeJob | null>;
  /** ask the window for a card; FALSE when there is no window */
  pushCard(req: StartCardRequest): boolean;
  submit(liveId: string, text: string): boolean;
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
  push(change: StartedByChange): void;
  /** one spelling for a folder (Windows short names); identity when absent */
  spell?: (p: string) => string;
  log: Logger;
  now?: () => number;
  startWaitMs?: number;
  idleNoticeMs?: number;
  closeWaitMs?: number;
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
    case 'unreadable':
      return 'git could not say what is in it, so it was left alone';
    case 'still-open':
      return 'a process was still holding the folder';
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

export class StartedSessions {
  private readonly pending = new Map<string, PendingStart>();
  /** startId → the `start` call waiting to hear the session began */
  private readonly waiting = new Map<string, (r: Began | null) => void>();
  private stopped = false;
  /** starter card → messages it was not ready for, oldest first */
  private readonly outbox = new Map<string, string[]>();
  /** worker cards whose starter has been told it ended without reporting */
  private readonly toldEnded = new Set<string>();
  /** worker cards whose starter has been told it sat idle */
  private readonly toldIdle = new Set<string>();
  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** jobs whose failed setup has been announced */
  private readonly toldSetup = new Set<string>();
  /** request id → a close the window has been asked for (#1844) */
  private readonly closing = new Map<string, PendingClose>();

  constructor(private readonly deps: StartedSessionsDeps) {}

  // ── start_session ─────────────────────────────────────────────────────────

  async start(callerId: string, args: Record<string, unknown>): Promise<QueryResult<StartReceipt>> {
    try {
      return await this.startInner(callerId, args);
    } catch (err) {
      this.deps.log.error('start_session threw', { sessionId: callerId, error: errorText(err) });
      return { ok: false, reason: 'switchboard could not start the session' };
    }
  }

  private async startInner(callerId: string, args: Record<string, unknown>): Promise<QueryResult<StartReceipt>> {
    const max = this.deps.store.maxStarted();
    if (max <= 0) {
      return {
        ok: false,
        reason: 'the user has turned off sessions starting other sessions (Settings, Sessions started by sessions)',
      };
    }
    const me = this.deps.resolve(callerId);
    const byCard = this.deps.cardIdFor(callerId);
    if (!me.ok || me.value.id !== callerId || !byCard) {
      return { ok: false, reason: 'switchboard could not tell which session is asking' };
    }
    const caller = me.value;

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
    if (hasFolder === hasBranch) {
      return {
        ok: false,
        reason:
          'give exactly one of "folder" (an existing worktree of this repository) or "branch" (switchboard ' +
          'builds a new worktree for it)',
      };
    }
    if (args.name !== undefined && typeof args.name !== 'string') {
      return { ok: false, reason: 'the name must be text' };
    }
    if (args.base !== undefined && typeof args.base !== 'string') {
      return { ok: false, reason: 'the base must be text' };
    }
    for (const arg of ['model', 'effort'] as const) {
      const v = args[arg];
      // `null` is how some callers spell an optional argument they left out
      if (v === undefined || v === null) continue;
      if (typeof v !== 'string' || v.length > START_SETTING_MAX || hasUnsafeControl(v)) {
        return { ok: false, reason: `the ${arg} must be a short name, as plain text` };
      }
    }

    // One level only. A started session that could start its own would turn a
    // limit of 4 into 4, 16, 64 sessions with nobody in the loop.
    if (this.deps.store.cardStartedBy(byCard)) {
      return {
        ok: false,
        reason:
          'this session was itself started by another session, and a started session cannot start more. Do the ' +
          'work here, or say in your report what else needs a session',
      };
    }

    const running = this.runningFor(byCard);
    if (running >= max) {
      return {
        ok: false,
        reason:
          `you already have ${running} started session${running === 1 ? '' : 's'} that have not reported, and the ` +
          `limit is ${max}. Wait for one to report (you will be told) before starting another`,
      };
    }
    this.sweep();
    if (this.pending.size >= MAX_PENDING_STARTS) {
      return { ok: false, reason: 'too many sessions are being started at once; try again shortly' };
    }

    const byName = cleanSenderName(caller.name);
    const named = typeof args.name === 'string' ? cleanSenderName(args.name.trim()).slice(0, START_NAME_MAX) : '';
    const startId = crypto.randomUUID();
    const prompt = startPrompt(byName, task);

    // The slot is taken HERE, before the first await. An AI starts its workers
    // in one breath: ten calls that each awaited git before counting would all
    // read "0 running" and all start. An unplaced entry (no folder) counts
    // toward the limit and cannot be claimed by a card.
    const held: PendingStart = {
      startId,
      byCard,
      byName,
      title: named || (hasBranch ? (args.branch as string).trim() : 'worker'),
      prompt,
      folder: '',
      at: this.now(),
    };
    this.pending.set(startId, held);
    let placed: QueryResult<StartReceipt>;
    try {
      placed = await this.place(held, caller, args, hasFolder, named, max);
    } catch (err) {
      this.pending.delete(startId);
      throw err;
    }
    if (!placed.ok) this.pending.delete(startId);
    return placed;
  }

  /** Everything `start` awaits. A refusal here gives the slot back (the caller does it). */
  private async place(
    held: PendingStart,
    caller: SessionSummary,
    args: Record<string, unknown>,
    hasFolder: boolean,
    named: string,
    max: number
  ): Promise<QueryResult<StartReceipt>> {
    const { startId, byCard } = held;
    const callerId = caller.id;

    // ── the model and effort, checked before anything is built (#1809) ──
    const wanted = await this.settingsFor(callerId, args);
    if (!wanted.ok) return wanted;
    const settings = wanted.value;
    if (settings) held.settings = settings;
    const asked = settings ? { settings } : {};

    // ── an existing worktree ──
    if (hasFolder) {
      const trees = await this.deps.worktrees(caller.folder).catch(() => null);
      if (!trees) {
        return {
          ok: false,
          reason: 'this session is not working in a git repository, so there are no worktrees to start a session in',
        };
      }
      const want = this.key(nativeFolder((args.folder as string).trim()));
      const hit = trees.find((t) => this.key(t.path) === want);
      if (!hit) {
        const have = trees.map((t) => t.path).join(', ');
        return {
          ok: false,
          reason:
            'that folder is not a worktree of this repository. A session can only be started in one of its ' +
            `worktrees: ${have}. To make a new one, pass "branch" instead`,
        };
      }
      const title = named || path.basename(hit.path) || 'worker';
      held.title = title;
      held.folder = hit.path;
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
            max,
            ...asked,
            ...(began.problems.length > 0 ? { settingsProblems: began.problems } : {}),
          },
        };
      }
      return { ok: true, value: { state: 'starting', name: title, folder: hit.path, running: count, max, ...asked } };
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
    const base =
      typeof args.base === 'string' && args.base.trim() !== ''
        ? args.base.trim()
        : (branches?.projectBase ?? branches?.defaultBase ?? undefined);
    const title = named || branch;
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
    this.deps.log.info('start_session: building a worktree', { from: callerId, jobId: job.id });
    return {
      ok: true,
      value: {
        state: 'building',
        name: job.title,
        folder: job.path,
        branch,
        running: this.runningFor(byCard),
        max,
        ...asked,
      },
    };
  }

  /**
   * The model and effort a start asked for, checked against what the caller's
   * own AI offers (#1809). Nothing asked for is `undefined` and reads nothing.
   *
   * CHECKED HERE, NOT LEFT TO THE NEW SESSION. An orchestrator that asked for
   * the cheap model and got the default is the failure these arguments exist
   * to prevent, and by the time the new session could refuse a name a worktree
   * may have been built for it. So a name the install does not offer is
   * refused up front, and the refusal names the ones it does. (The CLI also
   * answers `success` to an effort level it does not know and changes
   * nothing; `claude-effort.ts`.)
   *
   * The caller's list stands in for the new session's: a started session runs
   * on the same install. The check for an effort given alone reads the list's
   * `default` entry, which is not the user's default when they have pinned a
   * model in Claude Code's settings. Where either guess is wrong, the session
   * itself has the last word when it starts (`applyStartSettings`), and the
   * starter is told.
   */
  private async settingsFor(
    callerId: string,
    args: Record<string, unknown>
  ): Promise<QueryResult<StartSettings | undefined>> {
    const askedModel = typeof args.model === 'string' ? args.model.trim() : '';
    const askedEffort = typeof args.effort === 'string' ? args.effort.trim() : '';
    if (!askedModel && !askedEffort) return { ok: true, value: undefined };
    let offers: StartOffer[] | null = null;
    try {
      offers = (await this.deps.offers?.(callerId)) ?? null;
    } catch {
      offers = null;
    }
    if (!offers || offers.length === 0) {
      return {
        ok: false,
        reason:
          "switchboard could not read which models this session's AI offers, so it cannot check the model or " +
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
            `"${cleanSenderName(askedModel)}" is not a model this install offers. The ones it offers: ` +
            `${offers.map((o) => cleanSenderName(o.value)).join(', ').slice(0, 600)}`,
        };
      }
    }
    if (!askedEffort) return { ok: true, value: entry ? { model: entry.value } : undefined };
    // no model asked for: the level is for the default one
    const on = entry ?? offers.find((o) => o.value === 'default') ?? offers[0];
    const onName = entry ? `the model ${entry.value}` : 'the default model';
    if (on.efforts.length === 0) {
      return {
        ok: false,
        reason: `${onName} has no effort levels, so an effort cannot be chosen for it. Leave "effort" out`,
      };
    }
    const level = on.efforts.find((l) => same(l, askedEffort));
    if (!level) {
      return {
        ok: false,
        reason:
          `"${cleanSenderName(askedEffort)}" is not an effort level ${onName} takes. The ones it takes: ` +
          `${on.efforts.join(', ')}`,
      };
    }
    return { ok: true, value: { ...(entry ? { model: entry.value } : {}), effort: level } };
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
    return p;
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
    this.pending.delete(p.startId);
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
   */
  began(startId: string, cardId: string, liveId: string, sent: boolean, problems: readonly string[] = []): void {
    const p = this.pending.get(startId);
    if (!p) return;
    this.pending.delete(startId);
    if (p.jobId) this.toldSetup.delete(p.jobId);
    const by: StartedBy = { cardId: p.byCard, name: p.byName, at: new Date(this.now()).toISOString() };
    try {
      const kept = this.deps.store.setCardStartedBy(cardId, by);
      this.deps.push({ cardId, startedBy: kept });
    } catch (err) {
      this.deps.log.error('could not save who started a session', { cardId, error: errorText(err) });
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
    if (waiter) waiter({ liveId, sent, problems: [...problems] });
    else {
      if (!sent) {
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

  /** A worktree job changed: a build that failed is news for whoever asked for it. */
  jobChanged(job: WorktreeJob): void {
    try {
      // by the start id the job carries, so a build that fails before `start`
      // has heard its job id is still found
      const held =
        (job.startId ? this.pending.get(job.startId) : undefined) ??
        [...this.pending.values()].find((p) => p.jobId === job.id);
      if (!held) return;
      if (job.phase === 'failed') {
        this.pending.delete(held.startId);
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
          if (this.pending.get(held.startId) === held && !held.claimed) this.pending.delete(held.startId);
        }, 60_000).unref?.();
      }
    } catch (err) {
      this.deps.log.warn('started-sessions: reading a job change threw', { error: errorText(err) });
    }
  }

  // ── report_to_orchestrator ────────────────────────────────────────────────

  report(callerId: string, outcome: unknown, summary: unknown): QueryResult<ReportReceipt> {
    try {
      const cardId = this.deps.cardIdFor(callerId);
      const link = cardId ? this.deps.store.cardStartedBy(cardId) : undefined;
      if (!cardId || !link) {
        return {
          ok: false,
          reason:
            'this session was not started by another session, so there is nobody to report to. Tell the user ' +
            'directly instead',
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
      this.clearIdle(cardId);
      const me = this.deps.resolve(callerId);
      const from = { id: callerId, name: me.ok && me.value.id === callerId ? cleanSenderName(me.value.name) : '(unknown session)' };
      const body = `Report from a session you started. Outcome: ${outcome.toUpperCase()}.\n\n${text}`;
      const told = this.tell(link.cardId, formatSiblingPrompt(from, body, 'report', markerRef(crypto.randomUUID())));
      this.deps.log.info('worker report', { sessionId: callerId, outcome, to: link.cardId, told });
      return { ok: true, value: { outcome, starterName: link.name, told } };
    } catch (err) {
      this.deps.log.error('report_to_orchestrator threw', { sessionId: callerId, error: errorText(err) });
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
   * NOT GATED ON THE SETTING, unlike `owns`: with "sessions started by
   * sessions" at 0 nothing new can be started, but tidying up what already
   * exists starts nothing, and refusing it would leave the cards for the user.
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
    if (block === 'waiting') {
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
    if (!this.deps.pushClose) return { ok: false, reason: 'closing a session is not available here' };

    this.sweepCloses();
    // a card stays in the store until the window reports it gone, so a second
    // call for it would pass every check above and close it twice
    if ([...this.closing.values()].some((c) => c.cardId === target.cardId)) {
      return { ok: false, reason: `"${target.name}" is already being closed. Do not ask again` };
    }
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
      const timer = setTimeout(() => settle(entry.closedPending ?? null), this.deps.closeWaitMs ?? CLOSE_WAIT_MS);
      timer.unref?.();
      this.closing.set(requestId, entry);
      let pushed = false;
      try {
        pushed = this.deps.pushClose!({ requestId, cardId: target.cardId, removeWorktree: remove === true });
      } catch (err) {
        this.deps.log.error('close_session: asking the window threw', { error: errorText(err) });
      }
      if (!pushed) settle('no-window');
    });

    if (answer === 'no-window' || answer === null || !answer.closed) {
      if (!wasTold) this.toldEnded.delete(target.cardId);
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
            : answer.notClosed === 'busy'
              ? `"${target.name}" started working again, or now has something waiting for the user, so it was ` +
                'not closed. Look at it with list_sessions before asking again'
              : `"${target.name}" is no longer open in the window, so there was nothing to close`,
      };
    }
    this.clearIdle(target.cardId);
    this.toldIdle.delete(target.cardId);
    const left = mine.length - 1;
    const w = answer.worktree;
    this.deps.log.info('a starter closed a session it started', {
      by: byCard,
      cardId: target.cardId,
      worktree: !w ? 'not asked' : 'pending' in w ? 'pending' : w.removed ? 'removed' : w.why,
    });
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
   * The window's answer to a close it was asked for. It may answer twice: the
   * card is closed and its worktree is being removed, then how that ended. A
   * removal that ends after `close` has answered is news only when it FAILED.
   */
  closeDone(result: CloseCardResult | undefined): void {
    try {
      if (!result) return;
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

  /** Does `callerId` (a live session) own the session on `targetCardId`? */
  owns(callerId: string, targetCardId: string): boolean {
    try {
      // off means off: with the setting at 0 a starter's messages are held like anyone's
      if (this.deps.store.maxStarted() <= 0) return false;
      const mine = this.deps.cardIdFor(callerId);
      return !!mine && this.deps.store.cardStartedBy(targetCardId)?.cardId === mine;
    } catch {
      return false;
    }
  }

  /** A session's status moved. */
  statusChanged(liveId: string, to: SessionStatus): void {
    try {
      const cardId = this.deps.cardIdFor(liveId);
      if (!cardId) return;
      // a starter that became ready takes what was waiting for it
      if (READY.has(to) && this.outbox.has(cardId)) this.flush(cardId, liveId);
      if (this.pending.size > 0) this.sweep();
      const link = this.deps.store.cardStartedBy(cardId);
      if (!link || link.reported) return;
      if (to === 'crashed') return this.ended(liveId);
      // `done` settles to `idle` by itself after a minute; that is the same
      // quiet, not the end of it, and must not cancel the notice
      if (to === 'done' || to === 'idle') this.armIdle(cardId, liveId, link);
      else {
        this.clearIdle(cardId);
        // it is running again (the user restarted it): a later death is news
        if (to === 'working') this.toldEnded.delete(cardId);
      }
    } catch (err) {
      this.deps.log.warn('started-sessions: a status change threw', { sessionId: liveId, error: errorText(err) });
    }
  }

  /** A session's process is gone (exit, crash, close, restart). */
  ended(liveId: string): void {
    try {
      const cardId = this.deps.cardIdFor(liveId);
      if (!cardId) return;
      this.outbox.delete(cardId);
      this.clearIdle(cardId);
      const link = this.deps.store.cardStartedBy(cardId);
      if (!link || link.reported || this.toldEnded.has(cardId)) return;
      this.toldEnded.add(cardId);
      const me = this.deps.resolve(liveId);
      const name = me.ok && me.value.id === liveId ? label(me.value) : 'a session';
      this.tell(
        link.cardId,
        `[switchboard: ${name}, which you started, has ENDED without reporting. Its process is gone (it exited, ` +
          'crashed, or the user closed or restarted it), so no report is coming unless the user starts it ' +
          'again. Its earlier output can still be read with get_session_output.]'
      );
    } catch (err) {
      this.deps.log.warn('started-sessions: an exit threw', { sessionId: liveId, error: errorText(err) });
    }
  }

  private armIdle(cardId: string, liveId: string, link: StartedBy): void {
    if (this.toldIdle.has(cardId) || this.idleTimers.has(cardId)) return;
    const timer = setTimeout(() => {
      this.idleTimers.delete(cardId);
      try {
        const now = this.deps.store.cardStartedBy(cardId);
        const s = this.deps.resolve(liveId);
        if (!now || now.reported || !s.ok || s.value.id !== liveId || s.value.exited) return;
        if (s.value.status !== 'done' && s.value.status !== 'idle') return;
        this.toldIdle.add(cardId);
        this.tell(
          link.cardId,
          `[switchboard: ${label(s.value)}, which you started, finished a turn a while ago and has NOT reported. ` +
            'It is still open and idle, not ended. Read its output with get_session_output, then either send ' +
            'it what it needs with send_to_session or treat its work as unfinished. You will not be told ' +
            'about this session being idle again.]'
        );
      } catch (err) {
        this.deps.log.warn('started-sessions: the idle check threw', { cardId, error: errorText(err) });
      }
    }, this.deps.idleNoticeMs ?? IDLE_NOTICE_MS);
    timer.unref?.();
    this.idleTimers.set(cardId, timer);
  }

  private clearIdle(cardId: string): void {
    const t = this.idleTimers.get(cardId);
    if (t) clearTimeout(t);
    this.idleTimers.delete(cardId);
  }

  /** Stop every timer (app shutdown, tests). */
  stop(): void {
    // every session is about to exit; none of those exits is news for a starter
    this.stopped = true;
    for (const t of this.idleTimers.values()) clearTimeout(t);
    this.idleTimers.clear();
    for (const settle of [...this.waiting.values()]) settle(null);
    for (const c of [...this.closing.values()]) c.settle?.(null);
    this.closing.clear();
  }

  // ── telling a starter ─────────────────────────────────────────────────────

  /**
   * Put `text` in front of the session on `starterCard` as a prompt: at once
   * when it is ready, queued in memory when it is waiting on the user. FALSE
   * when it is not running at all; then nobody is told and the caller says so.
   */
  private tell(starterCard: string, text: string): boolean {
    if (this.stopped) return false;
    const liveId = this.deps.liveIdFor(starterCard);
    const s = liveId ? this.deps.resolve(liveId) : undefined;
    if (!liveId || !s?.ok || s.value.id !== liveId || s.value.exited || s.value.status === 'crashed') {
      this.deps.log.info('a starter is not running; it was not told', { cardId: starterCard });
      return false;
    }
    if (READY.has(s.value.status) && this.send(liveId, text)) return true;
    const q = this.outbox.get(starterCard) ?? [];
    q.push(text);
    while (q.length > MAX_QUEUED_NOTICES) q.shift();
    this.outbox.set(starterCard, q);
    return true;
  }

  private flush(starterCard: string, liveId: string): void {
    const q = this.outbox.get(starterCard);
    if (!q || q.length === 0) return;
    // one prompt, so a starter that was away for five reports takes one turn
    if (this.send(liveId, q.join('\n\n'))) this.outbox.delete(starterCard);
  }

  private send(liveId: string, text: string): boolean {
    try {
      return this.deps.submit(liveId, text) === true;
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
      if (c.startedBy.cardId !== byCard || c.startedBy.reported) continue;
      const liveId = this.deps.liveIdFor(c.cardId);
      const s = liveId ? this.deps.resolve(liveId) : undefined;
      if (liveId && s?.ok && s.value.id === liveId && !s.value.exited && s.value.status !== 'crashed') n++;
    }
    return n;
  }

  private sweep(): void {
    for (const p of [...this.pending.values()]) if (this.expired(p)) this.expire(p);
  }

  private key(p: string): string {
    let spelled = p;
    try {
      spelled = this.deps.spell?.(p) ?? p;
    } catch {
      // the folder as given
    }
    return pathKey(path.normalize(spelled));
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}

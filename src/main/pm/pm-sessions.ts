// PM sessions (issue 2143, epic 2142): the role, the jobs, the tools that move
// them, and what a PM session's `start_session` may do.
//
// THE RULES THIS MODULE KEEPS
//
//  * The role is a switch on an ordinary Claude session's card. It cannot be
//    turned off while a job is running, and a session another session started
//    cannot have it (it could not start worker sessions anyway).
//  * Main owns the record (ADR 0001). It changes only through here: a PM
//    session's tools, its worker sessions' `set_item_stage`, and the user's own
//    asks from the window. Who is calling comes from the bus token, never from
//    an argument.
//  * Every change is saved, pushed to the window and copied to a readable
//    file, in that order. The copy is the one that may fail.
//  * What the user decided is held HERE, not in the PM session's instructions:
//    a paused job starts nothing, and an item gets one retry before it ends as
//    Failed (issue 2147). What follows an ending is `job-ends.ts`'s and
//    `item-close.ts`'s; pausing is `job-pause.ts`'s.
//  * Fail-open: nothing here throws at a caller, and a PM feature that breaks
//    leaves an ordinary session behind.
//
// TRANSPORT-FREE like `started-sessions.ts`: the store, the session manager,
// git and the window arrive as functions.
import crypto from 'crypto';
import path from 'path';
import { errorText } from '../../shared/error-text';
import {
  JOB_TEXT_MAX,
  PAST_JOBS_MAX,
  YOU_CLOSED_IT,
  atOnceOf,
  effectivePolicy,
  isJobControl,
  jobOverridesOf,
  jobRunning,
  itemThatEndsWith,
  lineOf,
  ruleFor,
  type AfterEnding,
  type EditTold,
  type ItemSession,
  type Job,
  type JobItem,
  type JobRequest,
  type ModelChoice,
  type NewPmStart,
  type PmAnswer,
  type PmChange,
  type PmRecord,
  type PmRefusal,
  type PmSettings,
  type PmTextKey,
  type WorkerMode,
} from '../../shared/pm';
import {
  ITEMS_ARG,
  ITEM_ARG,
  ITEM_ENDING_ARG,
  ITEM_REASON_ARG,
  ITEM_STAGE_ARG,
  JOB_PLAYBOOK_ARG,
  START_ITEM_ARG,
  START_PURPOSE_ARG,
  WORKER_PURPOSES,
  isWorkerPurpose,
  type WorkerPurpose,
} from '../../shared/pm-tools';
import { CLAUDE_PROVIDER_ID } from '../../shared/claude-extra-args';
import {
  COMMAND_FIELDS,
  NO_RULES,
  commandName,
  fillCommand,
  UNREAD_RULES,
  projectChoices,
  type ProjectRules,
  type RulesLock,
} from '../../shared/pm-rules';
import { pathKey } from '../../shared/projects';
import { isAutonomyMode, type AutonomyMode } from '../../shared/sessions';
import { hasUnsafeControl, normalizeNewlines } from '../../shared/sibling-message';
import { START_NAME_MAX, isWorkerOutcome, type StartSettings } from '../../shared/started-sessions';
import type { PlanLimitReport } from '../../shared/plan-limit';
import type { WorkerOutcome } from '../../shared/started-sessions';
import type { SessionStatus } from '../../shared/sessions';
import type { Logger } from '../log/logger';
import type { QueryResult } from '../sessions/queries';
import { nativeFolder, type NoticeText } from '../sessions/started-sessions';
import { ItemCloser, afterFor, closeLater, type ItemClose, type ItemRef } from './item-close';
import { badChoices, editedSettings, sameSettings, saidCommands, withSettings } from './job-edit';
import { JobEditNews } from './job-edit-news';
import { JobEnds, leftAsItIs, type JobBook } from './job-ends';
import type { PmHooks } from './job-hooks';
import { pmPhoneName, projectNameFor, workerPhoneName, type NamedProject } from './phone-name';
import { JobPauses } from './job-pause';
import { JobResume, type ResumeSessions } from './job-resume';
import {
  addItems,
  jobInNewFolder,
  endItem,
  failedTooSoon,
  itemIn,
  itemOfSession,
  lastWord,
  linkSession,
  markFailed,
  moveStage,
  newJob,
  noSuchItem,
  pausedWords,
  retryOf,
  sessionIn,
  setFlag,
  takenUp,
  updateItem,
  userWrote,
} from './job-record';
import { commandInstructions, describeJob, pmBriefing, settingsBlock, withProjectText, workerPrompt } from './prompts';

/** A new PM session nobody opened a card for is forgotten after this. */
export const PENDING_PM_TTL_MS = 15 * 60_000;

/** Windows has said it may be ending the session: an exit this soon after it is no news. */
export const QUIT_SOON_MS = 60_000;

/** What `sessions:create` needs of a start main is holding for a card. */
export interface CardStart {
  startId: string;
  /** the first prompt */
  prompt: string;
  settings?: StartSettings;
  mode?: AutonomyMode;
  allowAll?: boolean;
  /** the AI it must run on; absent = the user's default */
  ai?: string;
  /** words added to its system prompt, on this start and every later one of the card (issue 2145) */
  standing?: string;
  /** `prompt` is this command and nothing else; it goes in only when the AI has a command of this name */
  command?: string;
  /** what the Claude app lists it under; absent = its own name (issue 2251) */
  phoneName?: string;
}

/** What a worker session is given: its first prompt, and what cannot be in it. */
export type WorkerWords = Pick<CardStart, 'prompt' | 'standing' | 'command'>;

/** What a PM session's `start_session` was admitted as. */
export interface PmStart {
  /** `jobId`: a slow start must not land on a later job's item that has the same id */
  item?: { id: string; purpose: WorkerPurpose; jobId: string };
  /** how many it may have at once, this one included */
  atOnce: number;
  /** used for what the PM session left out */
  worker: ModelChoice;
  light: ModelChoice;
  mode: WorkerMode;
  /** the job's start command with the item's id in it (issue 2145); absent = the worker brief */
  command?: string;
  /** that command makes its own worktree: start in the project's main folder and build none */
  inMain?: true;
}

/** Who a worker session just heard from, or that it has reported. A session is named by its live id. */
export type HeardFrom = 'user' | { report: WorkerOutcome } | { session: string };


/** What `StartedSessions` asks of this module. */
export type PmGate = Pick<
  PmSessions,
  | 'isPm'
  | 'admit'
  | 'workerPromptFor'
  | 'startUnderWay'
  | 'workerBegan'
  | 'heard'
  | 'userIsIn'
  | 'isAsking'
  | 'onHold'
  | 'finishing'
  | 'diedByItself'
  | 'catchUp'
  | 'isPickingUp'
  | 'owes'
>;

/** What the bus host calls. */
export type BusPm = Pick<PmSessions, 'addItems' | 'updateItem' | 'endItem' | 'readJob' | 'setItemStage' | 'commandResult'>;

export interface PmSessionsDeps {
  store: {
    /** the card, or undefined when there is none */
    card(cardId: string): { providerId: string; name: string; folder: string; startedBy?: { cardId: string } } | undefined;
    /** every card with the role */
    pmCards(): string[];
    setPm(cardId: string, on: boolean): void;
    record(cardId: string): PmRecord | undefined;
    setRecord(record: PmRecord): void;
    settings(): PmSettings;
  };
  cardIdFor(liveId: string): string | null;
  /** the card's session, when its process is running */
  runningFor(cardId: string): string | null;
  /** can this session reach the switchboard tools at all? */
  hasTools(liveId: string): boolean;
  submit(liveId: string, text: string): boolean;
  /** a prompt from switchboard: now, or once the session is ready; false when it is not running */
  tell(cardId: string, text: NoticeText, onSent?: () => void, onLost?: () => void, wanted?: () => boolean): boolean;
  /** `close_session`'s own path, for a worker session of an item that has ended */
  closeWorker(pmCard: string, workerCard: string, removeWorktree?: string): Promise<ItemClose>;
  /** the plan limit as every session last reported it */
  limits(): Iterable<PlanLimitReport>;
  /** a project's own commands around an ending (issue 2145); absent = none */
  hooks?: PmHooks;
  /** what picking a job up after a relaunch needs (issue 2148); absent = it is left as it is */
  resume?: ResumeSessions;
  text(key: PmTextKey): string;
  hasCi(folder: string): Promise<boolean>;
  projectOf(folder: string): Promise<{ id: string; name: string } | null>;
  /** every project, as it is called now */
  projects(): readonly NamedProject[];
  /** the project's own rules as its file has them now; null = none that can be used */
  rules(projectId: string): { rules: ProjectRules; lock?: RulesLock } | null;
  isFolder(folder: string): boolean;
  /** when the git checkout in this folder was made (ms); undefined = there is none, as after a half-done removal */
  treeMadeAt(folder: string): number | undefined;
  /** what a worker session is doing, in a word (`startedStateOf`), or 'closed' */
  stateOf(cardId: string): string;
  copy(job: Job, pmName: string): void;
  push(change: PmChange): void;
  /** one spelling for a folder (Windows short names); identity when absent */
  spell?: (p: string) => string;
  log: Logger;
  now?: () => number;
  closeRetryMs?: number;
  recoverMs?: number;
}

interface PendingPm extends CardStart {
  folder: string;
  at: number;
  job: Job;
  claimed?: boolean;
}

const no = (reason: PmRefusal, message: string): { ok: false; reason: PmRefusal; message: string } => ({ ok: false, reason, message });
const refuse = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

/** What `end_item` answers. `report`: whose move the final report is; `after`: the setting that applies to its sessions. */
export interface EndedItem {
  item: JobItem;
  open: number;
  finished: boolean;
  report?: 'now' | 'later';
  after?: AfterEnding;
}

const jobsOf = (r: PmRecord): Job[] => [...r.past, ...(r.job ? [r.job] : [])];

export class PmSessions {
  private readonly pending = new Map<string, PendingPm>();
  /** cards with a `startJob` under way: a double click must not start two */
  private readonly starting = new Set<string>();
  private readonly book: JobBook;
  private readonly ends: JobEnds;
  private readonly closer: ItemCloser;
  private readonly pauses: JobPauses;
  private readonly resume: JobResume | undefined;
  private readonly edits: JobEditNews;
  private stopped = false;
  private quietUntil = 0;
  /** worker sessions the user wrote to while a turn was running: a report in that turn is no answer to it */
  private readonly midTurn = new Set<string>();
  /** worker sessions whose question is on the screen now: only an answer ends that, not a message */
  private readonly held = new Set<string>();

  constructor(private readonly deps: PmSessionsDeps) {
    this.book = {
      cards: () => this.deps.store.pmCards(),
      record: (cardId) => this.recordOf(cardId),
      change: (cardId, jobId, f) => this.change(cardId, jobId, f),
    };
    const { log } = deps;
    this.closer = new ItemCloser({
      item: (ref) => jobsOf(this.recordOf(ref.pmCard)).find((j) => j.id === ref.jobId)?.items.find((i) => i.id === ref.itemId),
      save: (ref, after) =>
        void this.change(ref.pmCard, ref.jobId, (j) => ({
          ...j,
          items: j.items.map((i) => (i.id === ref.itemId ? { ...i, after } : i)),
        })),
      isOpen: (ref, cardId) => this.deps.store.card(cardId)?.startedBy?.cardId === ref.pmCard,
      close: (ref, cardId, remove) => this.deps.closeWorker(ref.pmCard, cardId, remove),
      key: (folder) => this.key(folder),
      isPmFolder: (ref, folder) => {
        const own = jobsOf(this.recordOf(ref.pmCard)).find((j) => j.id === ref.jobId)?.folder;
        const now = this.deps.store.card(ref.pmCard)?.folder;
        return [own, now].some((f) => f !== undefined && this.key(f) === this.key(folder));
      },
      isFolder: (folder) => this.deps.isFolder(folder),
      built: (ref, folder) => {
        const key = this.key(folder);
        const job = jobsOf(this.recordOf(ref.pmCard)).find((j) => j.id === ref.jobId);
        const here = job?.items.flatMap((i) => i.sessions).filter((s) => s.built && !!s.folder && this.key(s.folder) === key) ?? [];
        // one made after that session began is another one, in the same place
        const made = here.length === 0 ? undefined : this.deps.treeMadeAt(folder);
        return made !== undefined && here.some((s) => made <= Date.parse(s.at));
      },
      needed: (ref, folder) => this.folderNeeded(ref, folder),
      log,
      ...(deps.closeRetryMs !== undefined ? { retryMs: deps.closeRetryMs } : {}),
    });
    this.ends = new JobEnds({
      book: this.book,
      closer: this.closer,
      ...(deps.hooks ? { hooks: deps.hooks } : {}),
      policy: (job) => effectivePolicy(this.deps.store.settings(), job),
      tell: (cardId, text, onSent, onLost) => this.deps.tell(cardId, text, onSent, onLost),
      closed: (cardId) => this.deps.resume?.closedForReport(cardId),
      stamp: () => this.stamp(),
      log,
      ...(deps.recoverMs !== undefined ? { recoverMs: deps.recoverMs } : {}),
    });
    this.pauses = new JobPauses({
      book: this.book,
      slowDown: () => this.deps.store.settings().slowDown,
      limits: () => this.deps.limits(),
      isRunning: (cardId) => this.deps.runningFor(cardId) !== null,
      stateOf: (cardId) => this.deps.stateOf(cardId),
      tell: (cardId, text, onSent, onLost, wanted) => this.deps.tell(cardId, text, onSent, onLost, wanted),
      isAsleep: (cardId) => this.resume?.isAsleep(cardId) === true,
      ...(deps.resume
        ? {
            open: (cardId: string) => this.resume?.openPm(cardId) ?? Promise.resolve('failed' as const),
            pickUp: (cardId: string, head: string) => this.resume?.pickUp(cardId, head),
          }
        : {}),
      isPickingUp: (cardId) => this.isPickingUp(cardId),
      now: () => this.now(),
      log,
    });
    this.edits = new JobEditNews({
      book: this.book,
      note: (cardId, jobId, f) => this.note(cardId, jobId, f),
      settings: () => this.deps.store.settings(),
      tell: (cardId, text, onSent, onLost, wanted) => this.deps.tell(cardId, text, onSent, onLost, wanted),
      // the message of a Resume, or of a job that is picked up, says it too
      waits: (cardId) => this.pauses.isOpening(cardId) || this.resume?.willTell(cardId) === true,
      log,
    });
    this.resume = deps.resume
      ? new JobResume({
          book: this.book,
          note: (cardId, jobId, f) => this.note(cardId, jobId, f),
          sessions: deps.resume,
          isPm: (cardId) => this.isPm(cardId),
          card: (cardId) => this.deps.store.card(cardId),
          jobOfSession: (cardId) => this.jobOfSession(cardId),
          runningFor: (cardId) => this.deps.runningFor(cardId),
          isFolder: (folder) => this.deps.isFolder(folder),
          tell: (cardId, text, onSent, onLost, wanted) => this.deps.tell(cardId, text, onSent, onLost, wanted),
          briefing: (job) => ({ settings: this.deps.store.settings(), playbook: this.playbook(job) }),
          edits: this.edits,
          now: () => this.now(),
          log,
        })
      : undefined;
  }

  // ── the role ──────────────────────────────────────────────────────────────

  /** Is this card a PM session now? A card switched to another AI is not one while it is there. */
  isPm(cardId: string): boolean {
    try {
      return this.deps.store.pmCards().includes(cardId) && this.deps.store.card(cardId)?.providerId === CLAUDE_PROVIDER_ID;
    } catch (err) {
      this.deps.log.warn('pm: reading the role threw', { cardId, error: errorText(err) });
      return false;
    }
  }

  /**
   * What the Claude app lists this card's session under (issue 2251), or
   * undefined for a card that is neither a PM session nor on an item of one: it
   * goes by its own name.
   */
  phoneName(cardId: string): string | undefined {
    try {
      if (this.isPm(cardId)) {
        const r = this.recordOf(cardId);
        const folder = this.deps.store.card(cardId)?.folder ?? '';
        return pmPhoneName(this.projectName(folder, r.job ?? r.past.at(-1)));
      }
      const job = this.jobOfSession(cardId)?.job;
      const item = itemOfSession(job, cardId);
      if (!job || !item) return undefined;
      return workerPhoneName(this.projectName(job.folder, job), item, sessionIn(job, cardId)?.purpose ?? 'work');
    } catch (err) {
      this.deps.log.warn('pm: naming a session for the phone threw', { cardId, error: errorText(err) });
      return undefined;
    }
  }

  /**
   * The same for a card whose session is only now starting. The name is sent the
   * moment the session runs; the role, or the tie to its item, is written down
   * after that (`began`, `workerBegan`), so it is read off the start itself.
   */
  phoneNameOfStart(held: Pick<CardStart, 'startId'> & { byCard?: string; pm?: PmStart }): string | undefined {
    try {
      const mine = this.pending.get(held.startId);
      if (mine) return pmPhoneName(this.projectName(mine.folder, mine.job));
      const on = held.pm?.item;
      if (!on || held.byCard === undefined) return undefined;
      const job = jobsOf(this.recordOf(held.byCard)).find((j) => j.id === on.jobId);
      const item = job && itemIn(job, on.id);
      return job && item && workerPhoneName(this.projectName(job.folder, job), item, on.purpose);
    } catch (err) {
      this.deps.log.warn('pm: naming a new session for the phone threw', { error: errorText(err) });
      return undefined;
    }
  }

  private projectName(folder: string, job: Job | undefined): string {
    return projectNameFor(this.deps.projects(), job?.folder ?? folder, job?.project);
  }

  /** Every PM session's record, for a window that has just opened. */
  all(): PmRecord[] {
    return this.deps.store.pmCards().map((cardId) => this.recordOf(cardId));
  }

  setRole(cardId: unknown, on: unknown): PmAnswer {
    if (typeof cardId !== 'string' || typeof on !== 'boolean') return no('bad-request', 'That request could not be read.');
    if (on) {
      const barred = this.barred(cardId);
      if (barred) return barred;
    } else if (jobRunning(this.deps.store.record(cardId))) {
      return no('job-running', 'This PM session is running a job. The role can be turned off once the job has finished.');
    }
    if (this.deps.store.pmCards().includes(cardId) === on) return { ok: true };
    this.deps.store.setPm(cardId, on);
    this.deps.log.info(on ? 'pm: a session was made a PM session' : 'pm: a session is no longer a PM session', { cardId });
    this.push(cardId);
    return { ok: true };
  }

  /** Why this card cannot be a PM session, or null when it can. */
  private barred(cardId: string): ReturnType<typeof no> | null {
    const card = this.deps.store.card(cardId);
    if (!card) return no('unknown-session', 'That session is not open in switchboard.');
    if (card.providerId !== CLAUDE_PROVIDER_ID) return no('not-claude', 'Only a Claude session can be a PM session.');
    if (card.startedBy) {
      return no('started-session', 'Another session started this one, and a session started that way cannot run a job of its own.');
    }
    return null;
  }

  // ── starting a job ────────────────────────────────────────────────────────

  /** Hand a job to a session that is already running, making it a PM session if it is not one. */
  async startJob(cardId: unknown, request: unknown): Promise<PmAnswer<{ jobId: string }>> {
    if (typeof cardId !== 'string') return no('bad-request', 'That request could not be read.');
    if (this.starting.has(cardId)) return no('job-running', 'A job is already being started in this session.');
    this.starting.add(cardId);
    try {
      const before = this.canTake(cardId);
      if (!before.ok) return before;
      const card = this.deps.store.card(cardId)!;
      const made = await this.makeJob(request, card.folder);
      if (!made.ok) return made;
      // asked again: the reads above took a moment, and the session may have ended or been closed in it
      const after = this.canTake(cardId);
      if (!after.ok) return after;
      const prompt = pmBriefing(made.job, this.deps.store.settings(), this.playbook(made.job));
      if (!this.deps.submit(after.liveId, prompt)) {
        return no('not-sent', 'The session would not take the job. Nothing was started.');
      }
      this.begin(cardId, made.job);
      return { ok: true, jobId: made.job.id };
    } catch (err) {
      this.deps.log.error('pm: starting a job threw', { cardId, error: errorText(err) });
      return no('not-sent', 'The job could not be started.');
    } finally {
      this.starting.delete(cardId);
    }
  }

  private canTake(cardId: string): { ok: true; liveId: string } | ReturnType<typeof no> {
    const barred = this.barred(cardId);
    if (barred) return barred;
    if (jobRunning(this.deps.store.record(cardId))) {
      return no('job-running', 'This PM session is already running a job, and it runs one at a time.');
    }
    const liveId = this.deps.runningFor(cardId);
    if (!liveId) return no('not-running', 'This session is not running. Resume it first, then give it the job.');
    if (!this.deps.hasTools(liveId)) {
      return no('no-tools', 'This session cannot reach the switchboard tools a PM session needs. Restart it, then try again.');
    }
    return { ok: true, liveId };
  }

  /**
   * A job for a PM session that does not exist yet. The window opens a card
   * with the `startId` this answers, and everything else follows from the
   * card's own start: `peek`, then `began`.
   */
  async create(request: unknown): Promise<PmAnswer<NewPmStart>> {
    try {
      const r = (request && typeof request === 'object' ? request : {}) as Record<string, unknown>;
      if (typeof r.folder !== 'string' || !path.isAbsolute(r.folder) || !this.deps.isFolder(r.folder)) {
        return no('not-a-folder', 'That folder is not there.');
      }
      if (r.mode !== undefined && !isAutonomyMode(r.mode)) return no('bad-request', 'That permission mode is not one switchboard knows.');
      const made = await this.makeJob(request, r.folder);
      if (!made.ok) return made;
      const settings = this.deps.store.settings();
      const title =
        (typeof r.title === 'string' ? lineOf(r.title, START_NAME_MAX) : '') || lineOf(made.job.text.split('\n')[0], 60);
      const startId = crypto.randomUUID();
      this.sweep();
      this.pending.set(startId, {
        startId,
        folder: r.folder,
        at: this.now(),
        job: made.job,
        prompt: pmBriefing(made.job, settings, this.playbook(made.job)),
        ai: CLAUDE_PROVIDER_ID,
        ...(isAutonomyMode(r.mode) ? { mode: r.mode } : {}),
        ...(settings.pm.model || settings.pm.effort
          ? {
              settings: {
                ...(settings.pm.model ? { model: settings.pm.model } : {}),
                ...(settings.pm.effort ? { effort: settings.pm.effort } : {}),
              },
            }
          : {}),
      });
      return { ok: true, startId, folder: r.folder, title };
    } catch (err) {
      this.deps.log.error('pm: preparing a new PM session threw', { error: errorText(err) });
      return no('bad-request', 'The PM session could not be prepared.');
    }
  }

  private async makeJob(request: unknown, folder: string): Promise<{ ok: true; job: Job } | ReturnType<typeof no>> {
    const r = (request && typeof request === 'object' ? request : {}) as Partial<Record<keyof JobRequest, unknown>>;
    const text = typeof r.text === 'string' ? normalizeNewlines(r.text).trim() : '';
    if (text === '') return no('no-text', 'Say what the job is first.');
    if (text.length > JOB_TEXT_MAX) {
      return no('bad-request', `The job is too long: the limit is ${JOB_TEXT_MAX.toLocaleString('en-US')} characters.`);
    }
    if (hasUnsafeControl(text)) return no('bad-request', 'The job contains control characters. Paste it as plain text.');
    // a choice that cannot be read is refused, never dropped: a job that asked
    // to wait and silently merges is the one mistake that cannot be taken back
    const bad = badChoices(r.overrides);
    if (bad) return bad;
    const said = saidCommands(r);
    if (!said.ok) return said;
    const { own } = said;
    const settings = this.deps.store.settings();
    const template = settings.stageTemplates.find((t) => t.id === r.templateId);
    if (!template) return no('unknown-template', 'That stage template is no longer in Settings. Pick another one.');
    const [ci, project] = await Promise.all([
      // unreadable is "none": the job then waits for the user instead of merging
      this.deps.hasCi(folder).catch(() => false),
      this.deps.projectOf(folder).catch(() => null),
    ]);
    // read once, here: the file moves with every pull, and a job must not change under
    // the user. Only they change it, on the job itself (`editJob`)
    const { rules, lock } = this.rulesOf(project?.id);
    // nobody saw a form without them. Going on without the start command would
    // merge by the policy in Settings; without the finish command it would close
    // sessions that the project has something to do in first
    if (lock && COMMAND_FIELDS.some((f) => own[f] === undefined)) {
      return no('rules-locked', `The project's rules cannot be used as they are now (${lock}), so its commands are not known.`);
    }
    const command = own.startCommand ?? rules.startCommand;
    const finish = own.finishCommand ?? rules.finishCommand;
    const wrapUp = own.wrapUpCommand ?? rules.wrapUpCommand;
    const ownBranch = typeof r.ownBranch === 'boolean' ? r.ownBranch : rules.ownBranch;
    return {
      ok: true,
      job: newJob({
        text,
        folder,
        ...(project ? { project: { id: project.id, name: project.name } } : {}),
        template: { ...template, stages: [...template.stages] },
        atOnce: atOnceOf(r.atOnce) ?? settings.atOnce,
        // what the project chose, unless this job chose for itself. Read here too, not only
        // by the form: a project that waits for the user must not depend on who asks
        overrides: { ...projectChoices(rules, settings, command !== ''), ...jobOverridesOf(r.overrides) },
        ...(command === '' ? {} : { start: { command, ...(ownBranch ? { ownBranch: true as const } : {}) } }),
        ...(finish === '' ? {} : { finish }),
        ...(wrapUp === '' ? {} : { wrapUp }),
        ...(ci ? {} : { noCi: true as const }),
        startedAt: this.stamp(),
      }),
    };
  }

  /**
   * The project's rules, or none. A file nobody can read must not cost the user
   * their job, but its work then waits for them (`UNREAD_RULES`).
   */
  private rulesOf(projectId: string | undefined): { rules: ProjectRules; lock?: RulesLock } {
    try {
      return (projectId !== undefined && this.deps.rules(projectId)) || { rules: NO_RULES };
    } catch (err) {
      this.deps.log.warn('pm: reading a project\'s rules threw', { projectId, error: errorText(err) });
      return { rules: UNREAD_RULES };
    }
  }

  /** The playbook with what the job's project adds to it. */
  private playbook(job: Job): string {
    return withProjectText(this.deps.text('playbook'), this.rulesOf(job.project?.id).rules.playbook, 'playbook');
  }

  /** The job is the card's current one; a finished one before it is kept as a past job. */
  private begin(cardId: string, job: Job): void {
    this.deps.store.setPm(cardId, true);
    const held = this.recordOf(cardId);
    this.save({ cardId, job, past: [...held.past, ...(held.job ? [leftAsItIs(held.job)] : [])].slice(-PAST_JOBS_MAX) });
    this.deps.log.info('pm: a job began', { cardId, jobId: job.id, template: job.template.name, atOnce: job.atOnce });
    this.resume?.forget(cardId);
    this.edits.forget(cardId);
    // it has just been given the job, and that turn began before there was a record to say so in
    this.resume?.turnBegan(cardId);
    this.pauses.week(cardId);
  }

  // ── a new PM session's card (the same moments `StartedSessions` has) ──────

  peek(startId: unknown, folder: unknown, cardId: unknown): CardStart | undefined {
    if (typeof startId !== 'string') return undefined;
    this.sweep();
    const p = this.pending.get(startId);
    if (!p || p.claimed || typeof cardId !== 'string' || typeof folder !== 'string') return undefined;
    if (this.key(folder) !== this.key(p.folder)) {
      this.deps.log.warn('pm: a card asked for a PM start that was for another folder; ignored', { startId });
      return undefined;
    }
    return p;
  }

  /** True when the start was one of ours. */
  claim(startId: string): boolean {
    const p = this.pending.get(startId);
    if (p) p.claimed = true;
    return !!p;
  }

  began(startId: string, cardId: string, sent: boolean, problems: readonly string[]): boolean {
    const p = this.pending.get(startId);
    if (!p) return false;
    this.pending.delete(startId);
    try {
      if (problems.length > 0) this.deps.log.warn('pm: a new PM session did not take all its settings', { cardId, problems });
      if (sent) this.begin(cardId, p.job);
      else {
        // the role and no job: a job whose session never heard of it could not
        // be ended. The user's words go back to the window, to hand over again.
        this.deps.log.error('pm: a new PM session would not take its job', { cardId });
        this.deps.store.setPm(cardId, true);
        this.push(cardId, { notSent: p.job.text });
      }
    } catch (err) {
      this.deps.log.error('pm: recording a new PM session threw', { cardId, error: errorText(err) });
    }
    return true;
  }

  /**
   * The open item that ends if the user closes this worker session now (issue
   * 2223): the one it is the last to work on, when it has not reported. Not a
   * reviewer's, whose item has its work done; and not when another session is on
   * its way to take over.
   */
  itemClosedWith(cardId: string): string | undefined {
    try {
      const at = this.jobOfSession(cardId);
      const item = itemThatEndsWith(at?.job, cardId);
      if (!at || !item) return undefined;
      // a job that made room for the next one is left as it was
      if (this.recordOf(at.pmCard).job?.id !== at.job.id || isWorkerOutcome(this.deps.stateOf(cardId))) return undefined;
      return item.id;
    } catch (err) {
      this.deps.log.warn('pm: asking which item a closing session has threw', { cardId, error: errorText(err) });
      return undefined;
    }
  }

  /**
   * Has the item gone on without this worker session: it has ended, or another
   * session has taken this one's place, or is about to? Then closing it settles
   * nothing, and "do not start this work again" would be said of work that goes on.
   */
  itemMovedOn(cardId: string): boolean {
    try {
      const item = itemOfSession(this.jobOfSession(cardId)?.job, cardId);
      const purpose = item?.sessions.find((s) => s.cardId === cardId)?.purpose;
      if (!item || !purpose) return false;
      if (item.ending || item.starting?.purpose === purpose) return true;
      return item.sessions.filter((s) => s.purpose === purpose).at(-1)?.cardId !== cardId;
    } catch (err) {
      this.deps.log.warn('pm: asking whether an item has moved on threw', { cardId, error: errorText(err) });
      return false;
    }
  }

  /** The user is closing a worker session that has not reported: its item, if it has one, ends as Cancelled. */
  private closedByUser(cardId: string): void {
    const at = this.jobOfSession(cardId);
    if (!at || isWorkerOutcome(this.deps.stateOf(cardId))) return;
    const itemId = this.itemClosedWith(cardId);
    this.change(at.pmCard, at.job.id, (j) => setFlag(j, cardId, 'closed', true));
    if (itemId === undefined) return;
    const job = this.recordOf(at.pmCard).job;
    const v = job && endItem(job, itemId, 'cancelled', YOU_CLOSED_IT, this.stamp());
    if (!v?.ok) return;
    // the setting decides about the sessions that are left. The worktree stays
    // whatever it says: the user closed a session, and asked for nothing to be deleted
    const rule = ruleFor(effectivePolicy(this.deps.store.settings(), v.job), 'cancelled');
    const after = afterFor(rule === 'close-remove' ? 'close-keep' : rule, false);
    this.change(at.pmCard, at.job.id, () => ({
      ...v.job,
      items: v.job.items.map((i) => (i.id === itemId && after ? { ...i, after } : i)),
    }));
    this.deps.log.info('pm: the user closed a worker session, so its item is cancelled', { cardId, jobId: at.job.id, itemId });
    this.ends.endedByClose({ pmCard: at.pmCard, jobId: at.job.id, itemId });
  }

  /** A card is closing for good; its record goes with it (the store's rule). `byUser`: no session asked for it. */
  cardClosing(cardId: string, byUser = false): void {
    if (byUser) this.quietly('an item whose session was closed', () => this.closedByUser(cardId));
    if (this.deps.store.pmCards().includes(cardId)) this.deps.push({ cardId });
    this.resume?.forget(cardId);
    this.edits.forget(cardId);
    this.quietly('a worker session closing', () => {
      // still in the store at this moment; what is left of its item is looked at after
      const ref = this.refOf(cardId);
      if (ref && !this.stopped) setTimeout(() => this.closer.moved(ref), 0).unref?.();
    });
  }

  // ── what the sessions themselves do ───────────────────────────────────────

  /** A session's status moved: a PM session that is ready again, or a worker session that went quiet. */
  statusChanged(liveId: string, to: SessionStatus): void {
    if (to !== 'crashed') this.quietly('a project command', () => this.deps.hooks?.moved?.(liveId));
    this.quietly('a status change', () => {
      const cardId = this.deps.cardIdFor(liveId);
      if (!cardId) return;
      if (to === 'crashed') return this.ended(liveId);
      if (to === 'working') this.resume?.turnBegan(cardId);
      else if (to === 'idle' || to === 'done') this.resume?.turnOver(cardId, liveId);
      if (this.deps.store.record(cardId)?.job) {
        this.ends.moved(cardId, to);
        this.edits.moved(cardId, to);
        // a job that waited for the week goes on when its PM session is back
        if (to === 'idle' || to === 'done') this.pauses.week(cardId);
        return;
      }
      if (to === 'idle' || to === 'done') this.midTurn.delete(cardId);
      if (to === 'needs-input' || to === 'needs-permission') {
        this.held.add(cardId);
        this.setAsking(cardId, true);
      } else this.held.delete(cardId);
      // started again: it is on the item after all, and what it does next is what counts
      if (this.deps.stateOf(cardId) !== 'ended') {
        this.mark(cardId, undefined, 'died');
      }
      if (to !== 'working' && to !== 'starting') this.tryClose(cardId);
    });
  }

  /**
   * A session's process is gone. One that had not reported could not finish its
   * item, unless `tornDown`: the app ended it for the user, who closed it (or
   * its window), restarted it or changed its AI. That says nothing about it.
   */
  ended(liveId: string, tornDown = false): void {
    this.quietly('a project command', () => this.deps.hooks?.moved?.(liveId, true));
    this.quietly('an exit', () => {
      const cardId = this.deps.cardIdFor(liveId);
      if (!cardId || this.stopped) return;
      this.midTurn.delete(cardId);
      this.held.delete(cardId);
      this.ends.gone(cardId);
      this.resume?.ended(cardId, tornDown);
      const starter = this.deps.store.card(cardId)?.startedBy?.cardId;
      if (!starter) return;
      if (!tornDown && this.now() >= this.quietUntil && !isWorkerOutcome(this.deps.stateOf(cardId)) && !this.resume?.early(cardId)) {
        this.mark(cardId, 'died');
        this.resume?.news(starter);
      }
      this.tryClose(cardId);
    });
  }

  /** A person has answered a question or an approval of this session: here, on the phone, or by stopping the turn. */
  questionAnswered(liveId: string): void {
    this.quietly('an answer', () => {
      const cardId = this.deps.cardIdFor(liveId);
      // it may have asked two things at once; the status moves only with the last answer
      if (!cardId || this.held.has(cardId)) return;
      this.setAsking(cardId, false);
      this.tryClose(cardId);
    });
  }

  private setAsking(cardId: string, on: boolean): void {
    const at = this.jobOfSession(cardId);
    if (at) this.change(at.pmCard, at.job.id, (j) => setFlag(j, cardId, 'asking', on));
  }

  /** Background work of a session ended, or began. */
  backgroundChanged(liveId: string): void {
    this.quietly('background work', () => {
      const cardId = this.deps.cardIdFor(liveId);
      if (!cardId) return;
      this.resume?.turnOver(cardId, liveId);
      this.tryClose(cardId);
    });
  }

  // ── after a relaunch (issue 2148) ─────────────────────────────────────────

  /** A card's session has begun, whoever asked for it. */
  cardOpened(cardId: string): void {
    this.quietly('a session opening', () => this.resume?.cardOpened(cardId));
  }

  /** The PM session is ready and may be owed news. True when its job's own message takes care of that. */
  catchUp(cardId: string): boolean {
    return this.resume?.catchUp(cardId) === true;
  }

  /** Its job is being picked up: what happens to its worker sessions goes into that message. */
  isPickingUp(cardId: string): boolean {
    return this.resume?.isUnderWay(cardId) === true;
  }

  /** A report could not be given to this PM session, because it is not running. */
  owes(cardId: string): void {
    this.resume?.news(cardId);
  }

  /** A worker session is on its way for this item: `at` says where, undefined that it is not any more. */
  startUnderWay(cardId: string, start: PmStart, at?: { name: string; folder?: string; branch?: string }): void {
    if (!start.item) return;
    // one whose start command makes its own worktree has no folder of its own yet
    const where = at && (start.inMain ? { name: at.name } : at);
    this.resume?.starting(cardId, start.item.jobId, start.item.id, where && { ...where, purpose: start.item.purpose });
  }

  /** A session that is still open although its item has ended: may it be closed now? */
  private tryClose(cardId: string): void {
    const ref = this.refOf(cardId);
    const item = ref && this.jobOfSession(cardId)?.job.items.find((i) => i.id === ref.itemId);
    if (ref && item?.after?.step === 'close' && closeLater(item.after)) this.closer.moved(ref);
  }

  /** The weekly usage moved, or the setting did. */
  weekChanged(): void {
    this.quietly('the weekly usage', () => this.pauses.week());
  }

  /** The app has opened: take up what was under way when it closed. */
  recover(): void {
    this.quietly('taking up what was under way', () => {
      this.ends.recover();
      this.resume?.recover();
      this.pauses.week();
    });
  }

  /** Windows asks whether it may sign out or shut down. Another app may say no, so this is not `stop`. */
  quitSoon(): void {
    this.quietUntil = this.now() + QUIT_SOON_MS;
  }

  /** The app is quitting: every session is about to end, and none of that is news. */
  stop(): void {
    this.stopped = true;
    // before anything else: a session that ends because of the quit is no news to a command in it
    this.deps.hooks?.stop?.();
    this.resume?.stop();
    this.edits.stop();
    this.ends.stop();
    this.pauses.stop();
  }

  /** Is this session's turn that just ended the one with its job's final report? */
  reportWritten(cardId: string): boolean {
    const report = this.deps.store.record(cardId)?.job?.report;
    return report === 'asked' || report === 'written';
  }

  private quietly(what: string, run: () => void): void {
    try {
      run();
    } catch (err) {
      this.deps.log.warn(`pm: ${what} threw`, { error: errorText(err) });
    }
  }

  private sweep(): void {
    for (const [id, p] of this.pending) {
      if (p.claimed || this.now() - p.at <= PENDING_PM_TTL_MS) continue;
      this.pending.delete(id);
      this.deps.log.warn('pm: no card opened for a new PM session in time; its job was dropped', { startId: id });
    }
  }

  // ── what the user changes on a running job ────────────────────────────────

  setAtOnce(cardId: unknown, n: unknown): PmAnswer {
    const atOnce = atOnceOf(n);
    if (typeof cardId !== 'string' || atOnce === undefined) return no('bad-request', 'That request could not be read.');
    if (!this.isPm(cardId)) return no('not-a-pm', 'That session is not a PM session.');
    const r = this.recordOf(cardId);
    if (!r.job) return no('no-job', 'This PM session has no job.');
    if (r.job.atOnce !== atOnce) this.save({ ...r, job: { ...r.job, atOnce } });
    return { ok: true };
  }

  /**
   * The user has changed the job in its form (issue 2194): its commands, and the
   * choices it makes for itself. It counts from the next worker session that
   * starts, a retry too; what is running, or on its way, was given its command
   * already. `jobId`: the form was for this job, and another may have begun since.
   */
  editJob(cardId: unknown, jobId: unknown, edit: unknown): PmAnswer<{ told: EditTold }> {
    if (typeof cardId !== 'string' || typeof jobId !== 'string') return no('bad-request', 'That request could not be read.');
    if (!this.isPm(cardId)) return no('not-a-pm', 'That session is not a PM session.');
    const r = this.recordOf(cardId);
    if (!r.job) return no('no-job', 'This PM session has no job.');
    if (r.job.id !== jobId || r.job.state === 'finished') return no('job-finished', 'This job has finished.');
    const next = editedSettings(r.job, edit);
    if (!next.ok) return next;
    if (sameSettings(r.job, next.settings)) return { ok: true, told: 'nothing' };
    this.save({ ...r, job: withSettings(r.job, next.settings) });
    this.deps.log.info('pm: the user changed a job that runs', { cardId, jobId });
    return { ok: true, told: this.edits.due(cardId) };
  }

  /** The board's Pause, Resume and Stop, and Resume in the PM session's menu. Only Resume may have to wait. */
  control(cardId: unknown, what: 'pause' | 'stop'): PmAnswer<{ asked?: number }>;
  control(cardId: unknown, what: unknown): PmAnswer<{ asked?: number }> | Promise<PmAnswer<{ asked?: number }>>;
  control(cardId: unknown, what: unknown): PmAnswer<{ asked?: number }> | Promise<PmAnswer<{ asked?: number }>> {
    if (typeof cardId !== 'string' || !isJobControl(what)) return no('bad-request', 'That request could not be read.');
    if (!this.isPm(cardId)) return no('not-a-pm', 'That session is not a PM session.');
    const said = this.pauses.control(cardId, what);
    // opened for a Resume that did not go through: nobody has told it of a change yet
    return said instanceof Promise ? said.finally(() => this.edits.due(cardId)) : said;
  }

  // ── start_session, for a PM session ───────────────────────────────────────

  /**
   * May this PM session start another worker session, and as what?
   * Synchronous, and called before anything is built: ten starts in one breath
   * must each see the ones before them. `running` counts them; `busy` says
   * whether a card's session is running and has not reported.
   */
  admit(
    cardId: string,
    args: Record<string, unknown>,
    running: number,
    busy: (workerCard: string) => boolean
  ): QueryResult<PmStart> {
    // asked here too: the usage may have moved with nobody reporting a change
    this.pauses.week(cardId);
    const job = this.recordOf(cardId).job;
    const settings = this.deps.store.settings();
    const purpose = args[START_PURPOSE_ARG] ?? 'work';
    if (!isWorkerPurpose(purpose)) return refuse(`the purpose must be one of: ${WORKER_PURPOSES.join(', ')}`);
    const asked = args[START_ITEM_ARG];
    const named = asked !== undefined && asked !== null && asked !== '';
    let item: JobItem | undefined;
    const held = job && pausedWords(job);
    if (held) return refuse(held);
    if (jobRunning({ cardId, past: [], ...(job ? { job } : {}) }) && job) {
      if (!named) {
        return refuse(
          'say which item this worker session is for: pass its id as "item". Add the item with add_items first if it is not ' +
            'in the job yet'
        );
      }
      item = itemIn(job, asked);
      if (!item) return refuse(noSuchItem(job, asked));
      if (item.ending) return refuse(`item "${item.id}" has already ended (${item.ending.kind}). Add a new item if there is more to do`);
      const has = item.sessions.filter((s) => s.purpose === purpose).at(-1);
      if (has && busy(has.cardId)) {
        return refuse(
          `the worker session "${has.name}" is still on item "${item.id}" and has not reported. An item has one worker ` +
            'session at a time; send that one a message, or wait for its report'
        );
      }
      if (purpose === 'work') {
        const wrong = this.retryInPlace(cardId, item, args.folder, job.start?.ownBranch === true);
        if (wrong) return refuse(wrong);
      }
    } else if (named) {
      return refuse('this PM session has no job running, so there is no item to start a worker session for');
    }
    const atOnce = job?.atOnce ?? settings.atOnce;
    if (running >= atOnce) {
      return refuse(
        `you have ${running} worker session${running === 1 ? '' : 's'} running, and this PM session may have ${atOnce} at ` +
          'once. Wait until one has reported, then start this one. The user can change the number'
      );
    }
    const p = effectivePolicy(settings, job);
    // a reviewer reads somebody else's work, so it follows the worker brief
    const start = item && purpose === 'work' ? job?.start : undefined;
    const command = start && item ? fillCommand(start.command, item.id) : undefined;
    if (start && !command) {
      return refuse(
        `the start command of this job (${start.command || 'it cannot be read any more'}) cannot be run for item "${item?.id}". ` +
          'Set needs_you on the item and tell the user; do not do the work another way'
      );
    }
    return {
      ok: true,
      value: {
        atOnce,
        worker: p.worker,
        light: p.light,
        mode: p.workerMode,
        ...(item && job ? { item: { id: item.id, purpose, jobId: job.id } } : {}),
        ...(command ? { command, ...(start?.ownBranch ? { inMain: true as const } : {}) } : {}),
      },
    };
  }

  /** Why this item gets no further worker session, or not in that folder; undefined when it does. */
  private retryInPlace(cardId: string, item: JobItem, folder: unknown, inMain: boolean): string | undefined {
    const retry = retryOf(item);
    if (!retry.ok) return retry.reason;
    // the start command makes its own worktree, also when the one before it did not
    // (issue 2194): it begins in the main folder, and is told where the first one worked
    if (inMain) return undefined;
    if (!retry.back || !this.holdsRetry(cardId, retry.back)) return undefined;
    if (typeof folder === 'string' && this.key(nativeFolder(folder.trim())) === this.key(retry.back)) return undefined;
    return (
      `the first worker session on item "${item.id}" worked in ${retry.back}, and what it did is still there. Start the retry in ` +
      'that same folder (pass it as "folder", and no "branch"), and tell the new session to keep what is good'
    );
  }

  /** The PM session's own folder is no worktree of an item's, and one that is gone, or no checkout any more, holds nothing. */
  private holdsRetry(cardId: string, folder: string): boolean {
    const own = this.deps.store.card(cardId)?.folder;
    return this.deps.treeMadeAt(folder) !== undefined && !(own && this.key(own) === this.key(folder));
  }

  /**
   * The worker session's whole first prompt. With a start command that is the
   * command ALONE, because Claude hands everything after a command to it as
   * arguments; the rest is `standing`.
   */
  workerPromptFor(cardId: string, start: PmStart, pmName: string, task: string): WorkerWords {
    const job = this.recordOf(cardId).job;
    const item = job && start.item ? itemIn(job, start.item.id) : undefined;
    const words = {
      pmName,
      task,
      brief: this.deps.text('workerBrief'),
      rules: this.rulesOf(job?.project?.id).rules,
      settings: this.deps.store.settings(),
      ...(job ? { job } : {}),
      ...(item ? { item } : {}),
      purpose: start.item?.purpose ?? 'work',
    };
    if (!start.command) return { prompt: workerPrompt(words) };
    return {
      prompt: start.command,
      command: commandName(start.command),
      standing: commandInstructions({ ...words, command: start.command }),
    };
  }

  /**
   * The worker session is running: tie its card to the item. `noCommand`: open,
   * and given nothing to do. `built`: switchboard made its worktree for it.
   */
  workerBegan(cardId: string, start: PmStart, workerCard: string, name: string, noCommand?: string, built = false): void {
    const r = this.recordOf(cardId);
    if (!start.item) return;
    if (r.job?.id !== start.item.jobId) {
      this.deps.log.warn('pm: a worker session began for a job that is over', { cardId, item: start.item.id });
      return;
    }
    // One whose start command makes its own worktree began in the project's MAIN
    // folder, and so did its neighbours. That folder is not the item's, so it is not
    // written down as one: nothing is then removed there, no retry is sent back to
    // it, and another item's finish command does not hold this session open.
    const folder = start.inMain ? undefined : this.deps.store.card(workerCard)?.folder;
    const linked = linkSession(
      r.job,
      start.item.id,
      {
        cardId: workerCard,
        name: lineOf(name, START_NAME_MAX),
        at: this.stamp(),
        purpose: start.item.purpose,
        ...(folder ? { folder, ...(built ? { built: true as const } : {}) } : {}),
        ...(start.inMain && noCommand === undefined ? { ownTree: true as const } : {}),
      },
      noCommand
    );
    if (linked.ok) {
      this.save({ ...r, job: linked.job });
      // its first turn began before the item knew of it
      if (this.deps.stateOf(workerCard) === 'working') this.resume?.turnBegan(workerCard);
      // the item ended while this one was starting: it goes the way the others go
      if (linked.item.after?.step === 'over' || linked.item.after?.step === 'close') {
        this.closeAgain({ pmCard: cardId, jobId: linked.job.id, itemId: linked.item.id });
        // one that was given nothing to do has nothing to wrap up, and a message would set it to work
      } else if (!linked.item.ending && noCommand === undefined) this.pauses.began(cardId, linked.job, workerCard);
    } else this.deps.log.warn('pm: a worker session began for an item that is gone', { cardId, item: start.item.id });
  }

  /**
   * A message reached this card, or it reported. Only a worker session on an
   * item of a job is noted: "you're in this one" on the board, and the PM
   * session is told to leave it alone. Called for EVERY prompt the user types,
   * so everything that is not that leaves on the first line. `during`: a turn
   * was already running when the user sent it. `scheduled`: the user's words,
   * sent by the app at a time they chose, so they say nothing about now.
   */
  heard(cardId: string, from: HeardFrom, during = false, scheduled = false): void {
    try {
      if (from === 'user' && !scheduled) this.userWrote(cardId);
      const starter = this.deps.store.card(cardId)?.startedBy?.cardId;
      // some other session's message changes nothing: the user is still in it
      if (typeof from === 'object' && 'session' in from && this.deps.cardIdFor(from.session) !== starter) return;
      const at = this.jobOfSession(cardId);
      if (!at) return;
      const report = typeof from === 'object' && 'report' in from ? from.report : undefined;
      if (from === 'user' && during) this.midTurn.add(cardId);
      else if (!report) this.midTurn.delete(cardId);
      // the user wrote while it was working: it may have reported without having read that
      const unread = report !== undefined && this.midTurn.has(cardId);
      // told to stop half way is not a session that could not finish, and the job
      // may have been resumed since
      const stopped = at.job.paused?.why === 'stop' || sessionIn(at.job, cardId)?.wrapUp === true;
      const steps: ((j: Job) => Job | undefined)[] = [
        ...(from === 'user' ? [(j: Job) => takenUp(j, cardId)] : [(j: Job) => setFlag(j, cardId, 'wrapUp', false)]),
        // refused with nobody there, it was told to go on without: a message or a report is past that
        ...(this.held.has(cardId) ? [] : [(j: Job) => setFlag(j, cardId, 'asking', false)]),
        ...(unread ? [] : [(j: Job) => lastWord(j, cardId, from === 'user', this.stamp())]),
        ...(report ? [(j: Job) => markFailed(j, cardId, report === 'failed' && !stopped ? 'reported' : undefined)] : []),
        ...(report && !stopped ? [(j: Job) => setFlag(j, cardId, 'tried', true)] : []),
      ];
      this.change(at.pmCard, at.job.id, (j) => {
        const next = steps.reduce((now, step) => step(now) ?? now, j);
        return next === j ? undefined : next;
      });
    } catch (err) {
      this.deps.log.warn('pm: noting who a worker session heard from threw', { cardId, error: errorText(err) });
    }
  }

  /**
   * The user has written to this session, or answered a question it put to them.
   * To a PM session with a stuck item, that is what lets it clear the item.
   */
  userWrote(cardId: string): void {
    this.quietly('what the user wrote', () => {
      const job = this.deps.store.record(cardId)?.job;
      if (job) this.note(cardId, job.id, userWrote);
    });
  }

  /** The user was the last to message this worker session: it is not closed under them. */
  userIsIn(cardId: string): boolean {
    return sessionIn(this.jobOfSession(cardId)?.job, cardId)?.youAt !== undefined;
  }

  /** It asked the user something that no person has answered: it is not closed on its status. */
  isAsking(cardId: string): boolean {
    return sessionIn(this.jobOfSession(cardId)?.job, cardId)?.asking === true;
  }

  /** Its process ended without a report, and neither the user nor a quit did that. */
  diedByItself(cardId: string): boolean {
    return sessionIn(this.jobOfSession(cardId)?.job, cardId)?.failed === 'died';
  }

  /** Why this PM session gives out no work now: its job is held up. Undefined when it may. */
  onHold(cardId: string): string | undefined {
    // asked here too, for the reason `admit` gives
    this.pauses.week(cardId);
    const job = this.recordOf(cardId).job;
    return job && pausedWords(job);
  }

  /**
   * Is a finish command of this PM session's at work in this session's folder,
   * or did one not get through there? Nothing in it is closed until that is over.
   */
  finishing(cardId: string): boolean {
    const card = this.deps.store.card(cardId);
    const pmCard = card?.startedBy?.cardId;
    if (!pmCard) return false;
    const key = card.folder ? this.key(card.folder) : undefined;
    return jobsOf(this.recordOf(pmCard)).some((j) =>
      j.items.some(
        (i) =>
          (i.after?.step === 'finish' || i.after?.step === 'stuck') &&
          i.sessions.some((s) => s.cardId === cardId || (key !== undefined && !!s.folder && this.key(s.folder) === key))
      )
    );
  }

  /** `only`: leave a mark that says something else alone. */
  private mark(cardId: string, failed: ItemSession['failed'], only?: ItemSession['failed']): void {
    const at = this.jobOfSession(cardId);
    const now = sessionIn(at?.job, cardId)?.failed;
    if (at && (only === undefined || now === only)) this.change(at.pmCard, at.job.id, (j) => markFailed(j, cardId, failed));
  }

  /** The job this worker session was started for, a past one too. */
  private jobOfSession(cardId: string): { pmCard: string; job: Job } | undefined {
    const pmCard = this.deps.store.card(cardId)?.startedBy?.cardId;
    const r = pmCard ? this.deps.store.record(pmCard) : undefined;
    const job = r && [...jobsOf(r)].reverse().find((j) => itemOfSession(j, cardId));
    return pmCard && job ? { pmCard, job } : undefined;
  }

  private refOf(cardId: string): ItemRef | undefined {
    const at = this.jobOfSession(cardId);
    const item = itemOfSession(at?.job, cardId);
    return at && item ? { pmCard: at.pmCard, jobId: at.job.id, itemId: item.id } : undefined;
  }

  /** Does another item still need this folder? Every item that is open, or whose setting says its worktree stays. */
  private folderNeeded(ref: ItemRef, folder: string): boolean {
    const key = this.key(folder);
    return this.deps.store.pmCards().some((pm) =>
      jobsOf(this.recordOf(pm)).some((j) =>
        j.items.some(
          (i) =>
            !(pm === ref.pmCard && j.id === ref.jobId && i.id === ref.itemId) &&
            i.sessions.some((s) => s.folder && this.key(s.folder) === key) &&
            (!i.ending || i.after === undefined || i.after.step === 'finish' || i.after.step === 'stuck' || i.after.rule !== 'close-remove')
        )
      )
    );
  }

  private closeAgain(ref: ItemRef): void {
    this.change(ref.pmCard, ref.jobId, (j) => ({
      ...j,
      items: j.items.map((i) => (i.id === ref.itemId && i.after ? { ...i, after: { ...i.after, step: 'close' as const } } : i)),
    }));
    this.closer.moved(ref);
  }

  // ── the tools ─────────────────────────────────────────────────────────────

  addItems(callerId: string, args: Record<string, unknown>): QueryResult<{ items: { id: string; title: string }[]; total: number }> {
    return this.asPm(callerId, 'add_items', (r, job) => {
      const v = addItems(job, args[ITEMS_ARG], this.stamp());
      if (!v.ok) return v;
      this.save({ ...r, job: v.job });
      // a finished job that this opens again has no turn written down, and the caller is in one
      if (job.state === 'finished') this.resume?.turnBegan(r.cardId);
      return { ok: true, value: { items: v.items.map((i) => ({ id: i.id, title: i.title })), total: v.job.items.length } };
    });
  }

  updateItem(callerId: string, args: Record<string, unknown>): QueryResult<JobItem> {
    return this.asPm(callerId, 'update_item', (r, job) => {
      const v = updateItem(job, args[ITEM_ARG], args, this.stamp());
      if (!v.ok) return v;
      this.save({ ...r, job: v.job });
      this.ends.updated({ pmCard: r.cardId, jobId: job.id, itemId: v.item.id });
      return { ok: true, value: v.item };
    });
  }

  endItem(callerId: string, args: Record<string, unknown>): QueryResult<EndedItem> {
    return this.asPm(callerId, 'end_item', (r, job) => {
      const kind = args[ITEM_ENDING_ARG];
      const v = endItem(job, args[ITEM_ARG], kind, args[ITEM_REASON_ARG], this.stamp());
      if (!v.ok) return v;
      const soon = kind === 'failed' ? failedTooSoon(job, itemIn(job, v.item.id)!, (c) => this.deps.stateOf(c), (f) => this.holdsRetry(r.cardId, f)) : undefined;
      if (soon) return refuse(soon);
      const after = this.ends.first(v.job, v.item.ending!.kind);
      const item: JobItem = { ...v.item, ...(after ? { after } : {}) };
      this.save({ ...r, job: { ...v.job, items: v.job.items.map((i) => (i.id === item.id ? item : i)) } });
      const report = this.ends.ended({ pmCard: r.cardId, jobId: job.id, itemId: item.id });
      const open = v.job.items.filter((i) => !i.ending).length;
      return {
        ok: true,
        value: { item, open, finished: v.job.state === 'finished', ...(report ? { report } : {}), ...(after ? { after: after.rule } : {}) },
      };
    });
  }

  readJob(callerId: string, args: Record<string, unknown>): QueryResult<{ text: string }> {
    return this.asPm(callerId, 'read_job', (_r, job) => {
      const settings = settingsBlock(this.deps.store.settings(), job);
      const playbook = args[JOB_PLAYBOOK_ARG] === true ? `\n\n${this.playbook(job)}` : '';
      return { ok: true, value: { text: `${describeJob(job, (c) => this.deps.stateOf(c))}\n\nSettings for this job:\n${settings}${playbook}` } };
    });
  }

  /** `set_item_stage`: a worker session moving ITS OWN item, by its own token. */
  setItemStage(callerId: string, args: Record<string, unknown>): QueryResult<{ id: string; stage: string; moved: boolean }> {
    return this.guarded('set_item_stage', callerId, () => {
      const cardId = this.deps.cardIdFor(callerId);
      const starter = cardId ? this.deps.store.card(cardId)?.startedBy?.cardId : undefined;
      if (!cardId || !starter) {
        return refuse(
          cardId && this.isPm(cardId)
            ? 'this is a PM session and has no item of its own; move an item with update_item'
            : 'this session was not started by a PM session, so it has no item to move. Carry on without this tool'
        );
      }
      const r = this.recordOf(starter);
      // by the record, not `isPm`: the job goes on while its PM session is on
      // another AI for a while, and the item must not stand still for it
      const item = itemOfSession(r.job, cardId);
      if (!r.job || !item) {
        return refuse('this session is not working on an item of a running job, so there is no stage to set. Carry on without this tool');
      }
      // two sessions moving one item would write rounds that never happened (issue 2172)
      const purpose = sessionIn(r.job, cardId)?.purpose;
      if (item.sessions.filter((s) => s.purpose === purpose).at(-1)?.cardId !== cardId) {
        return refuse('another session has taken over from this one on the item, so this one no longer moves it. Carry on without this tool');
      }
      if (isWorkerOutcome(this.deps.stateOf(cardId))) {
        return refuse('you have reported, so the PM session moves the item; if it sends you more work you can again');
      }
      const v = moveStage(r.job, item.id, args[ITEM_STAGE_ARG], this.stamp());
      if (!v.ok) return v;
      const moved = v.item.stage !== item.stage;
      const last = r.job.template.stages.at(-1);
      if (moved && v.item.stage === last) {
        return refuse(
          `"${last}" is the last stage, and an item gets there when the PM session ends it. Carry on, and say in your report that ` +
            'your work is finished'
        );
      }
      if (moved) this.save({ ...r, job: v.job });
      return { ok: true, value: { id: item.id, stage: v.item.stage, moved } };
    });
  }

  /** `command_result`: a session that was asked how a project's command went (issue 2145). */
  commandResult(callerId: string, args: Record<string, unknown>): QueryResult<{ done: boolean }> {
    return this.guarded(
      'command_result',
      callerId,
      () => this.deps.hooks?.commandResult?.(callerId, args) ?? refuse('this job runs no commands of its project')
    );
  }

  /** Run a PM tool for the caller's own job, or say in a sentence why it cannot. */
  private asPm<T>(callerId: string, tool: string, run: (r: PmRecord, job: Job) => QueryResult<T>): QueryResult<T> {
    return this.guarded(tool, callerId, () => {
      const cardId = this.deps.cardIdFor(callerId);
      if (!cardId || !this.isPm(cardId)) {
        return refuse(`this session is not a PM session, and only a PM session can use ${tool}. The user decides which session is one`);
      }
      const r = this.recordOf(cardId);
      return r.job ? run(r, r.job) : refuse('this PM session has no job yet. The user gives it one in switchboard');
    });
  }

  private guarded<T>(tool: string, callerId: string, run: () => QueryResult<T>): QueryResult<T> {
    try {
      return run();
    } catch (err) {
      this.deps.log.error(`${tool} threw`, { sessionId: callerId, error: errorText(err) });
      return refuse('switchboard could not read or change the job record');
    }
  }

  // ── keeping it ────────────────────────────────────────────────────────────

  /**
   * Cards were moved to a new folder (issue 2190): what their jobs say of the
   * old one follows. `moved`: each card and the folder it was in. `cards`: every
   * card there is, because one whose PM role was turned off keeps its record.
   * What comes back puts the folders that were changed here as they were, and
   * what that answers changes them again.
   */
  foldersMoved(
    cards: readonly string[],
    moved: ReadonlyMap<string, string>,
    where: (folder: string) => string | undefined
  ): () => () => void {
    const back: (() => () => void)[] = [];
    for (const cardId of cards) {
      const r = this.deps.store.record(cardId);
      if (!r) continue;
      for (const job of jobsOf(r)) {
        const [was, now] = [new Map<string, string>(), new Map<string, string>()];
        const note = (folder: string): string | undefined => {
          const to = where(folder);
          if (to !== undefined) {
            was.set(to, folder);
            now.set(folder, to);
          }
          return to;
        };
        const whole = moved.has(cardId);
        const put = (at: (folder: string) => string | undefined): void => {
          this.change(cardId, job.id, (j) => jobInNewFolder(j, whole, moved, at, this.stamp()));
        };
        put(note);
        if (was.size > 0) {
          back.push(() => {
            put((f) => was.get(f));
            return () => put((f) => now.get(f));
          });
        }
      }
    }
    return () => {
      const again = back.map((undo) => undo());
      return () => again.forEach((redo) => redo());
    };
  }

  private recordOf(cardId: string): PmRecord {
    return this.deps.store.record(cardId) ?? { cardId, past: [] };
  }

  /** Change one job of a record, the current one or a past one. */
  private change(cardId: string, jobId: string, f: (job: Job) => Job | undefined): Job | undefined {
    const r = this.deps.store.record(cardId);
    const held = r && jobsOf(r).find((j) => j.id === jobId);
    const next = held && f(held);
    if (!r || !next) return undefined;
    if (r.job?.id === jobId) this.save({ ...r, job: next });
    else this.save({ ...r, past: r.past.map((j) => (j.id === jobId ? next : j)) }, next);
    return next;
  }

  /** Change the current job without telling the window or writing the readable copy: neither shows this. */
  private note(cardId: string, jobId: string, f: (job: Job) => Job | undefined): void {
    const r = this.deps.store.record(cardId);
    const next = r?.job?.id === jobId ? f(r.job) : undefined;
    if (r && next) this.deps.store.setRecord({ ...r, job: next });
  }

  private save(record: PmRecord, changed: Job | undefined = record.job): void {
    this.deps.store.setRecord(record);
    this.push(record.cardId);
    if (!changed) return;
    try {
      this.deps.copy(changed, this.deps.store.card(record.cardId)?.name ?? '');
    } catch (err) {
      this.deps.log.warn('pm: the readable copy of a job could not be made', { error: errorText(err) });
    }
  }

  private push(cardId: string, extra: Pick<PmChange, 'notSent'> = {}): void {
    try {
      const on = this.deps.store.pmCards().includes(cardId);
      this.deps.push({ cardId, ...(on ? { record: this.recordOf(cardId) } : {}), ...extra });
    } catch (err) {
      this.deps.log.warn('pm: telling the window threw', { error: errorText(err) });
    }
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

  private stamp(): string {
    return new Date(this.now()).toISOString();
  }
}

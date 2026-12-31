// The PMs (issue 2143; standing ones of a project since issues 2254 and 2352): the jobs,
// the tools that move them, and what a PM's `start_session` may do.
//
// THE RULES THIS MODULE KEEPS
//
//  * WHO IS A PM is not decided here but in `project-pm.ts`: a project has any
//    number of them. Each has its own board, its own number at once and its own
//    pause; `item-clash.ts` keeps two of them off the same work.
//  * A JOB IS A MESSAGE. The user types to the PM, and the PM puts what is new
//    work on the board with `start_job`, in the user's words. Several can be
//    open at once (`PmRecord`); they share one number at once and one pause.
//  * A PM HAS NO PROCESS until somebody writes to it (`firstMessage`): it costs
//    none of the user's plan before that.
//  * Main owns the record (ADR 0001). It changes only through here: a PM's
//    tools, its worker sessions' `set_item_stage`, and the user's own asks from
//    the window. Who is calling comes from the bus token, never from an argument.
//  * Every change is saved, pushed to the window and copied to a readable
//    file, in that order. The copy is the one that may fail.
//  * What the user decided is held HERE, not in the PM's instructions:
//    paused work starts nothing, and an item gets one retry before it ends as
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
  aisInUse,
  allJobs,
  atOnceOf,
  commandIdOf,
  currentJobs,
  effectivePolicy,
  isJobControl,
  itemThatEndsWith,
  lineOf,
  nextJobNo,
  openJobs,
  projectAtOnce,
  ruleFor,
  withJobs,
  type AfterEnding,
  type FirstMessage,
  type ItemSession,
  type Job,
  type JobControlled,
  type JobItem,
  type ModelChoice,
  type PmAnswer,
  type PmChange,
  type PmRecord,
  type PmRefusal,
  type PmSettings,
  type PmTextKey,
  type ProjectControlled,
  type WorkerMode,
} from '../../shared/pm';
import {
  ITEMS_ARG,
  ITEM_ARG,
  MERGE_ITEM_TOOL,
  ITEM_ENDING_ARG,
  ITEM_REASON_ARG,
  ITEM_STAGE_ARG,
  JOB_ARG,
  JOB_FOLLOW_ARG,
  JOB_INSTRUCTION_ARG,
  JOB_INSTRUCTION_MAX,
  JOB_PLAYBOOK_ARG,
  JOB_WORDS_ARG,
  START_ITEM_ARG,
  START_PURPOSE_ARG,
  USER_ASKED_ARG,
  WORKER_PURPOSES,
  isWorkerPurpose,
  type ItemEndingKind,
  type WorkerPurpose,
} from '../../shared/pm-tools';
import { CLAUDE_PROVIDER_ID } from '../../shared/claude-extra-args';
import { commandName, fillCommand, type ProjectRules, type RulesLock } from '../../shared/pm-rules';
import { pmsBeside, pmsOf, projectOfPm } from '../../shared/project-pms';
import { pathKey } from '../../shared/projects';
import { ownBranchOf, type Checkout, type ItemFrom } from '../../shared/pm-branch';
import type { AutonomyMode } from '../../shared/sessions';
import { hasUnsafeControl, normalizeNewlines } from '../../shared/sibling-message';
import { START_NAME_MAX, isWorkerOutcome, type StartSettings } from '../../shared/started-sessions';
import type { PlanLimitReport } from '../../shared/plan-limit';
import type { WorkerOutcome } from '../../shared/started-sessions';
import type { SessionStatus } from '../../shared/sessions';
import type { Logger } from '../log/logger';
import type { QueryResult } from '../sessions/queries';
import { nativeFolder, type NoticeText } from '../sessions/started-sessions';
import { clashWith } from './item-clash';
import { ItemCloser, afterFor, closeLater, type ItemClose, type ItemRef } from './item-close';
import { sameSettings, settingsTold, withSettings } from './job-edit';
import { JobEditNews } from './job-edit-news';
import { JobEnds, isOver, type JobBook } from './job-ends';
import type { PmHooks } from './job-hooks';
import type { SleepHold } from '../../shared/worker-sleep';
import { jobStanding, rulesOf } from './new-job';
import { PmBranches } from './pm-branch';
import { byPullRequest, cancelledWords, mergedWords, noPlace, placeOfWork, whyNot } from './item-merge';
import type { ItemMerge, ItemMergeOutcome } from '../workspace/worktree-finish';
import { pmPhoneName, projectFor, projectNameFor, workerPhoneName, type NamedProject } from './phone-name';
import { JobPauses } from './job-pause';
import { JobResume, type ResumeSessions } from './job-resume';
import {
  STOPPED_EMPTY,
  addItems,
  boardJob,
  cameFrom,
  jobInNewFolder,
  jobWithItem,
  endItem,
  failedTooSoon,
  itemIn,
  itemOfSession,
  lastWord,
  linkSession,
  markFailed,
  moveStage,
  newJob,
  noSuchItemOn,
  onAi,
  pauseJob,
  pausedWords,
  retryOf,
  sessionIn,
  setFlag,
  setSessionAi,
  takenUp,
  updateItem,
  userWrote,
} from './job-record';
import {
  EMPTY_BOARD,
  PLAIN_NOW,
  commandInstructions,
  describeBoard,
  jobName,
  jobOnBoard,
  lastFinished,
  pmBack,
  pmCatchUp,
  pmStanding,
  settingsBlock,
  movedCommandWords,
  withProjectText,
  workerInstructions,
  workerPrompt,
  type AiWords,
  type PmOn,
  type WorkerAi,
} from './prompts';
import type { PmAiNo } from '../../shared/pm-ai';
import type { PmAiRefusal, PmAis } from './pm-ais';

/**
 * A first message whose session nobody started is forgotten after this. The window
 * starts it at once and has the words; until then no other first message is taken.
 */
export const FIRST_MESSAGE_TTL_MS = 60_000;
/** The most jobs open at once on one board. More than that is a PM that opens one for every message. */
export const OPEN_JOBS_MAX = 30;

/** A job without how far its report and the closing of its items are: its readable copy has no word of those. */
const withoutSteps = (job: Job): string =>
  JSON.stringify({ ...job, report: undefined, reportNote: undefined, items: job.items.map((i) => ({ ...i, after: undefined })) });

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
  /** a PM started it (issue 2430): its mode goes through that AI's table for such sessions */
  worker?: true;
  /** words added to its system prompt, on this start and every later one of the card (issue 2145). A PM's are its own (`standingFor`) */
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
  /** the AI of the item's last worker session, by id (issue 2344): another go at the item stays on it unless the PM names one */
  lastAi?: string;
  /** the project's finish command, by name: it runs in this session once the item is done, if that is on Claude */
  finish?: string;
  mode: WorkerMode;
  /** the job's start command with the item's id in it (issue 2145); absent = the worker brief */
  command?: string;
  /** that command makes its own worktree: start in the project's main folder and build none */
  inMain?: true;
  /** the merge policy has switchboard's words say where its pull request goes (issue 2355) */
  prs?: true;
  /** what the item had of that already, from an earlier worker session */
  had?: ItemFrom;
  /** the branch its work starts from and goes back to, once that is known */
  from?: ItemFrom;
  /** ...and that branch is not there any more */
  gone?: true;
  /** the repository has no remote, so there are no pull requests in it */
  noRemote?: true;
}

/**
 * Who a worker session just heard from, or that it has reported. A session is
 * named by its live id; `starter` is the one that started it, whatever id it has by now.
 */
export type HeardFrom = 'user' | 'starter' | { report: WorkerOutcome } | { session: string };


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
  | 'moreOnHold'
  | 'startsFrom'
  | 'ownBranch'
  | 'finishing'
  | 'diedByItself'
  | 'catchUp'
  | 'isPickingUp'
  | 'owes'
  | 'waitsMoved'
>;

/** What the bus host calls. */
export type BusPm = Pick<PmSessions, 'startJob' | 'updateJob' | 'addItems' | 'updateItem' | 'mergeItem' | 'endItem' | 'readJob' | 'setItemStage' | 'commandResult'>;

export interface PmSessionsDeps {
  store: {
    /** the card, or undefined when there is none */
    card(cardId: string):
      | {
          providerId: string;
          name: string;
          folder: string;
          startedBy?: { cardId: string; reported?: string };
          /** it has had a conversation */
          begun?: boolean;
          /** it has a conversation with another AI than the one it is on */
          others?: boolean;
        }
      | undefined;
    /** every card with the role */
    pmCards(): string[];
    /** every card with a board, the ones that are no PM any more too; absent = `pmCards` */
    boards?(): string[];
    record(cardId: string): PmRecord | undefined;
    setRecord(record: PmRecord): void;
    settings(): PmSettings;
  };
  cardIdFor(liveId: string): string | null;
  /** the card's session, when its process is running */
  runningFor(cardId: string): string | null;
  /** was this PM closed by the user when the app closed (issue 2432)? Absent = none was */
  keptClosed?(cardId: string): boolean;
  /** what waits for a PM the user closed has changed (`waitsFor`) */
  waitsChanged?(): void;
  /** the user was the last to write to this worker session, or is not any more */
  yours?(cardId: string, on: boolean): void;
  /** a prompt from switchboard: now, or once the session is ready; false when it is not running */
  tell(cardId: string, text: NoticeText, onSent?: () => void, onLost?: () => void, wanted?: () => boolean): boolean;
  /** `close_session`'s own path, for a worker session of an item that has ended */
  closeWorker(pmCard: string, workerCard: string, removeWorktree?: string): Promise<ItemClose>;
  /** the plan limit as every session last reported it */
  limits(): Iterable<PlanLimitReport>;
  /** the same of another AI's plan, for a PM that runs on it (issue 2345) */
  limitsOf?(ai: string): Iterable<PlanLimitReport>;
  /** a project's own commands around an ending (issue 2145); absent = none */
  hooks?: PmHooks;
  /** what picking a job up after a relaunch needs (issue 2148); absent = it is left as it is */
  resume?: ResumeSessions;
  text(key: PmTextKey): string;
  /** can this AI be a PM's (issue 2345)? Absent = every one can */
  pmAis?: Pick<PmAis, 'why' | 'answer' | 'refusal'>;
  /** what a session on another AI than Claude has to be told about it (`WorkerAis.words`) */
  aiWords?(ai: string): WorkerAi | undefined;
  /** what an AI is called, by its id (issue 2344); absent = the id */
  aiName?(ai: string): string;
  /** ...and the id of the one somebody calls this; undefined = none that is set up here */
  aiId?(name: string): string | undefined;
  hasCi(folder: string): Promise<boolean>;
  projectOf(folder: string): Promise<{ id: string; name: string } | null>;
  /** every project, as it is called now */
  projects(): readonly NamedProject[];
  /** the project's own rules as its file has them now; null = none that can be used */
  rules(projectId: string): { rules: ProjectRules; lock?: RulesLock } | null;
  isFolder(folder: string): boolean;
  /** the app's own local merge, for an item (issue 2413); absent = there is none */
  merge?(projectId: string, item: ItemMerge): Promise<ItemMergeOutcome>;
  /** the git checkout this folder is in, and its branch, read at once; absent = every PM counts as one in the main folder */
  checkout?(folder: string): Checkout | undefined;
  /** has the repository of this folder a remote? read at once too; undefined, or absent = not known */
  hasRemote?(folder: string): boolean | undefined;
  /** when the git checkout in this folder was made (ms); undefined = there is none, as after a half-done removal */
  treeMadeAt(folder: string): number | undefined;
  /** what a worker session is doing, in a word (`startedStateOf`), or 'closed' */
  stateOf(cardId: string): string;
  /** is this card's session in a turn now, or holding a question of one? What is said to it then is no turn of its own */
  inTurn(cardId: string): boolean;
  copy(job: Job, pmName: string): void;
  push(change: PmChange): void;
  /** one spelling for a folder (Windows short names); identity when absent */
  spell?: (p: string) => string;
  log: Logger;
  now?: () => number;
  closeRetryMs?: number;
  recoverMs?: number;
}

interface PendingFirst extends CardStart {
  cardId: string;
  at: number;
  /** its session runs, and the words go in once its model and effort are set */
  claimed: boolean;
}

const no = (reason: PmRefusal, message: string): { ok: false; reason: PmRefusal; message: string } => ({ ok: false, reason, message });
const refuse = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

const WRONG_INSTRUCTION = `"${JOB_INSTRUCTION_ARG}" must be one line of text, at most ${JOB_INSTRUCTION_MAX} characters`;
/** What the user said about one job, in one line; '' = nothing, null = it cannot be used. */
function instructionOf(v: unknown): string | null {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') return null;
  const line = lineOf(v, JOB_INSTRUCTION_MAX + 1);
  return line.length > JOB_INSTRUCTION_MAX ? null : line;
}

/** What `end_item` answers. `report`: whose move the final report is; `after`: the setting that applies to its sessions. */
export interface EndedItem {
  item: JobItem;
  open: number;
  finished: boolean;
  report?: 'now' | 'later';
  /** the words that ask for that report, when it is to be written now */
  ask?: string;
  after?: AfterEnding;
}

export class PmSessions {
  private readonly pending = new Map<string, PendingFirst>();
  /** conversations from before the standing PM that have not read the board yet: each prompt tells them (`context`) */
  private readonly caughtUp = new Set<string>();
  /** sessions that were a PM and have heard that they are none any more */
  private readonly toldPlain = new Set<string>();
  private readonly book: JobBook;
  private readonly ends: JobEnds;
  private readonly closer: ItemCloser;
  private readonly pauses: JobPauses;
  private readonly resume: JobResume | undefined;
  private readonly edits: JobEditNews;
  private readonly branches: PmBranches;
  private stopped = false;
  private quietUntil = 0;
  /** worker sessions the user wrote to while a turn was running: a report in that turn is no answer to it */
  private readonly midTurn = new Set<string>();
  /** worker sessions whose question is on the screen now: only an answer ends that, not a message */
  private readonly held = new Set<string>();
  private readonly ais: AiWords = { of: (s) => this.aiOf(s), name: (ai) => this.deps.aiName?.(ai) ?? ai };

  constructor(private readonly deps: PmSessionsDeps) {
    this.book = {
      cards: () => this.deps.store.pmCards(),
      record: (cardId) => this.recordOf(cardId),
      change: (cardId, jobId, f) => this.change(cardId, jobId, f),
    };
    const { log } = deps;
    this.branches = new PmBranches({
      folder: (cardId) => this.deps.store.card(cardId)?.folder,
      project: (cardId) => {
        const projects = this.deps.projects();
        return projectOfPm(projects, cardId) ?? projectFor(projects, this.deps.store.card(cardId)?.folder ?? '');
      },
      ...(deps.checkout ? { checkout: (folder: string) => this.deps.checkout?.(folder) } : {}),
      record: (cardId) => this.recordOf(cardId),
      setRecord: (r) => this.deps.store.setRecord(r),
    });
    this.closer = new ItemCloser({
      item: (ref) => allJobs(this.recordOf(ref.pmCard)).find((j) => j.id === ref.jobId)?.items.find((i) => i.id === ref.itemId),
      save: (ref, after) =>
        void this.change(ref.pmCard, ref.jobId, (j) => ({
          ...j,
          items: j.items.map((i) => (i.id === ref.itemId ? { ...i, after } : i)),
        })),
      isOpen: (ref, cardId) => this.deps.store.card(cardId)?.startedBy?.cardId === ref.pmCard,
      close: (ref, cardId, remove) => this.deps.closeWorker(ref.pmCard, cardId, remove),
      key: (folder) => this.key(folder),
      isPmFolder: (ref, folder) => {
        const own = allJobs(this.recordOf(ref.pmCard)).find((j) => j.id === ref.jobId)?.folder;
        // any PM's: another one of the project can have been put in this worktree
        const now = this.deps.store.pmCards().map((id) => this.deps.store.card(id)?.folder);
        return [own, ...now].some((f) => f !== undefined && this.key(f) === this.key(folder));
      },
      isFolder: (folder) => this.deps.isFolder(folder),
      built: (ref, folder) => {
        const key = this.key(folder);
        const job = allJobs(this.recordOf(ref.pmCard)).find((j) => j.id === ref.jobId);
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
      inTurn: (cardId) => this.deps.inTurn(cardId),
      isPlain: (cardId) => !this.deps.store.pmCards().includes(cardId),
      closed: (cardId) => this.deps.resume?.closedForReport(cardId),
      signs: (cardId) => this.oneOfSeveral(cardId),
      stamp: () => this.stamp(),
      log,
      ...(deps.recoverMs !== undefined ? { recoverMs: deps.recoverMs } : {}),
    });
    this.pauses = new JobPauses({
      book: this.book,
      slowDown: () => this.deps.store.settings().slowDown,
      limits: (ai) => (ai === CLAUDE_PROVIDER_ID ? this.deps.limits() : (this.deps.limitsOf?.(ai) ?? [])),
      uses: (cardId) =>
        aisInUse(this.deps.store.record(cardId), this.deps.store.card(cardId)?.providerId ?? CLAUDE_PROVIDER_ID, (id) => {
          const c = this.deps.store.card(id);
          return c && { ai: c.providerId, reported: c.startedBy?.reported !== undefined, running: this.deps.runningFor(id) !== null };
        }),
      nameOf: this.ais.name,
      isRunning: (cardId) => this.deps.runningFor(cardId) !== null,
      stateOf: (cardId) => this.deps.stateOf(cardId),
      tell: (cardId, text, onSent, onLost, wanted) => this.deps.tell(cardId, text, onSent, onLost, wanted),
      isAsleep: (cardId) => this.resume?.isAsleep(cardId) === true,
      isShut: (cardId) => this.resume?.isShut(cardId) === true,
      weekOverWhileShut: (cardId) => this.waitsMoved(cardId),
      ...(deps.resume
        ? {
            open: (cardId: string) => this.resume?.openPm(cardId) ?? Promise.resolve('failed' as const),
            pickUp: (cardId: string, head: string) => this.resume?.pickUp(cardId, head),
          }
        : {}),
      isPickingUp: (cardId) => this.isPickingUp(cardId),
      isHeld: (cardId) => this.deps.resume?.held?.(cardId) !== undefined,
      now: () => this.now(),
      log,
    });
    this.edits = new JobEditNews({
      book: this.book,
      ais: this.ais,
      noRemote: (cardId) => this.noRemote(cardId),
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
          keptClosed: (cardId) => this.deps.keptClosed?.(cardId) === true,
          waitsChanged: () => this.deps.waitsChanged?.(),
          weekIsOver: (cardId) => this.pauses.goesOnWhenOpen(cardId),
          card: (cardId) => this.deps.store.card(cardId),
          jobOfSession: (cardId) => this.jobOfSession(cardId),
          runningFor: (cardId) => this.deps.runningFor(cardId),
          isFolder: (folder) => this.deps.isFolder(folder),
          tell: (cardId, text, onSent, onLost, wanted) => this.deps.tell(cardId, text, onSent, onLost, wanted),
          briefing: (pmCard) => this.boardWords(pmCard),
          edits: this.edits,
          now: () => this.now(),
          log,
        })
      : undefined;
  }

  // ── the role ──────────────────────────────────────────────────────────────

  /** Is this card a PM? The mark says so, whichever AI it is on (issue 2345). */
  isPm(cardId: string): boolean {
    try {
      return this.deps.store.pmCards().includes(cardId) && this.deps.store.card(cardId) !== undefined;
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
        const card = this.deps.store.card(cardId);
        const own = projectOfPm(this.deps.projects(), cardId);
        if (own) return pmPhoneName(own.name, pmsOf(own).length > 1 ? card?.name : undefined);
        return pmPhoneName(this.projectName(card?.folder ?? '', allJobs(this.recordOf(cardId)).at(-1)));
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
      if (mine) return this.phoneName(mine.cardId);
      const on = held.pm?.item;
      if (!on || held.byCard === undefined) return undefined;
      const job = allJobs(this.recordOf(held.byCard)).find((j) => j.id === on.jobId);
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

  /** What this PM is called, when its project has others: its reports then say whose they are (issue 2353). */
  private oneOfSeveral(cardId: string): string | undefined {
    const project = projectOfPm(this.deps.projects(), cardId);
    return project && pmsOf(project).length > 1 ? this.deps.store.card(cardId)?.name : undefined;
  }

  /** Every PM session's record, for a window that has just opened. */
  all(): PmRecord[] {
    return this.deps.store.pmCards().map((cardId) => this.recordOf(cardId));
  }

  /** What `sessions:create` adds to the system prompt of a PM, on every start of it. Undefined for any other card. */
  standingFor(cardId: string): string | undefined {
    try {
      if (!this.isPm(cardId)) return undefined;
      const { name, playbook } = this.project(cardId);
      return pmStanding(name, playbook, this.branches.words(cardId), this.pmOn(cardId));
    } catch (err) {
      this.deps.log.warn('pm: the instructions of a PM could not be made; it starts without them', { cardId, error: errorText(err) });
      return undefined;
    }
  }

  /**
   * What goes along with the user's next message to a PM, unseen by them. The CLI
   * keeps the system prompt a conversation began with, so one that began before it
   * was a PM hears of the change this way, until it has read the playbook. One the
   * user made a plain session hears that once.
   */
  context(cardId: string): string | undefined {
    try {
      if (this.recordOf(cardId).plain && !this.deps.store.pmCards().includes(cardId)) {
        if (this.toldPlain.has(cardId)) return undefined;
        this.toldPlain.add(cardId);
        return PLAIN_NOW;
      }
      if (!this.isPm(cardId)) return undefined;
      const { back, standing } = this.recordOf(cardId);
      const on = this.pmOn(cardId);
      const told = this.caughtUp.has(cardId) || standing || (on !== undefined && !this.recordOf(cardId).again);
      const says = [
        back === undefined ? undefined : pmBack(back),
        told ? undefined : pmCatchUp(this.project(cardId).name, on !== undefined),
        this.branches.news(cardId),
      ].filter((s) => s !== undefined);
      return says.length > 0 ? says.join('\n\n') : undefined;
    } catch (err) {
      this.deps.log.warn('pm: telling a PM what has changed threw', { cardId, error: errorText(err) });
      return undefined;
    }
  }

  /** The AI this PM is on, when it is not Claude. */
  private pmOn(cardId: string): PmOn | undefined {
    const ai = this.deps.store.card(cardId)?.providerId;
    if (ai === undefined || ai === CLAUDE_PROVIDER_ID) return undefined;
    return { ai: this.deps.aiWords?.(ai) ?? { name: this.ais.name(ai) }, windows: process.platform === 'win32' };
  }

  /**
   * The user moved this card to another AI (issue 2345): the store has it there, and
   * nothing runs yet. `back`: to a conversation it has there. Its board, its jobs and
   * its worker sessions stay as they are; only what the conversation knows changes.
   *
   * With a job open it is told where everything stands as soon as it is there, whether
   * or not something happened meanwhile: the turn the switch cut off is not coming back.
   */
  aiMoved(cardId: string, from: string, back: boolean): void {
    this.quietly('a PM on another AI', () => {
      if (!this.isPm(cardId)) {
        // made a plain session, and the conversation it has there has not heard that
        this.toldPlain.delete(cardId);
        return;
      }
      const to = this.deps.store.card(cardId)?.providerId ?? '';
      this.cleared(cardId);
      const r = { ...this.recordOf(cardId) };
      delete r.back;
      if (back) r.back = this.ais.name(from);
      this.deps.store.setRecord(r);
      this.resume?.aiMoved(
        cardId,
        `the user has moved you from ${this.ais.name(from)} to ${this.ais.name(to)}. You are still this project's PM, with the same board.`
      );
      this.push(cardId);
    });
  }

  /** Whether the AI of this PM can be one now; undefined = it can. It may take a look first, which can last a moment. */
  async aiRefusal(cardId: unknown): Promise<PmAiRefusal | undefined> {
    const ai = typeof cardId === 'string' && this.isPm(cardId) ? this.deps.store.card(cardId)?.providerId : undefined;
    return ai === undefined ? undefined : this.deps.pmAis?.refusal(ai);
  }

  /** What stands in the way of moving a PM to this AI; undefined = nothing. */
  async noPmOn(ai: string): Promise<PmAiNo | undefined> {
    return (await this.deps.pmAis?.refusal(ai))?.ai?.no;
  }

  /**
   * The user has cleared this conversation, and with it what the PM read about
   * how work reaches it. One that began as something else is told again.
   */
  cleared(cardId: string): void {
    this.caughtUp.delete(cardId);
    this.toldPlain.delete(cardId);
    this.quietly('what a PM was told of its branch', () => this.branches.forget(cardId));
  }

  /**
   * The user made this session a PM, or a plain session again (`ProjectPms`, which
   * has written it down). Its board stays as it is; only what its conversation
   * still has to be told changes.
   */
  roleMoved(cardId: string, on: boolean): void {
    this.quietly('a role that moved', () => {
      this.cleared(cardId);
      const { standing, plain, again, ...r } = this.recordOf(cardId);
      // a card that is gone has nobody to tell, and one with no conversation knows nothing yet
      const tell = !on && this.deps.store.card(cardId)?.begun === true;
      const once = on && plain && this.pmOn(cardId) !== undefined;
      if (standing || plain || again || tell) {
        this.deps.store.setRecord({ ...r, ...(tell ? { plain: true } : {}), ...(once ? { again: true } : {}) });
      }
    });
    if (on) this.quietly('a report that is owed', () => this.ends.back(cardId));
    this.push(cardId);
  }

  /** A PM's session has begun. `resumed`: in the conversation it had, which knows only what it was told then. */
  private hasStanding(cardId: string, resumed: boolean): void {
    if (resumed) return;
    // a new conversation remembers nothing that could be old
    this.readBoard(cardId);
    const { plain, ...r } = this.recordOf(cardId);
    if (!this.isPm(cardId)) {
      // a new conversation, which was never told it is a PM. One it has with another AI may
      // have been, and hears it when the user goes back there
      if (plain && this.deps.store.card(cardId)?.others) this.toldPlain.add(cardId);
      else if (plain) this.deps.store.setRecord(r);
      return;
    }
    // its system prompt says which branch it works on
    this.branches.told(cardId);
    if (!r.standing && this.pmOn(cardId) === undefined) this.deps.store.setRecord({ ...this.recordOf(cardId), standing: true });
  }

  /** It has read the board: what it knows is no longer from before it was moved. */
  private readBoard(cardId: string): void {
    const r = { ...this.recordOf(cardId) };
    if (r.back === undefined && !r.again) return;
    delete r.back;
    delete r.again;
    this.deps.store.setRecord(r);
  }

  /** Its repository has nowhere to push, so its items are merged on this computer (issue 2413). */
  private noRemote(cardId: string): boolean {
    const folder = this.deps.store.card(cardId)?.folder;
    return folder !== undefined && this.deps.hasRemote?.(folder) === false;
  }

  /** The project as its PM is told of it. */
  private project(cardId: string): { name: string; playbook: string } {
    const own = projectOfPm(this.deps.projects(), cardId);
    if (own) return { name: own.name, playbook: this.playbook(own.id) };
    // a PM of no project in the list: by its last job, or by its folder
    const folder = this.deps.store.card(cardId)?.folder ?? '';
    const known = allJobs(this.recordOf(cardId)).at(-1)?.project;
    const held = projectFor(this.deps.projects(), folder, known);
    return { name: this.projectName(folder, undefined), playbook: this.playbook(held?.id ?? known?.id) };
  }

  /** The board in words, with the playbook when it is asked for. */
  private boardWords(cardId: string, playbook = false): string {
    const r = this.recordOf(cardId);
    const settings = this.deps.store.settings();
    const branch = this.branches.words(cardId);
    const where = branch ? [branch] : [];
    const book = playbook ? { playbook: this.project(cardId).playbook } : {};
    const jobs = currentJobs(r);
    if (jobs.length === 0) {
      const last = r.past.at(-1);
      return [...where, EMPTY_BOARD, ...(last ? [lastFinished(last, (c) => this.deps.stateOf(c), this.ais)] : []), ...(book.playbook ? [book.playbook] : [])].join('\n\n');
    }
    return [...where, describeBoard({ jobs, settings, atOnce: projectAtOnce(r, settings), stateOf: (c) => this.deps.stateOf(c), ais: this.ais, noRemote: this.noRemote(cardId), ...book })].join('\n\n');
  }

  // ── its first start ───────────────────────────────────────────────────────

  /** Its first message is on its way in. */
  isStarting(cardId: string): boolean {
    this.sweep();
    return [...this.pending.values()].some((p) => p.cardId === cardId);
  }

  /**
   * Has this PM never been written to? Then it has no process, and nothing starts
   * one but a message: showing its card must not cost the user anything. One with
   * work on its board is not that, whatever became of its conversation.
   */
  isIdle(cardId: string): boolean {
    try {
      return (
        this.isPm(cardId) &&
        !this.deps.store.card(cardId)?.begun &&
        this.deps.runningFor(cardId) === null &&
        openJobs(this.recordOf(cardId)).length === 0
      );
    } catch (err) {
      this.deps.log.warn('pm: asking whether a PM has started threw', { cardId, error: errorText(err) });
      return false;
    }
  }

  /**
   * The first message to a PM, which is what starts it. The window then starts the
   * card with the `startId` this answers, and the words go in as its first prompt.
   */
  firstMessage(cardId: unknown, text: unknown): PmAnswer<FirstMessage> {
    if (typeof cardId !== 'string' || typeof text !== 'string') return no('bad-request', 'That request could not be read.');
    if (!this.isPm(cardId)) return no('not-a-pm', 'That session is not a PM.');
    const words = normalizeNewlines(text).trim();
    if (words === '') return no('no-text', 'Type a message first.');
    if (words.length > JOB_TEXT_MAX) {
      return no('bad-request', `The message is too long: the limit is ${JOB_TEXT_MAX.toLocaleString('en-US')} characters.`);
    }
    if (hasUnsafeControl(words)) return no('bad-request', 'The message contains control characters. Paste it as plain text.');
    if (!this.isIdle(cardId)) return no('already-started', 'This PM has started already. Type in its own message box.');
    this.sweep();
    // one conversation has one first message, whatever the window sends
    if (this.isStarting(cardId)) return no('starting', 'This PM is being started with another message.');
    const ai = this.deps.store.card(cardId)?.providerId ?? CLAUDE_PROVIDER_ID;
    const cannot = this.deps.pmAis?.why(ai);
    if (cannot) return this.deps.pmAis!.answer(ai, cannot);
    // the model and effort for PMs in Settings are Claude's own names; another AI starts on its own
    const { model, effort } = ai === CLAUDE_PROVIDER_ID ? this.deps.store.settings().pm : { model: '', effort: '' };
    const startId = crypto.randomUUID();
    this.pending.set(startId, {
      startId,
      cardId,
      at: this.now(),
      claimed: false,
      prompt: words,
      ai,
      ...(model || effort ? { settings: { ...(model ? { model } : {}), ...(effort ? { effort } : {}) } } : {}),
    });
    return { ok: true, startId };
  }

  peek(startId: unknown, _folder: unknown, cardId: unknown): CardStart | undefined {
    if (typeof startId !== 'string') return undefined;
    this.sweep();
    const p = this.pending.get(startId);
    return p && !p.claimed && p.cardId === cardId ? p : undefined;
  }

  /** True when the start was one of ours. */
  claim(startId: string): boolean {
    const p = this.pending.get(startId);
    if (p) p.claimed = true;
    return !!p;
  }

  /** The window's start is answered. One that did not come about holds nothing up: the user can send again. */
  startAnswered(startId: string): void {
    if (this.pending.get(startId)?.claimed === false) this.pending.delete(startId);
  }

  began(startId: string, cardId: string, sent: boolean, problems: readonly string[]): boolean {
    const p = this.pending.get(startId);
    if (!p) return false;
    this.pending.delete(startId);
    if (problems.length > 0) this.deps.log.warn('pm: a PM did not take all its settings', { cardId, problems });
    if (!sent) {
      // the user's words go back to the window, to be sent again
      this.deps.log.error('pm: a PM would not take its first message', { cardId });
      this.push(cardId, { notSent: p.prompt });
    } else this.deps.log.info('pm: a PM was started by its first message', { cardId });
    return true;
  }

  // ── what a job goes by ────────────────────────────────────────────────────

  private rulesOf(projectId: string | undefined): { rules: ProjectRules; lock?: RulesLock } {
    return rulesOf(this.deps, projectId);
  }

  /** The playbook with what the project adds to it. */
  private playbook(projectId: string | undefined): string {
    return withProjectText(this.deps.text('playbook'), this.rulesOf(projectId).rules.playbook, 'playbook');
  }

  private standing(cardId: string): ReturnType<typeof jobStanding> {
    const folder = this.deps.store.card(cardId)?.folder ?? '';
    return jobStanding(
      {
        settings: () => this.deps.store.settings(),
        hasCi: (f) => this.deps.hasCi(f),
        projectOf: (f) => this.deps.projectOf(f),
        rules: (id) => this.deps.rules(id),
        template: (id) => this.deps.projects().find((p) => p.id === id)?.template,
        aiId: (name) => this.deps.aiId?.(name),
        log: this.deps.log,
      },
      folder
    );
  }

  /** A job goes on the board, beside whatever is open there. */
  private begin(cardId: string, made: Omit<Job, 'id' | 'state' | 'items' | 'no'>): Job {
    this.makeRoom(cardId);
    let r = this.recordOf(cardId);
    // the number of a job from before it was the project's stays the project's: its board showed it
    if (r.atOnce === undefined && openJobs(r).some((j) => j.no === undefined)) {
      r = { ...r, atOnce: projectAtOnce(r, this.deps.store.settings()) };
    }
    // one from before jobs had a number gets one now: from here on there are two to tell apart
    for (const old of currentJobs(r)) {
      if (old.no === undefined) r = this.with(r, { ...old, no: nextJobNo(r) });
    }
    const beside = boardJob(r);
    let job: Job = { ...newJob(made), no: nextJobNo(r) };
    // the pause is the PM's, and so is the user's word to go on past the week
    if (beside?.paused) job = pauseJob(job, beside.paused);
    if (beside?.weekOk) job.weekOk = beside.weekOk;
    if (beside?.weekOks) job.weekOks = beside.weekOks;
    this.save(withJobs(r, [...currentJobs(r), job]), job);
    this.deps.log.info('pm: a job began', { cardId, jobId: job.id, no: job.no, template: job.template.name, beside: currentJobs(r).length });
    if (!beside) {
      this.resume?.forget(cardId);
      this.edits.forget(cardId);
    }
    // it asked for this in a turn that began before there was a record to say so in
    this.resume?.turnBegan(cardId);
    this.pauses.week(cardId);
    return openJobs(this.recordOf(cardId)).find((j) => j.id === job.id) ?? job;
  }

  /**
   * A job leaves the board for the finished ones, all its items together, once
   * they have all ended and its report is written (issue 2255). The jobs beside
   * it stay as they are. The oldest finished one goes when there are too many,
   * but not at launch: opening the app loses no job.
   */
  private makeRoom(cardId: string, atLaunch = false): void {
    const r = this.deps.store.record(cardId);
    const jobs = currentJobs(r);
    const go = jobs.filter(isOver);
    if (!r || go.length === 0) return;
    const past = [...r.past, ...go];
    this.save({ ...withJobs(r, jobs.filter((j) => !go.includes(j))), past: atLaunch ? past : past.slice(-PAST_JOBS_MAX) }, undefined);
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
      if (!currentJobs(this.recordOf(at.pmCard)).some((j) => j.id === at.job.id) || isWorkerOutcome(this.deps.stateOf(cardId))) return undefined;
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
    const job = currentJobs(this.recordOf(at.pmCard)).find((j) => j.id === at.job.id);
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
      const starter = this.deps.store.card(cardId)?.startedBy?.cardId;
      if (starter !== undefined) {
        this.waitsMoved(starter);
        // it began, or has reported: the AI it is on may be in use on that board now, or not any more
        if (to === 'working' || to === 'idle' || to === 'done') this.pauses.week(starter);
      }
      if (allJobs(this.deps.store.record(cardId)).length > 0) {
        this.ends.moved(cardId, to);
        this.makeRoom(cardId);
        this.edits.moved(cardId, to);
        // a job that waited for the week goes on when its PM session is back: also one the user had closed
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
      this.waitsMoved(starter);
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
  cardOpened(cardId: string, resumed = true): void {
    this.quietly('what a PM was told at its start', () => this.hasStanding(cardId, resumed));
    this.quietly('the AI of a worker session', () => {
      const at = this.jobOfSession(cardId);
      const ai = at && this.deps.store.card(cardId)?.providerId;
      if (ai) this.change(at.pmCard, at.job.id, (j) => setSessionAi(j, cardId, ai));
    });
    this.quietly('a session opening', () => this.resume?.cardOpened(cardId));
  }

  /** How much waits for this PM, which the user closed (issue 2432); 0 for any other card. */
  waitsFor(cardId: string): number {
    try {
      const n = this.resume?.waitsFor(cardId) ?? 0;
      return n > 0 && this.isPm(cardId) ? n : 0;
    } catch (err) {
      this.deps.log.warn('pm: reading what waits for a PM threw', { cardId, error: errorText(err) });
      return 0;
    }
  }

  /** What waits for this PM, when the user closed it, may be more or less by now: its row is drawn again if so. */
  waitsMoved(cardId: string): void {
    this.quietly('what waits for a closed PM', () => this.resume?.waitsMoved(cardId));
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
      // a version before this kept the last finished job on the board
      for (const cardId of this.deps.store.pmCards()) this.makeRoom(cardId, true);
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
    // written: it has left the board already
    return allJobs(this.deps.store.record(cardId)).some((j) => j.report === 'asked' || j.report === 'written');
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
      if (p.claimed || this.now() - p.at <= FIRST_MESSAGE_TTL_MS) continue;
      this.pending.delete(id);
      this.deps.log.warn('pm: a PM was not started in time; its first message was dropped', { startId: id });
    }
  }

  // ── what the user changes on the board ───────────────────────────────────

  setAtOnce(cardId: unknown, n: unknown): PmAnswer {
    const atOnce = atOnceOf(n);
    if (typeof cardId !== 'string' || atOnce === undefined) return no('bad-request', 'That request could not be read.');
    if (!this.isPm(cardId)) return no('not-a-pm', 'That session is not a PM.');
    const r = this.recordOf(cardId);
    // the PM's own number (issue 2353), for every job of it, and for the next ones too
    if (projectAtOnce(r, this.deps.store.settings()) !== atOnce || r.atOnce === undefined) this.save({ ...r, atOnce });
    return { ok: true };
  }

  /** The board's Pause, Resume and Stop, and Resume in the PM's menu: for every open job. Only Resume may have to wait. */
  control(cardId: unknown, what: 'pause' | 'stop'): PmAnswer<JobControlled>;
  control(cardId: unknown, what: unknown): PmAnswer<JobControlled> | Promise<PmAnswer<JobControlled>>;
  control(cardId: unknown, what: unknown): PmAnswer<JobControlled> | Promise<PmAnswer<JobControlled>> {
    if (typeof cardId !== 'string' || !isJobControl(what)) return no('bad-request', 'That request could not be read.');
    if (!this.isPm(cardId)) return no('not-a-pm', 'That session is not a PM.');
    const said = this.pauses.control(cardId, what);
    // a job that was stopped before it had any items is over at once
    this.makeRoom(cardId);
    // opened for a Resume that did not go through: nobody has told it of a change yet
    return said instanceof Promise ? said.finally(() => this.edits.due(cardId)) : said;
  }

  /**
   * Pause all, Stop all and Resume all in the project's menu (issue 2353). Every
   * PM is asked before anything is waited for, so none starts something while
   * another one is still being paused.
   */
  async controlProject(projectId: unknown, what: unknown): Promise<PmAnswer<ProjectControlled>> {
    if (typeof projectId !== 'string' || !isJobControl(what)) return no('bad-request', 'That request could not be read.');
    const project = this.deps.projects().find((p) => p.id === projectId);
    if (!project) return no('no-project', 'That project is not in the list any more.');
    const out: ProjectControlled = { done: [], left: [], refused: [], asked: 0 };
    const answers = pmsOf(project)
      .filter((cardId) => this.isPm(cardId))
      .map(async (cardId) => {
        const said = this.pauses.forAll(cardId, what);
        this.makeRoom(cardId);
        if (said === 'nothing') return;
        if (said === 'left') return void out.left.push(cardId);
        const a = await said;
        if (said instanceof Promise) this.edits.due(cardId);
        if (!a.ok) return void out.refused.push({ cardId, reason: a.reason, message: a.message });
        out.done.push(cardId);
        out.asked += a.asked ?? 0;
        if (a.held) out.held = [...(out.held ?? []), ...a.held];
      });
    await Promise.all(answers);
    // in the list's order, whichever was open first
    const place = (cardId: string): number => pmsOf(project).indexOf(cardId);
    out.done.sort((a, b) => place(a) - place(b));
    out.refused.sort((a, b) => place(a.cardId) - place(b.cardId));
    this.deps.log.info('pm: said to every PM of a project', {
      projectId,
      what,
      done: out.done.length,
      left: out.left.length,
      refused: out.refused.map((r) => r.reason),
    });
    return { ok: true, ...out };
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
    const r = this.recordOf(cardId);
    const open = openJobs(r);
    const settings = this.deps.store.settings();
    const purpose = args[START_PURPOSE_ARG] ?? 'work';
    if (!isWorkerPurpose(purpose)) return refuse(`the purpose must be one of: ${WORKER_PURPOSES.join(', ')}`);
    const asked = args[START_ITEM_ARG];
    const named = asked !== undefined && asked !== null && asked !== '';
    let item: JobItem | undefined;
    let job: Job | undefined;
    let last: ItemSession | undefined;
    const board = boardJob(r);
    const held = board && pausedWords(board, this.ais.name);
    if (held) return refuse(held);
    if (open.length > 0) {
      if (!named) {
        return refuse(
          'say which item this worker session is for: pass its id as "item". Add the item with add_items first if it is not ' +
            'on the board yet'
        );
      }
      // an open job's, or one of a job that has just finished: that one says "has already ended"
      const jobs = currentJobs(r);
      job = jobWithItem(jobs, asked);
      item = job && itemIn(job, asked);
      if (!job || !item) return refuse(noSuchItemOn(open, asked));
      if (item.ending) return refuse(`item "${item.id}" has already ended (${item.ending.kind}). Add a new item if there is more to do`);
      const has = item.sessions.filter((s) => s.purpose === purpose).at(-1);
      if (has && busy(has.cardId)) {
        return refuse(
          `the worker session "${has.name}" is still on item "${item.id}" and has not reported. An item has one worker ` +
            'session at a time; send that one a message, or wait for its report'
        );
      }
      if (purpose === 'work') {
        last = has;
        const wrong = this.retryInPlace(cardId, item, args.folder, job.start?.ownBranch === true);
        if (wrong) return refuse(wrong);
      }
      const taken = this.clash(cardId, item, args);
      if (taken) return refuse(taken);
    } else if (named) {
      return refuse('no job is open, so there is no item to start a worker session for. Put the work on the board first, with start_job and add_items');
    }
    const atOnce = projectAtOnce(r, settings);
    if (running >= atOnce) {
      return refuse(
        `you have ${running} worker session${running === 1 ? '' : 's'} running, and you may have ${atOnce} at ` +
          'once, for all your jobs together. Wait until one has reported, then start this one. The user can change the number'
      );
    }
    const p = effectivePolicy(settings, job);
    // a reviewer reads somebody else's work, so it follows the worker brief
    const start = item && purpose === 'work' ? job?.start : undefined;
    const command = start && item ? fillCommand(start.command, commandIdOf(item)) : undefined;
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
        ...(last ? { lastAi: this.aiOf(last) } : {}),
        ...(item && job?.finish && purpose === 'work' ? { finish: commandName(job.finish) } : {}),
        mode: p.workerMode,
        ...(item && job ? { item: { id: item.id, purpose, jobId: job.id } } : {}),
        ...(command ? { command, ...(start?.ownBranch ? { inMain: true as const } : {}) } : {}),
        ...(p.mergePolicy === 'merge-on-green' || p.mergePolicy === 'open-pr' ? { prs: true as const } : {}),
        ...(item?.from ? { had: item.from } : {}),
      },
    };
  }

  /** The AI a worker session is on: its card's, which the user may have moved, else what its item has of it (issue 2344). */
  aiOf(session: Pick<ItemSession, 'cardId' | 'ai'>): string {
    return this.deps.store.card(session.cardId)?.providerId ?? session.ai ?? CLAUDE_PROVIDER_ID;
  }

  /** The branch a new worktree of this PM's starts from when it named none, or why it has to look first (issue 2355). */
  startsFrom(cardId: string): QueryResult<{ own?: string }> {
    return this.branches.startsFrom(cardId);
  }

  /** The branch this PM works on in a worktree of its own; undefined in the project's main folder. */
  ownBranch(cardId: string): string | undefined {
    return ownBranchOf(this.branches.place(cardId));
  }

  /**
   * The branch the work in this folder belongs on, by its name, for an item of a PM
   * with a branch of its own: what it is compared with, updated from and sent to,
   * whatever it started from. That the PM is a plain session by now changes nothing
   * about it. Undefined for any other folder, where that is the project's base: a
   * project's main folder and a PM's own, too, which an item may have been worked on in.
   */
  baseOfFolder(folder: string): string | undefined {
    try {
      const key = this.key(folder);
      const pms = this.deps.store.boards?.() ?? this.deps.store.pmCards();
      const standing = [...this.deps.projects().map((p) => p.primaryPath), ...pms.map((pm) => this.deps.store.card(pm)?.folder)];
      if (standing.some((f) => f !== undefined && this.key(f) === key)) return undefined;
      const last = pms
        .flatMap((pm) => allJobs(this.recordOf(pm)))
        .flatMap((j) => j.items)
        .flatMap((i) => i.sessions.filter((s) => s.folder && this.key(s.folder) === key).map((s) => ({ at: s.at, from: i.from })))
        .reduce<{ at: string; from: ItemFrom | undefined } | undefined>((best, s) => (best && best.at > s.at ? best : s), undefined);
      return last?.from?.own;
    } catch (err) {
      this.deps.log.warn('pm: looking up the branch of an item threw', { error: errorText(err) });
      return undefined;
    }
  }

  /** Another PM of the project is at work on this: the ticket, the branch or the worktree (issue 2352). */
  private clash(cardId: string, item: JobItem, args: Record<string, unknown>): string | undefined {
    const projects = this.deps.projects();
    const others = pmsBeside(projects, cardId);
    if (others.length === 0) return undefined;
    const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
    const branch = text(args.branch);
    const folder = text(args.folder);
    // work that changes nothing may be done by several in the main folder
    const main = projectOfPm(projects, cardId)?.primaryPath;
    const tree = folder === undefined ? undefined : nativeFolder(folder);
    return clashWith(
      others.map((id) => ({ name: this.deps.store.card(id)?.name ?? '', record: this.recordOf(id) })),
      { item, ...(branch ? { branch } : {}), ...(tree && !(main && this.key(main) === this.key(tree)) ? { folder: tree } : {}) },
      (f) => this.key(f)
    );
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
  workerPromptFor(cardId: string, start: PmStart, pmName: string, task: string, ai?: WorkerAi): WorkerWords {
    const jobs = currentJobs(this.recordOf(cardId));
    const job = start.item ? jobs.find((j) => j.id === start.item?.jobId) : jobs.at(-1);
    const item = job && start.item ? itemIn(job, start.item.id) : undefined;
    const words = {
      task,
      ...this.wordsOn(pmName, job, item),
      // what the item began with counts, wherever the PM is by now
      ...(item?.from?.own && !start.from?.base ? { from: item.from } : start.from ? { from: start.from } : {}),
      ...(start.gone ? { gone: true as const } : {}),
      ...(start.noRemote ? { noRemote: true as const } : {}),
      purpose: start.item?.purpose ?? 'work',
    };
    // On another AI everything but the task goes in with the conversation, at every
    // start of it (issue 2430): these words are kept on its card.
    if (ai && !start.command) {
      return { prompt: task, standing: workerInstructions({ ...words, ai, windows: process.platform === 'win32' }) };
    }
    if (!start.command) return { prompt: workerPrompt(words) };
    return {
      prompt: start.command,
      command: commandName(start.command),
      standing: commandInstructions({ ...words, command: start.command }),
    };
  }

  /** What a worker session's words are made of, whichever way they reach it. */
  private wordsOn(pmName: string, job: Job | undefined, item: JobItem | undefined) {
    return {
      pmName,
      brief: this.deps.text('workerBrief'),
      rules: this.rulesOf(job?.project?.id).rules,
      settings: this.deps.store.settings(),
      ...(job ? { job } : {}),
      ...(item ? { item } : {}),
    };
  }

  /**
   * What a worker session is told that the user has moved to another AI, or back to
   * Claude (`ai` absent) (issue 2344): the words one started there gets, with the
   * conversation, so that they outlive a long one. Its task comes along in what the
   * old conversation hands over, which may be a summary; which item it is on, and
   * that it has to report, must not depend on that. Undefined for any other card.
   * `had`: the words on its card. Those of a start command stay what they were.
   */
  movedWords(cardId: string, ai?: WorkerAi, had?: string): string | undefined {
    try {
      const ofCommand = movedCommandWords(had, ai, process.platform === 'win32');
      if (ofCommand !== undefined) return ofCommand;
      const by = this.deps.store.card(cardId)?.startedBy?.cardId;
      const pm = by !== undefined && this.isPm(by) ? this.deps.store.card(by) : undefined;
      if (!pm) return undefined;
      const job = this.jobOfSession(cardId)?.job;
      const item = itemOfSession(job, cardId);
      return workerInstructions({
        ...this.wordsOn(pm.name, job, item),
        ...(item?.from ? { from: item.from } : {}),
        purpose: sessionIn(job, cardId)?.purpose ?? 'work',
        ...(ai ? { ai, windows: process.platform === 'win32' } : { apart: true as const }),
      });
    } catch (err) {
      this.deps.log.warn('pm: the words of a moved worker session could not be made', { cardId, error: errorText(err) });
      return undefined;
    }
  }

  /**
   * The worker session is running: tie its card to the item. `noCommand`: open,
   * and given nothing to do. `built`: switchboard made its worktree for it.
   */
  workerBegan(cardId: string, start: PmStart, workerCard: string, name: string, noCommand?: string, built = false): void {
    const r = this.recordOf(cardId);
    if (!start.item) return;
    const jobId = start.item.jobId;
    // a job may have finished, and left the board, while this one was starting
    const job = allJobs(r).find((j) => j.id === jobId);
    if (!job) {
      this.deps.log.warn('pm: a worker session began for a job that is over', { cardId, item: start.item.id });
      return;
    }
    // One whose start command makes its own worktree began in the project's MAIN
    // folder, and so did its neighbours. That folder is not the item's, so it is not
    // written down as one: nothing is then removed there, no retry is sent back to
    // it, and another item's finish command does not hold this session open.
    const folder = start.inMain ? undefined : this.deps.store.card(workerCard)?.folder;
    const branch = start.inMain ? undefined : itemIn(job, start.item.id)?.starting?.branch;
    const linked = linkSession(
      job,
      start.item.id,
      {
        cardId: workerCard,
        name: lineOf(name, START_NAME_MAX),
        at: this.stamp(),
        purpose: start.item.purpose,
        ...onAi(this.deps.store.card(workerCard)?.providerId),
        ...(folder ? { folder, ...(built ? { built: true as const } : {}) } : {}),
        ...(branch ? { branch } : {}),
        ...(start.inMain && noCommand === undefined ? { ownTree: true as const } : {}),
      },
      noCommand
    );
    if (linked.ok) {
      const { from } = start;
      this.put(r, from && start.item.purpose === 'work' ? cameFrom(linked.job, linked.item.id, from) : linked.job);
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
      if (starter === undefined) return;
      const report = typeof from === 'object' && 'report' in from ? from.report : undefined;
      if (from === 'user' && during) this.midTurn.add(cardId);
      else if (!report) this.midTurn.delete(cardId);
      // the user wrote while it was working: it may have reported without having read that
      const unread = report !== undefined && this.midTurn.has(cardId);
      // on an item or not: a session the user is in is not put to sleep (issue 2377)
      if (!unread) this.deps.yours?.(cardId, from === 'user');
      const at = this.jobOfSession(cardId);
      if (!at) return;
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
      for (const { id } of currentJobs(this.deps.store.record(cardId))) this.note(cardId, id, userWrote);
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

  /**
   * Why this PM gives out no work now: its work is held up, or, for work on this `ai`,
   * that one's week is (issue 2345). Undefined when it may.
   */
  onHold(cardId: string, ai?: string): string | undefined {
    // asked here too, for the reason `admit` gives
    this.pauses.week(cardId);
    const board = boardJob(this.recordOf(cardId));
    return board && (pausedWords(board, this.ais.name) ?? (ai === undefined ? undefined : this.pauses.weekOf(cardId, ai)));
  }

  /** The same for more work to a worker session that has reported: it goes to the AI that one is on. */
  moreOnHold(cardId: string, workerCard: string): string | undefined {
    return this.onHold(cardId, this.deps.store.card(workerCard)?.providerId);
  }

  /**
   * Why this worker session may not be set going without the user (issue 2377):
   * a message waits for it, and a new start for the same work would be refused.
   * Undefined when nothing is in the way. `ask`: this week's usage is looked at again,
   * as `admit` does; without it nothing but the record is read.
   */
  holdOn(workerCard: string, ask = false): SleepHold | undefined {
    const pmCard = this.deps.store.card(workerCard)?.startedBy?.cardId;
    if (pmCard === undefined) return undefined;
    if (!this.isPm(pmCard)) return 'gone';
    if (ask) this.pauses.week(pmCard);
    if (itemOfSession(this.jobOfSession(workerCard)?.job, workerCard)?.ending) return 'over';
    if (boardJob(this.recordOf(pmCard))?.state === 'paused') return 'paused';
    return this.resume?.isLeftClosed(pmCard) ? 'closed' : undefined;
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
    return allJobs(this.recordOf(pmCard)).some((j) =>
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
    const job = r && [...allJobs(r)].reverse().find((j) => itemOfSession(j, cardId));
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
      allJobs(this.recordOf(pm)).some((j) =>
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

  /** `start_job`: the user's message brought new work, and this is what they said. */
  async startJob(callerId: string, args: Record<string, unknown>): Promise<QueryResult<{ text: string }>> {
    const who = this.guarded('start_job', callerId, () => this.pmOf(callerId, 'start_job'));
    if (!who.ok) return who;
    const cardId = who.value;
    const said = args[JOB_WORDS_ARG];
    const text = typeof said === 'string' ? normalizeNewlines(said).trim() : '';
    if (text === '') return refuse('give "words": what the user asked for, in the words they typed');
    if (text.length > JOB_TEXT_MAX) return refuse(`"words" is too long: the limit is ${JOB_TEXT_MAX.toLocaleString('en-US')} characters`);
    if (hasUnsafeControl(text)) return refuse('"words" contains control characters. Give it as plain text');
    const instruction = instructionOf(args[JOB_INSTRUCTION_ARG]);
    if (instruction === null) return refuse(WRONG_INSTRUCTION);
    try {
      const made = await this.standing(cardId);
      if (!made.ok) return made;
      // the reads took a moment: the card may be gone, or on another AI
      if (!this.isPm(cardId)) return refuse('this session is no PM any more');
      return this.guarded('start_job', callerId, () => {
        const beside = openJobs(this.recordOf(cardId));
        if (beside.length >= OPEN_JOBS_MAX) {
          return refuse(`${beside.length} jobs are open already, and a board holds no more. Add this to one of them with add_items`);
        }
        const job = this.begin(cardId, {
          text,
          ...(instruction ? { instruction } : {}),
          folder: this.deps.store.card(cardId)?.folder ?? '',
          startedAt: this.stamp(),
          ...made.value,
        });
        const settings = this.deps.store.settings();
        const now = this.recordOf(cardId);
        // the ones that were there have a number by now
        const others = openJobs(now).filter((j) => j.id !== job.id);
        return { ok: true, value: { text: jobOnBoard(job, others, settings, projectAtOnce(now, settings), this.ais, this.noRemote(cardId)) } };
      });
    } catch (err) {
      this.deps.log.error('start_job threw', { cardId, error: errorText(err) });
      return refuse('switchboard could not put the job on the board. Tell the user');
    }
  }

  /** `update_job`: what the user has said about one job since. */
  async updateJob(callerId: string, args: Record<string, unknown>): Promise<QueryResult<{ text: string }>> {
    const who = this.guarded('update_job', callerId, () => this.pmOf(callerId, 'update_job'));
    if (!who.ok) return who;
    const cardId = who.value;
    const found = this.jobNamed(cardId, args[JOB_ARG]);
    if (!found.ok) return found;
    const { id } = found.value;
    const given = args[JOB_INSTRUCTION_ARG] !== undefined && args[JOB_INSTRUCTION_ARG] !== null;
    const instruction = instructionOf(args[JOB_INSTRUCTION_ARG]);
    if (instruction === null) return refuse(WRONG_INSTRUCTION);
    const follow = args[JOB_FOLLOW_ARG] === true;
    if (!given && !follow) return refuse(`give at least one of: ${JOB_INSTRUCTION_ARG}, ${JOB_FOLLOW_ARG}`);
    try {
      const made = follow ? await this.standing(cardId) : undefined;
      if (made && !made.ok) return made;
      return this.guarded('update_job', callerId, () => {
        let changed = false;
        const job = this.change(cardId, id, (j) => {
          if (j.state === 'finished') return undefined;
          let next: Job = { ...j };
          if (given) {
            delete next.instruction;
            if (instruction) next.instruction = instruction;
          }
          if (made?.ok && !sameSettings(next, made.value)) {
            const at = withSettings(next, made.value);
            // the answer to this call has the settings in it, so nothing is left to be told
            next = settingsTold(at) ?? at;
            changed = true;
          }
          return next;
        });
        if (!job) return refuse('that job is over, so nothing about it is changed. Start a new one for new work');
        const name = jobName(job);
        const settings = this.deps.store.settings();
        const lines = [
          ...(given ? [instruction ? `The one-off instruction of ${name} is now: ${instruction}` : `The one-off instruction of ${name} is gone.`] : []),
          ...(follow
            ? changed
              ? [
                  `${name[0].toUpperCase()}${name.slice(1)} now follows Settings and the project's rules as they are. A worker session that ` +
                    'is running keeps what it was started with; the next one you start gets the change.\n\nThe settings for this job:\n' +
                    settingsBlock(settings, job, projectAtOnce(this.recordOf(cardId), settings), this.ais, this.noRemote(cardId)),
                ]
              : [`Nothing in Settings or in the project's rules is different from what ${name} goes by already. Its stages stay as they were when it began.`]
            : []),
        ];
        return { ok: true, value: { text: lines.join('\n') } };
      });
    } catch (err) {
      this.deps.log.error('update_job threw', { cardId, error: errorText(err) });
      return refuse('switchboard could not change the job');
    }
  }

  addItems(callerId: string, args: Record<string, unknown>): QueryResult<{ items: { id: string; title: string }[]; total: number; job?: string }> {
    return this.asPm(callerId, 'add_items', (r, jobs) => {
      const found = this.jobNamed(r.cardId, args[JOB_ARG]);
      if (!found.ok) return found;
      const job = found.value;
      const v = addItems(job, args[ITEMS_ARG], this.stamp(), jobs.filter((j) => j !== job));
      if (!v.ok) return v;
      const held = boardJob(r)?.paused;
      // a finished job that this opens again: what holds the others up holds it up too
      const back = job.state === 'finished';
      this.put(r, back && held ? pauseJob(v.job, held) : v.job);
      // it has no turn written down, and the caller is in one
      if (back) this.resume?.turnBegan(r.cardId);
      return {
        ok: true,
        value: {
          items: v.items.map((i) => ({ id: i.id, title: i.title })),
          total: v.job.items.length,
          ...(job.no !== undefined ? { job: jobName(job) } : {}),
        },
      };
    });
  }

  updateItem(callerId: string, args: Record<string, unknown>): QueryResult<JobItem> {
    return this.onItem(callerId, 'update_item', args, (r, job) => {
      const v = updateItem(job, args[ITEM_ARG], args, this.stamp());
      if (!v.ok) return v;
      this.put(r, v.job);
      this.ends.updated({ pmCard: r.cardId, jobId: job.id, itemId: v.item.id });
      return { ok: true, value: v.item };
    });
  }

  /**
   * `merge_item`: the item's branch into the one it belongs on, in this PM's own
   * checkout (issue 2413). The board does not change. Paused or stopped is no reason
   * to refuse: no session is started by it, and a plain `git merge` was not held up either.
   */
  async mergeItem(callerId: string, args: Record<string, unknown>): Promise<QueryResult<{ text: string }>> {
    const found = this.onItem(callerId, MERGE_ITEM_TOOL, args, (r, job): QueryResult<{ id: string; projectId: string; merge: ItemMerge; ended?: ItemEndingKind }> => {
      const item = itemIn(job, args[ITEM_ARG])!;
      const work = placeOfWork(item);
      if (!work) return refuse(noPlace(job, item));
      const asked = args[USER_ASKED_ARG] === true;
      const ended = item.ending?.kind;
      if (ended === 'cancelled' && !asked) return refuse(cancelledWords(item.id));
      const top = (folder: string): string => this.deps.checkout?.(folder)?.path ?? folder;
      const spelled = (folder: string): string => this.deps.spell?.(folder) ?? folder;
      const mine = this.deps.store.card(r.cardId)?.folder;
      const into = mine === undefined ? undefined : spelled(top(mine));
      const folder = spelled(top(work.folder));
      const projects = this.deps.projects();
      const project = projectOfPm(projects, r.cardId) ?? projectFor(projects, mine ?? '');
      if (into === undefined || !project) return refuse('switchboard does not know which project your folder belongs to. Tell the user');
      if (this.key(folder) === this.key(into)) {
        return refuse(`item "${item.id}" was worked on in your own folder and has no branch of its own, so there is nothing to merge`);
      }
      const prs = !asked && byPullRequest(effectivePolicy(this.deps.store.settings(), job));
      const merge = { folder, into, prs, ...(work.branch ? { branch: work.branch } : {}), ...(item.from?.own ? { own: item.from.own } : {}) };
      return { ok: true, value: { id: item.id, projectId: project.id, merge, ...(ended ? { ended } : {}) } };
    });
    if (!found.ok) return found;
    const { id, projectId, merge, ended } = found.value;
    try {
      const r = await this.deps.merge?.(projectId, merge);
      if (!r) return refuse('switchboard cannot merge here. Tell the user');
      this.deps.log.info('pm: an item was to be merged', { item: id, outcome: r.kind === 'refused' ? r.code : r.kind });
      return r.kind === 'merged' || r.kind === 'nothing'
        ? { ok: true, value: { text: mergedWords(id, r, merge.into, ended) } }
        : refuse(whyNot(id, r, merge, ended));
    } catch (err) {
      this.deps.log.error('merge_item threw', { sessionId: callerId, error: errorText(err) });
      return refuse('switchboard could not merge it. Look at "git status" in your folder, and tell the user');
    }
  }

  endItem(callerId: string, args: Record<string, unknown>): QueryResult<EndedItem> {
    return this.onItem(callerId, 'end_item', args, (r, job) => {
      const kind = args[ITEM_ENDING_ARG];
      const v = endItem(job, args[ITEM_ARG], kind, args[ITEM_REASON_ARG], this.stamp());
      if (!v.ok) return v;
      const soon = kind === 'failed' ? failedTooSoon(job, itemIn(job, v.item.id)!, (c) => this.deps.stateOf(c), (f) => this.holdsRetry(r.cardId, f)) : undefined;
      if (soon) return refuse(soon);
      const after = this.ends.first(v.job, v.item.ending!.kind);
      const item: JobItem = { ...v.item, ...(after ? { after } : {}) };
      this.put(r, { ...v.job, items: v.job.items.map((i) => (i.id === item.id ? item : i)) });
      const report = this.ends.ended({ pmCard: r.cardId, jobId: job.id, itemId: item.id });
      const open = v.job.items.filter((i) => !i.ending).length;
      const finished = v.job.state === 'finished';
      return {
        ok: true,
        value: {
          item,
          open,
          finished,
          ...(report ? { report } : {}),
          ...(finished && report !== 'later' ? { ask: this.ends.asks(r.cardId, v.job) } : {}),
          ...(after ? { after: after.rule } : {}),
        },
      };
    });
  }

  readJob(callerId: string, args: Record<string, unknown>): QueryResult<{ text: string }> {
    return this.guarded('read_job', callerId, () => {
      const who = this.pmOf(callerId, 'read_job');
      if (!who.ok) return who;
      const playbook = args[JOB_PLAYBOOK_ARG] === true;
      const text = this.boardWords(who.value, playbook);
      this.branches.told(who.value);
      // it knows how work reaches it from here on
      if (playbook) {
        this.caughtUp.add(who.value);
        this.readBoard(who.value);
      }
      return { ok: true, value: { text } };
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
            ? 'this is a PM and has no item of its own; move an item with update_item'
            : 'this session was not started by a PM, so it has no item to move. Carry on without this tool'
        );
      }
      const r = this.recordOf(starter);
      // by the record, not `isPm`: the job goes on while its PM session is on
      // another AI for a while, and the item must not stand still for it
      const job = currentJobs(r).find((j) => itemOfSession(j, cardId));
      const item = itemOfSession(job, cardId);
      if (!job || !item) {
        return refuse('this session is not working on an item of a running job, so there is no stage to set. Carry on without this tool');
      }
      // two sessions moving one item would write rounds that never happened (issue 2172)
      const purpose = sessionIn(job, cardId)?.purpose;
      if (item.sessions.filter((s) => s.purpose === purpose).at(-1)?.cardId !== cardId) {
        return refuse('another session has taken over from this one on the item, so this one no longer moves it. Carry on without this tool');
      }
      if (isWorkerOutcome(this.deps.stateOf(cardId))) {
        return refuse('you have reported, so the PM moves the item; if it sends you more work you can again');
      }
      const v = moveStage(job, item.id, args[ITEM_STAGE_ARG], this.stamp());
      if (!v.ok) return v;
      const moved = v.item.stage !== item.stage;
      const last = job.template.stages.at(-1);
      if (moved && v.item.stage === last) {
        return refuse(
          `"${last}" is the last stage, and an item gets there when the PM ends it. Carry on, and say in your report that ` +
            'your work is finished'
        );
      }
      if (moved) this.put(r, v.job);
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

  /** The caller's own card, when it is a PM. */
  private pmOf(callerId: string, tool: string): QueryResult<string> {
    const cardId = this.deps.cardIdFor(callerId);
    if (cardId && this.isPm(cardId)) return { ok: true, value: cardId };
    // the caller reads one sentence for both; which of the two it was is only here (issue 2302)
    this.deps.log.warn(`pm: ${tool} was refused, because ${cardId ? 'the card of that session is not a PM' : 'no card has that session'}`, {
      sessionId: callerId,
      ...(cardId ? { cardId } : {}),
    });
    return refuse(`this session is not a PM, and only a PM can use ${tool}. Carry on without it`);
  }

  /** Run a PM tool on the caller's own board, or say in a sentence why it cannot. */
  private asPm<T>(callerId: string, tool: string, run: (r: PmRecord, jobs: Job[]) => QueryResult<T>): QueryResult<T> {
    return this.guarded(tool, callerId, () => {
      const who = this.pmOf(callerId, tool);
      if (!who.ok) return who;
      const r = this.recordOf(who.value);
      const jobs = currentJobs(r);
      if (jobs.length > 0) return run(r, jobs);
      return refuse(r.past.at(-1)?.items.length === 0 ? STOPPED_EMPTY : 'the board is empty. Put the work on it first, with start_job');
    });
  }

  /** ...on the job that has the item it names. */
  private onItem<T>(callerId: string, tool: string, args: Record<string, unknown>, run: (r: PmRecord, job: Job) => QueryResult<T>): QueryResult<T> {
    return this.asPm(callerId, tool, (r, jobs) => {
      const job = jobWithItem(jobs, args[ITEM_ARG]);
      return job ? run(r, job) : refuse(noSuchItemOn(jobs, args[ITEM_ARG]));
    });
  }

  /** The job of this number. Left out: the one that is open, or the one on the board that has finished. */
  private jobNamed(cardId: string, no_: unknown): QueryResult<Job> {
    const jobs = currentJobs(this.recordOf(cardId));
    if (jobs.length === 0) return refuse('the board is empty. Put the work on it first, with start_job');
    const have = jobs.map((j) => jobName(j)).join(', ');
    if (no_ === undefined || no_ === null || no_ === '') {
      const open = jobs.filter((j) => j.state !== 'finished');
      const only = open.length > 0 ? open : jobs;
      return only.length === 1 ? { ok: true, value: only[0] } : refuse(`say which job, by its number in "${JOB_ARG}": ${have}`);
    }
    const n = Number(no_);
    const job = jobs.find((j) => j.no === n) ?? (jobs.length === 1 && jobs[0].no === undefined && n === 1 ? jobs[0] : undefined);
    return job ? { ok: true, value: job } : refuse(`there is no job ${typeof no_ === 'string' || typeof no_ === 'number' ? lineOf(String(no_), 20) : 'like that'} on the board. It has: ${have}`);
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
      for (const job of allJobs(r)) {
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
    const held = r && allJobs(r).find((j) => j.id === jobId);
    const next = held && f(held);
    if (!r || !next) return undefined;
    // a finished job's copy stays as it is on the disk while only such a step moves
    this.save(this.with(r, next), withoutSteps(held) === withoutSteps(next) ? undefined : next);
    return next;
  }

  /** Change a job on the board without telling the window or writing the readable copy: neither shows this. */
  private note(cardId: string, jobId: string, f: (job: Job) => Job | undefined): void {
    const r = this.deps.store.record(cardId);
    const held = currentJobs(r).find((j) => j.id === jobId);
    const next = held && f(held);
    if (r && next) this.deps.store.setRecord(this.with(r, next));
  }

  /** The record with this job in the place of the one that has its id. */
  private with(r: PmRecord, job: Job): PmRecord {
    const inPlace = (jobs: readonly Job[]): Job[] => jobs.map((j) => (j.id === job.id ? job : j));
    return { ...withJobs(r, inPlace(currentJobs(r))), past: inPlace(r.past) };
  }

  private put(r: PmRecord, job: Job): void {
    this.save(this.with(r, job), job);
  }

  /** `changed`: the job whose readable copy is written again. */
  private save(record: PmRecord, changed?: Job): void {
    this.deps.store.setRecord(record);
    this.push(record.cardId);
    this.waitsMoved(record.cardId);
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

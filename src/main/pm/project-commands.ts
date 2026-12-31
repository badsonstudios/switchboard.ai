// A project's finish command and wrap-up command, run (issue 2145). The two
// moments they run at, and what follows, are `job-ends.ts`'s (`job-hooks.ts`
// has the promise); this is what happens in between.
//
// HOW A RUN KNOWS IT IS OVER. The command is the whole message, sent under an
// id of our own, and the engine names that id when the turn that took it ends
// (`prompt-over`). Never "the next turn that ends": a session can have a turn of
// its own in between.
//
// AN ENDED TURN DOES NOT SAY THE COMMAND DID ITS JOB. Claude says "success" when
// the turn ended by itself, also when the AI wrote "I could not merge this". So
// a finish command's session is asked, once, in a second message, and answers
// with the tool `command_result`. That is the AI's word, and nothing here checks
// it further. What the app itself knows is that the command exists, that its own
// turn ended, and that it ended without an error. No answer is "not sure", and
// not sure is Needs you: the next step closes sessions and deletes a worktree.
//
// A wrap-up command is not asked about. It runs in the PM session, which saw it
// and writes the report next.
//
// TRANSPORT-FREE like its neighbours: sessions and the window arrive as functions.
import crypto from 'crypto';
import { errorText } from '../../shared/error-text';
import { FINISH_STOPPED, commandIdOf, lineOf, workerOf } from '../../shared/pm';
import { ITEM_SLOT, commandName, fillCommand } from '../../shared/pm-rules';
import { onlyOnClaude } from '../../shared/started-sessions';
import {
  COMMAND_OUTCOMES,
  COMMAND_OUTCOME_ARG,
  COMMAND_REASON_ARG,
  COMMAND_RESULT_TOOL,
  COMMAND_RESULT_TOOL_FULL,
  ITEM_REASON_MAX,
} from '../../shared/pm-tools';
import type { SessionStatus } from '../../shared/sessions';
import type { Logger } from '../log/logger';
import type { EngineEvent } from '../sessions/engine-events';
import type { QueryResult } from '../sessions/queries';
import type { HookResult, PmHooks } from './job-hooks';

/**
 * How long each step may take: the session getting quiet, the command, the
 * answer. The clock stands still while the session is asking the user something.
 */
export const COMMAND_LIMIT_MS = 30 * 60_000;

export interface ProjectCommandsDeps {
  /** the card's session, when its process is running */
  live(cardId: string): { liveId: string; status: SessionStatus } | null;
  /** the card's session is opened again when it is a finished one that sleeps (issue 2377) */
  wake?(cardId: string): Promise<void>;
  /** the user was the last to write to this worker session */
  userIsIn(cardId: string): boolean;
  /** the card is on another AI, which has none of Claude's commands (issue 2344) */
  otherAi?(cardId: string): boolean;
  /** something is in its message box and was not sent; null = the window did not say */
  unsentIn(cardId: string): Promise<boolean | null>;
  /** its start command does not exist, so it was opened and given nothing to do */
  gotNoTask(cardId: string): boolean;
  /** a question or an approval of this session is waiting for the user right now */
  isHeld(liveId: string): boolean;
  /** null = the session would not say */
  hasCommand(liveId: string, name: string): Promise<boolean | null>;
  /** `promptId` comes back on this prompt's `prompt-over` */
  submit(liveId: string, text: string, promptId: string): boolean;
  log: Logger;
  limitMs?: number;
}

type Kind = 'finish' | 'wrap-up';
/** Why a run stopped, as the rest of a sentence. */
class Stopped extends Error {}

interface Run {
  cardId: string;
  jobId: string;
  /** settles once it is over, whatever became of it */
  finished: Promise<void>;
  liveId: string;
  /** the prompt whose turn is being waited for; there once the command has gone in */
  promptId?: string;
  over?: 'ended' | 'failed';
  /** it has been asked how the command went */
  asked?: true;
  answer?: { done: true } | { done: false; reason: string };
  /** its process is gone, or a newer run took its place */
  gone?: true;
  look?: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

const QUIET: ReadonlySet<SessionStatus> = new Set<SessionStatus>(['idle', 'done']);

const refuse = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

export class ProjectCommands implements PmHooks {
  /** by card: a session runs one command at a time */
  private readonly runs = new Map<string, Run>();
  private stopped = false;

  constructor(private readonly deps: ProjectCommandsDeps) {}

  /**
   * It runs in the newest session that was started to WORK on the item, whether
   * or not that one had a start command: it is in the right folder and knows
   * what was done. Never in a reviewer's. An item no session worked on has
   * nothing to finish.
   */
  finishItem({ job, item }: Parameters<NonNullable<PmHooks['finishItem']>>[0]): Promise<HookResult> | undefined {
    if (job.finish === undefined) return undefined;
    const worker = workerOf({ ...item, sessions: item.sessions.filter((s) => !this.deps.gotNoTask(s.cardId)) });
    if (!worker) return undefined;
    const command = fillCommand(job.finish, commandIdOf(item));
    const where = `the session "${worker.name}"`;
    if (!command) return Promise.resolve(this.unusable('finish', job.finish));
    if (this.deps.otherAi?.(worker.cardId)) {
      return Promise.resolve({
        ok: false,
        needsYou:
          `The finish command was not run in ${where}, which is on another AI. ${onlyOnClaude(commandName(command))} ` +
          `Next: if it has to run, move that session to Claude Code with its AI chip and send it ${short(command)}. ` +
          'Then, or if you can do without it, tell the PM to go on: it closes what this item left.',
      });
    }
    return this.run('finish', worker.cardId, job.id, command, where, async (run) => {
      if (this.deps.userIsIn(run.cardId)) {
        throw new Stopped('you wrote to it while the command was running, so Switchboard did not ask it how that went');
      }
      // typing there is being in it too
      if ((await this.unsent(run)) !== false) {
        throw new Stopped('there may be something in its message box that was not sent, so Switchboard did not ask it how that went');
      }
      run.asked = true;
      await this.turn(run, howDidItGo(command, item.id), 'it could not be asked whether the command worked');
      if (!run.answer) throw new Stopped('it did not say whether the command worked');
      return run.answer.done ? { ok: true } : { ok: false, needsYou: `${FINISH_STOPPED}${run.answer.reason}` };
    });
  }

  wrapUpJob({ pmCard, job, wanted }: Parameters<NonNullable<PmHooks['wrapUpJob']>>[0]): Promise<HookResult> | undefined {
    if (job.wrapUp === undefined) return undefined;
    // there is no item any more for the slot to stand for
    const command = job.wrapUp.includes(ITEM_SLOT) ? null : fillCommand(job.wrapUp, '');
    if (!command) return Promise.resolve(this.unusable('wrap-up', job.wrapUp));
    if (this.deps.otherAi?.(pmCard)) {
      return Promise.resolve({
        ok: false,
        needsYou: `The wrap-up command ${short(command)} was not run in the PM's session, because this PM is on another AI. ${onlyOnClaude(commandName(command))}`,
      });
    }
    return this.run(
      'wrap-up',
      pmCard,
      job.id,
      command,
      "the PM's session",
      () =>
        Promise.resolve({
          ok: true,
          note: `The project's wrap-up command, ${short(command)}, has just run in this session. If it did not get everything done, say so in the report`,
        }),
      wanted
    );
  }

  /** `command_result`: a session says how the command went it was just asked about. */
  commandResult(callerId: string, args: Record<string, unknown>): QueryResult<{ done: boolean }> {
    const run = [...this.runs.values()].find((r) => r.liveId === callerId);
    if (!run?.asked) {
      return refuse('switchboard did not ask this session how a command went. Carry on without this tool');
    }
    // a second thought counts, and one that cannot be read is a second thought
    // too: only the last word, read, may be what lets things be closed
    delete run.answer;
    const outcome = COMMAND_OUTCOMES.find((o) => o === args[COMMAND_OUTCOME_ARG]);
    if (!outcome) return refuse(`the outcome must be one of: ${COMMAND_OUTCOMES.join(', ')}`);
    const said = args[COMMAND_REASON_ARG];
    const reason = typeof said === 'string' ? lineOf(said, ITEM_REASON_MAX - FINISH_STOPPED.length) : '';
    if (outcome === 'needs_user' && reason === '') {
      return refuse('say in "reason", in one plain sentence, what the user has to know or do');
    }
    // nothing is closed before this turn is over
    run.answer = outcome === 'done' ? { done: true } : { done: false, reason };
    return { ok: true, value: { done: outcome === 'done' } };
  }

  // ── what the sessions do ──────────────────────────────────────────────────

  ingest(liveId: string, ev: EngineEvent): void {
    if (this.runs.size === 0 || (ev.type !== 'prompt-over' && ev.type !== 'turn-end' && ev.type !== 'permission-request')) return;
    for (const run of this.runs.values()) {
      if (run.liveId !== liveId) continue;
      // the status said so a moment ago, and only now is the request held
      if (ev.type === 'permission-request') run.look?.();
      if (!run.promptId || run.over) continue;
      if (ev.type === 'prompt-over' && ev.ids.includes(run.promptId)) run.over = ev.failed ? 'failed' : 'ended';
      // It was quiet when ours was sent, so a turn that fails now without a word
      // about whose it was is ours as far as anybody can tell.
      else if (ev.type === 'turn-end' && ev.failed) run.over = 'failed';
      else continue;
      run.look?.();
    }
  }

  /** A session's status moved, or (`gone`) its process ended. */
  moved(liveId: string, gone = false): void {
    for (const run of this.runs.values()) {
      if (run.liveId !== liveId) continue;
      if (gone) run.gone = true;
      run.look?.();
    }
  }

  /** The app is quitting: what runs is cut off, and `JobEnds.recover` says so next time. */
  stop(): void {
    this.stopped = true;
    for (const run of this.runs.values()) clearTimeout(run.timer);
  }

  // ── one run ───────────────────────────────────────────────────────────────

  /** Never rejects. */
  private async run(
    kind: Kind,
    cardId: string,
    jobId: string,
    command: string,
    where: string,
    after: (run: Run) => Promise<HookResult>,
    wanted: () => boolean = () => true
  ): Promise<HookResult> {
    const say = (ran: boolean, why: string): HookResult => ({
      ok: false,
      needsYou: ran
        ? `The ${kind} command ${short(command)} ran in ${where}, but ${why}`
        : `The ${kind} command ${short(command)} was not run in ${where}: ${why}`,
    });
    // Another job's command in this same session (two jobs of one PM that finish
    // together) runs to its end first. The same job's own older one is out of date.
    for (let other = this.runs.get(cardId); other && other.jobId !== jobId; other = this.runs.get(cardId)) await other.finished;
    if (!this.deps.live(cardId)) await this.deps.wake?.(cardId);
    const live = this.deps.live(cardId);
    if (!live) return say(false, 'it is not running');
    const older = this.runs.get(cardId);
    if (older) {
      older.gone = true;
      older.look?.();
    }
    let settle = (): void => {};
    const finished = new Promise<void>((resolve) => (settle = resolve));
    const run: Run = { cardId, jobId, finished, liveId: live.liveId };
    this.runs.set(cardId, run);
    try {
      await this.ready(run, kind, commandName(command), wanted);
      await this.turn(run, command, 'it did not take the command');
      return await after(run);
    } catch (err) {
      if (!(err instanceof Stopped)) this.deps.log.error('pm: running a project command threw', { kind, cardId, error: errorText(err) });
      return say(run.promptId !== undefined, err instanceof Stopped ? err.message : 'something went wrong in Switchboard');
    } finally {
      clearTimeout(run.timer);
      if (this.runs.get(cardId) === run) this.runs.delete(cardId);
      settle();
    }
  }

  /** Wait until the command can be sent, or say why it cannot. */
  private async ready(run: Run, kind: Kind, name: string, wanted: () => boolean): Promise<void> {
    const mayRun = (): void => {
      // opened again, or another job began, while this waited: the next finish has its own run
      if (!wanted()) throw new Stopped('the job went on');
      if (kind === 'finish' && this.deps.userIsIn(run.cardId)) throw new Stopped('you are in that session, and it has not reported since');
    };
    const quiet = (): boolean => QUIET.has(this.deps.live(run.cardId)?.status ?? 'crashed');
    for (;;) {
      await this.until(run, quiet, 'it was busy, or waiting for you, for too long');
      mayRun();
      const [has, unsent] = await Promise.all([
        this.deps.hasCommand(run.liveId, name).catch(() => null),
        // the user's words stay where they are; it is a worker session that is about to be closed
        kind === 'finish' ? this.unsent(run) : false,
      ]);
      if (has === false) throw new Stopped(`Claude has no command /${name} there. Its file may not be committed`);
      // an unknown command goes to the AI as an ordinary message, which it then
      // makes something of, and may well call done
      if (has === null) throw new Stopped(`Switchboard could not see whether Claude has the command /${name} there`);
      if (unsent === true) throw new Stopped('something is in its message box and was not sent');
      if (unsent === null) throw new Stopped('Switchboard could not see whether something is in its message box');
      mayRun();
      // asked again in the same breath as the sending
      if (quiet() && !run.gone) return;
    }
  }

  /** Send one message and wait for the end of ITS turn. */
  private async turn(run: Run, text: string, notTaken: string): Promise<void> {
    const promptId = crypto.randomUUID();
    if (!this.deps.submit(run.liveId, text, promptId)) throw new Stopped(notTaken);
    run.promptId = promptId;
    delete run.over;
    await this.until(run, () => run.over !== undefined, `it was not finished after ${Math.round(this.limit() / 60_000)} minutes`);
    // also after an answer: the user who presses Stop then has seen something that is wrong with it
    if (run.over === 'failed') throw new Stopped('it was stopped, or ended with an error');
  }

  private unsent(run: Run): Promise<boolean | null> {
    return this.deps.unsentIn(run.cardId).catch(() => null);
  }

  private until(run: Run, done: () => boolean, tooLong: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const end = (stopped?: Stopped): void => {
        clearTimeout(run.timer);
        delete run.timer;
        delete run.look;
        if (stopped) reject(stopped);
        else resolve();
      };
      run.look = () => {
        // quitting: nobody is waiting for the answer any more
        if (this.stopped) return;
        const now = this.deps.live(run.cardId);
        if (run.gone || now?.liveId !== run.liveId) return end(new Stopped('it was closed or restarted'));
        if (done()) return end();
        // Not by its status: that says "needs input" also for steps auto mode
        // refused, where nothing is there to answer and nothing would end the wait.
        if (this.deps.isHeld(run.liveId)) {
          clearTimeout(run.timer);
          delete run.timer;
        } else if (!run.timer) {
          run.timer = setTimeout(() => end(new Stopped(tooLong)), this.limit());
          run.timer.unref?.();
        }
      };
      run.look();
    });
  }

  private unusable(kind: Kind, command: string): HookResult {
    return {
      ok: false,
      needsYou: `The ${kind} command was not run: ${command === '' ? 'it cannot be read any more' : `${short(command)} cannot be used here`}`,
    };
  }

  private limit(): number {
    return this.deps.limitMs ?? COMMAND_LIMIT_MS;
  }
}

const short = (command: string): string => lineOf(command, 160);

/** The second message, after a finish command. */
export function howDidItGo(command: string, itemId: string): string {
  return (
    `[switchboard: "${short(command)}", which you have just run, is this project's finish command for item "${itemId}". ` +
    `Switchboard waits for your answer before it closes anything. Call ${COMMAND_RESULT_TOOL} (its full name is ` +
    `${COMMAND_RESULT_TOOL_FULL}) now. Pass ${COMMAND_OUTCOME_ARG} "done" when everything the command asks for is done. Pass ` +
    `"needs_user" when any of it failed, was left out or waits for the user, or when you are not sure, and say why in ` +
    `${COMMAND_REASON_ARG}, in one plain sentence for the user. If something you started for it is still running, wait for that ` +
    'first, in this same turn. This is not a report: do not call report_to_pm again, do not run the command again, ' +
    'and do nothing else.]'
  );
}

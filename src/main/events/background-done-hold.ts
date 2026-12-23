// A finished turn with a BACKGROUND job still running is not announced as
// finished (#1764).
//
// Issue 1752 made the window say "background", not "waiting for you", for a
// session whose turn is over while something it started is still running (the
// CLI's `background_tasks_changed` list, kept by `StreamBackground`). The
// window's own counts followed. The NOTIFIER did not: it is fed the Events
// feed's `done` row, which a turn's end files whatever is still running, so the
// beep, the taskbar flash and every rule (pop-up, per-session sound, voice,
// phone, webhook, "Notify when done") went off for a job that was nowhere near
// done. This sits between the feed and the notifier and holds that one row back.
// (The window's own jump to the card is held by `lib/ladder`'s `inBackground`.)
//
// ── WHERE THE ANNOUNCEMENT COMES FROM INSTEAD ──────────────────────────────
//
// The CLI's own wake turn. Measured in #1752's probe
// (`spike/findings/1752-background-tasks.md`, CLI 2.1.337): when a backgrounded
// `Bash` or a `Monitor` ends, the list empties and a new turn starts 40-90 ms
// later (`system:init`; 88 ms for the Bash, 40 ms for the Monitor), the model
// reads what the job left and replies, and that turn's end is an ordinary
// `done`, announced the ordinary way. So a held row is OWED until:
//
//  - the session's status moves: a turn is running (or a request is up, or it
//    crashed), and what that ends in is what gets announced; or
//  - a turn ends with the status unmoved and nothing listed: a wake turn that
//    produced no output (an early error), whose end files no new row. The held
//    row is RELEASED then.
//
// ── THE ONE TIMER, AND WHY IT IS THE ONLY ROUTE ────────────────────────────
//
// Not every job's end wakes the session. The binary queues some task endings
// as `passive` notifications that start no turn (read from the binary, not
// measured), and nothing on the stream says which kind this one was: the list
// just empties. A session whose list emptied and that then says NOTHING has
// really finished, and its held row would otherwise never be announced.
// Silence is only observable over time, so after the list empties a held
// session gets `settleMs` of quiet before its row is released after all.
//
// What keeps that from announcing twice: ANY engine traffic from the session
// (but for `BOOKKEEPING`) stops the window for good (the row stays owed to the two rules above), and
// traffic during a turn that has not ended yet means no window opens at all.
// The wake turn's `system:init` is its first frame, well before the model's
// reply, so a slow reply cannot outlast the window; and when the window runs
// out, the release waits one more pass of the event loop so that a frame
// already waiting on the pipe (a main process that stalled) is read first.
// The list-empties-then-init order is measured for `local_bash` only; a
// backgrounded subagent's end was not (see the findings note), and "traffic
// before the list empties" is what covers it if it differs.
//
// ── A RELEASE IS A FRESH ROW ───────────────────────────────────────────────
//
// Released rows are filed again through the feed under a new id
// (`EventFeed.refileDone`), not handed to the notifier on the side. That one
// row then reaches the notifier through `offer` AND the window as an event it
// has not seen, so the announcement and the jump to the card stay one decision.
// Only a row that is still `done` is refiled: one the user has looked at
// (`ready`), dismissed, or closed with its session is not called out again.
//
// ── THE ISSUE-1359 ORDER ───────────────────────────────────────────────────
//
// The status can reach `done` from the background list ITSELF ("helpers-done":
// the list emptied with no main turn running). The manager applies that status
// before `StreamBackground` has read the same event, so `offer` sees the old
// list and holds. A held row is therefore re-checked once the current frame is
// through (a microtask); if nothing is listed by then, it is released at once.
//
// FAIL-OPEN where it counts: a probe that throws in `offer` lets the row go out
// as it always did. Anywhere else a throwing probe (they are map lookups) costs
// this one announcement and is logged.
import type { SessionStatus } from '../../shared/sessions';
import { errorText } from '../../shared/error-text';
import type { Logger } from '../log/logger';
import type { EngineEvent } from '../sessions/engine-events';
import type { FeedEvent } from './feed';

/**
 * How long a held session must stay silent after its background list empties
 * before its `done` is released anyway. The measured gap to the wake turn's
 * first frame is 40-90 ms; this is generous on purpose, because the cost of
 * waiting is a late beep in a rare case.
 */
export const BACKGROUND_SETTLE_MS = 3000;

/**
 * Events that are bookkeeping, not the session talking. Read as talk they would
 * "stir" a session that is quiet: its fallback would never run, and its wake
 * turn would not be recognised as one.
 *
 *  * `background-work`: the list itself; `backgroundChanged` has it.
 *  * `worker` (#1776): about a subagent, sent beside the very frames that end a
 *    background job, before the job's end is even offered.
 *  * `prompt-over` (issue 2145): whose turn it was that ended, sent right AFTER
 *    that turn's `turn-end`.
 *  * `prompt-suggestion` (#1635): a guess at the next prompt, about a second after
 *    the turn's end.
 *  * `remote-control` (#1782): the phone link going up or down, at any moment.
 */
const BOOKKEEPING: ReadonlySet<string> = new Set<EngineEvent['type']>([
  'background-work',
  'worker',
  'prompt-over',
  'prompt-suggestion',
  'remote-control',
]);

export interface BackgroundDoneHoldDeps {
  /** Is something listed in this session's background right now? (`StreamBackground`) */
  inBackground(sessionId: string): boolean;
  /** The session's engine status now; undefined for a session that is gone. */
  statusOf(sessionId: string): SessionStatus | undefined;
  /**
   * File this session's `done` row again under a new id (`EventFeed.refileDone`),
   * which sends it back through `offer` to the notifier and to the window.
   * False when the feed has no `done` row for it any more.
   */
  refile(sessionId: string): boolean;
  log?: Logger;
  settleMs?: number;
}

export class BackgroundDoneHold {
  /** sessions whose `done` was held and has not been announced or overtaken */
  private readonly owed = new Set<string>();
  /** owed sessions with a turn under way (traffic since its last end) */
  private readonly stirred = new Set<string>();
  /** owed sessions whose list has emptied: the quiet window is running */
  private readonly settling = new Map<string, ReturnType<typeof setTimeout>>();
  /** sessions whose process is gone (live ids are never reused) */
  private readonly ended = new Set<string>();
  private readonly settleMs: number;
  private disposed = false;

  constructor(private readonly deps: BackgroundDoneHoldDeps) {
    this.settleMs = deps.settleMs ?? BACKGROUND_SETTLE_MS;
  }

  /**
   * A feed event is about to be announced. True means "held: do not announce
   * it". Only a `done` for a session with something in the background is held;
   * every other event, and a `done` with nothing listed, goes through.
   */
  offer(e: FeedEvent): boolean {
    if (e.kind !== 'done') return false;
    const id = e.sessionId;
    // a `done` settles whatever this session was owed: it goes out now, or it
    // is the one owed from here on
    this.drop(id);
    let held = false;
    try {
      held = !this.disposed && !this.ended.has(id) && this.deps.inBackground(id);
    } catch (err) {
      this.deps.log?.warn('background hold could not ask; announcing as usual', { sessionId: id, error: errorText(err) });
    }
    if (!held) return false;
    this.owed.add(id);
    this.deps.log?.info('finished turn held: a background job is still running', { sessionId: id });
    // the issue-1359 order: was the list we read already out of date?
    queueMicrotask(() => this.recheck(id));
    return true;
  }

  /**
   * The session's status moved. Anything but `done` means a turn is running,
   * a request is up, or it ended: that is what gets announced now, so the
   * held row is not owed any more. (A move TO `done` arrives as `offer`.)
   */
  statusChanged(sessionId: string, to: SessionStatus): void {
    if (to === 'done') return;
    this.drop(sessionId);
  }

  /** The session's background list changed; `running` is how many are listed. */
  backgroundChanged(sessionId: string, running: number): void {
    if (running > 0) {
      // something new was started: still in the background, still owed
      this.cancelSettle(sessionId);
      return;
    }
    if (
      this.disposed ||
      !this.owed.has(sessionId) ||
      this.stirred.has(sessionId) ||
      this.settling.has(sessionId) ||
      this.ended.has(sessionId)
    ) {
      return;
    }
    let status: SessionStatus | undefined;
    try {
      status = this.deps.statusOf(sessionId);
    } catch (err) {
      this.deps.log?.warn('background hold could not read the status', { sessionId, error: errorText(err) });
      return;
    }
    if (status !== 'done') return;
    this.settling.set(
      sessionId,
      setTimeout(() => this.settled(sessionId), this.settleMs)
    );
  }

  /**
   * Any engine event for this session. The background list is
   * `backgroundChanged`'s. A turn's end with the status unmoved and nothing
   * listed releases the held row; anything else means a turn is under way, and
   * its own end will settle the row.
   */
  engineEvent(sessionId: string, ev: { type: string }): void {
    if (BOOKKEEPING.has(ev.type) || !this.owed.has(sessionId)) return;
    if (ev.type === 'turn-end') {
      this.turnEnded(sessionId);
      return;
    }
    if (this.cancelSettle(sessionId)) {
      // the e2e's proof that a wake turn stopped the fallback
      this.deps.log?.info('background job ended and the session is talking: no quiet-window release', { sessionId });
    }
    this.stirred.add(sessionId);
  }

  /** The session's process is gone, or the session was closed. */
  forget(sessionId: string): void {
    this.ended.add(sessionId);
    this.drop(sessionId);
  }

  /** App shutdown: no timer outlives it, and none starts after it. */
  dispose(): void {
    this.disposed = true;
    for (const h of this.settling.values()) clearTimeout(h);
    this.settling.clear();
    this.owed.clear();
    this.stirred.clear();
  }

  /** Right after `offer` held a row: release it if the list was stale. */
  private recheck(sessionId: string): void {
    if (!this.owed.has(sessionId) || this.disposed || this.ended.has(sessionId)) return;
    try {
      if (this.deps.inBackground(sessionId) || this.deps.statusOf(sessionId) !== 'done') return;
    } catch (err) {
      this.deps.log?.warn('background hold could not re-check', { sessionId, error: errorText(err) });
      return;
    }
    this.release(sessionId, 'the background list was already empty: releasing the finished turn');
  }

  /**
   * A turn ended while the row is still owed. If the status is still `done`
   * and nothing is listed, that turn moved nothing (no output, so no new row)
   * and the held row is what there is to announce. Still listed: the turn
   * that just ended is the one that was held, or a tick while the job runs;
   * either way it is over, so the session is quiet again.
   */
  private turnEnded(sessionId: string): void {
    try {
      if (this.deps.inBackground(sessionId) || this.deps.statusOf(sessionId) !== 'done') {
        this.stirred.delete(sessionId);
        return;
      }
    } catch (err) {
      this.deps.log?.warn('background hold could not ask at a turn end', { sessionId, error: errorText(err) });
      return;
    }
    this.release(sessionId, 'a turn ended without moving the status: releasing the finished turn');
  }

  private settled(sessionId: string): void {
    this.settling.delete(sessionId);
    // one more turn of the event loop: a timer set from inside a timer runs on
    // the NEXT pass, after the I/O poll, so a frame already waiting on the pipe
    // (a main process that stalled past the window) is read before this decides
    setTimeout(() => {
      if (!this.owed.has(sessionId) || this.stirred.has(sessionId) || this.ended.has(sessionId) || this.disposed) {
        return;
      }
      try {
        if (this.deps.statusOf(sessionId) !== 'done' || this.deps.inBackground(sessionId)) return;
      } catch (err) {
        this.deps.log?.warn('background hold could not ask after the quiet window', { sessionId, error: errorText(err) });
        return;
      }
      this.release(sessionId, 'background job ended and no turn followed: releasing the finished turn');
    }, 0);
  }

  /** File the held row again, once, if the feed still has it as `done`. */
  private release(sessionId: string, why: string): void {
    this.drop(sessionId);
    let refiled = false;
    try {
      this.deps.log?.info(why, { sessionId });
      refiled = this.deps.refile(sessionId);
    } catch (err) {
      this.deps.log?.warn('background hold could not refile the row', { sessionId, error: errorText(err) });
      return;
    }
    if (!refiled) this.deps.log?.info('the finished turn was already seen; nothing to announce', { sessionId });
  }

  private drop(sessionId: string): void {
    this.cancelSettle(sessionId);
    this.owed.delete(sessionId);
    this.stirred.delete(sessionId);
  }

  /** True when a quiet window was running. */
  private cancelSettle(sessionId: string): boolean {
    const h = this.settling.get(sessionId);
    if (h === undefined) return false;
    clearTimeout(h);
    this.settling.delete(sessionId);
    return true;
  }
}

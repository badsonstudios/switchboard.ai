// "Continue when it resets" (issue 1607): ONE scheduled prompt per session,
// sent when the plan's usage limit resets, only because the user asked for it
// on that session.
//
// Dan's words, which are the whole spec: "build it, per session and opt-in
// only. 'Continue when it resets' sends my own prompt at the reset time; I can
// cancel it; no setting turns it on for all."
//
// ── WHAT IT WILL AND WILL NOT DO ───────────────────────────────────────────
//
// * It sends only the USER'S OWN words, typed on the card, through
//   `SessionManager.submitPrompt`, the call the composer's Enter ends in. It
//   skips what only a person at the keyboard means (`sessions:submitPrompt`
//   marking the session watched, the provisional label): nobody is there when
//   it fires. It never writes text of its own into a session.
// * It schedules only while the session's last report says the limit is
//   reached and the reset is still ahead (`limitReachedUntil`). No report, or a
//   report it cannot read, means no schedule: the card offers nothing (P6).
// * AT FIRE TIME IT RE-CHECKS. If any session has since said the limit is
//   reached until a LATER reset (the limit is the account's), it waits for
//   that one instead of sending. What the CLI last said is the only re-check
//   that costs nothing; `get_usage` is experimental and left for the plan
//   meter (E26, issue 1510).
// * IT NEVER GOES AROUND THE HOLD PATH (issue 1634). A message to an exited
//   session is held on its card and only the user's Enter sends it. So a
//   pending continue ENDS the moment its session exits, crashes or is closed,
//   and at fire time a session that will not take the prompt is not retried,
//   held or queued: the continue just ends, and the card says so.
// * Any prompt sent to the session first (the user's, a sibling's, a command)
//   cancels it: the session is no longer waiting for this nudge.
// * In memory only: an app quit cancels it, and nothing fires after a relaunch.
//
// ── SCHEDULING ─────────────────────────────────────────────────────────────
//
// One timer per session, re-armed at most a minute at a time and checked
// against the wall clock, so a laptop that slept through the reset sends on
// wake rather than a sleep-length late. E41's scheduled runs (issue 1541) are
// not built; when they are, this is one kind of scheduled prompt and can move
// onto their machinery: its state is the `PendingContinue` record and nothing
// else.
//
// TRANSPORT-FREE like `delivery.ts`: no Electron, no IPC. The manager, the
// store and the Feed arrive as functions, so every branch is unit-testable.
import { errorText } from '../../shared/error-text';
import {
  CONTINUE_MARGIN_MS,
  CONTINUE_TEXT_MAX,
  limitReachedUntil,
  type ContinueChange,
  type ContinueEnd,
  type PendingContinue,
} from '../../shared/plan-limit';
import type { Logger } from '../log/logger';
import type { StreamPlanLimit } from './stream-plan-limit';

/** The longest single wait; the wall clock is re-read after each. */
export const CONTINUE_TICK_MAX_MS = 60_000;

export interface ContinueAtResetDeps {
  limits: Pick<StreamPlanLimit, 'reportFor' | 'reachedUntilAnywhere'>;
  /** The session is running and can take a typed prompt right now. */
  isLive(sessionId: string): boolean;
  /** `SessionManager.submitPrompt`: false when the prompt did not go. */
  submit(sessionId: string, text: string): boolean;
  /** Place the Feed's "sent your scheduled message" line. Called only after a send. */
  record(sessionId: string, at: number): void;
  now?: () => number;
  log?: Logger;
}

export type ScheduleRefusal = 'empty' | 'too-long' | 'not-live' | 'no-limit';
export type ScheduleResult = { ok: true; pending: PendingContinue } | { ok: false; reason: ScheduleRefusal };

interface Entry {
  pending: PendingContinue;
  timer: ReturnType<typeof setTimeout> | null;
}

export class ContinueAtReset {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<(c: ContinueChange) => void>();
  private readonly now: () => number;

  constructor(private readonly deps: ContinueAtResetDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** Told whenever a session's pending continue starts, moves or ends. */
  onChange(fn: (c: ContinueChange) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /**
   * Schedule (or replace) this session's continue. The user's text goes
   * exactly as typed; only a blank one is refused.
   */
  schedule(sessionId: string, text: string): ScheduleResult {
    if (typeof text !== 'string' || !text.trim()) return this.refuse(sessionId, 'empty');
    if (text.length > CONTINUE_TEXT_MAX) return this.refuse(sessionId, 'too-long');
    if (!this.deps.isLive(sessionId)) return this.refuse(sessionId, 'not-live');
    const now = this.now();
    const own = limitReachedUntil(this.deps.limits.reportFor(sessionId), now);
    if (own === null) return this.refuse(sessionId, 'no-limit');
    // another session may already know of a later reset: say the honest time from the start
    const resetsAt = Math.max(own, this.deps.limits.reachedUntilAnywhere(now) ?? own);
    this.clearTimer(sessionId);
    const pending: PendingContinue = { sessionId, text, resetsAt, fireAt: resetsAt + CONTINUE_MARGIN_MS };
    this.entries.set(sessionId, { pending, timer: null });
    this.deps.log?.info('continue at reset scheduled', {
      sessionId,
      resetsAt: new Date(resetsAt).toISOString(),
      length: text.length,
    });
    this.emit({ sessionId, pending: { ...pending } });
    this.arm(sessionId);
    return { ok: true, pending: { ...pending } };
  }

  /** The user's Cancel. True when there was one to cancel. */
  cancel(sessionId: string): boolean {
    return this.end(sessionId, 'cancelled');
  }

  /** A prompt went into the session: whatever it was, this one is no longer wanted. */
  promptSent(sessionId: string): void {
    this.end(sessionId, 'prompt-sent');
  }

  /** The session exited, crashed or was closed. Never held, never sent later. */
  sessionEnded(sessionId: string): void {
    this.end(sessionId, 'session-ended');
  }

  pendingFor(sessionId: string): PendingContinue | null {
    const e = this.entries.get(sessionId);
    return e ? { ...e.pending } : null;
  }

  /** App shutdown: every timer stops; nothing is sent. */
  dispose(): void {
    for (const id of [...this.entries.keys()]) this.clearTimer(id);
    this.entries.clear();
  }

  private refuse(sessionId: string, reason: ScheduleRefusal): ScheduleResult {
    this.deps.log?.warn('continue at reset refused', { sessionId, reason });
    return { ok: false, reason };
  }

  private arm(sessionId: string): void {
    const e = this.entries.get(sessionId);
    if (!e) return;
    const wait = Math.max(0, Math.min(e.pending.fireAt - this.now(), CONTINUE_TICK_MAX_MS));
    const timer = setTimeout(() => this.tick(sessionId), wait);
    (timer as { unref?: () => void }).unref?.();
    e.timer = timer;
  }

  private tick(sessionId: string): void {
    const e = this.entries.get(sessionId);
    if (!e) return;
    e.timer = null;
    const now = this.now();
    if (now < e.pending.fireAt) return this.arm(sessionId);

    // THE RE-CHECK: has anything said the limit holds past this reset? A
    // `reached` report with NO reset time cannot hold it back (there is no time
    // to wait for); the worst case is one more refused turn, which the card
    // then reports again.
    const later = this.deps.limits.reachedUntilAnywhere(now);
    if (later !== null) {
      e.pending = { ...e.pending, resetsAt: later, fireAt: later + CONTINUE_MARGIN_MS };
      this.deps.log?.info('continue at reset waits for a later reset', {
        sessionId,
        resetsAt: new Date(later).toISOString(),
      });
      this.emit({ sessionId, pending: { ...e.pending } });
      return this.arm(sessionId);
    }

    if (!this.deps.isLive(sessionId)) return void this.end(sessionId, 'session-ended');

    // Out of the map BEFORE the send: the send is itself a prompt, and the
    // prompt-sent listener must find nothing left to cancel.
    this.entries.delete(sessionId);
    let sent = false;
    try {
      sent = this.deps.submit(sessionId, e.pending.text);
    } catch (err) {
      this.deps.log?.error('continue at reset: the send threw', { sessionId, error: errorText(err) });
    }
    if (!sent) {
      this.deps.log?.warn('continue at reset: the session did not take the prompt', { sessionId });
      this.emit({ sessionId, pending: null, ended: 'not-sent' });
      return;
    }
    try {
      this.deps.record(sessionId, now);
    } catch (err) {
      // the prompt went; a missing Feed line must not unsay that
      this.deps.log?.error('continue at reset: the Feed line failed', { sessionId, error: errorText(err) });
    }
    this.deps.log?.info('continue at reset sent', { sessionId });
    this.emit({ sessionId, pending: null, ended: 'sent' });
  }

  private end(sessionId: string, why: ContinueEnd): boolean {
    if (!this.entries.has(sessionId)) return false;
    this.clearTimer(sessionId);
    this.entries.delete(sessionId);
    this.deps.log?.info('continue at reset ended', { sessionId, why });
    this.emit({ sessionId, pending: null, ended: why });
    return true;
  }

  private clearTimer(sessionId: string): void {
    const e = this.entries.get(sessionId);
    if (e?.timer) clearTimeout(e.timer);
    if (e) e.timer = null;
  }

  private emit(c: ContinueChange): void {
    for (const fn of this.listeners) {
      try {
        fn(c);
      } catch (err) {
        this.deps.log?.error('continue at reset listener threw', { sessionId: c.sessionId, error: errorText(err) });
      }
    }
  }
}

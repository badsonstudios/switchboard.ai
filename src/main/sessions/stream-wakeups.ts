// When each session's pending WAKEUP is due (issue 2200), off the neutral
// `wakeup` events (Claude's `ScheduleWakeup`).
//
// `stream-background.ts`'s neighbour, for the one kind of work that the
// engine's background list leaves out. It is asked when a turn ends: a
// finished turn with a wakeup still to come does not bring its session
// forward (`EventFeed.setWakeupProbe`). It is not shown anywhere: Dan decided
// that a session with a wakeup pending goes on reading "waiting for you"
// (#1764).
//
// Pending until the engine says that it fired, which can be before its time,
// or until its time has come, for an engine that does not say. A new one
// replaces it; there is one per session.
import type { EngineEvent } from './engine-events';

/**
 * Further ahead than this is not believed: the tool takes an hour at most, and
 * a wrong number must not keep a session from ever coming forward.
 */
export const WAKEUP_MAX_AHEAD_MS = 24 * 60 * 60 * 1000;

export class StreamWakeups {
  private readonly due = new Map<string, number>();
  /** sessions whose process is gone, and their wakeups with it (live ids are never reused) */
  private readonly ended = new Set<string>();

  /** `now` is injectable for tests; the app passes nothing. */
  constructor(private readonly now: () => number = () => Date.now()) {}

  /** Feed one engine event. Ignores everything but `wakeup`. */
  ingest(sessionId: string, ev: EngineEvent): void {
    if (ev.type !== 'wakeup' || this.ended.has(sessionId)) return;
    if (ev.at === null || ev.at - this.now() > WAKEUP_MAX_AHEAD_MS) this.due.delete(sessionId);
    else this.due.set(sessionId, ev.at);
  }

  /** When this session wakes by itself, epoch ms; undefined when it does not. */
  dueAt(sessionId: string): number | undefined {
    const at = this.due.get(sessionId);
    if (at === undefined) return undefined;
    if (at > this.now()) return at;
    this.due.delete(sessionId);
    return undefined;
  }

  forgetSession(sessionId: string): void {
    this.ended.add(sessionId);
    this.due.delete(sessionId);
  }
}

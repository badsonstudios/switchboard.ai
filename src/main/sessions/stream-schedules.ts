// Which sessions have a schedule of their own still set (issue 2377), off the
// neutral `schedule` events and the list the engine gives at the end of each turn.
//
// `stream-wakeups.ts`'s neighbour. A session with one is not finished, whatever its
// status says: the schedule is in its process, and ends with it.
//
// Kept on the card as well: a resumed conversation has its schedules again, and
// says so only at the end of its next turn.
import type { SessionSchedule } from '../../shared/session-schedules';
import type { EngineEvent } from './engine-events';
import { WAKEUP_MAX_AHEAD_MS } from './stream-wakeups';

export interface StreamSchedulesDeps {
  /** what the card a session is on keeps; undefined: no card, or one that never sleeps */
  kept(sessionId: string): SessionSchedule[] | undefined;
  keep(sessionId: string, list: SessionSchedule[]): void;
  now?: () => number;
}

export class StreamSchedules {
  private readonly bySession = new Map<string, Map<string, SessionSchedule>>();
  /** sessions whose process is gone, and their schedules with it (live ids are never reused) */
  private readonly ended = new Set<string>();

  constructor(private readonly deps: StreamSchedulesDeps) {}

  /** A session has begun. `resumed`: in the conversation it had, so with the schedules it had. */
  opened(sessionId: string, resumed: boolean): void {
    if (this.ended.has(sessionId)) return;
    const had = this.deps.kept(sessionId) ?? [];
    if (resumed) {
      // one that it said meanwhile is the newer word
      const said = this.bySession.get(sessionId);
      this.bySession.set(sessionId, new Map([...had.map((s) => [s.id, s] as const), ...(said ?? [])]));
    } else if (had.length > 0) this.changed(sessionId);
  }

  /** Feed one engine event. Ignores everything but `schedule`. */
  ingest(sessionId: string, ev: EngineEvent): void {
    if (ev.type !== 'schedule' || this.ended.has(sessionId)) return;
    const mine = this.of(sessionId);
    if (ev.op === 'gone') {
      if (!mine.delete(ev.id)) return;
    } else {
      mine.set(ev.id, { id: ev.id, ...(ev.until !== undefined ? { until: ev.until } : {}), ...(ev.durable ? { durable: true as const } : {}) });
    }
    this.changed(sessionId);
  }

  /** The engine's own list at the end of a turn: what is not on it has fired, was deleted or has run out. */
  listed(sessionId: string, ids: readonly string[]): void {
    if (this.ended.has(sessionId)) return;
    const had = this.of(sessionId);
    const next = new Map([...had].filter(([, s]) => s.durable));
    for (const id of ids) {
      const s = had.get(id);
      // It is set, whatever we made of its time. One we know only from here may be a wake-up:
      // the CLI drops that without a turn when its time comes with the app closed, so nothing
      // would ever take it off (issue 2432). Every turn that it starts lists it again, and
      // it has another day from then.
      const known = s && !s.listed && (s.until === undefined || s.until > this.now());
      next.set(id, known ? s : { id, until: this.now() + WAKEUP_MAX_AHEAD_MS, listed: true });
    }
    if (next.size === 0 && had.size === 0) return;
    this.bySession.set(sessionId, next);
    this.changed(sessionId);
  }

  /** Is one still set? */
  isSet(sessionId: string): boolean {
    const now = this.now();
    return [...(this.bySession.get(sessionId)?.values() ?? [])].some((s) => s.until === undefined || s.until > now);
  }

  forgetSession(sessionId: string): void {
    this.ended.add(sessionId);
    this.bySession.delete(sessionId);
  }

  private of(sessionId: string): Map<string, SessionSchedule> {
    let mine = this.bySession.get(sessionId);
    if (!mine) this.bySession.set(sessionId, (mine = new Map<string, SessionSchedule>()));
    return mine;
  }

  private changed(sessionId: string): void {
    this.deps.keep(sessionId, [...(this.bySession.get(sessionId)?.values() ?? [])]);
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}

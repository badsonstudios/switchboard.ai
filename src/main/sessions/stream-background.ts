// Which BACKGROUND tasks each session has running right now (#1752), off the
// neutral `background-work` events (Claude's `system:background_tasks_changed`).
//
// `stream-mode.ts`'s shape for the same kind of fact: something only the
// engine knows, announced unprompted on the stream, that nobody can ask for.
// The state machine reads the COUNT off the same event (#1359) and is not
// touched; this keeps the LIST, which the window turns into the derived
// "background" word and the background note. "background" is not a status:
// a session whose turn is over is `done`, and the window paints `done` plus a
// non-empty list as "background".
//
// REPLACE SEMANTICS, as the CLI's schema says: every event is the whole list.
// And "nothing is emitted at startup, so consumers must reset to the empty set
// whenever the session's CLI process (re)starts": a new process is a new live
// id here, and `forgetSession` empties the old one when it exits.
//
// FAIL-OPEN: a listener that throws costs nothing but its own line in the log.
import { errorText } from '../../shared/error-text';
import type { BackgroundTask } from '../../shared/background-tasks';
import { Logger } from '../log/logger';
import type { EngineEvent } from './engine-events';

export class StreamBackground {
  private readonly bySession = new Map<string, BackgroundTask[]>();
  /**
   * Sessions whose process has gone. A frame still draining after the exit
   * must not put back a list nothing will ever empty: the work died with the
   * process. Ids are never reused, so this only grows by one per session.
   */
  private readonly ended = new Set<string>();
  private readonly listeners = new Set<(sessionId: string, tasks: BackgroundTask[]) => void>();

  /** `now` is injectable for tests; the app passes nothing. */
  constructor(
    private readonly log?: Logger,
    private readonly now: () => number = () => Date.now()
  ) {}

  /** Told when a session's list CHANGES (a real change, not a repeat). */
  onChange(fn: (sessionId: string, tasks: BackgroundTask[]) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** Feed one engine event. Ignores everything but `background-work`. */
  ingest(sessionId: string, ev: EngineEvent): void {
    if (ev.type !== 'background-work' || this.ended.has(sessionId)) return;
    const prev = this.bySession.get(sessionId) ?? [];
    const seen = new Map(prev.map((t) => [t.id, t.startedAt]));
    const now = this.now();
    // a task the engine gave no start time keeps the moment we FIRST saw it,
    // so its "(12 min)" does not restart every time the list changes
    const next = ev.tasks.map((t) => (t.startedAt > 0 ? t : { ...t, startedAt: seen.get(t.id) ?? now }));
    if (same(prev, next)) return;
    if (next.length > 0) this.bySession.set(sessionId, next);
    else this.bySession.delete(sessionId);
    this.log?.info('background tasks changed', {
      sessionId,
      count: next.length,
      kinds: next.map((t) => t.kind).join(','),
    });
    this.emit(sessionId, next);
  }

  /** What this session has running in the background now. Empty for none. */
  tasksFor(sessionId: string): BackgroundTask[] {
    return this.bySession.get(sessionId) ?? [];
  }

  /** Every session with something running: what a window that loads late pulls. */
  all(): ReadonlyMap<string, BackgroundTask[]> {
    return this.bySession;
  }

  /**
   * The session's process is gone, and so is its background work (the CLI's
   * tasks run inside it). Told to the listeners when there was something, so
   * the window drops a "background" that nothing will ever end.
   */
  forgetSession(sessionId: string): void {
    this.ended.add(sessionId);
    if (!this.bySession.delete(sessionId)) return;
    this.emit(sessionId, []);
  }

  private emit(sessionId: string, tasks: BackgroundTask[]): void {
    for (const fn of this.listeners) {
      try {
        fn(sessionId, tasks);
      } catch (err) {
        this.log?.error('stream background listener threw', { sessionId, error: errorText(err) });
      }
    }
  }
}

function same(a: BackgroundTask[], b: BackgroundTask[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (t, i) =>
      t.id === b[i].id &&
      t.kind === b[i].kind &&
      t.description === b[i].description &&
      t.startedAt === b[i].startedAt
  );
}

// Which WORKERS each session has started, and which worktree each works in
// (#1776), off the neutral `worker` events (Claude's `system:task_*` frames).
//
// `stream-background.ts`'s shape: a fact only the engine knows, announced
// unprompted, kept per live session and pushed to the window on a real change.
// What is different here is that the events are DELTAS (a start, a progress
// line, an end), not a whole list, and that one field is worked out here:
// the worktree. `placeWorker` reads it from the worker's prompt, against the
// worktrees `git worktree list` gives for the session's folder, which is why
// placing is asynchronous and a worker can be listed a moment before it is
// placed.
//
// THE BACKGROUND LIST IS READ TOO, for one thing: a background worker that was
// listed as running and then is not, with no end frame, reads `unknown`. It is
// never called stopped on that evidence (the engine did not say so).
//
// WHAT IS KEPT. A worker that ended WITHOUT a worktree is dropped: it has no
// row to stay in (a research helper, say), and a session that runs forty of
// them would count "40 done" for ever. A placed one stays, so the worktree
// keeps saying what happened in it, until another worker is placed in the same
// worktree or the session's process exits.
//
// FAIL-OPEN: a worktree list that cannot be read places nothing; a listener
// that throws costs its own log line.
import { errorText } from '../../shared/error-text';
import { pathKey } from '../../shared/projects';
import {
  placeWorker,
  WORKERS_PER_SESSION_MAX,
  type PlaceCandidate,
  type SessionWorker,
} from '../../shared/session-workers';
import { Logger } from '../log/logger';
import type { EngineEvent } from './engine-events';

/** How many times one worker's placement is tried: its prompt, then its first tool calls. */
const PLACE_TRIES = 6;

interface Kept extends SessionWorker {
  toolUseId?: string;
  /** kept only while the worker is unplaced and has tries left */
  prompt?: string;
  background: boolean;
  /** the background list has named it at least once: its absence now means something */
  listed: boolean;
  tries: number;
  /** a placement read is in flight */
  placing: boolean;
}

export class StreamWorkers {
  private readonly bySession = new Map<string, Map<string, Kept>>();
  /** see `StreamBackground.ended`: a frame draining after the exit must not bring a list back */
  private readonly ended = new Set<string>();
  private readonly listeners = new Set<(sessionId: string, workers: SessionWorker[]) => void>();

  /**
   * `worktreesOf` answers the worktrees of the repo a session works in (empty
   * when it is not in one, or git could not say). `now` is injectable for tests.
   */
  constructor(
    private readonly worktreesOf: (sessionId: string) => Promise<readonly PlaceCandidate[]>,
    private readonly log?: Logger,
    private readonly now: () => number = () => Date.now()
  ) {}

  /** Told when a session's workers CHANGE (a real change, not a repeat). */
  onChange(fn: (sessionId: string, workers: SessionWorker[]) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** Feed one engine event. Ignores everything but `worker` and `background-work`. */
  ingest(sessionId: string, ev: EngineEvent): void {
    if (this.ended.has(sessionId)) return;
    if (ev.type === 'background-work') {
      this.reconcile(sessionId, new Set(ev.tasks.map((t) => t.id)));
      return;
    }
    if (ev.type !== 'worker') return;
    switch (ev.op) {
      case 'start': {
        const workers = this.bySession.get(sessionId) ?? new Map<string, Kept>();
        this.bySession.set(sessionId, workers);
        const had = workers.get(ev.id);
        // the engine may announce a worker twice (a resumed one): keep what is known
        const w: Kept = had
          ? { ...had, description: ev.description, state: 'working', background: ev.background }
          : {
              id: ev.id,
              description: ev.description,
              state: 'working',
              startedAt: this.now(),
              background: ev.background,
              listed: false,
              tries: 0,
              placing: false,
            };
        if (ev.toolUseId) w.toolUseId = ev.toolUseId;
        if (!w.worktree) w.prompt = ev.prompt;
        delete w.endedAt;
        workers.set(ev.id, w);
        this.trim(workers);
        this.log?.info('worker started', { sessionId, worker: ev.id, background: ev.background });
        this.emit(sessionId);
        void this.place(sessionId, ev.id, '');
        return;
      }
      case 'progress': {
        const w = this.bySession.get(sessionId)?.get(ev.id);
        if (!w || (w.state !== 'working' && w.state !== 'unknown')) return;
        // it said something, so it is alive: an `unknown` was wrong
        if (w.state === 'working' && w.activity === ev.activity) return;
        w.state = 'working';
        w.activity = ev.activity;
        this.emit(sessionId);
        return;
      }
      case 'end': {
        const workers = this.bySession.get(sessionId);
        const w = workers?.get(ev.id);
        if (!workers || !w) return;
        // `task_updated` and `task_notification` both say it: the second adds the summary
        if (w.state === ev.state && (!ev.summary || w.activity === ev.summary)) return;
        w.state = ev.state;
        w.endedAt ??= this.now();
        if (ev.summary) w.activity = ev.summary;
        this.log?.info('worker ended', { sessionId, worker: ev.id, state: ev.state, placed: !!w.worktree });
        // an unplaced one has no row to stay in; one still being placed is decided there
        if (!w.worktree && !w.placing) workers.delete(ev.id);
        this.emit(sessionId);
        return;
      }
      case 'touch': {
        const workers = this.bySession.get(sessionId);
        if (!workers) return;
        for (const w of workers.values()) {
          if (w.toolUseId !== ev.toolUseId) continue;
          if (!w.worktree && w.state === 'working') void this.place(sessionId, w.id, ev.text);
          return;
        }
        return;
      }
    }
  }

  /** This session's workers, oldest first. Empty for none. */
  workersFor(sessionId: string): SessionWorker[] {
    const workers = this.bySession.get(sessionId);
    return workers ? [...workers.values()].map(shown) : [];
  }

  /** Every session with workers: what a window that loads late pulls. */
  all(): Array<[string, SessionWorker[]]> {
    return [...this.bySession.keys()].map((id) => [id, this.workersFor(id)]);
  }

  /** The session's process is gone, and its workers with it (they run inside it). */
  forgetSession(sessionId: string): void {
    this.ended.add(sessionId);
    if (!this.bySession.delete(sessionId)) return;
    this.emit(sessionId);
  }

  /**
   * Work out where one worker works. `extra` is one of its own tool calls;
   * the prompt is read again with it, because the worktree it names may not
   * have existed when the worker started.
   */
  private async place(sessionId: string, id: string, extra: string): Promise<void> {
    const before = this.bySession.get(sessionId)?.get(id);
    if (!before || before.worktree || before.placing || before.tries >= PLACE_TRIES) return;
    before.placing = true;
    before.tries += 1;
    let candidates: readonly PlaceCandidate[] = [];
    try {
      candidates = await this.worktreesOf(sessionId);
    } catch (err) {
      this.log?.warn('worker placement: worktrees unreadable', { sessionId, error: errorText(err) });
    }
    const workers = this.bySession.get(sessionId);
    const w = workers?.get(id);
    if (!workers || !w) return; // the session ended, or the list was trimmed, meanwhile
    w.placing = false;
    const where = placeWorker(`${w.prompt ?? ''}\n${extra}`, id, candidates);
    if (!where) {
      if (w.tries >= PLACE_TRIES) delete w.prompt;
      // it ended while this was being read, and it has no row to stay in
      if (w.state !== 'working' && w.state !== 'unknown') {
        workers.delete(id);
        this.emit(sessionId);
      }
      return;
    }
    w.worktree = where;
    delete w.prompt;
    // one finished row per worktree: the newest worker there is the one to show
    for (const other of workers.values()) {
      if (other.id !== id && other.state !== 'working' && other.worktree && pathKey(other.worktree) === pathKey(where)) {
        workers.delete(other.id);
      }
    }
    this.log?.info('worker placed', { sessionId, worker: id, try: w.tries });
    this.emit(sessionId);
  }

  /** The engine's background list changed: who is on it, and who dropped off it unannounced. */
  private reconcile(sessionId: string, listed: ReadonlySet<string>): void {
    const workers = this.bySession.get(sessionId);
    if (!workers) return;
    let changed = false;
    for (const w of workers.values()) {
      if (listed.has(w.id)) {
        w.listed = true;
        if (w.state === 'unknown') {
          w.state = 'working';
          changed = true;
        }
      } else if (w.listed && w.state === 'working') {
        w.state = 'unknown';
        changed = true;
      }
    }
    if (changed) this.emit(sessionId);
  }

  /** Over the cap: the oldest that are no longer working go first. */
  private trim(workers: Map<string, Kept>): void {
    if (workers.size <= WORKERS_PER_SESSION_MAX) return;
    for (const w of workers.values()) {
      if (workers.size <= WORKERS_PER_SESSION_MAX) return;
      if (w.state !== 'working') workers.delete(w.id);
    }
    // all of them working: the oldest goes, whatever it is doing
    while (workers.size > WORKERS_PER_SESSION_MAX) workers.delete(workers.keys().next().value as string);
  }

  private emit(sessionId: string): void {
    const workers = this.workersFor(sessionId);
    if (workers.length === 0) this.bySession.delete(sessionId);
    for (const fn of this.listeners) {
      try {
        fn(sessionId, workers);
      } catch (err) {
        this.log?.error('stream workers listener threw', { sessionId, error: errorText(err) });
      }
    }
  }
}

/** What the window is told: the row's facts, none of the bookkeeping, never the prompt. */
function shown(w: Kept): SessionWorker {
  return {
    id: w.id,
    description: w.description,
    state: w.state,
    startedAt: w.startedAt,
    ...(w.endedAt !== undefined ? { endedAt: w.endedAt } : {}),
    ...(w.activity ? { activity: w.activity } : {}),
    ...(w.worktree ? { worktree: w.worktree } : {}),
  };
}

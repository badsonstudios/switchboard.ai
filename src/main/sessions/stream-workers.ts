// Which WORKERS each session has started, and which worktree each works in
// (#1776), off the neutral `worker` events (Claude's `system:task_*` frames).
//
// `stream-background.ts`'s shape: a fact only the engine knows, announced
// unprompted, kept per live session and pushed to the window on a real change.
// What is different here is that the events are DELTAS (a start, a progress
// line, an end), not a whole list, and that one field is worked out here:
// the worktree. `locateWorker` reads it from the worker's prompt, against the
// worktrees `git worktree list` gives for the session's folder, which is why
// placing is asynchronous and a worker can be listed a moment before it is
// placed.
//
// A PLACEMENT FROM A BARE NAME CAN BE CORRECTED. A full path in the prompt, or
// the CLI's own `agent-<id>` folder, is final. A branch or folder NAME found in
// prose is a good guess, so a later tool call that names a different
// worktree's full path moves the worker there.
//
// "UNKNOWN", NEVER "STOPPED", for a worker nothing ended:
//  - a background worker the engine's background list named and then did not,
//    with no end frame (the list arrives just BEFORE the worker's start, so
//    the last list is remembered and a new worker is checked against it);
//  - a foreground worker still "working" when its turn ended: a foreground
//    worker cannot outlive its turn, so the end frame was lost or never sent
//    (an interrupted turn).
// Either reads `working` again the moment the worker says something.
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
  locateWorker,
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
  /** kept only while a placement could still change and tries are left */
  prompt?: string;
  background: boolean;
  /** the background list has named it at least once: its absence now means something */
  listed: boolean;
  /** the worktree came from a full path or the CLI's own folder: nothing will move it */
  sure: boolean;
  tries: number;
  /** a placement read is in flight */
  placing: boolean;
  /** a tool call that arrived while one was: read when it returns */
  queued?: string;
}

const ended = (w: Kept): boolean => w.state === 'done' || w.state === 'failed' || w.state === 'stopped';

export class StreamWorkers {
  private readonly bySession = new Map<string, Map<string, Kept>>();
  /** the ids on each session's last background list (it arrives before a worker's start) */
  private readonly lastListed = new Map<string, ReadonlySet<string>>();
  /** see `StreamBackground.ended`: a frame draining after the exit must not bring a list back */
  private readonly ended = new Set<string>();
  private readonly listeners = new Set<(sessionId: string, workers: SessionWorker[]) => void>();

  /**
   * `worktreesOf` answers the worktrees of the repo a session works in (empty
   * when it is not in one, or git could not say); `fresh` asks it not to
   * answer from a list read before the last miss. `now` is injectable for tests.
   */
  constructor(
    private readonly worktreesOf: (sessionId: string, fresh: boolean) => Promise<readonly PlaceCandidate[]>,
    private readonly log?: Logger,
    private readonly now: () => number = () => Date.now()
  ) {}

  /** Told when a session's workers CHANGE (a real change, not a repeat). */
  onChange(fn: (sessionId: string, workers: SessionWorker[]) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** Feed one engine event. Reads `worker`, `background-work` and `turn-end`. */
  ingest(sessionId: string, ev: EngineEvent): void {
    if (this.ended.has(sessionId)) return;
    if (ev.type === 'background-work') {
      const listed = new Set(ev.tasks.map((t) => t.id));
      this.lastListed.set(sessionId, listed);
      this.reconcile(sessionId, listed);
      return;
    }
    if (ev.type === 'turn-end') {
      this.turnEnded(sessionId);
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
              sure: false,
              tries: 0,
              placing: false,
            };
        if (this.lastListed.get(sessionId)?.has(ev.id)) w.listed = true;
        if (ev.toolUseId) w.toolUseId = ev.toolUseId;
        if (!w.sure) w.prompt = ev.prompt;
        delete w.endedAt;
        workers.set(ev.id, w);
        this.trim(workers);
        this.log?.info('worker started', { sessionId, worker: ev.id, background: ev.background });
        this.emit(sessionId);
        this.place(sessionId, ev.id, '');
        return;
      }
      case 'progress': {
        const w = this.bySession.get(sessionId)?.get(ev.id);
        if (!w || ended(w)) return;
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
        // a read in flight still needs the prompt; nothing else will
        if (!w.placing) delete w.prompt;
        this.log?.info('worker ended', { sessionId, worker: ev.id, state: ev.state, placed: !!w.worktree });
        // one still being placed is decided when the read returns, and says nothing until then
        if (!w.worktree && w.placing) return;
        // an unplaced one has no row to stay in
        if (!w.worktree) workers.delete(ev.id);
        this.emit(sessionId);
        return;
      }
      case 'touch': {
        const workers = this.bySession.get(sessionId);
        if (!workers) return;
        for (const w of workers.values()) {
          if (w.toolUseId !== ev.toolUseId) continue;
          if (!w.sure && w.state === 'working') this.place(sessionId, w.id, ev.text);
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
    this.lastListed.delete(sessionId);
    if (!this.bySession.delete(sessionId)) return;
    this.emit(sessionId);
  }

  /** Start (or queue) a placement read. Never rejects: a failure is a log line. */
  private place(sessionId: string, id: string, extra: string): void {
    const w = this.bySession.get(sessionId)?.get(id);
    if (!w || w.sure) return;
    if (w.placing) {
      // the read in flight was started before this tool call: it is read next
      if (extra) w.queued = extra;
      return;
    }
    if (w.tries >= PLACE_TRIES) return;
    w.placing = true;
    w.tries += 1;
    this.worktreesOf(sessionId, w.tries > 1)
      .catch((err: unknown) => {
        this.log?.warn('worker placement: worktrees unreadable', { sessionId, error: errorText(err) });
        return [] as readonly PlaceCandidate[];
      })
      .then((candidates) => this.placed(sessionId, id, extra, candidates))
      .catch((err: unknown) => {
        this.log?.error('worker placement failed', { sessionId, worker: id, error: errorText(err) });
      });
  }

  /** The worktrees came back: decide where the worker is, if the text says. */
  private placed(sessionId: string, id: string, extra: string, candidates: readonly PlaceCandidate[]): void {
    const workers = this.bySession.get(sessionId);
    const w = workers?.get(id);
    if (!workers || !w) return; // the session ended, or the list was trimmed, meanwhile
    w.placing = false;
    const found = locateWorker(`${w.prompt ?? ''}\n${extra}`, id, candidates);
    // a guess already made is only replaced by something certain
    const take = found && (!w.worktree || (found.sure && pathKey(found.path) !== pathKey(w.worktree)));
    if (found && take) {
      w.worktree = found.path;
      w.sure = found.sure;
      if (found.sure) delete w.prompt;
      // one finished row per worktree: the newest worker there is the one to show
      for (const other of workers.values()) {
        if (other.id !== id && ended(other) && other.worktree && pathKey(other.worktree) === pathKey(found.path)) {
          workers.delete(other.id);
        }
      }
      this.log?.info('worker placed', { sessionId, worker: id, try: w.tries, sure: found.sure });
      this.emit(sessionId);
    } else if (!w.worktree && candidates.every((c) => c.primary)) {
      // A repo with no other worktree has nowhere to place anyone. ONE more
      // look, because a worktree can be made in the moment after a worker
      // starts (the CLI's own isolation does that), then stop asking git:
      // every helper in an ordinary repo would otherwise cost six reads.
      w.tries = Math.max(w.tries, PLACE_TRIES - 1);
    }
    if (w.sure || w.tries >= PLACE_TRIES) delete w.prompt;
    // it ended while this was being read, and it has no row to stay in
    if (!w.worktree && ended(w)) {
      workers.delete(id);
      this.emit(sessionId);
      return;
    }
    const queued = w.queued;
    delete w.queued;
    if (queued && !w.sure && w.state === 'working') this.place(sessionId, id, queued);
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

  /** A turn is over: a foreground worker cannot still be running, so one that reads `working` is lost. */
  private turnEnded(sessionId: string): void {
    const workers = this.bySession.get(sessionId);
    if (!workers) return;
    let changed = false;
    for (const w of workers.values()) {
      // `listed` covers one that was moved to the background mid-turn
      if (w.state !== 'working' || w.background || w.listed) continue;
      w.state = 'unknown';
      changed = true;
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

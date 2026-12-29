// How many git processes run at once, for the whole app (issue 2376).
//
// Every start of a process holds the main thread for a moment, and on a laptop
// whose virus scanner looks at each one that moment is long. The worktree
// figures alone started five a worktree with nothing to hold them back: 100
// alive at once in the log the ticket came with.
//
// ONE PROCESS HOLDS A PLACE, NOT ONE READ. The place is taken right before the
// spawn and given back when that process has ended, in `git-service.ts` and
// nowhere else. So nothing that has a place is ever waiting for another one, and
// there is no way for reads to lock each other out.
//
// Four lanes:
//  - `step`: something the user asked for (commit, merge, push, removing a
//    worktree), with the reads it makes on the way. It never waits, and takes no
//    place: a click is not to stand behind a list being refreshed.
//  - `shown`: a read for what the user has just clicked or is looking at (a diff,
//    the box before a removal). It has a place like every read, and is the first
//    to get one.
//  - `read`: every other read.
//  - `figures`: the worktree figures, which nobody waits for. They go after the
//    reads, and never take every place: a figure that hangs on a dead drive
//    cannot keep the Changes tab from opening.
//
// `git status`, which has no time limit, stands in one more line before this one,
// the one of its folder (`FolderLine`): it gives its place back when it takes too
// long and goes on running, so places alone do not limit how many of those there are.
import { AsyncLocalStorage } from 'async_hooks';

/** Reads at once, the figures among them. */
export const READS_AT_ONCE = 6;
/** ...and this many of those at most for the figures. */
export const FIGURES_AT_ONCE = 4;

/** `git status` at once in one folder, however long they run. */
export const STATUS_PER_FOLDER = 2;

export type GitLane = 'step' | 'shown' | 'read' | 'figures';

const lane = new AsyncLocalStorage<GitLane>();

/** Every git started by `fn`, and by what it awaits, is part of a step the user asked for. */
export function asUserStep<T>(fn: () => Promise<T>): Promise<T> {
  return lane.run('step', fn);
}

/** Every git started by `fn` is for something the user is looking at. In a step it is part of the step. */
export function asShown<T>(fn: () => Promise<T>): Promise<T> {
  return gitLane() === 'step' ? fn() : lane.run('shown', fn);
}

/** Every git started by `fn` is for the worktree figures. */
export function asFigures<T>(fn: () => Promise<T>): Promise<T> {
  return lane.run('figures', fn);
}

export function gitLane(): GitLane {
  return lane.getStore() ?? 'read';
}

/** Gives the place back. A second call does nothing. */
export type Leave = () => void;

export class GitGate {
  private readonly running = { shown: 0, read: 0, figures: 0 };
  private readonly waiting: Record<Exclude<GitLane, 'step'>, Array<() => void>> = { shown: [], read: [], figures: [] };

  constructor(
    private readonly atOnce = READS_AT_ONCE,
    private readonly figuresAtOnce = FIGURES_AT_ONCE
  ) {}

  /**
   * Calls `start` when there is a place: in this same tick when there is one now.
   * What comes back takes it out of the line, and does nothing once it has started.
   */
  enter(as: GitLane, start: (leave: Leave) => void): () => void {
    if (as === 'step') {
      start(() => undefined);
      return () => undefined;
    }
    const go = (): void => {
      this.running[as]++;
      let here = true;
      start(() => {
        if (!here) return;
        here = false;
        this.running[as]--;
        this.next();
      });
    };
    this.waiting[as].push(go);
    this.next();
    return () => {
      const at = this.waiting[as].indexOf(go);
      if (at >= 0) this.waiting[as].splice(at, 1);
    };
  }

  private next(): void {
    while (this.running.shown + this.running.read + this.running.figures < this.atOnce) {
      const go =
        this.waiting.shown.shift() ??
        this.waiting.read.shift() ??
        (this.running.figures < this.figuresAtOnce ? this.waiting.figures.shift() : undefined);
      if (!go) return;
      go();
    }
  }
}

/** The app's one gate: there is more than one `GitService`, and the limit is for all of them. */
export const gitGate = new GitGate();

/**
 * The line of each folder for `git status`, which is asked for again and again and
 * has no time limit. A place in it is held until the process is GONE, not until
 * somebody gives up on it: in a folder on a dead drive every one hangs, and each
 * new one would be one more process that never ends.
 *
 * NOTHING ELSE STANDS IN IT. A status can take seconds in a healthy repository, and
 * a diff somebody has clicked is not to wait for that.
 */
export class FolderLine {
  private readonly folders = new Map<string, { running: number; waiting: Array<() => void> }>();

  constructor(private readonly atOnce = STATUS_PER_FOLDER) {}

  enter(folder: string, start: (gone: Leave) => void): void {
    const f = this.folders.get(folder) ?? { running: 0, waiting: [] };
    this.folders.set(folder, f);
    const go = (): void => {
      f.running++;
      let here = true;
      start(() => {
        if (!here) return;
        here = false;
        f.running--;
        const next = f.waiting.shift();
        if (next) next();
        else if (f.running === 0) this.folders.delete(folder);
      });
    };
    if (f.running < this.atOnce) go();
    else f.waiting.push(go);
  }
}

/** The app's one, as `gitGate` is. */
export const statusLine = new FolderLine();

/**
 * What is left of a time limit several runs share. The clock stands still while
 * one of them waits for a place: the limit is there for a git that hangs, and a
 * git that has not been started does not.
 */
export interface GitBudget {
  /** at least 1: a run given 0 would have no limit at all */
  (): number;
  /** is it used up? */
  over(): boolean;
  /** Stop the clock; what comes back starts it again. */
  pause(): () => void;
}

export function gitBudget(ms: number): GitBudget {
  let end = Date.now() + ms;
  let waiting = 0;
  let since = 0;
  const left = (): number => end - (waiting > 0 ? since : Date.now());
  return Object.assign(() => Math.max(1, left()), {
    over: () => left() <= 0,
    pause: () => {
      if (waiting++ === 0) since = Date.now();
      let paused = true;
      return () => {
        if (!paused) return;
        paused = false;
        if (--waiting === 0) end += Date.now() - since;
      };
    },
  });
}

/** The same limit for EACH run: several that are slow and do finish are let finish, and one that hangs is not. */
export function gitEach(ms: number): GitBudget {
  return Object.assign(() => ms, { over: () => false, pause: () => () => undefined });
}

/**
 * A time limit whose clock does NOT stand still in the line, for an answer that
 * somebody waits for only so long. A git that is still in line when it is over is
 * not started any more, and `inLine` says that that is what happened.
 */
export interface GitDeadline extends GitBudget {
  inLine: boolean;
}

export function gitDeadline(ms: number): GitDeadline {
  const end = Date.now() + ms;
  return Object.assign(() => Math.max(1, end - Date.now()), {
    over: () => Date.now() >= end,
    pause: () => () => undefined,
    inLine: false,
  });
}

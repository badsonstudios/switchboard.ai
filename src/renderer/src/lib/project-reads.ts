// What is read again of the projects, and when (issue 2376).
//
// Three reads a project: its record (no git at all), git's list of its worktrees
// (one git), and the figures of each worktree (about five git EACH). All of it was
// read again for every project after each turn that ended, each time the window
// got the focus, and after a rename. With twenty worktrees that is a hundred
// processes a time.
//
//  - `refresh(ids)` reads those projects again, whatever was read a moment ago: it
//    is called because something changed. `refresh()` is every project, and
//    `refresh([])` the records alone. A project not on screen yet is always read.
//  - `comeBack()` is the window getting the focus. Nothing says that anything
//    changed, so a project read moments ago is not read again now. It is read a
//    little later instead, once: a commit made in a terminal in between shows up
//    then, and going back and forth costs one read each `FRESH_MS` at most.
//
// THE ORDER (`latest-wins.ts` has the argument): a newer answer is never replaced
// by an older one. It is kept per project here, or a read of one project would
// throw away the read of all of them that started just before it.
//
// No React and no bridge in it: every rule is a unit test.
import type { ProjectRecord, ProjectStats, WorktreeInfo } from '../../../shared/projects';
import type { RailProject } from '../model/types';

/** What was read this short a time ago is not read again for a window that gets the focus. */
export const FRESH_MS = 10_000;

export interface ProjectReadsDeps {
  /** the records; nothing when there is no answer */
  list(): Promise<ProjectRecord[] | null | undefined>;
  /** null: git could not say */
  worktrees(id: string): Promise<WorktreeInfo[] | null>;
  stats(id: string): Promise<ProjectStats | null>;
  /** the projects as they are on screen now */
  shown(): readonly RailProject[];
  show(projects: RailProject[]): void;
  showStats(id: string, stats: ProjectStats): void;
  /**
   * How many edits the user has made here (#1801). Records read BEFORE an edit
   * would put a card just dropped back where it came from: they are not used.
   */
  edits(): number;
}

export interface ProjectReads {
  /** Resolves when the records and worktrees are on screen; the figures come after. */
  readonly refresh: (only?: readonly string[]) => Promise<void>;
  comeBack(): void;
  /** Forget the reads that were put off. */
  stop(): void;
}

interface Reading {
  /** reads of it under way */
  running: number;
  /** when the last one ended */
  endedAt: number | null;
  /** the window came back too soon after a read, or during one: read it again later */
  owed: boolean;
  timer?: ReturnType<typeof setTimeout>;
  worktrees: WorktreeInfo[] | null;
  /** the newest read whose worktrees, and whose figures, are on screen */
  listed: number;
  counted: number;
}

export function projectReads(deps: ProjectReadsDeps): ProjectReads {
  let issued = 0;
  let recordsOf = 0;
  const states = new Map<string, Reading>();
  const of = (id: string): Reading => {
    const s = states.get(id) ?? { running: 0, endedAt: null, owed: false, worktrees: null, listed: 0, counted: 0 };
    states.set(id, s);
    return s;
  };

  /** Read an owed one when what is on screen is no longer from moments ago. */
  const later = (id: string): void => {
    const s = of(id);
    if (!s.owed || s.running > 0 || s.timer !== undefined) return;
    s.timer = setTimeout(
      () => {
        s.timer = undefined;
        void refresh([id]).catch(() => undefined);
      },
      Math.max(0, (s.endedAt ?? 0) + FRESH_MS - Date.now())
    );
  };
  const begin = (id: string): void => {
    const s = of(id);
    s.running++;
    s.owed = false;
    clearTimeout(s.timer);
    s.timer = undefined;
  };
  const end = (id: string): void => {
    const s = of(id);
    s.running--;
    s.endedAt = Date.now();
    later(id);
  };

  const readStats = async (id: string, n: number): Promise<void> => {
    const got = await deps.stats(id).catch(() => null);
    const s = of(id);
    // No answer says nothing about the ones on screen: they stay, and so does the
    // right of a slower read to replace them.
    if (!got || n <= s.counted) return;
    s.counted = n;
    deps.showStats(id, got);
  };

  async function refresh(only?: readonly string[]): Promise<void> {
    const n = ++issued;
    const editsBefore = deps.edits();
    const list = await deps.list();
    if (!list) return;
    const onScreen = new Set(deps.shown().map((p) => p.id));
    const ids = list.map((p) => p.id).filter((id) => !only || only.includes(id) || !onScreen.has(id));
    ids.forEach(begin);
    try {
      const read = await Promise.all(ids.map((id) => deps.worktrees(id).catch(() => null)));
      let news = false;
      ids.forEach((id, i) => {
        const s = of(id);
        if (n < s.listed) return;
        s.listed = n;
        s.worktrees = read[i];
        news = true;
      });
      const usable = n > recordsOf && editsBefore === deps.edits();
      if (usable) recordsOf = n;
      if (usable || news) {
        const records: readonly ProjectRecord[] = usable ? list : deps.shown();
        deps.show(records.map((p) => ({ ...p, worktrees: of(p.id).worktrees })));
      }
    } catch (e) {
      ids.forEach(end);
      throw e;
    }
    // not waited for: a slow repository holds back neither the list nor the others
    for (const id of ids) void readStats(id, n).finally(() => end(id));
  }

  return {
    refresh,
    comeBack: () => {
      const now: string[] = [];
      for (const { id } of deps.shown()) {
        const s = of(id);
        if (s.running === 0 && (s.endedAt === null || Date.now() - s.endedAt >= FRESH_MS)) now.push(id);
        else {
          s.owed = true;
          later(id);
        }
      }
      void refresh(now).catch(() => undefined);
    },
    stop: () => {
      for (const s of states.values()) {
        clearTimeout(s.timer);
        s.timer = undefined;
      }
    },
  };
}

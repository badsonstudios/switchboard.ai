// Is a folder still being deleted (issue 2184)?
//
// `git worktree remove` says nothing while it works, and how long it takes is up
// to the folder: a big `node_modules` on a slow disk behind a virus scanner takes
// longer than any limit one would set. So there is no limit on the time, only on
// the time in which NOTHING has gone.
//
// WHAT COUNTS IS WHAT WAS THERE, ONCE. Each entry is remembered when its folder is
// first listed, and counts when it is gone: one time, with everything under it.
// So this always comes to an end. A folder that is gone altogether does not go on
// counting (git can hang after that too), and neither does a program that keeps
// making files in it and deleting them again: a file that turns up later is never
// remembered.
//
// It only lists folders. A link is one entry, and nothing behind it is looked at.
import fs from 'fs';
import path from 'path';

/** How many folders are listed for the first time in one look; the next look goes on from there. */
const NEW_FOLDERS = 5_000;

/** A folder: its entries, and for a folder in it the same again. Null until it has been listed. */
interface Listed {
  entries: Map<string, Listed | null> | null;
}

export interface DeletionWatch {
  /**
   * Has anything gone since the last answer? A look that takes longer than
   * `withinMs` answers with what it has found by then, and goes on: the rest is
   * in the next answer.
   */
  moved(withinMs: number): Promise<boolean>;
  /** no more looks */
  stop(): void;
}

export function watchDeletion(dir: string, newFolders = NEW_FOLDERS): DeletionWatch {
  const top: Listed = { entries: null };
  let topGone = false;
  let stopped = false;
  let gone = false;
  let look: Promise<void> | null = null;

  /** False when the folder is not there any more. */
  const visit = async (at: string, folder: Listed, budget: { left: number }): Promise<boolean> => {
    if (stopped || (!folder.entries && budget.left <= 0)) return true;
    let now: fs.Dirent[];
    try {
      now = await fs.promises.readdir(at, { withFileTypes: true });
    } catch (e) {
      return (e as NodeJS.ErrnoException).code !== 'ENOENT';
    }
    if (!folder.entries) {
      budget.left--;
      folder.entries = new Map(now.map((e) => [e.name, e.isDirectory() ? { entries: null } : null]));
    } else {
      const there = new Set(now.map((e) => e.name));
      for (const name of folder.entries.keys()) {
        if (there.has(name)) continue;
        folder.entries.delete(name);
        gone = true;
      }
    }
    // in the system's own order, which is the order git deletes in
    for (const [name, sub] of folder.entries) {
      if (sub && !(await visit(path.join(at, name), sub, budget))) {
        folder.entries.delete(name);
        gone = true;
      }
    }
    return true;
  };

  return {
    async moved(withinMs) {
      if (!look && !topGone && !stopped) {
        look = visit(dir, top, { left: newFolders })
          .then((there) => {
            if (there) return;
            topGone = true;
            if (top.entries) gone = true;
          })
          .finally(() => (look = null));
      }
      if (look) {
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          look,
          new Promise<void>((r) => (timer = setTimeout(r, withinMs))),
        ]);
        clearTimeout(timer);
      }
      const yes = gone;
      gone = false;
      return yes;
    },
    stop() {
      stopped = true;
    },
  };
}

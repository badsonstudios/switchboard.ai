// Is a folder still being deleted (issue 2184)?
//
// `git worktree remove` says nothing while it works, and how long it takes is up
// to the folder: a big `node_modules` on a slow disk behind a virus scanner takes
// longer than any limit one would set. So there is no limit on the time, only on
// the time in which NOTHING has gone.
//
// Git goes through each folder in the order the system lists it and deletes what
// it meets. What goes next is therefore always at the front, and looking at the
// first few hundred entries is enough: a full count of the tree would be as slow
// as the deletion, and in its way. It looks and never opens: a link is one entry,
// and nothing behind it is looked at.
import fs from 'fs';
import path from 'path';

/** How many entries, from the front, are watched. */
const FRONT = 200;

/** The first entries under `dir`, folders gone into, in the system's own order. `dir` itself is the last. */
async function front(dir: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (at: string): Promise<void> => {
    // read, and closed again, before going into anything: a folder that is held
    // open is one git cannot delete
    const here: fs.Dirent[] = [];
    try {
      for await (const e of await fs.promises.opendir(at)) {
        here.push(e);
        if (here.length >= FRONT) break;
      }
    } catch {
      return; // gone while we looked
    }
    for (const e of here) {
      if (found.length >= FRONT) return;
      const p = path.join(at, e.name);
      if (e.isDirectory()) await walk(p);
      found.push(p);
    }
  };
  await walk(dir);
  return [...found, dir];
}

async function isGone(p: string): Promise<boolean> {
  try {
    await fs.promises.lstat(p);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

/** Each call answers: has anything gone since the last one? The first only looks. */
export function watchDeletion(dir: string): () => Promise<boolean> {
  let watched: string[] | null = null;
  return async () => {
    if (watched) {
      let gone = false;
      for (const p of watched) if ((gone = await isGone(p))) break;
      if (!gone) return false;
    }
    const first = watched === null;
    watched = await front(dir);
    return !first;
  };
}

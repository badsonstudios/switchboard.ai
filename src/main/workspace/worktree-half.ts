// What is left of a worktree whose removal stopped half way (issue 2184).
//
// `git worktree remove` deletes the folder's `.git` early, and its own record of
// the worktree last. Stopped in between (the app's own limit, a crash, a computer
// that was switched off), it leaves a folder without a `.git`, which git will not
// remove any more ("'.git' does not exist") and calls prunable.
//
// IT COUNTS ONLY WHEN EVERYTHING FITS, because finishing deletes files git can no
// longer speak for:
//   - the folder is a folder of its own, not a link to one;
//   - it has no `.git`. Any `.git`, also a broken one, is a checkout of somebody;
//   - a record in THE PROJECT'S OWN repository (the common dir the project was
//     opened with) names this very folder.
// A folder somebody made by hand in the same place fits all of that too, until git
// prunes its record. So nothing is deleted before the user has seen what is in it.
import fs from 'fs';
import path from 'path';
import { isLink } from './worktree-links';

/** Is there nothing at all at `<folder>/.git`? An answer other than a plain no is a yes. */
export async function hasNoDotGit(folder: string): Promise<boolean> {
  try {
    await fs.promises.lstat(path.join(folder, '.git'));
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

/** Is this a folder of its own (not a file, not a link to a folder)? */
async function isOwnFolder(p: string): Promise<boolean> {
  try {
    return (await fs.promises.lstat(p)).isDirectory() && !(await isLink(p));
  } catch {
    return false;
  }
}

/** One folder, however the two are spelled (an 8.3 short name). `relative` minds upper case only where the system does. */
async function isSame(a: string, b: string): Promise<boolean> {
  if (path.relative(a, b) === '') return true;
  const real = (p: string): Promise<string | null> => fs.promises.realpath(p).catch(() => null);
  const [ra, rb] = await Promise.all([real(a), real(b)]);
  return ra !== null && rb !== null && path.relative(ra, rb) === '';
}

/** Git's own folder for the worktree at `folder`, by the `gitdir` in it, or null. */
async function recordOf(commonDir: string, folder: string): Promise<string | null> {
  const all = path.join(commonDir, 'worktrees');
  const names = await fs.promises.readdir(all).catch(() => []);
  for (const name of names) {
    const admin = path.join(all, name);
    const text = await fs.promises.readFile(path.join(admin, 'gitdir'), 'utf8').catch(() => '');
    // git may write it relative to its own folder (`worktree.useRelativePaths`)
    if (text.trim() !== '' && (await isSame(path.dirname(path.resolve(admin, text.trim())), folder))) return admin;
  }
  return null;
}

/** The record of a half-removed worktree at `folder`, or null when it is not one. */
export async function halfRemoved(commonDir: string, folder: string): Promise<string | null> {
  if (!(await isOwnFolder(folder)) || !(await hasNoDotGit(folder))) return null;
  return recordOf(commonDir, folder);
}

/** What is still in the folder, by name. */
export async function restOf(folder: string): Promise<string[]> {
  return fs.promises.readdir(folder).catch(() => []);
}

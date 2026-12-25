// Shared folders in a worktree (E42 step 2, #1506): a git-ignored folder such
// as `node_modules`, LINKED from the primary checkout instead of copied.
//
// ⚠️ **UNLINK BEFORE DELETE, ALWAYS (#916).** Removing a worktree through a
// `node_modules` junction once wiped the REAL `node_modules` it pointed at: a
// recursive delete that walks into a junction deletes the target's contents.
// So every path in this app that deletes a worktree folder goes through
// `removeWorktreeFolder`, which takes each link out as a link — the link entry
// itself, never what it points at — before anything recursive runs, and stops
// when it cannot look into a folder. The test beside this file proves the
// target survives.
//
// ⚠️ **THE FOLDER LISTING SAYS WHAT IS A LINK, NOT `lstat` (issue 2166).** Measured
// on Windows, where the listing marks every reparse point as a link:
//   - a junction to a VOLUME path (`mklink /J x \\?\Volume{guid}\folder`) is a plain
//     directory to `lstat`, and to git, which walks into it and empties the target;
//   - `lstat` cannot open a link made in WSL (every `node_modules/.bin` of an `npm
//     install` there), a socket, or a volume junction whose target is missing.
//     All of them can be moved and deleted as the entry they are;
//   - a folder can carry a tag that leads nowhere (a cloud folder): `kindOf`.
//
// ⚠️ **SET ASIDE, NOT DELETED (issue 2166).** Git can still refuse once the links
// are out, and then the worktree stays: every link in it must be back as it
// was, also one the user made by hand. So a link is MOVED to a new folder beside
// the worktree and moved back on a refusal. It is the same entry, so its target
// (a relative one too) and its kind cannot change, and Windows asks no rights
// for it, where making a directory symlink again would need them. The entries
// are deleted only once the worktree is gone.
//
// On Windows a link is a directory JUNCTION: it needs no administrator rights
// or Developer Mode (a symlink does), and Node creates one when asked for type
// `junction`. Elsewhere the same call makes an ordinary directory symlink.
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { clipCodeUnits } from '../../shared/clip-text';
import { errorText } from '../../shared/error-text';

/**
 * What an entry of `parent`'s listing is. A `link` is never looked THROUGH, and
 * that is the answer whenever it cannot be told: it can only be moved or deleted
 * as one entry. A `file` has nothing under it, whatever its tag.
 */
export async function kindOf(parent: string, e: fs.Dirent): Promise<'link' | 'folder' | 'file'> {
  if (!e.isSymbolicLink()) return e.isDirectory() ? 'folder' : 'file';
  if (process.platform !== 'win32') return 'link';
  return kindNow(parent, e.name);
}

/** The same, asked of the disk now and not of a listing made earlier. */
async function kindNow(parent: string, name: string): Promise<'link' | 'folder' | 'file'> {
  try {
    const p = path.join(parent, name);
    const at = await fs.promises.lstat(p);
    if (at.isSymbolicLink()) return 'link';
    if (!at.isDirectory()) return 'file';
    if (process.platform !== 'win32') return 'folder';
    // A directory that leads nowhere else is a real folder with a tag on it: its
    // real path is its own. Both sides are resolved, so a short name, or a
    // worktree that is itself reached through a link, compares equal. The drive
    // is asked too: one mounted ONLY here has this folder as its real path.
    const [real, realParent, home] = await Promise.all([
      fs.promises.realpath(p),
      fs.promises.realpath(parent),
      fs.promises.stat(parent),
    ]);
    return real === path.join(realParent, name) && at.dev === home.dev ? 'folder' : 'link';
  } catch {
    return 'link';
  }
}

/** Is `p` itself a link (symlink or junction)? Never follows it. */
export async function isLink(p: string): Promise<boolean> {
  try {
    if (process.platform !== 'win32') return (await fs.promises.lstat(p)).isSymbolicLink();
    const parent = path.dirname(p);
    const name = path.basename(p).toLowerCase();
    const e = (await fs.promises.readdir(parent, { withFileTypes: true })).find((x) => x.name.toLowerCase() === name);
    return !!e && (await kindOf(parent, e)) === 'link';
  } catch {
    return false;
  }
}

/** Link `linkPath` to the directory `target` (a junction on Windows). */
export async function linkDir(target: string, linkPath: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(linkPath), { recursive: true });
  await fs.promises.symlink(target, linkPath, 'junction');
}

/**
 * Remove one link entry, leaving its target alone. `unlink` removes a junction
 * or a directory symlink on Windows as the reparse point it is; `rmdir` is the
 * fallback where a directory link counts as a directory (a volume-path junction
 * does). Both act on the entry: neither descends.
 */
async function removeLinkEntry(p: string): Promise<void> {
  try {
    await fs.promises.unlink(p);
  } catch {
    await fs.promises.rmdir(p);
  }
}

/** Deep enough for any real tree; a bound so a pathological one still ends. */
export const FULL_DEPTH = 64;

const TRIES = 5;
const WAIT_MS = 100;

/** Do it, waiting a moment for a scanner that has the thing open. */
async function patiently<T>(step: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await step();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (i >= TRIES || (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES')) throw err;
    }
    await new Promise((r) => setTimeout(r, WAIT_MS));
  }
}

/**
 * Links under `dir`, as paths relative to it. `strict`: throws when a folder
 * could not be looked into, because a link could be in there.
 */
async function walkLinks(dir: string, depth: number, strict: boolean): Promise<string[]> {
  const links: string[] = [];
  const walk = async (rel: string, level: number): Promise<void> => {
    const at = path.join(dir, rel);
    const list = (): Promise<fs.Dirent[]> => fs.promises.readdir(at, { withFileTypes: true });
    let entries: fs.Dirent[];
    try {
      entries = await (strict ? patiently(list) : list());
    } catch (err) {
      // gone meanwhile: nothing in it
      if (!strict || (err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error(`could not look for links in ${rel || dir}: ${messageOf(err)}`);
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      const kind = await kindOf(at, e);
      if (kind === 'link') links.push(r);
      else if (kind === 'file') continue;
      else if (level < depth) await walk(r, level + 1);
      else if (strict) throw new Error(`could not look for links in ${r}: it is too deep`);
    }
  };
  await walk('', 1);
  return links;
}

/**
 * Every link in the top `depth` levels of `dir`. Links are not descended into. A
 * `.git` FOLDER is: it is a repository of its own inside the worktree, and it is
 * deleted with it.
 */
export async function findLinks(dir: string, depth = 3): Promise<string[]> {
  return walkLinks(dir, depth, false);
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : errorText(err);
}

const EMPTY_TRIES = 20;
const EMPTY_WAIT_MS = 250;

/**
 * Take away a folder that is EMPTY, waiting up to 5 s for whoever still has it
 * open (issue 2147). Windows keeps a process's folder for a moment after the
 * process has ended: git deletes everything in a worktree, fails on the folder
 * itself ("Permission denied"), and what is left is an empty folder that git no
 * longer knows. `rmdir` takes nothing that has anything in it, so this can lose
 * nothing. True when the folder is gone.
 */
export async function removeEmptyFolder(dir: string, waitMs = EMPTY_WAIT_MS): Promise<boolean> {
  for (let i = 0; i < EMPTY_TRIES; i++) {
    try {
      await fs.promises.rmdir(dir);
      return true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return true;
      if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') return false;
    }
    await new Promise((r) => setTimeout(r, waitMs));
  }
  return false;
}

/**
 * Delete a folder and everything in it: what is left of a worktree that git was
 * stopped half way through, and will not touch again (issue 2184). Only ever run
 * from `removeWorktreeFolder`, so the links are out. It deletes one entry at a
 * time, as git does, and asks the disk right before EACH one: a folder that leads
 * elsewhere by now stops it, whatever the listing said a moment ago. So does a
 * file that `wasShown` does not know as it is now: nobody has agreed to that one.
 * It throws at the first thing it can't delete.
 */
export async function deleteRest(dir: string, wasShown: (rel: string) => Promise<boolean>): Promise<void> {
  // resolved now, while it is known to be a folder of its own; every folder in it
  // has to stay at that place. The drive too, as in `kindNow`
  if ((await kindNow(path.dirname(dir), path.basename(dir))) !== 'folder') throw new Error('it is not a folder of its own any more');
  const home = await fs.promises.realpath(dir);
  const { dev } = await fs.promises.stat(dir);
  const inPlace = async (at: string, rel: string): Promise<boolean> => {
    const [real, now] = await Promise.all([fs.promises.realpath(at), fs.promises.stat(at)]).catch(() => [null, null]);
    return real === path.join(home, rel) && now?.dev === dev;
  };
  const empty = async (at: string, rel: string): Promise<void> => {
    const entries = await patiently(() => fs.promises.readdir(at, { withFileTypes: true }));
    const nameOf = (e: fs.Dirent): string => (rel ? `${rel}/${e.name}` : e.name);
    const folders: fs.Dirent[] = [];
    const files: fs.Dirent[] = [];
    for (const e of entries) {
      const kind = await kindOf(at, e);
      if (kind === 'link') throw new Error(`${nameOf(e)} is a link now, so nothing more was deleted`);
      (kind === 'folder' ? folders : files).push(e);
    }
    for (const e of files) {
      const p = path.join(at, e.name);
      if (!(await wasShown(nameOf(e))) && (await isThere(p))) {
        throw new Error(`${nameOf(e)} is new or has changed since you were shown what is left, so nothing more was deleted`);
      }
      try {
        await patiently(async () => {
          if (!(await inPlace(at, rel))) throw new Error(`${rel || 'the folder'} leads somewhere else by now`);
          await gone(fs.promises.unlink(p));
        });
      } catch (err) {
        throw new Error(`${nameOf(e)} could not be deleted: ${messageOf(err)}`);
      }
    }
    for (const e of folders) {
      const p = path.join(at, e.name);
      if ((await kindNow(at, e.name)) !== 'folder') {
        if (!(await isThere(p))) continue;
        throw new Error(`${nameOf(e)} is not a folder any more, so nothing more was deleted`);
      }
      await empty(p, nameOf(e));
      if (!(await removeEmptyFolder(p))) throw new Error(`${nameOf(e)} could not be deleted: something still uses it`);
    }
  };
  await empty(dir, '');
  if (!(await removeEmptyFolder(dir))) throw new Error('the folder is empty, but something still uses it');
}

/** Deleting what is gone already is fine. */
async function gone(step: Promise<void>): Promise<void> {
  try {
    await step;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

/** A link that was taken out: where it was, relative to the worktree, and where it is now. */
export interface TakenOut {
  rel: string;
  at: string;
}

/**
 * Which of the files git misses are missing only because of the links that were
 * taken out (issue 2181), as git names them.
 *
 *  - A committed symlink, when the link we hold is the committed one: git keeps
 *    its target as a blob, so the target has that blob's id. One that points
 *    elsewhere is a change of the user's, and is not named.
 *  - On Windows, files under a junction. Git takes a junction for a plain folder
 *    and has what is behind it committed as files. They are not in the worktree,
 *    and stay where they are. Elsewhere git never calls that unchanged.
 */
export async function missingWithLinks(
  missing: ReadonlyArray<{ path: string; mode: string; oid: string }>,
  taken: readonly TakenOut[]
): Promise<string[]> {
  const links = new Map(taken.map((l) => [l.rel, l]));
  const ours: string[] = [];
  for (const m of missing) {
    const link = links.get(m.path);
    if (link) {
      if (m.mode === '120000' && (await targetId(link.at, m.oid.length)) === m.oid) ours.push(m.path);
      continue;
    }
    if (process.platform !== 'win32') continue;
    const parts = m.path.split('/');
    if (parts.some((_, i) => i > 0 && links.has(parts.slice(0, i).join('/')))) ours.push(m.path);
  }
  return ours;
}

/** The blob id git gives a link: of its target, written with `/` on Windows. */
async function targetId(link: string, length: number): Promise<string | null> {
  try {
    let target = await fs.promises.readlink(link, { encoding: 'buffer' });
    if (process.platform === 'win32') target = Buffer.from(target.toString('utf8').replace(/\\/g, '/'), 'utf8');
    return createHash(length === 64 ? 'sha256' : 'sha1').update(`blob ${target.length}\0`).update(target).digest('hex');
  } catch {
    return null;
  }
}

/** Thrown by a deleter that may still be deleting: nothing goes back into the folder then. */
export class StillDeleting extends Error {}

/** Why a worktree folder was not deleted. Every link that was taken out has been put back, but for `out`. */
export interface NotRemoved {
  removed: false;
  /**
   * `link-left`: a link could not be taken out, or a folder could not be looked
   * into for links, so nothing was deleted. `delete-failed`: the deleter
   * refused. `folder-left`: git has dropped the worktree, but its folder is
   * still there; nothing was put back into it.
   */
  why: 'link-left' | 'delete-failed' | 'folder-left';
  reason: string;
  /** links that are NOT back, each with its name in the folder beside the worktree they are in now */
  out?: { links: Array<{ rel: string; as: string }>; folder: string };
  /** `folder-left`: what is still in the folder */
  remains?: { folder: string; names: string[] };
  /** the folder the links were set aside in, when it could not be taken away */
  leftover?: string;
}
/** Every link that is not back, with its number, for the log: the words name three. */
export function linksOutForLog(r: NotRemoved): { linksNotPutBack: string[]; linksIn?: string } {
  return { linksNotPutBack: (r.out?.links ?? []).map((l) => `${l.as}: ${l.rel}`), ...(r.out ? { linksIn: r.out.folder } : {}) };
}
export type FolderRemoval = { removed: true; leftover?: string } | NotRemoved;

/** The first three, and how many more. */
export const namesInWords = (all: readonly string[]): string =>
  all.slice(0, 3).join(', ') + (all.length > 3 ? ` and ${all.length - 3} more` : '');

/** Why it stayed. What is left and where comes FIRST: a long text is cut at its end. */
export function notRemovedWords(r: NotRemoved): string {
  const said: string[] = [];
  if (r.remains) {
    const { folder, names } = r.remains;
    said.push(names.length > 0 ? `${folder} still holds ${namesInWords(names)}.` : `${folder} is empty.`);
  }
  if (r.out) {
    const links = namesInWords(r.out.links.map((l) => `${l.rel} (now ${l.as})`));
    said.push(`${r.remains ? 'Links taken out of it' : 'Not back in place'}: ${links}. They are in ${r.out.folder}.`);
  }
  if (r.leftover) said.push(`The links taken out of it are still in ${r.leftover}.`);
  return said.length > 0 ? `${said.join(' ')} (${r.reason})` : r.reason;
}

async function isThere(p: string): Promise<boolean> {
  try {
    await fs.promises.lstat(p);
    return true;
  } catch (err) {
    // only a plain "no such file" is a no: anything else must not be written over
    return (err as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

/** Links that were set aside: where each belongs, and its name in the set-aside folder. */
type SetAside = Array<{ rel: string; as: string }>;

/** Put links back where they were, over nothing. Returns the ones that could not be. */
async function putBack(dir: string, aside: string, taken: SetAside): Promise<SetAside> {
  const out: SetAside = [];
  for (const l of taken) {
    const home = path.join(dir, l.rel);
    try {
      // the deleter may have got as far as the folder it was in
      await fs.promises.mkdir(path.dirname(home), { recursive: true });
      if (await isThere(home)) out.push(l);
      else await patiently(() => fs.promises.rename(path.join(aside, l.as), home));
    } catch {
      out.push(l);
    }
  }
  return out;
}

/**
 * Delete a worktree folder, safely: set every link in the WHOLE tree aside (a
 * copied folder can carry one of its own at any depth, #1506 review), stop if
 * one cannot be, and only then delete.
 * `deleteFolder` is the caller's deleter (git's `worktree remove`), told which
 * links are out; it refuses by throwing. Then the links go back, UNLESS
 * `stillAWorktree` says that git has dropped it by now (it deletes the files and
 * its own record, and can still fail on the folder): nothing is built again in
 * what is left of it. Nor do they go back when it threw `StillDeleting`.
 */
export async function removeWorktreeFolder(
  dir: string,
  deleteFolder: (dir: string, out: readonly TakenOut[]) => Promise<void>,
  stillAWorktree: () => Promise<boolean> = () => Promise.resolve(true)
): Promise<FolderRemoval> {
  const taken: SetAside = [];
  let aside: string | null = null;

  const stop = async (why: NotRemoved['why'], reason: string): Promise<NotRemoved> => {
    if (!aside) return { removed: false, why, reason };
    const links = await putBack(dir, aside, taken);
    if (links.length > 0) return { removed: false, why, reason, out: { links, folder: aside } };
    // it is empty: `rmdir` takes nothing that has anything in it
    const gone = await removeEmptyFolder(aside);
    return { removed: false, why, reason, ...(gone ? {} : { leftover: aside }) };
  };
  /** Delete the set-aside entries, each as the link it is, then the empty folder: never anything recursive. */
  const drop = async (): Promise<{ leftover?: string }> => {
    if (!aside) return {};
    for (const { as } of taken) await removeLinkEntry(path.join(aside, as)).catch(() => {});
    return (await removeEmptyFolder(aside)) ? {} : { leftover: aside };
  };

  let rels: string[];
  try {
    rels = await walkLinks(dir, FULL_DEPTH, true);
  } catch (err) {
    return stop('link-left', messageOf(err));
  }
  for (const rel of rels) {
    try {
      // beside the worktree: on its drive, so a move stays a move, and out of git's reach
      const to = (aside ??= await fs.promises.mkdtemp(path.join(path.dirname(dir), `${clipCodeUnits(path.basename(dir), 60)}.links-`)));
      // a number and no more: a link's own name can be as long as a name may be
      const as = String(taken.length + 1);
      // the ENTRY is moved, never what it points at
      await patiently(() => fs.promises.rename(path.join(dir, rel), path.join(to, as)));
      taken.push({ rel, as });
    } catch (err) {
      return stop('link-left', `a linked folder could not be unlinked (${rel}): ${messageOf(err)}`);
    }
  }
  try {
    const held = aside ?? '';
    await deleteFolder(dir, taken.map((l) => ({ rel: l.rel, at: path.join(held, l.as) })));
  } catch (err) {
    const reason = messageOf(err);
    // it failed, but the folder is gone: putting links back would make it again
    if (!(await isThere(dir))) return { removed: false, why: 'delete-failed', reason, ...(await drop()) };
    if (err instanceof StillDeleting) {
      return { removed: false, why: 'delete-failed', reason, ...(aside ? { out: { links: taken, folder: aside } } : {}) };
    }
    if (await stillAWorktree()) return stop('delete-failed', reason);
    const names = await fs.promises.readdir(dir).catch(() => []);
    return {
      removed: false,
      why: 'folder-left',
      reason,
      remains: { folder: dir, names },
      ...(aside ? { out: { links: taken, folder: aside } } : {}),
    };
  }
  return { removed: true, ...(await drop()) };
}

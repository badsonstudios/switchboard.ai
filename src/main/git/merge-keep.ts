// What a merge into a folder somebody works in would cost them (issues 2355 and 2364), and
// the files that only a merge which does NOT go through would cost them.
// `GitService.mergeOverwrites` finds both; this file has the parts that need no git.
//
// Measured (git 2.51, `git merge --no-ff`):
//  - an ignored file is written over without a word, also through a junction;
//  - `merge --abort` deletes what the merge had brought. An ignored file with the very same
//    text, which the merge itself does not harm, is then gone;
//  - a merge git refuses by itself (exit 2) ends in a reset that puts a file marked
//    `assume-unchanged` back to the committed text, whether the branch touches it or not.
//
// Nobody can say beforehand that git will not refuse (another program may hold a file open), so the
// files of the last two kinds are copied before the merge starts. On the disk, for the app
// can end in the middle: the copies are then in `switchboard-kept` in the repository's `.git`.
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { looksBinary } from '../../shared/file-versions';

/** Above this a file is not compared with the text that comes, and counts as another one. */
export const SAME_TEXT_MAX_BYTES = 32 * 1024 * 1024;
/** The folder in the repository's `.git`. */
export const KEPT_DIR = 'switchboard-kept';

export interface MergeLosses {
  /** what the merge would write over: files and links (whole folders as one name) that git does not have */
  files: string[];
  /** files the merge changes, and the user has too, where git was told not to look at them */
  hidden: string[];
  /** safe from the merge itself, not from one that does not go through: `keepCopies` first */
  keep: string[];
  /** files that stay under the old name of a folder this side renamed, where git's own setting moves them or stops */
  strays: string[];
}

export interface Kept {
  dir: string;
  files: Array<{ rel: string; sum: string }>;
}

const blobId = (bytes: Buffer, length: number): string =>
  createHash(length === 64 ? 'sha256' : 'sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** Is this the text of that blob? Line ends do not count: git writes them the way the settings say. */
export function isBlob(bytes: Buffer, oid: string): boolean {
  if (blobId(bytes, oid.length) === oid) return true;
  if (!bytes.includes('\r\n') || looksBinary(bytes, bytes.length)) return false;
  return blobId(Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1'), oid.length) === oid;
}

/** Does this file hold the text of that blob? One that is too big, or cannot be read, does not. */
export async function holdsBlob(folder: string, rel: string, oid: string): Promise<boolean> {
  const p = path.join(folder, rel);
  try {
    const s = await fs.promises.lstat(p);
    return s.isFile() && s.size <= SAME_TEXT_MAX_BYTES && isBlob(await fs.promises.readFile(p), oid);
  } catch {
    return false;
  }
}

/** A plain file's text as one number. Null: there is none. Throws when it cannot be read. */
async function sumOf(p: string): Promise<string | null> {
  try {
    if (!(await fs.promises.lstat(p)).isFile()) throw new Error('not a plain file');
    const hash = createHash('sha256');
    await pipeline(fs.createReadStream(p), hash);
    return hash.digest('hex');
  } catch (e) {
    if (['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) return null;
    throw e;
  }
}

/** Copy these files into the repository's `.git`, each one checked. `failed`: the ones that could not be; no copy is left then. */
export async function keepCopies(gitDir: string, folder: string, rels: readonly string[]): Promise<Kept | { failed: string[] }> {
  if (rels.length === 0) return { dir: '', files: [] };
  let dir: string;
  try {
    await fs.promises.mkdir(path.join(gitDir, KEPT_DIR), { recursive: true });
    dir = await fs.promises.mkdtemp(path.join(gitDir, KEPT_DIR, 'merge-'));
  } catch {
    return { failed: [...rels] };
  }
  const files: Kept['files'] = [];
  const failed: string[] = [];
  for (const rel of rels) {
    const [from, to] = [path.join(folder, rel), path.join(dir, rel)];
    try {
      const sum = await sumOf(from);
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL);
      if (sum === null || (await sumOf(to)) !== sum) throw new Error('changed while it was copied');
      files.push({ rel, sum });
    } catch {
      failed.push(rel);
    }
  }
  if (failed.length === 0) return { dir, files };
  await dropCopies(dir);
  return { failed };
}

/** The folder with the copies goes, and the one it is in when that is empty. */
export async function dropCopies(dir: string): Promise<void> {
  if (dir === '') return;
  await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  await fs.promises.rmdir(path.dirname(dir)).catch(() => undefined);
}

/**
 * After a merge that did not go through: the files as they were. Written is only one that is
 * gone, or that `committed` says holds the committed text again; any other text is newer
 * than the copy, and somebody's. The names of those that could not be put back or looked at:
 * the copies then stay where they are.
 */
export async function putBack(
  folder: string,
  kept: Kept,
  committed: (rels: string[]) => Promise<Map<string, boolean> | null>
): Promise<string[]> {
  const left = new Set<string>();
  const other: Kept['files'] = [];
  const write = async ({ rel, sum }: Kept['files'][number], flags = 0): Promise<void> => {
    const p = path.join(folder, rel);
    try {
      await fs.promises.mkdir(path.dirname(p), { recursive: true });
      await fs.promises.copyFile(path.join(kept.dir, rel), p, flags);
      if ((await sumOf(p)) !== sum) left.add(rel);
    } catch {
      left.add(rel);
    }
  };
  for (const f of kept.files) {
    try {
      const now = await sumOf(path.join(folder, f.rel));
      if (now === null) await write(f, fs.constants.COPYFILE_EXCL);
      else if (now !== f.sum) other.push(f);
    } catch {
      left.add(f.rel);
    }
  }
  const says = other.length > 0 ? await committed(other.map((f) => f.rel)).catch(() => null) : null;
  for (const f of other) {
    const is = says?.get(f.rel);
    if (is === undefined) left.add(f.rel);
    else if (is) await write(f);
  }
  if (left.size === 0) await dropCopies(kept.dir);
  return [...left];
}

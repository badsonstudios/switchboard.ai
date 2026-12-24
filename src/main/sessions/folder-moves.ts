// Paths for a card whose folder was renamed or moved (issue 2190): is a folder
// really gone, where does the picker open, and where does something inside the
// old folder lie under the new one.
import fs from 'fs';
import path from 'path';
import { isInside, pathKey } from '../../shared/projects';
import { isPlausibleFolder } from './work-folder';

/**
 * `gone`: nothing is at this path. `drive-gone`: neither is the drive, the
 * network share or the mounted volume it is on, which may only be
 * disconnected. `there`: anything else. A folder that may not be read has not
 * moved, and a file in its place is not a missing folder.
 */
export type FolderState = 'there' | 'gone' | 'drive-gone';

const NOT_THERE = new Set(['ENOENT', 'ENOTDIR']);

/** The drive, share or mounted volume a path is on; `undefined` for the system's own `/`. */
export function volumeOf(folder: string): string | undefined {
  // a Windows path is judged by Windows' rules wherever this runs
  const win = /^[A-Za-z]:[\\/]|^[\\/]{2}[^\\/]/.test(folder);
  if (win) return path.win32.parse(folder).root;
  return /^\/(?:Volumes\/[^/]+|mnt\/[^/]+|media\/[^/]+\/[^/]+|run\/media\/[^/]+\/[^/]+)/.exec(folder)?.[0];
}

type Stat = (p: string) => unknown;

export function folderState(folder: string, stat: Stat = fs.statSync): FolderState {
  if (!isPlausibleFolder(folder)) return 'there';
  let missing: boolean;
  try {
    stat(folder);
    return 'there';
  } catch (err) {
    missing = NOT_THERE.has((err as NodeJS.ErrnoException).code ?? '');
  }
  const volume = volumeOf(folder);
  // a share that cannot be reached has codes of its own, so its root is asked
  // whatever the first answer was
  if (volume !== undefined && pathKey(volume) !== pathKey(folder)) {
    try {
      stat(volume);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (code !== 'EACCES' && code !== 'EPERM') return 'drive-gone';
    }
  } else if (volume !== undefined && missing) return 'drive-gone';
  return missing ? 'gone' : 'there';
}

/** One stat, false for anything that is not a folder we can see (#1616). */
export function isDirectorySync(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/** The nearest folder above `folder` that is there; `undefined` when none is. */
export async function nearestFolder(folder: unknown): Promise<string | undefined> {
  if (!isPlausibleFolder(folder)) return undefined;
  // nothing above it can be there either, and each question to a dead share takes seconds
  if (folderState(folder) === 'drive-gone') return undefined;
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    if (await isDirectory(at)) return at;
    if (path.dirname(at) === at) return undefined;
  }
}

const parts = (p: string): string[] => p.replace(/[\\/]+$/, '').split(/[\\/]/);

/** Where `p`, inside `from`, lies under `to`; `undefined` when it is not inside. */
export function mapInto(p: string, from: string, to: string): string | undefined {
  if (!isInside(p, from)) return undefined;
  const rest = parts(p).slice(parts(from).length);
  return rest.includes('..') ? undefined : path.join(to, ...rest);
}

/** `mapInto` for a path kept in `pathKey` form. */
export function mapKey(key: string, from: string, to: string): string {
  const mapped = mapInto(key, from, to);
  return mapped === undefined ? key : pathKey(mapped);
}

/**
 * The old place of a repository whose folder is now `newRoot`, when the card's
 * folder `from` became `to` somewhere inside it. `undefined` when the two do
 * not end the same way below it: then the repository as a whole did not move.
 */
export function oldRootOf(from: string, to: string, newRoot: string): string | undefined {
  if (!isInside(to, newRoot)) return undefined;
  const rest = parts(to).slice(parts(newRoot).length);
  const had = parts(from);
  if (rest.length === 0) return from;
  if (had.length <= rest.length || pathKey(had.slice(-rest.length).join('/')) !== pathKey(rest.join('/'))) return undefined;
  return had.slice(0, -rest.length).join(from.includes('\\') ? '\\' : '/');
}

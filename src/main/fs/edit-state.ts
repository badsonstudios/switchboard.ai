// Can this file be edited here, and which copy of it was read (E43 step 5, §5.37)?
//
// Said with the read, so the window never has to guess: a file that cannot come
// back as the same bytes is read-only from the start, not refused after an hour
// of typing.
import { createHash } from 'crypto';
import fs from 'fs';
import type { Stats } from 'fs';
import type { FileReadOk, FileVersion } from '../../shared/ipc/fs';
import { roundTrips } from './encode-text';
import type { WholeRead } from './read-file';
import { HOST_STYLE, isWithinRoot, type PathStyle } from './read-scope';

/**
 * How a place is compared where something is WRITTEN: to the letter. Both sides are
 * the disk's own spelling by then, and Windows can keep `proj` and `PROJ` as two
 * folders, side by side, in a folder that is set to.
 */
export const EXACT: PathStyle = { ...HOST_STYLE, caseInsensitive: false };

/** `notes.txt:hidden`: a second stream inside a file, on Windows. */
export function isStream(real: string): boolean {
  return process.platform === 'win32' && real.slice(2).includes(':');
}

export function hashOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function versionOf(bytes: Uint8Array, stat: Pick<Stats, 'mtimeMs'>): FileVersion {
  return { mtimeMs: stat.mtimeMs, size: bytes.length, hash: hashOf(bytes) };
}

/**
 * Is the file marked read-only: the attribute on Windows, no write bit on
 * Linux and macOS? Asked because a save REPLACES the file, which a folder
 * allows whatever the file itself says.
 */
export function markedReadOnly(stat: Pick<Stats, 'mode'>): boolean {
  return (stat.mode & 0o222) === 0;
}

/** The open session's folder `real` is in: the deepest one, when they nest. */
export function sessionRootOf(real: string, sessionRoots: readonly string[]): string | undefined {
  return sessionRoots
    .filter((root) => root !== real && isWithinRoot(root, real, EXACT))
    .sort((a, b) => b.length - a.length)[0];
}

/**
 * `real` and `sessionRoots` are both `ReadScope`'s answers. A path as it was
 * typed can be a short name, a link or another letter case of the same place, and
 * would be judged outside its own folder.
 */
export function describeEdit(
  real: string,
  read: WholeRead,
  sessionRoots: readonly string[],
  mayWrite: (file: string) => boolean = canWriteTo,
  heldBack: (file: string) => 'app-data' | null = () => null
): Pick<FileReadOk, 'edit' | 'editRefusal'> {
  const root = sessionRootOf(real, sessionRoots);
  if (!root) return { editRefusal: 'outside' };
  const held = heldBack(real);
  if (held) return { editRefusal: held };
  if (read.truncated) return { editRefusal: 'too-large' };
  if (markedReadOnly(read.stat) || isStream(real) || !mayWrite(real)) return { editRefusal: 'read-only' };
  if (!roundTrips(read.bytes, read.text, read.encoding, read.bom)) return { editRefusal: 'lossy' };
  return { edit: { root, version: versionOf(read.bytes, read.stat), bom: read.bom } };
}

function canWriteTo(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

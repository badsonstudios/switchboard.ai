// Open a path only if it is a regular file (#1744, shared since #1757).
//
// Written for the diff's working-tree read in #1744 and moved here in #1757 so
// the document viewer, document pictures and the Changes tab's line counts all
// ask the same question the same way. ONE copy: two copies of "is this safe to
// open" is one copy that can disagree with the other.
//
// ⚠️ **A PIPE, SOCKET OR DEVICE IS NEVER OPENED.** On Linux and macOS a plain
// read-only open of a FIFO waits for a writer, which parks one of libuv's four
// pool threads until one appears, and opening some devices does something (a
// serial line's control signals change). So the path is statted FIRST and
// anything that is not a regular file is refused without an open. The open is
// still non-blocking, for the thing swapped in between that stat and the open:
// `O_NONBLOCK` makes a FIFO's open return at once, the handle's own stat then
// refuses it, and `O_NOCTTY` keeps a terminal from becoming the app's
// controlling terminal. On a regular file neither flag changes anything, and
// Windows has neither (both are `undefined` there, so the flags are plain
// read-only). Opening a socket fails with `ENXIO`, which is the same "not a
// file" answer.
//
// The functions use `fs.promises` at call time rather than a destructured
// import, so a test that spies on `fs.promises.open` sees every open made here.
import fs from 'fs';

/** Read-only, and never blocking on what turns out to be a pipe or a terminal. */
export const REGULAR_FILE_OPEN_FLAGS =
  fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0) | (fs.constants.O_NOCTTY ?? 0);

/**
 * Why a path was not opened.
 *
 * - `missing`: nothing is there (`ENOENT`, or `ENOTDIR`: a parent became a file).
 * - `directory`: a folder is there (the stat says so; `EISDIR` is kept for any
 *   platform that refuses the open instead).
 * - `not-a-file`: a pipe, socket or device. Never opened.
 * - `unreadable`: something is there and would not open — locked by another
 *   program (`EBUSY` on Windows), permission denied, a disk error.
 *
 * Each caller maps these onto its own words: the diff calls a folder a
 * deletion, the viewer calls it not a file.
 */
export type RegularFileRefusal = 'missing' | 'directory' | 'not-a-file' | 'unreadable';

export type OpenedRegularFile =
  | { readonly ok: true; readonly handle: fs.promises.FileHandle; readonly stat: fs.Stats }
  | { readonly ok: false; readonly refusal: RegularFileRefusal };

/** Thrown-shaped errors from `fs` carry a string `code`. */
export function fsErrorCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : undefined;
}

/** A failed stat or open, as a refusal. */
export function refusalOf(err: unknown): RegularFileRefusal {
  const code = fsErrorCode(err);
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'missing';
  if (code === 'EISDIR') return 'directory';
  if (code === 'ENXIO') return 'not-a-file';
  return 'unreadable';
}

/** What a stat says, or null for a regular file. */
function refusalOfStat(stat: fs.Stats): RegularFileRefusal | null {
  if (stat.isDirectory()) return 'directory';
  if (!stat.isFile()) return 'not-a-file';
  return null;
}

/**
 * Open `file` for reading if, and only if, it is a regular file.
 *
 * On success the caller owns `handle` and must close it. `stat` is the HANDLE's
 * stat, not the path's: the path's stat is only the early refusal, and what is
 * read is what the handle describes.
 *
 * Never throws.
 */
export async function openRegularFile(file: string): Promise<OpenedRegularFile> {
  try {
    const early = refusalOfStat(await fs.promises.stat(file));
    if (early) return { ok: false, refusal: early };
  } catch (err) {
    return { ok: false, refusal: refusalOf(err) };
  }
  let handle: fs.promises.FileHandle;
  try {
    handle = await fs.promises.open(file, REGULAR_FILE_OPEN_FLAGS);
  } catch (err) {
    return { ok: false, refusal: refusalOf(err) };
  }
  try {
    const stat = await handle.stat();
    const swapped = refusalOfStat(stat);
    if (swapped) {
      await handle.close().catch(() => undefined);
      return { ok: false, refusal: swapped };
    }
    return { ok: true, handle, stat };
  } catch {
    // It opened, so it exists: a stat that fails after that is unreadable.
    await handle.close().catch(() => undefined);
    return { ok: false, refusal: 'unreadable' };
  }
}

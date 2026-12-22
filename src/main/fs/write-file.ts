// Saving a file edited in the app (E43 step 5, §5.37). The first channel that
// changes a user's file.
//
// A STRICT NARROWING OF `fs:read`. The three checks are `list-dir.ts`'s, on
// resolved real paths: the declared folder is in the read scope, so is the
// file, and the file is inside the folder. A fourth is new: the folder must be
// inside an open SESSION's folder. The read scope also holds files the user
// picked, the bundled manual, and instruction files the CLI reported; without
// it, declaring a picked file as its own folder would make that file writable.
// They are in `write-place.ts`, which every channel that changes something asks.
//
// NOTHING IS LOST SILENTLY. The bytes on disk are compared with the copy the
// text was made from, and anything else is `changed`: refused, not overwritten.
// What to do then is the clash guard's (step 6).
//
// THE FILE IS REPLACED WHOLE. The text goes into a copy beside it, flushed, and
// the copy is renamed over it. Whatever fails, and whenever, the file is the
// old one or the new one. It starts as a COPY so the mode, the Windows
// attributes and the streams beside the file come along. Not carried: a hard
// link (the other name keeps the old text) and permissions set on this one
// file by hand on Windows (it takes the folder's), nor ACLs and extended
// attributes on Linux and macOS.
//
// THE COPY IS WRITTEN THROUGH ONE HANDLE, checked to be the copy (step 6c's
// security review). Anything else that can write in the folder could otherwise put
// a link in its place, and have the user's save write the file that leads to: a
// way out of the folder for a program that is confined to it. Nothing is opened,
// owned or given a mode by name after that check.
//
// STILL OPEN, as in `list-dir.ts` and for its reason: the moment between the
// last check and the rename, for somebody who swaps the FOLDER for a link in it.
import { randomBytes } from 'crypto';
import { isUtf8 } from 'node:buffer';
import fs from 'fs';
import path from 'path';
import { clipCodeUnits } from '../../shared/clip-text';
import { errorText } from '../../shared/error-text';
import {
  MAX_FILE_READ_BYTES,
  FileTextEncoding,
  FileWriteRefusal,
  FileWriteRequest,
  FileWriteResult,
} from '../../shared/ipc/fs';
import { isOfferedTextEncoding } from '../../shared/text-encodings';
import type { Logger } from '../log/logger';
import { fsyncDir } from './durable-write';
import { hashOf, markedReadOnly, versionOf } from './edit-state';
import { encodeText, readsBackAs } from './encode-text';
import { fsErrorCode } from './open-regular-file';
import { isWithinRoot } from './read-scope';
import { fileToWrite, type Identity, type PlaceDeps } from './write-place';

/**
 * How long to wait before each new try at a rename another program blocked. On
 * Windows a virus scanner or an indexer holds a file for a moment after it is
 * written, and that is not worth an error message.
 */
export const RENAME_RETRY_MS: readonly number[] = [20, 50, 100, 200, 400];

const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);

export interface WriteFileDeps extends PlaceDeps {
  log: Logger;
  /** the one switch (`shared/edit-files.ts`), asked on every write */
  allowed: () => boolean;
  /** overridable for tests */
  cap?: number;
  copy?: (from: string, to: string) => Promise<void>;
  rename?: (from: string, to: string) => Promise<void>;
  retryMs?: readonly number[];
}

const refused = (reason: FileWriteRefusal): FileWriteResult => ({ ok: false, reason });

const isFileEncoding = (v: unknown): v is FileTextEncoding =>
  v === 'utf-16le' || v === 'utf-16be' || isOfferedTextEncoding(v);

/** What is done to one file happens one after another; each then sees what the last one left. */
const queues = new Map<string, Promise<unknown>>();

export async function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
  const before = queues.get(key) ?? Promise.resolve();
  const mine = before.then(run, run);
  queues.set(key, mine);
  try {
    return await mine;
  } finally {
    if (queues.get(key) === mine) queues.delete(key);
  }
}

/** the saves among them: a rename or a delete takes its turn too, and is not text that could be lost */
const saves = new Map<Promise<unknown>, string>();

/** folders that are being renamed or deleted, and the saves that wait for that */
const moving = new Set<{ readonly folder: string; readonly done: Promise<void> }>();
const waiting = new Set<Promise<unknown>>();

/** Is any save still on its way to the disk? */
export const savesRunning = (): boolean => saves.size + waiting.size > 0;

/** Resolves once none is. Never rejects. */
export async function savesLanded(): Promise<void> {
  while (savesRunning()) await Promise.allSettled([...saves.keys(), ...waiting]);
}

/**
 * For whoever renames or deletes `folder`: once this answers no save of a file in
 * there is running, and a new one waits until the answer is called. A save has a copy beside
 * its file for a moment, and would leave it behind.
 *
 * NOT IN `inTurn`: a save that waits for this turn would be waited for.
 */
export async function keepSavesOut(folder: string): Promise<() => void> {
  // and of no other file: one on a network drive that is gone can take for ever
  const inThere = (): Array<Promise<unknown>> =>
    [...saves].flatMap(([saving, real]) => (isWithinRoot(folder, real) ? [saving] : []));
  while (inThere().length > 0) await Promise.allSettled(inThere());
  let over = (): void => undefined;
  const mine = { folder, done: new Promise<void>((r) => (over = r)) };
  moving.add(mine);
  return () => {
    moving.delete(mine);
    over();
  };
}

/** Save `req.text`, or say why not. Never rejects. */
export async function writeDocument(req: unknown, deps: WriteFileDeps): Promise<FileWriteResult> {
  if (!deps.allowed()) return refused('off');
  const { text, encoding, bom, base } = (req ?? {}) as Partial<FileWriteRequest>;
  if (typeof text !== 'string' || typeof base !== 'string' || typeof bom !== 'boolean' || !isFileEncoding(encoding)) {
    return refused('invalid-path');
  }
  const cap = deps.cap ?? MAX_FILE_READ_BYTES;

  const place = whereToWrite(req, deps);
  if ('reason' in place) return refused(place.reason);
  const { real } = place;
  const held = [...moving].find(({ folder }) => isWithinRoot(folder, real));
  if (held) {
    const later = held.done.then(() => writeDocument(req, deps));
    waiting.add(later);
    try {
      return await later;
    } finally {
      waiting.delete(later);
    }
  }

  // every byte is at least half a character in the widest encoding, so this
  // refuses nothing the check on the bytes below would allow
  if (text.length > cap) return refused('too-large');
  // UTF-16 with no mark is not recognised as text when it is read again
  const mark = bom || encoding === 'utf-16le' || encoding === 'utf-16be';
  const encoded = encodeText(text, encoding, mark);
  if (!encoded.ok) return { ok: false, reason: 'unencodable', char: encoded.char, line: encoded.line };
  const { bytes } = encoded;
  if (bytes.length > cap) return refused('too-large');
  // Read again, these bytes must be this text. Two ways they are not: a mark at
  // the front of the text itself, and an older encoding whose bytes happen to
  // be valid UTF-8, which is what the next read would take them for.
  const misread = encoding !== 'utf-8' && !mark && isUtf8(bytes) && bytes.toString('utf8') !== text;
  if (misread || readsBackAs(bytes, encoding, mark) !== text) return refused('unencodable');

  // Asked again just before the rename, all of it: a session can close meanwhile
  const samePlace = (): boolean => {
    const again = whereToWrite(req, deps);
    return 'real' in again && again.real === real;
  };
  const saving = inTurn(real, () => replaceContents(real, bytes, base, samePlace, cap, deps));
  saves.set(saving, real);
  try {
    return await saving;
  } finally {
    saves.delete(saving);
  }
}

/** The real file a request may write to, or why there is none. */
function whereToWrite(req: unknown, deps: WriteFileDeps): { real: string } | { reason: FileWriteRefusal } {
  if (!deps.allowed()) return { reason: 'off' };
  const { root, path: target } = (req ?? {}) as Partial<FileWriteRequest>;
  return fileToWrite(root, target, deps);
}

/** the copy's name starts with the file's own, so a rule that ignores `.env.*` in git covers it */
const NAME_IN_COPY = 60;
/** a copy this old was left by a save that never ended: the app was killed in the middle of one */
const LEFT_BEHIND_MS = 24 * 60 * 60_000;

/** the copies of saves that are running now: one of an old file is as old as that file */
const inUse = new Set<string>();

function copyPrefix(real: string): string {
  return `${clipCodeUnits(path.basename(real), NAME_IN_COPY)}.switchboard-`;
}

/** Take away the copies an earlier save of this same file never got to rename. */
async function sweepOldCopies(real: string): Promise<void> {
  const prefix = copyPrefix(real);
  const dir = path.dirname(real);
  try {
    for (const name of await fs.promises.readdir(dir)) {
      if (!name.startsWith(prefix) || !/^[0-9a-f]{12}\.tmp$/.test(name.slice(prefix.length))) continue;
      const at = path.join(dir, name);
      if (inUse.has(at)) continue;
      const stat = await fs.promises.lstat(at);
      if (stat.isFile() && Date.now() - stat.mtimeMs > LEFT_BEHIND_MS) await fs.promises.rm(at, { force: true });
    }
  } catch {
    // tidying: the save itself is done
  }
}

/** Is `name` still the very file we made there? */
async function stillOurs(name: string, ours: Identity): Promise<boolean> {
  const now = await fs.promises.lstat(name, { bigint: true });
  return now.isFile() && now.ino === ours.ino && now.dev === ours.dev;
}

/**
 * The copy, open for writing and checked to be the copy: an ordinary file with no
 * other name, and the one its name leads to. Null when somebody put something else
 * there; nothing has been written to it then.
 */
async function openCopy(tmp: string): Promise<{ handle: fs.promises.FileHandle; id: Identity } | null> {
  const flags = fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
  const handle = await fs.promises.open(tmp, flags);
  try {
    const id = await handle.stat({ bigint: true });
    // a filesystem that does not count names says 0 or 1
    if (id.isFile() && id.nlink <= 1n && (await stillOurs(tmp, id))) return { handle, id };
  } catch (err) {
    await handle.close().catch(() => undefined);
    throw err;
  }
  await handle.close().catch(() => undefined);
  return null;
}

async function replaceContents(
  real: string,
  bytes: Buffer,
  base: string,
  samePlace: () => boolean,
  cap: number,
  deps: WriteFileDeps
): Promise<FileWriteResult> {
  const rename = deps.rename ?? ((a: string, b: string) => fs.promises.rename(a, b));
  const copy = deps.copy ?? ((a: string, b: string) => fs.promises.copyFile(a, b, fs.constants.COPYFILE_EXCL));
  const tmp = path.join(path.dirname(real), `${copyPrefix(real)}${randomBytes(6).toString('hex')}.tmp`);
  let made = false;
  let open: fs.promises.FileHandle | null = null;
  inUse.add(tmp);
  try {
    const found = await readForWriting(real, cap);
    if ('reason' in found) return refused(found.reason);
    if (hashOf(found.bytes) !== base) return refused('changed');

    // EXCL: a name somebody planted is never written through
    await copy(real, tmp);
    made = true;
    const ours = await openCopy(tmp);
    if (!ours) {
      deps.log.warn('fs:write stopped: something else was put in the place of its copy', { path: real });
      return refused('failed');
    }
    const { handle } = ours;
    open = handle;
    await keepOwner(handle, found.stat);
    await handle.truncate(0);
    await handle.writeFile(bytes);
    await handle.sync();
    const version = versionOf(bytes, await handle.stat());
    // Windows may refuse to rename an open file, and never gives a file's number out
    // again. Elsewhere it is given out again at once, so the copy stays open until it
    // is in place: another file cannot be taken for it (`stillOurs`).
    if (process.platform === 'win32') {
      open = null;
      await handle.close();
    }

    const waits = deps.retryMs ?? RENAME_RETRY_MS;
    for (let attempt = 0; ; attempt += 1) {
      const now = await fs.promises.stat(real);
      if (now.mtimeMs !== found.stat.mtimeMs || now.size !== found.stat.size || now.ino !== found.stat.ino) {
        return refused('changed');
      }
      if (!samePlace()) return refused('out-of-scope');
      if (!(await stillOurs(tmp, ours.id))) return refused('failed');
      try {
        await rename(tmp, real);
        made = false;
        break;
      } catch (err) {
        if (!HELD.has(fsErrorCode(err) ?? '')) throw err;
        if (attempt >= waits.length) {
          deps.log.warn('fs:write could not replace the file', { path: real, error: errorText(err) });
          return refused('busy');
        }
        await new Promise((r) => setTimeout(r, waits[attempt]));
      }
    }
    fsyncDir(path.dirname(real));
    await sweepOldCopies(real);
    return { ok: true, version };
  } catch (err) {
    if (fsErrorCode(err) === 'ENOENT') return refused('not-found');
    deps.log.warn('fs:write failed', { path: real, error: errorText(err) });
    return refused('failed');
  } finally {
    await open?.close().catch(() => undefined);
    if (made) await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
    inUse.delete(tmp);
  }
}

/**
 * The file as it is on disk, through a handle opened FOR WRITING: that is what
 * asks the disk whether this user may change it, and whether another program
 * has it locked. Nothing is written through it.
 */
async function readForWriting(
  real: string,
  cap: number
): Promise<{ bytes: Buffer; stat: fs.Stats } | { reason: FileWriteRefusal }> {
  // statted first, as in `open-regular-file.ts`: a pipe is never opened
  const early = await fs.promises.stat(real);
  if (!early.isFile()) return { reason: 'not-a-file' };
  if (markedReadOnly(early)) return { reason: 'read-only' };
  let handle: fs.promises.FileHandle;
  try {
    const flags = fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
    handle = await fs.promises.open(real, flags);
  } catch (err) {
    const code = fsErrorCode(err);
    if (code === 'EBUSY') return { reason: 'busy' };
    if (code === 'EPERM' || code === 'EACCES') return { reason: 'read-only' };
    if (code === 'ELOOP') return { reason: 'out-of-scope' };
    throw err;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return { reason: 'not-a-file' };
    // a file that was loaded whole was under the cap
    if (stat.size > cap) return { reason: 'changed' };
    return { bytes: await handle.readFile(), stat };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Linux and macOS: the copy belongs to whoever saved it; give it back if we may. */
async function keepOwner(copy: fs.promises.FileHandle, was: fs.Stats): Promise<void> {
  if (process.platform === 'win32') return;
  try {
    const now = await copy.stat();
    if (now.uid !== was.uid || now.gid !== was.gid) await copy.chown(was.uid, was.gid);
    if (now.mode !== was.mode) await copy.chmod(was.mode & 0o7777);
  } catch {
    // not ours to give away: the save still stands, under this user's name
  }
}

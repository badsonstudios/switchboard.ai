// Saving a file edited in the app (E43 step 5, §5.37). The first channel that
// changes a user's file.
//
// A STRICT NARROWING OF `fs:read`. The three checks are `list-dir.ts`'s, on
// resolved real paths: the declared folder is in the read scope, so is the
// file, and the file is inside the folder. A fourth is new: the folder must be
// inside an open SESSION's folder. The read scope also holds files the user
// picked, the bundled manual, and instruction files the CLI reported; without
// it, declaring a picked file as its own folder would make that file writable.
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
// file by hand on Windows (it takes the folder's).
//
// STILL OPEN, as in `list-dir.ts` and for its reason: the moment between the
// last check and the rename. Somebody who can use it can already write in the
// folder.
import { randomBytes } from 'crypto';
import { isUtf8 } from 'node:buffer';
import fs from 'fs';
import path from 'path';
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
import { isWithinRoot, ReadScope } from './read-scope';

/**
 * How long to wait before each new try at a rename another program blocked. On
 * Windows a virus scanner or an indexer holds a file for a moment after it is
 * written, and that is not worth an error message.
 */
export const RENAME_RETRY_MS: readonly number[] = [20, 50, 100, 200, 400];

const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);

export interface WriteFileDeps {
  scope: ReadScope;
  log: Logger;
  /** the one switch (`shared/edit-files.ts`), asked on every write */
  allowed: () => boolean;
  /** overridable for tests */
  cap?: number;
  rename?: (from: string, to: string) => Promise<void>;
  retryMs?: readonly number[];
}

const refused = (reason: FileWriteRefusal): FileWriteResult => ({ ok: false, reason });

const isFileEncoding = (v: unknown): v is FileTextEncoding =>
  v === 'utf-16le' || v === 'utf-16be' || isOfferedTextEncoding(v);

/** Writes to one file happen one after another; each then sees what the last one left. */
const queues = new Map<string, Promise<unknown>>();

async function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
  const before = queues.get(key) ?? Promise.resolve();
  const mine = before.then(run, run);
  queues.set(key, mine);
  try {
    return await mine;
  } finally {
    if (queues.get(key) === mine) queues.delete(key);
  }
}

/** Is any save still on its way to the disk? */
export const savesRunning = (): boolean => queues.size > 0;

/** Resolves once none is. Never rejects. */
export async function savesLanded(): Promise<void> {
  while (queues.size > 0) await Promise.allSettled([...queues.values()]);
}

/** Save `req.text`, or say why not. Never rejects. */
export async function writeDocument(req: unknown, deps: WriteFileDeps): Promise<FileWriteResult> {
  if (!deps.allowed()) return refused('off');
  const { root, path: target, text, encoding, bom, base } = (req ?? {}) as Partial<FileWriteRequest>;
  if (typeof text !== 'string' || typeof base !== 'string' || typeof bom !== 'boolean' || !isFileEncoding(encoding)) {
    return refused('invalid-path');
  }
  const cap = deps.cap ?? MAX_FILE_READ_BYTES;

  const inFolder = deps.scope.resolve(root);
  if (!inFolder.ok) return refused(inFolder.reason === 'unreadable' ? 'failed' : inFolder.reason);
  if (!deps.scope.sessionRoots().some((r) => isWithinRoot(r, inFolder.path))) return refused('out-of-scope');
  const file = deps.scope.resolve(target);
  if (!file.ok) return refused(file.reason === 'unreadable' ? 'failed' : file.reason);
  const real = file.path;
  if (real === inFolder.path || !isWithinRoot(inFolder.path, real)) return refused('out-of-scope');
  // `notes.txt:hidden` is a second stream inside a file, on Windows
  if (process.platform === 'win32' && real.slice(2).includes(':')) return refused('invalid-path');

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

  // Asked again just before the rename: still the same file, still in there?
  const samePlace = (): boolean => {
    const again = deps.scope.resolve(target);
    return again.ok && again.path === real;
  };
  return inTurn(real, () => replaceContents(real, bytes, base, samePlace, cap, deps));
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
  const tmp = path.join(path.dirname(real), `.switchboard-${randomBytes(6).toString('hex')}.tmp`);
  let made = false;
  try {
    const found = await readForWriting(real, cap);
    if ('reason' in found) return refused(found.reason);
    if (hashOf(found.bytes) !== base) return refused('changed');

    // EXCL: a name somebody planted is never written through
    await fs.promises.copyFile(real, tmp, fs.constants.COPYFILE_EXCL);
    made = true;
    await keepOwner(tmp, found.stat);
    const handle = await fs.promises.open(tmp, 'r+');
    let version;
    try {
      await handle.truncate(0);
      await handle.writeFile(bytes);
      await handle.sync();
      version = versionOf(bytes, await handle.stat());
    } finally {
      await handle.close();
    }

    const waits = deps.retryMs ?? RENAME_RETRY_MS;
    for (let attempt = 0; ; attempt += 1) {
      const now = await fs.promises.stat(real);
      if (now.mtimeMs !== found.stat.mtimeMs || now.size !== found.stat.size || now.ino !== found.stat.ino) {
        return refused('changed');
      }
      if (!samePlace()) return refused('out-of-scope');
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
    return { ok: true, version };
  } catch (err) {
    if (fsErrorCode(err) === 'ENOENT') return refused('not-found');
    deps.log.warn('fs:write failed', { path: real, error: errorText(err) });
    return refused('failed');
  } finally {
    if (made) await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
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
async function keepOwner(tmp: string, was: fs.Stats): Promise<void> {
  if (process.platform === 'win32') return;
  try {
    const now = await fs.promises.stat(tmp);
    if (now.uid !== was.uid || now.gid !== was.gid) await fs.promises.chown(tmp, was.uid, was.gid);
    if (now.mode !== was.mode) await fs.promises.chmod(tmp, was.mode & 0o7777);
  } catch {
    // not ours to give away: the save still stands, under this user's name
  }
}

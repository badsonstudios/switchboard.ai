// Making, renaming and throwing away files and folders (E43 step 8, §5.37).
//
// WHERE is `write-place.ts`'s, the same answer a save gets. This file is about
// HOW, and there are two promises.
//
// NOTHING IS EVER OVERWRITTEN. Checking that a name is free and then using it
// leaves a moment for somebody else to take it, and Node's `rename` replaces a
// file without a word. So a file gets its name by LINKING, which fails if the name
// is taken, in one step: a new one is made beside its place under a name nobody
// would use, and a rename links the new name and then takes away the old. (`open`
// with `wx` is not that: on Windows it writes THROUGH a link that leads nowhere,
// and makes a file wherever the link says.) What cannot be linked, a folder, a link,
// a file on a memory stick, first takes the name with something empty of ours
// (`claim`) and then goes over that. What is left is a PROGRAM that puts its own
// file in the place of our empty one in the instant before the last step.
//
// A SCANNER OPENS WHAT APPEARS, some without letting anybody rename or delete it
// meanwhile. So every step after the first is tried again BY ITSELF, and a name that
// has its file is never taken away again because a later step failed.
//
// NOTHING IS EVER DELETED. `shell.trashItem` or nothing. On Windows Electron stops
// the shell when an item cannot go in the bin (a network drive, a bin that is off
// or too small), and on Linux and macOS it answers no. Either way: left, and said.
// The old name of a renamed file is taken away only once the file is known by it
// (`takeAway`): another program can have saved a new one under it by then.
//
// THE CHECK CANNOT BE RACED ON WINDOWS. A file held open keeps every folder above it
// where it is, so none can be swapped for a link between the check and the act
// (`holdFolder`; not where this user may make no file). Elsewhere that moment is as open as it is in `list-dir.ts`: a
// folder swapped in it would have an entry of the same name renamed, or put in the
// bin, where the link leads. Nothing would be deleted or replaced there either.
import { randomBytes } from 'crypto';
import fs from 'fs';
import path from 'path';
import { errorText } from '../../shared/error-text';
import { fileNameProblem } from '../../shared/file-name';
import type { FileVersion, FileWriter } from '../../shared/ipc/fs';
import {
  MAX_TRASH_PATHS,
  type FileCreateRequest,
  type FileCreateResult,
  type FileOpRefusal,
  type FileOpRefused,
  type FileRenameRequest,
  type FileRenameResult,
  type FileTrashOne,
  type FileTrashRequest,
  type FileTrashResult,
} from '../../shared/ipc/file-ops';
import type { Logger } from '../log/logger';
import { versionOf } from './edit-state';
import { fsErrorCode } from './open-regular-file';
import { inTurn, keepSavesOut, RENAME_RETRY_MS } from './write-file';
import { entryToChange, folderToFill, lookAt, sameFile, type Entry, type Identity, type PlaceDeps } from './write-place';

/** Another program has it. On Windows a scanner does, for a moment after a write. */
const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);
/** This disk has no hard links: a memory stick, some network drives. */
const NO_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EINVAL', 'EMLINK', 'EXDEV', 'EISDIR', 'UNKNOWN']);

/** How long the bin may take. It is a rename: past this the shell is waiting for something. */
export const TRASH_ANSWER_MS = 15_000;
/** deletes on their way to the bin at once */
const TRASH_AT_ONCE = 4;
/** how long looking at what is asked for may keep the main process from anything else */
const LOOK_MS = 20;

const WINDOWS = process.platform === 'win32';

export interface FileOpsDeps extends PlaceDeps {
  log: Logger;
  /** the one switch (`shared/edit-files.ts`), asked every time */
  allowed: () => boolean;
  /** `shell.trashItem`: resolves when it is in the bin, rejects when it is not */
  trashItem: (real: string) => Promise<void>;
  /** the sessions writing this file, or a file in this folder, at this moment */
  holdersIn?: (real: string) => readonly FileWriter[];
  /** let go of our own watches in this folder (they pin it on Windows); call the answer to take them up again */
  release?: (real: string) => () => void;
  /** it goes by another name now */
  moved?: (from: string, to: string) => void;
  /** overridable for tests */
  platform?: NodeJS.Platform;
  retryMs?: readonly number[];
  answerMs?: number;
  link?: (from: string, to: string) => void;
}

const refused = (reason: FileOpRefusal): FileOpRefused => ({ ok: false, reason });
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const platformOf = (deps: FileOpsDeps): NodeJS.Platform => deps.platform ?? process.platform;

/** What a failed step means to the person who asked. */
function refusalFor(err: unknown): FileOpRefusal {
  const code = fsErrorCode(err) ?? '';
  if (code === 'EEXIST' || code === 'ENOTEMPTY') return 'exists';
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'not-found';
  if (code === 'ENAMETOOLONG') return 'name-too-long';
  return HELD.has(code) ? 'busy' : 'failed';
}

/** Try again while another program has it. `attempt` checks everything again itself. */
async function whileHeld<T>(deps: FileOpsDeps, attempt: () => T): Promise<T> {
  const waits = deps.retryMs ?? RENAME_RETRY_MS;
  for (let n = 0; ; n += 1) {
    try {
      return attempt();
    } catch (err) {
      if (!HELD.has(fsErrorCode(err) ?? '') || n >= waits.length) throw err;
    }
    await wait(waits[n]);
  }
}

const taken = (): NodeJS.ErrnoException => Object.assign(new Error('the name is taken'), { code: 'EEXIST' });
const replaced = (): NodeJS.ErrnoException => Object.assign(new Error('it was replaced'), { code: 'ENOENT' });

/** a name nobody would use, for the moment something needs one */
const privateName = (dir: string): string => path.join(dir, `.switchboard-${randomBytes(6).toString('hex')}.tmp`);

/** no sharing at all (libuv's UV_FS_O_EXLOCK), and gone once it is closed (O_TEMPORARY): Node does not name them */
const HOLD = 0x10000000 | 0x40;

/**
 * Keep `dir`, a resolved folder, and every folder above it where they are until the
 * answer is called: Windows renames no folder that has an open file in it, and this
 * one cannot be moved out of the way. Throws when `dir` is not where it says.
 * Nothing is held where this user may make no file: they may still delete there.
 */
function holdFolder(dir: string): () => void {
  // nothing above a drive's root can be swapped, and not everybody may make a file there
  if (!WINDOWS || path.dirname(dir) === dir) return () => undefined;
  const { O_CREAT, O_EXCL, O_RDWR } = fs.constants;
  const at = privateName(dir);
  let handle: number;
  try {
    handle = fs.openSync(at, O_CREAT | O_EXCL | O_RDWR | HOLD);
  } catch (err) {
    // nobody else can have this name open, so it is not held: it is not allowed
    if (HELD.has(fsErrorCode(err) ?? '')) return () => undefined;
    throw err;
  }
  try {
    // made through a link that was put there just now, it is somewhere else
    if (fs.realpathSync.native(at) !== at) throw replaced();
  } catch (err) {
    fs.closeSync(handle);
    throw err;
  }
  return () => fs.closeSync(handle);
}

/** when tidying up that somebody's open file was in the way of is tried again, after the usual waits */
const LATER_MS = [1000, 5000, 30_000];

/** Do `tidy` now, or as soon as nobody has the file open. It must look again itself. */
function soon(tidy: () => void, waits: readonly number[] = [...RENAME_RETRY_MS, ...LATER_MS]): void {
  try {
    tidy();
  } catch {
    if (waits.length > 0) setTimeout(() => soon(tidy, waits.slice(1)), waits[0]).unref();
  }
}

/** Remove `aside`, a private name of the file `ours`. */
const clear = (aside: string, ours: Identity): void =>
  soon(() => {
    const now = lookAt(aside);
    if (now && !now.isDirectory() && sameFile(now, ours)) fs.unlinkSync(aside);
  });

const isStill = (name: string, ours: Identity): boolean => {
  const now = lookAt(name);
  return !!now && sameFile(now, ours);
};

/**
 * Take away `name`, one of the names of the file `ours`, which has the name `other`
 * too (null: it need not). False when either is not so (any more), and then nothing has changed. Throws
 * when somebody has it open. It is looked at once more under a name only we know,
 * where nobody can swap it before it goes.
 */
function takeAway(name: string, other: string | null, ours: Identity, deps: FileOpsDeps): boolean {
  if (!isStill(name, ours)) return false;
  const aside = privateName(path.dirname(name));
  fs.renameSync(name, aside);
  const moved = lookAt(aside);
  if (!moved) return true;
  if (sameFile(moved, ours) && (other === null || isStill(other, ours))) {
    clear(aside, ours);
    return true;
  }
  // somebody else's after all, or its last name: back it goes, unless they have the name again already
  try {
    if (moved.isFile()) {
      fs.linkSync(aside, name);
      clear(aside, moved);
    } else if (!lookAt(name)) fs.renameSync(aside, name);
  } catch (err) {
    deps.log.warn('a file was moved aside and could not be put back', { path: name, aside, error: errorText(err) });
  }
  return false;
}

/** Take the free name `name` with an empty file, or throw. */
function claimFile(name: string): fs.BigIntStats {
  // a link that leads nowhere would be written through
  if (lookAt(name)) throw taken();
  const handle = fs.openSync(name, 'wx');
  try {
    return fs.fstatSync(handle, { bigint: true });
  } finally {
    fs.closeSync(handle);
  }
}

// ---------------------------------------------------------------------------
// make

/** Make an empty file or a folder, or say why not. Never throws. */
export function createEntry(req: unknown, deps: FileOpsDeps): FileCreateResult {
  if (!deps.allowed()) return refused('off');
  const { root, dir, name, kind } = (req ?? {}) as Partial<FileCreateRequest>;
  if (typeof name !== 'string' || (kind !== 'file' && kind !== 'dir')) return refused('invalid-path');
  const problem = fileNameProblem(name, platformOf(deps));
  if (problem) return refused(problem);
  const place = (): ReturnType<typeof folderToFill> => folderToFill(root, dir, name, deps);
  const at = place();
  if ('reason' in at) return refused(at.reason);
  const target = path.join(at.real, name);
  const stillThere = (): boolean => {
    const again = place();
    return 'real' in again && again.real === at.real;
  };
  let letGo: (() => void) | undefined;
  try {
    letGo = holdFolder(at.real);
    if (!stillThere()) return refused('out-of-scope');
    if (lookAt(target)) return refused('exists');
    if (kind === 'dir') {
      // fails on any name that is taken, a link that leads nowhere included
      fs.mkdirSync(target);
      if (stillThere()) return { ok: true, path: target };
      fs.rmdirSync(target); // still empty, and not where it was meant to be
      return refused('out-of-scope');
    }
    return makeFile(target, stillThere, deps);
  } catch (err) {
    const reason = refusalFor(err);
    if (reason === 'failed') deps.log.warn('fs:create failed', { path: target, error: errorText(err) });
    return refused(reason);
  } finally {
    letGo?.();
  }
}

function makeFile(target: string, stillThere: () => boolean, deps: FileOpsDeps): FileCreateResult {
  const tmp = privateName(path.dirname(target));
  const handle = fs.openSync(tmp, 'wx');
  let ours: fs.BigIntStats | undefined;
  try {
    ours = fs.fstatSync(handle, { bigint: true });
    // made where it was meant to be? (On Windows the folder is held, and it is.)
    const there = lookAt(tmp);
    if (!there || !sameFile(there, ours) || !stillThere()) return refused('out-of-scope');
    try {
      (deps.link ?? fs.linkSync)(tmp, target);
    } catch (err) {
      if (!NO_LINKS.has(fsErrorCode(err) ?? '')) throw err;
      claimFile(target); // empty already, and that is all it has to be
      return { ok: true, path: target, version: versionOf(new Uint8Array(), fs.lstatSync(target)) };
    }
    const version: FileVersion = versionOf(new Uint8Array(), fs.fstatSync(handle));
    return { ok: true, path: target, version };
  } finally {
    fs.closeSync(handle);
    if (ours) clear(tmp, ours);
  }
}

// ---------------------------------------------------------------------------
// rename

/** Give an entry another name in the folder it is in, or say why not. Never rejects. */
export async function renameEntry(req: unknown, deps: FileOpsDeps): Promise<FileRenameResult> {
  if (!deps.allowed()) return refused('off');
  const { root, path: target, name } = (req ?? {}) as Partial<FileRenameRequest>;
  if (typeof name !== 'string') return refused('invalid-path');
  const problem = fileNameProblem(name, platformOf(deps));
  if (problem) return refused(problem);
  const asked = entryToChange(root, target, 'rename', deps);
  if ('reason' in asked) return refused(asked.reason);
  const { real } = asked;
  const to = path.join(path.dirname(real), name);
  if (to === real) return { ok: true, from: real, path: real };

  const folder = asked.stat.isDirectory();
  const letSavesIn = folder ? await keepSavesOut(real) : undefined;
  try {
    return await inTurn(real, () => renameInTurn(req as FileRenameRequest, real, to, folder, deps));
  } finally {
    letSavesIn?.();
  }
}

async function renameInTurn(
  { root, path: target, name }: FileRenameRequest,
  real: string,
  to: string,
  folder: boolean,
  deps: FileOpsDeps
): Promise<FileRenameResult> {
  // looked at again: a save that was running has put another file in its place
  const entry = entryToChange(root, target, 'rename', deps);
  if ('reason' in entry) return refused(entry.reason);
  if (entry.real !== real || entry.stat.isDirectory() !== folder) return refused('not-found');
  const retake = deps.release?.(real);
  let letGo: (() => void) | undefined;
  try {
    const begun = await whileHeld(deps, (): FileOpRefused | (() => Promise<void>) => {
      letGo ??= holdFolder(path.dirname(real));
      const now = entryToChange(root, target, 'rename', deps);
      if ('reason' in now) return refused(now.reason);
      if (now.real !== real || !sameFile(now.stat, entry.stat)) return refused('not-found');
      // where it lands counts as well as where it was
      const lands = folderToFill(root, path.dirname(real), name, deps);
      if ('reason' in lands) return refused(lands.reason);
      const by = deps.holdersIn?.(real) ?? [];
      if (by.length > 0) return { ok: false, reason: 'session-writing', by: by.map((w) => w.name) };
      return beginMove(now, to, deps);
    });
    if (typeof begun !== 'function') return begun;
    await begun();
    deps.moved?.(real, to);
    return { ok: true, from: real, path: to };
  } catch (err) {
    const reason = refusalFor(err);
    const by = deps.holdersIn?.(real) ?? [];
    if (reason === 'busy' && by.length > 0) return { ok: false, reason: 'session-writing', by: by.map((w) => w.name) };
    if (reason === 'failed' || reason === 'busy') {
      deps.log.warn('fs:rename failed', { path: real, name, error: errorText(err) });
    }
    return refused(reason);
  } finally {
    letGo?.();
    retake?.();
  }
}

/**
 * Another spelling of the name it has: `readme.md` to `README.md` where those are one
 * file. Two hard links are one file as well, but those are two names.
 */
function onlyRespelled({ real, stat }: Entry, to: string): boolean {
  const fold = (p: string): string => path.basename(p).normalize('NFC').toLowerCase();
  if (fold(real) !== fold(to)) return false;
  const there = lookAt(to);
  return !!there && sameFile(there, stat) && !fs.readdirSync(path.dirname(to)).includes(path.basename(to));
}

/**
 * The part of a rename that may be tried again from the start, up to where `to` is
 * ours. The answer does the rest, and is called once.
 */
function beginMove(entry: Entry, to: string, deps: FileOpsDeps): () => Promise<void> {
  const { real, stat } = entry;
  // Renamed to the name it has: nothing changes, and Windows refuses it when it may
  // not go or somebody has it. Asked before there is a second name to take back.
  if (WINDOWS) fs.renameSync(real, real);
  if (onlyRespelled(entry, to)) {
    fs.renameSync(real, to);
    return () => Promise.resolve();
  }
  if (stat.isFile()) {
    try {
      (deps.link ?? fs.linkSync)(real, to);
      return () => dropOldName(entry, to, deps);
    } catch (err) {
      if (!NO_LINKS.has(fsErrorCode(err) ?? '')) throw err;
    }
  }
  const empty = claim(to, stat.isDirectory());
  return () => goOver(entry, to, empty, deps);
}

/** `to` is a second name of the file: take away the first. */
async function dropOldName({ real, stat }: Entry, to: string, deps: FileOpsDeps): Promise<void> {
  const made = lookAt(to);
  if (!made || !sameFile(made, stat)) {
    // Either another file was put in the place of ours before it got this second
    // name, which is then ours to take back, or somebody has this name now.
    if (!made || !isStill(real, made)) throw taken();
    soon(() => void takeAway(to, real, made, deps));
    throw replaced();
  }
  try {
    if (await whileHeld(deps, () => takeAway(real, to, stat, deps))) return;
  } catch (err) {
    // it has both names still, so the new one goes, as soon as it can
    soon(() => void takeAway(to, real, stat, deps));
    throw err;
  }
  const there = lookAt(real);
  // it is called `to`, and nothing else is there: somebody took the old name away
  if (!there) return;
  if (sameFile(there, stat)) throw taken(); // and `to` is somebody else's
  // Saved again meanwhile: that one stays. What it took the place of has no use for a name.
  soon(() => void takeAway(to, null, stat, deps));
  throw replaced();
}

/**
 * Take the free name `to` with something empty, for what cannot be linked: an empty
 * file for anything on Windows, where only a file can be gone over; elsewhere a folder
 * goes over an empty folder and over nothing else. Null where that is not allowed.
 */
function claim(to: string, folder: boolean): fs.BigIntStats | null {
  try {
    if (!folder || WINDOWS) return claimFile(to);
    fs.mkdirSync(to);
    return lookAt(to);
  } catch (err) {
    if (HELD.has(fsErrorCode(err) ?? '')) return null;
    throw err;
  }
}

const isWritten = (real: string, deps: FileOpsDeps): boolean => (deps.holdersIn?.(real) ?? []).length > 0;

/** Rename over `empty`, which has the name for us. */
async function goOver({ real, stat }: Entry, to: string, empty: fs.BigIntStats | null, deps: FileOpsDeps): Promise<void> {
  if (empty) {
    const stillOurs = (): boolean => {
      const now = lookAt(to);
      return !!now && sameFile(now, empty) && (now.isDirectory() || now.size === 0n);
    };
    try {
      await whileHeld(deps, () => {
        if (!stillOurs()) throw taken();
        // both can have changed in a wait
        if (!isStill(real, stat)) throw replaced();
        if (isWritten(real, deps)) throw Object.assign(new Error('a session writes in it'), { code: 'EBUSY' });
        fs.renameSync(real, to);
      });
      return;
    } catch (err) {
      soon(() => {
        if (!stillOurs()) return;
        if (empty.isDirectory()) fs.rmdirSync(to); // empty, or it stays
        else fs.unlinkSync(to);
      });
      const code = fsErrorCode(err);
      // a folder does not go over a file: somebody's, then
      if (code === 'ENOTDIR' && !WINDOWS) throw taken();
      if (code === 'EEXIST' || code === 'ENOTEMPTY' || stat.isFile() || !WINDOWS) throw err;
      // a share kept by a Linux machine puts no folder over a file either; but not while
      // our empty one is still there
      if (stillOurs()) throw err;
    }
  }
  if (lookAt(to)) throw taken();
  fs.renameSync(real, to);
}

// ---------------------------------------------------------------------------
// throw away

/** what is on its way to the bin and has not been answered for */
const onTheWay = new Set<string>();

/** Put entries in the Recycle Bin. One answer for each. Never rejects. */
export async function trashEntries(req: unknown, deps: FileOpsDeps): Promise<FileTrashResult> {
  if (!deps.allowed()) return refused('off');
  const { root, paths } = (req ?? {}) as Partial<FileTrashRequest>;
  if (!Array.isArray(paths) || paths.length === 0) return refused('invalid-path');
  if (paths.length > MAX_TRASH_PATHS) return refused('too-many');
  // `from`: an array can have holes, and those are not skipped then
  const list: unknown[] = Array.from(paths);
  if (!list.every((p) => typeof p === 'string')) return refused('invalid-path');

  const found = await lookAtAll(root, list, deps);
  const asked = new Set(found.flatMap(({ at }) => ('real' in at ? [at.real] : [])));
  /** the outermost of what was asked for that has `real` in it: what is in a folder that goes, goes with it */
  const goesWith = (real: string): string => {
    let last = real;
    for (let dir = path.dirname(real); ; dir = path.dirname(dir)) {
      if (asked.has(dir)) last = dir;
      if (path.dirname(dir) === dir) return last;
    }
  };
  const goes = new Map<string, { asked: string; entry: Entry }>();
  for (const one of found) {
    if ('real' in one.at && goesWith(one.at.real) === one.at.real && !goes.has(one.at.real)) {
      goes.set(one.at.real, { asked: one.asked, entry: one.at });
    }
  }

  const fates = new Map<string, { ok: true } | FileOpRefused>();
  const queue = [...goes.values()];
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { asked: spelled, entry } = next;
      const letSavesIn = entry.stat.isDirectory() ? await keepSavesOut(entry.real) : undefined;
      try {
        fates.set(entry.real, await inTurn(entry.real, () => trashOne(root as string, spelled, entry, deps)));
      } finally {
        letSavesIn?.();
      }
    }
  };
  await Promise.all(Array.from({ length: TRASH_AT_ONCE }, worker));

  return {
    ok: true,
    results: found.map(({ asked: spelled, at }): FileTrashOne => {
      if ('reason' in at) return { ...refused(at.reason), path: spelled };
      const fate = fates.get(goesWith(at.real)) ?? refused('failed');
      return fate.ok ? { ok: true, path: spelled, real: at.real } : { ...fate, path: spelled };
    }),
  };
}

type Looked = { readonly asked: string; readonly at: ReturnType<typeof entryToChange> };

/** Each checked, a few at a time: a thousand at once would hold up every session. */
async function lookAtAll(root: unknown, list: readonly string[], deps: FileOpsDeps): Promise<Looked[]> {
  const out: Looked[] = [];
  while (out.length < list.length) {
    if (out.length > 0) await new Promise((r) => setImmediate(r));
    const until = performance.now() + LOOK_MS;
    deps.scope.steady(() => {
      do {
        const asked = list[out.length];
        out.push({ asked, at: entryToChange(root, asked, 'trash', deps) });
      } while (out.length < list.length && performance.now() < until);
    });
  }
  return out;
}

async function trashOne(
  root: string,
  asked: string,
  found: Entry,
  deps: FileOpsDeps
): Promise<{ ok: true } | FileOpRefused> {
  const { real } = found;
  if (onTheWay.has(real)) return refused('no-answer');
  let entry: Entry | undefined;
  const retake = deps.release?.(real);
  let letGo: (() => void) | undefined;
  let going: Promise<{ ok: true } | FileOpRefused> | undefined;
  try {
    const no = await whileHeld(deps, (): FileOpRefused | null => {
      letGo ??= holdFolder(path.dirname(real));
      const now = entryToChange(root, asked, 'trash', deps);
      if ('reason' in now) return refused(now.reason);
      // not what `found` was, if a save was running: that puts another file in its place
      entry ??= now;
      if (now.real !== real || !sameFile(now.stat, entry.stat)) return refused('not-found');
      if (now.stat.isDirectory() !== found.stat.isDirectory()) return refused('not-found');
      const by = deps.holdersIn?.(real) ?? [];
      if (by.length > 0) return { ok: false, reason: 'session-writing', by: by.map((w) => w.name) };
      // Renamed to the name it has: nothing changes, and Windows refuses it when
      // another program has something in there open. Asked first, because the
      // shell does not refuse then: it waits, without an end or a word.
      if (WINDOWS) fs.renameSync(real, real);
      return null;
    });
    if (no) return no;
    onTheWay.add(real);
    going = new Promise<void>((r) => r(deps.trashItem(real))).then(
      () => ({ ok: true as const }),
      (err: unknown) => {
        deps.log.warn('fs:trash: the system would not put it in the bin, so it was left', {
          path: real,
          error: errorText(err),
        });
        return refused('no-bin');
      }
    );
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<FileOpRefused>((r) => {
      timer = setTimeout(() => r(refused('no-answer')), deps.answerMs ?? TRASH_ANSWER_MS);
    });
    const answer = await Promise.race([going, late]);
    clearTimeout(timer);
    const left = lookAt(real);
    // what it says is checked: it is there, or it is not
    if (answer.ok && left && entry && sameFile(left, entry.stat)) return refused('no-bin');
    if (!answer.ok && !left) return { ok: true };
    return answer;
  } catch (err) {
    const reason = refusalFor(err);
    deps.log.warn('fs:trash failed', { path: real, error: errorText(err) });
    return refused(reason);
  } finally {
    // It may still answer after the time is up. Until then it is not asked for again,
    // and its folder stays where the shell was told it is: held, so that nobody can
    // rename it, until the app quits if the shell never does answer.
    const over = (): void => {
      onTheWay.delete(real);
      letGo?.();
    };
    if (going) void going.finally(over);
    else letGo?.();
    retake?.();
  }
}

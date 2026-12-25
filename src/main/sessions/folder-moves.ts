// Paths for a card whose folder was renamed or moved (issue 2190): is a folder
// really gone, where does the picker open, and where does something inside the
// old folder lie under the new one.
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { DriveAnswer } from '../../shared/moved-folder';
import { isInside, pathKey } from '../../shared/projects';
import { isPlausibleFolder } from './work-folder';

/**
 * `gone`: nothing is at this path. `drive-gone`: neither is the drive, the
 * network share or the mounted volume it is on, which may only be
 * disconnected. `no-answer`: that drive or share did not answer in time.
 * `there`: anything else. A folder that may not be read has not moved, and a
 * file in its place is not a missing folder.
 */
export type FolderState = 'there' | 'gone' | 'drive-gone' | 'no-answer';

const NOT_THERE = new Set(['ENOENT', 'ENOTDIR']);
const DENIED = new Set(['EACCES', 'EPERM']);
/** MEASURED: a dead share holds one question for 7 s (unknown host) to 21 s (no answer). */
const ANSWER_MS = 3_000;

/** The drive, share or mounted volume a path is on; `undefined` for the system's own `/`. */
export function volumeOf(folder: string): string | undefined {
  // a Windows path is judged by Windows' rules wherever this runs
  const win = /^[A-Za-z]:[\\/]|^[\\/]{2}[^\\/]/.test(folder);
  if (win) return path.win32.parse(folder).root;
  return /^\/(?:Volumes\/[^/]+|mnt\/[^/]+|media\/[^/]+\/[^/]+|run\/media\/[^/]+\/[^/]+)/.exec(folder)?.[0];
}

/** On the disk the system itself runs from, which always answers: one stat there may be waited for. */
export function onSystemDisk(folder: string): boolean {
  const volume = volumeOf(folder);
  if (volume === undefined) return true;
  const own = [os.tmpdir(), `${process.env.SystemDrive ?? 'C:'}\\`];
  return process.platform === 'win32' && own.some((p) => pathKey(volumeOf(p) ?? '') === pathKey(volume));
}

/** `folderState` in one step, for a folder on that disk only. */
export function stateOnSystemDisk(folder: string): 'there' | 'gone' {
  try {
    fs.statSync(folder);
    return 'there';
  } catch (err) {
    return NOT_THERE.has((err as NodeJS.ErrnoException).code ?? '') ? 'gone' : 'there';
  }
}

type Stat = (p: string) => Promise<unknown>;
const diskStat: Stat = (p) => fs.promises.stat(p);

type Answer = 'yes' | 'no' | 'denied' | 'error' | 'no-answer';
const answerOf = (err: unknown): Answer => {
  const code = (err as NodeJS.ErrnoException).code ?? '';
  return NOT_THERE.has(code) ? 'no' : DENIED.has(code) ? 'denied' : 'error';
};

/**
 * One question at a time per volume, about its root or a folder on it. A
 * question to a dead share or a sleeping disk cannot be taken back and holds
 * one of the few threads all file reads go through, so the next one waits for
 * the answer to it, or for what is left of its time.
 */
interface Question {
  path: string;
  answer: Promise<Answer>;
  since: number;
}
const asked = new WeakMap<Stat, Map<string, Question>>();

async function within(answer: Promise<Answer>, ms: number): Promise<Answer> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<Answer>((resolve) => {
    timer = setTimeout(() => resolve('no-answer'), Math.max(0, ms));
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

async function ask(volume: string | undefined, p: string, stat: Stat, ms: number): Promise<Answer> {
  const put = (): Promise<Answer> => stat(p).then((): Answer => 'yes', answerOf);
  if (volume === undefined) return within(put(), ms);
  const all = asked.get(stat) ?? new Map<string, Question>();
  asked.set(stat, all);
  const key = pathKey(volume);
  for (;;) {
    let one = all.get(key);
    if (!one) {
      one = { path: p, answer: put(), since: Date.now() };
      all.set(key, one);
      const mine = one;
      void one.answer.then(() => {
        if (all.get(key) === mine) all.delete(key);
      });
    }
    const answer = await within(one.answer, ms - (Date.now() - one.since));
    if (answer === 'no-answer' || one.path === p) return answer;
  }
}

/** Never throws, and gives a drive `ms` for each question. Folders on a slow one are asked about in turn. */
export async function folderState(folder: string, stat: Stat = diskStat, ms = ANSWER_MS): Promise<FolderState> {
  if (!isPlausibleFolder(folder)) return 'there';
  const volume = volumeOf(folder);
  let up: Answer = 'yes';
  if (volume !== undefined) {
    up = await ask(volume, volume, stat, ms);
    if (up === 'no-answer') return 'no-answer';
    if (pathKey(volume) === pathKey(folder)) return up === 'no' || up === 'error' ? 'drive-gone' : 'there';
  }
  const at = await ask(volume, folder, stat, ms);
  if (at === 'no-answer') return 'no-answer';
  if (at === 'yes') return 'there';
  // a share that cannot be reached has codes of its own
  if (up === 'no' || up === 'error') return 'drive-gone';
  return at === 'no' ? 'gone' : 'there';
}

const looking = new WeakMap<Stat, Map<string, Promise<DriveAnswer>>>();

/**
 * Looks on at a drive that did not answer: a disk that was asleep needs some
 * ten seconds, a share the network. Until it answers, or for `ms`. All folders
 * on it wait for the same look.
 */
export function whenDriveAnswers(folder: string, stat: Stat = diskStat, ms = 60_000, pause = 5_000): Promise<DriveAnswer> {
  const all = looking.get(stat) ?? new Map<string, Promise<DriveAnswer>>();
  looking.set(stat, all);
  const key = pathKey(volumeOf(folder) ?? folder);
  let look = all.get(key);
  if (!look) {
    look = (async (): Promise<DriveAnswer> => {
      const end = Date.now() + ms;
      for (;;) {
        const state = await folderState(folder, stat, ms);
        if (state === 'there' || state === 'gone') return 'answers';
        if (Date.now() + pause >= end) return state;
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    })().finally(() => all.delete(key));
    all.set(key, look);
  }
  return look;
}

/** One stat, false for anything that is not a folder we can see (#1616). */
export function isDirectorySync(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** A folder that is there; one on a drive that does not answer is not. */
export async function isDirectory(p: string): Promise<boolean> {
  if ((await folderState(p)) !== 'there') return false;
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
  const state = await folderState(folder);
  if (state === 'drive-gone' || state === 'no-answer') return undefined;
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

/**
 * Where `p` would be if a folder ABOVE `from` is what was moved or renamed, the
 * nearest first: `from` and `to` themselves, the folders they are in, and so
 * on. Only places to look at. Each one still has to prove what it is.
 */
export function placesAfter(p: string, from: string, to: string): string[] {
  const out: string[] = [];
  let [a, b] = [path.resolve(from), path.resolve(to)];
  for (;;) {
    const place = mapInto(p, a, b);
    if (place !== undefined && pathKey(place) !== pathKey(p) && !out.includes(place)) out.push(place);
    const [upA, upB] = [path.dirname(a), path.dirname(b)];
    if (upA === a || upB === b) return out;
    [a, b] = [upA, upB];
  }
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

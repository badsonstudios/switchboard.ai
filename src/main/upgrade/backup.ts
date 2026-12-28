// The copy the upgrade makes before it changes anything (issue 2260): enough for
// the version before to go on from, in one folder that says what it is. And the
// copy that 0.9.0 made in its own first start, read again (issue 2356).
//
// WHOLE WHEN IT SAYS SO. Nothing here is renamed or removed: a scanner that has one
// of the new files open would stand in the way of both, at every try. The files go
// straight to their place, and the page HOW TO GO BACK is written last, once all of
// them have been read back. Its last line says that the copy is complete; a folder
// without that line is no backup. The next start fills that same folder, so there is
// never a pile of them, and a backup that is whole is never written to.
import fs from 'fs';
import path from 'path';
import { UPGRADE_RELEASE, type UpgradedFrom } from '../../shared/upgrade';
import { OTHER_MS, type Patience } from './patience';

export const BACKUP_PREFIX = `backup-before-${UPGRADE_RELEASE}-`;
export const HOW_TO_GO_BACK = 'HOW TO GO BACK.txt';
const COMPLETE = 'This copy is complete.';
const FILE = 'workspace.json';

/** Beside `workspace.json`, and written by its store. */
const BESIDE = ['workspace.json.bak', 'workspace.before-projects.json'];
/** What a PM and its worker sessions are told, and the readable copies of the jobs: a new version writes its own texts here. */
const FOLDERS = ['pm-sessions'];

function stampOf(d: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

const words = (dataDir: string, from: UpgradedFrom): string =>
  [
    `This is a copy of what Switchboard had saved before it was updated to version ${UPGRADE_RELEASE}.`,
    'Switchboard made it by itself, and never changes or removes it.',
    '',
    'To go back to the version before:',
    '',
    '1. Close Switchboard.',
    `2. Install the version you had before (${from}).`,
    '3. Copy everything in this folder into the folder below, and say yes to replacing the files that are there:',
    `   ${dataDir}`,
    '4. Start Switchboard.',
    '',
    'You are then back at the moment of the update: sessions you opened and jobs you gave since then are not in this copy. ',
    'Conversations, branches, worktrees and files are not in it either. The update did not touch them, and they are as you left them.',
    '',
    COMPLETE,
  ]
    .map((l) => l.trimEnd())
    .join('\r\n');

/** Every file under `name`, by its name from `dir`. */
function filesOf(dir: string, name: string): string[] {
  const at = path.join(dir, name);
  if (!fs.existsSync(at)) return [];
  const st = fs.statSync(at);
  if (st.isDirectory()) return fs.readdirSync(at).flatMap((n) => filesOf(dir, path.join(name, n)));
  return st.isFile() ? [name] : [];
}

/** What a file holds; undefined = it is not there. One that somebody has open throws. */
function held(file: string): Buffer | undefined {
  try {
    return fs.readFileSync(file);
  } catch (err) {
    if (['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) return undefined;
    throw err;
  }
}

/** Write it, unless that is what is there: a second try leaves alone what the first one got done. */
export function put(file: string, data: Buffer): void {
  if (held(file)?.equals(data) !== true) fs.writeFileSync(file, data, { flush: true });
}

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

/**
 * What a folder with a backup's name is. `whole`: a complete backup of exactly this
 * file. `begun`: a start was stopped, or gave up, while it was making it. Anything
 * else is somebody's backup, also when they took its page out: it is left alone.
 */
function kindOf(dir: string, body: string): 'whole' | 'begun' | 'other' {
  const file = held(path.join(dir, FILE))?.toString('utf8');
  const page = held(path.join(dir, HOW_TO_GO_BACK))?.toString('utf8');
  if (page?.trimEnd().endsWith(COMPLETE)) return file === body ? 'whole' : 'other';
  return file === undefined || file === body || !isJson(file) ? 'begun' : 'other';
}

/**
 * Make the backup and answer its folder. Throws when it could not be made whole.
 * `body`: the workspace file as it was read. `from`: the version that wrote it.
 */
export async function backUp(dataDir: string, body: string, from: UpgradedFrom, now: Date, patient: Patience): Promise<string> {
  let dir: string | undefined;
  for (const n of fs.readdirSync(dataDir)) {
    if (!n.startsWith(BACKUP_PREFIX)) continue;
    const at = path.join(dataDir, n);
    const kind = await patient(() => kindOf(at, body)).catch((err: unknown) => {
      // begun by an earlier start and still held: this one gives up too, or there is a new folder at every start
      if (!fs.existsSync(path.join(at, HOW_TO_GO_BACK))) throw err;
      return 'other';
    });
    if (kind === 'whole') return at;
    if (kind === 'begun') dir ??= at;
  }
  if (dir === undefined) {
    const base = path.join(dataDir, `${BACKUP_PREFIX}${stampOf(now)}`);
    dir = base;
    for (let n = 2; fs.existsSync(dir); n++) dir = `${base}-${n}`;
  }
  const to = (name: string): string => path.join(dir, name);
  const mkdir = (at: string): Promise<unknown> => patient(() => fs.mkdirSync(at, { recursive: true }), OTHER_MS);
  await mkdir(dir);

  const copies = [...BESIDE, ...FOLDERS].flatMap((name) => filesOf(dataDir, name));
  for (const name of copies) {
    await mkdir(path.dirname(to(name)));
    await patient(() => put(to(name), fs.readFileSync(path.join(dataDir, name))));
  }
  const bytes = Buffer.from(body, 'utf8');
  await patient(() => put(to(FILE), bytes));
  // read again: a disk that said yes and kept something else is no backup
  for (const name of [...copies, FILE]) {
    await patient(() => {
      const want = name === FILE ? bytes : fs.readFileSync(path.join(dataDir, name));
      if (held(to(name))?.equals(want) !== true) throw new Error(`the copy of ${name} is not what was written`);
    });
  }
  await patient(() => put(to(HOW_TO_GO_BACK), Buffer.from(words(dataDir, from), 'utf8')));
  return dir;
}

/** The moment in a backup folder's name, "…-2026-12-27-192648" or with "-2" behind it. */
function momentOf(name: string): number {
  const m = /-(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)(\d\d)(-\d+)?$/.exec(name);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : NaN;
}
/** Two starts at once made a backup each, at most this far apart: a start waits 12 s for a file. */
const SAME_START_MS = 60_000;

/**
 * Every workspace file there is of the moment before an earlier upgrade, the best
 * first: the one in the copy that its summary names, what was beside that one
 * (`.bak`, a save older), and the same of another copy of that same start. The data
 * folder can have been moved since, with the copies in it. One that somebody holds
 * open throws, after a wait: it IS there, and to go on without it would be for good.
 */
export async function* earlierCopies(dataDir: string, named: string, patient: Patience): AsyncGenerator<{ file: string; bytes: Buffer }> {
  // whichever system's path it is: a folder can come from another computer
  const name = named.split(/[\\/]/).filter(Boolean).at(-1) ?? '';
  const at = momentOf(name);
  const kind = name.replace(/\d{4}-.*$/, '');
  const same = fs
    .readdirSync(dataDir)
    .filter((n) => n !== name && kind !== '' && n.startsWith(kind) && Math.abs(momentOf(n) - at) <= SAME_START_MS)
    .sort((a, b) => Math.abs(momentOf(a) - at) - Math.abs(momentOf(b) - at) || a.localeCompare(b));
  for (const dir of new Set([named, path.join(dataDir, name), ...same.map((n) => path.join(dataDir, n))])) {
    for (const file of [path.join(dir, FILE), path.join(dir, `${FILE}.bak`)]) {
      const bytes = await patient(() => held(file));
      if (bytes) yield { file, bytes };
    }
  }
}

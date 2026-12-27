// The copy the upgrade makes before it changes anything (issue 2260): enough for
// the version before to go on from, in one folder that says what it is.
//
// WHOLE OR NOT THERE. It is written under another name and gets its own when the
// last byte is on the disk, so a folder with the right name is a whole backup,
// whenever the app was stopped. No backup is ever written over.
import fs from 'fs';
import path from 'path';
import { UPGRADE_RELEASE } from '../../shared/upgrade';
import { writeFileDurable } from '../fs/durable-write';

export const BACKUP_PREFIX = `backup-before-${UPGRADE_RELEASE}-`;
const HALF = '.not-finished';
export const HOW_TO_GO_BACK = 'HOW TO GO BACK.txt';

/** Beside `workspace.json`, and written by its store. */
const BESIDE = ['workspace.json.bak', 'workspace.before-projects.json'];
/** What a PM and its worker sessions are told, and the readable copies of the jobs: a new version writes its own texts here. */
const FOLDERS = ['pm-sessions'];

function stampOf(d: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

const words = (dataDir: string): string =>
  [
    `This is a copy of what Switchboard had saved before it was updated to version ${UPGRADE_RELEASE}.`,
    'Switchboard made it by itself, and never changes or removes it.',
    '',
    'To go back to the version before:',
    '',
    '1. Close Switchboard.',
    '2. Install the version you had before (0.8.167).',
    '3. Copy everything in this folder into the folder below, and say yes to replacing the files that are there:',
    `   ${dataDir}`,
    '4. Start Switchboard.',
    '',
    'You are then back at the moment of the update: sessions you opened and jobs you gave since then are not in this copy. ',
    'Conversations, branches, worktrees and files are not in it either. The update did not touch them, and they are as you left them.',
    '',
  ]
    .map((l) => l.trimEnd())
    .join('\r\n');

function copyInto(from: string, to: string): void {
  const st = fs.statSync(from);
  if (st.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) copyInto(path.join(from, name), path.join(to, name));
  } else if (st.isFile()) {
    fs.writeFileSync(to, fs.readFileSync(from), { flush: true });
  }
}

const has = (p: string): boolean => fs.existsSync(p);

/** A whole backup of exactly this file: an earlier start made it, and was stopped before the upgrade. */
function earlierOf(dataDir: string, body: string): string | undefined {
  return fs
    .readdirSync(dataDir)
    .filter((n) => n.startsWith(BACKUP_PREFIX) && !n.endsWith(HALF))
    .map((n) => path.join(dataDir, n))
    .find((dir) => {
      try {
        return fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8') === body && has(path.join(dir, HOW_TO_GO_BACK));
      } catch {
        return false;
      }
    });
}

/**
 * Make the backup and answer its folder. Throws when it could not be made whole.
 * `body`: the workspace file as it was read.
 */
export function backUp(dataDir: string, body: string, now: Date): string {
  const earlier = earlierOf(dataDir, body);
  if (earlier) return earlier;
  // what an earlier start was stopped in the middle of: ours, and no backup
  for (const n of fs.readdirSync(dataDir)) {
    if (n.startsWith(BACKUP_PREFIX) && n.endsWith(HALF)) fs.rmSync(path.join(dataDir, n), { recursive: true, force: true });
  }
  const base = path.join(dataDir, `${BACKUP_PREFIX}${stampOf(now)}`);
  let dir = base;
  for (let n = 2; has(dir) || has(`${dir}${HALF}`); n++) dir = `${base}-${n}`;
  const half = `${dir}${HALF}`;
  fs.mkdirSync(half);
  try {
    for (const name of BESIDE) if (has(path.join(dataDir, name))) copyInto(path.join(dataDir, name), path.join(half, name));
    for (const name of FOLDERS) if (has(path.join(dataDir, name))) copyInto(path.join(dataDir, name), path.join(half, name));
    const file = path.join(half, 'workspace.json');
    fs.writeFileSync(file, body, { flush: true });
    // read again: a disk that said yes and kept something else is no backup
    if (fs.readFileSync(file, 'utf8') !== body) throw new Error('the copy of workspace.json is not what was written');
    writeFileDurable(path.join(half, HOW_TO_GO_BACK), path.join(half, `${HOW_TO_GO_BACK}.tmp`), words(dataDir));
    fs.renameSync(half, dir);
    return dir;
  } catch (err) {
    // ours, made a moment ago, and good for nothing
    try {
      fs.rmSync(half, { recursive: true, force: true });
    } catch {
      /* it says of itself that it is not finished */
    }
    throw err;
  }
}

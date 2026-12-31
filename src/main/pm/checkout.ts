// Which branch a folder is on, read from git's own files (issue 2355).
//
// No git process, and at once: it is asked for what goes along with a user's
// message to a PM and for what a PM reads of its board, and neither can wait.
// It reads a few small files and changes nothing. What it cannot read is
// `undefined`, never a guess: a repository that keeps its branches in a reftable
// has a HEAD file that names a branch git cannot have, and nothing else in it.
import fs from 'fs';
import path from 'path';
import type { Checkout } from '../../shared/pm-branch';

const REFTABLE = '.invalid';
/** a session may have been opened some folders down in its checkout */
const MAX_UP = 64;

function gitDirOf(dir: string): { gitDir: string; linked: boolean } | undefined {
  const dot = path.join(dir, '.git');
  const stat = fs.statSync(dot, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (stat.isDirectory()) return { gitDir: dot, linked: false };
  const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dot, 'utf8'));
  if (!m) return undefined;
  const gitDir = path.resolve(dir, m[1]);
  // a submodule has such a file too, and is a checkout of its own; only a linked
  // worktree's folder names the repository it belongs to
  return { gitDir, linked: fs.existsSync(path.join(gitDir, 'commondir')) };
}

export function checkoutAt(folder: string): Checkout | undefined {
  try {
    let dir = path.resolve(folder);
    // a folder that is gone is in no checkout, whatever is around it
    if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return undefined;
    for (let n = 0; n < MAX_UP; n++) {
      const git = gitDirOf(dir);
      if (git) {
        const head = fs.readFileSync(path.join(git.gitDir, 'HEAD'), 'utf8').trim();
        const m = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
        const branch = m?.[1] === REFTABLE ? undefined : (m?.[1] ?? null);
        return { path: dir, branch, primary: !git.linked };
      }
      const up = path.dirname(dir);
      if (up === dir) return undefined;
      dir = up;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Has the repository of this folder a remote, by its own config file? Undefined: that cannot be read. */
export function hasRemoteAt(folder: string): boolean | undefined {
  try {
    const at = checkoutAt(folder);
    const git = at && gitDirOf(at.path);
    if (!git) return undefined;
    const common = git.linked ? path.resolve(git.gitDir, fs.readFileSync(path.join(git.gitDir, 'commondir'), 'utf8').trim()) : git.gitDir;
    return /^\s*\[remote\s+"/im.test(fs.readFileSync(path.join(common, 'config'), 'utf8'));
  } catch {
    return undefined;
  }
}

// Which repository a folder is in, read from git's own files and without git
// (issue 2260). The upgrade runs before the window opens, and a git process per
// folder there would be waited for: `GitService` is not made yet either. Only
// reads, three small files at most. `run.test.ts` holds it to what git says,
// which is a folder's real name: a link or a short name is followed, as git does,
// or one repository would be taken for two.
import fs from 'fs';
import path from 'path';

export type RepoLook =
  | { kind: 'repo'; commonDir: string; primaryPath: string }
  /** the folder is there and in no repository */
  | { kind: 'none' }
  /** not there, not readable, or too slow to say */
  | { kind: 'unknown' };

const isMissing = (err: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '');

async function statOf(p: string): Promise<fs.Stats | undefined> {
  try {
    return await fs.promises.stat(p);
  } catch (err) {
    if (isMissing(err)) return undefined;
    throw err;
  }
}

async function textOf(p: string): Promise<string | undefined> {
  try {
    return (await fs.promises.readFile(p, 'utf8')).trim();
  } catch (err) {
    if (isMissing(err)) return undefined;
    throw err;
  }
}

/** Is this folder a git directory: what git itself asks for. */
async function isGitDir(dir: string): Promise<boolean> {
  return (await statOf(path.join(dir, 'HEAD'))) !== undefined && (await statOf(path.join(dir, 'objects'))) !== undefined;
}

const real = (p: string): Promise<string> => fs.promises.realpath(p);

async function look(folder: string): Promise<RepoLook> {
  if (!(await statOf(folder))?.isDirectory()) return { kind: 'unknown' };
  for (let at = await real(folder); ; at = path.dirname(at)) {
    const dotGit = path.join(at, '.git');
    const st = await statOf(dotGit);
    if (st?.isDirectory() && (await isGitDir(dotGit))) return { kind: 'repo', commonDir: await real(dotGit), primaryPath: at };
    if (st?.isFile()) {
      const to = /^gitdir:\s*(.+)$/m.exec((await textOf(dotGit)) ?? '')?.[1];
      // it says it is a repository and does not say which: nobody's guess
      if (!to) return { kind: 'unknown' };
      const named = path.resolve(at, to.trim());
      if (!(await statOf(named))) return { kind: 'unknown' };
      const gitDir = await real(named);
      const common = await textOf(path.join(gitDir, 'commondir'));
      // no `commondir`: a submodule, or a repository whose git folder is elsewhere
      if (common === undefined || common === '') return { kind: 'repo', commonDir: gitDir, primaryPath: at };
      const shared = path.resolve(gitDir, common);
      if (!(await statOf(shared))) return { kind: 'unknown' };
      const commonDir = await real(shared);
      // a bare repository has no checkout of its own: the folder itself, as when it is opened by hand
      return { kind: 'repo', commonDir, primaryPath: path.basename(commonDir) === '.git' ? path.dirname(commonDir) : at };
    }
    if (path.dirname(at) === at) return { kind: 'none' };
  }
}

/** Never rejects, and never waits longer than `budgetMs`: a drive that has gone to sleep must not hold the app up. */
export async function repoAt(folder: string, budgetMs = 3_000): Promise<RepoLook> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<RepoLook>((resolve) => {
    timer = setTimeout(() => resolve({ kind: 'unknown' }), budgetMs);
  });
  try {
    return await Promise.race([look(folder).catch((): RepoLook => ({ kind: 'unknown' })), late]);
  } finally {
    clearTimeout(timer);
  }
}

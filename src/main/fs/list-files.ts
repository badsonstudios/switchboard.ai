// Every file under ONE session folder, for quick-open (issue 2093, §5.37, §5.35).
//
// SCOPE. The folder is resolved by the same `ReadScope` as `fs:listDir`, and
// everything returned is under the REAL folder it resolves to. So this can name
// nothing that walking `fs:listDir` folder by folder could not.
//
// GIT IS ASKED FIRST, because only git knows what is ignored, and IT IS NOT
// TRUSTED TO STAY IN THE FOLDER. Both of these were measured on git 2.51:
//
//   - `ls-files --others` walks INTO a Windows junction and names the files at
//     the far end of it. So an untracked name is looked up here, folder by
//     folder, without following links, and dropped unless it is a plain file
//     under plain folders.
//   - a repository's own config can say its files are somewhere else entirely
//     (`core.worktree`), and that file is one an agent can write. So the top of
//     the repository has to contain the folder that was asked about.
//
// A name out of git's index needs no look-up: it is text the repository holds,
// not something read off the disk, and `fs:read` decides about the file itself.
//
// WITHOUT GIT IT WALKS: links are not followed, and a folder that turns out to
// be a repository is handed back to git, so a folder of projects leaves out what
// each of them ignores.
//
// BOUNDED in count, in git's output and in time, all asynchronous, and one run
// per folder at a time. What stopped it short is in the answer.
import fs from 'fs';
import path from 'path';
import { errorText } from '../../shared/error-text';
import {
  LIST_FILES_BUDGET_MS,
  MAX_LISTED_FILES,
  type FileListResult,
} from '../../shared/ipc/fs';
import { NEVER_LISTED_FOLDERS, parseLsFiles, type LsFilesRun } from '../git/git-ls-files';
import type { Logger } from '../log/logger';
import { kindOf, tooBigToResolve } from './list-dir';
import { isWithinRoot, type ReadScope } from './read-scope';

/** The slice of `GitService` this needs. */
export interface ListFilesGit {
  root(folder: string, budgetMs?: number): Promise<string | null>;
  lsFiles(folder: string, budgetMs: number, maxOutput: number): Promise<LsFilesRun | null>;
}

export interface ListFilesDeps {
  scope: ReadScope;
  log: Logger;
  git?: ListFilesGit;
  /** overridable for tests; production uses the shared constants */
  cap?: number;
  budgetMs?: number;
}

/**
 * How much `ls-files` may print. About 110 bytes an entry in this repository, so
 * this is past the file cap for ordinary names, and it is what keeps parsing the
 * answer (which is synchronous) to a few milliseconds of the main process.
 */
const MAX_LS_OUTPUT = 8 * 1024 * 1024;

/** How many look-ups are in flight together. */
const LOOKUPS = 32;

const NEVER = new Set<string>(NEVER_LISTED_FOLDERS);

/**
 * Also left out when there is no git to say what is ignored: folders tools write
 * for themselves. `bin`, `obj`, `build` and `dist` are not here, because outside
 * a repository nothing says whether they are output or somebody's work.
 */
export const CACHE_FOLDERS = new Set([
  '.venv',
  'venv',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.tox',
  '.gradle',
  '.next',
  '.nuxt',
  '.vs',
]);

const neverListed = (rel: string): boolean =>
  rel.split('/').some((part) => NEVER.has(part.toLowerCase()));

type Lookup = 'file' | 'dir' | 'no';

/** One folder still to read. `git` is false once git has declined it. */
interface Todo {
  readonly rel: string;
  readonly git: boolean;
}

class Listing {
  readonly files: string[] = [];
  cut: 'count' | 'time' | null = null;
  private readonly deadline: number;
  private readonly todo: Todo[] = [{ rel: '', git: true }];
  /** a folder is read once, whoever names it again */
  private readonly seen = new Set<string>(['']);
  private readonly looked = new Map<string, Promise<Lookup>>();

  constructor(
    private readonly root: string,
    private readonly cap: number,
    budgetMs: number,
    private readonly git: ListFilesGit | undefined,
    private readonly log: Logger
  ) {
    this.deadline = Date.now() + budgetMs;
  }

  /** Throws only when the ROOT itself cannot be read. */
  async run(): Promise<void> {
    for (let at = this.todo.shift(); at && !this.stopped(); at = this.todo.shift()) {
      if (at.git && (await this.fromGit(at.rel))) continue;
      await this.fromDisk(at.rel, at.git);
    }
  }

  private left(): number {
    return Math.max(1, this.deadline - Date.now());
  }

  private stopped(): boolean {
    if (this.cut === null && Date.now() >= this.deadline) this.cut = 'time';
    return this.cut !== null;
  }

  private abs(rel: string): string {
    return rel === '' ? this.root : path.join(this.root, rel);
  }

  private add(rel: string): void {
    if (this.files.length >= this.cap) this.cut = 'count';
    else this.files.push(rel);
  }

  private queue(rel: string, git: boolean): void {
    if (this.seen.has(rel)) return;
    this.seen.add(rel);
    this.todo.push({ rel, git });
  }

  /** What is at `rel`, and only if every folder on the way is a real folder. */
  private look(rel: string): Promise<Lookup> {
    const known = this.looked.get(rel);
    if (known) return known;
    const slash = rel.lastIndexOf('/');
    const found = (async (): Promise<Lookup> => {
      if (slash > 0 && (await this.look(rel.slice(0, slash))) !== 'dir') return 'no';
      try {
        // `lstat`, so a link is a link and not what it points at
        const kind = kindOf(await fs.promises.lstat(this.abs(rel)));
        return kind === 'file' || kind === 'dir' ? kind : 'no';
      } catch {
        return 'no';
      }
    })();
    this.looked.set(rel, found);
    return found;
  }

  /** Every name in `rels` that is what `want` says. Stops when time runs out. */
  private async confirmed(rels: readonly string[], want: Lookup): Promise<string[]> {
    const out: string[] = [];
    for (let i = 0; i < rels.length && !this.stopped(); i += LOOKUPS) {
      const batch = rels.slice(i, i + LOOKUPS);
      const kinds = await Promise.all(batch.map((rel) => this.look(rel)));
      batch.forEach((rel, n) => {
        if (kinds[n] === want) out.push(rel);
      });
    }
    return out;
  }

  /** False when git has nothing to say here, and the folder is to be walked. */
  private async fromGit(rel: string): Promise<boolean> {
    if (!this.git) return false;
    const folder = this.abs(rel);
    const top = await this.git.root(folder, this.left());
    if (top === null) return false;
    let real: string;
    try {
      real = await fs.promises.realpath(top);
    } catch {
      return false;
    }
    // the session's folder may be part of a repository; a folder found INSIDE it
    // is only asked about as a repository of its own
    const holds = isWithinRoot(real, folder) && (rel === '' || isWithinRoot(folder, real));
    if (!holds) {
      // a submodule nobody checked out answers with the repository around it,
      // and that is nothing to report
      if (!isWithinRoot(real, folder)) {
        this.log.warn('fs:listFiles did not ask git: the repository keeps its files elsewhere', {
          folder,
          top: real,
        });
      }
      return false;
    }
    const run = await this.git.lsFiles(folder, this.left(), MAX_LS_OUTPUT);
    if (!run) return false;
    if (run.cut) this.cut = run.cut;
    const { tracked, unproven, repos } = parseLsFiles(run.out);
    const under = (names: readonly string[]): string[] =>
      names.filter((n) => !neverListed(n)).map((n) => (rel === '' ? n : `${rel}/${n}`));
    for (const file of under(tracked)) this.add(file);
    // when git's own list was cut there is still time to look up what it gave
    const cut = this.cut;
    if (cut === 'count') this.cut = null;
    for (const file of await this.confirmed(under(unproven), 'file')) this.add(file);
    for (const repo of await this.confirmed(under(repos), 'dir')) this.queue(repo, true);
    this.cut = this.cut ?? cut;
    return true;
  }

  private async fromDisk(rel: string, gitAsked: boolean): Promise<void> {
    const found: fs.Dirent[] = [];
    let isRepo = false;
    try {
      // an entry at a time, so a folder with a million files stops at the cap
      const dir = await fs.promises.opendir(this.abs(rel), { bufferSize: 256 });
      for await (const entry of dir) {
        if (entry.name.toLowerCase() === '.git') isRepo = true;
        found.push(entry);
        if (found.length > this.cap) {
          this.cut = 'count';
          break;
        }
      }
    } catch (err) {
      if (rel === '') throw err;
      return; // one folder we may not read costs that folder
    }
    // a repository met on the way: git knows what it ignores
    if (isRepo && !gitAsked && (await this.fromGit(rel))) return;
    if (isRepo) this.log.warn('fs:listFiles is listing a repository without its ignore rules', { folder: this.abs(rel) });
    for (const entry of found) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const kind = kindOf(entry);
      if (kind === 'file') this.add(child);
      else if (kind === 'dir') {
        const name = entry.name.toLowerCase();
        if (!NEVER.has(name) && !CACHE_FOLDERS.has(name)) this.queue(child, false);
      }
    }
  }
}

/**
 * The lister behind `fs:listFiles`. Never rejects.
 *
 * Two asks for one folder while the first is still running get one answer: the
 * finder asks each time it opens, and a caller that asks in a loop must not
 * start a git each time.
 */
export function createFileLister(deps: ListFilesDeps): (root: unknown) => Promise<FileListResult> {
  const running = new Map<string, Promise<FileListResult>>();
  const cap = deps.cap ?? MAX_LISTED_FILES;

  const list = async (root: string): Promise<FileListResult> => {
    const started = Date.now();
    const listing = new Listing(root, cap, deps.budgetMs ?? LIST_FILES_BUDGET_MS, deps.git, deps.log);
    try {
      await listing.run();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOTDIR') return { ok: false, reason: 'not-a-directory' };
      if (code === 'ENOENT') return { ok: false, reason: 'not-found' };
      deps.log.warn('fs:listFiles could not read the folder', { root, error: errorText(err) });
      return { ok: false, reason: 'unreadable' };
    }
    const { files, cut } = listing;
    if (cut) {
      deps.log.info('fs:listFiles stopped short', { root, files: files.length, cut, ms: Date.now() - started });
    }
    return { ok: true, root, files, cut, cap };
  };

  return (asked) => {
    if (typeof asked !== 'string' || asked.length === 0 || tooBigToResolve(asked)) {
      return Promise.resolve({ ok: false, reason: 'invalid-path' });
    }
    const decision = deps.scope.resolve(asked);
    if (!decision.ok) return Promise.resolve({ ok: false, reason: decision.reason });
    const root = decision.path;
    const already = running.get(root);
    if (already) return already;
    const run = list(root).finally(() => running.delete(root));
    running.set(root, run);
    return run;
  };
}

// Finding text in the files of open sessions (issue 2094, §5.37): one ripgrep per
// folder, one search per window.
//
// SCOPE. A folder is searched only if its REAL path is an open session's folder.
// Not "inside one", as reading is, and not a file the user picked: the window can
// only choose between sessions. Links are not followed, so nothing outside the
// folder is read. Opening a hit goes through `fs:read` and its own check.
//
// WHAT WAS TYPED IS DATA. There is no shell. The text and the globs are joined to
// their options in one argument (`--regexp=…`), so neither can become an option,
// and `--no-config` keeps out the options in the user's own ripgrep file, some of
// which start programs (`--pre`).
//
// THE PROCESS NEVER OUTLIVES THE QUESTION. A new search, a cancel, the window
// going away, quitting, the line cap and the time budget all end in `stop`, which
// kills it, and nothing a dead search still prints is passed on.
import { spawn as nodeSpawn, type ChildProcessByStdio } from 'child_process';
import fs from 'fs';
import path from 'path';
import type { Readable } from 'stream';
import { errorText } from '../../../shared/error-text';
import {
  MAX_GLOB_TEXT,
  MAX_SEARCHED_FILE_MB,
  MAX_SEARCH_LINES,
  MAX_SEARCH_TEXT,
  SEARCH_BUDGET_MS,
  type FileSearchEvent,
  type FileSearchFile,
  type FileSearchHit,
  type FileSearchProblem,
  type FileSearchRequest,
  type FileSearchStart,
} from '../../../shared/ipc/file-search';
import { NEVER_LISTED_FOLDERS } from '../../git/git-ls-files';
import type { Logger } from '../../log/logger';
import { CACHE_FOLDERS } from '../list-files';
import { isWithinRoot, type ReadScope } from '../read-scope';
import { literalGlob, readGlobs, type Globs } from './globs';
import { patternProblem, RgReader, wantsLineBreak } from './rg-output';

/** Hits are sent in bundles, so ten thousand of them are not ten thousand messages. */
const BUNDLE_MS = 60;
/** The most ripgrep may say about what went wrong before the rest is dropped. */
const MAX_STDERR = 16 * 1024;
/** Windows refuses a command line past 32,767 characters. */
const MAX_COMMAND_CHARS = 30_000;
/**
 * ripgrep holds all the matches of the file it is in, for every thread. Measured: the
 * worst file there can be costs about 300 MB, and more threads than this save nothing.
 */
const THREADS = 4;
/** How long the output is read before main does something else. */
const BUSY_MS = 8;
/** After the time is up and the process was told to go, how long until nobody waits for it. */
const GOODBYE_MS = 1_000;
/** More open sessions than this is not a request from our own window. */
const MAX_FOLDERS = 500;

type Child = ChildProcessByStdio<null, Readable, Readable>;

export interface FileSearchDeps {
  scope: ReadScope;
  log: Logger;
  /** the ripgrep program */
  binary: () => string;
  /** to the window that asked */
  push: (caller: number, event: FileSearchEvent) => void;
  /** overridable for tests */
  maxLines?: number;
  budgetMs?: number;
  spawn?: (command: string, args: string[], cwd: string) => Child;
}

/**
 * The copies `fs:write` and the file operations make beside a file for a moment. Their
 * text is not the user's, and some are held so that nobody else can open them, which
 * would be said as "not everything could be read".
 */
const OUR_COPIES = `**/*.switchboard-${'[0-9a-f]'.repeat(12)}.tmp`;

const start = (command: string, args: string[], cwd: string): Child =>
  nodeSpawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });

interface Folder {
  /** as the window wrote it */
  readonly asked: string;
  readonly root: string;
}

interface Search {
  readonly caller: number;
  readonly req: FileSearchRequest;
  readonly include: Globs;
  readonly exclude: Globs;
  child: Child | null;
  /** nobody is waiting for it: say nothing more */
  over: boolean;
  cut: 'count' | 'time' | null;
  lines: number;
  tooLong: number;
  incomplete: boolean;
  /** stop waiting for the process that is running */
  letGo: (() => void) | null;
  bundle: Map<string, { folder: Folder; path: string; hits: FileSearchHit[] }>;
  timer: ReturnType<typeof setTimeout> | null;
}

const same = (a: string, b: string): boolean => isWithinRoot(a, b) && isWithinRoot(b, a);

/** Is there a repository here or above? Then git's rules say what is not worth reading. */
async function inRepository(folder: string): Promise<boolean> {
  for (let at = folder; ; at = path.dirname(at)) {
    try {
      await fs.promises.access(path.join(at, '.git'));
      return true;
    } catch {
      if (path.dirname(at) === at) return false;
    }
  }
}

const isText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length <= max && !v.includes(String.fromCharCode(0));

/** The request, if every part of it is what it should be. */
function readRequest(raw: unknown): FileSearchRequest | null {
  const r = (raw ?? {}) as Partial<Record<keyof FileSearchRequest, unknown>>;
  if (!isText(r.id, 100) || r.id === '') return null;
  if (!isText(r.text, MAX_SEARCH_TEXT) || r.text === '') return null;
  if (!isText(r.include, MAX_GLOB_TEXT) || !isText(r.exclude, MAX_GLOB_TEXT)) return null;
  if (!Array.isArray(r.folders) || r.folders.length > MAX_FOLDERS) return null;
  return {
    id: r.id,
    text: r.text,
    include: r.include,
    exclude: r.exclude,
    folders: r.folders.filter((f): f is string => typeof f === 'string'),
    regex: r.regex === true,
    matchCase: r.matchCase === true,
    wholeWord: r.wholeWord === true,
  };
}

/** Everything ripgrep is told. Exported for the test that reads it. */
export function ripgrepArgs(
  req: FileSearchRequest,
  exclude: readonly string[],
  skip: readonly string[],
  maxLines: number
): string[] {
  return [
    '--no-config',
    '--json',
    '--no-follow',
    `--threads=${THREADS}`,
    '--no-ignore-messages',
    // what git ignores and nothing else: `.ignore` files are ripgrep's own idea,
    // and quick-open does not know them
    '--no-ignore-dot',
    '--hidden',
    // `$` before the line break of a Windows file
    '--crlf',
    // its own engine, or PCRE2 for a pattern that needs looking around
    '--engine=auto',
    `--max-filesize=${MAX_SEARCHED_FILE_MB}M`,
    // it holds one file's matches until it has them all
    `--max-count=${maxLines + 1}`,
    req.matchCase ? '--case-sensitive' : '--ignore-case',
    ...(req.wholeWord ? ['--word-regexp'] : []),
    ...(req.regex ? [] : ['--fixed-strings']),
    ...exclude.map((p) => `--iglob=!${p}`),
    ...skip.map((p) => `--glob=!${p}`),
    `--regexp=${req.text}`,
    '--',
    '.',
  ];
}

export class FileSearchService {
  /** the one running for each window */
  private readonly running = new Map<number, Search>();

  constructor(private readonly deps: FileSearchDeps) {}

  /** Look for it. Whatever this window was looking for before is over, also when this is refused. */
  search(caller: number, raw: unknown): FileSearchStart {
    this.cancel(caller);
    const req = readRequest(raw);
    if (!req) {
      this.deps.log.warn('fs:search refused: bad-request');
      return { ok: false, reason: 'bad-request' };
    }
    const { folders, missed } = this.foldersOf(req.folders);
    if (folders.length === 0) {
      this.deps.log.warn('fs:search refused: no-folder', { folders: req.folders.slice(0, 5).map((f) => f.slice(0, 200)) });
      return { ok: false, reason: 'no-folder' };
    }
    const windows = process.platform === 'win32';
    const include = readGlobs(req.include, windows);
    const exclude = readGlobs(req.exclude, windows);
    const lineBreak = req.regex && wantsLineBreak(req.text);
    if (!include || !exclude || lineBreak) {
      const problem: FileSearchProblem = { kind: !include ? 'include' : !exclude ? 'exclude' : 'line-break' };
      this.deps.push(caller, { id: req.id, type: 'done', cut: null, tooLong: 0, incomplete: false, problem });
      return { ok: true };
    }
    const search: Search = {
      caller,
      req,
      include,
      exclude,
      child: null,
      over: false,
      cut: null,
      lines: 0,
      tooLong: 0,
      incomplete: missed,
      letGo: null,
      bundle: new Map(),
      timer: null,
    };
    this.running.set(caller, search);
    void this.run(search, folders);
    return { ok: true };
  }

  /** This window's search is over. With an `id`, only if it is that one. */
  cancel(caller: number, id?: unknown): void {
    const search = this.running.get(caller);
    if (!search || (id !== undefined && search.req.id !== id)) return;
    this.stop(search);
  }

  /** Quit. */
  stopAll(): void {
    for (const search of [...this.running.values()]) this.stop(search);
  }

  /** the processes running now, for tests and diagnostics */
  processes(): number[] {
    return [...this.running.values()].flatMap((s) => (s.child?.pid === undefined ? [] : [s.child.pid]));
  }

  private stop(search: Search): void {
    search.over = true;
    if (search.timer) clearTimeout(search.timer);
    search.timer = null;
    search.bundle.clear();
    search.child?.kill();
    if (this.running.get(search.caller) === search) this.running.delete(search.caller);
  }

  /** The open sessions' folders among these, each once, by real path. `missed`: one was not, or is gone. */
  private foldersOf(asked: readonly string[]): { folders: Folder[]; missed: boolean } {
    const open = this.deps.scope.sessionRoots();
    const out: Folder[] = [];
    let missed = false;
    for (const folder of asked) {
      const at = this.deps.scope.resolve(folder);
      if (!at.ok || !open.some((root) => same(root, at.path))) {
        missed = true;
        continue;
      }
      if (!out.some((f) => same(f.root, at.path))) out.push({ asked: folder, root: at.path });
    }
    return { folders: out, missed };
  }

  private async run(search: Search, folders: readonly Folder[]): Promise<void> {
    const started = Date.now();
    let deadline = setTimeout(() => {
      search.cut ??= 'time';
      search.child?.kill();
      // one that hangs on a dead network drive cannot be made to go
      deadline = setTimeout(() => {
        this.deps.log.warn('fs:search: the search program did not stop', { pid: search.child?.pid });
        search.letGo?.();
      }, GOODBYE_MS);
    }, this.deps.budgetMs ?? SEARCH_BUDGET_MS);
    let problem: FileSearchProblem | null = null;
    try {
      for (const folder of folders) {
        if (search.over || search.cut || problem) break;
        // a session's folder inside this one is searched as itself, so that a file
        // is listed once, and also when this folder's repository ignores it
        const inside = folders
          .filter((f) => f !== folder && isWithinRoot(folder.root, f.root))
          .map((f) => literalGlob(path.relative(folder.root, f.root).split(path.sep).join('/')));
        const caches = (await inRepository(folder.root)) ? [] : [...CACHE_FOLDERS];
        if (search.over || search.cut) break;
        const never = [...[...NEVER_LISTED_FOLDERS, ...caches].map((name) => `**/${name}`), OUR_COPIES];
        problem = await this.one(search, folder, [...search.exclude.patterns, ...never], inside);
      }
    } catch (err) {
      this.deps.log.error('fs:search failed', { error: errorText(err) });
      problem = { kind: 'failed' };
    } finally {
      clearTimeout(deadline);
    }
    if (search.over) return;
    this.flush(search);
    this.deps.push(search.caller, {
      id: search.req.id,
      type: 'done',
      cut: search.cut,
      tooLong: search.tooLong,
      incomplete: search.incomplete,
      problem,
    });
    this.stop(search);
    // never the text: it can be anything the user has in a file
    this.deps.log.info('fs:search finished', {
      folders: folders.length,
      lines: search.lines,
      cut: search.cut,
      incomplete: search.incomplete,
      problem: problem?.kind ?? null,
      ms: Date.now() - started,
    });
  }

  /** One folder. Resolves when its process is gone, with what went wrong if anything did. */
  private one(
    search: Search,
    folder: Folder,
    exclude: readonly string[],
    skip: readonly string[]
  ): Promise<FileSearchProblem | null> {
    const cap = this.deps.maxLines ?? MAX_SEARCH_LINES;
    const args = ripgrepArgs(search.req, exclude, skip, cap);
    // a quote and a backslash take two on a Windows command line
    if (args.reduce((n, a) => n + a.length + a.split(/["\\]/).length + 2, 0) > MAX_COMMAND_CHARS) {
      this.deps.log.warn('fs:search: too much to put on a command line', { root: folder.root });
      return Promise.resolve({ kind: 'failed' });
    }
    return new Promise((resolve) => {
      let child: Child;
      const unavailable = (err: unknown): void => {
        const binary = this.deps.binary();
        this.deps.log.error('fs:search could not start the search program', { binary, root: folder.root, error: errorText(err) });
        // "no such file" is said of the folder too: gone since it was checked, or a
        // path too long to start a program in. That costs this folder only.
        if ((err as NodeJS.ErrnoException).code === 'ENOENT' && fs.statSync(binary, { throwIfNoEntry: false })?.isFile()) {
          search.incomplete = true;
          resolve(null);
        } else resolve({ kind: 'unavailable' });
      };
      try {
        child = (this.deps.spawn ?? start)(this.deps.binary(), args, folder.root);
      } catch (err) {
        unavailable(err);
        return;
      }
      child.on('error', (err) => {
        // a failed `kill` lands here too, and that is not a program that is missing
        if (child.pid === undefined) unavailable(err);
        else this.deps.log.warn('fs:search: the search program had an error', { error: errorText(err) });
      });
      // a program that did not start can come without its pipes, or with broken ones,
      // and an error nobody listens to would end the app
      for (const pipe of [child.stdout, child.stderr] as Array<Readable | undefined>) {
        pipe?.on('error', (err) => this.deps.log.warn('fs:search: a pipe broke', { error: errorText(err) }));
      }
      if (child.pid === undefined) return;
      search.child = child;
      search.letGo = () => {
        search.child = null;
        resolve(null);
      };
      const quiet = (): boolean => search.over || search.cut !== null;
      const reader = new RgReader({
        wants: (name) => search.include.empty || search.include.matches(relative(name)),
        hit: (name, hit) => {
          if (quiet()) return;
          if (search.lines >= cap) {
            search.cut = 'count';
            child.kill();
            return;
          }
          search.lines += 1;
          this.add(search, folder, relative(name), hit);
        },
        tooLong: () => {
          search.tooLong += 1;
        },
        unread: () => {
          search.incomplete = true;
        },
      });
      // Chunks can come faster than timers are looked at, and then nothing else in
      // the app gets a turn: not a cancel, not the end of the time.
      let busy = 0;
      child.stdout.on('data', (chunk: Buffer) => {
        if (quiet()) return;
        const from = performance.now();
        reader.push(chunk);
        busy += performance.now() - from;
        if (busy < BUSY_MS) return;
        busy = 0;
        child.stdout.pause();
        setImmediate(() => child.stdout.resume());
      });
      let said = '';
      child.stderr.on('data', (chunk: Buffer) => {
        if (said.length < MAX_STDERR) said += chunk.toString('utf8');
      });
      child.on('close', (code) => {
        if (search.child === child) search.child = null;
        // 0 found something, 1 found nothing
        if (quiet() || code === 0 || code === 1) {
          resolve(null);
          return;
        }
        // It went on to the end: a file or a folder it could not read, or a pattern
        // that ran into its own limit in one. That costs those and not the search.
        if (code === 2 && reader.finished) {
          search.incomplete = true;
          this.deps.log.warn('fs:search: not everything could be read', { root: folder.root, said: said.slice(0, 500) });
          resolve(null);
          return;
        }
        if (/error parsing glob/.test(said)) {
          resolve({ kind: 'exclude' });
          return;
        }
        const detail = patternProblem(said);
        if (detail !== null) {
          resolve({ kind: 'pattern', detail });
          return;
        }
        this.deps.log.warn('fs:search: the search program gave up', { code, said: said.slice(0, 500) });
        resolve({ kind: 'failed' });
      });
    });
  }

  private add(search: Search, folder: Folder, rel: string, hit: FileSearchHit): void {
    const key = `${folder.root}|${rel}`;
    const entry = search.bundle.get(key) ?? { folder, path: rel, hits: [] };
    entry.hits.push(hit);
    search.bundle.set(key, entry);
    // the first ones at once
    if (search.lines === 1) this.flush(search);
    else search.timer ??= setTimeout(() => this.flush(search), BUNDLE_MS);
  }

  private flush(search: Search): void {
    if (search.timer) clearTimeout(search.timer);
    search.timer = null;
    if (search.over || search.bundle.size === 0) return;
    const files: FileSearchFile[] = [...search.bundle.values()].map((e) => ({
      folder: e.folder.asked,
      root: e.folder.root,
      path: e.path,
      hits: e.hits,
    }));
    search.bundle = new Map();
    this.deps.push(search.caller, { id: search.req.id, type: 'found', files });
  }
}

/** `./src/a.ts`, however this platform writes it, as `src/a.ts`. */
function relative(name: string): string {
  const slashed = path.sep === '/' ? name : name.split(path.sep).join('/');
  return slashed.startsWith('./') ? slashed.slice(2) : slashed;
}

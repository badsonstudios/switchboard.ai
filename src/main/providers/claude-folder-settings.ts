// Whether a project's own Claude settings are used in a session the app starts there: the
// user decides, on the card, as with Codex (`codex/folder-settings.ts`).
//
// CLAUDE CODE KEEPS THE ANSWER. Whether the user trusts a folder is one fact of theirs, and
// the CLI says it: `claude workspace-trust --json --trust-only`. The app asks, and never
// opens or writes Claude Code's own file. A yes given here is handed to the CLI with the
// session's `initialize`, and the CLI saves it.
//
// IN THIS ORDER, before a start:
//   1. The files. A folder with nothing to decide about starts as it always did, and no
//      program is started to find that out (`claude-folder-contents.ts`).
//   2. The CLI. A folder the user trusts starts as it always did, too.
//   3. The user's answer in the app: "use" from this run of the app that the CLI has not
//      saved yet, or "leave them out", which is for exactly this text.
//   4. Nobody has decided: the settings are left out, and the card says so.
//
// LEFT OUT, in one of two ways:
//   - `held`: `--ignore-persisted-trust`. The project's instructions stay. ONLY for a CLI
//     that has just answered, because an older one ends on a flag it does not know: every
//     CLI that knows `--trust-only` knows the flag (measured: 2.1.358; 2.1.332 has the flag
//     and not the question, 2.1.289 has neither). It leaves out what the project approves,
//     and not what the USER's own settings approve by name or all at once, so the project's
//     tool servers are refused by name too, in the settings the app hands over (`refuse`).
//   - `user-only`: `--setting-sources user`, which every version knows. Nothing of the
//     project's `.claude` is loaded, its CLAUDE.md included. Also for a project whose tool
//     servers cannot be named.
//
// ONE PROJECT IS ASKED ABOUT ONCE. A yes is remembered for as long as the app runs. A no is
// shared while it is on its way and a few seconds more, for all the sessions that open with
// the app, and then forgotten: somebody may have just said yes in a terminal.
//
// FAIL-SAFE: whatever goes wrong in here ends in "left out", and never in a session that
// does not open.
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { FolderSettingsAsk, FolderSettingsDecision, FolderUnreadable } from '../../shared/folder-ai-settings';
import { runCapture } from '../transport/run-capture';
import { resolveCliPath } from './claude-cli-path';
import { SETTINGS_FILES, TASKS_FILE, hasServers, readClaudeContents, readServerNames, upFrom, type ClaudePlace } from './claude-folder-contents';
import { FolderDecisions } from './codex/folder-decisions';
import { TooMuch, isAbsent, type FolderContents, type Stop } from './codex/folder-contents';

/** A yes the CLI has still to save, for the session's `initialize`. */
export interface AcceptFolder {
  directory: string;
  /** what the CLI said to it */
  saved(ok: boolean): void;
}

/** How a session starts. */
export interface ClaudeFolder {
  way: 'as-ever' | 'held' | 'user-only';
  /** `held`: the project's tool servers */
  refuse?: string[];
  accept?: AcceptFolder;
  /** settings that are left out because nobody has decided about them */
  ask?: FolderSettingsAsk;
}

/** What the CLI says about a folder. */
export interface CliTrust {
  trusted: boolean;
  /** the folder it was asked in, with no links in it */
  directory: string;
  /** what the answer is for: the repository's main checkout, or that folder */
  root: string;
}

/** An answer, and the folder the CLI was started in for it. */
type Said = CliTrust & { asked: string };

/** Asked with the user's own settings alone, so that nothing of the project takes part in the answer. */
export const TRUST_QUESTION = ['--setting-sources', 'user', 'workspace-trust', '--json', '--trust-only'] as const;

const FILES_MS = 5_000;
/** in so many steps, so that a moment in which the app itself was busy counts as one of them */
const STEPS = 50;
const CLI_MS = 15_000;
const NO_LASTS_MS = 5_000;

const WINDOWS = process.platform === 'win32';
const fold = (p: string): string => (WINDOWS ? p.toLowerCase() : p);
const samePath = (a: string, b: string): boolean => fold(path.resolve(a)) === fold(path.resolve(b));

// ── the CLI's answer ───────────────────────────────────────────────────────

/** The last line that is JSON: the CLI may have something to say before it. `undefined`: that is no answer. */
export function readTrust(stdout: string): CliTrust | undefined {
  for (const line of stdout.split('\n').reverse()) {
    let v: Record<string, unknown> | null;
    try {
      v = JSON.parse(line) as Record<string, unknown> | null;
    } catch {
      continue;
    }
    if (typeof v?.trusted !== 'boolean' || typeof v.directory !== 'string' || v.directory === '') return undefined;
    return { trusted: v.trusted, directory: v.directory, root: typeof v.root === 'string' && v.root !== '' ? v.root : v.directory };
  }
  return undefined;
}

/** Never rejects. */
export async function askClaude(cwd: string, env: NodeJS.ProcessEnv = {}): Promise<CliTrust | undefined> {
  const cli = resolveCliPath();
  if (!cli) return undefined;
  const got = await runCapture(cli, TRUST_QUESTION, { cwd, signal: AbortSignal.timeout(CLI_MS), env: { ...env, ELECTRON_RUN_AS_NODE: undefined } });
  return got.code === 0 ? readTrust(got.stdout) : undefined;
}

// ── places ─────────────────────────────────────────────────────────────────

const disk = fs.promises;
const orAbsent = async <T>(p: Promise<T>): Promise<T | undefined> => {
  try {
    return await p;
  } catch (err) {
    if (isAbsent(err)) return undefined;
    throw err;
  }
};

/** The folders with the user's own Claude settings, which are theirs wherever the session is. */
function ownFolders(env: NodeJS.ProcessEnv): string[] {
  const homes = [os.homedir()];
  try {
    // the account's, where the environment names another
    homes.push(os.userInfo().homedir);
  } catch {
    // an account without an entry: the first is all there is
  }
  return [...homes.map((h) => path.join(h, '.claude')), ...(env.CLAUDE_CONFIG_DIR ? [path.resolve(env.CLAUDE_CONFIG_DIR)] : [])];
}

const smallText = async (p: string): Promise<string> => {
  const s = await disk.stat(p);
  if (!s.isFile() || s.size > 64 * 1024) throw new Error('not a small file');
  return (await disk.readFile(p, 'utf8')).trim();
};

/**
 * The main checkout of a linked worktree, when both sides say so. A name on another
 * computer is not followed.
 */
async function mainCheckoutOf(root: string): Promise<string | undefined> {
  try {
    const dotGit = path.join(root, '.git');
    if (!(await disk.lstat(dotGit)).isFile()) return undefined;
    const named = /^gitdir:\s*(.+)$/.exec(await smallText(dotGit))?.[1];
    if (!named) return undefined;
    const at = path.resolve(root, named.trim());
    if (at.startsWith('\\\\') && !root.startsWith('\\\\')) return undefined;
    const gitDir = await disk.realpath(at);
    if (path.basename(path.dirname(gitDir)) !== 'worktrees') return undefined;
    const back = await disk.realpath(path.resolve(gitDir, await smallText(path.join(gitDir, 'gitdir'))));
    if (!samePath(back, dotGit)) return undefined;
    const common = path.dirname(path.dirname(gitDir));
    const main = path.dirname(common);
    const its = await orAbsent(disk.realpath(path.join(main, '.git')));
    return its !== undefined && samePath(its, common) ? main : undefined;
  } catch {
    return undefined;
  }
}

interface Place extends ClaudePlace {
  /** the project: one answer is for all of it */
  key: string;
  /** what the user reads: the main checkout, for a worktree */
  folder: string;
  /** Claude Code never saves a yes for the home folder */
  home: boolean;
}

async function placeOf(cwd: string, env: NodeJS.ProcessEnv): Promise<Place> {
  const asked = path.resolve(cwd);
  const here = await disk.realpath(asked);
  if (!(await disk.stat(here)).isDirectory()) throw new Error('not a folder');
  let checkout: string | undefined;
  for (const dir of upFrom(here)) {
    if ((await orAbsent(disk.lstat(path.join(dir, '.git')))) === undefined) continue;
    checkout = dir;
    break;
  }
  const root = checkout ?? here;
  const main = checkout === undefined ? undefined : await mainCheckoutOf(checkout);
  const mine: string[] = [];
  for (const own of ownFolders(env)) mine.push(own, (await orAbsent(disk.realpath(own))) ?? own);
  const home = await disk.realpath(os.homedir()).catch(() => os.homedir());
  mine.push(path.join(home, '.claude'));
  const folder = main ?? root;
  return { here, asked, root, ...(main === undefined ? {} : { main }), git: checkout !== undefined, mine, folder, key: `claude:${fold(folder)}`, home: samePath(folder, home) };
}

/** For a folder nobody could look at. */
function placeUnseen(cwd: string): Pick<Place, 'key' | 'folder'> {
  const folder = path.resolve(cwd);
  return { folder, key: `claude:${fold(folder)}` };
}

// ── the answer ─────────────────────────────────────────────────────────────

class TooSlow extends Error {}

const nothingRead = (which: FolderUnreadable): FolderContents & { unreadable: FolderUnreadable } => ({ digest: '', programs: [], settings: [], files: [], unreadable: which });

type Log = { info(msg: string, data?: Record<string, unknown>): void; warn(msg: string, data?: Record<string, unknown>): void };

export interface ClaudeFoldersOptions {
  /** the answers the app keeps itself */
  kept?: FolderDecisions;
  ask?: (cwd: string) => Promise<CliTrust | undefined>;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  /** how long the files may take before they count as unreadable */
  filesMs?: number;
}

export class ClaudeFolders {
  readonly kept: FolderDecisions;
  /** which CLI is asked; the stand-in of the window tests puts itself here */
  asks: (cwd: string) => Promise<CliTrust | undefined>;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;
  private readonly filesMs: number;
  private log: Log = { info: () => {}, warn: () => {} };
  /** projects, and folders of their own, the CLI has called trusted */
  private readonly trusted = new Set<string>();
  /** the CLI's answer about a project, on its way or just come */
  private readonly said = new Map<string, { answer: Promise<Said | undefined>; until: number }>();
  /** project -> the text the user has said yes to, until the CLI says it is trusted */
  private readonly yes = new Map<string, string>();

  constructor(opts: ClaudeFoldersOptions = {}) {
    this.kept = opts.kept ?? new FolderDecisions({ file: 'claude-folders.json', ai: 'Claude' });
    this.asks = opts.ask ?? askClaude;
    this.env = opts.env ?? process.env;
    this.now = opts.now ?? Date.now;
    this.filesMs = opts.filesMs ?? FILES_MS;
  }

  open(dir: string, log: Log): void {
    this.log = log;
    this.kept.open(dir, log);
  }

  /** Never rejects, and answers in time. */
  async look(cwd: string): Promise<ClaudeFolder> {
    let place: Place;
    try {
      place = await this.inTime(() => placeOf(cwd, this.env));
    } catch {
      return this.unseen(cwd);
    }
    if (this.isTrusted(place)) return { way: 'as-ever' };

    let read: FolderContents & { unreadable?: FolderUnreadable };
    let servers: string[] | undefined;
    try {
      const all = await this.inTime((stop) => readClaudeContents(place, stop));
      if (!all.runs) return { way: 'as-ever' };
      read = { digest: all.digest, programs: all.programs, settings: all.settings, files: all.files };
      servers = all.servers;
    } catch (err) {
      read = nothingRead(err instanceof TooMuch ? err.which : 'unread');
      // one that takes too long is not waited for twice
      if (!(err instanceof TooSlow)) servers = await this.inTime((stop) => readServerNames(place, stop)).catch(() => undefined);
    }

    const cli = await this.cliSays(place);
    if (cli?.trusted) {
      this.nowTrusted(place, cli);
      return { way: 'as-ever' };
    }
    const byCli = cli !== undefined && !place.home;
    if (byCli && read.digest !== '' && this.yes.get(place.key) === read.digest) return { way: 'as-ever', accept: this.accept(place, cli) };
    const answer = read.digest === '' ? undefined : this.kept.answer(place.key, read.digest);
    if (answer === 'use' && !byCli) return { way: 'as-ever' };
    const how: Pick<ClaudeFolder, 'way' | 'refuse'> = cli === undefined || !servers ? { way: 'user-only' } : { way: 'held', ...(servers.length > 0 && { refuse: servers }) };
    if (answer === 'leave') return how;
    return {
      ...how,
      ask: { folder: place.folder, key: place.key, ...read, claude: { kept: byCli ? 'cli' : 'app', off: how.way === 'held' ? 'servers' : 'project' } },
    };
  }

  /**
   * For a start that nobody looked for first: a few looks at names. Anything there is
   * left out.
   */
  without(cwd: string): ClaudeFolder {
    try {
      const mine = ownFolders(this.env).map(fold);
      const up = upFrom(path.resolve(cwd));
      const root = up.findIndex((dir) => fs.existsSync(path.join(dir, '.git')));
      const there = up.some((dir, i) => {
        const servers = path.join(dir, '.mcp.json');
        if (fs.existsSync(servers) && hasServers(JSON.parse(fs.readFileSync(servers, 'utf8')) as Record<string, unknown>)) return true;
        if (root >= 0 && i > root) return false;
        const own = path.join(dir, '.claude');
        const names = [...(i === 0 ? [...SETTINGS_FILES, TASKS_FILE] : []), 'skills', 'commands', 'agents'];
        return !mine.includes(fold(own)) && names.some((n) => fs.existsSync(path.join(own, n)));
      });
      return there ? this.unseen(cwd) : { way: 'as-ever' };
    } catch {
      return this.unseen(cwd);
    }
  }

  private unseen(cwd: string): ClaudeFolder {
    return { way: 'user-only', ask: { ...placeUnseen(cwd), ...nothingRead('unread'), claude: { kept: 'app', off: 'project' } } };
  }

  /** The user pressed a button on a card. True when the answer stands. */
  decide(ask: FolderSettingsAsk, use: boolean): boolean {
    if (ask.unreadable || !ask.digest) return false;
    if (!use || ask.claude?.kept !== 'cli') return this.kept.decide(ask, use);
    this.yes.set(ask.key, ask.digest);
    this.said.delete(ask.key);
    this.forgetKept(ask.key);
    return true;
  }

  list(): FolderSettingsDecision[] {
    return this.kept.list();
  }

  forget(key: string): void {
    this.kept.forget(key);
  }

  // ── inside ───────────────────────────────────────────────────────────────

  private isTrusted(place: Place): boolean {
    return this.trusted.has(place.key) || this.trusted.has(fold(place.here));
  }

  private nowTrusted(place: Place, cli: CliTrust): void {
    if (samePath(cli.root, place.folder)) {
      this.trusted.add(place.key);
      this.yes.delete(place.key);
      // their word in Claude Code goes over an older one here
      this.forgetKept(place.key);
    } else this.trusted.add(fold(place.here));
  }

  private forgetKept(key: string): void {
    if (this.kept.list().some((k) => k.key === key)) this.kept.forget(key);
  }

  private accept(place: Place, cli: Said): AcceptFolder {
    // the answer may have come from another folder of the project
    const directory = cli.asked === place.asked ? cli.directory : place.here;
    return {
      directory,
      saved: (ok) => {
        this.said.delete(place.key);
        if (ok) this.log.info('claude folder: Claude Code saved the yes');
        else this.log.warn('claude folder: Claude Code did not save the yes; it is handed over again with the next start');
      },
    };
  }

  /** The CLI's answer for this folder; one that is about its whole project is shared. */
  private async cliSays(place: Place): Promise<Said | undefined> {
    const shared = this.said.get(place.key);
    if (shared && this.now() < shared.until) {
      const got = await shared.answer;
      if (got === undefined || samePath(got.root, place.folder)) return got;
      return this.askIn(place);
    }
    const answer = this.askIn(place);
    const entry = { answer, until: Infinity };
    this.said.set(place.key, entry);
    await answer;
    entry.until = this.now() + NO_LASTS_MS;
    return answer;
  }

  private async askIn(place: Place): Promise<Said | undefined> {
    try {
      const got = await this.asks(place.asked);
      // an answer about another folder is none; Claude Code may say a short name of Windows
      if (!got || !samePath(await disk.realpath(got.directory), place.here)) return undefined;
      return { ...got, asked: place.asked, root: await disk.realpath(got.root).catch(() => got.root) };
    } catch {
      return undefined;
    }
  }

  private async inTime<T>(work: (stop: Stop) => Promise<T>): Promise<T> {
    const stop: Stop = { now: false };
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        work(stop),
        new Promise<never>((_, no) => {
          let steps = 0;
          timer = setInterval(() => {
            if (++steps >= STEPS) no(new TooSlow('it takes too long'));
          }, this.filesMs / STEPS);
        }),
      ]);
    } finally {
      clearInterval(timer);
      stop.now = true;
    }
  }
}

/** The app's one. `index.ts` opens it before any session can start. */
export const claudeFolders = new ClaudeFolders();

// ── the start ──────────────────────────────────────────────────────────────

const SOURCES = '--setting-sources';

/**
 * The CLI options for a way of starting, in front of the person's own (`extra`, changed in
 * place). The CLI goes by the last value of an option, so theirs for the sources goes.
 */
export function folderArgs(way: ClaudeFolder['way'], extra: string[]): string[] {
  if (way === 'held') return ['--ignore-persisted-trust'];
  if (way === 'as-ever') return [];
  for (let i = extra.length - 1; i >= 0; i--) if (extra[i] === SOURCES || extra[i].startsWith(`${SOURCES}=`)) extra.splice(i, 1);
  return [SOURCES, 'user'];
}

/** what `lookBefore` answers, and `buildSpawn` is handed */
export interface ClaudeLooked {
  cwd: string;
  folder: ClaudeFolder;
}

export const lookBefore = async (folders: ClaudeFolders, cwd: string): Promise<ClaudeLooked> => ({ cwd, folder: await folders.look(cwd) });

/** What holds for this start: what was looked up for this very folder, or a quick look. */
export function folderFor(folders: ClaudeFolders, cwd: string, looked: unknown): ClaudeFolder {
  const l = looked as ClaudeLooked | undefined;
  return l?.cwd === cwd ? l.folder : folders.without(cwd);
}

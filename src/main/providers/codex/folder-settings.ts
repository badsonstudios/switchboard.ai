// Whether a folder's own Codex settings are used: the user decides, on the card of a
// session there.
//
// Codex reads settings from the `.codex` folder of the folder it works in, and of
// every folder above that up to the repository's root (READ in Codex's source at
// `rust-v0.180.0`, `config/src/loader/mod.rs`). Whether they count is one value per
// folder, `projects.<path>.trust_level`. This module says what that value is for a
// session the app starts, and the provider hands it over in `CODEX_CONFIG`, which
// the adapter passes to Codex as `-c projects=…`: over every settings file, for that
// process alone. Nothing is ever written to the user's own Codex settings.
//
// WHO DECIDES, in this order:
//   1. the user in Codex itself: an entry of theirs stands, and the app adds none;
//   2. the user in the app, for this repository and exactly this text
//      (`folder-decisions.ts`);
//   3. nobody: the settings are left out, and the card says so.
//
// The value is always given, so that it is the same in every version.
//
// SKILLS in a `.codex` folder have a setting of their own (`skills.config`): each is
// left out by its path, or the whole list of skills is, where they cannot be named.
// Skills in `.agents/skills` are instructions, as `AGENTS.md` is: they stay.
//
// THE PRICE OF "LEFT OUT": Codex does not load the `AGENTS.md` of such a folder either
// (`core/src/agents_md.rs`), and those are the project's instructions, not Codex
// settings. So the session is told to read them itself (`readFirst`).
//
// A folder without a `.codex` has nothing to decide, and nothing is done to it. The
// user's own settings file is not opened for one.
//
// NO START WAITS LONG FOR A FOLDER. `startsAt` is a few looks at names; only a folder
// that has something is read (`lookAtFolder`), beside the app's other work and for a
// few seconds at the most.
//
// FAIL-SAFE: whatever goes wrong in here ends in "left out", and never in a session
// that does not open.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { parse as parseToml } from 'smol-toml';
import type { FolderSettingsAsk, FolderUnreadable } from '../../../shared/folder-ai-settings';
import { FROM_MAIN, TooMuch, isAbsent, readContents, skillsIn, type FolderContents, type Stop } from './folder-contents';

export type TrustLevel = 'trusted' | 'untrusted';
/** `projects`, as Codex's settings have it */
export type CodexProjects = Record<string, { trust_level: TrustLevel }>;

export interface CodexFolder {
  /** the entries for `CODEX_CONFIG.projects`; empty: Codex and its adapter go by what they have */
  projects: CodexProjects;
  /** the skills to leave out, by path; 'all': they could not all be named */
  skillsOut?: readonly string[] | 'all';
  /** settings that are left out because nobody has decided about them */
  ask?: FolderSettingsAsk;
  /** the project's instruction files Codex will not load by itself, relative to the session's folder */
  readFirst: string[];
}

/** What the app keeps of the user's answers (`folder-decisions.ts`). */
export interface FolderAnswers {
  /** `undefined`: nobody has decided about this text in this repository */
  answer(key: string, digest: string): 'use' | 'leave' | undefined;
}

export interface FolderLookOptions {
  answers: FolderAnswers;
  /** `projects` of a `CODEX_CONFIG` the app itself was started with: the user's own as well */
  inherited?: unknown;
  /** the environment that says where the user's Codex settings are */
  env?: NodeJS.ProcessEnv;
  /** how long it may take before the settings count as unreadable */
  waitMs?: number;
}

const WAIT_MS = 5_000;
/** in so many steps, so that a moment in which the app itself was busy counts as one of them */
const WAIT_STEPS = 50;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const WINDOWS = process.platform === 'win32';

// ── paths ──────────────────────────────────────────────────────────────────

/** Codex folds ASCII case on Windows and nothing else, so neither does this */
const fold = (p: string): string => (WINDOWS ? p.replace(/[A-Z]/g, (c) => c.toLowerCase()) : p);

function realOf(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}

/** The spellings Codex looks a folder up under, the one it tries first in front. */
function spellings(dir: string): string[] {
  const real = realOf(dir);
  return fold(real) === fold(dir) ? [real] : [real, dir];
}

const samePlace = (a: string, b: string): boolean => fold(realOf(a)) === fold(realOf(b));

/** `undefined` when it is not there; throws when that cannot be told. */
function statOf(p: string): fs.Stats | undefined {
  try {
    return fs.statSync(p);
  } catch (err) {
    if (isAbsent(err)) return undefined;
    throw err;
  }
}

/** Windows and Codex take a name without the dots and blanks at its end; Node does not. */
const tidy = (p: string): string =>
  WINDOWS && !p.startsWith('\\\\?\\') ? p.split(path.sep).map((s) => s.replace(/(?<=[^. ])[. ]+$/, '')).join(path.sep) : p;

/** The folder and those above it, nearest first. */
function upFrom(dir: string): string[] {
  const out = [dir];
  for (let up = path.dirname(dir); up !== out[out.length - 1]; up = path.dirname(up)) out.push(up);
  return out;
}

/** The checkout `cwd` is in, by Codex's rule: a `.git` file, or a `.git` folder with a HEAD. */
function checkoutOf(dirs: readonly string[]): string | undefined {
  return dirs.find((d) => {
    const dotGit = path.join(d, '.git');
    const stat = statOf(dotGit);
    return !!stat && (!stat.isDirectory() || statOf(path.join(dotGit, 'HEAD')) !== undefined);
  });
}

const smallText = (p: string): string => {
  const stat = fs.statSync(p);
  if (!stat.isFile() || stat.size > 64 * 1024) throw new Error('not a small file');
  return fs.readFileSync(p, 'utf8').trim();
};

/**
 * The main checkout of a linked worktree, by Codex's rule (`git-utils/src/trust.rs`):
 * both sides have to say so. `undefined`: this checkout has none. Throws when that cannot be made out.
 */
function mainCheckoutOf(root: string): string | undefined {
  const dotGit = path.join(root, '.git');
  if (fs.statSync(dotGit).isDirectory()) return undefined;
  if (!fs.lstatSync(dotGit).isFile()) throw new Error('.git is neither a file nor a folder');
  const named = /^gitdir:\s*(.+)$/.exec(smallText(dotGit))?.[1];
  if (!named) throw new Error('.git names nothing');
  const at = path.resolve(root, named.trim());
  if (at.startsWith('\\\\') && !root.startsWith('\\\\')) throw new Error('.git names another computer');
  const gitDir = fs.realpathSync.native(at);
  if (path.basename(path.dirname(gitDir)) !== 'worktrees') {
    if (!statOf(gitDir)!.isDirectory() || statOf(path.join(gitDir, 'commondir'))) throw new Error('no checkout Codex would know');
    return undefined; // a repository whose own folder is elsewhere: a submodule
  }
  const common = path.dirname(path.dirname(gitDir));
  const back = path.resolve(gitDir, smallText(path.join(gitDir, 'gitdir')));
  if (path.basename(back) !== '.git' || !samePlace(path.dirname(back), root)) throw new Error('the repository knows another worktree');
  if (!samePlace(path.resolve(gitDir, smallText(path.join(gitDir, 'commondir'))), common)) throw new Error('two repositories');
  const main = path.dirname(common);
  // Codex goes by the path as it is written
  if (!samePlace(path.dirname(path.dirname(path.dirname(at))), main)) throw new Error('two repositories');
  const its = statOf(path.join(main, '.git'));
  if (!its) return undefined; // a bare repository
  if (!its.isDirectory()) throw new Error('its .git points on');
  return samePlace(path.join(main, '.git'), common) ? main : undefined;
}

// ── what the user has decided in Codex ─────────────────────────────────────

const codexHome = (env: NodeJS.ProcessEnv): string => env.CODEX_HOME || path.join(os.homedir(), '.codex');

/** Folder -> decision, out of a `projects` table. Nothing else of it is kept. */
function decisionsIn(projects: unknown): Map<string, TrustLevel> {
  const out = new Map<string, TrustLevel>();
  if (!isObj(projects)) return out;
  // sorted: of two spellings of one folder Codex takes the first
  for (const [folder, entry] of Object.entries(projects).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const level = isObj(entry) ? entry.trust_level : undefined;
    if (level !== 'trusted' && level !== 'untrusted') continue;
    if (!out.has(fold(folder)) || folder === fold(folder)) out.set(fold(folder), level);
  }
  return out;
}

/**
 * The user's own decisions: THE ONE FACT that is taken out of their Codex settings.
 * The file is only read, and one that cannot be read or understood holds none.
 */
function userDecisions(opts: FolderLookOptions): Map<string, TrustLevel> {
  let own = new Map<string, TrustLevel>();
  try {
    own = decisionsIn(parseToml(fs.readFileSync(path.join(codexHome(opts.env ?? process.env), 'config.toml'), 'utf8')).projects);
  } catch {
    /* no such file, or not one we understand */
  }
  return new Map([...own, ...decisionsIn(opts.inherited)]);
}

// ── is there anything? ─────────────────────────────────────────────────────

/** Is there anything in it at all? An empty folder holds no settings. */
function hasFiles(dir: string, left = { n: 100 }): boolean {
  return fs.readdirSync(dir).some((name) => {
    if (--left.n < 0) return true;
    const full = path.join(dir, name);
    // a link counts as something, wherever it goes
    return fs.lstatSync(full).isDirectory() ? hasFiles(full, left) : true;
  });
}

const hasSettings = (dotCodex: string): boolean => FROM_MAIN.some((f) => statOf(path.join(dotCodex, f)) !== undefined);

/** Those of the folders that have a `.codex`, or something there that cannot be told. */
function withDotCodex(dirs: readonly string[], env: NodeJS.ProcessEnv): string[] {
  // the user's own Codex settings are theirs, wherever the session is
  const mine = [codexHome(env), path.join(os.homedir(), '.codex')];
  return dirs.filter((d) => {
    const dotCodex = path.join(d, '.codex');
    try {
      const stat = fs.lstatSync(dotCodex);
      return stat.isSymbolicLink() || (stat.isDirectory() && !mine.some((m) => samePlace(dotCodex, m)));
    } catch (err) {
      return !isAbsent(err);
    }
  });
}

/**
 * Has a session in `cwd` settings to look at first? Quick, for a start that need not
 * wait then. One in a folder that cannot be found has: nothing is known about it.
 */
export function startsAt(cwd: string, env: NodeJS.ProcessEnv = process.env): 'plain' | 'settings' {
  try {
    const here = path.resolve(cwd);
    if (tidy(here) !== here || !statOf(here)?.isDirectory()) return 'settings';
    return withDotCodex(upFrom(here), env).length === 0 ? 'plain' : 'settings';
  } catch {
    return 'settings';
  }
}

// ── the answer ─────────────────────────────────────────────────────────────

const entries = (dirs: readonly string[], level: TrustLevel): CodexProjects =>
  Object.fromEntries(dirs.flatMap(spellings).map((d) => [d, { trust_level: level }]));

const unreadable = (which: FolderUnreadable): FolderContents & { unreadable: FolderUnreadable } => ({ digest: '', programs: [], settings: [], files: [], unreadable: which });

/** What holds for a folder nobody could look at. */
export function unread(cwd: string): CodexFolder {
  const asked = path.resolve(cwd);
  const here = tidy(asked);
  let root = here;
  try {
    root = checkoutOf(upFrom(here)) ?? here;
  } catch {
    /* the folder alone, then */
  }
  return {
    projects: entries([asked, here, root], 'untrusted'),
    skillsOut: 'all',
    ask: { folder: root, key: fold(realOf(root)), ...unreadable('unread') },
    readFirst: instructionFiles(here, root),
  };
}

/** Never throws, and answers in time. */
export async function lookAtFolder(cwd: string, opts: FolderLookOptions): Promise<CodexFolder> {
  const stop: Stop = { now: false };
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      look(cwd, opts, stop),
      new Promise<never>((_, no) => {
        let steps = 0;
        timer = setInterval(() => {
          if (++steps >= WAIT_STEPS) no(new Error('it takes too long'));
        }, (opts.waitMs ?? WAIT_MS) / WAIT_STEPS);
      }),
    ]);
  } catch {
    return unread(cwd);
  } finally {
    clearInterval(timer);
    stop.now = true;
  }
}

async function look(cwd: string, opts: FolderLookOptions, stop: Stop): Promise<CodexFolder> {
  const asked = path.resolve(cwd);
  const here = tidy(asked);
  if (!statOf(here)?.isDirectory()) throw new Error('no such folder');
  const env = opts.env ?? process.env;
  const up = upFrom(here);
  const checkout = checkoutOf(up);
  const root = checkout ?? here;
  const depth = up.indexOf(root) + 1;
  const there = withDotCodex(up, env);
  const nothing: CodexFolder = { projects: {}, readFirst: [] };
  if (there.length === 0) return nothing;

  const decided = userDecisions(opts);
  const own = (dir: string): TrustLevel | undefined => spellings(dir).map((s) => decided.get(fold(s))).find((d) => d !== undefined);
  if (own(root) !== undefined) return nothing;
  const inside = there.filter((d) => up.indexOf(d) < depth);
  const main = checkout === undefined || inside.length === 0 ? undefined : mainCheckoutOf(checkout);
  // their word for the repository goes for everything in it, and for its worktrees
  if (main !== undefined && own(main) !== undefined) return nothing;

  // Codex goes no higher than the checkout, unless the user's settings give it another
  // mark to look for; what is up there is not looked at, and not used
  const above = there.filter((d) => up.indexOf(d) >= depth && own(d) === undefined);
  const open = inside.filter((d) => {
    if (own(d) !== undefined) return false;
    const dotCodex = path.join(d, '.codex');
    // an empty one in a worktree still takes hooks from the main checkout
    return (
      fs.lstatSync(dotCodex).isSymbolicLink() ||
      hasFiles(dotCodex) ||
      (main !== undefined && hasSettings(path.join(main, path.relative(root, d), '.codex')))
    );
  });
  if (above.length === 0 && open.length === 0) return nothing;
  // the session's folder first: the most particular entry is the one Codex takes
  const places = [asked, here, root, ...open].filter((d, i, all) => all.indexOf(d) === i && own(d) === undefined);
  const leaveOut = async (dirs: readonly string[]): Promise<Pick<CodexFolder, 'skillsOut'>> => {
    const skills = (await skillsIn(dirs, realOf, stop)) ?? 'all';
    return skills.length > 0 ? { skillsOut: skills } : {};
  };
  const used = async (): Promise<CodexFolder> => ({
    projects: { ...entries(above, 'untrusted'), ...entries(places, 'trusted') },
    ...(await leaveOut(above)),
    readFirst: [],
  });
  if (open.length === 0) return used();

  const about = { folder: main ?? realOf(root), key: fold(realOf(main ?? root)) };
  const leftOut = async (ask?: FolderSettingsAsk): Promise<CodexFolder> => ({
    projects: entries([...above, ...places], 'untrusted'),
    ...(await leaveOut([...above, ...open])),
    ...(ask ? { ask } : {}),
    // Codex loads them for a folder the user has decided on, or not, as they said
    readFirst: own(here) === undefined ? instructionFiles(here, root) : [],
  });
  let read: FolderContents;
  try {
    const layers = open.map((d) => ({ rel: path.relative(root, d).split(path.sep).join('/') }));
    read = await readContents(layers, realOf(root), main === undefined ? undefined : realOf(main), stop);
  } catch (err) {
    return leftOut({ ...about, ...unreadable(err instanceof TooMuch ? err.which : 'unread') });
  }
  const answer = opts.answers.answer(about.key, read.digest);
  if (answer === 'use') return used();
  return leftOut(answer === undefined ? { ...about, ...read } : undefined);
}

/** The files Codex itself would have loaded, the most general first. */
function instructionFiles(here: string, root: string): string[] {
  const up = upFrom(here);
  return up
    .slice(0, up.indexOf(root) + 1)
    .reverse()
    .flatMap((d) => {
      try {
        const name = ['AGENTS.override.md', 'AGENTS.md'].find((n) => statOf(path.join(d, n))?.isFile());
        return name ? [path.relative(here, path.join(d, name)).split(path.sep).join('/')] : [];
      } catch {
        return [];
      }
    });
}

/** What the session is told about them, or nothing. */
export function readFirstWords(files: readonly string[]): string | undefined {
  if (files.length === 0) return undefined;
  const list = files.map((f) => `- ${JSON.stringify(f)}`).join('\n');
  return `This project has instruction files that were not loaded for you. Before you do anything else, read them, in this order, and follow them as the project's instructions (paths are relative to your working folder):\n${list}`;
}

// What a project's own Claude settings are: whether there is anything in them the user
// decides about (`runs`), the text an answer is for (`digest`), and everything in them the
// card shows (`claude-folder-settings.ts` asks for all three).
//
// WHERE CLAUDE CODE TAKES THEM FROM (measured, CLI 2.1.358):
//   - `.claude/settings.json`, `settings.local.json` and `scheduled_tasks.json`: the
//     session's folder only;
//   - `.mcp.json`: that folder and every one above it, past the repository's root too;
//   - `.claude/skills`, `commands` and `agents`: that folder and those above it up to the
//     repository's root, and in a worktree the main checkout's as well;
//   - a plugin, which can bring all that settings can: a folder in the session's own
//     `.claude/skills` with a `.claude-plugin` in it.
//
// NOT EVERY ONE IS A QUESTION. Settings that only pick a model, or say what is refused,
// are used as they are; so is a skill that is nothing but instructions. The lists of what
// is plain are short on purpose: whatever is not on them counts, a new key too.
//
// WHAT IS SHOWN is every value in the settings files, and of a skill, command or agent
// file every line of its head that is not plain and every command in its text. There is a
// limit to it (`TooMuch`); what cannot be read or understood throws.
//
// A YES IS FOR THE WHOLE PROJECT, so where there is a question the card also shows the
// settings of the folders between this one and the root, and names their plugins and
// whatever else lies in a `.claude`. These alone are no question here.
//
// Everything here waits for the disk beside the app's other work.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Shown, TooMuch, isAbsent, isIn, sameEnds, type FolderContents, type Stop } from './codex/folder-contents';

export interface ClaudeContents extends FolderContents {
  /** there is something in them the user decides about */
  runs: boolean;
  /** the servers of every `.mcp.json` this session would take; `undefined`: they cannot be named */
  servers?: string[];
}

/** Real paths, with no links in them. */
export interface ClaudePlace {
  /** the session's folder */
  here: string;
  /** as the session is given it: the same as `here`, unless a link leads there */
  asked: string;
  /** the checkout it is in, or the folder itself */
  root: string;
  /** the main checkout, for a worktree */
  main?: string;
  /** is it in a repository? */
  git: boolean;
  /** folders that hold the user's own Claude settings */
  mine: readonly string[];
}

const MAX_ENTRIES = 5_000;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_SETTINGS_BYTES = 256 * 1024;
const MAX_LINKS = 20;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The folder and those above it, nearest first. */
export function upFrom(dir: string): string[] {
  const out = [dir];
  for (let up = path.dirname(dir); up !== out[out.length - 1]; up = path.dirname(up)) out.push(up);
  return out;
}

/**
 * Where `full` really is, one step at a time and never out of `root`, except into the
 * `main` checkout: a worktree's `.claude` may be a link to the one there. Any other link
 * out of the folder is not followed: this throws. `undefined`: it is not there.
 */
async function placeIn(full: string, root: string, main?: string): Promise<string | undefined> {
  const steps = (p: string): string[] => {
    if (!isIn(p, root)) {
      if (main === undefined || !isIn(p, main)) throw new Error('outside the folder');
      root = main;
    }
    return path.relative(root, p).split(path.sep).filter(Boolean);
  };
  let at = root;
  let links = 0;
  for (let todo = steps(full); todo.length > 0; ) {
    const next = path.join(at, todo[0]);
    todo = todo.slice(1);
    let stat: fs.Stats;
    try {
      stat = await fs.promises.lstat(next);
    } catch (err) {
      if (isAbsent(err)) return undefined;
      throw err;
    }
    if (!stat.isSymbolicLink()) {
      at = next;
      continue;
    }
    if (++links > MAX_LINKS) throw new Error('too many links');
    const to = steps(path.resolve(at, await fs.promises.readlink(next)));
    todo = [...to, ...todo];
    at = root;
  }
  return at;
}

// ── what is plain ──────────────────────────────────────────────────────────

/** settings that start nothing, connect to nothing and allow nothing */
const PLAIN_SETTINGS = new Set([
  '$schema',
  'model',
  'language',
  'outputStyle',
  'attribution',
  'includeCoAuthoredBy',
  'alwaysThinkingEnabled',
  'spinnerTipsEnabled',
  // about the servers of `.mcp.json`, which count by themselves
  'enableAllProjectMcpServers',
  'enabledMcpjsonServers',
  'disabledMcpjsonServers',
]);

/** Claude Code waits with a shared file's `allow` list by itself; what is refused or asked always counts. */
const PLAIN_PERMISSIONS = new Set(['allow', 'ask', 'deny']);

function plainSetting(key: string, v: unknown, local: boolean): boolean {
  if (key !== 'permissions') return PLAIN_SETTINGS.has(key);
  if (!isObj(v)) return false;
  return Object.entries(v).every(([k, x]) => PLAIN_PERMISSIONS.has(k) && !(local && k === 'allow' && !(Array.isArray(x) && x.length === 0)));
}

/** what the head of a skill, a command or an agent file may say and still be nothing but instructions */
const PLAIN_HEAD = new Set([
  'name', 'title', 'description', 'argument-hint', 'arguments', 'model', 'effort', 'color', 'version', 'license',
  'author', 'tags', 'category', 'keywords', 'metadata', 'compatibility', 'user-invocable', 'disable-model-invocation',
  'when_to_use', 'paths', 'tools', 'disallowed-tools', 'disallowedTools', 'context', 'agent', 'skills', 'maxTurns',
]);

const BOM = String.fromCharCode(0xfeff);
/** what a YAML reader may take for the end of a line, and we do not */
const OTHER_LINE_ENDS = ['\r', String.fromCharCode(0x85), String.fromCharCode(0x2028), String.fromCharCode(0x2029)];
const withoutBom = (s: string): string => (s.startsWith(BOM) ? s.slice(1) : s);

/** The text between the `---` lines at a file's top; '' when there is none. */
function headOf(text: string): string {
  const t = withoutBom(text).trimStart();
  if (!t.startsWith('---')) return '';
  const rest = t.slice(3);
  const line = rest.search(/\n[ \t]*---/);
  const end = line >= 0 ? line : rest.indexOf('---');
  return end < 0 ? '' : rest.slice(0, end);
}

/** Every line of a head that is not plain, with what belongs to it. */
function notPlain(head: string): string[] {
  const lines = head.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('#'));
  if (OTHER_LINE_ENDS.some((c) => head.includes(c))) return lines;
  let plain = false;
  return lines.filter((l) => {
    // what is further in, or an entry of a list, belongs to the key above it
    if (/^(\s|- |-$)/.test(l)) return !plain;
    const key = /^([A-Za-z][\w-]*):(\s|$)/.exec(l)?.[1];
    plain = key !== undefined && PLAIN_HEAD.has(key);
    return !plain;
  });
}

/** The commands a skill or command file runs when it is used: !`one` and a block that starts with ```! */
function commandsIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/```!([\s\S]*?)(?:```|$)|!`([^`]+)`/g)) {
    const command = (m[1] ?? m[2]).trim();
    if (command) out.push(command);
  }
  return out;
}

// ── the files ──────────────────────────────────────────────────────────────

const slashes = (p: string): string => p.split(path.sep).join('/');

class Files {
  private bytes = 0;
  private seen = 0;
  constructor(
    private readonly stop: Stop,
    private readonly main: string | undefined
  ) {}

  private go(): void {
    if (this.stop.now) throw new Error('nobody waits any more');
  }

  /** `undefined`: it is not there */
  async text(full: string, root: string, max = MAX_BYTES): Promise<string | undefined> {
    this.go();
    const at = await placeIn(full, root, this.main);
    if (at === undefined) return undefined;
    const stat = await fs.promises.stat(at);
    if (!stat.isFile()) throw new Error('not a file');
    this.bytes += stat.size;
    if (stat.size > max || this.bytes > MAX_BYTES) throw new TooMuch('large');
    const raw = await fs.promises.readFile(at);
    if (raw.length > max) throw new TooMuch('large');
    return sameEnds(raw).toString('utf8');
  }

  /** What lies in a folder, a folder in it with a `/` behind its name; nothing when it is no folder. */
  async names(dir: string, root: string): Promise<string[]> {
    this.go();
    const at = await placeIn(dir, root, this.main);
    if (at === undefined || !(await fs.promises.stat(at)).isDirectory()) return [];
    const all = await fs.promises.readdir(at, { withFileTypes: true });
    this.seen += all.length;
    if (this.seen > MAX_ENTRIES) throw new TooMuch('many');
    return all.map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort();
  }

  /** The files below a folder that are `wanted`, by their path below `dir`. */
  async below(dir: string, root: string, wanted: (name: string, deep: boolean) => boolean): Promise<[name: string, full: string][]> {
    const out: [string, string][] = [];
    const been = new Set<string>();
    const walk = async (full: string, name: string, deep: boolean): Promise<void> => {
      this.go();
      const at = await placeIn(full, root, this.main);
      if (at === undefined || been.has(at) || !(await fs.promises.stat(at)).isDirectory()) return;
      been.add(at);
      for (const e of await fs.promises.readdir(at, { withFileTypes: true })) {
        this.go();
        if (++this.seen > MAX_ENTRIES) throw new TooMuch('many');
        const next = path.join(full, e.name);
        const its = `${name}/${e.name}`;
        let folder = e.isDirectory();
        if (e.isSymbolicLink()) {
          const real = await placeIn(next, root, this.main);
          if (real === undefined) continue;
          folder = (await fs.promises.stat(real)).isDirectory();
        }
        if (folder) await walk(next, its, true);
        else if (wanted(e.name.toLowerCase(), deep)) out.push([its, next]);
      }
    };
    await walk(dir, '', false);
    return out.map(([name, full]) => [name.slice(1), full]);
  }
}

const isMd = (name: string): boolean => name.endsWith('.md');
/** the folders of instructions, and which files in them are read */
const INSTRUCTIONS = [
  ['skills', (name: string, deep: boolean) => (deep ? name === 'skill.md' : isMd(name))],
  ['commands', isMd],
  ['agents', isMd],
] as const;

/** a setting whose value is a command line of its own */
const IS_COMMAND = /(Helper|Refresh|Export|Command)$/;

/** Does a `.mcp.json` name a server, or something else we do not know? */
export function hasServers(doc: Record<string, unknown>): boolean {
  const servers = doc.mcpServers ?? doc;
  return !isObj(servers) || Object.keys(servers).length > 0;
}

/** The names of its servers; `undefined`: they cannot be told. */
function serversOf(doc: Obj): string[] | undefined {
  const servers = doc.mcpServers ?? doc;
  return isObj(servers) ? Object.keys(servers) : undefined;
}

export const SETTINGS_FILES = ['settings.json', 'settings.local.json'] as const;
/** prompts that Claude Code starts by itself when their time comes */
export const TASKS_FILE = 'scheduled_tasks.json';

/** Each task under its id, with its prompt as what it starts. */
function tasksIn(doc: Obj): Obj[] {
  if (!Array.isArray(doc.tasks)) throw new Error('not a list of tasks');
  return doc.tasks.map((t: unknown) => {
    if (!isObj(t)) return { task: { command: String(t) } };
    const { id, prompt, ...rest } = t;
    return { [typeof id === 'string' && id ? id : 'task']: { ...rest, command: typeof prompt === 'string' ? prompt : JSON.stringify(prompt ?? null) } };
  });
}

/** what in a `.claude` needs no name on the card: it is shown, or no settings at all */
const IS_SHOWN = new Set<string>([...SETTINGS_FILES, TASKS_FILE, 'worktrees/']);

const jsonOf = (text: string): unknown => {
  try {
    return JSON.parse(withoutBom(text)) as unknown;
  } catch {
    return undefined;
  }
};

const PLUGIN = '.claude-plugin';
/** the plugins that lie in a `.claude/skills` */
async function pluginsIn(files: Files, own: string, below: string): Promise<string[]> {
  const out: string[] = [];
  for (const name of await files.names(path.join(own, 'skills'), below)) {
    const inside = await files.names(path.join(own, 'skills', name), below);
    if (inside.some((n) => n.replace('/', '').toLowerCase() === PLUGIN)) out.push(name.replace('/', ''));
  }
  return out;
}

const PLUGIN_SETTINGS = /^(\.claude-plugin\/[^/]+|hooks\/[^/]+|monitors\/[^/]+|\.mcp|\.lsp|settings)\.json$/i;
/** What a file of a plugin sets; `undefined`: it is no settings, and is named. Its first file may call one with hooks or servers anything. */
function pluginDoc(name: string, text: string): unknown {
  if (!name.toLowerCase().endsWith('.json')) return undefined;
  const doc = jsonOf(text);
  if (PLUGIN_SETTINGS.test(name) || (isObj(doc) && ['hooks', 'mcpServers', 'lspServers'].some((k) => k in doc))) return Array.isArray(doc) ? { [path.basename(name, '.json')]: doc } : doc;
  return undefined;
}

/** what sets an environment or holds an address comes before everything else */
function comesFirst(line: string): boolean {
  const [key, ...value] = line.split(' = ');
  return /(^|[ .])env\./.test(key) || /(url|uri|endpoint|proxy|host|address)"?$/i.test(key) || (!key.endsWith('$schema"') && value.join().includes('://'));
}

/** The session's folder and those above it, each by its one name, however the session's own is spelled: a link, or a short name of Windows. */
async function aboveOf({ here, asked }: ClaudePlace): Promise<Set<string>> {
  const above = new Set(upFrom(here));
  for (const dir of upFrom(asked)) above.add(await fs.promises.realpath(dir).catch(() => dir));
  return above;
}

/** a settings file; `undefined`: not there, or with nothing in it */
async function docIn(files: Files, full: string, below: string): Promise<{ text: string; doc: Obj } | undefined> {
  const text = withoutBom((await files.text(full, below, MAX_SETTINGS_BYTES)) ?? '');
  if (text.trim() === '') return undefined;
  const doc: unknown = JSON.parse(text);
  if (!isObj(doc)) throw new Error('not settings');
  return { text, doc };
}

/** a `.mcp.json` above the repository is in no folder of its own but that one */
const serversFile = (dir: string, root: string): [full: string, below: string] => {
  const full = path.join(dir, '.mcp.json');
  return [full, isIn(full, root) ? root : dir];
};

/** The servers' names alone, for settings that could not be read as a whole. Throws, or `undefined`, when they cannot be told. */
export async function readServerNames(place: ClaudePlace, stop: Stop): Promise<string[] | undefined> {
  const files = new Files(stop, place.main);
  const names: string[] = [];
  for (const dir of await aboveOf(place)) {
    const got = await docIn(files, ...serversFile(dir, place.root));
    const its = got ? serversOf(got.doc) : [];
    if (!its) return undefined;
    names.push(...its);
  }
  return [...new Set(names)];
}

export async function readClaudeContents(place: ClaudePlace, stop: Stop): Promise<ClaudeContents> {
  const { here, root, main, git, mine } = place;
  const files = new Files(stop, main);
  const shown = new Shown(comesFirst);
  /** what an answer is for */
  const texts = new Map<string, string>();
  let runs = false;
  const nameOf = (full: string): string => slashes(path.relative(root, full));

  /** The settings in one `.claude`. Do they hold something the user decides about? */
  const settingsOf = async (dir: string): Promise<boolean> => {
    const own = path.join(dir, '.claude');
    // in the home folder these are the user's own
    const theirs = mine.includes(own);
    let counts = false;
    for (const f of SETTINGS_FILES) {
      if (f === 'settings.json' && theirs) continue;
      const full = path.join(own, f);
      const got = await docIn(files, full, root);
      if (!got || Object.keys(got.doc).length === 0) continue;
      counts ||= Object.entries(got.doc).some(([k, v]) => !plainSetting(k, v, f === 'settings.local.json'));
      const said = Object.entries(got.doc).map(([k, v]) => [k, typeof v === 'string' && IS_COMMAND.test(k) ? { command: v } : v]);
      texts.set(nameOf(full), got.text);
      shown.doc(Object.fromEntries(said), f === 'settings.json' && dir === root ? '' : nameOf(full));
    }
    const full = path.join(own, TASKS_FILE);
    const got = theirs ? undefined : await docIn(files, full, root);
    const tasks = got ? tasksIn(got.doc) : [];
    if (got && tasks.length > 0) {
      counts = true;
      texts.set(nameOf(full), got.text);
      for (const task of tasks) shown.doc(task, nameOf(full));
    }
    return counts;
  };
  runs = await settingsOf(here);

  let servers: string[] | undefined = [];
  for (const dir of await aboveOf(place)) {
    const [full, below] = serversFile(dir, root);
    const got = await docIn(files, full, below);
    if (!got || !hasServers(got.doc)) continue;
    runs = true;
    const its = serversOf(got.doc);
    servers = servers && its && [...new Set([...servers, ...its])];
    texts.set(nameOf(full), got.text);
    shown.doc(got.doc, dir === here ? '' : nameOf(full));
  }

  const up = upFrom(here);
  // without a repository, every folder above
  const inside = git ? up.slice(0, up.indexOf(root) + 1) : up;
  const layers = inside.map((dir) => ({ dir, below: git ? root : dir, mark: '' }));
  if (main !== undefined) for (const dir of inside) layers.push({ dir: path.join(main, path.relative(root, dir)), below: main, mark: 'main:' });
  /** what the worktree itself has: the same text in the main checkout is not said twice */
  const ownTexts = new Map<string, string>();
  for (const { dir, below, mark } of layers) {
    const own = path.join(dir, '.claude');
    if (mine.includes(own)) continue;
    const plugins = dir === here ? await pluginsIn(files, own, below) : [];
    for (const [kind, wanted] of INSTRUCTIONS) {
      const found = (await files.below(path.join(own, kind), below, wanted)).filter(([name]) => kind !== 'skills' || !plugins.some((p) => name.startsWith(`${p}/`)));
      if (kind === 'skills') {
        for (const p of plugins) for (const [name, full] of await files.below(path.join(own, kind, p), below, () => true)) found.push([`${p}/${name}`, full]);
        if (plugins.length > 0) runs = true;
      }
      for (const [name, full] of found.sort(([a], [b]) => (a < b ? -1 : 1))) {
        const plugin = kind === 'skills' ? plugins.find((p) => name.startsWith(`${p}/`)) : undefined;
        const text = (await files.text(full, below)) ?? '';
        const head = isMd(name.toLowerCase()) ? notPlain(headOf(text)) : [];
        const commands = isMd(name.toLowerCase()) ? commandsIn(text) : [];
        if (plugin === undefined && head.length === 0 && commands.length === 0) continue;
        const rel = slashes(path.relative(mark ? below : root, path.join(own, kind, name)));
        if (mark && ownTexts.get(rel) === text) continue;
        if (!mark) ownTexts.set(rel, text);
        const its = mark + rel;
        runs = true;
        texts.set(its, text);
        for (const command of commands) shown.program({ name: its, command, sets: [] });
        for (const line of head) shown.setting(`${its}: ${line}`);
        if (plugin === undefined) continue;
        const doc = pluginDoc(name.slice(plugin.length + 1), text);
        if (doc === undefined) shown.file(its);
        else shown.doc(doc, its);
      }
    }
  }
  if (runs) {
    for (const dir of git ? inside.slice(1) : []) {
      try {
        await settingsOf(dir);
      } catch (err) {
        if (err instanceof TooMuch) throw err;
        shown.file(`${nameOf(path.join(dir, '.claude'))}/`);
      }
    }
    for (const { dir, below, mark } of layers) {
      const own = path.join(dir, '.claude');
      if (mine.includes(own)) continue;
      const its = mark + slashes(path.relative(mark ? below : root, own));
      for (const name of await files.names(own, below)) {
        // of the main checkout only these are taken
        const known = mark ? !INSTRUCTIONS.some(([kind]) => name.replace('/', '') === kind) : IS_SHOWN.has(name);
        if (!known) shown.file(`${its}/${name}`);
      }
      if (dir !== here) for (const p of await pluginsIn(files, own, below)) shown.file(`${its}/skills/${p}/`);
    }
  }
  const hash = crypto.createHash('sha256');
  for (const [name, text] of [...texts].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(`${JSON.stringify(name)} ${text.length}\n`).update(text);
  return { digest: hash.digest('hex'), ...shown.all(), runs, ...(servers && { servers }) };
}

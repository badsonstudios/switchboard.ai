// What a folder's own Codex settings are: the text an answer is for (`digest`), and
// everything in them the card shows (`folder-settings.ts` asks for both).
//
// THE TEXT is every file below `.codex`, and every file the settings take by its path,
// whatever its name ends in, and so on for the files those name. A program a command
// starts (`node tools/x.js`) is not part of it.
//
// WHAT IS SHOWN is every value in them, not a choice of what looks important: a new
// kind of setting then shows without anybody having thought of it. Where the contents
// of a file are not shown, its name is.
//
// THERE IS A LIMIT TO BOTH. More than a person would read, or more than a look at a
// folder may cost, throws, and so does anything that cannot be read: the caller then
// leaves the settings out. The files are read away from the main thread's own work.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { parse as parseToml } from 'smol-toml';
import type { FolderProgram, FolderSettingsAsk, FolderUnreadable } from '../../../shared/folder-ai-settings';

export type FolderContents = Pick<FolderSettingsAsk, 'digest' | 'programs' | 'settings' | 'files'>;

export interface Layer {
  /** below the checkout, with forward slashes; '' for its root */
  rel: string;
}

/** set when nobody waits for the answer any more */
export interface Stop {
  now: boolean;
}

/** What is there could be read, and is more than the limits below allow. */
export class TooMuch extends Error {
  constructor(readonly which: Exclude<FolderUnreadable, 'unread'>) {
    super(`too ${which}`);
  }
}

/** files and folders together */
const MAX_ENTRIES = 1_000;
const MAX_BYTES = 4 * 1024 * 1024;
/** of the files that are no text (a picture in a skill): they are hashed and not kept */
const MAX_OTHER_BYTES = 64 * 1024 * 1024;
/** of the files that are settings: what has to be understood, and shown */
const MAX_SETTINGS_BYTES = 256 * 1024;
const MAX_PROGRAMS = 100;
const MAX_SETTINGS = 500;
const MAX_SHOWN = 200_000;
const MAX_PATH = 1_000;
const READ_AT_ONCE = 8;

/** The hooks of a linked worktree come from the main checkout, so what differs there counts as well. */
export const FROM_MAIN = ['config.toml', 'hooks.json'];

/** Windows opens a file under its name in any letters, and so does Codex there. So it is a settings file in any. */
const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const isJson = (name: string): boolean => /\.json$/i.test(name);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);

export const isAbsent = (err: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '');

export const isIn = (p: string, root: string): boolean => {
  const rel = path.relative(root, p);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

// ── places ─────────────────────────────────────────────────────────────────

/**
 * Where `full` really is, followed one step at a time and never out of `root`, which
 * has no links in it itself. Links out of the folder are not followed: this throws.
 */
export function placeIn(full: string, root: string): string {
  const steps = (p: string): string[] => {
    if (!isIn(p, root)) throw new Error('outside the folder');
    return path.relative(root, p).split(path.sep).filter(Boolean);
  };
  let at = root;
  let links = 0;
  for (let todo = steps(full); todo.length > 0; ) {
    const next = path.join(at, todo[0]);
    todo = todo.slice(1);
    if (!fs.lstatSync(next).isSymbolicLink()) {
      at = next;
      continue;
    }
    if (++links > 20) throw new Error('too many links');
    todo = [...steps(path.resolve(at, fs.readlinkSync(next))), ...todo];
    at = root;
  }
  return at;
}

const slashes = (p: string): string => p.split(path.sep).join('/');

// ── the files ──────────────────────────────────────────────────────────────

/** name (below the checkout, with forward slashes) -> where it really is */
type Found = Map<string, string>;

/** Every file below a `.codex` folder. Throws for what cannot be read, or is too much. */
async function find(root: string, start: string, found: Found, seen: { n: number }, stop: Stop): Promise<void> {
  const walk = async (dir: string, name: string): Promise<void> => {
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (stop.now) throw new Error('nobody waits any more');
      const at = `${name}/${e.name}`;
      if (++seen.n > MAX_ENTRIES) throw new TooMuch('many');
      if (at.length > MAX_PATH) throw new Error('a name too long to show');
      let full = path.join(dir, e.name);
      let kind: Pick<fs.Dirent, 'isFile' | 'isDirectory'> = e;
      if (!e.isFile() && !e.isDirectory()) {
        full = placeIn(full, root);
        kind = fs.statSync(full);
      }
      if (FROM_MAIN.some((f) => sameName(at, `${start}/${f}`)) && !kind.isFile()) throw new Error('not a file');
      if (kind.isDirectory()) await walk(full, at);
      else if (kind.isFile()) found.set(at, full);
      else throw new Error('neither a file nor a folder');
    }
  };
  await walk(placeIn(path.join(root, start), root), start);
}

/**
 * A file's text. Line ends are not part of it: git gives one repository's worktrees
 * different ones, and the same settings have to be the same text in all of them.
 */
export const sameEnds = (raw: Buffer): Buffer => (raw.includes('\r\n') ? Buffer.from(raw.toString('latin1').replaceAll('\r\n', '\n'), 'latin1') : raw);

class Reader {
  readonly texts = new Map<string, Buffer>();
  /** those that are no text and not small: what `hashOf` says of them */
  readonly others = new Map<string, string>();
  private bytes = 0;
  private otherBytes = 0;
  constructor(private readonly stop: Stop) {}

  async read(found: Found): Promise<void> {
    const todo = [...found].filter(([name]) => !this.texts.has(name) && !this.others.has(name));
    if (this.texts.size + this.others.size + todo.length > MAX_ENTRIES) throw new TooMuch('many');
    await Promise.all(
      Array.from({ length: READ_AT_ONCE }, async () => {
        for (let next = todo.shift(); next; next = todo.shift()) {
          if (this.stop.now) throw new Error('nobody waits any more');
          const [name, full] = next;
          const stat = await fs.promises.stat(full);
          if (!stat.isFile()) throw new Error('not a file');
          if (stat.size > MAX_SETTINGS_BYTES && (await isNoText(full))) {
            this.others.set(name, await this.hashOf(full));
            continue;
          }
          this.add(stat.size);
          const raw = await fs.promises.readFile(full);
          // it grew while it was read
          if (raw.length > stat.size) this.add(raw.length - stat.size);
          this.texts.set(name, sameEnds(raw));
        }
      })
    );
  }

  private add(size: number): void {
    this.bytes += size;
    if (this.bytes > MAX_BYTES) throw new TooMuch('large');
  }

  private async hashOf(full: string): Promise<string> {
    const hash = crypto.createHash('sha256');
    for await (const part of fs.createReadStream(full) as AsyncIterable<Buffer>) {
      if (this.stop.now) throw new Error('nobody waits any more');
      this.otherBytes += part.length;
      if (this.otherBytes > MAX_OTHER_BYTES) throw new TooMuch('large');
      hash.update(part);
    }
    return hash.digest('hex');
  }
}

/** git's rule: there is a zero byte near its start */
async function isNoText(full: string): Promise<boolean> {
  const file = await fs.promises.open(full);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(8_000), 0, 8_000, 0);
    return buffer.subarray(0, bytesRead).includes(0);
  } finally {
    await file.close();
  }
}

// ── what settings name ─────────────────────────────────────────────────────

/** the settings Codex takes the CONTENTS of a file from (READ at `rust-v0.180.0`: `config_toml.rs`, `types.rs`) */
const TAKES_A_FILE = new Set([
  'config_file',
  'model_instructions_file',
  'experimental_instructions_file',
  'experimental_compact_prompt_file',
  'model_catalog_json',
  'ca_certificate',
  'client_certificate',
  'client_private_key',
]);

/** Every file a settings document names. `sure`: the setting takes a file, and nothing else. */
function* named(v: unknown, key = ''): Generator<{ value: string; key: string; sure: boolean }> {
  if (Array.isArray(v)) for (const x of v) yield* named(x, key);
  else if (isObj(v)) {
    // what is below here is a server's own: its arguments and its environment
    for (const [k, x] of Object.entries(v)) if (k !== 'mcp_servers') yield* named(x, k);
  } else if (typeof v === 'string') {
    if (TAKES_A_FILE.has(key)) yield { value: v, key, sure: true };
    else if (v.length <= 500 && !v.includes('\0') && /\.(toml|json|md|txt|rules)$/i.test(v)) yield { value: v, key, sure: false };
  }
}

/** The file a setting in `file` names, relative to that file's folder as Codex takes it. */
function fileNamed(root: string, file: string, value: string, sure: boolean): [name: string, full: string] | undefined {
  const at = path.resolve(root, path.dirname(file), value);
  if (value.startsWith('~') || !isIn(at, root)) {
    if (sure) throw new Error('names a file outside the folder');
    return undefined;
  }
  try {
    const full = placeIn(at, root);
    if (fs.statSync(full).isFile()) return [slashes(path.relative(root, at)), full];
  } catch (err) {
    // words that are no file
    if (!sure && isAbsent(err)) return undefined;
    throw err;
  }
  if (sure) throw new Error('names something that is no file');
  return undefined;
}

// ── what is shown ──────────────────────────────────────────────────────────

const HIDDEN = /[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u;
/** the blank Braille pattern: a letter by its class, and nothing to see */
const EMPTY_LETTER = String.fromCodePoint(0x2800);

/** Text of the folder's as it is, with a sign for everything in it one would not see. */
export function visible(text: string): string {
  let out = '';
  for (const c of text) {
    if (c === ' ') out += c;
    else if (c === '\n') out += '↵ ';
    else if (HIDDEN.test(c) || c === EMPTY_LETTER) out += `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`;
    else out += c;
  }
  return out;
}

const quoted = (s: string): string => `"${s.replaceAll('"', '\\"')}"`;
/** one argument of a command, so that one can see where it ends */
const word = (v: unknown): string => {
  const s = String(v);
  return s === '' || /[\s"]/.test(s) ? quoted(s) : s;
};
const said = (v: unknown): string =>
  typeof v === 'string' ? quoted(v) : Array.isArray(v) ? `[${v.map(said).join(', ')}]` : v instanceof Date ? v.toISOString() : String(v);
const keyed = (at: readonly string[]): string => at.map((k) => (/^[\w-]+$/.test(k) ? k : quoted(k))).join('.');

/** every value below `v`, as `key = value` */
function lines(v: unknown, at: string[]): string[] {
  if (isObj(v)) {
    const all = Object.entries(v);
    return all.length === 0 && at.length > 0 ? [`${keyed(at)} = {}`] : all.flatMap(([k, x]) => lines(x, [...at, k]));
  }
  if (Array.isArray(v) && v.some((x) => typeof x === 'object' && x !== null)) return v.flatMap((x) => lines(x, at));
  return [`${keyed(at)} = ${said(v)}`];
}

/** a key whose value is a program with its arguments, in every spelling Codex takes */
const RUNS = /(^|_)(command|cmd|helper|program|argv)(_?windows)?$/i;
/** keys that only hold others: no name for a program */
const NAMES_NOTHING = new Set(['hooks', 'mcp_servers', 'mcpServers']);
/** what an AI may do without asking comes first in the list */
const FIRST = /sandbox|approv|permission|network|writable|trust|bypass/i;

const isRun = (v: unknown): boolean => typeof v === 'string' || (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x !== 'object'));

/** Something that starts a program or connects to an address, or an entry of the servers' table, whatever it holds. */
const isProgram = (v: Obj, at: readonly string[]): boolean =>
  ['mcp_servers', 'mcpServers'].includes(at[at.length - 2]) || (at.length > 0 && Object.entries(v).some(([k, x]) => isRun(x) && (RUNS.test(k) || k === 'url')));

function programOf(v: Obj, at: readonly string[]): FolderProgram {
  const rest = { ...v };
  const take = (k: string): unknown => {
    const x = rest[k];
    delete rest[k];
    return x;
  };
  let command = '';
  if (isRun(v.command)) {
    const parts = (x: unknown): string[] => (Array.isArray(x) ? x : [x]).map(word);
    const env = isObj(v.env) && Object.values(v.env).every((x) => typeof x !== 'object') ? Object.entries(take('env') as Obj) : [];
    // alone it is a whole line for a shell; else one can see where each word ends
    command = typeof v.command === 'string' && env.length === 0 && !isRun(v.args) ? String(take('command')) : [...env.map(([k, x]) => `${k}=${word(x)}`), ...parts(take('command')), ...(isRun(v.args) ? parts(take('args')) : [])].join(' ');
  } else if (typeof v.url === 'string') command = String(take('url'));
  return { name: [...at].reverse().find((k) => !NAMES_NOTHING.has(k)) ?? '', command, sets: lines(rest, []) };
}

/** What a card shows, within the limits. Claude's settings are shown through it too. */
export class Shown {
  readonly programs: FolderProgram[] = [];
  readonly settings: string[] = [];
  readonly files: string[] = [];
  private length = 0;

  /** `first`: which lines come before all others, even those about what an AI may do */
  constructor(private readonly first: (line: string) => boolean = () => false) {}

  /** `place`: the file, where it is not the folder's one settings file */
  doc(doc: unknown, place: string): void {
    const walk = (v: unknown, at: string[]): void => {
      if (Array.isArray(v) && v.some(isObj)) return v.forEach((x) => walk(x, at));
      if (isObj(v) && Object.keys(v).length > 0) {
        if (!isProgram(v, at)) return Object.entries(v).forEach(([k, x]) => walk(x, [...at, k]));
        const p = programOf(v, at);
        this.program({ ...p, name: place ? `${p.name || place} (${place})` : p.name });
      } else if (at.length > 0) for (const l of lines(v, at)) this.setting(place ? `${place}: ${l}` : l);
    };
    walk(doc, []);
  }

  program({ name, command, sets }: FolderProgram): void {
    this.programs.push({ name: this.text(name), command: this.text(command), sets: sets.map((s) => this.text(s)) });
    if (this.programs.length > MAX_PROGRAMS) throw new TooMuch('many');
  }

  setting(line: string): void {
    this.settings.push(this.text(line));
    if (this.settings.length > MAX_SETTINGS) throw new TooMuch('many');
  }

  file(name: string): void {
    this.files.push(this.text(name));
  }

  all(): Pick<FolderContents, 'programs' | 'settings' | 'files'> {
    const rank = (s: string): number => (this.first(s) ? 0 : FIRST.test(s) ? 1 : 2);
    return { programs: this.programs, settings: [0, 1, 2].flatMap((n) => this.settings.filter((s) => rank(s) === n)), files: this.files };
  }

  private text(s: string): string {
    this.length += s.length;
    if (this.length > MAX_SHOWN) throw new TooMuch('large');
    return visible(s);
  }
}

// ── all of it ──────────────────────────────────────────────────────────────

/** Settings, which have to be understood; any other file of theirs may be what it likes. */
const isSettings = (name: string, layers: readonly Layer[]): boolean =>
  layers.some(({ rel }) => {
    const dir = layerDir(rel);
    return FROM_MAIN.some((f) => sameName(name, `${dir}/${f}`)) || (sameName(name.slice(0, dir.length + 8), `${dir}/agents/`) && /\.toml$/i.test(name));
  });

const layerDir = (rel: string): string => (rel ? `${rel}/.codex` : '.codex');

/** `root` and `main` are real paths, with no links in them. */
export async function readContents(layers: readonly Layer[], root: string, main: string | undefined, stop: Stop): Promise<FolderContents> {
  const reader = new Reader(stop);
  const found: Found = new Map();
  const seen = { n: 0 };
  for (const { rel } of layers) await find(root, layerDir(rel), found, seen, stop);
  await reader.read(found);

  let understood = 0;
  const parsed = (name: string, json: boolean): unknown => {
    const raw = reader.texts.get(name);
    understood += raw?.length ?? 0;
    if (!raw || understood > MAX_SETTINGS_BYTES) throw new TooMuch('large');
    return json ? JSON.parse(raw.toString('utf8')) : parseToml(raw.toString('utf8'));
  };

  // each settings file, and each file that one of them says is settings too
  const docs = new Map<string, unknown>();
  const must = new Set([...found.keys()].filter((name) => isSettings(name, layers)));
  // Codex reads these as TOML, whatever they are called
  const roles = new Set<string>();
  const names = [...found.keys()].sort();
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    if (docs.has(name) || (!must.has(name) && !/\.toml$/i.test(name))) continue;
    let doc: unknown;
    try {
      doc = parsed(name, must.has(name) && !roles.has(name) && isJson(name));
    } catch (err) {
      if (must.has(name) || understood > MAX_SETTINGS_BYTES) throw err;
      continue;
    }
    docs.set(name, doc);
    for (const n of named(doc)) {
      const file = fileNamed(root, name, n.value, n.sure);
      if (!file) continue;
      found.set(...file);
      if (n.key === 'config_file') {
        must.add(file[0]);
        roles.add(file[0]);
      }
      names.push(file[0]);
    }
    await reader.read(found);
  }

  const fromMain = new Map<string, string>();
  if (main !== undefined) {
    for (const { rel } of layers) {
      for (const f of FROM_MAIN) {
        const name = `${layerDir(rel)}/${f}`;
        try {
          fromMain.set(`main:${name}`, placeIn(path.join(main, name), main));
        } catch (err) {
          if (!isAbsent(err)) throw err;
        }
      }
    }
    await reader.read(fromMain);
  }

  const shown = new Shown();
  const hash = crypto.createHash('sha256');
  const put = (name: string): void => {
    const other = reader.others.get(name);
    if (other !== undefined) return void hash.update(`${JSON.stringify(name)} no text ${other}\n`);
    const text = reader.texts.get(name)!;
    hash.update(`${JSON.stringify(name)} ${text.length}\n`).update(text);
  };
  for (const name of [...found.keys()].sort()) {
    put(name);
    if (docs.has(name)) shown.doc(docs.get(name), FROM_MAIN.some((f) => name === `.codex/${f}`) ? '' : name);
    else shown.file(name);
  }
  for (const name of fromMain.keys()) {
    const text = reader.texts.get(name);
    const same = [...reader.texts].find(([n]) => sameName(`main:${n}`, name))?.[1];
    if (text && same?.equals(text)) continue;
    put(name);
    const doc = parsed(name, isJson(name));
    // of the other checkout's settings only the hooks are taken
    shown.doc(isJson(name) || !isObj(doc) ? doc : { hooks: doc.hooks ?? {} }, name);
  }
  return { digest: hash.digest('hex'), ...shown.all() };
}

/** more than this are not told to Codex one by one */
const MAX_SKILLS = 200;

/**
 * The skills below `.codex` folders; each is left out by its path. `undefined`: they
 * cannot all be named.
 */
export async function skillsIn(dirs: readonly string[], realOf: (p: string) => string, stop: Stop): Promise<string[] | undefined> {
  const out: string[] = [];
  let seen = 0;
  try {
    for (const dir of dirs) {
      const root = realOf(dir);
      const walk = async (at: string): Promise<void> => {
        for (const e of await fs.promises.readdir(at, { withFileTypes: true })) {
          if (stop.now || ++seen > MAX_ENTRIES * 2) throw new Error('too many files');
          const full = path.join(at, e.name);
          const real = e.isFile() || e.isDirectory() ? full : placeIn(full, root);
          if (e.name.toLowerCase() === 'skill.md') out.push(full);
          else if (e.isDirectory() || (real !== full && fs.statSync(real).isDirectory())) await walk(real);
        }
      };
      let skills: string;
      try {
        skills = placeIn(path.join(root, '.codex', 'skills'), root);
      } catch (err) {
        if (isAbsent(err)) continue;
        throw err;
      }
      if (fs.statSync(skills).isDirectory()) await walk(skills);
    }
  } catch {
    return undefined;
  }
  return out.length > MAX_SKILLS ? undefined : out;
}

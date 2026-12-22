// WHERE something may be changed on disk: saved, made, renamed, thrown away
// (E43 steps 5 and 8, §5.37). `fs:write`, `fs:create`, `fs:rename` and `fs:trash`
// all ask here, so there is one answer.
//
// THE FOLDER. The one the request names must be in the read scope AND inside an
// open session's folder, and everything happens inside it. Both are resolved
// first and compared to the letter (`EXACT`). Naming a folder grants nothing.
//
// A FILE TO WRITE INTO is resolved whole: what counts is where the bytes go. AN
// ENTRY to rename or throw away is not: only the folder it is in is resolved, and
// a link is acted on as the link. Following it would delete what it leads to.
//
// THE APP'S OWN FOLDER is never changed from here (issue 2130). A session opened
// on a home folder or a drive has it inside, and a hand-edited workspace file is
// a lost workspace. Reading it is allowed, as before. It, and the folders of other
// sessions, are known by WHICH FOLDER THEY ARE on the disk as well as by name:
// `\\localhost\C$` is another name for all of `C:`.
//
// `forbidden` IS THE PLACE FOR A RULE ABOUT SOME PART OF A PROJECT. Every change
// passes through it with what it is and where it lands.
import fs from 'fs';
import path from 'path';
import { EXACT, isStream } from './edit-state';
import { HOST_STYLE, isWithinRoot, type ReadScope } from './read-scope';

const WINDOWS = process.platform === 'win32';

export interface PlaceDeps {
  scope: ReadScope;
  /** where the app keeps its own data, as the app spells it; absent, nothing is held back */
  appData?: () => string | undefined;
}

export type PlaceRefusal =
  | 'invalid-path'
  | 'out-of-scope'
  | 'not-found'
  | 'failed'
  | 'app-data'
  | 'root'
  | 'session-folder'
  | 'name-ending';

type No<R extends PlaceRefusal = PlaceRefusal> = { readonly reason: R };
type Unresolved = No<'invalid-path' | 'out-of-scope' | 'not-found' | 'failed'>;

export type Change = 'write' | 'create' | 'rename' | 'trash';

/** Which file this is on its disk. `bigint`, because an index on Windows does not fit a number. */
export type Identity = Pick<fs.BigIntStats, 'ino' | 'dev'>;

export const sameFile = (a: Identity, b: Identity): boolean => a.ino === b.ino && a.dev === b.dev;

/** What `name` is, not what it leads to; null when nothing is there. */
export function lookAt(name: string): fs.BigIntStats | null {
  try {
    return fs.lstatSync(name, { bigint: true });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw err;
  }
}

/** An identity as one string; null on a disk that does not number its files, and when nothing can be told. */
const idOf = (stat: Identity | null): string | null => (stat && stat.ino !== 0n ? `${stat.dev}:${stat.ino}` : null);

function idAt(name: string): string | null {
  try {
    return idOf(lookAt(name));
  } catch {
    return null;
  }
}

function resolved(target: unknown, scope: ReadScope): { real: string } | Unresolved {
  const look = (): ReturnType<ReadScope['resolve']> => scope.resolve(target);
  const at = typeof target === 'string' ? scope.once(`resolved ${target}`, look) : look();
  if (at.ok) return { real: at.path };
  return { reason: at.reason === 'unreadable' ? 'failed' : at.reason };
}

/** The folder a request says it acts in, if an open session is in it. */
function declaredFolder(root: unknown, scope: ReadScope): { real: string } | Unresolved {
  const at = resolved(root, scope);
  if ('reason' in at) return at;
  if (!scope.sessionRoots().some((r) => isWithinRoot(r, at.real, EXACT))) return { reason: 'out-of-scope' };
  return at;
}

/** enough for any real way there; more is a loop */
const MAX_LINKS_ON_THE_WAY = 40;

/** A folder that must stay where it is. */
interface Kept {
  readonly real: string;
  /**
   * Everything it is reached through: itself, the folders above it, and any link on
   * the way to it as it is spelled. Renaming one of those loses it as well.
   */
  readonly ways: readonly string[];
  readonly ids: ReadonlySet<string>;
}

/** One name on the way: where it is, and where it leads when it is a link. */
function stepAt(at: string): { real: string; to: string | null } | null {
  try {
    const to = fs.lstatSync(at).isSymbolicLink() ? path.resolve(path.dirname(at), fs.readlinkSync(at)) : null;
    return { real: fs.realpathSync.native(at), to };
  } catch {
    return null;
  }
}

function waysTo(folder: string, scope: ReadScope): Kept {
  const out = new Set<string>();
  let links = 0;
  const walk = (spelled: string): string => {
    const root = path.parse(spelled).root;
    let at = root;
    for (const segment of spelled.slice(root.length).split(path.sep)) {
      if (segment === '') continue;
      // where this name really is: its folder resolved, the name itself not
      at = path.join(at, segment);
      out.add(at);
      const step = scope.once(`step ${at}`, () => stepAt(at));
      if (!step) continue; // not there (yet): the rest of the spelling still counts
      if (step.to !== null && links < MAX_LINKS_ON_THE_WAY) {
        links += 1;
        walk(step.to);
      }
      at = step.real;
      out.add(at);
    }
    return at;
  };
  const real = walk(path.resolve(folder));
  const ways = [...out];
  return { real, ways, ids: new Set(ways.flatMap((way) => scope.once(`id ${way}`, () => idAt(way)) ?? [])) };
}

/** Is `real` that folder, or in it? By name, and by which folders it is in. */
function isIn(kept: Kept, real: string): boolean {
  if (isWithinRoot(kept.real, real, HOST_STYLE)) return true;
  const id = idAt(kept.real);
  if (id === null) return false;
  for (let at = real; ; at = path.dirname(at)) {
    if (idAt(at) === id) return true;
    if (path.dirname(at) === at) return false;
  }
}

/** Would `kept` be lost if the entry `real` went by another name? */
const isOnTheWay = (kept: Kept, real: string, id: string | null): boolean =>
  (id !== null && kept.ids.has(id)) || kept.ways.some((way) => isWithinRoot(real, way, HOST_STYLE));

/**
 * May this change happen HERE, inside a folder that is allowed? The one place for
 * a rule about some part of a project, `.git` for one, if there is ever to be one.
 *
 * Names are compared as the system compares them, not to the letter: this can only
 * refuse more. `real` of a rename or a delete is the entry; what is in it goes too.
 */
export function forbidden(real: string, change: Change, deps: PlaceDeps): 'app-data' | null {
  const folder = deps.appData?.();
  if (!folder) return null;
  const { scope } = deps;
  const data = scope.once('the way to the app data', () => waysTo(folder, scope));
  const entry = change === 'rename' || change === 'trash';
  // what is above the entry is the same for its neighbours
  if (scope.once(`app data has ${path.dirname(real)}`, () => isIn(data, path.dirname(real)))) return 'app-data';
  if (isWithinRoot(data.real, real, HOST_STYLE)) return 'app-data';
  return entry && isOnTheWay(data, real, idAt(real)) ? 'app-data' : null;
}

/** Is an open session's folder this entry, in it, or reached through it? */
function hasSession(real: string, scope: ReadScope): boolean {
  const all = scope.once('the ways to the sessions', () => scope.sessionFolderNames().map((folder) => waysTo(folder, scope)));
  const id = idAt(real);
  return all.some((kept) => isOnTheWay(kept, real, id));
}

/** The real file a save may write to, or why there is none. */
export function fileToWrite(
  root: unknown,
  target: unknown,
  deps: PlaceDeps
): { real: string } | Unresolved | No<'app-data'> {
  return deps.scope.steady(() => writable(root, target, deps));
}

function writable(root: unknown, target: unknown, deps: PlaceDeps): { real: string } | Unresolved | No<'app-data'> {
  const folder = declaredFolder(root, deps.scope);
  if ('reason' in folder) return folder;
  const file = resolved(target, deps.scope);
  if ('reason' in file) return file;
  const { real } = file;
  if (real === folder.real || !isWithinRoot(folder.real, real, EXACT)) return { reason: 'out-of-scope' };
  // `notes.txt:hidden` is a second stream inside a file, on Windows
  if (isStream(real)) return { reason: 'invalid-path' };
  const no = forbidden(real, 'write', deps);
  return no ? { reason: no } : { real };
}

/** The real folder something may be made in; the declared one counts. */
export function folderToFill(
  root: unknown,
  dir: unknown,
  name: string,
  deps: PlaceDeps
): { real: string } | Unresolved | No<'app-data'> {
  return deps.scope.steady(() => fillable(root, dir, name, deps));
}

function fillable(
  root: unknown,
  dir: unknown,
  name: string,
  deps: PlaceDeps
): { real: string } | Unresolved | No<'app-data'> {
  const folder = declaredFolder(root, deps.scope);
  if ('reason' in folder) return folder;
  const at = resolved(dir, deps.scope);
  if ('reason' in at) return at;
  if (!isWithinRoot(folder.real, at.real, EXACT)) return { reason: 'out-of-scope' };
  if (isStream(at.real)) return { reason: 'invalid-path' };
  const no = forbidden(path.join(at.real, name), 'create', deps);
  return no ? { reason: no } : at;
}

/**
 * How the disk spells `name` in `dir`. A short name (`PROGRA~1`) or another letter
 * case would not be recognised by the checks. Undefined when it cannot be told.
 */
function spelledOnDisk(dir: string, name: string, stat: fs.BigIntStats, scope: ReadScope): string | undefined {
  if (!stat.isSymbolicLink()) {
    const real = fs.realpathSync.native(path.join(dir, name));
    return path.dirname(real) === dir ? path.basename(real) : undefined;
  }
  // a link must not be resolved, so the folder is asked
  const links = scope.once(`links in ${dir}`, () => {
    const names = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isSymbolicLink());
    return new Map(names.map((e) => [e.name, lookAt(path.join(dir, e.name))]));
  });
  if (links.has(name)) return name;
  return [...links].find(([, found]) => found !== null && sameFile(found, stat))?.[0];
}

export interface Entry {
  /** the folder it is in, resolved, and its name as the disk has it */
  readonly real: string;
  readonly stat: fs.BigIntStats;
}

/** What a rename or a delete would act on: the entry itself, never what it links to. */
export function entryToChange(
  root: unknown,
  target: unknown,
  change: 'rename' | 'trash',
  deps: PlaceDeps
): Entry | No {
  return deps.scope.steady(() => changeable(root, target, change, deps));
}

function changeable(root: unknown, target: unknown, change: 'rename' | 'trash', deps: PlaceDeps): Entry | No {
  if (typeof target !== 'string' || !path.isAbsolute(target)) return { reason: 'invalid-path' };
  const folder = declaredFolder(root, deps.scope);
  if ('reason' in folder) return folder;
  const spelled = path.resolve(target);
  const inside = resolved(path.dirname(spelled), deps.scope);
  if ('reason' in inside) {
    // asking about the root of a session: the folder above it is nobody's
    const itself = resolved(spelled, deps.scope);
    return 'real' in itself && deps.scope.sessionRoots().includes(itself.real) ? { reason: 'root' } : inside;
  }
  const name = path.basename(spelled);
  if (name === '') return { reason: 'root' };
  if (isStream(path.join(inside.real, name))) return { reason: 'invalid-path' };
  try {
    const stat = lookAt(path.join(inside.real, name));
    if (!stat) return { reason: isWithinRoot(folder.real, inside.real, EXACT) ? 'not-found' : 'out-of-scope' };
    const onDisk = spelledOnDisk(inside.real, name, stat, deps.scope);
    if (onDisk === undefined) return { reason: 'out-of-scope' };
    const real = path.join(inside.real, onDisk);
    if (real === folder.real) return { reason: 'root' };
    if (!isWithinRoot(folder.real, inside.real, EXACT)) return { reason: 'out-of-scope' };
    // Such names can be made, from Linux for one. The disk keeps them and we see them,
    // but Windows' shell drops the ending, and would bin `a.txt` for `a.txt.`.
    if (WINDOWS && change === 'trash' && real.split(path.sep).some((part) => /[. ]$/.test(part))) {
      return { reason: 'name-ending' };
    }
    if (hasSession(real, deps.scope)) return { reason: 'session-folder' };
    const no = forbidden(real, change, deps);
    return no ? { reason: no } : { real, stat };
  } catch {
    return { reason: 'failed' };
  }
}

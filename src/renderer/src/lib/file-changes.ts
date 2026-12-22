// What the user did to the files of a folder from the app (E43 step 8, §5.37):
// made one, renamed one, deleted one. Said once, by whoever did it, and heard by
// everything that remembers a file by its path.
//
// ONE RULE FOR FOLLOWING, `pathAfter`. A folder's rename moves everything in it, so
// nobody may compare for equality and call that done.
//
// NOT A WATCH. Something another program renames is, from here, one file gone and
// another one there; only main's own answer to a rename says the two are the same.
import { documentKey } from './document-panels';

export type FileChange =
  | { readonly type: 'made'; readonly dir: string; readonly path: string; readonly kind: 'file' | 'dir' }
  /** both as the disk spells them */
  | { readonly type: 'moved'; readonly from: string; readonly to: string }
  /** everything one delete took, by the disk's spelling */
  | { readonly type: 'gone'; readonly paths: readonly string[] };

const listeners = new Set<(c: FileChange) => void>();

export function subscribeFileChanges(fn: (c: FileChange) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function announceFileChange(change: FileChange): void {
  for (const fn of [...listeners]) {
    try {
      fn(change);
    } catch (e) {
      // the file has moved already: one that could not follow must not stop the rest
      console.error('a file change was not followed', e);
    }
  }
}

/**
 * The real path of a file that was opened by another spelling of it: through a
 * link, or a Windows short name. Main tells it with every read. Without it such a
 * tab would not know that the file being renamed is its own.
 */
const realOf = new Map<string, string>();
const MAX_REAL = 500;

export function learnRealPath(path: string, real: string): void {
  realOf.delete(path);
  if (documentKey(path) === documentKey(real)) return;
  realOf.set(path, real);
  if (realOf.size > MAX_REAL) realOf.delete(realOf.keys().next().value as string);
}

/** What is left of `path` below `place`: '' for the place itself, null when it is not in there. */
function below(path: string, place: string): string | null {
  if (documentKey(path.slice(0, place.length)) !== documentKey(place)) return null;
  const rest = path.slice(place.length);
  return rest === '' || /^[\\/]/.test(rest) ? rest : null;
}

/** Is `path` this file or folder, or something in it? By its real path too. */
export function isAt(path: string, place: string): boolean {
  const real = realOf.get(path);
  return below(path, place) !== null || (real !== undefined && below(real, place) !== null);
}

/**
 * `isAt` for a great many places: is a path one of them, or in one? A thousand files
 * deleted at once are asked about for every row, link and tab there is.
 */
export function anyOf(places: readonly string[]): (path: string) => boolean {
  const keys = new Set(places.map(documentKey));
  const found = (path: string): boolean => {
    const key = documentKey(path);
    if (keys.has(key)) return true;
    for (let cut = key.lastIndexOf('/'); cut > 0; cut = key.lastIndexOf('/', cut - 1)) {
      if (keys.has(key.slice(0, cut))) return true;
    }
    return false;
  };
  return (path) => {
    const real = realOf.get(path);
    return found(path) || (real !== undefined && found(real));
  };
}

/** Where `path` is, now that `from` is called `to`. The same string when that is not about it. */
export function pathAfter(path: string, from: string, to: string): string {
  const rest = below(path, from) ?? below(realOf.get(path) ?? '', from);
  return rest === null ? path : to + rest;
}

/** Test seam. */
export function resetFileChanges(): void {
  listeners.clear();
  realOf.clear();
}

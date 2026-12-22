// What the Search view is looking for and what it has found (issue 2094, §5.37).
//
// A MODULE AND NOT THE COMPONENT'S STATE, so switching to the Explorer and back
// brings everything back as it was: the text, the results, the row you were on.
// The search itself does not go on meanwhile (`suspendSearch`): a view that comes
// back to half an answer asks again.
//
// EVERY ANSWER IS CHECKED AGAINST THE NAME OF THE SEARCH that is wanted now. Main
// kills an old search and stops sending for it, and one push can still be on its
// way across when a new one starts.
//
// A FILE RENAMED OR DELETED IN THE APP keeps its results true (step 8): a rename is
// followed, so a click opens the file under its new name, and a deleted file's lines
// go. What another program does is not known here; the file that opens says it.
import { answered } from '../../../shared/ipc/refusal';
import type {
  FileSearchEvent,
  FileSearchFile,
  FileSearchHit,
  FileSearchProblem,
  FileSearchQuery,
  FileSearchRequest,
  FileSearchStart,
} from '../../../shared/ipc/file-search';
import { joinFolderPath } from './document-open';
import type { ExplorerPick } from './explorer-target';
import { anyOf, isAt, pathAfter, subscribeFileChanges, type FileChange } from './file-changes';

/** An open session's folder, and whose it is. */
export interface SearchFolder {
  readonly folder: string;
  readonly cardId: string;
  readonly title: string;
  readonly accent?: string;
}

export interface FoundFile {
  readonly key: string;
  /** the session whose folder it was found in: what the editor tab will wear */
  readonly of: SearchFolder;
  readonly root: string;
  /** relative to `root`, with `/` */
  readonly path: string;
  readonly name: string;
  /** the folders above it, or '' */
  readonly dir: string;
  readonly hits: readonly FileSearchHit[];
}

export interface FileSearchState {
  readonly query: FileSearchQuery;
  /** every open session's folder, not only one */
  readonly everywhere: boolean;
  /** another session's folder than the focused one's, until focus moves */
  readonly pick: ExplorerPick | null;
  /** `stopped`: the view was put away in the middle */
  readonly phase: 'idle' | 'searching' | 'done' | 'stopped';
  /** by session, then by path */
  readonly files: readonly FoundFile[];
  /** matching lines */
  readonly lines: number;
  readonly cut: 'count' | 'time' | null;
  readonly tooLong: number;
  /** something could not be read, or not to its end */
  readonly incomplete: boolean;
  readonly problem: FileSearchProblem | { readonly kind: 'no-folder' | 'gone' } | null;
  /** files whose lines are folded away, by key */
  readonly folded: ReadonlySet<string>;
  /** the row the keyboard is on, by key */
  readonly at: string | null;
}

const START: FileSearchState = Object.freeze({
  query: Object.freeze({ text: '', regex: false, matchCase: false, wholeWord: false, include: '', exclude: '' }),
  everywhere: false,
  pick: null,
  phase: 'idle',
  files: [],
  lines: 0,
  cut: null,
  tooLong: 0,
  incomplete: false,
  problem: null,
  folded: new Set<string>(),
  at: null,
});

const NOTHING_FOUND = {
  files: [],
  lines: 0,
  cut: null,
  tooLong: 0,
  incomplete: false,
  problem: null,
  folded: new Set<string>(),
  at: null,
};

let state: FileSearchState = START;
const listeners = new Set<() => void>();

function set(patch: Partial<FileSearchState>): void {
  state = { ...state, ...patch };
  for (const fn of [...listeners]) fn();
}

export const fileSearchState = (): FileSearchState => state;

export function subscribeFileSearch(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// --- main -------------------------------------------------------------------

interface SearchBridge {
  search?(req: FileSearchRequest): Promise<FileSearchStart>;
  cancelSearch?(id: string): void;
  onSearch?(cb: (event: FileSearchEvent) => void): () => void;
}

const bridge = (): SearchBridge | undefined =>
  (window as unknown as { switchboard?: { files?: SearchBridge } }).switchboard?.files;

/** the search whose answers are wanted, and the folders it was asked about */
let wanted: { readonly id: string; readonly folders: readonly SearchFolder[] } | null = null;
/** the question the results on show answer, or will */
let asked: string | null = null;
let seq = 0;
let unhear: (() => void) | null = null;

/** The question as one string: a different one needs a different answer. */
export function questionOf(query: FileSearchQuery, folders: readonly SearchFolder[]): string {
  return JSON.stringify([
    query.text,
    query.regex,
    query.matchCase,
    query.wholeWord,
    query.include,
    query.exclude,
    folders.map((f) => f.folder),
  ]);
}

/** Do the results on show answer this question already? */
export const isAnswered = (question: string): boolean => asked === question;

/** Ask main to stop. What was found stays; it no longer answers anything. */
function stop(): void {
  if (!wanted) return;
  bridge()?.cancelSearch?.(wanted.id);
  wanted = null;
  asked = null;
}

export function setSearchQuery(patch: Partial<FileSearchQuery>): void {
  // at the first new letter: nobody is waiting for the rest of the old answer
  stop();
  set({ query: { ...state.query, ...patch }, phase: state.phase === 'searching' ? 'stopped' : state.phase });
}

export function setSearchScope(scope: Partial<Pick<FileSearchState, 'everywhere' | 'pick'>>): void {
  set(scope);
}

/** An empty box: nothing to look for, so nothing to show. */
export function clearSearch(): void {
  stop();
  scrolledTo = 0;
  asked = null;
  if (state.phase !== 'idle') set({ ...NOTHING_FOUND, phase: 'idle' });
}

/** The view is going away. */
export function suspendSearch(): void {
  if (!wanted) return;
  stop();
  set({ phase: 'stopped' });
}

/** Look now, for what is in the box. */
export function startSearch(folders: readonly SearchFolder[]): void {
  const { query } = state;
  if (query.text === '') return clearSearch();
  stop();
  scrolledTo = 0;
  asked = questionOf(query, folders);
  if (folders.length === 0) {
    set({ ...NOTHING_FOUND, phase: 'done', problem: { kind: 'no-folder' } });
    return;
  }
  seq += 1;
  const id = `search-${seq}`;
  wanted = { id, folders };
  during = [];
  // the old results go now: under the new question they would be a wrong answer
  set({ ...NOTHING_FOUND, phase: 'searching' });
  unhear ??= bridge()?.onSearch?.(hear) ?? null;
  const failed = (problem: FileSearchState['problem']): void => {
    if (wanted?.id !== id) return;
    wanted = null;
    set({ phase: 'done', problem });
  };
  Promise.resolve(bridge()?.search?.({ ...query, id, folders: folders.map((f) => f.folder) }))
    .then((reply) => {
      const start = answered(reply);
      // there was a folder to ask about, so main could not find it
      if (!start?.ok) failed({ kind: start?.reason === 'no-folder' ? 'gone' : 'failed' });
    })
    .catch(() => failed({ kind: 'failed' }));
}

function hear(event: FileSearchEvent): void {
  if (!wanted || event.id !== wanted.id) return;
  if (event.type === 'done') {
    wanted = null;
    const { cut, tooLong, incomplete, problem } = event;
    set({ phase: 'done', cut, tooLong, incomplete, problem });
    return;
  }
  const files = merge(state.files, during.reduce(followed, event.files), wanted.folders);
  set({ files, lines: linesIn(files) });
}

const linesIn = (files: readonly FoundFile[]): number => files.reduce((n, f) => n + f.hits.length, 0);

/**
 * What was renamed or deleted since the search began. ripgrep read the folder's names
 * before or after that, and nothing says which.
 */
let during: FileChange[] = [];

/** The files with their names as they are now, and without the ones that are gone. The same list when nothing is. */
function followed<F extends { readonly root: string; readonly path: string }>(files: readonly F[], c: FileChange): readonly F[] {
  if (c.type === 'made') return files;
  const isGone = c.type === 'gone' ? anyOf(c.paths) : null;
  let any = false;
  const out = files.flatMap((f): readonly F[] => {
    const was = joinFolderPath(f.root, f.path);
    if (c.type === 'gone') {
      any ||= isGone!(was);
      return isGone!(was) ? [] : [f];
    }
    const now = pathAfter(was, c.from, c.to);
    if (now === was) return [f];
    any = true;
    return isAt(now, f.root) ? [{ ...f, path: now.slice(f.root.length).split('\\').join('/').replace(/^\/+/, '') }] : [];
  });
  return any ? out : files;
}

subscribeFileChanges((c) => {
  if (wanted) {
    // a new file at an old name is that name's own: what happened to it before is over
    if (c.type === 'made') during = during.filter((d) => !(d.type === 'moved' ? isAt(c.path, d.from) : d.type === 'gone' && anyOf(d.paths)(c.path)));
    else during.push(c);
  }
  const files = followed(state.files, c);
  if (files === state.files) return;
  // rows are named after their file, so what is folded and where the keyboard is go along
  const names = new Map<string, string>();
  const byKey = new Map<string, FoundFile>();
  for (const f of files) {
    const next = { ...f, ...named(f.root, f.path) };
    names.set(f.key, next.key);
    // a row left from a file that had this name before gives way to the one that has it now
    if (next.key !== f.key || !byKey.has(next.key)) byKey.set(next.key, next);
  }
  const renamed = inOrder([...byKey.values()], [...new Set(state.files.map((f) => f.of))]);
  const { at } = state;
  const cut = at !== null && !names.has(at) ? at.lastIndexOf('|') : (at?.length ?? 0);
  const row = names.get(at?.slice(0, cut) ?? '');
  set({
    files: renamed,
    lines: linesIn(renamed),
    folded: new Set([...state.folded].flatMap((k) => names.get(k) ?? [])),
    at: row === undefined || at === null ? null : row + at.slice(cut),
  });
});

/** The new pieces among what is there: a file's own together, by session and then by path. */
export function merge(
  have: readonly FoundFile[],
  more: readonly FileSearchFile[],
  folders: readonly SearchFolder[]
): FoundFile[] {
  const files = new Map(have.map((f) => [f.key, f]));
  for (const f of more) {
    const of = folders.find((s) => s.folder === f.folder);
    if (!of) continue;
    const names = named(f.root, f.path);
    const known = files.get(names.key);
    if (!known) files.set(names.key, { ...names, of, root: f.root, path: f.path, hits: f.hits });
    else files.set(names.key, { ...known, hits: [...known.hits, ...linesAfter(known.hits, f.hits)] });
  }
  return inOrder([...files.values()], folders);
}

/** A file renamed while it was looked for can be found twice, and is one file. */
function linesAfter(have: readonly FileSearchHit[], more: readonly FileSearchHit[]): readonly FileSearchHit[] {
  if ((more[0]?.line ?? 0) > (have.at(-1)?.line ?? 0)) return more;
  const lines = new Set(have.map((h) => h.line));
  return more.filter((h) => !lines.has(h.line));
}

function named(root: string, path: string): Pick<FoundFile, 'key' | 'name' | 'dir'> {
  const slash = path.lastIndexOf('/');
  return { key: `${root}|${path}`, name: path.slice(slash + 1), dir: slash === -1 ? '' : path.slice(0, slash) };
}

function inOrder(files: FoundFile[], sessions: readonly SearchFolder[]): FoundFile[] {
  const place = new Map(sessions.map((s, i) => [s, i]));
  return files.sort(
    (a, b) => (place.get(a.of) ?? 0) - (place.get(b.of) ?? 0) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  );
}

// --- the rows ---------------------------------------------------------------

export type SearchRow =
  | { readonly kind: 'file'; readonly key: string; readonly file: FoundFile }
  | { readonly kind: 'hit'; readonly key: string; readonly file: FoundFile; readonly hit: FileSearchHit; readonly nth: number };

export function rowsOf(files: readonly FoundFile[], folded: ReadonlySet<string>): SearchRow[] {
  const rows: SearchRow[] = [];
  for (const file of files) {
    rows.push({ kind: 'file', key: file.key, file });
    if (folded.has(file.key)) continue;
    file.hits.forEach((hit, i) => rows.push({ kind: 'hit', key: `${file.key}|${hit.line}`, file, hit, nth: i + 1 }));
  }
  return rows;
}

export function goToRow(key: string | null): void {
  if (key !== state.at) set({ at: key });
}

export function foldFile(key: string, fold: boolean): void {
  if (state.folded.has(key) === fold) return;
  const folded = new Set(state.folded);
  if (fold) folded.add(key);
  else folded.delete(key);
  set({ folded });
}

/** Where the list was scrolled to. Not state: nothing is drawn from it but the list itself. */
let scrolledTo = 0;
export const searchScroll = (): number => scrolledTo;
export const keepSearchScroll = (top: number): void => {
  scrolledTo = top;
};

// --- Ctrl+Shift+F -----------------------------------------------------------

/**
 * The view is to take the keyboard, and `from` is what had it: Escape gives it
 * back. Waits here, because the view may only now be about to be built.
 */
let summons: { readonly from: HTMLElement | null } | null = null;

const SPECIAL = new Set(['.', '*', '+', '?', '^', '$', '{', '}', '(', ')', '|', '[', ']', String.fromCharCode(92)]);

/** Open on the box, with `text` in it when some was selected. `elsewhere`: in another window than `from`. */
export function summonSearch(from: HTMLElement | null, text: string, elsewhere = false): void {
  summons = { from };
  const { regex } = state.query;
  // its own box has the whole question selected, which is not something to look for
  if (!elsewhere && from?.closest('[data-search-view]')) text = '';
  // what was selected is to be found as it is, also where dots mean something
  const sought = regex ? [...text].map((c) => (SPECIAL.has(c) ? String.fromCharCode(92) + c : c)).join('') : text;
  if (sought && sought !== state.query.text) setSearchQuery({ text: sought });
  else set({});
}

export function takeSummons(): { readonly from: HTMLElement | null } | null {
  const s = summons;
  summons = null;
  return s;
}

/** Test seam. */
export function resetFileSearch(): void {
  unhear?.();
  unhear = null;
  wanted = null;
  asked = null;
  summons = null;
  scrolledTo = 0;
  state = START;
  listeners.clear();
}

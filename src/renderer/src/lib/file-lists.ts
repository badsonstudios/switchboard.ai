// The files of each folder quick-open has been asked about (issue 2093, §5.37).
//
// The app has no directory watch (step 6 brings one), so a list is a CACHE and is
// treated as one: what was read last time is shown at once, and the folder is
// read again every time the finder opens on it and when the Explorer's Refresh
// is pressed.
import { answered } from '../../../shared/ipc/refusal';
import type { DirListRefusal, FileListResult } from '../../../shared/ipc/fs';
import { indexFiles, type IndexedFile } from './quick-open-match';

export interface FileList {
  /** the folder as main resolved it: what a name in `files` is joined to */
  readonly root: string;
  readonly files: readonly IndexedFile[];
  readonly cut: 'count' | 'time' | null;
  readonly cap: number;
}

export interface FileListState {
  /** the last list that arrived, which may be from the last time it was open */
  readonly list: FileList | null;
  readonly reading: boolean;
  /** why the last read failed; `list`, if there is one, is then an old one */
  readonly refused: DirListRefusal | null;
}

const NOTHING: FileListState = Object.freeze({ list: null, reading: false, refused: null });
/** Each may hold fifty thousand names; the least recently read goes first. */
const MAX_FOLDERS = 6;

const states = new Map<string, FileListState>();
const listeners = new Set<() => void>();

function put(folder: string, next: FileListState): void {
  states.delete(folder);
  states.set(folder, next);
  for (const [key, held] of states) {
    if (states.size <= MAX_FOLDERS) break;
    // a read in flight still has to land somewhere
    if (!held.reading) states.delete(key);
  }
  for (const fn of [...listeners]) fn();
}

function bridge(): { listFiles?(root: string): Promise<FileListResult> } | undefined {
  return (window as unknown as { switchboard?: { files?: { listFiles?(root: string): Promise<FileListResult> } } })
    .switchboard?.files;
}

/** Read the folder again. A read already on its way is the answer to this one. */
export async function readFileList(folder: string): Promise<void> {
  const before = states.get(folder) ?? NOTHING;
  if (before.reading) return;
  put(folder, { ...before, reading: true });
  let result: FileListResult | undefined;
  try {
    result = answered(await bridge()?.listFiles?.(folder));
  } catch {
    // a call that never came back is a folder that could not be read
  }
  const held = before.list;
  if (result?.ok && result.cut === 'time' && held?.root === result.root && held.files.length > result.files.length) {
    // the disk was slow this time: a longer list from before is the better answer
    put(folder, { list: held, reading: false, refused: 'unreadable' });
  } else if (result?.ok) {
    const { root, files, cut, cap } = result;
    put(folder, { list: { root, files: indexFiles(files), cut, cap }, reading: false, refused: null });
  } else {
    put(folder, { list: before.list, reading: false, refused: result?.reason ?? 'unreadable' });
  }
}

/** The Explorer's Refresh: only a list somebody has asked for is worth reading again. */
export function refreshFileList(folder: string): void {
  if (states.has(folder)) void readFileList(folder);
}

export function getFileList(folder: string | undefined): FileListState {
  return (folder && states.get(folder)) || NOTHING;
}

export function subscribeFileLists(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Test seam. */
export function resetFileLists(): void {
  states.clear();
}

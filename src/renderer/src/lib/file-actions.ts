// Making, renaming and deleting files, the window's half (E43 step 8, §5.37). Main
// decides and does; this asks, and tells everybody who holds the path.
//
// Not in the component that asked: a delete can outlast it (the user looks at
// another folder meanwhile), and what it took still has to be heard of.
import type { TFunction } from 'i18next';
import type {
  FileAttachmentResult,
  FileCreateRequest,
  FileCreateResult,
  FileOpRefused,
  FileRenameRequest,
  FileRenameResult,
  FileTrashOne,
  FileTrashRequest,
  FileTrashResult,
} from '../../../shared/ipc/file-ops';
import { answered } from '../../../shared/ipc/refusal';
import { announceFileChange } from './file-changes';

interface Bridge {
  create?(req: FileCreateRequest): Promise<FileCreateResult>;
  rename?(req: FileRenameRequest): Promise<FileRenameResult>;
  trash?(req: FileTrashRequest): Promise<FileTrashResult>;
  readAttachment?(path: string): Promise<FileAttachmentResult>;
}
const bridge = (): Bridge | undefined =>
  (window as unknown as { switchboard?: { files?: Bridge } }).switchboard?.files;

const FAILED: FileOpRefused = { ok: false, reason: 'failed' };

/** Main's answer, or `failed` for a call that never came back or was refused outright. */
async function ask<T extends { readonly ok: boolean }>(call: () => Promise<T> | undefined): Promise<T | FileOpRefused> {
  try {
    return answered(await call()) ?? FAILED;
  } catch {
    return FAILED;
  }
}

export async function createEntry(req: FileCreateRequest): Promise<FileCreateResult> {
  const made = await ask(() => bridge()?.create?.(req));
  if (made.ok) announceFileChange({ type: 'made', dir: req.dir, path: made.path, kind: req.kind });
  return made;
}

export async function renameEntry(req: FileRenameRequest): Promise<FileRenameResult> {
  const done = await ask(() => bridge()?.rename?.(req));
  if (done.ok) announceFileChange({ type: 'moved', from: done.from, to: done.path });
  return done;
}

/** One answer per path, in order. */
export async function trashEntries(req: FileTrashRequest): Promise<readonly FileTrashOne[]> {
  const done = await ask(() => bridge()?.trash?.(req));
  const results = done.ok ? done.results : req.paths.map((path) => ({ ...done, path }));
  const paths = results.flatMap((r) => (r.ok ? [r.real] : []));
  if (paths.length > 0) announceFileChange({ type: 'gone', paths });
  return results;
}

export async function readAttachmentFile(path: string): Promise<FileAttachmentResult> {
  try {
    return answered(await bridge()?.readAttachment?.(path)) ?? { ok: false, reason: 'unreadable' };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

/** What this system calls where deleted files go. */
export function binName(t: TFunction): string {
  const { platform } = (globalThis as { switchboard?: { platform?: string } }).switchboard ?? {};
  return t(platform === 'win32' ? 'explorer.recycleBin' : 'explorer.trash');
}

/** Why nothing happened, in words. `name` is the one asked about, or the one typed. */
export function refusedText(t: TFunction, refused: FileOpRefused, name: string): string {
  const { by } = refused;
  if (refused.reason === 'session-writing' && by && by.length > 0) {
    return t('explorer.refused.session-writing', { by: by.join(', ') });
  }
  if (refused.reason === 'session-writing') return t('explorer.refused.someone-writing');
  return t(`explorer.refused.${refused.reason}`, { name, bin: binName(t) });
}

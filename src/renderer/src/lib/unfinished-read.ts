// Should this read be put aside, because it may be half of the file (E43 step 6a)?
import type { FileReadOk } from '../../../shared/ipc/fs';

/**
 * `shown` is the version of the file on screen, or null when there is unsaved
 * text over it. True: leave the screen alone. Main has promised another notice.
 *
 * Text added at the END is shown as it comes, so a log or a long answer can be
 * watched while it is written: nothing on screen is taken away by it.
 */
export function putAside(
  read: Pick<FileReadOk, 'text' | 'binary' | 'unfinished'>,
  shown: string | null
): boolean {
  if (!read.unfinished) return false;
  return shown === null || shown === '' || read.binary === true || !read.text.startsWith(shown);
}

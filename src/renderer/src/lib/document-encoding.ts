// The encoding a reader picked for a file that is not UTF-8 (issue 2022).
//
// PER FILE, IN MEMORY, FOR THE LIFE OF THE APP. Not persisted: no other
// per-file viewer state is (a document's mode, scroll and find all start fresh
// on open), and an encoding is a reading of bytes that an agent may rewrite
// as UTF-8 at any moment, which main honours by ignoring a stale choice.
//
// A MODULE, NOT COMPONENT STATE, because a viewer is remounted when it pops
// out or docks back (a popout is a second document in this same renderer, so
// this map is shared with it), and a choice that silently reverted to the
// guess on pop-out would be a bug that looks like the guess was right.
import type { FileReadOptions } from '../../../shared/ipc/fs';
import type { OfferedTextEncoding } from '../../../shared/text-encodings';
import { pathAfter, subscribeFileChanges } from './file-changes';

const chosen = new Map<string, OfferedTextEncoding>();

/** Remember `encoding` for `path`; the viewer re-reads with it. */
export function chooseDocumentEncoding(path: string, encoding: OfferedTextEncoding): void {
  chosen.set(path, encoding);
}

/**
 * What to send with a read of `path`: the choice, or nothing at all.
 * `undefined` rather than `{}`, so a read nobody chose for is the same call it
 * always was.
 */
export function documentReadOptions(path: string): FileReadOptions | undefined {
  const encoding = chosen.get(path);
  return encoding ? { encoding } : undefined;
}

subscribeFileChanges((c) => {
  if (c.type !== 'moved') return;
  for (const [path, encoding] of [...chosen]) {
    const to = pathAfter(path, c.from, c.to);
    if (to === path) continue;
    chosen.delete(path);
    chosen.set(to, encoding);
  }
});

/** for tests */
export function resetDocumentEncodings(): void {
  chosen.clear();
}

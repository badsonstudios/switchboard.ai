// What a diff's two sides look like on the wire (#1655), shared by main, which
// reads them, and the renderer, which draws them.
//
// ⚠️ **A FILE THAT IS NOT LOADED IS SAID, NEVER SHOWN AS EMPTY.** Before #1655
// `git:fileVersions` read the working-tree file whole, with no limit, on the main
// process — so a 400 MB log an agent wrote stalled every session in the app, not
// only the one whose Changes tab was clicked. Now a side over the limit, or one
// that is not text, is not read at all and the answer says so. Both texts are
// then empty, and `skipped` is the only thing a consumer may draw: an empty diff
// would read as "nothing changed", which is the confident wrong answer.
// #1744 added the same rule for a file that exists and could not be read: it is
// said, never drawn as the deletion an empty disk side would look like.

/**
 * How big one side of a diff may be before it is not loaded (#1655).
 *
 * 5 MiB: "a few MB", per the issue. Larger than the document viewer's 2 MiB
 * read cap (`MAX_FILE_READ_BYTES`) because a diff cannot be truncated honestly
 * — half a file against a whole one is a diff of something that does not
 * exist — so this is the point past which the answer is a notice instead.
 * Well under git's own 32 MiB output ceiling, which used to be the only bound
 * on the committed side and turned an over-size blob into a silent empty one.
 */
export const MAX_DIFF_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Why a side was not loaded.
 *
 * `unreadable` and `not-a-file` (#1744) are only ever the DISK side: a working
 * file that exists but could not be read — locked by another program,
 * permission denied — or a path that is a pipe, socket or device rather than a
 * file. Before #1744 both were answered as an absent side, and an absent disk
 * side is what a DELETION looks like, so a file Excel had open showed every
 * line struck out. A file that is genuinely gone is still `absent`, never this.
 */
export type DiffSkipReason = 'too-large' | 'binary' | 'unreadable' | 'not-a-file';

export type DiffSkip =
  | {
      reason: 'too-large' | 'binary';
      /** which side tripped it: the earlier version, or the later one / the disk */
      side: 'original' | 'modified';
      /** that side's size in bytes */
      bytes: number;
    }
  | {
      /** no size: an open that failed has none to give, and the notice says none */
      reason: 'unreadable' | 'not-a-file';
      side: 'modified';
    };

export interface FileVersions {
  /** content at the earlier revision (empty for new files) */
  original: string;
  /** later content — the working tree, or the later revision (empty for deletions) */
  modified: string;
  /**
   * Present when the diff was NOT loaded, and then both texts are empty.
   * Either side tripping it skips the whole diff: one side against nothing
   * would draw every line as added or deleted.
   */
  skipped?: DiffSkip;
}

/**
 * Does this look like a binary file? A NUL in the first `sniffBytes`.
 *
 * git's own rule (`buffer_is_binary` looks at the first 8000 bytes) and the
 * document viewer's (`sniffEncoding`), so the Changes tab, the sidebar's
 * `binary` marker and the viewer's card agree about one file. UTF-16 is full of
 * NULs and lands here too, which is also what `git diff` says about it.
 */
export function looksBinary(text: string | Uint8Array, sniffBytes: number): boolean {
  const end = Math.min(text.length, sniffBytes);
  if (typeof text === 'string') {
    for (let i = 0; i < end; i += 1) if (text.charCodeAt(i) === 0) return true;
    return false;
  }
  for (let i = 0; i < end; i += 1) if (text[i] === 0) return true;
  return false;
}

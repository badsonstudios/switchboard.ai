// Reading a file's CONTENTS across the bridge (P2-E16-01, §5.30 + §5.29).
//
// Shared because both ends need the shape: main answers it, the §5.30 document
// viewer branches on it, and the cap is a number the renderer has to be able to
// SAY OUT LOUD ("showing the first 2 MB of this file") rather than infer from a
// truncation flag with no size attached.
//
// The capability behind it is `fs.read`, and it is deliberately NOT `fs.probe`.
// Probe answers "does this exist, and is it a directory"; this answers "here are
// the bytes". A Phase-4 contribution that needs the first must not acquire the
// second by holding one string — which is the entire argument for splitting the
// vocabulary at all (docs/extensibility.md → The vocabulary).
import type { LegacyTextEncoding, OfferedTextEncoding } from '../text-encodings';

/**
 * The size cap, enforced in MAIN before the bytes cross the bridge.
 *
 * 2 MiB, which is roughly forty times the largest document in this repository
 * and still small enough that decoding it is not felt. §5.30's rule for a very
 * large file is "truncate with a tail option, never 'the app froze'": the read
 * stops at the cap and says so, and the file is never fully loaded, so a
 * multi-gigabyte log opened by accident costs one buffer instead of the
 * renderer.
 */
export const MAX_FILE_READ_BYTES = 2 * 1024 * 1024;

/**
 * The page Help ▸ User manual opens — the Contents page, so every other page
 * is one click away (owner, 2026-10-03; it was Day one, which is a walk
 * through one day and a poor place to look something up from). Shared so the
 * packaging test can assert the installer really carries the file main is
 * going to look for.
 */
export const MANUAL_ENTRY_PAGE = 'contents.md';

/** Why a read did not happen. Every one of these is logged in main. */
export type FileReadRefusal =
  /** not a string, empty, relative, or containing a NUL — nothing was touched */
  | 'invalid-path'
  /**
   * Outside every open session folder and every user-picked path. The security
   * answer, and the one §5.30 exists to guarantee: "an agent must not be able
   * to steer the viewer at `~/.ssh`". Traversal (`../`) and a symlink pointing
   * out of the root both land here, because the check runs on the REAL,
   * resolved path rather than the one the caller typed.
   */
  | 'out-of-scope'
  /** resolved, in scope, and not there (or a broken symlink) */
  | 'not-found'
  /** a directory, a device, a socket — something that is not a file */
  | 'not-a-file'
  /** permissions, a busy handle, an I/O error — main logged the detail */
  | 'unreadable';

/**
 * How the bytes were decoded (P2-E16-02).
 *
 * The viewer showed mojibake for a UTF-16 file when this did not exist —
 * `TextDecoder('utf-8')` over UTF-16LE renders every ASCII character followed
 * by a NUL, so `hello` arrives as `h\0e\0l\0l\0o\0` — a wall of replacement
 * glyphs rather than a document. Main sniffs the
 * BOM and decodes accordingly, and says which one it used, because "this file
 * is UTF-16" is worth showing in the header rather than leaving the reader to
 * infer it from the damage.
 */
export type FileTextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | LegacyTextEncoding;

/**
 * How the encoding of a read was decided (issue 2022). Absent for the
 * ordinary case — valid UTF-8, or a BOM — which is the viewer's cue to show
 * nothing new.
 *
 * `detected`: the bytes were not valid UTF-8 and main guessed. `chosen`: the
 * caller asked for an encoding (`FileReadOptions.encoding`) and got it. Both
 * mean "this is one reading of the bytes, and there are others", which is
 * when the viewer's header names the encoding and offers the menu.
 */
export type FileEncodingSource = 'detected' | 'chosen';

/** The optional second argument to `fs:read` (issue 2022). */
export interface FileReadOptions {
  /**
   * Decode with this instead of guessing. Main checks it against
   * `OFFERED_TEXT_ENCODINGS` and ignores anything else, and ignores it for a
   * file that is valid UTF-8 or has a BOM: the menu is only offered for a
   * file that is neither, and a file an agent has since rewritten as UTF-8
   * should read as what it now is.
   */
  readonly encoding?: OfferedTextEncoding;
}

/** A successful read. `path` is the RESOLVED path, which may differ from the ask. */
export interface FileReadOk {
  readonly ok: true;
  /** the real path the bytes came from — symlinks followed, `..` collapsed */
  readonly path: string;
  /** UTF-8 text, at most `MAX_FILE_READ_BYTES` of it. Empty when `binary`. */
  readonly text: string;
  /** the file's FULL size on disk in bytes, whether or not it all came back */
  readonly size: number;
  /** true when `text` is the first `MAX_FILE_READ_BYTES` of a larger file */
  readonly truncated: boolean;
  /**
   * How many BYTES of the file `text` was decoded from (P2-E16-02).
   *
   * Not `text.length` and not a re-measure in the renderer: the viewer's
   * truncation strip says "showing the first X of Y", and X is a count only
   * main has. Re-deriving it renderer-side means measuring DECODED text in
   * UTF-8, which for a UTF-16 file is roughly half the truth.
   */
  readonly bytes?: number;
  /**
   * How `text` was decoded (P2-E16-02).
   *
   * Always present on a text read, never on a binary one — optional in the type
   * because of the second half of that sentence, not because it is sometimes
   * omitted for a text file. Reporting it even for the overwhelmingly common
   * `utf-8` is deliberate: a field that is sometimes there is a field every
   * caller has to remember the rule for.
   */
  readonly encoding?: FileTextEncoding;
  /** how `encoding` was decided, when it was not the ordinary way (issue 2022) */
  readonly encodingSource?: FileEncodingSource;
  /**
   * The bytes are not text, and `text` is empty (P2-E16-02).
   *
   * Decided in MAIN, on the bytes, and the answer is deliberately not "read it
   * anyway and let the renderer cope": §5.30's rule for a binary file is a card
   * naming it, "not garbage", and the cheapest way to guarantee no garbage
   * crosses the bridge is for the garbage never to leave main. It also means a
   * `.txt` that is really a JPEG gets the card the same as a `.jpg` does — the
   * extension is a hint, the bytes are the truth.
   */
  readonly binary?: boolean;
  /**
   * This file can be edited and saved here (E43 step 5, §5.37), and what a save
   * has to send back. Absent for every file while editing is switched off
   * (`shared/edit-files.ts`).
   */
  readonly edit?: FileEditState;
  /** ...or why it can't be, when editing is on and this file is not editable */
  readonly editRefusal?: FileEditRefusal;
  /**
   * The file was being written around this read, so it may be half of it (E43
   * step 6a). Said only of a file that is being followed, whose viewers are then
   * always sent another `changed`: a reader that puts this answer aside misses
   * nothing.
   */
  readonly unfinished?: true;
}

/** Which copy of a file this is: what a save compares the disk against. */
export interface FileVersion {
  /** when the file was last written, as the disk says it */
  readonly mtimeMs: number;
  readonly size: number;
  /** SHA-256 of the bytes, in hex. THIS decides: a touched file is not a changed one. */
  readonly hash: string;
}

/** The session that wrote a file, as its own tool call said (E43 step 6a). */
export interface FileWriter {
  /** the session's card, which outlives a restart of its process */
  readonly session: string;
  /** what it was called at the time */
  readonly name: string;
}

/** A session that has read or changed a file in the conversation it is in (E43 step 6c). */
export interface FileKnower {
  readonly liveId: string;
  readonly card: string;
  /** what its card is called now */
  readonly name: string;
  /** the file as that session would write it: from its own folder, with `/` */
  readonly file: string;
}

export interface FileEditState {
  /**
   * The open session's folder this file is in, resolved. A save sends it back
   * as the folder it writes inside; it grants nothing (see `FileWriteRequest`).
   */
  readonly root: string;
  readonly version: FileVersion;
  /** the file starts with a byte-order mark, which a save writes again */
  readonly bom: boolean;
  /** who wrote this copy; absent unless a session's tool call says so */
  readonly writer?: FileWriter;
}

/**
 * Why a file that was read cannot be edited.
 *
 * `outside`: not in an open session's folder. `too-large`: only the start of
 * it is shown. `lossy`: some of its bytes have no character, so saving would
 * change text nobody touched. `read-only`: the disk says so. `app-data`: it is
 * one of switchboard.ai's own files (issue 2130).
 */
export type FileEditRefusal = 'outside' | 'too-large' | 'lossy' | 'read-only' | 'app-data';

/** What `fs:write` takes (E43 step 5). */
export interface FileWriteRequest {
  /**
   * The folder the caller says it is writing in. NOT A GRANT: main checks it
   * against the read scope and the open sessions, then requires `path` to be
   * inside it, exactly as `DirListRequest.root` can only ever refuse more.
   */
  readonly root: string;
  readonly path: string;
  readonly text: string;
  readonly encoding: FileTextEncoding;
  readonly bom: boolean;
  /** the hash of the copy this text was made from; the disk must still match */
  readonly base: string;
}

/**
 * Why a save did not happen. In every case the file on disk is as it was.
 *
 * `off`: editing is switched off. `changed`: the disk copy is not the one that
 * was loaded. `unencodable`: the encoding has no such character. `busy`:
 * another program is holding the file. `app-data`: it is one of switchboard.ai's
 * own files. `failed`: the disk said no.
 */
export type FileWriteRefusal =
  | Exclude<FileReadRefusal, 'unreadable'>
  | 'off'
  | 'changed'
  | 'unencodable'
  | 'read-only'
  | 'too-large'
  | 'busy'
  | 'app-data'
  | 'failed';

export type FileWriteResult =
  | { readonly ok: true; readonly version: FileVersion }
  | {
      readonly ok: false;
      readonly reason: FileWriteRefusal;
      /** with `unencodable`: the first character that does not fit, and its line */
      readonly char?: string;
      readonly line?: number;
    };

export interface FileReadRefused {
  readonly ok: false;
  readonly reason: FileReadRefusal;
}

/**
 * How long main waits after a write before telling the renderer (P2-E16-04).
 *
 * §5.30's live re-render exists for one scenario — reading `PROGRESS.md` while
 * an agent rewrites it — and an agent's "write" is routinely several writes: a
 * truncate, a few appends, sometimes a temp file and a rename. Announcing each
 * one is ten re-renders of a document the reader is trying to read.
 *
 * Shared because the renderer's tests reason in these units, not because the
 * renderer schedules anything: the debounce lives in MAIN, next to the events
 * it is coalescing, so a burst costs one IPC message rather than ten.
 */
export const FILE_WATCH_DEBOUNCE_MS = 150;

/**
 * The longest a CONTINUOUS writer can hold the debounce off (P2-E16-04).
 *
 * A pure trailing debounce never fires while writes keep arriving inside the
 * window, and an agent streaming a long file does exactly that — the reader
 * would watch a stale document for the whole write. This is the ceiling: once a
 * file has been dirty this long, it re-renders whether or not the writer has
 * paused, and the debounce starts again from there.
 */
export const FILE_WATCH_MAX_WAIT_MS = 1_000;

/**
 * How long a file that had something in it must stay empty before that is
 * reported (E43 step 6a). Emptying a file and writing it again are two steps for
 * some programs, and the moment between them is not the file.
 */
export const FILE_EMPTY_HOLD_MS = 1_000;

/**
 * How long reads of a file may go on being `unfinished`. Past this there is no
 * finished version to wait for, and an old one on screen is worse than half of a
 * new one.
 */
export const FILE_WRITING_MAX_MS = 10_000;

/**
 * The floor under the watch: how often main stats a watched file anyway.
 *
 * The doctrine is `transcripts/discovery-scheduler.ts`'s, verbatim, because it
 * is the same bet on the same API: **`fs.watch` is an ACCELERATOR, never the
 * authority.** It is the flakiest thing in Node's standard library — unreliable
 * over network and UNC home directories, coalescing-happy on macOS, and on some
 * mounts silently delivering nothing at all. So a `stat` every two seconds is
 * what actually GUARANTEES the done-when, and the watch only makes it feel
 * instant. If every event were lost the viewer would still follow the file, two
 * seconds behind.
 */
export const FILE_WATCH_POLL_MS = 2_000;

/**
 * What main tells a viewer about the file it has open (P2-E16-04, §5.30).
 *
 * It carries NO CONTENT, deliberately. The renderer answers a notice by calling
 * `fs:read`, which is the one path that checks the scope, applies the cap and
 * sniffs the encoding — pushing bytes down this channel would be a second way
 * to get a file's contents into the renderer, with its own copy of all three
 * rules to keep in step. A notice is a nudge, not a delivery.
 */
export interface FileWatchNotice {
  /** the viewer that asked — its own opaque string, minted in the preload */
  readonly token: string;
  /**
   * `changed` — re-read it. `gone` — the file is not there any more, which the
   * viewer shows as a strip over the last thing it read rather than as an error
   * or a blank pane (§5.30: a deleted file is news, not a failure).
   *
   * `unfollowed` (#506) — main has STOPPED following this file for this
   * viewer, and it is the last notice the token will ever get. Today there is
   * one cause: the path left the read scope, which is what closing the session
   * card a document was opened from does to it. The file is still there; main
   * may simply no longer look. Said, because the alternative was a document
   * that stopped updating with nothing on screen to tell it from one nobody is
   * writing to. The viewer is told about its own watch, not about the file
   * (with one accepted exception, a deleted file that returns: `leftScope` in
   * `file-watch.ts`). To follow again the viewer asks again (`fs:watch`), and
   * is answered by the scope as it stands then.
   */
  readonly state: 'changed' | 'gone' | 'unfollowed' | 'editing';
  /** on `editing` only: the sessions writing the file now, and none when they are done (E43 step 6c) */
  readonly by?: readonly FileWriter[];
}

/**
 * What `fs:watch` answers.
 *
 * The same refusal vocabulary as a read, and for the same reason: a watch is
 * scope-checked by exactly the code a read is, so a path you may not read is a
 * path you may not be told about either. Knowing that a file CHANGED is real
 * information about it — smaller than its contents, and not nothing.
 */
export type FileWatchResult = { readonly ok: true; readonly path: string } | FileReadRefused;

/**
 * What `fs:read` answers.
 *
 * A result union rather than the `null`-and-log convention (#347) because the
 * caller has something to SAY: "that file is gone" and "you may not read that"
 * are different strips in the viewer, and a bare null collapses them. The shape
 * follows `sessions:setTransport`, the handler that already answers
 * `{ ok: false, reason }`; it is not the broker's `IpcRefusal`, which is a
 * different refusal (the CAPABILITY was missing, not the scope) and carries its
 * own brand.
 */
export type FileReadResult = FileReadOk | FileReadRefused;

// --- Listing a directory (#521 layer 2, §5.35 + §5.7 + §5.30) --------------
//
// The Explorer's one channel. It is here rather than in a module of its own
// because it is the same bridge, answered by the same `ReadScope`, and the
// renderer imports both halves together.

/**
 * How many entries one directory may hand back.
 *
 * THE READ STOPS HERE — this is not a slice of a full listing. A `node_modules`
 * can hold a hundred thousand entries, and reading all of them to show 500 is
 * the cost the cap exists to avoid: main stops after `MAX_DIR_ENTRIES + 1`
 * dirents, uses the extra one as the "there is more" signal, and closes the
 * handle. The consequence is honest and worth knowing: what you get is the
 * first 500 entries **in the order the OS reported them**, not the first 500
 * alphabetically, and the tab says so rather than pretending the folder ends
 * there.
 */
export const MAX_DIR_ENTRIES = 500;

/**
 * What one row in a listing is.
 *
 * `link` IS ITS OWN KIND, and that is the security decision, not a display
 * nicety: a symlink or a Windows junction inside a session folder can point
 * anywhere on the machine, so this channel does not follow them. A link is
 * reported, named, and is neither expandable nor openable from the tree. `other`
 * is a device, a socket, a FIFO — something that is not a file and not a folder,
 * shown for the same §5.8 reason a disabled tab is shown.
 */
export type DirEntryKind = 'dir' | 'file' | 'link' | 'other';

export interface DirEntry {
  /** the entry's own name, with no path in it */
  readonly name: string;
  /** the absolute path, built from the RESOLVED parent — safe to ask about */
  readonly path: string;
  readonly kind: DirEntryKind;
}

/**
 * Why a listing did not happen.
 *
 * Derived from `FileReadRefusal` rather than written out, so the two channels
 * cannot drift apart: `ReadScope` answers one vocabulary and both handlers
 * speak it. `not-a-file` is excluded because it is the wrong question here and
 * `not-a-directory` is its mirror — you asked to list something that is a file.
 */
export type DirListRefusal = Exclude<FileReadRefusal, 'not-a-file'> | 'not-a-directory';

export interface DirListOk {
  readonly ok: true;
  /** the RESOLVED directory the entries came from — links collapsed, `..` gone */
  readonly path: string;
  readonly entries: readonly DirEntry[];
  /** there was at least one more entry than the cap allows */
  readonly truncated: boolean;
  /** the cap that was applied, so the renderer can SAY it rather than guess */
  readonly cap: number;
}

/** What `fs:listDir` answers. Same shape argument as `FileReadResult`. */
export type DirListResult = DirListOk | { readonly ok: false; readonly reason: DirListRefusal };

/** What a caller sends. `path` absent means "the root itself". */
export interface DirListRequest {
  /**
   * The folder the caller claims to be browsing.
   *
   * IT IS NOT TRUSTED AS A GRANT — it is checked against the read scope exactly
   * like `path` is, and then used as a SECOND, narrower boundary that `path`
   * must also be inside. Declaring a root cannot widen anything; it can only
   * refuse more.
   */
  readonly root: string;
  /** the directory to list, at or under `root`; the root when omitted */
  readonly path?: string;
}

// --- Every file under a folder, for quick-open (issue 2093, §5.37) ---------

/**
 * How many files one `fs:listFiles` answer may hold. Past it the finder says
 * the list is not complete. Fifty thousand is about twenty times this
 * repository, and the most the finder ranks inside one keystroke.
 */
export const MAX_LISTED_FILES = 50_000;

/** How long one listing may take before it answers with what it has. */
export const LIST_FILES_BUDGET_MS = 10_000;

export interface FileListOk {
  readonly ok: true;
  /** the RESOLVED folder the names are under */
  readonly root: string;
  /** relative to `root`, with `/` between folders on every platform; no order */
  readonly files: readonly string[];
  /** why the list stops short, or null when it is all of them */
  readonly cut: 'count' | 'time' | null;
  /** the cap that was applied, so the renderer can SAY it */
  readonly cap: number;
}

/** What `fs:listFiles` answers. Same refusals as one level of a folder. */
export type FileListResult = FileListOk | { readonly ok: false; readonly reason: DirListRefusal };

/**
 * What one path a reply named turned out to be (#1611): a file, a folder, or
 * null for "not there, or not somewhere switchboard may look". The two halves
 * of null are one answer on purpose: the renderer only needs to know whether
 * to draw a link, and telling them apart would be an existence check for
 * places outside the read scope.
 */
export type LinkPathKind = 'file' | 'dir' | null;

/**
 * The most paths one `fs:statForLinks` call will look at (#1611). Main stats
 * them synchronously, so a reply that is a thousand-line file listing must not
 * become a thousand lookups on the process every session goes through; the
 * rest of the list answers null and the renderer asks again in the next batch.
 */
export const MAX_LINK_STATS = 64;

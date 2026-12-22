// Making, renaming and deleting files from the Explorer (E43 step 8, §5.37).
//
// The window ASKS; main decides, with the rules `fs:write` has. Every request
// names the folder it means to act in, and that name is not a grant: it can only
// ever make main refuse more (see `FileWriteRequest.root`).
import type { FileReadRefusal, FileVersion } from './fs';

/** What is wrong with a name somebody typed. */
export type FileNameProblem =
  | 'name-empty'
  /** `.` or `..`, or nothing but dots and spaces */
  | 'name-dots'
  /** a slash: one name, not a path */
  | 'name-slash'
  /** a character this system cannot keep in a name, `:` on Windows included */
  | 'name-character'
  /** a control character, or one that turns the rest of the name around on screen */
  | 'name-control'
  /** Windows drops a dot or a space at the end, and the file is then another one */
  | 'name-ending'
  /** CON, NUL, COM1: devices, on Windows, whatever comes after the dot */
  | 'name-reserved'
  | 'name-too-long';

/**
 * Why nothing was changed. In every case what was on disk is still there.
 *
 * `root`: that is the session's own folder. `session-folder`: an open session's
 * folder is in there. `app-data`: switchboard.ai keeps its own files there
 * (issue 2130). `busy`: another program has it open. `session-writing`: a session
 * is writing it at this moment, `by` says which. `no-bin`: it could not be put in
 * the Recycle Bin, so it was left. `no-answer`: the system has not said whether
 * it was. `too-many`: more than `MAX_TRASH_PATHS` at once.
 */
export type FileOpRefusal =
  | Exclude<FileReadRefusal, 'unreadable' | 'not-a-file'>
  | FileNameProblem
  | 'off'
  | 'root'
  | 'session-folder'
  | 'app-data'
  | 'exists'
  | 'busy'
  | 'session-writing'
  | 'no-bin'
  | 'no-answer'
  | 'too-many'
  | 'failed';

export interface FileOpRefused {
  readonly ok: false;
  readonly reason: FileOpRefusal;
  /** with `session-writing`: the names of the sessions */
  readonly by?: readonly string[];
}

export interface FileCreateRequest {
  readonly root: string;
  /** the folder to make it in: `root` itself or one inside it */
  readonly dir: string;
  readonly name: string;
  readonly kind: 'file' | 'dir';
}

export type FileCreateResult =
  | {
      readonly ok: true;
      readonly path: string;
      /** of a new file: the empty copy, for a save that follows */
      readonly version?: FileVersion;
    }
  | FileOpRefused;

export interface FileRenameRequest {
  readonly root: string;
  readonly path: string;
  /** a name, never a path: it stays in the folder it is in */
  readonly name: string;
}

export type FileRenameResult =
  /** `from` and `path` are the disk's own spelling, before and after */
  { readonly ok: true; readonly from: string; readonly path: string } | FileOpRefused;

export interface FileTrashRequest {
  readonly root: string;
  readonly paths: readonly string[];
}

export type FileTrashOne =
  /** `real` is the disk's own spelling of what went */
  { readonly path: string; readonly ok: true; readonly real: string } | (FileOpRefused & { readonly path: string });

/** One answer per path that was asked for, in the same order. */
export type FileTrashResult =
  | { readonly ok: true; readonly results: readonly FileTrashOne[] }
  | FileOpRefused;

/** the most one delete may name */
export const MAX_TRASH_PATHS = 1000;

/** A file's bytes, to attach to a prompt (the file half of issue 1519). */
export type FileAttachmentResult =
  | { readonly ok: true; readonly name: string; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: FileReadRefusal | 'too-large' };

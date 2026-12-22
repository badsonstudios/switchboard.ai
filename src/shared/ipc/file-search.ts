// Find text across a session's files (issue 2094, DESIGN §5.37): what crosses
// the bridge between the Search view and `src/main/fs/search/`.
//
// The window asks once and the answers are PUSHED, because a big folder shows
// its first hits long before it has been read to the end. The window names each
// search, and every push carries that name, so an answer to a question nobody is
// asking any more is dropped by whoever gets it.

/** Past this many lines a search stops, and the view says it is showing the first ones. */
export const MAX_SEARCH_LINES = 5_000;

/** How long one search may run before it answers with what it has. */
export const SEARCH_BUDGET_MS = 30_000;

/** Bigger files are not searched. The manual says this number. */
export const MAX_SEARCHED_FILE_MB = 5;

/** How much of a line is sent. A minified file is one line of a megabyte. */
export const MAX_HIT_CHARS = 240;

/** The longest text to look for, and the longest list of globs, in characters. */
export const MAX_SEARCH_TEXT = 10_000;
export const MAX_GLOB_TEXT = 1_000;

export interface FileSearchQuery {
  readonly text: string;
  readonly regex: boolean;
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  /** globs with commas between them; empty means every file */
  readonly include: string;
  readonly exclude: string;
}

export interface FileSearchRequest extends FileSearchQuery {
  /** the window's own name for this search */
  readonly id: string;
  /**
   * Which open sessions' folders to look in. They GRANT nothing: main looks only
   * in a folder that is, by its real path, an open session's.
   */
  readonly folders: readonly string[];
}

/** One line with a match in it. */
export interface FileSearchHit {
  /** 1-based, as the editor counts them */
  readonly line: number;
  /** 1-based, in characters and not in bytes: where the first match starts */
  readonly column: number;
  /** the line, or the part of a long one around its first match */
  readonly text: string;
  /** where in `text` the first match starts */
  readonly at: number;
  /** what matched, as [from, to) in `text`. Empty for a match of no width (`^`). */
  readonly ranges: ReadonlyArray<readonly [number, number]>;
  /** there is more of the line before or after `text` */
  readonly cutBefore: boolean;
  readonly cutAfter: boolean;
}

/** Some of one file's hits. A file with many can come in more than one piece. */
export interface FileSearchFile {
  /** the folder as the window asked for it, so it knows whose it is */
  readonly folder: string;
  /** that folder, resolved: what `path` is under */
  readonly root: string;
  /** relative to `root`, with `/` between folders on every platform */
  readonly path: string;
  readonly hits: readonly FileSearchHit[];
}

export type FileSearchProblem =
  /** the pattern does not compile; `detail` is the search engine's own reason */
  | { readonly kind: 'pattern'; readonly detail: string }
  /** the pattern asks for a line break, and a search looks at one line at a time */
  | { readonly kind: 'line-break' }
  /** a glob does not make sense */
  | { readonly kind: 'include' | 'exclude' }
  /** the search program is missing or will not start */
  | { readonly kind: 'unavailable' }
  /** it started and gave up; the log has why */
  | { readonly kind: 'failed' };

export type FileSearchEvent =
  | { readonly id: string; readonly type: 'found'; readonly files: readonly FileSearchFile[] }
  | {
      readonly id: string;
      readonly type: 'done';
      /** why it stopped before the end, or null when it got there */
      readonly cut: 'count' | 'time' | null;
      /** matching lines too long to handle at all, which are not in the results */
      readonly tooLong: number;
      /** a file or a folder could not be read, or not to its end, so there may be more */
      readonly incomplete: boolean;
      readonly problem: FileSearchProblem | null;
    };

/** What `fs:search` answers at once. Everything else arrives as `FileSearchEvent`s. */
export type FileSearchStart =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'bad-request' | 'no-folder' };

// A file a session SENT the user (issue 2358): Claude Code's `SendUserFile`.
//
// Shared, for `feed-picture.ts`'s reason: main and the page have to agree on
// the address a drawn picture has, on the box it is drawn in, and on what can
// be said of a file.
//
// WHAT THE CLI SAYS, read off the 2.1.332 binary (the newest one with source;
// PATH was 2.1.358, whose saved conversations have the same shape):
//
//   input     {files: string[] | string, caption?, status, display?}
//             "File paths (absolute or relative to cwd)". A bare string is
//             accepted and read as a list of one.
//   result    text for the model; `is_error` when a path was refused
//   beside it `tool_use_result` on the stream, `toolUseResult` in the saved
//             conversation: {attachments: [{path, size, isImage, ...}]}, one
//             per file, in order, with `path` made absolute
//
// The page never sees a path in any of this. A block carries a HANDLE for each
// file, minted by main for a path it read out of such a call, and that handle
// is the only thing the page can ask about.
import { asDisplayString } from './display-string';
import { clipCodeUnits } from './clip-text';
import { DOC_IMAGE_SCHEME } from './doc-image';
import { isFeedPictureHandle } from './feed-picture';

export const SEND_USER_FILE_TOOL = 'SendUserFile';

/** How many of one call's files are shown. The rest are counted, in words. */
export const MAX_SENT_FILES_PER_CALL = 50;
/** the longest caption shown, in characters */
export const MAX_SENT_CAPTION_CHARS = 2000;

/**
 * The box a sent picture is drawn in, in px. The height is the cap a picture
 * in a reply has (`FEED_IMAGE_MAX_HEIGHT`): one picture must not take over the
 * conversation, and a planned screen must still be readable without a click.
 */
export const SENT_PICTURE_MAX_WIDTH = 640;
export const SENT_PICTURE_MAX_HEIGHT = 420;

/** One sent file as the page knows it. */
export interface SentFile {
  id: string;
  /** the file's own name, never its folder */
  name: string;
}

/** What a call sent, on its block. Only ever there once the CLI said it went. */
export interface SentFiles {
  files: SentFile[];
  /** how many more it sent than are listed */
  more?: number;
}

/** What a sent file is NOW, as main found it. */
export type SentFileLook =
  /** drawn in the conversation; the size is absent for a drawing (SVG) */
  | { state: 'picture'; width?: number; height?: number }
  /** a card that opens */
  | { state: 'file'; size: number }
  /** nothing is there any more */
  | { state: 'gone' }
  /** the call named it from a folder nobody told us: not looked for */
  | { state: 'unknown-place' }
  /** on another computer: not looked at, and not opened */
  | { state: 'network' }
  /** a folder, a device: not a file */
  | { state: 'not-a-file' }
  /** there, and this app may not read it */
  | { state: 'unreadable' };

/** What `feed:openSentFile` answers: the one file it opened up, or why not. */
export type SentFileOpen = { ok: true; path: string } | { ok: false; look: SentFileLook };

/** What a `SendUserFile` call asked to send, before anything was sent. */
export interface SendCall {
  files: string[];
  /** where the CLI was when it made the call, when the line says so */
  cwd?: string;
}

/** An uploaded file's reference, which the tool also takes. Not a path. */
const UPLOAD_REF = /^ref_[0-9a-z]{26}$/;

/** The files a call names, or undefined when it is not one that names any. */
export function sendCallOf(name: string, input: Record<string, unknown>, cwd?: unknown): SendCall | undefined {
  if (name !== SEND_USER_FILE_TOOL) return undefined;
  const asked: unknown[] = typeof input.files === 'string' ? [input.files] : Array.isArray(input.files) ? input.files : [];
  const files = asked.filter((f): f is string => typeof f === 'string' && f !== '' && !UPLOAD_REF.test(f));
  if (files.length === 0) return undefined;
  return { files, ...(typeof cwd === 'string' && cwd !== '' ? { cwd } : {}) };
}

/** The caption of a call, or undefined when there is nothing to say. */
export function sentCaptionOf(input: Record<string, unknown>): string | undefined {
  const caption = asDisplayString(input.caption).trim();
  return caption === '' ? undefined : clipCodeUnits(caption, MAX_SENT_CAPTION_CHARS);
}

/**
 * The absolute paths the CLI wrote beside a result, or undefined. Any tool's
 * result may carry something called `attachments`; whether these mean anything
 * is decided by the CALL they are the result of (`FeedBuffer.attachResult`).
 */
export function attachmentPathsOf(entry: Record<string, unknown>): string[] | undefined {
  const beside = (entry.toolUseResult ?? entry.tool_use_result) as { attachments?: unknown } | null | undefined;
  if (!beside || typeof beside !== 'object' || !Array.isArray(beside.attachments)) return undefined;
  const paths = (beside.attachments as Array<{ path?: unknown } | null>).flatMap((a) =>
    typeof a?.path === 'string' && !UPLOAD_REF.test(a.path) ? [a.path] : []
  );
  return paths.length > 0 ? paths : undefined;
}

/** The host that says "a file a session sent", beside `feed` and `local`. */
export const SENT_FILE_HOST = 'sent';

/** The URL an `<img>` uses for the sent picture with this handle. */
export function sentPictureUrl(id: string): string {
  return `${DOC_IMAGE_SCHEME}://${SENT_FILE_HOST}/?id=${encodeURIComponent(id)}`;
}

/** Is this URL addressed to the sent files at all? */
export function isSentPictureUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === `${DOC_IMAGE_SCHEME}:` && parsed.hostname === SENT_FILE_HOST;
  } catch {
    return false;
  }
}

/** The handle a `sentPictureUrl` carries, or null when it carries none. */
export function sentPictureHandle(url: unknown): string | null {
  if (!isSentPictureUrl(url)) return null;
  const id = new URL(url as string).searchParams.get('id');
  return isFeedPictureHandle(id) ? id : null;
}

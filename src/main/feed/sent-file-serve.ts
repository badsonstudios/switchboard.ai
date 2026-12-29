// Answering for a file a session sent (issue 2358): what it is now, the
// picture drawn in the conversation, and the press that opens it.
//
// All three start from a HANDLE (`sent-files.ts`) and none of them takes a
// path from the page.
//
// ⚠️ NOTHING IS ASKED OF ANOTHER COMPUTER. These are drawn because a
// conversation is on screen, and on Windows merely asking whether `\\host\x`
// exists sends that host a login handshake. So a network path is refused as a
// string, and so is a link that LEADS to one: `locate` walks the path one name
// at a time and reads each link's text before anything follows it. (The CLI
// refuses to send a network path itself; a link it follows.)
//
// No electron in this file: the drawing and the grant arrive as arguments.
import fs from 'fs';
import path from 'path';
import { errorText } from '../../shared/error-text';
import { extensionOf } from '../../shared/runnable-file';
import { isFeedPictureHandle } from '../../shared/feed-picture';
import { sentPictureHandle, type SentFileLook, type SentFileOpen } from '../../shared/sent-file';
import { MAX_DOC_IMAGE_BYTES } from '../../shared/doc-image';
import { isNetworkPath, readWholeFile, type DocImageAnswer, type DocImageRefusal } from '../fs/doc-image';
import { openRegularFile, refusalOf } from '../fs/open-regular-file';
import type { Logger } from '../log/logger';
import { pictureHeader, type PictureHeader } from './picture-data';
import { MAX_FEED_PICTURE_PIXELS, type DrawThumbnail, type Thumbnail } from './picture-serve';
import type { SentFileStore } from './sent-files';

/** How much of a file is read to learn what picture it is. A JPEG's size can
 *  sit behind its colour profile and its camera's notes. */
export const SENT_HEAD_BYTES = 512 * 1024;
/** The largest GIF or WebP drawn: main cannot make those smaller, so it is
 *  handed over whole. A larger one is a card. */
export const MAX_RAW_SENT_PICTURE_BYTES = 5 * 1024 * 1024;
/** The largest SVG drawn: it is a program for a drawing, and all of it runs. */
export const MAX_SENT_SVG_BYTES = 2 * 1024 * 1024;
/** How much drawn picture main remembers. */
export const SENT_DRAWN_CACHE_BYTES = 32 * 1024 * 1024;
/** the most links one path is followed through; Linux stops at 40 */
const MAX_LINKS = 40;

type Located = { ok: true; real: string } | { ok: false; look: SentFileLook };

const lookOf = (refusal: ReturnType<typeof refusalOf>): SentFileLook =>
  refusal === 'missing'
    ? { state: 'gone' }
    : refusal === 'unreadable'
      ? { state: 'unreadable' }
      : { state: 'not-a-file' };

/** The names of a path, on the separators this platform reads. */
const namesOf = (p: string): string[] =>
  (path.sep === '/' ? p : p.split(path.sep).join('/')).split('/').filter((n) => n !== '' && n !== '.');

/**
 * Where a path really leads, reading every link and following none blindly.
 * The answer has no link left in it, so the open that comes next goes nowhere
 * this did not look.
 */
export async function locate(file: string): Promise<Located> {
  // the string first: `path.resolve` keeps `\\host\share`, so both are asked
  if (isNetworkPath(file) || isNetworkPath(path.resolve(file))) return { ok: false, look: { state: 'network' } };
  let at = path.parse(path.resolve(file)).root;
  const todo = namesOf(path.resolve(file).slice(at.length));
  let links = 0;
  while (todo.length > 0) {
    const name = todo.shift() as string;
    if (name === '..') {
      at = path.dirname(at);
      continue;
    }
    // `notes.txt:payload` is a hidden stream inside a file, not a file
    if (path.sep !== '/' && name.includes(':')) return { ok: false, look: { state: 'not-a-file' } };
    const next = path.join(at, name);
    let target: string | null = null;
    try {
      if ((await fs.promises.lstat(next)).isSymbolicLink()) target = await fs.promises.readlink(next);
    } catch (err) {
      return { ok: false, look: lookOf(refusalOf(err)) };
    }
    if (target === null) {
      at = next;
      continue;
    }
    if (++links > MAX_LINKS) return { ok: false, look: { state: 'unreadable' } };
    if (isNetworkPath(target)) return { ok: false, look: { state: 'network' } };
    // a link's text starts where the link is, unless it names a place outright
    const root = path.parse(target).root;
    if (root !== '') at = path.parse(path.resolve(at, root)).root;
    todo.unshift(...namesOf(target.slice(root.length)));
  }
  return { ok: true, real: at };
}

/** Is a picture with this header drawn, at this size on disk? */
function drawable(header: PictureHeader, size: number): boolean {
  if (header.width * header.height > MAX_FEED_PICTURE_PIXELS) return false;
  const small = header.type === 'image/png' || header.type === 'image/jpeg';
  return size <= (small ? MAX_DOC_IMAGE_BYTES : MAX_RAW_SENT_PICTURE_BYTES);
}

const PICTURE_NAMES = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

export interface SentFileDeps {
  store: Pick<SentFileStore, 'get' | 'has'>;
  /** draw a picture small enough for the conversation; null when it cannot */
  draw: DrawThumbnail;
  /** let this ONE file be read by the viewer: `ReadScope.addSent` */
  grant: (real: string) => boolean;
  log: Logger;
}

export interface SentFileService {
  look(id: unknown): Promise<SentFileLook>;
  picture(url: unknown): Promise<DocImageAnswer>;
  open(id: unknown): Promise<SentFileOpen>;
}

export function createSentFiles(deps: SentFileDeps): SentFileService {
  const drawn = new Map<string, Thumbnail & { stamp: string }>();
  let bytes = 0;
  const forget = (id: string): void => {
    const old = drawn.get(id);
    if (old && drawn.delete(id)) bytes -= old.body.length;
  };
  const remember = (id: string, thumb: Thumbnail, stamp: string): void => {
    forget(id);
    drawn.set(id, { ...thumb, stamp });
    bytes += thumb.body.length;
    for (const old of drawn.keys()) {
      if (bytes <= SENT_DRAWN_CACHE_BYTES) break;
      forget(old);
    }
  };

  /** the file a handle names, or why there is none to look at */
  const find = async (id: unknown): Promise<Located> => {
    if (!isFeedPictureHandle(id) || !deps.store.has(id)) {
      deps.log.warn('sent file refused: not a handle of ours');
      return { ok: false, look: { state: 'gone' } };
    }
    const file = deps.store.get(id);
    return file === undefined ? { ok: false, look: { state: 'unknown-place' } } : locate(file);
  };

  /** what is at `real`, reading no more than a picture's first part */
  const describe = async (real: string): Promise<SentFileLook & { stamp?: string }> => {
    const opened = await openRegularFile(real);
    if (!opened.ok) return lookOf(opened.refusal);
    const { handle, stat } = opened;
    try {
      const card: SentFileLook = { state: 'file', size: stat.size };
      const stamp = `${stat.mtimeMs}:${stat.size}`;
      const ext = extensionOf(real);
      if (ext === 'svg') return stat.size > 0 && stat.size <= MAX_SENT_SVG_BYTES ? { state: 'picture', stamp } : card;
      if (!PICTURE_NAMES.has(ext)) return card;
      const head = Buffer.alloc(Math.min(stat.size, SENT_HEAD_BYTES));
      const { bytesRead } = await handle.read(head, 0, head.length, 0);
      const header = pictureHeader(head.subarray(0, bytesRead));
      if (!header || !drawable(header, stat.size)) return card;
      return { state: 'picture', width: header.width, height: header.height, stamp };
    } catch {
      return { state: 'unreadable' };
    } finally {
      await handle.close().catch(() => undefined);
    }
  };

  const lookAt = async (id: unknown): Promise<{ look: SentFileLook; real?: string; stamp?: string }> => {
    const found = await find(id);
    if (!found.ok) return { look: found.look };
    const { stamp, ...look } = await describe(found.real);
    return { look, real: found.real, stamp };
  };

  return {
    look: async (id) => {
      try {
        return (await lookAt(id)).look;
      } catch (err) {
        deps.log.warn('could not look at a sent file', { error: errorText(err) });
        return { state: 'unreadable' };
      }
    },

    // THE PICTURE. Only what `look` calls one, and decided again here from the
    // bytes that are served: the file can have changed since it was asked.
    picture: async (url) => {
      const refuse = (reason: DocImageRefusal): DocImageAnswer => {
        deps.log.warn(`sent picture refused: ${reason}`);
        return { ok: false, reason };
      };
      const id = sentPictureHandle(url);
      if (id === null) return refuse('invalid-path');
      const { look, real, stamp } = await lookAt(id);
      if (look.state === 'gone') return refuse('not-found');
      if (look.state !== 'picture' || real === undefined || stamp === undefined) return refuse('not-an-image');
      const had = drawn.get(id);
      if (had?.stamp === stamp) return { ok: true, body: had.body, mime: had.mime };
      // An SVG is only ever the `src` of an `<img>`, where no script in it
      // runs and nothing it names is fetched (§5.30).
      if (extensionOf(real) === 'svg') {
        const file = await readWholeFile(real, MAX_SENT_SVG_BYTES);
        return file.ok ? { ok: true, body: file.body, mime: 'image/svg+xml' } : refuse(file.reason);
      }
      const file = await readWholeFile(real, MAX_DOC_IMAGE_BYTES);
      if (!file.ok) return refuse(file.reason);
      const header = pictureHeader(file.body);
      if (!header) return refuse('not-an-image');
      if (!drawable(header, file.body.length)) return refuse('too-large');
      const thumb = deps.draw(file.body, header.type) ?? { body: file.body, mime: header.type };
      if (thumb.body.length > MAX_RAW_SENT_PICTURE_BYTES) return refuse('too-large');
      remember(id, thumb, stamp);
      return { ok: true, body: thumb.body, mime: thumb.mime };
    },

    // THE PRESS. It opens nothing itself: it lets the viewer read this one
    // file, and the page then takes the app's ordinary routes, which decide
    // what a click may do (a program is only ever shown in its folder).
    open: async (id) => {
      try {
        const { look, real } = await lookAt(id);
        if (real === undefined || (look.state !== 'picture' && look.state !== 'file')) return { ok: false, look };
        return deps.grant(real) ? { ok: true, path: real } : { ok: false, look: { state: 'unreadable' } };
      } catch (err) {
        deps.log.warn('could not open a sent file', { error: errorText(err) });
        return { ok: false, look: { state: 'unreadable' } };
      }
    },
  };
}

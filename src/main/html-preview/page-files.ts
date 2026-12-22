// Which files a previewed page may load, and under what rules (issue 2090).
//
// THE PAGE IS SOMETHING AN AI OR A CLONED REPOSITORY WROTE. It runs script, so
// whatever it is handed it can read, and a page the user has allowed onto the
// web can send. So a request is answered only when ALL of these hold:
//
//   - it is inside the page's session folder, as spelled AND on the disk, and the
//     read scope says yes to it;
//   - it is a kind of file a web page is made of. An allow-list: `.env`, `.json`,
//     `.pem`, `.txt` and source code are not on it;
//   - no part of the way there is hidden (`.git`, `.env.js`, `.ssh/x.css`). The
//     folder the page itself is in is the one exception, because agents keep
//     their mock-ups in places like `.claude/work_files`.
//
// Nothing here has electron in it.
import fs from 'fs';
import { isUtf8 } from 'buffer';
import path from 'path';
import { DOC_IMAGE_TYPES } from '../../shared/doc-image';
import { HTML_PREVIEW_SCHEME, isHtmlFile } from '../../shared/html-preview';
import type { FileReadRefusal } from '../../shared/ipc/fs';
import { readWholeFile } from '../fs/doc-image';
import { isWithinRoot } from '../fs/read-scope';
import type { ReadScope } from '../fs/read-scope';

/** What a page may load besides itself, by extension. Not another page: it has no frames to put one in. */
export const PAGE_FILE_TYPES: Readonly<Record<string, string>> = {
  ...DOC_IMAGE_TYPES,
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
};

/** Never, not even for a page that is inside one. */
const NEVER = new Set(['.git', '.ssh', '.gnupg', '.aws', '.azure', '.kube']);

/** The largest file a page is given, itself included. */
export const MAX_PAGE_FILE_BYTES = 20 * 1024 * 1024;

/** How many different files one load may ask for. */
export const MAX_FILES_PER_PAGE = 500;

/** Where Chromium sends what the policy refused. Not a file: a hidden name is never served. */
export const REPORT_PATH = '/.blocked';

export interface PageHome {
  /** the page's real path */
  readonly page: string;
  /** the folder its addresses are counted from, and may not leave */
  readonly root: string;
}

/** The session folder the page is in, the innermost if they nest; its own folder for a file picked by hand. */
export function pageHome(page: string, sessionRoots: readonly string[]): PageHome {
  const around = sessionRoots.filter((root) => isWithinRoot(root, page)).sort((a, b) => b.length - a.length);
  return { page, root: around[0] ?? path.dirname(page) };
}

/** The page's address. `token` is new for every load, so one page can never spell another's. */
export function pageUrl(home: PageHome, token: string): string {
  const parts = path.relative(home.root, home.page).split(path.sep).map(encodeURIComponent);
  return `${HTML_PREVIEW_SCHEME}://${token}/${parts.join('/')}`;
}

/**
 * The page's own content policy. The session refuses the same things again, and
 * does not depend on this; this is what makes Chromium TELL us what was refused,
 * and what stops `fetch` being used on its own files.
 *
 * `allow-popups` opens nothing: the window refuses every one, and is how a link
 * with `target=_blank` reaches the code that hands it to the browser.
 * `allow-forms` sends nothing: without it a page's own submit handler never runs.
 */
export function pagePolicy(token: string, remote: boolean): string {
  const own = `${HTML_PREVIEW_SCHEME}://${token}`;
  const web = remote ? ' https: http:' : '';
  return [
    'sandbox allow-scripts allow-forms allow-popups',
    "default-src 'none'",
    `script-src ${own} 'unsafe-inline' 'unsafe-eval'${web}`,
    `style-src ${own} 'unsafe-inline'${web}`,
    `img-src ${own} data: blob:${web}`,
    `font-src ${own} data:${web}`,
    `media-src ${own} data: blob:${web}`,
    `connect-src ${remote ? 'https: http:' : "'none'"}`,
    "base-uri 'none'",
    "form-action 'none'",
    // A `javascript:` address makes a document `page-guard.ts` never sees, with all it
    // took away back again. Its default policy says no to those and yes to the rest.
    "require-trusted-types-for 'script'",
    `report-uri ${own}${REPORT_PATH}`,
  ].join('; ');
}

/** What a file looks like from outside; null when it is not there. */
export type Stamp = string | null;

export interface Looked {
  readonly stamp: Stamp;
  /** the latest of every time the disk keeps for it; writing a file cannot set them all back */
  readonly touched: number;
}

const NOT_THERE: Looked = { stamp: null, touched: 0 };

/**
 * Look at a file in `root`, and at every folder on the way to it.
 *
 * A LINK ON THE WAY IS THE END OF IT, wherever it goes. One can lead to another
 * computer, and merely asking what is behind it is a message to that computer with
 * the page's words in it (and, on Windows, the user's name and a hash of their
 * password). So this comes before anything that would follow one.
 */
export async function lookAt(file: string, root: string): Promise<Looked> {
  let at = root;
  let last: fs.Stats | undefined;
  try {
    for (const part of path.relative(root, file).split(path.sep)) {
      at = path.join(at, part);
      last = await fs.promises.lstat(at);
      if (last.isSymbolicLink()) return NOT_THERE;
    }
  } catch {
    return NOT_THERE;
  }
  if (!last) return NOT_THERE;
  return {
    stamp: `${last.size}:${last.mtimeMs}:${last.ctimeMs}`,
    touched: Math.max(last.mtimeMs, last.ctimeMs, last.birthtimeMs),
  };
}

export type PageFileRefusal = FileReadRefusal | 'not-a-page-file' | 'too-large';
export type PageFileAnswer =
  | { readonly ok: true; readonly path: string; readonly body: Buffer; readonly type: string }
  | { readonly ok: false; readonly reason: PageFileRefusal };

function typeOf(file: string): string | undefined {
  const ext = path.extname(file).slice(1).toLowerCase();
  return Object.hasOwn(PAGE_FILE_TYPES, ext) ? PAGE_FILE_TYPES[ext] : undefined;
}

/** Is there anything hidden on the way from the folder to the file? */
function hidden(home: PageHome, file: string): boolean {
  const parts = (from: string): string[] => path.relative(from, file).split(path.sep);
  if (parts(home.root).some((part) => NEVER.has(part.toLowerCase()))) return true;
  const beside = path.dirname(home.page);
  return parts(isWithinRoot(beside, file) ? beside : home.root).some((part) => part.startsWith('.'));
}

/** The path an address of ours spells, before the disk is asked anything. Null when it is not one we would write. */
export function spelledPath(url: string, home: PageHome): string | null {
  let parts: string[];
  try {
    parts = new URL(url).pathname.split('/').filter((p) => p.length > 0).map(decodeURIComponent);
  } catch {
    return null;
  }
  // an encoded separator, drive, stream or NUL is one name pretending to be a path
  const odd = (p: string): boolean => p === '.' || p === '..' || [...p].some((c) => c < ' ' || '/\\:*?"<>|'.includes(c));
  if (parts.length === 0 || parts.some(odd)) return null;
  const file = path.join(home.root, ...parts);
  return isWithinRoot(home.root, file) ? file : null;
}

/** Decide on and read one file, by the path `spelledPath` gave. */
export async function readPageFile(
  spelled: string,
  home: PageHome,
  scope: Pick<ReadScope, 'resolve'>,
  cap = MAX_PAGE_FILE_BYTES
): Promise<PageFileAnswer> {
  const refuse = (reason: PageFileRefusal): PageFileAnswer => ({ ok: false, reason });
  // as spelled first, so a name that would never be served does not touch the disk
  const mayBePage = isHtmlFile(spelled);
  if (!mayBePage && !typeOf(spelled)) return refuse('not-a-page-file');
  if (hidden(home, spelled)) return refuse('out-of-scope');
  const decision = scope.resolve(spelled);
  if (!decision.ok) return refuse(decision.reason);
  // and again as it really is: a link, or an old short name, can lead anywhere
  const real = decision.path;
  if (!isWithinRoot(home.root, real) || hidden(home, real)) return refuse('out-of-scope');
  const isPage = real === home.page;
  const type = isPage ? undefined : typeOf(real);
  if (isPage !== mayBePage || (!isPage && !type)) return refuse('not-a-page-file');
  const file = await readWholeFile(real, cap);
  if (!file.ok) return refuse(file.reason === 'not-an-image' ? 'unreadable' : file.reason);
  if (type) return { ok: true, path: real, body: file.body, type };
  const html = /[.]xhtml$/i.test(real) ? 'application/xhtml+xml' : 'text/html';
  // said only when it is so; otherwise the page's own <meta charset> or mark decides
  return { ok: true, path: real, body: file.body, type: isUtf8(file.body) ? `${html}; charset=utf-8` : html };
}

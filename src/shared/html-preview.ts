// The HTML preview, across the bridge (issue 2090, DESIGN §5.37).
//
// The page is drawn in a hidden window of its own, in main. What comes across is
// PICTURES of it, one way, and the reader's mouse and keys, the other. The page
// itself is never in the app's window.
import type { FileReadRefusal } from './ipc/fs';

/** The one scheme the page and its own files are loaded over. Answered in its own session only. */
export const HTML_PREVIEW_SCHEME = 'sb-html';

/** Is this a web page by name? `.xhtml` is one, read by the stricter XML rules. */
export function isHtmlFile(filePath: string): boolean {
  return /[.](html?|xhtml)$/i.test(filePath);
}

/** How big the picture is to be, in the panel's own CSS pixels, and how dense. */
export interface HtmlSurface {
  readonly width: number;
  readonly height: number;
  readonly ratio: number;
}

export interface HtmlScroll {
  readonly x: number;
  readonly y: number;
}

export interface HtmlPreviewRequest {
  readonly path: string;
  readonly surface: HtmlSurface;
  /** where the reader was in it, last time */
  readonly scroll?: HtmlScroll;
}

/** Why a page is not being shown. */
export type HtmlPreviewStop =
  | FileReadRefusal
  | 'too-large'
  /** it stopped answering */
  | 'hung'
  | 'memory'
  /** it asked for more, faster, than any page needs */
  | 'busy'
  | 'crashed'
  | 'too-many'
  /** the box could not be made safe, so nothing was loaded */
  | 'unavailable';

export interface HtmlPreviewState {
  readonly phase: 'loading' | 'shown' | 'stopped';
  readonly stop?: HtmlPreviewStop;
  /** may the page load things from the web? */
  readonly remote: boolean;
  /** it could, and a file it uses changed, so it may not any more */
  readonly remoteEnded: boolean;
  /** the hosts it asked for and was refused, in the order it asked; capped */
  readonly blockedHosts: readonly string[];
  readonly scroll: HtmlScroll;
}

/** Part of the page, or all of it, as rows of BGRX pixels. */
export interface HtmlPicture {
  /** the whole picture's size, in device pixels */
  readonly width: number;
  readonly height: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly pixels: Uint8Array;
}

export type HtmlPreviewEvent =
  | { readonly kind: 'state'; readonly state: HtmlPreviewState }
  | { readonly kind: 'picture'; readonly picture: HtmlPicture }
  /** a CSS cursor name, from `HTML_CURSORS` */
  | { readonly kind: 'cursor'; readonly cursor: string }
  /** the address under the pointer, or '' */
  | { readonly kind: 'link'; readonly url: string };

export interface HtmlPreviewMessage {
  readonly id: string;
  readonly event: HtmlPreviewEvent;
}

/** What the reader did, in the page's CSS pixels. Everything else stays with the app. */
export type HtmlInput =
  | { readonly type: 'move' | 'down' | 'up' | 'leave'; readonly x: number; readonly y: number; readonly clicks?: number; readonly held?: boolean; readonly shift?: boolean }
  | { readonly type: 'wheel'; readonly x: number; readonly y: number; readonly dx: number; readonly dy: number }
  /** a DOM `key` value: one character, or a name in `HTML_KEYS` */
  | { readonly type: 'key'; readonly key: string; readonly shift?: boolean }
  | { readonly type: 'select-all' }
  | { readonly type: 'focus'; readonly on: boolean };

/** The named keys a page is given, and Electron's word for each. Tab is not here: it leaves the page. */
export const HTML_KEYS: Readonly<Record<string, string>> = {
  Enter: 'Return',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Escape: 'Escape',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
};

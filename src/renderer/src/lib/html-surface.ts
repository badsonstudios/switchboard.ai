// A web page's picture, and the reader's hands on it (issue 2090, DESIGN §5.37).
//
// The page is drawn in a window of its own, in main, and only its picture is here:
// a canvas. So nothing in the page can reach this window, cover it, or take its
// keyboard, and menus and dialogs sit over it like over anything else.
import { HTML_KEYS, type HtmlInput, type HtmlPicture } from '../../../shared/html-preview';

/** The bytes go to the browser as they are: BGRX is what Chromium draws in, and it does the turning. */
export function drawPicture(canvas: HTMLCanvasElement, picture: HtmlPicture): void {
  // only when it differs: setting either one empties the canvas
  if (canvas.width !== picture.width || canvas.height !== picture.height) {
    canvas.width = picture.width;
    canvas.height = picture.height;
  }
  const frame = new VideoFrame(picture.pixels, {
    format: 'BGRX',
    codedWidth: picture.w,
    codedHeight: picture.h,
    timestamp: 0,
  });
  try {
    canvas.getContext('2d', { alpha: false })?.drawImage(frame, picture.x, picture.y);
  } finally {
    frame.close();
  }
}

type KeyLike = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'getModifierState'>;

/**
 * What a key means for the page, or null when it stays with the app.
 *
 * Only typing, moving about, Ctrl+A and Ctrl+C are the page's. Every other chord
 * is the app's, so its shortcuts work with the page focused; and so is Tab, or a
 * keyboard user could never get out.
 */
export function keyForPage(e: KeyLike): HtmlInput | 'copy' | null {
  const letter = [...e.key].length === 1;
  // AltGr is Ctrl+Alt to Windows, and is how half of Europe types @
  const typing = letter && e.getModifierState('AltGraph');
  if ((e.ctrlKey || e.metaKey || e.altKey) && !typing) {
    if (e.altKey || e.shiftKey) return null;
    if (e.key.toLowerCase() === 'a') return { type: 'select-all' };
    if (e.key.toLowerCase() === 'c') return 'copy';
    return null;
  }
  return letter || Object.hasOwn(HTML_KEYS, e.key) ? { type: 'key', key: e.key, shift: e.shiftKey } : null;
}

/** Wheels come in pixels, lines or pages. */
export function wheelForPage(
  e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'shiftKey'>,
  at: { x: number; y: number },
  height: number
): HtmlInput {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1;
  // Chromium has already turned Shift+wheel sideways where the system does not
  return { type: 'wheel', ...at, dx: e.deltaX * unit, dy: e.deltaY * unit };
}

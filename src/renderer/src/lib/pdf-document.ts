// The one module that talks to pdf.js (issue 2088, DESIGN §5.37).
//
// ⚠️ THE FILE IS UNTRUSTED: an agent or a cloned repository wrote it. What keeps
// it inert is mostly what is NOT here:
//   • no scripts. pdf.js runs a document's JavaScript only through a separate
//     sandbox bundle, which we neither import nor ship; it has no evaluator of
//     its own (`src/build/pdf-assets.test.ts` holds that across upgrades), and
//     the page's content policy has no 'unsafe-eval' either.
//   • no links, forms or attachments. Those are DOM layers a viewer adds; this
//     one draws the page and lays its text over it.
//   • no network. It is handed bytes, not an address, and everything it fetches
//     (character maps, fonts, decoders) is ours, from our own origin.
//   • no parsing on the thread the app draws with: a worker per document,
//     killed on close, however busy it is.
//
// EVERYTHING IS DRAWN IN THE MAIN DOCUMENT, on a canvas that is never attached,
// and copied to the one on screen. pdf.js registers a PDF's own fonts on the
// document it was started in; a canvas in a popped-out window would not find
// them there.
import * as pdfjs from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';
import type { TextContent, TextItem } from 'pdfjs-dist/types/src/display/api';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

/** Why a PDF is not shown; each has its own words on the card. */
export type PdfProblem = 'damaged' | 'password' | 'too-slow';

export class PdfError extends Error {
  constructor(readonly problem: PdfProblem) {
    super(problem);
  }
}

/** How long a file may take to open before we give up on it. */
export const PDF_OPEN_MS = 30_000;
/** How long one page may take to draw before we say it cannot be. */
const PAINT_MS = 30_000;
/** How long a worker gets to tidy up before it is killed. */
const CLOSE_MS = 2_000;
/** The most pixels one page is drawn with: 4096 x 4096, 64 MB. */
export const MAX_PAGE_PIXELS = 4096 * 4096;
/** The most pixels one picture INSIDE a PDF may have; pdf.js skips a larger one. */
const MAX_EMBEDDED_PIXELS = 64_000_000;

export interface PdfPageSize {
  /** in points, 72 to the inch, as the page stands once rotated */
  readonly width: number;
  readonly height: number;
  /** how many points one of the page's own units is: 1, but for very large sheets */
  readonly unit: number;
}

export interface PdfPageText {
  /** the page as one string; `starts[i]` is where item i begins in it */
  readonly text: string;
  readonly starts: readonly number[];
  readonly content: TextContent;
}

export interface PdfTextLayer {
  readonly element: HTMLElement;
  /** one element per text item, in order */
  readonly spans: readonly HTMLElement[];
}

export interface OpenPdf {
  readonly pages: number;
  size(page: number): Promise<PdfPageSize>;
  /** Draw a page at `scale`; the caller owns the canvas it answers. */
  paint(page: number, scale: number, ratio: number, signal: AbortSignal): Promise<HTMLCanvasElement>;
  text(page: number): Promise<PdfPageText>;
  textLayer(page: number, scale: number): Promise<PdfTextLayer>;
  /** Stop everything and give the memory back. */
  close(): void;
}

/**
 * How many device pixels to draw per CSS pixel: the screen's own number, or
 * less when the page is so large that the canvas would pass `MAX_PAGE_PIXELS`.
 */
export function drawRatio(width: number, height: number, screen: number): number {
  const area = width * height;
  return area > 0 ? Math.min(screen, Math.sqrt(MAX_PAGE_PIXELS / area)) : screen;
}

/** A page's items as one string. A line break is a space, so a phrase can cross it. */
export function joinItems(items: readonly { str: string; hasEOL?: boolean }[]): { text: string; starts: number[] } {
  const starts: number[] = [];
  const parts: string[] = [];
  let at = 0;
  for (const item of items) {
    starts.push(at);
    const part = item.hasEOL ? `${item.str} ` : item.str;
    parts.push(part);
    at += part.length;
  }
  return { text: parts.join(''), starts };
}

/** Free a canvas now, not when it is collected. */
export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

const assets = (dir: string): string => new URL(`pdfjs/${dir}/`, document.baseURI).href;

function problemOf(err: unknown): PdfError {
  if (err instanceof PdfError) return err;
  return new PdfError(err instanceof pdfjs.PasswordException ? 'password' : 'damaged');
}

/** Open a PDF. `bytes` is handed over and must not be used again. */
export async function openPdf(bytes: Uint8Array, signal?: AbortSignal): Promise<OpenPdf> {
  const port = new Worker(workerUrl, { type: 'module' });
  // (its published types say a port can only be null)
  const worker = new pdfjs.PDFWorker({ port: port as unknown as null, verbosity: pdfjs.VerbosityLevel.ERRORS });
  const task = pdfjs.getDocument({
    data: bytes,
    worker,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
    cMapUrl: assets('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: assets('standard_fonts'),
    // the policy allows no WebAssembly; the folder holds the script versions
    wasmUrl: assets('wasm'),
    useWasm: false,
    // the fonts we ship, never whichever one this machine happens to have
    useSystemFonts: false,
    enableXfa: false,
    maxImageSize: MAX_EMBEDDED_PIXELS,
    canvasMaxAreaInBytes: MAX_PAGE_PIXELS * 4,
    disableWorkerRendering: true,
  });
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    // pdf.js gives back its fonts and pages once the worker has said goodbye,
    // and a worker stuck in a hostile file never will: so ask, and do not wait
    // long for the answer
    const end = (): void => {
      clearTimeout(giveUp);
      port.terminate();
      worker.destroy();
      for (const face of [...document.fonts]) {
        if (face.family.replaceAll('"', '').startsWith(`g_${task.docId}_`)) document.fonts.delete(face);
      }
    };
    const giveUp = setTimeout(end, CLOSE_MS);
    task.destroy().then(end, end);
  };

  let doc: pdfjs.PDFDocumentProxy;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    doc = await Promise.race([
      task.promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new PdfError('too-slow')), PDF_OPEN_MS);
        port.addEventListener('error', () => reject(new PdfError('damaged')));
        signal?.addEventListener('abort', () => reject(new PdfError('damaged')));
        if (signal?.aborted) reject(new PdfError('damaged'));
      }),
    ]);
  } catch (err) {
    close();
    throw problemOf(err);
  } finally {
    clearTimeout(timer);
  }

  const text = async (n: number): Promise<PdfPageText> => {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    // marked-content entries are only there when asked for
    return { ...joinItems(content.items as TextItem[]), content };
  };

  return {
    pages: doc.numPages,
    size: async (n) => {
      const page = await doc.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      return { width, height, unit: page.userUnit };
    },
    paint: async (n, scale, ratio, stop) => {
      const page = await doc.getPage(n);
      stop.throwIfAborted();
      return paintPage(page, scale * ratio, stop);
    },
    text,
    textLayer: async (n, scale) => {
      const { content } = await text(n);
      const page = await doc.getPage(n);
      const element = document.createElement('div');
      element.className = 'pdf-text';
      const layer = new pdfjs.TextLayer({
        textContentSource: content,
        container: element,
        viewport: page.getViewport({ scale }),
      });
      await layer.render();
      return { element, spans: layer.textDivs };
    },
    close,
  };
}

async function paintPage(page: PDFPageProxy, scale: number, signal: AbortSignal): Promise<HTMLCanvasElement> {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  // 'print' for its scheduling: the 'display' intent waits for an animation
  // frame of the MAIN window, which has none while it is minimised or covered,
  // and then a page turned in a popped-out panel would never draw. It draws the
  // page as it would print.
  const task = page.render({ canvas, viewport, intent: 'print' });
  // ...and let the app breathe between slices, which that intent does not do
  task.onContinue = (next: () => void) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      next();
    };
    port2.postMessage(null);
  };
  const stop = (): void => task.cancel();
  const tooSlow = setTimeout(stop, PAINT_MS);
  signal.addEventListener('abort', stop);
  try {
    await task.promise;
    signal.throwIfAborted();
    return canvas;
  } catch (err) {
    releaseCanvas(canvas);
    throw err;
  } finally {
    clearTimeout(tooSlow);
    signal.removeEventListener('abort', stop);
    page.cleanup();
  }
}

// @vitest-environment jsdom
// The page view's own behaviour, over a stand-in for pdf.js. The real one is
// `e2e/file-formats.spec.ts`'s: jsdom has no canvas, no worker and no layout.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_PDF_BYTES, type PdfReadResult } from '../../../shared/pdf';
import type { EditorStatusItem, EditorViewContext, EditorViewFind } from '../extensibility/contributions';
import { initI18nForTests } from '../i18n/test-i18n';
import type { OpenPdf } from '../lib/pdf-document';

const { openPdf } = vi.hoisted(() => ({ openPdf: vi.fn() }));
vi.mock('../lib/pdf-document', () => ({
  openPdf,
  drawRatio: (_w: number, _h: number, screen: number) => screen,
  releaseCanvas: () => {},
  PdfError: class extends Error {
    constructor(readonly problem: string) {
      super(problem);
    }
  },
}));
import { PdfError } from '../lib/pdf-document';
import { requestDocumentFocus } from '../lib/document-reveal';
import { PdfView } from './PdfView';

let host: HTMLDivElement;
let root: Root;
let status: readonly EditorStatusItem[];
let find: EditorViewFind | null;
let read: (p: string) => PdfReadResult;
let reads: string[];

function fakePdf(...texts: string[]): OpenPdf & { closed: boolean } {
  return {
    pages: texts.length,
    closed: false,
    size: async () => ({ width: 600, height: 800, unit: 1 }),
    paint: async () => document.createElement('canvas'),
    text: async (n) => ({ text: texts[n - 1], starts: [0], content: { items: [], styles: {}, lang: null } }),
    textLayer: async (n) => {
      const element = document.createElement('div');
      const span = element.appendChild(document.createElement('span'));
      span.textContent = texts[n - 1];
      return { element, spans: [span] };
    },
    close() {
      this.closed = true;
    },
  };
}
const context = (extra: Partial<EditorViewContext> = {}): EditorViewContext => ({
  path: '/p/spec.pdf',
  version: 1,
  moved: 0,
  text: '',
  unsaved: false,
  truncated: false,
  unfinished: false,
  showSource: () => {},
  beside: false,
  memory: {},
  size: 4096,
  openExternally: () => {},
  revealInFolder: () => {},
  setStatus: (items) => void (status = items),
  setFind: (f) => void (find = f),
  openFind: () => {},
  ...extra,
});
async function show(extra: Partial<EditorViewContext> = {}): Promise<void> {
  await act(async () => root.render(<PdfView ctx={context(extra)} />));
  await act(async () => {});
}
const q = <T extends HTMLElement>(id: string): T => host.querySelector<T>(`[data-testid="${id}"]`)!;
const button = (name: string): HTMLButtonElement =>
  [...host.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name)!;
const press = (name: string): Promise<void> => act(async () => button(name).click());
const pageNumber = (): string => q<HTMLInputElement>('pdf-page').value;
const reason = (): string | null => q('doc-card-reason')?.textContent;

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
  status = [];
  find = null;
  reads = [];
  read = () => ({ ok: true, bytes: new Uint8Array(4) });
  (window as unknown as { switchboard: unknown }).switchboard = {
    files: {
      readPdf: async (p: string) => {
        reads.push(p);
        return read(p);
      },
    },
  };
  openPdf.mockReset();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('PdfView (issue 2088)', () => {
  it('opens on page 1 and turns pages, stopping at both ends', async () => {
    openPdf.mockResolvedValue(fakePdf('a', 'b', 'c'));
    await show();
    expect(reads).toEqual(['/p/spec.pdf']);
    expect(q('pdf-pages').textContent).toBe('/ 3');
    expect(pageNumber()).toBe('1');
    expect(button('Previous page').disabled).toBe(true);
    await press('Next page');
    await press('Next page');
    expect(pageNumber()).toBe('3');
    expect(button('Next page').disabled).toBe(true);
    expect(status.map((s) => s.text)).toEqual(['Page 3 of 3', '4.0 KB']);
  });

  it('goes to a typed page, inside the document, and ignores what is not a number', async () => {
    openPdf.mockResolvedValue(fakePdf('a', 'b', 'c'));
    await show();
    const type = async (value: string): Promise<void> => {
      const box = q<HTMLInputElement>('pdf-page');
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, value);
        box.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => void box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    };
    await type('2');
    expect(pageNumber()).toBe('2');
    await type('99');
    expect(pageNumber()).toBe('3');
    await type('x');
    expect(pageNumber()).toBe('3');
  });

  it('zooms from what is on screen, and fits again', async () => {
    openPdf.mockResolvedValue(fakePdf('a'));
    await show();
    await act(async () => q('pdf-zoom').click());
    expect(q('pdf-zoom').textContent).toBe('100%');
    await press('Zoom in');
    expect(q('pdf-zoom').textContent).toBe('125%');
    await press('Zoom out');
    expect(q('pdf-zoom').textContent).toBe('100%');
    expect(button('Fit width').getAttribute('aria-pressed')).toBe('false');
    await press('Fit width');
    expect(button('Fit width').getAttribute('aria-pressed')).toBe('true');
  });

  it('finds on every page and goes to the one a match is on', async () => {
    openPdf.mockResolvedValue(fakePdf('nothing', 'nothing', 'the needle'));
    await show();
    let answer: Awaited<ReturnType<EditorViewFind['search']>> | undefined;
    await act(async () => void (answer = await find!.search({ term: 'needle' })));
    expect(answer?.matches).toHaveLength(1);
    expect(pageNumber()).toBe('1');
    await act(async () => void expect(find!.reveal(0)).toBe(true));
    expect(pageNumber()).toBe('3');
    expect(find!.reveal(7)).toBe(false);
  });

  it('stops the worker when it closes', async () => {
    const pdf = fakePdf('a');
    openPdf.mockResolvedValue(pdf);
    await show();
    expect(pdf.closed).toBe(false);
    await act(async () => root.render(<></>));
    expect(pdf.closed).toBe(true);
    expect(find).toBeNull();
    expect(status).toEqual([]);
  });

  it('closes one that finished opening after the panel had gone', async () => {
    const pdf = fakePdf('a');
    let arrive!: (p: OpenPdf) => void;
    openPdf.mockReturnValue(new Promise<OpenPdf>((resolve) => (arrive = resolve)));
    await show();
    await act(async () => root.render(<></>));
    await act(async () => arrive(pdf));
    expect(pdf.closed).toBe(true);
  });

  it('opens the file again when it changed, staying on the page, and closes the old one', async () => {
    const before = fakePdf('a', 'b', 'c');
    openPdf.mockResolvedValueOnce(before).mockResolvedValueOnce(fakePdf('a', 'b'));
    await show();
    await press('Next page');
    await press('Next page');
    await show({ version: 2 });
    expect(before.closed).toBe(true);
    // the third page is gone, so the last there is
    expect(pageNumber()).toBe('2');
  });

  it('lets go of a search when the file changes under it, and answers for the new one', async () => {
    const before = fakePdf('a', 'b');
    before.text = () => new Promise(() => {}); // what pdf.js does once it is closed
    openPdf.mockResolvedValueOnce(before).mockResolvedValueOnce(fakePdf('a', 'new'));
    await show();
    const first = find!;
    const running = first.search({ term: 'new' });
    await show({ version: 2 });
    expect((await running).truncated).toBe(true);
    expect(find).not.toBe(first);
    expect((await find!.search({ term: 'new' })).matches).toHaveLength(1);
  });

  it('takes the keyboard when the file was asked for by name', async () => {
    openPdf.mockResolvedValue(fakePdf('a'));
    requestDocumentFocus('/p/spec.pdf');
    await show();
    expect(document.activeElement).toBe(q('pdf-scroll'));
  });

  it('lays the text out in the page’s own unit', async () => {
    openPdf.mockResolvedValue({ ...fakePdf('a'), size: async () => ({ width: 600, height: 800, unit: 2 }) });
    await show();
    await act(async () => q('pdf-zoom').click());
    // 100% is 96 to the 72
    expect(Number(q('pdf-page-box').style.getPropertyValue('--total-scale-factor'))).toBeCloseTo((96 / 72) * 2);
  });

  it('never reads a file over the limit', async () => {
    await show({ size: MAX_PDF_BYTES + 1 });
    expect(reads).toEqual([]);
    expect(reason()).toContain('50 MB');
  });

  it.each([
    ['password', 'password'],
    ['too-slow', 'too long'],
    ['damaged', "couldn't be read"],
  ] as const)('says why when pdf.js answers %s', async (problem, words) => {
    openPdf.mockRejectedValue(new PdfError(problem));
    await show();
    expect(reason()).toContain(words);
  });

  it.each([
    ['not-a-pdf', "couldn't be read"],
    ['not-found', "isn't there any more"],
    ['out-of-scope', "inside a session's folder"],
  ] as const)('says why when main refuses with %s', async (why, words) => {
    read = () => ({ ok: false, reason: why });
    await show();
    expect(reason()).toContain(words);
    expect(openPdf).not.toHaveBeenCalled();
  });
});

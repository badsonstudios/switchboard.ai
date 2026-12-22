// A PDF in an editor panel (issue 2088, DESIGN §5.37): one page at a time, with
// zoom and find. Read-only. `lib/pdf-document.ts` is the half that talks to
// pdf.js, and says what keeps an untrusted file inert.
//
// ONE PAGE, not a scroll of all of them: the memory a document costs is then one
// page's, whatever its length.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { answered } from '../../../shared/ipc/refusal';
import { MAX_PDF_BYTES, type PdfReadRefusal, type PdfReadResult } from '../../../shared/pdf';
import type { EditorViewContext, EditorViewFind } from '../extensibility/contributions';
import { formatBytes } from '../lib/format-bytes';
import {
  PdfError,
  drawRatio,
  openPdf,
  releaseCanvas,
  type OpenPdf,
  type PdfPageSize,
  type PdfProblem,
} from '../lib/pdf-document';
import { itemsOf, searchPdf, type PdfHit } from '../lib/pdf-find';
import { useViewPane } from '../lib/use-view-pane';
import { FileCard } from './FileCard';

/** A PDF point is 1/72 inch and a CSS pixel 1/96, so this is "100%". */
const ACTUAL_SIZE = 96 / 72;
const ZOOM_STEP = 1.25;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;
/** the page's margin inside the scrolling box, both sides; `.pdf-scroll` in tokens.css */
const PAGE_MARGIN = 24;
/** No side of a page is laid out longer than this, whatever the file claims. */
const MAX_SIDE = 16_000;
/** How long a pane being resized has to rest before the page is drawn again. */
const REST_MS = 120;

type Problem = PdfProblem | PdfReadRefusal;

interface FilesBridge {
  readPdf?(path: string): Promise<PdfReadResult>;
}
const files = (): FilesBridge | undefined =>
  (window as unknown as { switchboard?: { files?: FilesBridge } }).switchboard?.files;

/** Read and open the file. Throws nothing: every failure is one the card can say. */
async function load(path: string, signal: AbortSignal): Promise<OpenPdf | Problem> {
  try {
    const read = answered(await files()?.readPdf?.(path));
    if (!read) return 'unreadable';
    if (!read.ok) return read.reason;
    signal.throwIfAborted();
    return await openPdf(read.bytes, signal);
  } catch (err) {
    return err instanceof PdfError ? err.problem : 'unreadable';
  }
}

/** One page's text over its picture. */
interface Layer {
  readonly pdf: OpenPdf;
  readonly page: number;
  readonly spans: readonly HTMLElement[];
  readonly starts: readonly number[];
}

/** A match's boxes, in percent of the page, so a zoom moves nothing. */
interface Mark {
  readonly hit: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

function marksOf(layer: Layer, hits: readonly PdfHit[], page: HTMLElement): Mark[] {
  const box = page.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return [];
  const lengths = layer.spans.map((s) => s.textContent?.length ?? 0);
  const marks: Mark[] = [];
  hits.forEach((hit, index) => {
    if (hit.page !== layer.page) return;
    for (const part of itemsOf(hit, layer.starts, lengths)) {
      const text = layer.spans[part.item].firstChild;
      if (!text) continue;
      const range = page.ownerDocument.createRange();
      range.setStart(text, part.from);
      range.setEnd(text, part.to);
      const r = range.getBoundingClientRect();
      marks.push({
        hit: index,
        left: ((r.left - box.left) / box.width) * 100,
        top: ((r.top - box.top) / box.height) * 100,
        width: (r.width / box.width) * 100,
        height: (r.height / box.height) * 100,
      });
    }
  });
  return marks;
}

export function PdfView(props: { ctx: EditorViewContext }): React.JSX.Element {
  const { t } = useTranslation();
  const { ctx } = props;
  const { path, size, version, setStatus, setFind } = ctx;

  const [pdf, setPdf] = React.useState<OpenPdf | null>(null);
  const [problem, setProblem] = React.useState<Problem | null>(null);
  const [wanted, setWanted] = React.useState(1);
  // the file can come back shorter than it was
  const page = pdf ? Math.min(wanted, pdf.pages) : wanted;
  const [zoom, setZoom] = React.useState<'fit' | number>('fit');

  const scroller = React.useRef<HTMLDivElement | null>(null);
  const pageBox = React.useRef<HTMLDivElement | null>(null);
  const canvas = React.useRef<HTMLCanvasElement | null>(null);
  const textHost = React.useRef<HTMLDivElement | null>(null);
  const { pane, onScroll, toTop } = useViewPane(scroller, path, ctx.moved, problem === null);

  // --- the file ------------------------------------------------------------
  React.useEffect(() => {
    if (size > MAX_PDF_BYTES) {
      setProblem('too-large');
      setPdf(null);
      return;
    }
    const stop = new AbortController();
    void load(path, stop.signal).then((opened) => {
      if (stop.signal.aborted) {
        if (typeof opened !== 'string') opened.close();
        return;
      }
      if (typeof opened === 'string') {
        setProblem(opened);
        setPdf(null);
      } else {
        setProblem(null);
        setPdf(opened);
      }
    });
    return () => stop.abort();
  }, [path, size, version]);
  // the last one is closed once its successor is here, and on the way out
  React.useEffect(() => {
    return () => pdf?.close();
  }, [pdf]);
  const holdCanvas = React.useCallback((el: HTMLCanvasElement | null) => {
    canvas.current = el;
    return () => {
      canvas.current = null;
      releaseCanvas(el);
    };
  }, []);

  React.useEffect(() => {
    if (!pdf) return;
    setStatus([
      // here too: in a narrow pane the find bar lies over the page number
      { id: 'page', text: t('document.pdf.pageOf', { page, pages: pdf.pages }) },
      { id: 'size', text: formatBytes(size) },
    ]);
    return () => setStatus([]);
  }, [pdf, page, size, setStatus, t]);

  // --- the page ------------------------------------------------------------
  const [sized, setSized] = React.useState<{ pdf: OpenPdf; page: number; points: PdfPageSize } | null>(null);
  /** the page this could not draw, if it is the one on screen */
  const [failed, setFailed] = React.useState<{ pdf: OpenPdf; page: number } | null>(null);
  const [drawn, setDrawn] = React.useState<{ pdf: OpenPdf; page: number } | null>(null);

  React.useEffect(() => {
    if (!pdf) return;
    let live = true;
    pdf.size(page).then(
      (points) => {
        if (live) setSized({ pdf, page, points });
      },
      () => {
        if (live) setFailed({ pdf, page });
      }
    );
    return () => {
      live = false;
    };
  }, [pdf, page]);

  const points = sized?.points;
  const ready = !!pdf && sized?.pdf === pdf && sized.page === page;
  let scale = ACTUAL_SIZE;
  if (points && points.width > 0 && points.height > 0) {
    const fitted = Math.max(1, pane.width - PAGE_MARGIN) / points.width;
    scale = Math.min(zoom === 'fit' ? fitted : zoom * ACTUAL_SIZE, MAX_SIDE / Math.max(points.width, points.height));
  }

  const lastDrawn = React.useRef(drawn);
  lastDrawn.current = drawn;
  React.useEffect(() => {
    if (!ready || !pdf || !points || pane.width === 0) return;
    const stop = new AbortController();
    const draw = async (): Promise<void> => {
      try {
        const ratio = drawRatio(points.width * scale, points.height * scale, pane.ratio);
        const made = await pdf.paint(page, scale, ratio, stop.signal);
        const to = canvas.current;
        if (to && !stop.signal.aborted) {
          to.width = made.width;
          to.height = made.height;
          to.getContext('2d', { alpha: false })?.drawImage(made, 0, 0);
          setFailed(null);
          setDrawn({ pdf, page });
        }
        releaseCanvas(made);
      } catch {
        if (!stop.signal.aborted) setFailed({ pdf, page });
      }
    };
    // a page already on screen is only being resized, and can wait for the end
    const same = lastDrawn.current?.pdf === pdf && lastDrawn.current.page === page;
    const timer = setTimeout(() => void draw(), same ? REST_MS : 0);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [ready, pdf, page, points, scale, pane.width, pane.ratio]);

  // The text, to select and to find in. Laid out once a page: it scales with
  // the page's own size. A page whose text cannot be read is still a page.
  const [layer, setLayer] = React.useState<Layer | null>(null);
  React.useEffect(() => {
    if (!ready || !pdf) return;
    let live = true;
    const host = textHost.current;
    void Promise.all([pdf.textLayer(page, ACTUAL_SIZE), pdf.text(page)]).then(
      ([made, { starts }]) => {
        if (!live || !host) return;
        host.replaceChildren(made.element);
        setLayer({ pdf, page, spans: made.spans, starts });
      },
      () => undefined
    );
    return () => {
      live = false;
      host?.replaceChildren();
      setLayer(null);
    };
  }, [ready, pdf, page]);

  // --- find ----------------------------------------------------------------
  const [found, setFound] = React.useState<{ hits: readonly PdfHit[]; current: number } | null>(null);
  /** a jump the reader asked for that has not been scrolled to yet */
  const jump = React.useRef(false);
  const find = React.useMemo((): EditorViewFind | null => {
    if (!pdf) return null;
    let running: AbortController | undefined;
    let hits: readonly PdfHit[] = [];
    return {
      search: async (query) => {
        running?.abort();
        const mine = (running = new AbortController());
        const answer = await searchPdf(pdf, query, mine.signal);
        if (mine.signal.aborted) return answer;
        hits = answer.hits;
        setFound({ hits, current: -1 });
        return answer;
      },
      reveal: (index) => {
        const hit = hits[index];
        if (!hit) return false;
        jump.current = true;
        setFound({ hits, current: index });
        setWanted(hit.page);
        return true;
      },
      clear: () => {
        running?.abort();
        hits = [];
        setFound(null);
      },
    };
  }, [pdf]);
  React.useEffect(() => {
    if (!find) return;
    setFind(find);
    return () => {
      setFind(null);
      find.clear();
    };
  }, [find, setFind]);

  const [marks, setMarks] = React.useState<readonly Mark[]>([]);
  React.useLayoutEffect(() => {
    const box = pageBox.current;
    setMarks(found && layer && box && layer.page === page ? marksOf(layer, found.hits, box) : []);
    // measured again when a hidden pane comes back: it had no boxes to measure
  }, [found, layer, page, pane.width]);
  React.useEffect(() => {
    if (!jump.current) return;
    const at = pageBox.current?.querySelector('[data-current="true"]');
    if (!at) return;
    jump.current = false;
    at.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  }, [marks, found]);

  // --- controls ------------------------------------------------------------
  const pages = pdf?.pages ?? 0;
  const goTo = (next: number): void => {
    const to = Math.min(Math.max(1, next), Math.max(1, pages));
    if (to === page) return;
    setWanted(to);
    toTop();
  };
  const [typed, setTyped] = React.useState<string | null>(null);
  const commitTyped = (): void => {
    const n = Number.parseInt(typed ?? '', 10);
    setTyped(null);
    if (Number.isFinite(n)) goTo(n);
  };
  const percent = Math.round((scale / ACTUAL_SIZE) * 100);
  const zoomBy = (factor: number): void =>
    setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (scale / ACTUAL_SIZE) * factor)));

  /** Page Up and Page Down turn the page at its ends, the arrows when nothing scrolls sideways. */
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const el = e.currentTarget;
    const sideways = el.scrollWidth > el.clientWidth + 1;
    const step =
      e.key === 'PageDown' && el.scrollTop + el.clientHeight >= el.scrollHeight - 2
        ? 1
        : e.key === 'PageUp' && el.scrollTop <= 1
          ? -1
          : e.key === 'ArrowRight' && !sideways
            ? 1
            : e.key === 'ArrowLeft' && !sideways
              ? -1
              : 0;
    if (step === 0) return;
    e.preventDefault();
    goTo(page + step);
  };

  if (problem) {
    const reason =
      problem === 'too-large'
        ? t('document.card.reason.pdfTooLarge', { max: formatBytes(MAX_PDF_BYTES) })
        : problem === 'password'
          ? t('document.card.reason.pdfPassword')
          : problem === 'too-slow'
            ? t('document.card.reason.pdfTooSlow')
            : problem === 'damaged' || problem === 'not-a-pdf'
              ? t('document.card.reason.pdfDamaged')
              : t(`document.refusal.${problem}`);
    return <FileCard ctx={ctx} reason={reason} />;
  }

  const isDrawn = !!pdf && drawn?.pdf === pdf && drawn.page === page;
  const cannotDraw = !!pdf && failed?.pdf === pdf && failed.page === page;
  return (
    <div className="rich-view" data-testid="pdf-view">
      <div className="rich-tools" role="group" aria-label={t('document.pdf.toolsLabel')}>
        <button
          type="button"
          className="doc-btn"
          disabled={!pdf || page <= 1}
          title={t('document.pdf.previous')}
          aria-label={t('document.pdf.previous')}
          onClick={() => goTo(page - 1)}
        >
          {t('document.icon.back')}
        </button>
        <span className="pdf-pages">
          <input
            className="pdf-page-number"
            inputMode="numeric"
            aria-label={t('document.pdf.pageLabel', { pages })}
            data-testid="pdf-page"
            disabled={!pdf}
            value={typed ?? String(page)}
            onChange={(e) => setTyped(e.target.value)}
            onBlur={commitTyped}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitTyped();
              if (e.key === 'Escape') setTyped(null);
            }}
          />
          <span data-testid="pdf-pages">{t('document.pdf.ofPages', { pages })}</span>
        </span>
        <button
          type="button"
          className="doc-btn"
          disabled={!pdf || page >= pages}
          title={t('document.pdf.next')}
          aria-label={t('document.pdf.next')}
          onClick={() => goTo(page + 1)}
        >
          {t('document.icon.forward')}
        </button>
        <span className="rich-tools-gap" />
        <button
          type="button"
          className="doc-btn"
          disabled={!pdf || percent <= MIN_ZOOM * 100}
          title={t('document.pdf.zoomOut')}
          aria-label={t('document.pdf.zoomOut')}
          onClick={() => zoomBy(1 / ZOOM_STEP)}
        >
          {t('document.pdf.zoomOutIcon')}
        </button>
        <button
          type="button"
          className="doc-btn pdf-zoom"
          disabled={!pdf}
          title={t('document.pdf.actualSize')}
          data-testid="pdf-zoom"
          onClick={() => setZoom(1)}
        >
          {t('document.pdf.percent', { percent })}
        </button>
        <button
          type="button"
          className="doc-btn"
          disabled={!pdf || percent >= MAX_ZOOM * 100}
          title={t('document.pdf.zoomIn')}
          aria-label={t('document.pdf.zoomIn')}
          onClick={() => zoomBy(ZOOM_STEP)}
        >
          {t('document.pdf.zoomInIcon')}
        </button>
        <button
          type="button"
          className="doc-btn"
          disabled={!pdf}
          aria-pressed={zoom === 'fit'}
          onClick={() => setZoom('fit')}
        >
          {t('document.pdf.fitWidth')}
        </button>
        <button type="button" className="doc-btn" disabled={!pdf} onClick={ctx.openFind}>
          {t('document.pdf.find')}
        </button>
      </div>
      <div
        ref={scroller}
        className="pdf-scroll"
        data-testid="pdf-scroll"
        tabIndex={0}
        role="group"
        aria-label={t('document.pdf.pageOf', { page, pages })}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
      >
        {!pdf || cannotDraw ? (
          <div className="doc-body-message" role="status">
            {t(cannotDraw ? 'document.pdf.pageFailed' : 'document.loading')}
          </div>
        ) : null}
        <div
          ref={pageBox}
          className="pdf-page"
          data-testid="pdf-page-box"
          data-page={isDrawn ? page : undefined}
          aria-busy={!isDrawn}
          hidden={!pdf || !points || cannotDraw}
          style={
            {
              inlineSize: (points?.width ?? 0) * scale,
              blockSize: (points?.height ?? 0) * scale,
              // pdf.js lays the text out in the page's own unit, which need not be a point
              '--total-scale-factor': scale * (points?.unit ?? 1),
            } as React.CSSProperties
          }
        >
          <canvas ref={holdCanvas} />
          {marks.map((m, i) => (
            <div
              key={i}
              className="pdf-mark"
              data-testid="pdf-mark"
              data-current={m.hit === found?.current}
              style={{ left: `${m.left}%`, top: `${m.top}%`, width: `${m.width}%`, height: `${m.height}%` }}
            />
          ))}
          <div ref={textHost} data-testid="pdf-text" />
        </div>
      </div>
    </div>
  );
}

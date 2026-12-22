// A web page in an editor panel (issue 2090, DESIGN §5.37).
//
// A PICTURE of the page, drawn by main in a boxed window with no network. This
// sends the reader's mouse and keys the other way, and says what the box refused.
// It shows the file on disk: unsaved text is never run.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type {
  HtmlInput,
  HtmlPreviewEvent,
  HtmlPreviewRequest,
  HtmlPreviewState,
  HtmlScroll,
  HtmlSurface,
} from '../../../shared/html-preview';
import type { EditorViewContext } from '../extensibility/contributions';
import { baseName } from '../lib/document-kind';
import { drawPicture, keyForPage, wheelForPage } from '../lib/html-surface';
import { useViewPane } from '../lib/use-view-pane';

interface Handle {
  resize(surface: HtmlSurface, visible: boolean): void;
  input(inputs: readonly HtmlInput[]): void;
  drawn(): void;
  reload(): void;
  copy(): void;
  setRemote(on: boolean): Promise<unknown>;
  close(): void;
}
interface HtmlBridge {
  open(request: HtmlPreviewRequest, onEvent: (event: HtmlPreviewEvent) => void): Handle;
}
const bridge = (): HtmlBridge | undefined =>
  (globalThis as { switchboard?: { htmlPreview?: HtmlBridge } }).switchboard?.htmlPreview;

/** Until main has said anything, and for good where there is no main to ask. */
const nothingYet = (): HtmlPreviewState => ({
  phase: bridge() ? 'loading' : 'stopped',
  ...(bridge() ? {} : { stop: 'unavailable' }),
  remote: false,
  remoteEnded: false,
  blockedHosts: [],
  scroll: { x: 0, y: 0 },
});

export function HtmlView(props: { ctx: EditorViewContext }): React.JSX.Element {
  const { t } = useTranslation();
  const { ctx } = props;
  const { path, memory, setStatus } = ctx;
  const stage = React.useRef<HTMLDivElement | null>(null);
  const canvas = React.useRef<HTMLCanvasElement | null>(null);
  const handle = React.useRef<Handle | null>(null);
  const [state, setState] = React.useState<HtmlPreviewState>(nothingYet);
  const [cursor, setCursor] = React.useState('default');
  const [link, setLink] = React.useState('');
  const [changed, setChanged] = React.useState(false);
  const { pane } = useViewPane(stage, path, ctx.moved, true);
  const visible = useOnScreen(stage, ctx.moved);
  const measured = pane.width > 0;

  // One preview for as long as the page is on show here. Its size when it opens
  // is a ref: a new size is sent, and does not start it again.
  const surface = React.useRef<HtmlSurface>(pane);
  surface.current = { width: pane.width, height: pane.height, ratio: pane.ratio };
  React.useEffect(() => {
    if (!measured) return;
    const opened = bridge()?.open(
      { path, surface: surface.current, scroll: memory.value as HtmlScroll | undefined },
      (event) => {
        switch (event.kind) {
          case 'picture':
            try {
              if (canvas.current) drawPicture(canvas.current, event.picture);
            } finally {
              // whatever became of it, or no other would ever come
              handle.current?.drawn();
            }
            break;
          case 'state':
            memory.value = event.state.scroll;
            setState(event.state);
            break;
          case 'cursor':
            setCursor(event.cursor);
            break;
          case 'link':
            setLink(event.url);
            break;
        }
      }
    );
    handle.current = opened ?? null;
    return () => {
      handle.current = null;
      opened?.close();
      setState(nothingYet());
      setLink('');
      setChanged(false);
    };
  }, [path, measured, memory]);

  // a drag of the panel's edge is a hundred sizes; the window is given the last
  React.useEffect(() => {
    if (!measured) return;
    const timer = setTimeout(() => handle.current?.resize(surface.current, visible), 60);
    return () => clearTimeout(timer);
  }, [pane, visible, measured]);

  React.useEffect(() => {
    setStatus(link ? [{ id: 'link', text: link }] : []);
    return () => setStatus([]);
  }, [link, setStatus]);

  // --- the reader's hands -----------------------------------------------------
  const waiting = React.useRef<HtmlInput[]>([]);
  const flush = React.useCallback((): void => {
    const queue = waiting.current;
    waiting.current = [];
    if (queue.length > 0) handle.current?.input(queue);
  }, []);
  const send = React.useCallback((input: HtmlInput): void => {
    const queue = waiting.current;
    const last = queue[queue.length - 1];
    // only where the pointer ended up matters, and only how far the wheel went
    if (input.type === 'move' && last?.type === 'move') queue[queue.length - 1] = input;
    else if (input.type === 'wheel' && last?.type === 'wheel') {
      queue[queue.length - 1] = { ...input, dx: last.dx + input.dx, dy: last.dy + input.dy };
    } else queue.push(input);
    if (!last) setTimeout(flush, 8);
  }, [flush]);
  const at = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const box = stage.current?.getBoundingClientRect();
    return { x: e.clientX - (box?.left ?? 0), y: e.clientY - (box?.top ?? 0) };
  };
  const clicks = React.useRef(1);

  // React's own wheel listener is passive, and the panel must not scroll as well
  React.useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      // Ctrl+wheel is the app's zoom
      if (e.ctrlKey) return;
      e.preventDefault();
      send(wheelForPage(e, at(e), el.clientHeight));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [send]);

  const allow = (on: boolean): void => {
    setChanged(false);
    void handle.current
      ?.setRemote(on)
      .then((said) => setChanged(on && said !== true))
      .catch(() => undefined);
  };
  const hosts = state.blockedHosts;
  const stopped = state.phase === 'stopped';

  return (
    <div className="rich-view" data-testid="html-view" data-phase={state.phase}>
      {ctx.unsaved ? (
        <div className="data-notice" role="status" data-testid="html-unsaved">
          {t('document.html.unsaved')}
        </div>
      ) : null}
      {state.remote ? (
        <div className="data-notice" data-testid="html-remote-on">
          <span role="status">{t('document.html.remoteOn')}</span>
          <button type="button" className="doc-btn" onClick={() => allow(false)}>
            {t('document.html.blockAgain')}
          </button>
        </div>
      ) : hosts.length > 0 || state.remoteEnded || changed ? (
        <div className="data-notice" data-testid="html-blocked">
          <span role="status">
            {state.remoteEnded || changed ? `${t('document.html.remoteEnded')} ` : ''}
            {hosts.length > 0
              ? t('document.html.blocked', { hosts: hosts.slice(0, 3).join(', '), more: Math.max(0, hosts.length - 3) })
              : t('document.html.blockedNone')}
          </span>
          <button
            type="button"
            className="doc-btn"
            title={t('document.html.allowTitle')}
            disabled={stopped}
            onClick={() => allow(true)}
          >
            {t('document.html.allow')}
          </button>
          <span className="html-allow-means">{t('document.html.allowMeans')}</span>
        </div>
      ) : null}
      {stopped ? (
        <div className="data-notice" data-testid="html-stopped">
          <span role="status">{t(`document.html.stopped.${state.stop ?? 'unavailable'}`)}</span>
          <button type="button" className="doc-btn" onClick={() => handle.current?.reload()}>
            {t('document.html.reload')}
          </button>
        </div>
      ) : null}
      <div
        ref={stage}
        className="html-stage"
        data-testid="html-stage"
        style={{ cursor }}
        tabIndex={0}
        // the keys go to what is in it, so a screen reader is not to take them
        role="application"
        aria-label={t('document.html.label', { name: baseName(path) })}
        aria-busy={state.phase === 'loading'}
        onFocus={() => send({ type: 'focus', on: true })}
        onBlur={() => send({ type: 'focus', on: false })}
        onPointerMove={(e) => send({ type: 'move', ...at(e), held: (e.buttons & 1) === 1, shift: e.shiftKey })}
        onPointerLeave={(e) => {
          send({ type: 'leave', ...at(e) });
          setLink('');
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          // a selection dragged past the edge goes on
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        // the pointer event does not count clicks, and a double click picks a word
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          clicks.current = Math.max(1, e.detail);
          send({ type: 'down', ...at(e), clicks: clicks.current, shift: e.shiftKey });
        }}
        onMouseUp={(e) => {
          if (e.button === 0) send({ type: 'up', ...at(e), clicks: clicks.current, shift: e.shiftKey });
        }}
        onKeyDown={(e) => {
          const meant = keyForPage(e.nativeEvent);
          if (meant === null) return;
          if (meant === 'copy') {
            // after what was pressed before it
            flush();
            handle.current?.copy();
          } else send(meant);
          // Escape also closes what the app has open over the page
          if (e.key !== 'Escape') {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <canvas
          ref={canvas}
          data-testid="html-page"
          data-stale={stopped}
          // one pixel of the picture is one of the screen's
          style={{ transform: `scale(${1 / pane.ratio})` }}
        />
        {state.phase === 'loading' ? (
          <div className="doc-body-message html-loading" role="status">
            {t('document.loading')}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Is the box on screen, rather than behind another tab? A page nobody sees is not drawn. */
function useOnScreen(box: React.RefObject<HTMLElement | null>, moved: unknown): boolean {
  const [shown, setShown] = React.useState(true);
  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    let observer: IntersectionObserver | undefined;
    const watch = (): void => {
      observer?.disconnect();
      // the window the box is in NOW: a covered main window does not call its own
      const Observer = el.ownerDocument.defaultView?.IntersectionObserver;
      observer = Observer
        ? new Observer((entries) => setShown(entries[entries.length - 1]?.isIntersecting !== false))
        : undefined;
      observer?.observe(el);
    };
    watch();
    // dockview's event can come before the DOM has moved
    const again = setTimeout(watch, 50);
    return () => {
      clearTimeout(again);
      observer?.disconnect();
    };
  }, [box, moved]);
  return shown;
}

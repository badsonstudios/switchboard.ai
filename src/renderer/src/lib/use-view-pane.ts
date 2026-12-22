// The scrolling box of a picture or a page (issue 2088): how wide it is, on how
// dense a screen, and where the reader is in it.
//
// Dockview MOVES a panel's DOM, to another tab or another window, without
// unmounting anything, and the browser drops the scroll position when it does.
// The observer has to belong to the window the box is in: one made by a main
// window that is covered or minimised is not called.
import React from 'react';
import { subscribeDocumentLine, takeDocumentFocus } from './document-reveal';

export interface ViewPane {
  /** inside the scrollbar; 0 until it has been measured */
  readonly width: number;
  readonly height: number;
  readonly ratio: number;
}

export function useViewPane(
  box: React.RefObject<HTMLDivElement | null>,
  /** the file in it */
  path: string,
  /** changes when the panel was moved */
  moved: unknown,
  /** is the box on screen at all? */
  shown: boolean
): { pane: ViewPane; onScroll: () => void; toTop: () => void } {
  const [pane, setPane] = React.useState<ViewPane>({ width: 0, height: 0, ratio: 1 });
  const place = React.useRef({ top: 0, left: 0 });

  React.useEffect(() => {
    const el = box.current;
    if (!shown || !el) return;
    let watching: Window | null = null;
    let observer: ResizeObserver | undefined;
    const measure = (): void => {
      const view = el.ownerDocument.defaultView;
      if (view && view !== watching) {
        watching = view;
        observer?.disconnect();
        // absent in jsdom
        const Observer = view.ResizeObserver;
        observer = Observer ? new Observer(measure) : undefined;
        observer?.observe(el);
      }
      const width = el.clientWidth;
      if (width === 0) return; // behind another tab
      const ratio = view?.devicePixelRatio || 1;
      const height = el.clientHeight;
      setPane((p) => (p.width === width && p.height === height && p.ratio === ratio ? p : { width, height, ratio }));
      if (el.scrollTop === 0 && place.current.top > 0) el.scrollTop = place.current.top;
      if (el.scrollLeft === 0 && place.current.left > 0) el.scrollLeft = place.current.left;
    };
    measure();
    // dockview's event can come before the DOM has moved
    const again = setTimeout(measure, 50);
    return () => {
      clearTimeout(again);
      observer?.disconnect();
    };
  }, [box, moved, shown]);

  // opened by name from the keyboard, so the keyboard goes to it (issue 2093)
  React.useEffect(() => {
    const el = box.current;
    if (!shown || !el) return;
    const take = (): void => {
      const at = el.ownerDocument;
      const idle = document.activeElement === document.body && at.activeElement === at.body;
      if (takeDocumentFocus(path, idle)) el.focus();
    };
    take();
    return subscribeDocumentLine(take);
  }, [box, path, shown]);

  const onScroll = React.useCallback((): void => {
    const el = box.current;
    if (el && el.clientWidth > 0) place.current = { top: el.scrollTop, left: el.scrollLeft };
  }, [box]);
  const toTop = React.useCallback((): void => {
    place.current = { top: 0, left: 0 };
    box.current?.scrollTo?.(0, 0);
  }, [box]);
  return { pane, onScroll, toTop };
}

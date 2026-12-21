// The left column's width and its draggable edge (E43 step 1).
//
// Taken out of `SessionsRail` when the Explorer became the second thing to fill
// that column: ONE width for the column whichever view is in it, so switching
// views never moves the workspace beside it. The saved key is the rail's own.
import React from 'react';
import { clampRailWidth, railWidthAtPointer, RAIL_WIDTH_DEFAULT } from './rail-view';
import { uiGet, uiSet } from './ui-state';
import { directionOf } from './writing-direction';

export interface ColumnWidth {
  width: number;
  dragging: boolean;
  /** for the edge's `onPointerDown` */
  startDrag: (e: React.PointerEvent) => void;
}

/** @param ref the column's own element: its inline-start edge is the ruler */
export function useColumnWidth(ref: React.RefObject<HTMLElement | null>): ColumnWidth {
  const [width, setWidth] = React.useState<number>(() =>
    clampRailWidth(uiGet<number>('railWidth', RAIL_WIDTH_DEFAULT))
  );
  const [dragging, setDragging] = React.useState(false);
  // the live width, so pointerup can persist what is actually on screen. A ref
  // rather than a read inside a setState updater: StrictMode invokes updaters
  // twice, and an updater that writes to disk is not a pure function.
  const widthRef = React.useRef(width);

  // one window-level listener per drag, so the pointer can leave the 4px edge
  // (and the column) without the resize sticking to it
  React.useEffect(() => {
    if (!dragging) return;
    // Read ONCE per drag, not per move: both are style/layout reads, and doing
    // them inside a handler that also writes a width is how you thrash. Neither
    // can change mid-gesture without a resize, which ends this drag anyway.
    const el = ref.current;
    const direction = el ? directionOf(el) : 'ltr';
    const box = el?.getBoundingClientRect();
    const startEdge = (direction === 'rtl' ? box?.right : box?.left) ?? 0;
    const onMove = (e: PointerEvent): void => {
      widthRef.current = railWidthAtPointer(e.clientX, startEdge, direction);
      setWidth(widthRef.current);
    };
    const onUp = (): void => {
      setDragging(false);
      uiSet('railWidth', widthRef.current);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [dragging, ref]);

  const startDrag = React.useCallback((e: React.PointerEvent): void => {
    e.preventDefault();
    setDragging(true);
  }, []);

  return { width, dragging, startDrag };
}

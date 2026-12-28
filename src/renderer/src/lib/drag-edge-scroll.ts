// Scroll a list while something is dragged near its edge (issue 1727).
//
// Hold a dragged group, session or project card near the bottom of the
// Sessions list and the list scrolls down; near the top, up. Without it a drop
// target that is off screen cannot be reached in one drag: Chromium's own drag
// auto-scroll does not kick in for this container in practice.
//
// ONE mechanism for a scroll container and an axis, and it knows nothing about
// WHAT is being dragged: it is attached to the list, not to the things in it.
// So group headers, session rows, project cards and whatever is made
// draggable next all get it with no code of their own. The rail attaches it to
// its list (vertical), the strip across the top to its row (horizontal).
//
// How it behaves:
//
// - The hot zones are the first and last `EDGE_ZONE` px of the box along its
//   axis. The speed is `edgeScrollSpeed`'s, a pure function of how close the
//   pointer is to the edge: slow at the inner side of the zone, fast at the
//   edge, capped. Under `prefers-reduced-motion` it is one steady speed.
// - It runs on `requestAnimationFrame`, in px per SECOND, so a still pointer
//   keeps it going and the speed does not depend on how often the browser
//   fires `dragover` (Chromium repeats it for a resting pointer; Playwright
//   sends one per move).
// - It stops at once when the pointer leaves the zone, when the drag ends or
//   is cancelled (`drop`, `dragend`, the pointer leaving the window, or the
//   first pointer move after a drag, which is how a drag whose source unmounted
//   mid-way is known to be over), and when the list cannot move any further.
// - The drop feedback follows the scroll. Every drop target here draws its
//   line or highlight from `dragover`, so after each frame that moved the list
//   the last `dragover` is delivered again at the resting pointer: what is
//   under it now answers, exactly as if the pointer had moved. Only for a drag
//   that started in this window, whose data types we have seen; a file from
//   the desktop scrolls the list but gets no echo.
// - The browser may scroll the list as well, in between our frames (Chromium's
//   own drag auto-scroll, when it does kick in: 18px a frame was measured beside
//   our 13). So the last stretch can be the browser's, and our step then finds
//   the list at its end already: the feedback is brought up to date there too
//   (issue 2325).
//
// The listeners are on the WINDOW, in the capture phase: several drop targets
// in the list stop `dragover` and `drop` from bubbling, and this has to hear
// them all.
import React from 'react';

export type EdgeAxis = 'x' | 'y';

/** the depth of each hot zone, in px, at the start and the end of the box */
export const EDGE_ZONE = 40;
/** px per second at the inner side of a zone */
export const EDGE_SPEED_MIN = 60;
/** px per second at the very edge: the cap */
export const EDGE_SPEED_MAX = 900;
/** px per second everywhere in a zone, under `prefers-reduced-motion` */
export const EDGE_SPEED_STEADY = 360;

/**
 * How fast to scroll for a pointer at `pointer`, over a box that runs from
 * `start` to `end` along the axis (both in the same coordinates, e.g. a
 * bounding rect's top and bottom). Signed: negative scrolls toward the start,
 * positive toward the end, 0 outside both zones and outside the box.
 *
 * A short box would have its two zones meet in the middle, leaving nowhere to
 * hold a drag still, so each zone is at most a third of the box.
 */
export function edgeScrollSpeed(pointer: number, start: number, end: number, reducedMotion = false): number {
  const size = end - start;
  if (!(size > 0) || pointer < start || pointer > end) return 0;
  const zone = Math.min(EDGE_ZONE, size / 3);
  const fromStart = pointer - start;
  const fromEnd = end - pointer;
  if (fromStart < zone) return -zoneSpeed(fromStart, zone, reducedMotion);
  if (fromEnd < zone) return zoneSpeed(fromEnd, zone, reducedMotion);
  return 0;
}

/** `distance` from the edge, inside a zone `zone` px deep */
function zoneSpeed(distance: number, zone: number, reducedMotion: boolean): number {
  if (reducedMotion) return EDGE_SPEED_STEADY;
  // 0 at the inner side of the zone, 1 at the edge; squared, so the first
  // stretch into the zone is a crawl and the speed is all at the edge
  const depth = 1 - distance / zone;
  return EDGE_SPEED_MIN + (EDGE_SPEED_MAX - EDGE_SPEED_MIN) * depth * depth;
}

export interface EdgeScrollClock {
  /** schedule `cb` for the next frame; the window's `requestAnimationFrame` by default */
  frame: (cb: (time: number) => void) => number;
  cancel: (id: number) => void;
}

/** the `dragover`s this module delivers itself, so it never reads them as the pointer's */
const echoes = new WeakSet<Event>();

/**
 * Scroll `el` along `axis` while a drag is held near its edges. Returns the
 * function that detaches it.
 */
export function attachDragEdgeScroll(el: HTMLElement, axis: EdgeAxis, clock?: EdgeScrollClock): () => void {
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  if (!win) return () => {};
  const frame = clock?.frame ?? ((cb: (time: number) => void) => win.requestAnimationFrame(cb));
  const cancel = clock?.cancel ?? ((id: number) => win.cancelAnimationFrame(id));

  /** where the pointer last was, from the last real `dragover`; null when no drag is over us */
  let pointer: { x: number; y: number } | null = null;
  /** that drag's data types, for the echo */
  let types: readonly string[] = [];
  /** the drag started in this window (a `dragstart` was heard) */
  let local = false;
  /**
   * The element the BROWSER last reported the pointer over (real `dragenter`
   * / `dragover` only). The browser tracks enter and leave by this one, and
   * so does `onLeave`: an echo moving our idea of it would make the browser's
   * own "left the window" `dragleave` look like an ordinary move.
   */
  let realUnder: Element | null = null;
  /** the element the last echo was delivered to, which may be ahead of `realUnder` */
  let echoUnder: Element | null = null;
  let pending: number | null = null;
  let lastTime: number | null = null;
  /** the fraction of a pixel not yet scrolled */
  let carry = 0;
  /** where the list was at the last `dragover`, real or ours: what the drop feedback was drawn for */
  let drawnAt: number | null = null;

  const reduced = (): boolean => win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const speed = (): number => {
    if (!pointer) return 0;
    const box = el.getBoundingClientRect();
    // over the list across the other axis too: a pointer level with the
    // bottom of the list but beside it is not holding anything against it
    if (axis === 'y') {
      if (pointer.x < box.left || pointer.x > box.right) return 0;
      return edgeScrollSpeed(pointer.y, box.top, box.bottom, reduced());
    }
    if (pointer.y < box.top || pointer.y > box.bottom) return 0;
    return edgeScrollSpeed(pointer.x, box.left, box.right, reduced());
  };
  const position = (): number => (axis === 'y' ? el.scrollTop : el.scrollLeft);

  const stop = (): void => {
    if (pending !== null) cancel(pending);
    pending = null;
    lastTime = null;
    carry = 0;
  };

  /** a drag event of our own, carrying the drag's types, at the pointer */
  const send = (type: string, to: Element, related: Element | null): void => {
    const Transfer = win.DataTransfer;
    const Drag = win.DragEvent;
    if (!pointer || !to.isConnected || typeof Transfer !== 'function' || typeof Drag !== 'function') return;
    const data = new Transfer();
    // the types only: no handler reads data during a drag, which Chromium
    // would answer with '' anyway
    for (const t of types) {
      if (t === 'Files') continue;
      try {
        data.setData(t, '');
      } catch {
        // a type the browser will not take is one no handler of ours reads
      }
    }
    const e = new Drag(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: pointer.x,
      clientY: pointer.y,
      relatedTarget: related,
      dataTransfer: data,
    });
    echoes.add(e);
    to.dispatchEvent(e);
  };

  /**
   * The last `dragover` again, at the resting pointer, so the drop feedback
   * follows the scroll. When the list has carried a different element under
   * the pointer, the `dragenter` / `dragleave` pair a browser would fire for
   * that comes first, in the browser's order: the drop targets take their line
   * or highlight down on `dragleave`, so without it the old target would keep
   * its line.
   *
   * Feedback only. Whether a release counts as a drop is the browser's call,
   * from its own last `dragover`; Chromium repeats that for a resting pointer,
   * so its answer catches up with what the echo drew within a moment.
   */
  const echo = (): void => {
    if (!local || !pointer) return;
    drawnAt = position();
    const target = doc.elementFromPoint(pointer.x, pointer.y);
    if (!target || !el.contains(target)) return;
    if (target !== echoUnder) {
      send('dragenter', target, echoUnder);
      if (echoUnder) send('dragleave', echoUnder, target);
      echoUnder = target;
    }
    send('dragover', target, null);
  };

  /**
   * The browser's enter and leave follow ITS idea of what is under the
   * pointer, which an echo may have moved past. When the browser reports the
   * pointer somewhere (`to`, or nowhere: out of the window), the element only
   * an echo entered has to be left, or it keeps its line.
   */
  const catchUp = (to: Element | null): void => {
    if (echoUnder && echoUnder !== realUnder && echoUnder !== to) send('dragleave', echoUnder, to);
    echoUnder = to;
  };

  const tick = (time: number): void => {
    pending = null;
    const v = speed();
    if (v === 0) {
      stop();
      return;
    }
    // a frame late after a stall is not a reason to jump: at most 0.1 s a step
    const dt = lastTime === null ? 1 / 60 : Math.min(Math.max(time - lastTime, 0), 100) / 1000;
    lastTime = time;
    carry += v * dt;
    const step = Math.trunc(carry);
    if (step !== 0) {
      carry -= step;
      const before = position();
      if (axis === 'y') el.scrollTop = before + step;
      else el.scrollLeft = before + step;
      // the list did not move: it is at that end. Not always by our step: the
      // browser's own scroll may have taken it there since the last echo
      if (position() === before) {
        if (before !== drawnAt) echo();
        stop();
        return;
      }
      echo();
    }
    pending = frame(tick);
  };

  /** start, keep going, or stop, for where the pointer is now */
  const steer = (): void => {
    if (speed() === 0) stop();
    else if (pending === null) pending = frame(tick);
  };

  const onDragStart = (): void => {
    local = true;
  };
  // `dragenter` as well as `dragover`: when a move takes the pointer onto a
  // different element, Chromium fires `dragenter` there (and `dragleave` on
  // the old one) and NO `dragover` for that move, so a pointer that came to
  // rest on a new element would otherwise be read where it was before.
  const onDragOver = (e: DragEvent): void => {
    if (echoes.has(e)) return;
    pointer = { x: e.clientX, y: e.clientY };
    types = Array.from(e.dataTransfer?.types ?? []);
    const target = e.target instanceof win.Element ? e.target : null;
    catchUp(target);
    realUnder = target;
    if (e.type === 'dragover') drawnAt = position();
    steer();
  };
  const onEnd = (): void => {
    stop();
    pointer = null;
    types = [];
    local = false;
    realUnder = null;
    echoUnder = null;
  };
  const onLeave = (e: DragEvent): void => {
    // The pointer left the WINDOW: a `dragleave` from the element it was over,
    // with nowhere it went to. A move inside the page fires `dragenter` on the
    // new element first, so its `dragleave` comes from an element that is no
    // longer `realUnder`, and is not this.
    if (echoes.has(e) || e.target !== realUnder || e.relatedTarget !== null) return;
    stop();
    catchUp(null);
    realUnder = null;
    pointer = null;
  };
  // A pointer move is never fired while a drag is in progress, so the first one
  // means the drag is over, however it ended. It is the only sign of the end of
  // a drag whose source left the page mid-way: its `dragend` goes nowhere. (So
  // such a drag, let go without a move inside a hot zone, scrolls on until
  // the list's end or the next move of the mouse. Rare, and it stops.)
  const onPointerMove = (): void => {
    if (pointer || local) onEnd();
  };

  const capture = { capture: true } as const;
  win.addEventListener('dragstart', onDragStart, capture);
  win.addEventListener('dragover', onDragOver, capture);
  win.addEventListener('dragenter', onDragOver, capture);
  win.addEventListener('dragleave', onLeave, capture);
  win.addEventListener('drop', onEnd, capture);
  win.addEventListener('dragend', onEnd, capture);
  win.addEventListener('pointermove', onPointerMove, capture);
  return () => {
    stop();
    win.removeEventListener('dragstart', onDragStart, capture);
    win.removeEventListener('dragover', onDragOver, capture);
    win.removeEventListener('dragenter', onDragOver, capture);
    win.removeEventListener('dragleave', onLeave, capture);
    win.removeEventListener('drop', onEnd, capture);
    win.removeEventListener('dragend', onEnd, capture);
    win.removeEventListener('pointermove', onPointerMove, capture);
  };
}

/** `attachDragEdgeScroll` for the element in `ref`, for as long as it is mounted */
export function useDragEdgeScroll(ref: React.RefObject<HTMLElement | null>, axis: EdgeAxis): void {
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return attachDragEdgeScroll(el, axis);
  }, [ref, axis]);
}

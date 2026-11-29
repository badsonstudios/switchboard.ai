// A dialog the user can resize by dragging (#1630).
//
// The MCP servers dialog was the first whole dialog in the app that needed it:
// on a small or scaled screen its fixed 560px box squeezed and clipped. The
// owner asked for it to be resizable, and the issue asked for the behaviour to
// be reusable rather than MCP-only, so it lives here and the dialog adopts it.
//
// ── HOW A DIALOG USES IT ─────────────────────────────────────────────────────
//
//   const sizing = useResizableDialog({ name: 'mcp', ref: dialogRef, ... });
//   <div style={scrimStyle(sizing.scrimPaddingTop)}>
//     <div ref={dialogRef} style={{ ...sizing.style, ... }}>
//       ...content...
//       {sizing.handles}
//     </div>
//   </div>
//
// The dialog must not clip its own overflow: the handles STRADDLE its border,
// so most of each grab strip sits just outside the box. That is deliberate. A
// strip drawn wholly inside the right edge would sit on top of the body's
// scrollbar, and grabbing the scrollbar would resize the dialog instead.
//
// ── WHAT IT DOES ─────────────────────────────────────────────────────────────
//
// • Three handles: the right edge, the bottom edge, and the bottom-right corner.
// • Bounds: at least 420x320, never more than 94% of the window's width and 90%
//   of its height. Both are applied twice. In JS while dragging, against the
//   dialog's OWN window (`ownerDocument.defaultView`), so a dialog drawn in a
//   popped-out window clamps to that window and not the main one. And in CSS,
//   whose `vw`/`vh` also belong to the element's own document, so a window that
//   shrinks after the drag still clamps the box.
// • Centred dialogs grow from both sides, so a sideways drag changes the width
//   by TWICE the pointer's movement. That keeps the edge under the pointer.
// • The size is remembered in the ui state when a drag ends, one entry per
//   dialog name in a single `dialogSizes` map. Double-clicking the corner
//   forgets it and puts the dialog back to its usual size. Dragging the right
//   edge alone fixes only the width: the height stays the content's until the
//   bottom edge or the corner is dragged. A press that moves less than
//   `DRAG_DEAD_ZONE_PX` is a click and stores nothing.
// • Pointer only, and the handles are `aria-hidden`. The issue set no keyboard
//   requirement; every dialog that adopts this must stay usable at its default
//   size without being resized.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { uiGet, uiSet } from './ui-state';

/** ui-blob key: `{ [dialogName]: { w, h? } }`. NOT localStorage — the packaged
 *  renderer's origin changes port every launch (P2-E15-06). */
export const DIALOG_SIZES_KEY = 'dialogSizes';

/** A width and a height in CSS pixels. */
export interface Extent {
  readonly w: number;
  readonly h: number;
}

/**
 * A remembered size, in CSS pixels.
 *
 * `h` ABSENT means only the width was ever dragged, so the height is still the
 * content's: a width-only drag must not freeze the box at whatever height the
 * list happened to be (found in review). New rows and notices keep growing it.
 */
export interface DialogSize {
  readonly w: number;
  readonly h?: number;
}

export interface DialogBounds {
  readonly minW: number;
  readonly minH: number;
  readonly maxW: number;
  readonly maxH: number;
}

/** The smallest a resized dialog may be (the issue's "about 420x320"). */
export const DIALOG_MIN: Extent = { w: 420, h: 320 };
/** The largest, as a fraction of the window (the issue's 94vw x 90vh). */
export const DIALOG_MAX_FRACTION: Extent = { w: 0.94, h: 0.9 };

/** The same caps as CSS, for the box itself. */
const CSS_MAX_W = `${DIALOG_MAX_FRACTION.w * 100}vw`;
const CSS_MAX_H = `${DIALOG_MAX_FRACTION.h * 100}vh`;
const CSS_MIN_W = `min(${DIALOG_MIN.w}px, ${CSS_MAX_W})`;
const CSS_MIN_H = `min(${DIALOG_MIN.h}px, ${CSS_MAX_H})`;

/**
 * The bounds for a window of this size. On a window too small for the minimum,
 * the minimum gives way to the maximum: a dialog wider than its window is the
 * clipping this exists to stop.
 */
export function boundsFor(win: { innerWidth: number; innerHeight: number }): DialogBounds {
  const maxW = Math.max(1, Math.floor(win.innerWidth * DIALOG_MAX_FRACTION.w));
  const maxH = Math.max(1, Math.floor(win.innerHeight * DIALOG_MAX_FRACTION.h));
  return {
    minW: Math.min(DIALOG_MIN.w, maxW),
    minH: Math.min(DIALOG_MIN.h, maxH),
    maxW,
    maxH,
  };
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export function clampSize(size: DialogSize, b: DialogBounds): DialogSize {
  const w = clamp(Math.round(size.w), b.minW, b.maxW);
  return size.h === undefined ? { w } : { w, h: clamp(Math.round(size.h), b.minH, b.maxH) };
}

export type ResizeEdge = 'right' | 'bottom' | 'corner';

/**
 * The size a drag has reached.
 *
 * `start` is the box as measured when the drag began. `dx` is the pointer's
 * movement TOWARD the edge being dragged (already flipped for right-to-left text
 * by the caller). `inlineFactor` is 2 for a dialog centred horizontally, 1 for
 * one anchored at its start edge. `autoHeight`: the height is still the
 * content's, and a drag of the right edge alone leaves it that way.
 */
export function dragSize(
  edge: ResizeEdge,
  start: Extent,
  dx: number,
  dy: number,
  bounds: DialogBounds,
  inlineFactor = 2,
  autoHeight = false
): DialogSize {
  const w = edge === 'bottom' ? start.w : start.w + dx * inlineFactor;
  if (edge === 'right' && autoHeight) return clampSize({ w }, bounds);
  return clampSize({ w, h: edge === 'right' ? start.h : start.h + dy }, bounds);
}

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * One stored value -> a size, or null. A positive width, and a height that is
 * either positive or absent; anything else is "never resized", because a ui blob
 * outlives the code that wrote it.
 */
export function parseDialogSize(raw: unknown): DialogSize | null {
  if (!raw || typeof raw !== 'object') return null;
  const { w, h } = raw as Record<string, unknown>;
  if (!positive(w)) return null;
  if (h === undefined) return { w: Math.round(w) };
  if (!positive(h)) return null;
  return { w: Math.round(w), h: Math.round(h) };
}

function storedSizes(): Record<string, unknown> {
  const all = uiGet<unknown>(DIALOG_SIZES_KEY, null);
  return all && typeof all === 'object' && !Array.isArray(all) ? (all as Record<string, unknown>) : {};
}

/** The size this dialog was last left at, or null for "its usual size". */
export function getStoredDialogSize(name: string): DialogSize | null {
  return parseDialogSize(storedSizes()[name]);
}

/** Remember (or, with null, forget) one dialog's size. Other dialogs' entries are kept. */
export function storeDialogSize(name: string, size: DialogSize | null): void {
  const next = { ...storedSizes() };
  if (size) next[name] = size.h === undefined ? { w: size.w } : { w: size.w, h: size.h };
  else delete next[name];
  uiSet(DIALOG_SIZES_KEY, next);
}

/**
 * The scrim's top padding for a dialog of this height. The usual 10vh, until
 * the dialog is tall enough that 10vh would push its bottom edge off the
 * window; then it centres instead. Pure CSS, so it follows the window live.
 */
export function scrimPaddingTopFor(size: DialogSize | null, usual = '10vh'): string {
  if (size?.h === undefined) return usual;
  return `max(0px, min(${usual}, calc((100vh - min(${size.h}px, ${CSS_MAX_H})) / 2)))`;
}

export interface ResizableDialogOptions {
  /** Key in the stored sizes. One per dialog, stable across releases. */
  readonly name: string;
  /** The dialog box, measured when a drag starts. */
  readonly ref: React.RefObject<HTMLElement | null>;
  /** CSS width when never resized, e.g. `min(560px, 94vw)`. */
  readonly defaultInlineSize: string;
  /** CSS max height when never resized, e.g. `80vh`. The height is the content's. */
  readonly defaultMaxBlockSize: string;
  /** Centred horizontally (the default)? See `dragSize`'s `inlineFactor`. */
  readonly centred?: boolean;
  /** The scrim's usual top padding; see `scrimPaddingTopFor`. */
  readonly usualTop?: string;
}

export interface ResizableDialog {
  /** Spread into the dialog box's style. Sets `position: relative`, and
   *  `box-sizing: border-box` so the size dragged to is the size measured. */
  readonly style: React.CSSProperties;
  /** Render inside the dialog box, last. */
  readonly handles: React.ReactNode;
  /** The scrim's top padding. */
  readonly scrimPaddingTop: string;
  /** The remembered size, or null while at the usual size. */
  readonly size: DialogSize | null;
}

interface Drag {
  readonly edge: ResizeEdge;
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  readonly start: Extent;
  /** +1 left-to-right, -1 right-to-left: which way "toward the end edge" is */
  readonly dir: 1 | -1;
  /** the height was the content's when this drag began */
  readonly autoHeight: boolean;
}

/**
 * How far the pointer must travel before a press becomes a drag. Below it, a
 * click with a pixel of jitter on an edge would store a fixed size and turn
 * "never resized" into a box the window can no longer reflow (found in review).
 */
export const DRAG_DEAD_ZONE_PX = 3;

const EDGE_STRIP = 8;
/** how far each strip sits outside the box; the rest is inside, over the border */
const EDGE_OUTSIDE = 6;
const CORNER = 18;

export function useResizableDialog(opts: ResizableDialogOptions): ResizableDialog {
  const { t } = useTranslation();
  const { name, ref, centred = true } = opts;
  const [size, setSize] = React.useState<DialogSize | null>(() => getStoredDialogSize(name));
  const drag = React.useRef<Drag | null>(null);
  /** the latest size THIS drag produced (null until it moves), so the end
   *  handler stores what is on screen */
  const latest = React.useRef<DialogSize | null>(null);

  const begin =
    (edge: ResizeEdge) =>
    (e: React.PointerEvent<HTMLElement>): void => {
      if (e.button !== 0) return;
      const box = ref.current;
      if (!box) return;
      // No text selection while dragging, and no compatibility mousedown for
      // the scrim's click-away to see.
      e.preventDefault();
      e.stopPropagation();
      const rect = box.getBoundingClientRect();
      const view = box.ownerDocument.defaultView;
      const rtl = view?.getComputedStyle(box).direction === 'rtl';
      drag.current = {
        edge,
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        start: { w: rect.width, h: rect.height },
        dir: rtl ? -1 : 1,
        autoHeight: size?.h === undefined,
      };
      latest.current = null;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* fail-open: without capture the drag still works while over the handle */
      }
    };

  const move = (e: React.PointerEvent<HTMLElement>): void => {
    const d = drag.current;
    const box = ref.current;
    if (!d || e.pointerId !== d.pointerId) return;
    // THE BUTTON IS NO LONGER DOWN, so the drag is over even though no end event
    // reached us: the dialog closed mid-drag (its handles unmount, and the lost
    // capture lands on the document), or capture failed and the release happened
    // off the strip. Without this, the next hover would resize with no button
    // held (found in review).
    if ((e.buttons & 1) === 0 || !box) {
      finish();
      return;
    }
    const dx = (e.clientX - d.x) * d.dir;
    const dy = e.clientY - d.y;
    if (!latest.current && Math.abs(dx) < DRAG_DEAD_ZONE_PX && Math.abs(dy) < DRAG_DEAD_ZONE_PX) return;
    const view = box.ownerDocument.defaultView ?? window;
    const next = dragSize(d.edge, d.start, dx, dy, boundsFor(view), centred ? 2 : 1, d.autoHeight);
    latest.current = next;
    setSize(next);
  };

  const end = (e: React.PointerEvent<HTMLElement>): void => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    finish();
  };

  function finish(): void {
    drag.current = null;
    // A press with no movement changed nothing; storing it would turn "never
    // resized" into a fixed size the window can no longer reflow. (A double-
    // click is two such presses, so this is also what keeps a reset a reset.)
    if (latest.current) storeDialogSize(name, latest.current);
    latest.current = null;
  }

  const reset = (): void => {
    drag.current = null;
    latest.current = null;
    setSize(null);
    storeDialogSize(name, null);
  };

  const style: React.CSSProperties = {
    position: 'relative',
    boxSizing: 'border-box',
    inlineSize: size ? size.w : opts.defaultInlineSize,
    minInlineSize: CSS_MIN_W,
    maxInlineSize: CSS_MAX_W,
    // a dragged height is fixed, within the bounds; otherwise it is the content's
    ...(size?.h !== undefined
      ? { blockSize: size.h, minBlockSize: CSS_MIN_H, maxBlockSize: CSS_MAX_H }
      : { maxBlockSize: opts.defaultMaxBlockSize }),
  };

  const strip = (edge: ResizeEdge, place: React.CSSProperties, cursor: string, title: string) => (
    <div
      aria-hidden
      data-dialog-resize={edge}
      title={title}
      onPointerDown={begin(edge)}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={edge === 'corner' ? reset : undefined}
      style={{ position: 'absolute', cursor, touchAction: 'none', zIndex: edge === 'corner' ? 3 : 2, ...place }}
    >
      {edge === 'corner' && (
        // the grip: a small L tucked inside the rounded corner. A 1px line in
        // `--muted` rather than a faded thicker one: `opacity-dims.test.ts`
        // keeps fractional opacity to the places its table names.
        <span
          style={{
            position: 'absolute',
            insetInlineEnd: EDGE_OUTSIDE + 4,
            insetBlockEnd: EDGE_OUTSIDE + 4,
            inlineSize: 7,
            blockSize: 7,
            borderInlineEnd: '1px solid var(--muted)',
            borderBlockEnd: '1px solid var(--muted)',
            pointerEvents: 'none',
          }}
        />
      )}
    </div>
  );

  const handles = (
    <>
      {strip(
        'right',
        {
          insetBlockStart: 0,
          insetBlockEnd: CORNER - EDGE_OUTSIDE,
          insetInlineEnd: -EDGE_OUTSIDE,
          inlineSize: EDGE_STRIP,
        },
        'ew-resize',
        t('dialogResize.edge')
      )}
      {strip(
        'bottom',
        {
          insetInlineStart: 0,
          insetInlineEnd: CORNER - EDGE_OUTSIDE,
          insetBlockEnd: -EDGE_OUTSIDE,
          blockSize: EDGE_STRIP,
        },
        'ns-resize',
        t('dialogResize.edge')
      )}
      {strip(
        'corner',
        {
          insetInlineEnd: -EDGE_OUTSIDE,
          insetBlockEnd: -EDGE_OUTSIDE,
          inlineSize: CORNER,
          blockSize: CORNER,
        },
        'nwse-resize',
        t('dialogResize.corner')
      )}
    </>
  );

  return { style, handles, scrimPaddingTop: scrimPaddingTopFor(size, opts.usualTop), size };
}

// Where an item stands, on the board (issue 2146): the stage, "round 2" once it
// has come back to it, and every stage it has been through with the time.
//
// THE TRAIL OPENS ON HOVER, ON KEYBOARD FOCUS AND ON A CLICK. Escape closes it,
// and the pointer can move into it, because a long one scrolls. It is drawn in
// the body of the chip's OWN document: the board scrolls and would cut it off,
// and a popped-out board is a second document.
//
// COST. The trail is worked out only while it is open. What moves with a
// session's stream is the "Now" cell, which has a subscription of its own, so
// no stream frame comes through here.
import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ITEM_HISTORY_MAX, stageTrail, type JobItem } from '../../../shared/pm';
import type { BoardRow } from '../../../shared/pm-board';
import { placeMenuAtBox, type MenuPlacement } from '../lib/menu-placement';
import { chipSaysStage, chipWord, stageAndRound } from '../lib/pm-view';
import { resetWhen } from '../lib/plan-limit-view';
import { directionOf } from '../lib/writing-direction';

/** long enough that crossing the board does not raise one on every row */
export const TRAIL_OPEN_MS = 250;
/** long enough to get from the chip into the trail */
export const TRAIL_CLOSE_MS = 150;
/** taller than this it scrolls; the newest stages are in view */
const TRAIL_MAX_HEIGHT = 320;
const SCROLL_STEP = 40;

/** one at a time: opening one closes the one before it */
let closeLast: (() => void) | null = null;

export function StageChip(props: { row: BoardRow }): React.JSX.Element {
  const { t } = useTranslation();
  const { row } = props;
  const chip = React.useRef<HTMLButtonElement | null>(null);
  const box = React.useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  /** the window lost the keyboard while the chip had it: its return is not somebody coming to the chip */
  const windowLeft = React.useRef(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const set = React.useCallback((on: boolean, after = 0): void => {
    clearTimeout(timer.current);
    if (after === 0) return setOpen(on);
    timer.current = setTimeout(() => {
      // the keyboard is on it: the pointer passing by does not take it away
      const el = chip.current;
      if (on || !el || el.ownerDocument.activeElement !== el) setOpen(on);
    }, after);
  }, []);
  const close = React.useCallback(() => set(false), [set]);
  React.useEffect(() => {
    return () => clearTimeout(timer.current);
  }, []);
  React.useEffect(() => {
    if (!open) return;
    if (closeLast !== close) closeLast?.();
    closeLast = close;
    return () => {
      if (closeLast === close) closeLast = null;
    };
  }, [open, close]);

  const hover = { onMouseEnter: () => set(true, TRAIL_OPEN_MS), onMouseLeave: () => set(false, TRAIL_CLOSE_MS) };
  const words = chipSaysStage(row) && !row.item.ending ? stageAndRound(t, row.item) : chipWord(t, row);
  return (
    <>
      <button
        ref={chip}
        type="button"
        className="pmb-chip"
        data-pm-chip
        data-tone={row.tone}
        aria-label={t('pmBoard.trail.show', { stage: words })}
        aria-describedby={open ? id : undefined}
        {...hover}
        onFocus={() => {
          if (!windowLeft.current) set(true);
          windowLeft.current = false;
        }}
        onBlur={(e) => {
          windowLeft.current = e.currentTarget.ownerDocument.activeElement === e.currentTarget;
          close();
        }}
        onClick={(e) => {
          // the row under it opens the worker session
          e.stopPropagation();
          set(true);
        }}
        onKeyDown={(e) => {
          if (!open) return;
          const by = e.key === 'ArrowDown' ? SCROLL_STEP : e.key === 'ArrowUp' ? -SCROLL_STEP : 0;
          if (by === 0 || !box.current) return;
          e.preventDefault();
          box.current.scrollTop += by;
        }}
      >
        {words}
      </button>
      {open && chip.current && (
        <Trail item={row.item} chip={chip.current} box={box} trailId={id} hover={hover} onClose={close} />
      )}
    </>
  );
}

function Trail(props: {
  item: JobItem;
  chip: HTMLElement;
  box: React.RefObject<HTMLDivElement | null>;
  trailId: string;
  hover: { onMouseEnter: () => void; onMouseLeave: () => void };
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { item, chip, box, onClose } = props;
  const [place, setPlace] = React.useState<MenuPlacement | null>(null);

  const fit = React.useCallback((): void => {
    const el = box.current;
    if (!el || !chip.isConnected) return;
    const root = chip.ownerDocument.documentElement;
    const direction = directionOf(chip);
    const at = chip.getBoundingClientRect();
    const width = el.offsetWidth;
    // the whole of it, also while it is being held to less
    const height = Math.min(TRAIL_MAX_HEIGHT, el.scrollHeight + el.offsetHeight - el.clientHeight);
    const next = placeMenuAtBox(
      // `placeMenuAtBox` lines up the END edges; a chip starts its cell, so the trail starts where it does
      direction === 'rtl'
        ? { left: at.right - width, right: at.right, top: at.top, bottom: at.bottom }
        : { left: at.left, right: at.left + width, top: at.top, bottom: at.bottom },
      { width, height },
      { width: root.clientWidth, height: root.clientHeight },
      { direction, gap: 3 }
    );
    setPlace((was) =>
      was &&
      was.insetInlineStart === next.insetInlineStart &&
      was.insetBlockStart === next.insetBlockStart &&
      was.maxBlockSize === next.maxBlockSize
        ? was
        : next
    );
  }, [box, chip]);
  // after every drawing: the item can move on, or its row up the list, while this is open
  React.useLayoutEffect(fit);

  React.useEffect(() => {
    const doc = chip.ownerDocument;
    const view = doc.defaultView;
    const onScroll = (e: Event): void => {
      if (e.target !== box.current) fit();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      // only the chip's own Escape is spent on this: the pointer may merely be
      // resting here while the user presses it for the box they are typing in
      if (doc.activeElement === chip) {
        e.preventDefault();
        e.stopPropagation();
      }
      onClose();
    };
    doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
    doc.addEventListener('keydown', onKey, true);
    view?.addEventListener('resize', fit);
    // The chip can go out of sight with nothing said to it: another tab comes
    // forward and its panel leaves the document, or the board is scrolled. The
    // trail is in the body, so it has to be told to go.
    const Observer = view?.IntersectionObserver;
    const sight = Observer && new Observer((seen) => seen.at(-1)?.isIntersecting === false && onClose());
    sight?.observe(chip);
    return () => {
      sight?.disconnect();
      doc.removeEventListener('scroll', onScroll, { capture: true });
      doc.removeEventListener('keydown', onKey, true);
      view?.removeEventListener('resize', fit);
    };
  }, [box, chip, fit, onClose]);

  const steps = stageTrail(item);
  // the newest are what it was opened for
  const placed = place !== null;
  React.useLayoutEffect(() => {
    if (placed && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [placed, steps.length, box]);

  const now = Date.now();
  const when = (at: string): React.JSX.Element => <time dateTime={at}>{resetWhen(Date.parse(at), now)}</time>;
  const { ending } = item;
  return createPortal(
    <div
      ref={box}
      id={props.trailId}
      role="tooltip"
      className="pmb-trail"
      data-pm-trail={item.id}
      {...props.hover}
      // it is drawn in the body, but its clicks still go up to the row it belongs to
      onClick={(e) => e.stopPropagation()}
      // and a press in it must not take the keyboard off the chip, which would close it
      onMouseDown={(e) => e.preventDefault()}
      style={{
        insetInlineStart: place?.insetInlineStart ?? 0,
        insetBlockStart: place?.insetBlockStart ?? 0,
        visibility: place ? undefined : 'hidden',
        maxBlockSize: Math.min(TRAIL_MAX_HEIGHT, place?.maxBlockSize ?? TRAIL_MAX_HEIGHT),
      }}
    >
      <p>{t('pmBoard.trail.title')}</p>
      {steps.length >= ITEM_HISTORY_MAX && <p>{t('pmBoard.trail.cut', { n: ITEM_HISTORY_MAX })}</p>}
      <ol>
        {steps.map((s, i) => (
          <li key={`${i}|${s.at}`} data-round={s.round}>
            <span>{stageAndRound(t, { stage: s.stage, history: [] }, s.round)}</span>
            {when(s.at)}
          </li>
        ))}
        {/* a Done item has arrived at its last stage; the other two stopped where they were */}
        {ending && ending.kind !== 'done' && (
          <li data-pm-trail-ending={ending.kind}>
            <span>{t(`pmBoard.ended.${ending.kind}`)}</span>
            {when(ending.at)}
          </li>
        )}
      </ol>
    </div>,
    chip.ownerDocument.body
  );
}

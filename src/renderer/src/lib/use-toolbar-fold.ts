// Folding a toolbar into its "…" menu, the React half (issue 1973).
//
// `lib/diff-toolbar-fit` is the RULE: given widths, how many groups fold. This
// is everything around the rule that three toolbars used to carry a copy of —
// the single-file diff panel (#1384), the document header (#1408) and the
// all-changes panel (issue 1958):
//
//   - the toolbar's and the "…" button's refs, and the "…" width remembered
//     from the last time it was on screen (26 px until then);
//   - the measure on EVERY render, as a layout effect, plus a ResizeObserver:
//     a counter growing a digit, a note appearing or a pressed toggle going
//     bold all change widths without changing the toolbar's box, so the
//     observer alone would miss them, and the setters bail on an equal value;
//   - the hidden-tab guard: a dockview tab that is not showing observes 0×0,
//     which is not a measurement, and remembering its zeros would tell the
//     rule a folded group costs nothing to unfold;
//   - `tight`: everything folded and the row still too wide, so the caller's
//     truncating parts may give way too (#1408's last resort);
//   - the menu: where it opens, the "…" click that opens or shuts it, closing
//     it when the row unfolds (it would list the wrong things), and putting
//     focus back afterwards.
//
// What stays in each component is what DIFFERS: which parts are measured, how
// a group's width is remembered (per note state, per chip band), and the menu's
// items. That is the `read` callback. A hook with a flag per caller would have
// been worse than the copies; this one has none.
import React from 'react';
import { foldedGroups, toolbarNeed, type ToolbarFitInput } from './diff-toolbar-fit';

/** The "…" button's width before it has ever been on screen, px. */
export const MORE_FALLBACK_PX = 26;

/** What `read` is given to measure with. */
export interface ToolbarMeasure {
  /** the toolbar element */
  bar: HTMLElement;
  /** an element's laid-out width, or 0 for none */
  w: (el: Element | null) => number;
  /**
   * The width a part WANTS: its box or its `scrollWidth`, whichever is larger.
   * For a part `tight` lets truncate — once it shrinks its box is whatever was
   * left, and deciding from that would un-tighten, overflow, and tighten again
   * on every frame.
   */
  wanted: (el: HTMLElement | null) => number;
}

/** What `read` answers: the rule's input, less what the hook measures itself. */
export type ToolbarParts = Pick<ToolbarFitInput, 'fixed' | 'fixedCount' | 'groups' | 'pathMin'>;

export interface ToolbarFold<B extends HTMLElement> {
  barRef: React.RefObject<B | null>;
  moreRef: React.RefObject<HTMLButtonElement | null>;
  /** how many groups are in the menu, in fold order */
  folded: number;
  /** everything is folded and the row still does not fit */
  tight: boolean;
  /** where the menu is open, or `null` */
  menuAt: { x: number; y: number } | null;
  /** the "…" button's click: open the menu under it, or shut it */
  onMoreClick: (e: React.MouseEvent<HTMLElement>) => void;
  /** the menu's `onClose` */
  closeMenu: (restoreFocus: boolean) => void;
  /**
   * After a menu item ran: focus "…", or, if what it did unfolded the row and
   * "…" is gone, the toolbar's first live button. The menu hands focus
   * placement to its caller, and a keyboard user who pressed Enter on an item
   * would otherwise be left on <body> (#1384's review).
   */
  refocus: () => void;
}

/**
 * Fold a toolbar's groups into "…" before anything wraps.
 *
 * `read` measures the caller's own parts and answers them, or `null` to keep the
 * last verdict. It runs in a layout effect, so it may also remember widths in
 * the caller's refs and set the caller's own state (the document header's chip
 * band does). The latest `read` is always the one called; it need not be stable.
 */
export function useToolbarFold<B extends HTMLElement = HTMLDivElement>(
  read: (m: ToolbarMeasure) => ToolbarParts | null
): ToolbarFold<B> {
  const barRef = React.useRef<B | null>(null);
  const moreRef = React.useRef<HTMLButtonElement | null>(null);
  const moreWidth = React.useRef(0);
  const readRef = React.useRef(read);
  readRef.current = read;
  const [folded, setFolded] = React.useState(0);
  const [tight, setTight] = React.useState(false);

  const measure = React.useCallback((): void => {
    const bar = barRef.current;
    const view = bar?.ownerDocument.defaultView;
    if (!bar || !view) return;
    if (!(bar.clientWidth > 0)) return;
    const w = (el: Element | null): number => (el ? el.getBoundingClientRect().width : 0);
    const wanted = (el: HTMLElement | null): number => (el ? Math.max(w(el), el.scrollWidth) : 0);
    const parts = readRef.current({ bar, w, wanted });
    if (!parts) return;
    if (moreRef.current) moreWidth.current = w(moreRef.current);
    const cs = view.getComputedStyle(bar);
    const px = (v: string): number => Number.parseFloat(v) || 0;
    const input: ToolbarFitInput = {
      ...parts,
      room: bar.clientWidth - px(cs.paddingInlineStart) - px(cs.paddingInlineEnd),
      more: moreWidth.current || MORE_FALLBACK_PX,
      gap: px(cs.columnGap),
    };
    const next = foldedGroups(input);
    if (next === null) return;
    setFolded(next);
    setTight(next === input.groups.length && toolbarNeed(input, next) > input.room);
  }, []);

  React.useLayoutEffect(() => {
    measure();
  });
  React.useEffect(() => {
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(bar);
    return () => ro.disconnect();
  }, [measure]);

  const [menuAt, setMenuAt] = React.useState<{ x: number; y: number } | null>(null);
  const closeMenu = React.useCallback((restoreFocus: boolean): void => {
    setMenuAt(null);
    if (restoreFocus) moreRef.current?.focus();
  }, []);
  // Unfolding while the menu is open would leave it listing the wrong things.
  React.useEffect(() => {
    if (folded === 0) setMenuAt(null);
  }, [folded]);
  const onMoreClick = (e: React.MouseEvent<HTMLElement>): void => {
    if (menuAt) return closeMenu(false);
    const r = e.currentTarget.getBoundingClientRect();
    setMenuAt({ x: r.left, y: r.bottom });
  };
  const refocus = (): void => {
    (moreRef.current ?? barRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus();
  };

  return { barRef, moreRef, folded, tight, menuAt, onMoreClick, closeMenu, refocus };
}

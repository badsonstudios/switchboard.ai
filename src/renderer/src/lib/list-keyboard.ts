// Where the keyboard goes when what it was on leaves the Sessions list (issue
// 2354): a session that is closed, the window that added a PM. The browser puts it
// on the page's body, and the next key starts from the top of the window.
//
// One row is kept in mind: the one it should be on. The list looks after each
// time it is drawn, and puts the keyboard there once nobody has it: on that row,
// or on the one that took its place.
import React from 'react';

let kept: { cardId: string; at: number } | null = null;
let listNow: (() => HTMLElement | null) | null = null;

const rowsOf = (list: HTMLElement): HTMLElement[] =>
  [...list.querySelectorAll<HTMLElement>('[data-rail-open]')].filter((el) => !el.closest('[hidden]'));

/** The keyboard belongs on this row, or in its place, once nothing else has it. */
export function keepKeyboardAt(cardId: string): void {
  const list = listNow?.();
  // listed across the top: no list to be in
  if (!list) return;
  kept = { cardId, at: rowsOf(list).findIndex((el) => el.dataset.railOpen === cardId) };
}

/** The Sessions list, which gives it back. */
export function useKeyboardStays(list: React.RefObject<HTMLElement | null>): void {
  React.useEffect(() => {
    listNow = () => list.current;
    // the user went on by themselves
    const forget = (): void => void (kept = null);
    window.addEventListener('pointerdown', forget, true);
    return () => {
      listNow = null;
      kept = null;
      window.removeEventListener('pointerdown', forget, true);
    };
  }, [list]);
  // after every drawing: what it waits for is that the row is there, or gone
  React.useEffect(() => {
    const el = list.current;
    if (!kept || !el) return;
    const active = el.ownerDocument.activeElement;
    if (active && active !== el.ownerDocument.body) {
      // somewhere else than in the list, or in what asks about it: it is wanted there
      if (!el.contains(active) && !active.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')) kept = null;
      return;
    }
    const rows = rowsOf(el);
    const row = rows.find((r) => r.dataset.railOpen === kept!.cardId) ?? (kept.at >= 0 ? rows[Math.min(kept.at, rows.length - 1)] : undefined);
    if (!row) return;
    kept = null;
    row.focus();
  });
}

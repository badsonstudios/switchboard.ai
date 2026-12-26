// WHERE PINNED CARDS SIT (issue 2253, DESIGN §5.40 part I): Settings ▸ Sessions ▸
// Where pinned cards sit. Dan, 2026-12-25: "default to pinned cards in their own
// area", with the setting for both.
//
//   area     together in one strip down the right side of the workspace, the
//            pinned area. It keeps its place and its size while the rest swaps.
//            With nothing pinned there is no strip. The default.
//   inside   in each project's workspace, like any other card. Each project
//            remembers its own spot for it.
//
// That a session IS pinned is the store's (`lib/pinning`). This is only where
// its card goes. The half that moves cards is `components/pinned-area`.
//
// A renderer store over the ui blob, like `lib/list-look`.
import * as React from 'react';
import { uiGet, uiSet } from './ui-state';

export const PINNED_CARDS = ['area', 'inside'] as const;

export type PinnedCards = (typeof PINNED_CARDS)[number];

export const DEFAULT_PINNED_CARDS: PinnedCards = 'area';

/** the ui-blob keys */
export const PINNED_CARDS_KEY = 'pinnedCards';
export const PINNED_AREA_WIDTH_KEY = 'pinnedAreaWidth';
/**
 * The one-time step: absent before a pin kept a card on screen, then how many
 * sessions the notice still has to tell about, and 0 once it was read.
 */
export const PINS_ON_SCREEN_KEY = 'pinsOnScreen';

/** the row's name in Settings, for the search and for a link to it */
export const PINNED_CARDS_ITEM = 'pinned-cards';

/** A stored value, or the default for anything that is not one of the two. */
export function pinnedCardsOf(raw: unknown): PinnedCards {
  return PINNED_CARDS.includes(raw as PinnedCards) ? (raw as PinnedCards) : DEFAULT_PINNED_CARDS;
}

const positive = (raw: unknown): number | null =>
  typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;

let current: PinnedCards = DEFAULT_PINNED_CARDS;
let width: number | null = null;
let toTell = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of [...listeners]) l();
}

export function subscribePinnedCards(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Read what is stored, once the ui blob has loaded (App calls this). */
export function initPinnedCards(): void {
  current = pinnedCardsOf(uiGet<unknown>(PINNED_CARDS_KEY, undefined));
  width = positive(uiGet<unknown>(PINNED_AREA_WIDTH_KEY, undefined));
  toTell = positive(uiGet<unknown>(PINS_ON_SCREEN_KEY, undefined)) ?? 0;
  emit();
}

export const getPinnedCards = (): PinnedCards => current;

/** Settings: the cards move at once, no restart. */
export function setPinnedCards(next: PinnedCards): void {
  if (next === current) return;
  current = pinnedCardsOf(next);
  uiSet(PINNED_CARDS_KEY, current);
  emit();
}

export function usePinnedCards(): PinnedCards {
  return React.useSyncExternalStore(subscribePinnedCards, getPinnedCards, () => DEFAULT_PINNED_CARDS);
}

// ── how wide the area is ────────────────────────────────────────────────────

/** Too narrow to read a card in, and too wide for the project beside it. */
const NARROWEST = 220;
const MOST_OF_THE_DOCK = 0.6;
/** Until the user has dragged its edge: a third, within what suits a card. */
const DEFAULT_SHARE = 1 / 3;
const DEFAULT_BETWEEN = [320, 480] as const;

/**
 * The width the area gets in a dock this wide. What the user dragged it to is
 * kept as it was: a window made small for a while gives it back.
 */
export function areaWidth(dock: number): number {
  const wanted =
    width ?? Math.min(DEFAULT_BETWEEN[1], Math.max(DEFAULT_BETWEEN[0], Math.round(dock * DEFAULT_SHARE)));
  return Math.round(Math.max(Math.min(NARROWEST, dock / 2), Math.min(wanted, dock * MOST_OF_THE_DOCK)));
}

/** The user dragged the area's edge. */
export function noteAreaWidth(px: number): void {
  const next = positive(px);
  if (next === null || next === width) return;
  width = next;
  uiSet(PINNED_AREA_WIDTH_KEY, next);
}

// ── the one-time step ───────────────────────────────────────────────────────

/**
 * Sessions pinned before this update stay pinned, and that means more than it
 * did: their cards are on screen in every project. True once, for the launch
 * that has to bring them there. `count`: how many the notice tells of.
 */
export function takePinsOnScreen(count: number): boolean {
  if (typeof uiGet<unknown>(PINS_ON_SCREEN_KEY, undefined) === 'number') return false;
  toTell = Math.max(0, count);
  uiSet(PINS_ON_SCREEN_KEY, toTell);
  if (toTell > 0) emit();
  return toTell > 0;
}

/** "Got it". */
export function pinsNoticeRead(): void {
  toTell = 0;
  uiSet(PINS_ON_SCREEN_KEY, 0);
  emit();
}

/** How many sessions the one-time notice is about; 0 = there is none to show. */
export function usePinsNotice(): number {
  return React.useSyncExternalStore(
    subscribePinnedCards,
    () => toTell,
    () => 0
  );
}

/** Tests only. */
export function resetPinnedCardsForTests(value: PinnedCards = DEFAULT_PINNED_CARDS, px: number | null = null): void {
  current = value;
  width = px;
  toTell = 0;
  emit();
}

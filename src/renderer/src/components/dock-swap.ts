// What everything that moves panels of the main window's dock by itself has to
// agree on: is such a move going on, and what counts as the main window. Its own
// file because `grid-workspaces` (a switch of project) and `pinned-area` (the
// strip of pinned cards) need it of each other.
import type { DockviewApi } from 'dockview-react';

export type Pane = DockviewApi['groups'][number];

let swapping = false;

/**
 * Is the dock being rearranged by the app right now? A panel that goes while it
 * is was closed by nobody, and nothing read in between is an arrangement
 * anybody made.
 */
export const isSwapping = (): boolean => swapping;

export function during<T>(fn: () => T): T {
  const before = swapping;
  swapping = true;
  try {
    return fn();
  } finally {
    swapping = before;
  }
}

/** A grid came up: whatever the last one was in the middle of is over. */
export function resetSwapping(): void {
  swapping = false;
}

/**
 * `isConnected` too: a saved pop-out is a pane that says `grid` and stands in no
 * document at all until the dock's timer has opened its window. It is not in
 * the main window, and taking it for one that is would close the session's card.
 */
export const inMainWindow = (p: Pane): boolean => p.api.location.type === 'grid' && p.element.isConnected;

/** An empty pane can go, unless that would make the dock turn to a popped-out window. */
export function canGo(api: DockviewApi, pane: Pane): boolean {
  const others = api.groups.filter((g) => g !== pane);
  return api.activeGroup !== pane || others.every(inMainWindow);
}

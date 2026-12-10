// What a card has running in the background (#1752), kept current.
//
// `useBackgroundTasks(cardId)`: one card's list, for its tooltip and its
// background note. `useInBackground()`: the predicate a group's roll-up hands
// `waitRollup`, re-rendering when any card's list moves (the shape of
// `useWaitDismissed`).
import React from 'react';
import type { BackgroundTask } from '../../../shared/background-tasks';
import { sessionStore } from '../store/session-store';

const subscribe = (cb: () => void): (() => void) => sessionStore.subscribe(cb);

/** This card's background tasks; the same empty list for none. */
export function useBackgroundTasks(cardId: string | undefined): readonly BackgroundTask[] {
  return React.useSyncExternalStore(subscribe, () => sessionStore.backgroundTasksFor(cardId));
}

const readAll = (): ReadonlyMap<string, readonly BackgroundTask[]> => sessionStore.getState().backgroundTasks;
const inBackground = (id: string): boolean => sessionStore.isInBackground(id);

/** The predicate to hand `waitRollup`, kept current. */
export function useInBackground(): (id: string) => boolean {
  React.useSyncExternalStore(subscribe, readAll);
  return inBackground;
}

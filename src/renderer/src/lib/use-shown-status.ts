// The status a session's surfaces paint, with a held question told apart from
// an approval (#1351). See `shownStatus` in rail-view for why the two share a
// status in main and must not share a word on screen.
//
// ...and with a dismissed "waiting" shown as calm (#1413): the store's
// `isWaitDismissed`, read here so the tab, the card header, the rail row and
// the strip pill cannot disagree about one click.
//
// ...and with a finished turn whose background work is still running shown as
// "background" (#1752): the store's `isInBackground`, read here for the same
// reason.
//
// ...and with a review that came back to a calm session shown as "waiting for
// you" (issue 2341): the store's `getCalls`.
import React from 'react';
import { sessionStore } from '../store/session-store';
import { shownStatus } from './rail-view';

const subscribe = (cb: () => void): (() => void) => sessionStore.subscribe(cb);

export function useShownStatus<S extends string | undefined>(
  cardId: string | undefined,
  status: S
): S | 'needs-input' | 'idle' | 'background' | 'done' | 'closed' {
  const question = React.useSyncExternalStore(subscribe, () =>
    cardId !== undefined && status === 'needs-permission' ? sessionStore.hasHeldQuestion(cardId) : false
  );
  const dismissed = React.useSyncExternalStore(subscribe, () =>
    cardId !== undefined && status === 'done' ? sessionStore.isWaitDismissed(cardId) : false
  );
  // the LIST, not `isInBackground`: `status` is the caller's, and a surface
  // that is handed a status before the store has it must still agree with itself
  const background = React.useSyncExternalStore(subscribe, () =>
    cardId !== undefined && status === 'done' ? sessionStore.backgroundTasksFor(cardId).length > 0 : false
  );
  const reviewBack = React.useSyncExternalStore(subscribe, () =>
    cardId !== undefined && (status === 'idle' || status === 'done') ? sessionStore.getCalls().get(cardId) === 'waiting' : false
  );
  const pmClosed = React.useSyncExternalStore(subscribe, () => sessionStore.isPmShownClosed(cardId));
  return shownStatus(status, question, dismissed, background, reviewBack, pmClosed);
}

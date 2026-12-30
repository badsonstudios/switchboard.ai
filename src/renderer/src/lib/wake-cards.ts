// Opening a card's session again with nobody looking at it (issue 2148).
//
// After a relaunch a card starts its session when it is first shown. A PM
// session whose job was running, and its worker sessions, have to come back
// without that, so main asks for them. They go through the same queue as the
// cards on screen (`start-queue`): however many there are, a few start at a
// time. Nothing about the layout changes, and a card that is shown meanwhile
// starts itself; whichever is second is handed the session that is running.
import { errorText } from '../../../shared/error-text';
import { answered } from '../../../shared/ipc/refusal';
import { isSessionNotStarted } from '../../../shared/sessions';
import type { WakeCardRequest } from '../../../shared/started-sessions';
import { newSessionModeOf } from './new-session-mode';
import { pmHasStarted } from './hand-to-pm';
import { sessionStore } from '../store/session-store';
import { restoredStarts, type StartQueue } from './start-queue';

type Queue = Pick<StartQueue, 'hold' | 'request' | 'isWaiting' | 'subscribe'>;

type Woken = (cardId: string, liveId: string) => void;
const wokenListeners = new Set<Woken>();

/**
 * A card's session was opened again from here. A card that is on screen with
 * its old session ended has to take the new one over (issue 2172): left alone
 * it goes on saying "Session ended", and its Restart ends the new session.
 */
export function onCardWoken(cb: Woken): () => void {
  wokenListeners.add(cb);
  return () => void wokenListeners.delete(cb);
}

/** Behind the card's own start when that is waiting: one place in the line per card. */
function inTurn(queue: Queue, cardId: string, run: () => Promise<unknown>): void {
  if (!queue.isWaiting(cardId)) {
    queue.hold([cardId]);
    queue.request(cardId, run);
    return;
  }
  const off = queue.subscribe(() => {
    if (queue.isWaiting(cardId)) return;
    off();
    // not inside the queue's own round of telling
    void Promise.resolve().then(() => inTurn(queue, cardId, run));
  });
}

export function wakeCard(r: WakeCardRequest, queue: Queue = restoredStarts): void {
  const { cardId, folder, title } = r;
  const sessions = window.switchboard.sessions;
  inTurn(queue, cardId, async () => {
    // removed while it waited in line (issue 2380): there is nothing to open, and nobody waits for it
    if (sessionStore.wasDropped(cardId)) return;
    const wasClosed = sessionStore.getPresentation(cardId).keptClosed;
    try {
      const record = answered(
        await sessions.create({
          cardId,
          folder,
          title,
          // the card keeps its own mode; this is what every restored card says
          autonomy: newSessionModeOf(undefined),
          ...(r.onlyResume ? { onlyResume: true } : {}),
        })
      );
      if (record && !isSessionNotStarted(record)) {
        // the user closed or removed it while it came up: it ends again (issue 2316)
        const closed = !wasClosed && sessionStore.getPresentation(cardId).keptClosed;
        if (closed || sessionStore.wasDropped(cardId)) return void sessions.closeCard(cardId);
        pmHasStarted(cardId);
        sessionStore.setPresentation(cardId, { suspended: false });
        sessionStore.clearCardNotStarted(cardId);
        sessionStore.mapLiveToCard(record.id, cardId);
        for (const cb of [...wokenListeners]) cb(cardId, record.id);
      }
    } catch (err) {
      console.warn(`[sessions] ${cardId} could not be opened again: ${errorText(err)}`);
    } finally {
      // main sees for itself whether it is running
      void Promise.resolve(sessions.wakeCardDone?.(cardId)).catch(() => undefined);
    }
  });
}

let off: (() => void) | undefined;

/** The layout is back, so cards can be started: from here on, the ones main asks for are. */
export function startWaking(): void {
  const sessions = window.switchboard?.sessions;
  if (!sessions?.wakeReady || !sessions.onWakeCard) return;
  off?.();
  off = sessions.onWakeCard((r) => wakeCard(r));
  void sessions
    .wakeReady()
    .then((list) => {
      const waiting = answered(list);
      if (Array.isArray(waiting)) for (const r of waiting) wakeCard(r);
    })
    .catch((err: unknown) => console.warn(`[sessions] asking what to open again failed: ${errorText(err)}`));
}

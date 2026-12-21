// A session's name in an AI reply, as a link to it (issue 1693): the React half.
//
// The pass that finds the names is `decorateFeedSessions` (`feed-paths.ts`),
// beside the one that finds paths; which card a name means and how it is
// brought forward is `session-link.ts`, shared with the mention chip (issue
// 1705). This only joins them to a reply: which words to draw with, when to
// draw again, and what a click, an Enter or a hover does.
//
// ── WHEN A REPLY IS DRAWN AGAIN ────────────────────────────────────────────
//
// When the answer for a name it spells changes: a card with that name opens,
// closes, is renamed or recoloured, or its session exits. NOT when a card goes
// from working to waiting, which happens many times a turn: the hover is
// rewritten from the live list when the pointer arrives instead
// (`refreshFeedSessionTitle`). The session list changes on every status move,
// so the part of it a link shows is signed ONCE per change, here, and a reply
// only looks at its own text when that signature moved.
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  FEED_SESSION_ATTR,
  feedSessionsKey,
  refreshFeedSessionTitle,
  type DecorateFeedSessionsOptions,
  type FeedLinkableSession,
  type FeedSessionLabels,
} from './feed-paths';
import { openSessionLink, sessionExited } from './session-link';
import { presentStatus } from './rail-view';
import { sessionStore } from '../store/session-store';

/** The words a session link is drawn with. */
export function useFeedSessionLabels(): FeedSessionLabels {
  const { t } = useTranslation();
  return React.useMemo(
    () => ({
      title: (name: string, folder: string | undefined, state: string) =>
        folder
          ? t('feedView.sessionLink.replyTitle', { name, folder, state })
          : t('feedView.sessionLink.replyTitleNoFolder', { name, state }),
      state: (status: string | undefined) => t(presentStatus(status).shortKey),
      exited: t('feedView.sessionLink.exited'),
    }),
    [t]
  );
}

// What a link shows of each card, signed once per list: the store hands out a
// new list on every status move, and most of those moves change none of it.
let signedList: readonly FeedLinkableSession[] | null = null;
let signature = '';
function signatureOf(list: readonly FeedLinkableSession[]): string {
  if (list !== signedList) {
    signedList = list;
    signature = JSON.stringify(list.map((s) => [s.id, s.title, s.accent ?? '', sessionExited(s) ? 'x' : '']));
  }
  return signature;
}

// ── ONE STORE SUBSCRIPTION, NOT ONE PER BLOCK (issue 2041) ──────────────────
//
// Every block in every feed calls the hook below, and each used to subscribe to
// the session store itself. With eight cards at the 1,000-block cap that is
// 8,000 store listeners, and EVERY store change ran all of them: a session
// switch makes two (the active card, the card list), a streaming turn makes
// one per status move. The per-block answer only moves when the signature
// does, so the signature is watched once, here, and the blocks are told only
// when it moved. A block that is not a finished AI reply (`on` false) does not
// listen at all: its answer is always ''.
const signatureListeners = new Set<() => void>();
let offStore: (() => void) | null = null;
let notifiedSignature = '';

function onStoreChange(): void {
  const sig = signatureOf(sessionStore.getState().sessions);
  if (sig === notifiedSignature) return;
  notifiedSignature = sig;
  for (const l of [...signatureListeners]) {
    try {
      l();
    } catch (err) {
      // one block's listener must not cost the others their update
      console.error('[feed-session-links] listener threw', err);
    }
  }
}

function subscribeSignature(listener: () => void): () => void {
  if (offStore === null) {
    notifiedSignature = signatureOf(sessionStore.getState().sessions);
    offStore = sessionStore.subscribe(onStoreChange);
  }
  signatureListeners.add(listener);
  return () => {
    signatureListeners.delete(listener);
    if (signatureListeners.size === 0 && offStore !== null) {
      offStore();
      offStore = null;
    }
  };
}

const listenToNothing = (): (() => void) => () => {};

/** Test seam: how many blocks are listening for a signature change. */
export function feedSessionLinkListenersForTest(): number {
  return signatureListeners.size;
}

export interface FeedSessionLinks {
  /** changes when this reply's links would draw differently: a dependency of the pass */
  readonly key: string;
  /** the pass's options, read when it runs; undefined = no session links here */
  readonly options: () => DecorateFeedSessionsOptions | undefined;
  /** the words, for the hover */
  readonly labels: FeedSessionLabels;
}

/**
 * Session links for one reply. `on` is false for anything but a finished
 * reply from the AI; `self` is the card the reply is in.
 */
export function useFeedSessionLinks(text: string, on: boolean, self: string | undefined): FeedSessionLinks {
  const labels = useFeedSessionLabels();
  const memo = React.useRef({ signature: '', text: '', key: '', fresh: false });
  const read = React.useCallback((): string => {
    if (!on) return '';
    const list = sessionStore.getState().sessions;
    const sig = signatureOf(list);
    const m = memo.current;
    if (!m.fresh || m.signature !== sig || m.text !== text) {
      memo.current = { signature: sig, text, key: feedSessionsKey(text, list), fresh: true };
    }
    return memo.current.key;
  }, [on, text]);
  const subscribe = on ? subscribeSignature : listenToNothing;
  const key = React.useSyncExternalStore(subscribe, read, () => '');
  const options = React.useCallback((): DecorateFeedSessionsOptions | undefined => {
    if (!on || key === '') return undefined;
    return { sessions: sessionStore.getState().sessions, labels, ...(self === undefined ? {} : { self }) };
  }, [on, key, labels, self]);
  return React.useMemo(() => ({ key, options, labels }), [key, options, labels]);
}

/** The session link an event landed on, if it landed on one. Not `instanceof`: a popout is another document. */
function linkAt(target: EventTarget | null): HTMLElement | null {
  return (target as Element | null)?.closest?.<HTMLElement>(`[${FEED_SESSION_ATTR}]`) ?? null;
}

/**
 * A click or an Enter on a session link: bring its card forward. TRUE when
 * the event was on one (the caller stops there), whether or not the card is
 * still open; a card closed since the link was drawn does nothing.
 */
export function answerFeedSessionLink(target: EventTarget | null, via: string): boolean {
  const link = linkAt(target);
  if (link === null) return false;
  openSessionLink(link.getAttribute(FEED_SESSION_ATTR) ?? '', via);
  return true;
}

/** The pointer arrived on a session link: say how that session is NOW. */
export function refreshFeedSessionHover(target: EventTarget | null, labels: FeedSessionLabels): void {
  const link = linkAt(target);
  if (link !== null) refreshFeedSessionTitle(link, sessionStore.getState().sessions, labels);
}

// The session view's "New since you last looked" line and its "Where I left
// off" button (issue 1871). The rules are `left-off.ts`; this hook wires them
// to the Feed so the Feed itself takes a handful of lines.
//
// FAIL-OPEN (P6). Everything here only ever ADDS a line and a button: it never
// moves the view on its own (only the button does, when pressed), and every
// DOM read is guarded. If any of it throws or finds nothing, the Feed is
// exactly what it was before.
//
// A POPPED-OUT CARD GETS IT TOO. Nothing here is mounted at the root of the
// app: the line, the button and the listeners all live in the Feed, and the
// window listened to is the one the Feed's own scroller is in NOW
// (`ownerDocument.defaultView`, re-read after every commit, so a panel moved
// into a popout without a remount is followed there). In a popout "looking"
// means that window has the focus. No `instanceof` anywhere: across windows
// it is false.
//
// NO LAYOUT READS ON SCROLL (#740). Where the line is against the view comes
// from an `IntersectionObserver` built from the line's own window, with the
// scroller as its root; the scroll handler only notes that the user scrolled.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { FeedBlockDto } from './feed';
import { isPrompt } from './reply-folds';
import { TAIL_SLACK } from './feed-pin';
import { sessionStore } from '../store/session-store';
import { getLeftOffMarker, subscribeLeftOffMarker } from './left-off-pref';
import {
  arrivedSince,
  getLeftAt,
  leftAtOnLeave,
  leftOffScrollTop,
  lineSide,
  newestSeq,
  placeLeftOff,
  setLeftAt,
  type LeftOffPlace,
} from './left-off';

export interface LeftOffInput {
  sessionId: string;
  /** the card, for "is it the one in front" */
  cardId?: string;
  /** the panel is shown (dockview's own idea) */
  visible: boolean;
  /** the whole list */
  blocks: readonly FeedBlockDto[];
  /** what the verbosity filter left */
  visibleBlocks: readonly FeedBlockDto[];
  /** what the view draws, after every fold */
  rendered: readonly FeedBlockDto[];
  /** the Feed's counter of whole-list REPLACEMENTS: the backlog arriving is
   *  the first, a reset or a new session every one after it */
  conversation: number;
  /** what the Feed hands over of its stick-to-the-tail rule */
  pin: {
    pinned: React.MutableRefObject<boolean>;
    scroller: React.RefObject<HTMLDivElement | null>;
    lastTop: React.MutableRefObject<number>;
    knownTop: React.MutableRefObject<number>;
    noteUnpin: (cause: string, delta: number, away: number) => void;
    syncOffTail: () => void;
  };
}

export interface LeftOff {
  /** the line, if it belongs at block `seq` in slot `at`; otherwise null */
  lineAt: (seq: number, at: 'before' | 'fold') => React.ReactNode;
  /** show "Where I left off": there is a line and it is off screen */
  button: boolean;
  /** the line is BELOW the view (you had scrolled up before you left): the arrow points down */
  down: boolean;
  /** what the button does */
  goTo: () => void;
  /** the Feed's scroll handler calls this; `userDriven` is the pin rule's verdict */
  onScroll: (userDriven: boolean) => void;
}

interface Marker {
  /** the last block seen before leaving: the line goes after it */
  seq: number;
  /** the newest block when the line was drawn: a prompt after this is "your next message" */
  since: number;
}

type Side = ReturnType<typeof lineSide>;

/** How recent a user scroll must be for the line coming on screen to count as read. */
const USER_SCROLL_MS = 1_000;

/** The two hairlines either side of the words: the theme's button colour,
 *  faded by mixing rather than by `opacity` (#1211: nothing is dimmed by
 *  fading its box), so the line is findable without shouting (P3). */
const LEFT_OFF_RULE: React.CSSProperties = {
  flex: 1,
  borderBlockStart: '1px solid color-mix(in srgb, var(--btn-primary-bg) 55%, transparent)',
};

/** "Is this card the one in front?" A popped-out card is in front in its own window. */
function frontSnapshot(cardId: string | undefined): boolean {
  if (!cardId) return true;
  try {
    const active = sessionStore.getState().activeCard;
    // nothing chosen yet (a fresh start): whatever is on screen is what is looked at
    return active === null || active === cardId || sessionStore.getPresentation(cardId).poppedOut;
  } catch {
    return true; // fail-open: as if looking, which draws nothing new
  }
}

export function useLeftOff(input: LeftOffInput): LeftOff {
  const { t } = useTranslation();
  const { sessionId, cardId, pin } = input;
  const enabled = React.useSyncExternalStore(subscribeLeftOffMarker, getLeftOffMarker);
  const subscribeStore = React.useCallback((fn: () => void) => sessionStore.subscribe(fn), []);
  const front = React.useSyncExternalStore(subscribeStore, () => frontSnapshot(cardId));

  // THE WINDOW THE FEED IS IN, re-read after every commit: one comparison, and
  // a panel dockview moved into a popout without remounting is followed.
  const [win, setWin] = React.useState<Window | null>(null);
  React.useLayoutEffect(() => {
    const now = pin.scroller.current?.ownerDocument?.defaultView ?? null;
    if (now !== win) setWin(now);
  });

  // THE WINDOW'S FOCUS, from events only. Assumed on at mount: a Feed mounts
  // because somebody did something. Any key or press in the window counts as
  // being there again, as it does for #1219 (`seen.ts`), so a blur the window
  // never got the matching focus for cannot switch this off for good.
  const [focused, setFocused] = React.useState(true);
  React.useEffect(() => {
    if (!win) return;
    const on = (): void => setFocused(true);
    const off = (): void => setFocused(false);
    win.addEventListener('focus', on);
    win.addEventListener('blur', off);
    win.addEventListener('pointerdown', on, { capture: true, passive: true });
    win.addEventListener('keydown', on, { capture: true, passive: true });
    return () => {
      try {
        win.removeEventListener('focus', on);
        win.removeEventListener('blur', off);
        win.removeEventListener('pointerdown', on, { capture: true });
        win.removeEventListener('keydown', on, { capture: true });
      } catch {
        // a popout the OS already took: nothing left to detach from
      }
    };
  }, [win]);

  const loaded = input.conversation > 0;
  const looking = enabled && input.visible && front && focused;
  const lookingRef = React.useRef(looking);
  lookingRef.current = looking;

  const [marker, setMarker] = React.useState<Marker | null>(null);
  const markerRef = React.useRef(marker);
  markerRef.current = marker;
  const blocksRef = React.useRef(input.blocks);
  blocksRef.current = input.blocks;
  /** null until the backlog is in: before that there is no position to keep */
  const wasLooking = React.useRef<boolean | null>(null);
  /** the line has been on screen under the reader's own scrolling, or the button put it there */
  const seen = React.useRef(false);
  /** when the user last scrolled the conversation themselves */
  const userScrollAt = React.useRef(0);
  /** where the line is against the view; null until the observer has said */
  const [side, setSide] = React.useState<Side | null>(null);

  /** remember where you are leaving from */
  const leave = React.useCallback((): void => {
    const list = blocksRef.current;
    setLeftAt(sessionId, leftAtOnLeave(markerRef.current?.seq ?? null, list), list);
  }, [sessionId]);

  // THE LIST WAS REPLACED after it first arrived (a `/clear`, a rebind, another
  // session in the card): seqs start again, so any position is meaningless.
  const firstConversation = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (!loaded) return;
    if (firstConversation.current === null) {
      firstConversation.current = input.conversation;
      return;
    }
    if (input.conversation === firstConversation.current) return;
    firstConversation.current = input.conversation;
    setLeftAt(sessionId, null);
    setMarker(null);
    // the new list is being looked at, or not, from NOW — so the next leave
    // is recorded and the next return is a return (review: null here lost one)
    wasLooking.current = lookingRef.current;
  }, [input.conversation, loaded, sessionId]);

  // LEAVING AND COMING BACK.
  React.useEffect(() => {
    if (!loaded) return;
    const prev = wasLooking.current;
    wasLooking.current = looking;
    if (prev === looking) return;
    if (looking) {
      const list = blocksRef.current;
      const left = getLeftAt(sessionId, list);
      setLeftAt(sessionId, null);
      seen.current = false;
      setMarker(left !== null && arrivedSince(left, list) ? { seq: left, since: newestSeq(list) ?? left } : null);
    } else if (prev === true) {
      leave();
    }
    // (prev null and not looking: never looked at, so nothing to come back to)
  }, [looking, loaded, sessionId, leave]);

  // The Feed is unmounted when its card shows another tab: that is leaving too.
  React.useEffect(() => {
    return () => {
      if (wasLooking.current === true) leave();
    };
  }, [leave]);

  // Off in Settings: nothing drawn, nothing kept.
  React.useEffect(() => {
    if (enabled) return;
    setMarker(null);
    setLeftAt(sessionId, null);
  }, [enabled, sessionId]);

  // YOUR NEXT MESSAGE takes the line away: a prompt newer than the line,
  // arriving while you are looking. From the end, and only as far as `since`.
  React.useEffect(() => {
    if (!marker || !looking) return;
    const list = input.blocks;
    for (let i = list.length - 1; i >= 0 && list[i].seq > marker.since; i -= 1) {
      if (isPrompt(list[i])) {
        setMarker(null);
        return;
      }
    }
  }, [input.blocks, marker, looking]);

  const place: LeftOffPlace =
    enabled && marker ? placeLeftOff(marker.seq, input.visibleBlocks, input.rendered, marker.since) : null;

  // WHERE THE LINE IS, from an observer on the line itself. A callback ref, so
  // a line drawn in a new place (a new element) is observed afresh.
  const lineEl = React.useRef<HTMLDivElement | null>(null);
  const observer = React.useRef<IntersectionObserver | null>(null);
  const lineRef = React.useCallback(
    (el: HTMLDivElement | null): void => {
      observer.current?.disconnect();
      observer.current = null;
      lineEl.current = el;
      if (!el) {
        setSide(null);
        return;
      }
      const root = pin.scroller.current;
      // the observer must come from the window the line is in (a popout is a
      // second document); a window without one (jsdom) leaves the side unknown
      const IO = el.ownerDocument?.defaultView?.IntersectionObserver;
      if (!root || !IO) return;
      try {
        const io = new IO(
          (entries) => {
            const e = entries[entries.length - 1];
            const view = e?.rootBounds;
            if (!e || !view || view.height === 0) return; // hidden panel: says nothing
            const now = lineSide(e.boundingClientRect, view);
            if (now === 'in' && Date.now() - userScrollAt.current <= USER_SCROLL_MS) seen.current = true;
            // READ AND SCROLLED PAST: it has done its job
            if (now === 'above' && seen.current) {
              setMarker(null);
              return;
            }
            setSide(now);
          },
          { root, threshold: 0 }
        );
        io.observe(el);
        observer.current = io;
      } catch {
        // fail-open: the button shows whenever there is a line
      }
    },
    [pin.scroller]
  );
  React.useEffect(() => {
    return () => observer.current?.disconnect();
  }, []);

  const onScroll = React.useCallback((userDriven: boolean): void => {
    if (userDriven) userScrollAt.current = Date.now();
  }, []);

  // a ref, so the button's handler keeps one identity across renders
  const pinRef = React.useRef(pin);
  pinRef.current = pin;
  const goTo = React.useCallback((): void => {
    const p = pinRef.current;
    const el = p.scroller.current;
    const line = lineEl.current;
    if (!el || !line) return;
    // the same unpin a find jump makes: you asked to read here, so new output
    // must not drag you back down, and "Jump to latest" is the way back
    if (p.pinned.current) p.noteUnpin('left-off', 0, 0);
    p.pinned.current = false;
    try {
      const offset = line.getBoundingClientRect().top - el.getBoundingClientRect().top;
      el.scrollTop = leftOffScrollTop(el.scrollTop, offset, el.clientHeight);
    } catch {
      return;
    }
    // where it landed is the reading position (and the bookkeeping, so the
    // scroll event this write fires reads as "nobody moved")
    p.lastTop.current = el.scrollTop;
    p.knownTop.current = el.scrollTop;
    // a line near the tail lands ON the tail: follow the conversation again
    // there, as landing within the slack by hand does (review)
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= TAIL_SLACK) p.pinned.current = true;
    seen.current = true;
    setSide('in');
    p.syncOffTail();
    // the button removes itself; the conversation catches the focus, as it
    // does for "Jump to latest" (§5.32)
    el.focus({ preventScroll: true });
  }, []);

  const line = (
    <div
      ref={lineRef}
      data-feed-left-off=""
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        marginBlock: 8,
        marginInline: 10,
        color: 'var(--muted)',
        fontSize: 10.5,
        fontFamily: 'var(--font-ui)',
      }}
    >
      <span style={LEFT_OFF_RULE} />
      {t('feedView.leftOffLine')}
      <span style={LEFT_OFF_RULE} />
    </div>
  );
  const lineAt = (seq: number, at: 'before' | 'fold'): React.ReactNode =>
    place && place.seq === seq && place.at === at ? line : null;

  return { lineAt, button: place !== null && side !== 'in', down: side === 'below', goTo, onScroll };
}

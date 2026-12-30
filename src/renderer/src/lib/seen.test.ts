// @vitest-environment jsdom
// "I looked at it" (#1219): the three ways a finished session stops being
// counted, and the one thing that must never clear by being looked at.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { sessionStore } from '../store/session-store';
import type { EventDto } from '../model/types';
import {
  canMarkSeen,
  dismissWaiting,
  installSeenWatch,
  isDismissClick,
  markAllSeen,
  noteBroughtForward,
  markSeen,
  SEEN_INPUT_WINDOW_MS,
  seenWhileWatching,
} from './seen';

const ev = (id: number, sessionId: string, kind: EventDto['kind']): EventDto =>
  ({ id, sessionId, kind, at: '2026-10-10T00:00:00.000Z' });

let ack: ReturnType<typeof vi.fn<(id: string) => Promise<void>>>;
let off: (() => void) | null = null;
let focused = true;

/** a click somewhere in the window that is NOT the card: the list, a menu */
const press = (): void => {
  window.dispatchEvent(new Event('pointerdown'));
};

/** the body of the card in front, as dockview draws it */
function cardBody(): HTMLElement {
  document.body.innerHTML =
    '<div class="dv-groupview dv-active-group"><div class="dv-tabs-container"><button id="tab"></button></div>' +
    '<div class="dv-content-container"><textarea id="composer"></textarea></div></div>' +
    '<div class="dv-groupview"><div class="dv-content-container"><textarea id="other"></textarea></div></div>';
  return document.getElementById('composer')!;
}
const touch = (el: Element, kind = 'keydown'): void => {
  el.dispatchEvent(new Event(kind, { bubbles: true }));
};

beforeEach(() => {
  ack = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve());
  (window as unknown as { switchboard: unknown }).switchboard = { events: { ack } };
  focused = true;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  sessionStore.setEvents([]);
  sessionStore.setActiveCard(null);
  for (const [live, card] of [
    ['live-a', 'a'],
    ['live-b', 'b'],
    ['live-c', 'c'],
  ]) {
    sessionStore.mapLiveToCard(live, card);
  }
});

afterEach(() => {
  off?.();
  off = null;
  sessionStore.setEvents([]);
  sessionStore.setActiveCard(null);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('finished in front of you: visible is not seen', () => {
  const now = 1_000_000;
  it('counts as seen with the window focused and used in the last minute', () => {
    expect(seenWhileWatching({ windowFocused: true, lastInputAt: now - 5_000, now })).toBe(true);
    expect(
      seenWhileWatching({ windowFocused: true, lastInputAt: now - SEEN_INPUT_WINDOW_MS, now })
    ).toBe(true);
  });

  it('does not when you are away: on screen is not looked at', () => {
    expect(
      seenWhileWatching({ windowFocused: true, lastInputAt: now - SEEN_INPUT_WINDOW_MS - 1, now })
    ).toBe(false);
    expect(seenWhileWatching({ windowFocused: true, lastInputAt: null, now })).toBe(false);
  });

  it('does not when another application has the keyboard', () => {
    expect(seenWhileWatching({ windowFocused: false, lastInputAt: now - 5_000, now })).toBe(false);
  });

  it('a click a moment ago is proof enough, whatever focus says in that instant', () => {
    // the click that brings the window forward lands before focus does
    expect(seenWhileWatching({ windowFocused: false, lastInputAt: now - 200, now })).toBe(true);
  });
});

describe('marking as seen', () => {
  it('acknowledges the finished session on that card, by its live id', () => {
    sessionStore.setEvents([ev(1, 'live-a', 'done'), ev(2, 'live-b', 'done')]);
    markSeen('a');
    expect(ack.mock.calls).toEqual([['live-a']]);
  });

  it.each(['needs-permission', 'needs-input', 'crashed'] as const)(
    'NEVER acknowledges a %s: only finished work clears by being looked at',
    (kind) => {
      sessionStore.setEvents([ev(1, 'live-a', kind)]);
      markSeen('a');
      expect(ack).not.toHaveBeenCalled();
    }
  );

  it('is a no-op for a calm card, an unknown one, and no card', () => {
    sessionStore.setEvents([ev(1, 'live-a', 'ready')]);
    markSeen('a');
    markSeen('nobody');
    markSeen(null);
    expect(ack).not.toHaveBeenCalled();
  });

  it('the "N finished" button clears every finished session and nothing else', () => {
    sessionStore.setEvents([
      ev(1, 'live-a', 'done'),
      ev(2, 'live-b', 'needs-permission'),
      ev(3, 'live-c', 'done'),
    ]);
    markAllSeen();
    expect(ack.mock.calls.map((c) => c[0]).sort()).toEqual(['live-a', 'live-c']);
  });
});

describe('dismissing "waiting" (#1413): one action for the word, Mark as seen and N finished', () => {
  beforeEach(() => {
    sessionStore.setSessions([
      { id: 'a', title: 'a', folder: 'C:/a', status: 'done' },
      { id: 'b', title: 'b', folder: 'C:/b', status: 'needs-permission' },
      { id: 'c', title: 'c', folder: 'C:/c', status: 'done' },
    ]);
  });
  afterEach(() => {
    sessionStore.setSessions([]);
  });

  it('acknowledges the finished turn AND dismisses the tint', () => {
    sessionStore.setEvents([ev(1, 'live-a', 'done')]);
    dismissWaiting('a');
    expect(ack.mock.calls).toEqual([['live-a']]);
    expect(sessionStore.isWaitDismissed('a')).toBe(true);
    expect(sessionStore.getFinishedCards().has('a')).toBe(false);
  });

  it('dismisses a waiting session that was already looked at (nothing left to acknowledge)', () => {
    sessionStore.setEvents([ev(1, 'live-a', 'ready')]);
    dismissWaiting('a');
    expect(ack).not.toHaveBeenCalled();
    expect(sessionStore.isWaitDismissed('a')).toBe(true);
  });

  it('never dismisses an approval', () => {
    sessionStore.setEvents([ev(2, 'live-b', 'needs-permission')]);
    dismissWaiting('b');
    expect(sessionStore.isWaitDismissed('b')).toBe(false);
    expect(ack).not.toHaveBeenCalled();
  });

  // issue 2334: what could only be dismissed in the Events panel
  it.each(['crashed', 'looping', 'dispatch-result'] as const)(
    'takes a %s out of the counts, and never the approval beside it',
    (kind) => {
      const seen = vi.fn(() => Promise.resolve());
      (window as unknown as { switchboard: unknown }).switchboard = { events: { ack, seen } };
      sessionStore.setEvents([ev(5, 'live-b', kind), ev(2, 'live-b', 'needs-permission'), ev(6, 'live-c', kind)]);
      expect(canMarkSeen('b')).toBe(true);
      dismissWaiting('b');
      expect(seen.mock.calls).toEqual([[5]]);
      // what main answers with
      sessionStore.setEvents([{ ...ev(5, 'live-b', kind), seen: true }, ev(2, 'live-b', 'needs-permission')]);
      expect(sessionStore.getCalls().get('b')).toBe('needs');
      expect(canMarkSeen('b')).toBe(false);
    }
  );

  it('is not offered where there is nothing to mark: an approval, a calm card, no card', () => {
    sessionStore.setSessions([]);
    sessionStore.setEvents([ev(2, 'live-b', 'needs-permission')]);
    expect([canMarkSeen('b'), canMarkSeen('a'), canMarkSeen(null)]).toEqual([false, false, false]);
  });

  it('"N finished" dismisses every finished one', () => {
    sessionStore.setEvents([ev(1, 'live-a', 'done'), ev(3, 'live-c', 'done')]);
    markAllSeen();
    expect(sessionStore.isWaitDismissed('a')).toBe(true);
    expect(sessionStore.isWaitDismissed('c')).toBe(true);
    expect(sessionStore.getFinishedCards().size).toBe(0);
  });

  it('LOOKING is not dismissing: the watch clears the finished count and leaves the word', () => {
    // Dan's call on #1413: selecting a waiting tab does not clear "waiting"
    sessionStore.setEvents([ev(1, 'live-a', 'done')]);
    markSeen('a');
    expect(ack.mock.calls).toEqual([['live-a']]);
    expect(sessionStore.isWaitDismissed('a')).toBe(false);
    expect(sessionStore.canDismissWait('a')).toBe(true);
  });

  it('knows a click on the word from a click on the row', () => {
    document.body.innerHTML =
      '<button id="row"><span id="name">a</span><span id="word" data-dismiss-waiting="row">waiting</span></button>';
    expect(isDismissClick(document.getElementById('word'))).toBe(true);
    expect(isDismissClick(document.getElementById('name'))).toBe(false);
    expect(isDismissClick(null)).toBe(false);
  });
});

describe('the watch: three ways of looking', () => {
  it('1. you GO to it: a click, then the card in front changes', () => {
    off = installSeenWatch();
    sessionStore.setEvents([ev(1, 'live-b', 'done')]);
    sessionStore.setActiveCard('a');
    expect(ack).not.toHaveBeenCalled();
    press(); // the click on b's row or tab
    sessionStore.setActiveCard('b');
    expect(ack.mock.calls).toEqual([['live-b']]);
  });

  it('...but a card that came forward with NOBODY THERE has not been looked at', () => {
    // "always jump to it" brings a finished session to the front; closing a
    // card puts its neighbour there. With no input in the window, nobody saw.
    // (With somebody using the window, closing a card and landing on its
    // neighbour does count: closing was their move. A jump the app made by
    // itself does not: see the #1258 tests below.)
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    sessionStore.setEvents([ev(1, 'live-b', 'done')]);
    sessionStore.setActiveCard('b');
    expect(ack).not.toHaveBeenCalled();
  });

  it('2. you TOUCH it: a click or a key in the card already in front', () => {
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    sessionStore.setEvents([ev(1, 'live-a', 'done')]);
    expect(ack).not.toHaveBeenCalled(); // finished while you were away
    touch(cardBody());
    expect(ack.mock.calls).toEqual([['live-a']]);
  });

  it('...INSIDE it: a click on the list, a tab or another card is not touching it', async () => {
    // the first version cleared on any input in the window, which cleared a
    // session while its own "Mark as seen" menu was still opening
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    cardBody();
    // long enough ago that "you were just here" does not apply
    vi.setSystemTime(1_800_000_000_000 + SEEN_INPUT_WINDOW_MS * 2);
    focused = false;
    sessionStore.setEvents([ev(1, 'live-a', 'done')]);
    press();
    touch(document.getElementById('tab')!, 'pointerdown');
    touch(document.getElementById('other')!, 'pointerdown');
    expect(ack).not.toHaveBeenCalled();
    // a scroll in the card is reading it
    touch(document.getElementById('composer')!, 'wheel');
    expect(ack.mock.calls).toEqual([['live-a']]);
  });

  it('a card popped out into its own window is not cleared by input in THIS one', () => {
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    sessionStore.setPresentation('a', { poppedOut: true });
    try {
      press();
      sessionStore.setEvents([ev(1, 'live-a', 'done')]);
      touch(cardBody());
      expect(ack).not.toHaveBeenCalled();
    } finally {
      sessionStore.setPresentation('a', { poppedOut: false });
    }
  });

  // #1258. The owner: "it only showed for a fraction of a second, then
  // disappeared again." Under the default setting a session that finishes in
  // a pane beside yours makes itself the card in front, and that used to be
  // read as you going to it.
  it('a card the APP brought forward is not one you went to, even while you are typing', () => {
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    press(); // you are here, busy in a
    sessionStore.setEvents([ev(1, 'live-b', 'done')]);
    noteBroughtForward('b'); // "jump if its card is on screen"
    sessionStore.setActiveCard('b');
    expect(ack).not.toHaveBeenCalled();
    // ...and another session's event a moment later does not clear it either
    sessionStore.setEvents([ev(1, 'live-b', 'done'), ev(2, 'live-c', 'done')]);
    expect(ack).not.toHaveBeenCalled();
  });

  it('...until you TOUCH it', () => {
    off = installSeenWatch();
    const box = cardBody();
    sessionStore.setActiveCard('a');
    press();
    sessionStore.setEvents([ev(1, 'live-b', 'done')]);
    noteBroughtForward('b');
    sessionStore.setActiveCard('b');
    expect(ack).not.toHaveBeenCalled();
    touch(box);
    expect(ack.mock.calls).toEqual([['live-b']]);
  });

  it('...or go somewhere else and come back to it yourself', () => {
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    press();
    sessionStore.setEvents([ev(1, 'live-b', 'done')]);
    noteBroughtForward('b');
    sessionStore.setActiveCard('b');
    press();
    sessionStore.setActiveCard('a'); // back to what you were doing
    expect(ack).not.toHaveBeenCalled();
    press();
    sessionStore.setActiveCard('b'); // and now you go and look
    expect(ack.mock.calls).toEqual([['live-b']]);
  });

  it('a session that finishes in a card the app had already brought forward is not seen either', () => {
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    press();
    noteBroughtForward('b'); // it asked a question and jumped forward
    sessionStore.setActiveCard('b');
    sessionStore.setEvents([ev(1, 'live-b', 'done')]); // then finished, untouched
    expect(ack).not.toHaveBeenCalled();
  });

  // Found in review: the mark had no way off a card that was ALREADY in
  // front, so its next turn finished in front of its owner and was counted.
  it('the card you are already in is never marked as brought forward', () => {
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    press();
    noteBroughtForward('a'); // it asked, and "jumped" to where it already was
    sessionStore.setEvents([ev(1, 'live-a', 'done')]);
    expect(ack.mock.calls).toEqual([['live-a']]);
  });

  it('touching a card takes the mark off before anything has finished', () => {
    off = installSeenWatch();
    const box = cardBody();
    sessionStore.setActiveCard('a');
    noteBroughtForward('b'); // it asked a question and came forward
    sessionStore.setActiveCard('b');
    touch(box); // you answer it: nothing is finished yet
    sessionStore.setEvents([ev(1, 'live-b', 'done')]); // and now it finishes, in front of you
    expect(ack.mock.calls).toEqual([['live-b']]);
  });

  it('3. it finishes IN FRONT OF YOU while you are using the window', () => {
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    press(); // you are here
    sessionStore.setEvents([ev(1, 'live-a', 'done')]);
    expect(ack.mock.calls).toEqual([['live-a']]);
  });

  it('...not while the window is in the background', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    press();
    // ten seconds later you are in another application
    vi.setSystemTime(1_800_000_010_000);
    focused = false;
    sessionStore.setEvents([ev(1, 'live-a', 'done')]);
    expect(ack).not.toHaveBeenCalled();
  });

  it('...and not when you stepped away more than a minute ago', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    press();
    vi.setSystemTime(1_800_000_000_000 + SEEN_INPUT_WINDOW_MS + 1000);
    sessionStore.setEvents([ev(1, 'live-a', 'done')]);
    expect(ack).not.toHaveBeenCalled();
  });

  it('finished while you were away: ANOTHER session speaking up does not clear it', () => {
    // you come back, click somewhere that is not the card, and a different
    // session's event lands a moment later. Nothing happened to this card.
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    focused = false;
    sessionStore.setEvents([ev(1, 'live-a', 'done')]);
    focused = true;
    vi.setSystemTime(1_800_000_000_000 + SEEN_INPUT_WINDOW_MS * 2);
    press();
    sessionStore.setEvents([ev(1, 'live-a', 'done'), ev(2, 'live-b', 'needs-input')]);
    sessionStore.setEvents([ev(1, 'live-a', 'done'), ev(3, 'live-c', 'done')]);
    expect(ack).not.toHaveBeenCalled();
  });

  it('a session finishing somewhere ELSE is not seen by your being busy here', () => {
    off = installSeenWatch();
    sessionStore.setActiveCard('a');
    press();
    sessionStore.setEvents([ev(1, 'live-b', 'done')]);
    expect(ack).not.toHaveBeenCalled();
  });

  it('looking at a session holding a PERMISSION clears nothing', () => {
    off = installSeenWatch();
    sessionStore.setEvents([ev(1, 'live-b', 'needs-permission')]);
    press();
    sessionStore.setActiveCard('b');
    touch(cardBody());
    expect(ack).not.toHaveBeenCalled();
  });

  it('stops when torn down', () => {
    off = installSeenWatch();
    off();
    off = null;
    sessionStore.setActiveCard('a');
    sessionStore.setEvents([ev(1, 'live-a', 'done')]);
    press();
    expect(ack).not.toHaveBeenCalled();
  });
});

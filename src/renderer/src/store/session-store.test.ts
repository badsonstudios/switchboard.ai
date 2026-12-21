import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SessionStore } from './session-store';
import { EventDto, RailGroup, RailSession } from '../model/types';
import { DEFAULT_PRESENTATION } from '../lib/presentation';
import { DEFAULT_LAYOUT, withMaximized, withMode } from '../lib/layout-mode';
import { DEFAULT_FOCUS_BOOK, withFocusCard, withFocusGlobal } from '../lib/focus-policy';
import { dropRetired } from '../lib/held-permissions';

// The done-when: "a unit test constructs a store, drives it, and asserts
// derived rail order + queue order WITHOUT React." That was impossible before
// — the ordering lived in App's render and in module-level maps inside
// SessionGrid, so asserting it meant mounting a tree and reading the DOM.

function session(id: string, over: Partial<RailSession> = {}): RailSession {
  return { id, title: id, folder: `C:/proj/${id}`, accent: 'var(--accent-test)', status: 'idle', ...over };
}

function event(id: number, sessionId: string, kind: EventDto['kind']): EventDto {
  // typed kind, not string: a typo used to compile and produce a silently
  // non-queueable event rather than a red test
  return { id, sessionId, kind, at: new Date(2026, 0, 1, 0, 0, id).toISOString() };
}

describe('SessionStore', () => {
  let store: SessionStore;
  beforeEach(() => {
    store = new SessionStore();
  });

  it('getState() is synchronous and reflects the last write immediately', () => {
    // the property every keyboard handler depends on: no commit in between
    store.setSessions([session('a')]);
    expect(store.getState().sessions.map((s) => s.id)).toEqual(['a']);
    store.setSessions([session('a'), session('b')]);
    expect(store.getState().sessions.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('notifies subscribers on change, and stops after unsubscribe', () => {
    let calls = 0;
    const off = store.subscribe(() => calls++);
    store.setCards(['c1']);
    store.setCards(['c1', 'c2']);
    expect(calls).toBe(2);
    off();
    store.setCards([]);
    expect(calls).toBe(2);
  });

  describe('hasCard — does this card still exist (#774)', () => {
    it('is true for a listed card and false for one that was never there', () => {
      store.setSessions([session('card-a')]);
      expect(store.hasCard('card-a')).toBe(true);
      expect(store.hasCard('card-z')).toBe(false);
    });

    it('⚠️ stays TRUE for a card with no dockview panel — hidden is not closed', () => {
      // THE TRAP THIS METHOD EXISTS FOR. `state.cards` is the panel list, and
      // hiding a card removes its panel; a `hasCard` written against it would
      // answer "gone" here. Its caller refuses a sibling's message for a card
      // that is gone, and a hidden card is the one most likely to be holding a
      // message nobody has read — so that mistake would refuse delivery
      // precisely in the case #774 was filed to improve.
      store.setSessions([session('card-a'), session('card-b')]);
      store.setCards(['card-a']); // card-b is hidden: listed, but no panel
      expect(store.getState().cards).not.toContain('card-b');
      expect(store.hasCard('card-b')).toBe(true);
    });

    it('goes false when the card is really closed', () => {
      store.setSessions([session('card-a'), session('card-b')]);
      store.setSessions([session('card-a')]);
      expect(store.hasCard('card-b')).toBe(false);
    });

    it('is true for a card minted here that main has not heard of yet (#687)', () => {
      // `sessions` is a join, and the local half counts: a message to a card
      // created a moment ago must not be refused because the round trip that
      // tells main about it has not come back.
      store.markCardNotStarted({ id: 'card-new', title: 'new', folder: 'C:/proj/new' });
      expect(store.hasCard('card-new')).toBe(true);
    });
  });

  describe('mayHoldForCard — the sibling push’s predicate (#774 review, Blocker)', () => {
    it('holds for a hidden card it can still see — no panel is not gone', () => {
      store.setSessions([session('card-a'), session('card-b')]);
      store.setCards(['card-a']);
      expect(store.mayHoldForCard('card-b')).toBe(true);
    });

    it('⚠️ holds for ANY card before sessions:cards has ever answered', () => {
      // THE BUG THIS EXISTS FOR. The IPC listener is live from the first
      // commit; `sessions` arrives on an async round trip. In between, a
      // `hasCard` predicate answers false for every card in existence — so a
      // message arriving in that window (a renderer reload, with every session
      // in main still running) was thrown away and its sender told the target
      // had been closed.
      expect(store.hasCard('card-a')).toBe(false);
      expect(store.mayHoldForCard('card-a')).toBe(true);
    });

    it('refuses only for a card it SAW and then lost — that is a real close', () => {
      store.setSessions([session('card-a'), session('card-z')]);
      store.setSessions([session('card-a')]);
      expect(store.mayHoldForCard('card-z')).toBe(false);
    });

    it('⚠️ holds for a card main has bound that this list has not caught up with', () => {
      // ROUND 2's BLOCKER, and it is the round-1 fix's own hole. `sessions:create`
      // binds the card at its END and the refresh follows; a send to a
      // just-spawned sibling lands in that gap. A "have we loaded yet" latch
      // closes after the FIRST answer and then condemns every card minted
      // after it — so the question has to be per card, not per store.
      store.setSessions([session('card-a')]);
      expect(store.hasCard('card-new')).toBe(false);
      expect(store.mayHoldForCard('card-new')).toBe(true);
    });

    it('⚠️ holds for every new card while the refresh is FROZEN', () => {
      // If `sessions:cards` starts failing, `latestWins` declines to apply it
      // and this list stops moving while main keeps minting cards. Refusing
      // there would let our own breakage block every session's messages —
      // the inverse of the fail-open constraint.
      store.setSessions([session('card-a')]);
      for (const id of ['card-b', 'card-c', 'card-d']) {
        expect(store.mayHoldForCard(id)).toBe(true);
      }
    });

    it('an empty answer does not condemn a card it never listed', () => {
      store.setSessions([]);
      expect(store.mayHoldForCard('card-a')).toBe(true);
    });

    it('holds for a card that is listed', () => {
      store.setSessions([session('card-a')]);
      expect(store.mayHoldForCard('card-a')).toBe(true);
    });

  });

  it('a subscriber that throws does not stop the others', () => {
    const seen: string[] = [];
    store.subscribe(() => {
      throw new Error('boom');
    });
    store.subscribe(() => seen.push('second'));
    store.setCards(['c1']);
    expect(seen).toEqual(['second']);
  });

  it('derived values keep a STABLE identity until something changes them', () => {
    // useSyncExternalStore compares getSnapshot() by identity — a fresh array
    // per call is an infinite render loop, not a performance detail
    store.setSessions([session('a')]);
    const rail = store.getRailOrder();
    expect(store.getRailOrder()).toBe(rail);
    store.setCards(['unrelated']); // does not touch sessions or groups
    expect(store.getRailOrder()).toBe(rail);
    store.setSessions([session('a'), session('b')]);
    expect(store.getRailOrder()).not.toBe(rail);
  });

  it('derives rail order from sessions + groups — the Ctrl+1..9 numbering', () => {
    const groups: RailGroup[] = [{ id: 'g1', name: 'Work', color: 'var(--accent-test)' }];
    store.setGroups(groups);
    store.setSessions([
      session('loose-1', { folder: 'C:/one' }),
      session('in-group', { groupId: 'g1', folder: 'C:/two' }),
    ]);
    const rail = store.getRailOrder();
    expect(rail.groups.map((g) => g.id)).toEqual(['g1']);
    expect(rail.groups[0].members.map((m) => m.id)).toEqual(['in-group']);
    expect(rail.loose.map((m) => m.id)).toEqual(['loose-1']);
  });

  it('the queue keeps a stable identity until events change it', () => {
    store.setEvents([event(1, 's', 'done')]);
    const q = store.getQueue();
    store.setSessions([session('a')]); // unrelated write
    expect(store.getQueue()).toBe(q);
    store.setEvents([event(2, 's', 'done')]);
    expect(store.getQueue()).not.toBe(q);
  });

  it('derives the attention queue in PRIORITY order, not arrival order', () => {
    store.setEvents([
      event(1, 's-done', 'done'),
      event(2, 's-perm', 'needs-permission'),
      event(3, 's-input', 'needs-input'),
    ]);
    // needs-permission -> needs-input -> crashed -> done (E9-03)
    expect(store.getQueue().map((e) => e.sessionId)).toEqual(['s-perm', 's-input', 's-done']);
  });
});

// #621: the counters used to be `presentStatus(status).needsYou` over the
// session list, which no user action can move — so dismissing an event emptied
// the Events window and left "3 need you" standing over it. The set below is
// what the rail's group summaries, the rail footer and the urgency strip's
// aggregate all count now.
describe('the needing-cards set — every "N need you" readout (#621)', () => {
  let store: SessionStore;
  beforeEach(() => {
    store = new SessionStore();
  });

  it('is the cards with something outstanding in the Events window', () => {
    store.mapLiveToCard('live-1', 'card-A');
    store.mapLiveToCard('live-2', 'card-B');
    store.setEvents([event(1, 'live-1', 'needs-permission'), event(2, 'live-2', 'done')]);
    // two counts since #1219: the held permission needs you, the finished
    // turn is finished
    expect([...store.getNeedingCards()]).toEqual(['card-A']);
    expect([...store.getFinishedCards()]).toEqual(['card-B']);
  });

  it('says which live sessions to acknowledge for a card, and none for a calm one', () => {
    store.mapLiveToCard('live-1', 'card-A');
    store.mapLiveToCard('live-2', 'card-B');
    store.setEvents([event(1, 'live-1', 'needs-permission'), event(2, 'live-2', 'done')]);
    expect(store.unseenDoneFor('card-B')).toEqual(['live-2']);
    // a held permission has nothing to acknowledge: looking never clears it
    expect(store.unseenDoneFor('card-A')).toEqual([]);
    expect(store.unseenDoneFor('nobody')).toEqual([]);
  });

  it('DISMISSING clears the card, though its status has not moved', () => {
    store.mapLiveToCard('live-1', 'card-A');
    store.setSessions([session('card-A', { status: 'needs-input' })]);
    store.setEvents([event(1, 'live-1', 'needs-input')]);
    expect(store.getNeedingCards().has('card-A')).toBe(true);

    // main's `EventFeed.forget` pushes the list back without the item; the
    // session is still `needs-input`, because dismissing is not answering
    store.setEvents([]);
    expect(store.getNeedingCards().has('card-A')).toBe(false);
    expect(store.getState().sessions[0].status).toBe('needs-input');
  });

  it('ACKNOWLEDGING a done clears it too — `ready` is not a demand', () => {
    store.mapLiveToCard('live-1', 'card-A');
    store.setEvents([event(1, 'live-1', 'done')]);
    expect(store.getFinishedCards().has('card-A')).toBe(true);
    expect(store.getNeedingCards().has('card-A')).toBe(false);
    store.setEvents([event(2, 'live-1', 'ready')]);
    expect(store.getFinishedCards().has('card-A')).toBe(false);
    expect(store.getNeedingCards().has('card-A')).toBe(false);
  });

  it('counts a `none`-silenced session — `none` quiets the workspace, not the rail', () => {
    // lib/focus-policy is explicit: the rail row, the lamp and the "N need
    // you" count keep reporting a `none` session. So this set is derived from
    // the RAW feed, unlike the queue.
    store.mapLiveToCard('live-1', 'card-A');
    store.setFocusPolicies(withFocusCard(DEFAULT_FOCUS_BOOK, 'card-A', 'none'));
    store.setEvents([event(1, 'live-1', 'needs-permission')]);
    expect(store.getQueue()).toHaveLength(0); // off the to-do list…
    expect(store.getNeedingCards().has('card-A')).toBe(true); // …still counted
  });

  it('re-derives when a live id is BOUND, not only when events arrive', () => {
    // a session that finished before `sessions:create` resolved: the event
    // lands first and maps to the live id, which no rail row carries
    store.setEvents([event(1, 'live-1', 'needs-input')]);
    expect(store.getNeedingCards().has('card-A')).toBe(false);
    store.mapLiveToCard('live-1', 'card-A');
    expect(store.getNeedingCards().has('card-A')).toBe(true);
    // ...and the finished set with it
    store.setEvents([event(2, 'live-9', 'done')]);
    expect(store.getFinishedCards().has('card-Z')).toBe(false);
    store.mapLiveToCard('live-9', 'card-Z');
    expect(store.getFinishedCards().has('card-Z')).toBe(true);
  });

  it('keeps a stable identity until events change it', () => {
    // three useSyncExternalStore readers compare it by reference
    store.setEvents([event(1, 'live-1', 'done')]);
    const n = store.getNeedingCards();
    store.setSessions([session('a')]); // unrelated write
    expect(store.getNeedingCards()).toBe(n);
    store.setEvents([]);
    expect(store.getNeedingCards()).not.toBe(n);
  });
});

describe('a dismissed "waiting" (#1413)', () => {
  let store: SessionStore;
  const at = (s: number): string => new Date(2026, 0, 1, 0, 0, s).toISOString();
  beforeEach(() => {
    store = new SessionStore();
    store.mapLiveToCard('live-a', 'a');
    store.mapLiveToCard('live-b', 'b');
    store.mapLiveToCard('live-c', 'c');
    store.setSessions([
      session('a', { status: 'done' }),
      session('b', { status: 'done' }),
      session('c', { status: 'done' }),
    ]);
    store.setEvents([event(1, 'live-a', 'done'), event(2, 'live-b', 'done'), event(3, 'live-c', 'done')]);
  });

  it('is dismissed until the turn it dismissed is over, and out of "N finished" at once', () => {
    expect(store.getFinishedCards().size).toBe(3);
    expect(store.canDismissWait('b')).toBe(true);
    expect(store.dismissWait('b')).toBe(true);
    expect(store.isWaitDismissed('b')).toBe(true);
    expect(store.canDismissWait('b')).toBe(false);
    // no round trip to main: the count drops on the same click
    expect([...store.getFinishedCards()].sort()).toEqual(['a', 'c']);
    // a second dismiss changes nothing
    expect(store.dismissWait('b')).toBe(false);
    // main's acknowledgement arrives: `ready`, same `at` — still dismissed
    store.setEvents([
      event(1, 'live-a', 'done'),
      { id: 9, sessionId: 'live-b', kind: 'ready', at: at(2) },
      event(3, 'live-c', 'done'),
    ]);
    expect(store.isWaitDismissed('b')).toBe(true);
  });

  it('re-arms on the next turn: the status leaves done', () => {
    store.dismissWait('a');
    store.setSessions([
      session('a', { status: 'working' }),
      session('b', { status: 'done' }),
      session('c', { status: 'done' }),
    ]);
    expect(store.isWaitDismissed('a')).toBe(false);
    expect(store.getState().waitDismissed.has('a')).toBe(false);
    store.setSessions([
      session('a', { status: 'done' }),
      session('b', { status: 'done' }),
      session('c', { status: 'done' }),
    ]);
    expect(store.isWaitDismissed('a')).toBe(false);
    expect(store.canDismissWait('a')).toBe(true);
  });

  it('re-arms on the next turn even if the list never saw it working: a new finished turn in the feed', () => {
    store.dismissWait('a');
    store.setEvents([
      { id: 10, sessionId: 'live-a', kind: 'done', at: at(50) },
      event(2, 'live-b', 'done'),
      event(3, 'live-c', 'done'),
    ]);
    expect(store.isWaitDismissed('a')).toBe(false);
    expect(store.getFinishedCards().has('a')).toBe(true);
  });

  it('a dismissal made before the feed row arrived survives that row, and not a later turn', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 30));
      // the list says done; the feed has no row for this card yet
      store.setEvents([event(2, 'live-b', 'done'), event(3, 'live-c', 'done')]);
      expect(store.dismissWait('a')).toBe(true);
      // the late row for the SAME turn: stamped before the click
      store.setEvents([
        { id: 11, sessionId: 'live-a', kind: 'done', at: at(20) },
        event(2, 'live-b', 'done'),
        event(3, 'live-c', 'done'),
      ]);
      expect(store.isWaitDismissed('a')).toBe(true);
      expect(store.getFinishedCards().has('a')).toBe(false);
      // a NEW turn, stamped after it
      store.setEvents([
        { id: 12, sessionId: 'live-a', kind: 'done', at: at(40) },
        event(2, 'live-b', 'done'),
        event(3, 'live-c', 'done'),
      ]);
      expect(store.isWaitDismissed('a')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads the NEWEST feed row for a card that holds two', () => {
    store.mapLiveToCard('live-a2', 'a');
    store.setEvents([
      event(1, 'live-a', 'ready'),
      { id: 20, sessionId: 'live-a2', kind: 'done', at: at(45) },
    ]);
    store.dismissWait('a');
    expect(store.getState().waitDismissed.get('a')?.at).toBe(at(45));
  });

  it('only a finished turn is dismissable: never an approval, a question, a crash or an ended session', () => {
    for (const status of ['needs-permission', 'needs-input', 'crashed', 'ended', 'idle', 'working'] as const) {
      store.setSessions([session('a', { status })]);
      expect(store.canDismissWait('a'), status).toBe(false);
      expect(store.dismissWait('a'), status).toBe(false);
      expect(store.isWaitDismissed('a'), status).toBe(false);
    }
  });

  it('keeps the finished set stable across an unrelated write', () => {
    store.dismissWait('a');
    const f = store.getFinishedCards();
    store.setGroups([]);
    expect(store.getFinishedCards()).toBe(f);
  });
});

describe('the attention walk (the batching behaviour the refs protected)', () => {
  let store: SessionStore;
  beforeEach(() => {
    store = new SessionStore();
    store.setEvents([
      event(1, 'first', 'needs-permission'),
      event(2, 'second', 'needs-input'),
      event(3, 'third', 'done'),
    ]);
  });

  it('TWO presses in one frame advance TWO steps', () => {
    // The whole reason this is a store and not useState. With state, both
    // presses in a single frame would read the same visited set and hand back
    // the same session — Dan would press Ctrl+Space twice and go nowhere.
    const a = store.advanceQueue();
    const b = store.advanceQueue();
    expect(a?.sessionId).toBe('first');
    expect(b?.sessionId).toBe('second');
  });

  it('three presses clear the queue in priority order, then wrap', () => {
    expect([store.advanceQueue(), store.advanceQueue(), store.advanceQueue()].map((e) => e?.sessionId)).toEqual([
      'first',
      'second',
      'third',
    ]);
    // everything seen -> the walk starts again rather than dead-ending
    expect(store.advanceQueue()?.sessionId).toBe('first');
  });

  it('an empty queue is a no-op, never a focus change', () => {
    store.setEvents([]);
    expect(store.advanceQueue()).toBeNull();
  });

  it('the cursor is keyed by EVENT id, so a session that calls back re-enters', () => {
    store.advanceQueue(); // visits event 1
    // the same session raises a NEW event: EventFeed mints a fresh id on every
    // ingest, so keying by session id would have suppressed it for the life of
    // the process
    store.setEvents([event(9, 'first', 'needs-permission')]);
    expect(store.advanceQueue()?.sessionId).toBe('first');
  });
});

describe('membership changes (the DOM CustomEvent bus this replaced)', () => {
  let store: SessionStore;
  beforeEach(() => {
    store = new SessionStore();
  });

  it('does NOT fire on ordinary state writes — that is its whole design', () => {
    // it means "go re-read from main", not "state changed". Firing it on every
    // write would re-fetch the world several times a second.
    let fired = 0;
    store.subscribeMembership(() => fired++);
    store.setSessions([session('a')]);
    store.setEvents([event(1, 'a', 'done')]);
    store.setCards(['c1']);
    expect(fired).toBe(0);
  });

  it('fires when a grid drag changed membership, and stops after unsubscribe', () => {
    let fired = 0;
    const off = store.subscribeMembership(() => fired++);
    store.notifyMembershipChanged();
    expect(fired).toBe(1);
    off();
    store.notifyMembershipChanged();
    expect(fired).toBe(1);
  });

  it('a membership listener that throws does not stop the others', () => {
    const seen: string[] = [];
    store.subscribeMembership(() => {
      throw new Error('boom');
    });
    store.subscribeMembership(() => seen.push('second'));
    store.notifyMembershipChanged();
    expect(seen).toEqual(['second']);
  });
});

describe('the panel and the keyboard share one cursor', () => {
  let store: SessionStore;
  beforeEach(() => {
    store = new SessionStore();
    store.setEvents([event(1, 'first', 'needs-permission'), event(2, 'second', 'needs-input')]);
  });

  it('clicking a row in the panel makes the walk SKIP it', () => {
    // the two entry points write the same visited set — if they did not, the
    // panel's "next" marker and Ctrl+Space would point at different rows
    store.visit(1);
    expect(store.advanceQueue()?.sessionId).toBe('second');
  });

  it('visiting prunes ids that have left the queue', () => {
    store.visit(1);
    store.setEvents([event(2, 'second', 'needs-input')]); // event 1 is gone
    store.visit(2);
    expect(store.getState().visited.has(1)).toBe(false);
  });
});

describe('dockview lifecycle flags (written by the grid, read by the panel)', () => {
  it('default to false and round-trip', () => {
    const store = new SessionStore();
    expect(store.isTearingDown()).toBe(false);
    expect(store.isRestoringLayout()).toBe(false);
    store.setTearingDown(true);
    store.setRestoringLayout(true);
    expect(store.isTearingDown()).toBe(true);
    expect(store.isRestoringLayout()).toBe(true);
  });

  it('are OUTSIDE the notify path — teardown must not trigger renders', () => {
    const store = new SessionStore();
    let fired = 0;
    store.subscribe(() => fired++);
    store.setTearingDown(true);
    store.setRestoringLayout(true);
    expect(fired).toBe(0);
  });
});

// #201 is unbounded GROWTH, and the map's size is the only direct witness to
// it — a lookup samples one id at a time. Read through a cast rather than
// adding production API that exists only for a test.
function liveMapSize(store: SessionStore): number {
  return (store as unknown as { liveToCard: Map<string, string> }).liveToCard.size;
}
// #224 is the same defect one registry over: the grant set was never released
// at all, so its size is the witness for the same reason.
function allowAllSize(store: SessionStore): number {
  return (store as unknown as { allowAllByLive: Set<string> }).allowAllByLive.size;
}

describe('identity maps that used to be module globals', () => {
  let store: SessionStore;
  beforeEach(() => {
    store = new SessionStore();
  });

  it('maps a live session id to its durable card, and passes unknowns through', () => {
    store.mapLiveToCard('live-1', 'card-A');
    expect(store.cardIdForLive('live-1')).toBe('card-A');
    // an id it does not recognise goes straight through — the rail and the
    // grid both call this with ids of either kind
    expect(store.cardIdForLive('card-B')).toBe('card-B');
  });

  it("forgets the closed card's live id, and only that card's", () => {
    store.mapLiveToCard('live-1', 'card-A');
    // a resume: this bind is itself what releases live-1 (#201, below), so by
    // the close there is only ever one id to forget
    store.mapLiveToCard('live-2', 'card-A');
    store.mapLiveToCard('live-3', 'card-B');
    store.forgetCardLiveIds('card-A');
    expect(store.cardIdForLive('live-2')).toBe('live-2');
    expect(store.cardIdForLive('live-3')).toBe('card-B');
  });

  // #201 — the renderer mirror of #187/PR #199's reap. Main unbinds the dead
  // session when a fresh one takes the card; this side used to keep the corpse.
  it("drops the card's previous live id when a respawn rebinds it", () => {
    store.mapLiveToCard('live-1', 'card-A');
    store.mapLiveToCard('live-2', 'card-B');
    store.mapLiveToCard('live-1b', 'card-A'); // card-A crashed and respawned

    // the corpse passes through, exactly as an id the store never knew would
    expect(store.cardIdForLive('live-1')).toBe('live-1');
    expect(store.cardIdForLive('live-1b')).toBe('card-A');
    // only THIS card's bindings are swept — the neighbour is untouched
    expect(store.cardIdForLive('live-2')).toBe('card-B');
  });

  it('holds exactly one entry per card across repeated crash-respawn cycles', () => {
    for (let i = 0; i < 4; i++) store.mapLiveToCard(`live-${i}`, 'card-A');
    store.mapLiveToCard('other', 'card-B');
    store.mapLiveToCard('live-3', 'card-A'); // the same pair again: a no-op
    // the growth itself: three respawn cycles used to leave four entries for
    // the one card, released only when the card was closed
    expect(liveMapSize(store)).toBe(2);
    expect(store.cardIdForLive('live-3')).toBe('card-A');
    expect(store.cardIdForLive('other')).toBe('card-B');
  });

  it('allow-all is keyed by LIVE id, so a respawn prompts again', () => {
    store.setAllowAll('live-1');
    expect(store.isAllowAll('live-1')).toBe(true);
    expect(store.isAllowAll('live-2')).toBe(false); // the same card, respawned
  });

  // #224 — the grant is keyed by an ephemeral id and nothing dropped it, so it
  // outlived the session, the card, and everything but the app run itself.
  it("releases the closed card's allow-all grant, and only that card's", () => {
    store.mapLiveToCard('live-1', 'card-A');
    store.mapLiveToCard('live-2', 'card-B');
    store.setAllowAll('live-1');
    store.setAllowAll('live-2');

    store.forgetCardLiveIds('card-A');

    expect(store.isAllowAll('live-1')).toBe(false);
    expect(store.isAllowAll('live-2')).toBe(true); // the neighbour is untouched
    expect(allowAllSize(store)).toBe(1);
  });

  // ⚠️ THE REGRESSION #974's REVIEW CAUGHT, and it is worth stating as a claim
  // rather than as a test name: THIS SET AND MAIN'S MUST NOT DISAGREE.
  //
  // The shell keeps a copy of the allow-all grant so that a request already in
  // flight when the grant was written is answered rather than queued
  // (`intakePermission`, `ledgerAdmits`). Until #974 a grant could only ever be
  // SET, so the two copies could not drift and nothing had to keep them in step.
  // With a revoke they can: main clears its set and starts holding and PUSHING
  // requests again, and a renderer still holding its own copy would silently
  // allow every one of them. The user revokes, watches the list empty, and is
  // still never asked — the one-way door moved one process to the left.
  it('mirrors main when a standing grant is REVOKED, or the revoke is a lie', () => {
    store.mapLiveToCard('live-1', 'card-A');
    store.setAllowAll('live-1');
    expect(store.isAllowAll('live-1')).toBe(true);

    store.setAllowAllFromMain('live-1', false);

    expect(store.isAllowAll('live-1')).toBe(false);
    expect(allowAllSize(store)).toBe(0);
  });

  it('mirrors main when a grant is made somewhere else entirely', () => {
    // the OS toast's Allow-all answers from MAIN with no window in the loop
    // (`permission-toast.ts`), so this window learns about it from the push or
    // not at all
    store.mapLiveToCard('live-1', 'card-A');
    store.setAllowAllFromMain('live-1', true);
    expect(store.isAllowAll('live-1')).toBe(true);
  });

  it('is a no-op when it already agrees, so a push storm costs no re-renders', () => {
    let notified = 0;
    const off = store.subscribe(() => notified++);
    store.setAllowAllFromMain('live-1', false);
    expect(notified).toBe(0);
    off();
  });

  it("releases the corpse's grant when a respawn rebinds the card", () => {
    store.mapLiveToCard('live-1', 'card-A');
    store.setAllowAll('live-1');
    store.mapLiveToCard('live-1b', 'card-A'); // card-A crashed and respawned

    // the fresh session prompts again (it always did) — and the dead one's
    // grant is gone rather than parked for the rest of the run
    expect(store.isAllowAll('live-1b')).toBe(false);
    expect(store.isAllowAll('live-1')).toBe(false);
    expect(allowAllSize(store)).toBe(0);
  });

  it('holds at most one grant per card across repeated grant-respawn cycles', () => {
    for (let i = 0; i < 4; i++) {
      store.mapLiveToCard(`live-${i}`, 'card-A');
      store.setAllowAll(`live-${i}`);
    }
    // the growth itself: four granted sessions on one card used to leave four
    // entries, released by nothing at all
    expect(allowAllSize(store)).toBe(1);
    store.forgetCardLiveIds('card-A');
    expect(allowAllSize(store)).toBe(0);
  });

  it('keeps the grant when the SAME live session is rebound to its card', () => {
    // a remount over a still-running session: hide/reveal, a ladder move or a
    // pop-out re-enters the lazy spawn, and `sessions:create` adopts the running
    // session and returns its own id. Revoking there would make a granted
    // session start prompting again mid-run.
    store.mapLiveToCard('live-1', 'card-A');
    store.setAllowAll('live-1');
    store.mapLiveToCard('live-1', 'card-A');

    expect(store.isAllowAll('live-1')).toBe(true);
    expect(store.cardIdForLive('live-1')).toBe('card-A');
    expect(liveMapSize(store)).toBe(1);
  });

  it('hiding is flagged per card, so dockview removals can be told apart', () => {
    // removing a panel to HIDE it and the user closing the tab look identical
    // to dockview and mean opposite things (P2-E15-08)
    expect(store.isHiding('card-A')).toBe(false);
    store.setHiding('card-A', true);
    expect(store.isHiding('card-A')).toBe(true);
    expect(store.isHiding('card-B')).toBe(false);
    store.setHiding('card-A', false);
    expect(store.isHiding('card-A')).toBe(false);
  });

  // #312 — the tab strip's side of the identity, the half `getCardTitle` left.
  it("answers a card's accent, and undefined for what it does not know", () => {
    store.setSessions([session('card-A', { accent: 'var(--accent-1)' })]);

    expect(store.getCardAccent('card-A')).toBe('var(--accent-1)');
    // a card the store has never heard of, and a tab with no card id at all (a
    // derived tab): both must read as "no answer", never as a stale neighbour's
    expect(store.getCardAccent('card-B')).toBeUndefined();
    expect(store.getCardAccent(undefined)).toBeUndefined();
  });

  // P2-E7-06 — a label that filled itself from the CLI's own conversation
  // title, patched in from main's push rather than a full card re-read.
  it('patches ONE card task label without disturbing its neighbours', () => {
    store.setSessions([session('card-A'), session('card-B')]);
    const before = store.getState().sessions[1];

    store.setTaskLabel('card-A', 'Add markdown and file preview feature');

    expect(store.getState().sessions[0].taskLabel).toBe('Add markdown and file preview feature');
    expect(store.getState().sessions[1]).toBe(before); // untouched, same object
  });

  it('ignores a push for a card it has never listed', () => {
    // Inventing a row from one field would put a session with no title, folder
    // or status in the rail; the card list itself answers this when it arrives.
    store.setSessions([session('card-A')]);
    const before = store.getState().sessions;

    store.setTaskLabel('card-ghost', 'nope');

    expect(store.getState().sessions).toBe(before);
  });

  it('does not re-render for a label that has not moved', () => {
    // The CLI re-emits its settled title every turn; this is the last of the
    // three de-dupes that stands between that and a render per turn per card.
    store.setSessions([session('card-A', { taskLabel: 'same' })]);
    const before = store.getState().sessions;

    store.setTaskLabel('card-A', 'same');

    expect(store.getState().sessions).toBe(before);
  });

  it('clears a label when main says there is none to show', () => {
    // What the screen-share switch pushes: the value is kept in main, and the
    // renderer is told to stop showing it.
    store.setSessions([session('card-A', { taskLabel: 'derived from a prompt' })]);

    store.setTaskLabel('card-A', undefined);

    expect(store.getState().sessions[0].taskLabel).toBeUndefined();
  });

  it('settles by VALUE, so a useSyncExternalStore snapshot cannot loop', () => {
    // the reason these are scalar getters and not one getCardIdentity():
    // a fresh {accent, provider} per call is a new identity every render, and
    // React re-renders until the snapshot stops changing — i.e. never
    store.setSessions([session('card-A', { accent: 'var(--accent-1)' })]);
    expect(store.getCardAccent('card-A')).toBe(store.getCardAccent('card-A'));
  });

  it('reports a session that genuinely has no accent as having none', () => {
    store.setSessions([{ id: 'card-A', title: 'acme' }]);
    expect(store.getCardAccent('card-A')).toBeUndefined();
  });
});

describe('SessionStore — presentation (P2-E15-08)', () => {
  let store: SessionStore;
  let persisted: Record<string, unknown>[];

  beforeEach(() => {
    store = new SessionStore();
    persisted = [];
    store.setPresentationPersister((blob) => persisted.push(blob));
  });

  it('an unknown card gets the SAME default object every read', () => {
    // useSyncExternalStore compares snapshots by identity: a fresh object per
    // call is an infinite render loop, not a cosmetic issue
    expect(store.getPresentation('nobody')).toBe(store.getPresentation('nobody'));
    expect(store.getPresentation(undefined)).toBe(store.getPresentation('nobody'));
    expect(store.getPresentation('nobody').view).toBe('feed');
  });

  it('a write publishes a NEW object for that card and leaves the others alone', () => {
    store.setPresentation('card-A', { view: 'terminal' });
    store.setPresentation('card-B', { view: 'diff' });
    const a = store.getPresentation('card-A');
    store.setPresentation('card-B', { view: 'feed' });
    expect(store.getPresentation('card-A')).toBe(a); // untouched card, same ref
    expect(store.getPresentation('card-B').view).toBe('feed');
  });

  it('a no-op write neither notifies nor persists', () => {
    store.setPresentation('card-A', { view: 'terminal' });
    const before = persisted.length;
    let notified = 0;
    store.subscribe(() => notified++);
    // slots are recaptured on every layout change — an identical one must not
    // re-render every card in the grid
    store.setPresentation('card-A', { view: 'terminal' });
    store.setPresentation('card-A', {
      slot: { groupId: 'g1', index: 0, location: 'grid' },
    });
    store.setPresentation('card-A', {
      slot: { groupId: 'g1', index: 0, location: 'grid' },
    });
    expect(notified).toBe(1); // only the first (real) slot change
    expect(persisted.length).toBe(before + 1);
  });

  it('reflected-only fields never reach the blob', () => {
    // dockview's layout JSON already round-trips popout location; a second
    // copy is two authorities waiting to disagree
    store.setPresentation('card-A', { poppedOut: true, suspended: true });
    expect(store.getPresentation('card-A').poppedOut).toBe(true);
    expect(persisted).toEqual([]);
  });

  it('persists the ladder and the slot, and prunes cards that are gone', () => {
    store.setPresentation('card-A', {
      ladder: 'hidden',
      slot: { groupId: 'g1', index: 2, location: 'grid' },
    });
    store.setPresentation('card-B', { view: 'terminal' });
    expect(persisted.at(-1)).toEqual({
      'card-A': { ladder: 'hidden', slot: { groupId: 'g1', index: 2, location: 'grid' } },
      'card-B': { view: 'terminal' },
    });
    store.prunePresentation(['card-B']);
    expect(store.isHidden('card-A')).toBe(false); // record gone with the card
    expect(persisted.at(-1)).toEqual({ 'card-B': { view: 'terminal' } });
  });

  it('forgets every slot and home when the LAYOUT did not come back (#657)', () => {
    // A slot names a dockview group by an id minted per grid ("1", "2", ...).
    // They mean what they meant last launch only because `fromJSON` restores
    // them with the layout; without it the grid mints from the beginning and a
    // persisted `groupId: '1'` names a stranger's group. `homeGroupId` can
    // refuse an id that is GONE and cannot see one that is a coincidence.
    store.setPresentation('card-A', {
      ladder: 'hidden',
      slot: { groupId: '1', index: 2, location: 'grid' },
      home: { groupId: '1', index: 2, location: 'grid' },
    });
    store.setPresentation('card-B', { view: 'terminal' });

    store.forgetSlots();

    expect(store.getPresentation('card-A').slot).toBeNull();
    expect(store.getPresentation('card-A').home).toBeNull();
    // ...and only the slots: the rung is the user's arrangement and survives
    expect(store.isHidden('card-A')).toBe(true);
    expect(persisted.at(-1)).toEqual({
      'card-A': { ladder: 'hidden' },
      'card-B': { view: 'terminal' },
    });
  });

  it('forgetting slots twice writes the blob once', () => {
    // it runs at boot on a path that can be reached from two places (no saved
    // layout, and a restore that threw); a no-op write would publish a new
    // presentation object and re-render every card for nothing
    store.setPresentation('card-A', { slot: { groupId: '1', index: 0, location: 'grid' } });
    store.forgetSlots();
    const after = persisted.length;
    store.forgetSlots();
    expect(persisted.length).toBe(after);
  });

  it('init seeds the map without writing it back', () => {
    store.initPresentation(
      new Map([['card-A', { ...DEFAULT_PRESENTATION, ladder: 'hidden' as const }]])
    );
    expect(store.isHidden('card-A')).toBe(true);
    expect(persisted).toEqual([]); // it just READ the blob; writing it is a no-op at best
  });

  it('says whether the FEED has spoken, separately from what it said', () => {
    // E9-05's reveal-on-attention seeds itself from the first list and acts on
    // every one after. The store starts with an empty events array, so without
    // this flag that seeding pass is spent on a list nobody sent — and the first
    // REAL list arrives looking like a burst of new events, unfolding every
    // session that was blocked when you quit. `events.length` cannot answer it:
    // "the feed has not spoken" and "the feed says nothing is waiting" are the
    // same array.
    expect(store.hasFeed()).toBe(false);
    expect(store.getState().events).toEqual([]);
    store.setEvents([]); // an EMPTY list is still the feed speaking
    expect(store.hasFeed()).toBe(true);
  });

  it('tells our own panel moves from the user dragging a tab', () => {
    // dockview fires the same events for both, and two listeners act on them —
    // one adopts the new neighbours' persistent group, the other reads a popout
    // leaving its window as a user close and suspends the session. A ladder
    // change must do neither.
    expect(store.isMoving('card-A')).toBe(false);
    store.setMoving('card-A', true);
    expect(store.isMoving('card-A')).toBe(true);
    expect(store.isMoving('card-B')).toBe(false); // per card, like isHiding
    store.setMoving('card-A', false);
    expect(store.isMoving('card-A')).toBe(false);
  });
});

describe("SessionStore — the urgency strip's delayed reset (P2-E9-04)", () => {
  let store: SessionStore;
  const T = 1_000_000;
  beforeEach(() => {
    store = new SessionStore();
  });

  it('starts with nothing lit', () => {
    expect(store.getState().urgency.size).toBe(0);
  });

  it('markUrgency lights a card and publishes a new state object', () => {
    const before = store.getState();
    store.markUrgency('card-A', T);
    // no deadline yet: the strip starts the beat from the paint (#320), so all
    // the keypress records is that the lamp is lit
    expect(store.getState().urgency.get('card-A')).toBeNull();
    expect(store.getState().urgency.has('card-A')).toBe(true);
    expect(store.getState()).not.toBe(before); // identity IS the change signal
  });

  it('startUrgencyBeat turns the paint into the deadline', () => {
    store.markUrgency('card-A', T);
    store.startUrgencyBeat(['card-A'], T + 9000); // nine seconds of stalled frame
    expect(store.getState().urgency.get('card-A')).toBe(T + 9000 + 1500);
    // ...and it is a full beat from THERE, not from the keypress
    store.expireUrgency(T + 9000 + 1499);
    expect(store.getState().urgency.has('card-A')).toBe(true);
    store.expireUrgency(T + 9000 + 1500);
    expect(store.getState().urgency.has('card-A')).toBe(false);
  });

  it('startUrgencyBeat with nothing waiting is a NO-OP — a frame is not a re-render', () => {
    // it runs after the paint of every urgency change; most have nothing to start
    store.markUrgency('card-A', T);
    store.startUrgencyBeat(['card-A'], T);
    let notifications = 0;
    store.subscribe(() => {
      notifications += 1;
    });
    const before = store.getState();
    store.startUrgencyBeat(['card-A'], T + 100);
    expect(store.getState()).toBe(before);
    expect(notifications).toBe(0);
  });

  it('is readable SYNCHRONOUSLY, the way the keydown handler needs it', () => {
    // the jump marks the lamp from a keydown handler that runs outside React's
    // commit; two presses in one frame must both land, and the SECOND must see
    // the first without a render in between
    store.markUrgency('card-A', T);
    expect(store.getState().urgency.has('card-A')).toBe(true); // visible already
    store.markUrgency('card-B', T);
    // and the second press SAW the first: it superseded it, which is the cap
    // (issue 426) — an unpainted mark never outlives a newer one
    expect([...store.getState().urgency.keys()]).toEqual(['card-B']);
  });

  it('caps the marks nobody has painted at one — the latest (issue 426)', () => {
    // the popout case: Ctrl+Space runs in THIS renderer while focus goes to a
    // popout, so the main window can queue several jumps unpainted. Only the
    // last one still answers "where did I just land?".
    for (const id of ['card-A', 'card-B', 'card-C']) store.markUrgency(id, T);
    expect([...store.getState().urgency.keys()]).toEqual(['card-C']);
    // a lamp already counting down is not a queued mark and survives
    store.startUrgencyBeat(['card-C'], T);
    store.markUrgency('card-D', T + 100);
    expect([...store.getState().urgency.keys()]).toEqual(['card-C', 'card-D']);
  });

  it('ignores an empty card id rather than lighting a lamp nobody owns', () => {
    store.markUrgency('', T);
    expect(store.getState().urgency.size).toBe(0);
  });

  it('expireUrgency puts out only the lamps whose beat has passed', () => {
    store.markUrgency('card-A', T);
    store.startUrgencyBeat(['card-A'], T);
    store.markUrgency('card-B', T + 400);
    store.startUrgencyBeat(['card-B'], T + 400);
    store.expireUrgency(T + 1500);
    expect([...store.getState().urgency.keys()]).toEqual(['card-B']);
  });

  it('expireUrgency leaves a lamp nobody has seen yet alone', () => {
    // it is waiting on a frame, not on a clock — putting it out here is the
    // silent no-lamp case (#320) with extra steps
    store.markUrgency('card-A', T);
    store.expireUrgency(T + 60_000);
    expect(store.getState().urgency.has('card-A')).toBe(true);
  });

  it('expireUrgency with nothing to drop is a NO-OP — no re-render for a stray timer', () => {
    store.markUrgency('card-A', T);
    store.startUrgencyBeat(['card-A'], T);
    let notifications = 0;
    store.subscribe(() => {
      notifications += 1;
    });
    const before = store.getState();
    store.expireUrgency(T + 100);
    expect(store.getState()).toBe(before);
    expect(notifications).toBe(0);
  });

  it('notifies subscribers when a lamp lights, so the strip repaints', () => {
    let notifications = 0;
    store.subscribe(() => {
      notifications += 1;
    });
    store.markUrgency('card-A', T);
    expect(notifications).toBe(1);
  });
});

describe('SessionStore — focus-stealing policy (P2-E9-10)', () => {
  let store: SessionStore;
  let persisted: Array<Record<string, unknown> | null>;
  beforeEach(() => {
    store = new SessionStore();
    persisted = [];
    store.setFocusPolicyPersister((blob) => persisted.push(blob));
  });

  it('resolves global then per-session, and never throws for an unknown card', () => {
    store.setFocusPolicies(withFocusCard(withFocusGlobal(DEFAULT_FOCUS_BOOK, 'urgent'), 'card-A', 'focus'));
    expect(store.focusPolicyFor('card-A')).toBe('focus');
    expect(store.focusPolicyFor('card-B')).toBe('urgent');
    expect(store.focusPolicyFor(undefined)).toBe('urgent');
  });

  it('init seeds the book without writing it back', () => {
    store.initFocusPolicies(withFocusGlobal(DEFAULT_FOCUS_BOOK, 'none'));
    expect(store.getFocusPolicies().global).toBe('none');
    expect(persisted).toEqual([]); // it just READ the blob
  });

  it('persists on change, and writes null once nothing differs from the default', () => {
    store.setFocusPolicies(withFocusCard(DEFAULT_FOCUS_BOOK, 'card-A', 'urgent'));
    expect(persisted.at(-1)).toEqual({ cards: { 'card-A': 'urgent' } });
    store.setFocusPolicies(withFocusCard(store.getFocusPolicies(), 'card-A', undefined));
    expect(persisted.at(-1)).toBeNull();
  });

  it('prunes overrides for cards that are gone', () => {
    store.setFocusPolicies(withFocusCard(DEFAULT_FOCUS_BOOK, 'card-A', 'none'));
    store.pruneFocusPolicies(['card-B']);
    expect(store.getFocusPolicies().cards).toEqual({});
    expect(persisted.at(-1)).toBeNull();
  });

  it('`none` takes a session off the queue — and off the walk', () => {
    // the one place `none` bites. Ctrl+Space, the count that enables it and the
    // panel's next-up highlight all read this list, so silencing it once here
    // is what keeps the three of them agreeing.
    store.setEvents([event(1, 'loud', 'needs-permission'), event(2, 'quiet', 'needs-permission')]);
    expect(store.getQueue().map((e) => e.sessionId)).toEqual(['loud', 'quiet']);
    store.setFocusPolicies(withFocusCard(DEFAULT_FOCUS_BOOK, 'quiet', 'none'));
    expect(store.getQueue().map((e) => e.sessionId)).toEqual(['loud']);
    // the walk visits `loud` and then WRAPS to it, rather than handing over the
    // silenced session on the second press
    expect(store.advanceQueue()?.sessionId).toBe('loud');
    expect(store.advanceQueue()?.sessionId).toBe('loud');
  });

  it('re-derives the queue the MOMENT the policy changes, not at the next push', () => {
    store.setEvents([event(1, 'a', 'done')]);
    expect(store.getQueue().length).toBe(1);
    store.setFocusPolicies(withFocusGlobal(DEFAULT_FOCUS_BOOK, 'none'));
    expect(store.getQueue()).toEqual([]);
    // ...and back again, without the feed saying anything
    store.setFocusPolicies(withFocusGlobal(store.getFocusPolicies(), 'smart'));
    expect(store.getQueue().length).toBe(1);
  });

  it('silences by CARD, through the live-id mapping', () => {
    // events carry the live id and the override is card-keyed; getting this
    // backwards would silence nothing and do it quietly
    store.mapLiveToCard('live-9', 'card-A');
    store.setEvents([event(1, 'live-9', 'done')]);
    store.setFocusPolicies(withFocusCard(DEFAULT_FOCUS_BOOK, 'card-A', 'none'));
    expect(store.getQueue()).toEqual([]);
  });

  it('leaves the LOG alone — the panel still lists a silenced session', () => {
    // §5.12: the feed is the log, the queue is the to-do list. `none` takes a
    // session off the list, not out of the history.
    store.setEvents([event(1, 'quiet', 'needs-permission')]);
    store.setFocusPolicies(withFocusGlobal(DEFAULT_FOCUS_BOOK, 'none'));
    expect(store.getState().events.length).toBe(1);
    expect(store.getAttentionEvents()).toEqual([]);
  });
});

describe('SessionStore — layout mode (P2-E9-07)', () => {
  let store: SessionStore;
  let persisted: Array<Record<string, unknown> | null>;
  beforeEach(() => {
    store = new SessionStore();
    persisted = [];
    store.setLayoutPersister((blob) => persisted.push(blob));
  });

  it('starts on grid — the default is the absence of a layout rule', () => {
    expect(store.getLayout()).toEqual(DEFAULT_LAYOUT);
    expect(persisted).toEqual([]);
  });

  it('init seeds the mode without writing it back', () => {
    store.initLayout(withMode('queue'));
    expect(store.getLayout().mode).toBe('queue');
    expect(persisted).toEqual([]); // it just READ the blob
  });

  it('persists on change, and writes null once nothing differs from the default', () => {
    store.setLayout(withMode('focus'));
    expect(persisted.at(-1)).toEqual({ mode: 'focus' });
    store.setLayout(withMode('grid'));
    expect(persisted.at(-1)).toBeNull(); // forget the key entirely
  });

  it('the same state twice is not a write and not a re-render', () => {
    const next = withMode('focus');
    store.setLayout(next);
    let notifications = 0;
    store.subscribe(() => notifications++);
    store.setLayout(next);
    expect(notifications).toBe(0);
    expect(persisted.length).toBe(1);
  });

  it('drops a maximize whose card has been closed', () => {
    store.setLayout(withMaximized(DEFAULT_LAYOUT, 'card-A', { 'card-A': 'expanded' }));
    store.pruneLayout(['card-B']);
    expect(store.getLayout()).toEqual(DEFAULT_LAYOUT);
    expect(persisted.at(-1)).toBeNull();
  });

  it('forgets a closed card at the moment it closes, not at the next boot', () => {
    // a stale maximize leaves the chip saying "maximized" about nothing, and the
    // next toggle would restore around a card that is gone — so this cannot
    // wait for the boot prune
    store.setLayout(withMaximized(DEFAULT_LAYOUT, 'card-A', { 'card-A': 'expanded' }));
    store.forgetLayoutCard('card-B'); // an unrelated close: no write, no re-render
    expect(store.getLayout().maximized).toBe('card-A');
    store.forgetLayoutCard('card-A');
    expect(store.getLayout()).toEqual(DEFAULT_LAYOUT);
  });
});

describe('SessionStore — pinning (P2-E9-09)', () => {
  let store: SessionStore;
  let persisted: Array<string[] | null>;
  beforeEach(() => {
    store = new SessionStore();
    persisted = [];
    store.setPinPersister((blob) => persisted.push(blob));
  });

  it('starts with nothing pinned and nothing written', () => {
    expect(store.getPins().size).toBe(0);
    expect(store.isPinned('a')).toBe(false);
    expect(persisted).toEqual([]);
  });

  it('init seeds the pins without writing them back', () => {
    store.initPins(new Set(['a']));
    expect(store.isPinned('a')).toBe(true);
    expect(persisted).toEqual([]); // it just READ the blob
  });

  it('persists on change, and writes null once nothing is pinned', () => {
    store.togglePin('a');
    expect(persisted.at(-1)).toEqual(['a']);
    store.togglePin('a');
    expect(persisted.at(-1)).toBeNull(); // forget the key entirely
  });

  it('a no-op pin is not a write and not a re-render', () => {
    store.setPinned('a', true);
    let notifications = 0;
    store.subscribe(() => notifications++);
    store.setPinned('a', true);
    expect(notifications).toBe(0);
    expect(persisted.length).toBe(1);
  });

  it('§5.8: a pinned session sorts first in DERIVED rail order', () => {
    // the whole reason pinning is in `state` and not an imperative registry
    store.setSessions([session('a'), session('b'), session('c')]);
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    store.togglePin('c');
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['c', 'a', 'b']);
    // ...and unpinning puts the rail back rather than leaving it re-sorted
    store.togglePin('c');
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });

  it('a session list that arrives AFTER the pin is still ordered by it', () => {
    // the boot order: presentation-boot seeds pins before the first session push
    store.initPins(new Set(['b']));
    store.setSessions([session('a'), session('b')]);
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['b', 'a']);
  });

  it('forgets a closed card at the moment it closes, and prunes the rest at boot', () => {
    store.setPinned('a', true);
    store.setPinned('b', true);
    store.forgetPin('c'); // an unrelated close: no write, no re-render
    expect(persisted.length).toBe(2);
    store.forgetPin('a');
    expect(store.isPinned('a')).toBe(false);
    store.prunePins(['b']);
    expect(persisted.length).toBe(3); // nothing stale: no fourth write
    store.prunePins([]);
    expect(store.getPins().size).toBe(0);
    expect(persisted.at(-1)).toBeNull();
  });
});

describe('SessionStore — the manual rail order (#559)', () => {
  let store: SessionStore;
  let persisted: Array<Record<string, string[]> | null>;
  beforeEach(() => {
    store = new SessionStore();
    persisted = [];
    store.setManualOrderPersister((blob) => persisted.push(blob));
  });

  it('starts with nothing arranged and nothing written', () => {
    expect(store.getManualOrder().size).toBe(0);
    expect(persisted).toEqual([]);
  });

  it('init seeds the arrangement without writing it back', () => {
    store.initManualOrder(new Map([['ungrouped', ['b', 'a']]]));
    store.setSessions([session('a'), session('b')]);
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['b', 'a']);
    expect(persisted).toEqual([]); // it just READ the blob
  });

  it('re-derives rail order the moment an arrangement is written', () => {
    // the whole reason `manualOrder` is in `state` and not a registry
    store.setSessions([session('a'), session('b'), session('c')]);
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    store.setBucketOrder('ungrouped', ['c', 'b', 'a']);
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['c', 'b', 'a']);
    expect(persisted.at(-1)).toEqual({ ungrouped: ['c', 'b', 'a'] });
  });

  describe('a session moved into a group lands at the bottom of it (issue 582)', () => {
    const G1 = { id: 'g1', name: 'Backend', color: 'var(--status-working)' };
    const G2 = { id: 'g2', name: 'Frontend', color: 'var(--status-done)' };
    const inGroup = (id: string, groupId?: string) => ({ ...session(id), groupId });
    const order = (): string[] => store.getRailOrder().flat.map((s) => s.id);

    it('THE DEFECT, shown first: with nothing written, it lands in the middle, where it was opened', () => {
      // opened in this order: a, x, b. `x` starts in the other group.
      store.setGroups([G1, G2]);
      store.setSessions([inGroup('a', 'g1'), inGroup('x', 'g2'), inGroup('b', 'g1')]);
      // main moves `x` into g1 and says so; nobody told the store where it lands
      store.setSessions([inGroup('a', 'g1'), inGroup('x', 'g1'), inGroup('b', 'g1')]);
      expect(order()).toEqual(['a', 'x', 'b']); // between two strangers
    });

    it('with landAtEndOf called before the move, it is last', () => {
      store.setGroups([G1, G2]);
      store.setSessions([inGroup('a', 'g1'), inGroup('x', 'g2'), inGroup('b', 'g1')]);
      store.landAtEndOf('x', 'g1');
      // not a member yet: nothing on screen has moved
      expect(order()).toEqual(['a', 'b', 'x']);
      expect(store.getRailOrder().bucketOf.get('x')).toBe('g2');
      store.setSessions([inGroup('a', 'g1'), inGroup('x', 'g1'), inGroup('b', 'g1')]);
      expect(order()).toEqual(['a', 'b', 'x']);
      expect(store.getRailOrder().bucketOf.get('x')).toBe('g1');
      expect(persisted.at(-1)).toEqual({ g1: ['a', 'b', 'x'] });
    });

    it('keeps the order the group was ALREADY in on screen, arranged or not', () => {
      store.setGroups([G1, G2]);
      store.setSessions([inGroup('a', 'g1'), inGroup('x', 'g2'), inGroup('b', 'g1'), inGroup('c', 'g1')]);
      store.setBucketOrder('g1', ['c', 'a', 'b']); // the user's own arrangement
      store.landAtEndOf('x', 'g1');
      store.setSessions([inGroup('a', 'g1'), inGroup('x', 'g1'), inGroup('b', 'g1'), inGroup('c', 'g1')]);
      expect(order()).toEqual(['c', 'a', 'b', 'x']);
    });

    it('a session that came back to a group it had been in before is last again, not where it used to be', () => {
      store.setGroups([G1, G2]);
      store.setSessions([inGroup('x', 'g2'), inGroup('a', 'g1'), inGroup('b', 'g1')]);
      store.setBucketOrder('g1', ['x', 'a', 'b']); // a stale place for x from an earlier stay
      store.landAtEndOf('x', 'g1');
      store.setSessions([inGroup('x', 'g1'), inGroup('a', 'g1'), inGroup('b', 'g1')]);
      expect(order()).toEqual(['a', 'b', 'x']);
    });

    it('a move that is not a move reorders nothing and writes nothing', () => {
      store.setGroups([G1]);
      store.setSessions([inGroup('a', 'g1'), inGroup('b', 'g1'), inGroup('c', 'g1')]);
      const before = persisted.length;
      store.landAtEndOf('a', 'g1'); // already in g1
      expect(order()).toEqual(['a', 'b', 'c']);
      expect(persisted.length).toBe(before);
    });

    it('the first session into an empty group writes nothing: there is nothing to be after', () => {
      store.setGroups([G1, G2]);
      store.setSessions([inGroup('x', 'g2')]);
      const before = persisted.length;
      store.landAtEndOf('x', 'g1');
      expect(persisted.length).toBe(before);
    });

    it('moving OUT of every group is left to main: nothing is guessed', () => {
      store.setGroups([G1]);
      store.setSessions([inGroup('a', 'g1'), session('loose')]);
      const before = persisted.length;
      store.landAtEndOf('a', null);
      expect(persisted.length).toBe(before);
    });

    it('a PINNED newcomer still shows first: that is the pin’s rule, and it is untouched', () => {
      store.setGroups([G1, G2]);
      store.setSessions([inGroup('a', 'g1'), inGroup('x', 'g2'), inGroup('b', 'g1')]);
      store.togglePin('x');
      store.landAtEndOf('x', 'g1');
      store.setSessions([inGroup('a', 'g1'), inGroup('x', 'g1'), inGroup('b', 'g1')]);
      expect(order()).toEqual(['x', 'a', 'b']);
    });
  });

  it('steps one session and answers whether it moved', () => {
    store.setSessions([session('a'), session('b'), session('c')]);
    expect(store.reorderSession('c', -1)).toBe(true);
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['a', 'c', 'b']);
    expect(store.reorderSession('a', -1)).toBe(false); // already the top
    expect(store.reorderSession('nobody', 1)).toBe(false);
  });

  it('steps within the session’s OWN group and no further', () => {
    store.setGroups([{ id: 'g1', name: 'Backend', color: 'var(--status-working)' }]);
    store.setSessions([
      { ...session('a'), groupId: 'g1' },
      { ...session('b'), groupId: 'g1' },
      session('loose'),
    ]);
    expect(store.reorderSession('b', -1)).toBe(true);
    expect(persisted.at(-1)).toEqual({ g1: ['b', 'a'] });
    // the loose session is alone in its bucket, so there is nowhere to step
    expect(store.reorderSession('loose', -1)).toBe(false);
  });

  it('§5.8 wins: a pin blocks the step that would displace it', () => {
    store.setSessions([session('a'), session('b'), session('c')]);
    store.togglePin('a');
    expect(store.reorderSession('b', -1)).toBe(false); // `a` is pinned to the top
    expect(store.reorderSession('b', 1)).toBe(true);
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['a', 'c', 'b']);
  });

  it('a no-op arrangement is not a write and not a re-render', () => {
    store.setSessions([session('a'), session('b')]);
    store.setBucketOrder('ungrouped', ['b', 'a']);
    let notifications = 0;
    store.subscribe(() => notifications++);
    store.setBucketOrder('ungrouped', ['b', 'a']);
    expect(notifications).toBe(0);
    expect(persisted.length).toBe(1);
  });

  it('prunes cards that no longer exist, and writes null once nothing is left', () => {
    store.setBucketOrder('g1', ['a', 'b']);
    store.pruneManualOrder(['a', 'b']); // nothing stale: no second write
    expect(persisted.length).toBe(1);
    store.pruneManualOrder([]);
    expect(store.getManualOrder().size).toBe(0);
    expect(persisted.at(-1)).toBeNull();
  });
});

// #239 — the residual #224 named. The grid's held-permission queue is React
// state keyed by LIVE session id, and Restart / the popout-close suspend end
// the session with that component still mounted. The store is the only place
// that knows a live id has stopped being current, so it is the place that says
// so.
// (the issue number stays in the comment above: a `#nnn` inside a string
// literal trips the raw-hex-colour lint rule)
describe('SessionStore — the live-retired signal', () => {
  let store: SessionStore;
  beforeEach(() => {
    store = new SessionStore();
  });

  it('names the retired live id when a teardown unbinds its card', () => {
    const retired: string[] = [];
    store.subscribeLiveRetired((id) => retired.push(id));
    store.mapLiveToCard('live-1', 'card-A');
    store.mapLiveToCard('live-2', 'card-B');

    store.forgetCardLiveIds('card-A'); // Restart, or the popout-close suspend

    expect(retired).toEqual(['live-1']); // and NOT the neighbour's live session
  });

  it('names the corpse when a respawn rebinds the card, not the newcomer', () => {
    const retired: string[] = [];
    store.subscribeLiveRetired((id) => retired.push(id));
    store.mapLiveToCard('live-1', 'card-A');
    store.mapLiveToCard('live-1b', 'card-A'); // card-A crashed and respawned

    expect(retired).toEqual(['live-1']);
  });

  it('says nothing when the SAME live session is rebound to its card', () => {
    // The other half of #224's same-pair guard, and the reason this signal is
    // not "live went null": a remount over a STILL-RUNNING session re-enters
    // the lazy spawn and `sessions:create` hands back the id it already had.
    // Announcing a retirement there would take a live session's held prompt out
    // of the review bar with the CLI still blocked on it.
    const retired: string[] = [];
    store.subscribeLiveRetired((id) => retired.push(id));
    store.mapLiveToCard('live-1', 'card-A');
    store.mapLiveToCard('live-1', 'card-A');

    expect(retired).toEqual([]);
  });

  it('says nothing for a card that has no live session bound', () => {
    const retired: string[] = [];
    store.subscribeLiveRetired((id) => retired.push(id));
    store.forgetCardLiveIds('card-A'); // idempotent, and silent
    expect(retired).toEqual([]);
  });

  it('hands the subscriber a fully released id: unbound AND ungranted', () => {
    // the grid's subscriber runs synchronously inside forgetCardLiveIds, so
    // what it can read of this store while it runs is part of the contract.
    // (The batching itself is unobservable today — one live id per card means
    // one notify per sweep — so this pins the guarantee, not the mechanism.)
    store.mapLiveToCard('live-1', 'card-A');
    store.setAllowAll('live-1');
    let lookupDuringNotify: string | null = null;
    let grantedDuringNotify: boolean | null = null;
    store.subscribeLiveRetired((id) => {
      lookupDuringNotify = store.cardIdForLive(id);
      grantedDuringNotify = store.isAllowAll(id);
    });

    store.forgetCardLiveIds('card-A');

    // a STILL-BOUND id would answer 'card-A' here; an unbound one falls through
    expect(lookupDuringNotify).not.toBe('card-A');
    expect(lookupDuringNotify).toBe('live-1');
    expect(grantedDuringNotify).toBe(false); // and the grant is already gone
  });

  it('delivers to every listener, one that throws costs only itself, and off() stops it', () => {
    const seen: string[] = [];
    const off1 = store.subscribeLiveRetired(() => {
      throw new Error('boom');
    });
    const off2 = store.subscribeLiveRetired((id) => seen.push(id));
    store.mapLiveToCard('live-1', 'card-A');
    store.forgetCardLiveIds('card-A');
    expect(seen).toEqual(['live-1']);

    off1();
    off2();
    store.mapLiveToCard('live-2', 'card-A');
    store.forgetCardLiveIds('card-A');
    expect(seen).toEqual(['live-1']); // unsubscribed
  });

  // The two halves joined: this store's signal and the REAL rule the grid's
  // effect applies (`lib/held-permissions`, tested on its own next door).
  // SessionGrid has no test file, so the effect is the one uncovered link —
  // this is as close to the user-visible property as a unit test reaches.
  it("drops a torn-down session's held prompts from the review bar, and keeps a live card's", () => {
    let queue = [
      { requestId: 'perm-1', sessionId: 'live-A' },
      { requestId: 'perm-2', sessionId: 'live-A' },
      { requestId: 'perm-3', sessionId: 'live-B' },
    ];
    store.subscribeLiveRetired((liveId) => {
      queue = dropRetired(queue, liveId);
    });
    store.mapLiveToCard('live-A', 'card-A');
    store.mapLiveToCard('live-B', 'card-B');
    store.setAllowAll('live-A'); // the user had already granted the dead session

    store.mapLiveToCard('live-A2', 'card-A'); // card-A restarted

    // both of the dead session's questions leave the bar; the other card's
    // stays, because its session is still blocked on it
    expect(queue).toEqual([{ requestId: 'perm-3', sessionId: 'live-B' }]);
    // the grant went with the binding (#224), so a hold that HAD stayed in the
    // bar would have re-granted an id in no map — which is the leak, and the
    // reason the two releases have to happen together
    expect(store.isAllowAll('live-A')).toBe(false);
  });

  // ── the whole-fleet permission ledger (P2-E9-11, §5.8) ────────────────────
  //
  // The grouping RULE is tested next door in `lib/permission-batches`. What is
  // here is the store's half: that the ledger derives the group, that the
  // derived value is identity-stable (the thing `useSyncExternalStore` needs
  // and the thing that stops a card being swapped mid-click), and that the two
  // ways a request leaves both reach it.
  describe('the batch permission ledger', () => {
    const req = (requestId: string, sessionId: string, command = 'npm test') => ({
      requestId,
      sessionId,
      cardId: 'card-' + sessionId,
      tool: 'Bash',
      input: { command },
    });

    it('derives no group from a single session', () => {
      store.addPendingPermission(req('r1', 'live-A'));
      expect(store.getPermissionBatch()).toBeNull();
      expect(store.getBatchedRequestIds().size).toBe(0);
    });

    it('derives the group the moment a second session asks the same thing', () => {
      store.addPendingPermission(req('r1', 'live-A'));
      store.addPendingPermission(req('r2', 'live-B'));
      expect(store.getPermissionBatch()!.sessionCount).toBe(2);
      expect([...store.getBatchedRequestIds()].sort()).toEqual(['r1', 'r2']);
    });

    it('is idempotent by request id — the replay races the live push by design', () => {
      store.addPendingPermission(req('r1', 'live-A'));
      store.addPendingPermission(req('r2', 'live-B'));
      const before = store.getPermissionBatch();
      store.addPendingPermission(req('r1', 'live-A')); // the same request, again
      expect(store.getState().pendingPermissions).toHaveLength(2);
      // and nothing re-rendered: same object, not merely an equal one
      expect(store.getPermissionBatch()).toBe(before);
    });

    it('lets a duplicate that KNOWS the card id replace one that does not', () => {
      // main stamps the card id from `cardOfLive` at send time, so a push that
      // beat the binding carries none while the replay behind it does. Keeping
      // the older copy would leave that row reading "unnamed session" for the
      // rest of the run.
      store.addPendingPermission({ ...req('r1', 'live-A'), cardId: undefined });
      store.addPendingPermission(req('r2', 'live-B'));
      store.addPendingPermission(req('r1', 'live-A')); // the replay, with the binding
      expect(store.getState().pendingPermissions.map((p) => p.cardId)).toEqual([
        'card-live-A',
        'card-live-B',
      ]);
      // …and the derive noticed, or nothing would re-read the name
      expect(store.getPermissionBatch()!.members[0].cardId).toBe('card-live-A');
    });

    it('adds a whole replay in ONE write', () => {
      // one notify, not one per request: a fleet coming back from a reload
      // must not pay N full renders for a ledger that settles once
      let ticks = 0;
      store.subscribe(() => ticks++);
      store.addPendingPermissions([req('r1', 'live-A'), req('r2', 'live-B'), req('r3', 'live-C')]);
      expect(ticks).toBe(1);
      expect(store.getPermissionBatch()!.sessionCount).toBe(3);
      // a replay that says nothing new says nothing at all
      store.addPendingPermissions([req('r1', 'live-A'), req('r2', 'live-B')]);
      expect(ticks).toBe(1);
    });

    it('keeps the derived batch IDENTICAL across an unrelated permission event', () => {
      // the guard that stops the grouped card being replaced under the cursor
      store.addPendingPermission(req('r1', 'live-A'));
      store.addPendingPermission(req('r2', 'live-B'));
      const shown = store.getPermissionBatch();
      const ids = store.getBatchedRequestIds();

      store.addPendingPermission(req('r9', 'live-Z', 'something else entirely'));

      expect(store.getPermissionBatch()).toBe(shown);
      expect(store.getBatchedRequestIds()).toBe(ids);
    });

    it('dissolves the group when one member is answered, and frees the survivor', () => {
      // "declining one leaves the other held": the survivor is not answered and
      // not lost — it goes back to its own card's bar, which is exactly what
      // leaving the batched set means
      store.addPendingPermission(req('r1', 'live-A'));
      store.addPendingPermission(req('r2', 'live-B'));
      store.removePendingPermission('r1');

      expect(store.getPermissionBatch()).toBeNull();
      expect(store.getBatchedRequestIds().size).toBe(0);
      expect(store.getState().pendingPermissions.map((p) => p.requestId)).toEqual(['r2']);
    });

    it('ignores a resolution for a request it never held', () => {
      store.addPendingPermission(req('r1', 'live-A'));
      store.addPendingPermission(req('r2', 'live-B'));
      const before = store.getPermissionBatch();
      store.removePendingPermission('never-heard-of-it');
      expect(store.getPermissionBatch()).toBe(before);
    });

    it("takes a dead session's questions out of the group (issue 239)", () => {
      // main's release is best-effort; a grouped card that outlived it would
      // count a session that is gone and offer an Allow that decides nothing
      store.addPendingPermission(req('r1', 'live-A'));
      store.addPendingPermission(req('r2', 'live-B'));
      store.addPendingPermission(req('r3', 'live-C'));

      store.dropPendingPermissionsForLive('live-B');

      expect(store.getState().pendingPermissions.map((p) => p.sessionId)).toEqual([
        'live-A',
        'live-C',
      ]);
      expect(store.getPermissionBatch()!.sessionCount).toBe(2);

      store.dropPendingPermissionsForLive('live-C');
      expect(store.getPermissionBatch()).toBeNull();
    });

    it('notifies subscribers when the group appears and when it goes', () => {
      let ticks = 0;
      store.subscribe(() => ticks++);
      store.addPendingPermission(req('r1', 'live-A'));
      store.addPendingPermission(req('r2', 'live-B'));
      expect(ticks).toBe(2);
      store.removePendingPermission('r2');
      expect(ticks).toBe(3);
      // a no-op drop is not a change
      store.dropPendingPermissionsForLive('live-nobody');
      expect(ticks).toBe(3);
    });
  });
});

// ── cards main has never heard of (#687) ──────────────────────────────────
//
// `state.sessions` is a JOIN since this issue: what `sessions:cards` reported,
// plus the cards whose `sessions:create` was refused — which main cannot report
// because it never wrote a record for them. The gap this closes was not one
// missing rail row: `getRailOrder().flat` is what `SessionGrid`'s
// `layoutCards()` is built from, so a card main had not heard of was invisible
// to maximize, to Ctrl+1..9, to the collapsed strip and to pinning as well.
describe('SessionStore — not-started cards (#687)', () => {
  let store: SessionStore;
  beforeEach(() => {
    store = new SessionStore();
  });

  const notStarted = (id: string, over: Partial<RailSession> = {}) => ({
    id,
    title: id,
    folder: `C:/proj/${id}`,
    ...over,
  });

  it('gives a refused card a row, and puts it in rail order', () => {
    store.setSessions([session('live')]);
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['live']);

    store.markCardNotStarted(notStarted('ghost'));

    expect(store.getState().sessions.map((s) => s.id)).toEqual(['live', 'ghost']);
    // RAIL ORDER is the assertion that matters — it is the list `layoutCards()`
    // walks, so this is what makes maximize able to rearrange around the card.
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['live', 'ghost']);
    expect(store.getRailOrder().flat.find((s) => s.id === 'ghost')?.status).toBe('not-started');
  });

  it('does NOT double a card main already knows about', () => {
    // The case that makes the dedupe load-bearing rather than defensive: a card
    // persisted by an earlier successful start whose folder has since gone
    // reaches `startFailed` on the next look at it — so it is marked here while
    // ALSO being in main's list. Two rows would mean two Ctrl+1..9 positions
    // and two entries in `layoutCards()` for one card.
    store.setSessions([session('a', { status: 'suspended' })]);
    store.markCardNotStarted(notStarted('a'));

    expect(store.getState().sessions.map((s) => s.id)).toEqual(['a']);
    // and MAIN's row is the survivor: it has the accent, the badge and the
    // real status; ours has a title and a folder
    expect(store.getState().sessions[0].status).toBe('suspended');
    expect(store.getState().sessions[0].accent).toBe('var(--accent-test)');
  });

  it('stands the card down the moment main reports it — no clear needed', () => {
    // the self-correcting half: a retry that succeeds shows up as a card in the
    // next `sessions:cards` answer, and the dedupe does the rest
    store.markCardNotStarted(notStarted('a'));
    expect(store.getState().sessions.map((s) => s.id)).toEqual(['a']);
    expect(store.getState().sessions[0].status).toBe('not-started');

    store.setSessions([session('a', { status: 'working' })]);

    expect(store.getState().sessions.map((s) => s.id)).toEqual(['a']);
    expect(store.getState().sessions[0].status).toBe('working');
  });

  it('clears on close, and the row goes with it', () => {
    store.setSessions([session('live')]);
    store.markCardNotStarted(notStarted('ghost'));
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['live', 'ghost']);

    store.clearCardNotStarted('ghost');

    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['live']);
  });

  it('survives a refresh of main\'s list', () => {
    // the regression the private raw list exists to stop: `setSessions` runs on
    // every push from main, and a merge that wrote its own result back as the
    // raw list would either lose the ghost or bake it in for good
    store.markCardNotStarted(notStarted('ghost'));
    store.setSessions([session('a')]);
    store.setSessions([session('a'), session('b')]);

    expect(store.getState().sessions.map((s) => s.id)).toEqual(['a', 'b', 'ghost']);
  });

  it('keeps a task-label push off the joined list', () => {
    // `setTaskLabel` patches the RAW list; patching the joined one would write
    // the ghost into main's half, where the next `setSessions` could not
    // replace it and the dedupe could no longer see it
    store.setSessions([session('a')]);
    store.markCardNotStarted(notStarted('ghost'));
    store.setTaskLabel('a', 'refactoring');

    expect(store.getState().sessions.map((s) => s.id)).toEqual(['a', 'ghost']);
    store.setSessions([session('a')]);
    expect(store.getState().sessions.map((s) => s.id)).toEqual(['a', 'ghost']);
    // THE LINE THAT MAKES THIS TEST REAL. Review caught that the two above pass
    // against the mutation: with the ghost baked into the raw list, `known`
    // holds it, `extra` comes out empty, and the published array has the same
    // ids — and the `setSessions` after it wipes the bake-in before anything
    // looks. The damage shows only here: a clear that deletes the map entry
    // while the raw list goes on publishing the row.
    store.clearCardNotStarted('ghost');
    expect(store.getState().sessions.map((s) => s.id)).toEqual(['a']);
  });

  it('is idempotent by VALUE — a re-mark of the same row notifies nobody', () => {
    // the lazy-spawn effect can re-run; republishing an identical row would
    // hand `useSyncExternalStore` a fresh array every time
    store.markCardNotStarted(notStarted('ghost'));
    let ticks = 0;
    store.subscribe(() => ticks++);

    store.markCardNotStarted(notStarted('ghost'));
    expect(ticks).toBe(0);
    store.clearCardNotStarted('nobody');
    expect(ticks).toBe(0);

    // ...but a rename that landed before the start failed IS a change
    store.markCardNotStarted(notStarted('ghost', { title: 'renamed' }));
    expect(ticks).toBe(1);
    expect(store.getState().sessions[0].title).toBe('renamed');
  });

  it('carries the card into its group, so the row lands in the right bucket', () => {
    // a TOKEN and not `#rrggbb`: group colors are main-owned data, but the
    // no-raw-hex lint rule does not know that and nothing here reads the color
    const groups: RailGroup[] = [{ id: 'g1', name: 'Work', color: 'var(--status-working)' }];
    store.setGroups(groups);
    store.setSessions([session('a', { groupId: 'g1' })]);
    store.markCardNotStarted(notStarted('ghost', { groupId: 'g1' }));

    const order = store.getRailOrder();
    expect(order.buckets.get('g1')).toEqual(['a', 'ghost']);
    expect(order.bucketOf.get('ghost')).toBe('g1');
  });
});

describe('the task label size (#877)', () => {
  let store: SessionStore;
  beforeEach(() => {
    store = new SessionStore();
  });

  it('starts at the default, so a card mounted before main answers shows the most', () => {
    expect(store.getTaskLabelSize()).toBe('full');
  });

  it('takes a size from the shared vocabulary and publishes the change', () => {
    // Every card header reads this through `useSyncExternalStore`: dockview
    // fixes a panel's params at creation, so an already-open card can ONLY be
    // reached by a notification from here.
    let ticks = 0;
    store.subscribe(() => ticks++);
    store.setTaskLabelSize('compact');
    expect(store.getTaskLabelSize()).toBe('compact');
    expect(ticks).toBe(1);
  });

  it('resolves anything outside the vocabulary to the default', () => {
    store.setTaskLabelSize('medium');
    for (const junk of ['MEDIUM', 'tiny', '', 2, null, undefined, {}]) {
      store.setTaskLabelSize(junk);
      expect(store.getTaskLabelSize(), `size: ${JSON.stringify(junk)}`).toBe('full');
      store.setTaskLabelSize('medium');
    }
  });

  it('is idempotent by value — re-setting the same size notifies nobody', () => {
    store.setTaskLabelSize('medium');
    let ticks = 0;
    store.subscribe(() => ticks++);
    store.setTaskLabelSize('medium');
    expect(ticks).toBe(0);
  });
});

describe('SessionStore — dispatch lineage and ephemerality (#951)', () => {
  let store: SessionStore;
  let persisted: Array<Record<string, string> | null>;
  let retire: string[];
  beforeEach(() => {
    store = new SessionStore();
    persisted = [];
    retire = [];
    store.setLineagePersister((blob) => persisted.push(blob));
    store.setDispatchRetirePersister((v) => retire.push(v));
  });

  it('starts with nothing dispatched and nothing written', () => {
    expect(store.getLineage().size).toBe(0);
    expect(persisted).toEqual([]);
    expect(store.getDispatchRetire()).toBe('linger');
    expect(retire).toEqual([]);
  });

  it('init seeds the lineage without writing it back', () => {
    store.initLineage(new Map([['reviewer', 'author']]));
    store.setSessions([session('author'), session('reviewer')]);
    expect(store.getRailOrder().depthOf.get('reviewer')).toBe(1);
    expect(persisted).toEqual([]); // it just READ the blob
  });

  it('⭐ RE-DERIVES RAIL ORDER THE MOMENT A PARENT IS RECORDED', () => {
    // the whole reason `lineage` is in `state` and not a registry: without the
    // re-derive the reviewer would sit at the bottom of its bucket until the next
    // status change happened to recompute the order
    store.setSessions([session('author'), session('other'), session('reviewer')]);
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['author', 'other', 'reviewer']);
    store.setDispatchParent('reviewer', 'author');
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['author', 'reviewer', 'other']);
    expect(persisted.at(-1)).toEqual({ reviewer: 'author' });
  });

  it('a no-op write neither persists nor re-renders', () => {
    store.setDispatchParent('reviewer', 'author');
    const before = store.getRailOrder();
    store.setDispatchParent('reviewer', 'author');
    expect(persisted).toHaveLength(1);
    expect(store.getRailOrder()).toBe(before);
  });

  it('forgetting a card drops it as child AND as parent, and writes the result', () => {
    store.setDispatchParent('r1', 'author');
    store.setDispatchParent('r2', 'author');
    store.forgetDispatchLineage('author');
    expect(store.getLineage().size).toBe(0);
    expect(persisted.at(-1)).toBeNull(); // an empty lineage deletes the key
  });

  it('forgetting a card nothing knows about writes nothing', () => {
    store.setDispatchParent('r1', 'author');
    persisted.length = 0;
    store.forgetDispatchLineage('stranger');
    expect(persisted).toEqual([]);
  });

  it('prune drops records naming cards that are gone', () => {
    store.setDispatchParent('reviewer', 'author');
    store.pruneLineage(['author']);
    expect(store.getLineage().size).toBe(0);
  });

  it('the retire policy is sanitised on the way in, both at init and on a set', () => {
    store.initDispatchRetire('nonsense');
    expect(store.getDispatchRetire()).toBe('linger');
    expect(retire).toEqual([]); // init just read the blob
    store.setDispatchRetire('auto-close');
    expect(store.getDispatchRetire()).toBe('auto-close');
    expect(retire).toEqual(['auto-close']);
    store.setDispatchRetire('auto-close');
    expect(retire).toEqual(['auto-close']); // a no-op does not rewrite
    // ⚠️ AN UNRECOGNISED WRITE IS IGNORED, not defaulted: `pin` is §5.6's word and
    // deliberately not a value here, and running it through the sanitiser would
    // overwrite the `auto-close` the user really chose with a `linger` they did not.
    store.setDispatchRetire('pin');
    expect(store.getDispatchRetire()).toBe('auto-close');
    expect(retire).toEqual(['auto-close']);
  });

  it('⚠️ `reorderSession` respects the nesting: a child cannot step out of its author', () => {
    store.setSessions([session('author'), session('reviewer'), session('other')]);
    store.setDispatchParent('reviewer', 'author');
    expect(store.reorderSession('reviewer', 1)).toBe(false);
    // ...and the author still moves, taking its child with it
    expect(store.reorderSession('author', 1)).toBe(true);
    expect(store.getRailOrder().flat.map((s) => s.id)).toEqual(['other', 'author', 'reviewer']);
  });
});

// #1351: a Direct session's question is held as a permission request, and the
// surfaces say "question" rather than "approval" only when that is ALL the
// card is holding — an approval beside it is the one with a clock.
describe('hasHeldQuestion (#1351)', () => {
  const held = (requestId: string, cardId: string, tool: string) => ({
    requestId,
    sessionId: 'live-' + cardId,
    cardId,
    tool,
    input: {},
  });

  it('is true when the card holds only a question', () => {
    const store = new SessionStore();
    store.addPendingPermission(held('q1', 'c1', 'AskUserQuestion'));
    expect(store.hasHeldQuestion('c1')).toBe(true);
  });

  it('is false when the card holds a question AND an approval', () => {
    const store = new SessionStore();
    store.addPendingPermission(held('q1', 'c1', 'AskUserQuestion'));
    store.addPendingPermission(held('p1', 'c1', 'Bash'));
    expect(store.hasHeldQuestion('c1')).toBe(false);
  });

  it('is false when nothing is held, and does not read another card', () => {
    const store = new SessionStore();
    expect(store.hasHeldQuestion('c1')).toBe(false);
    store.addPendingPermission(held('q2', 'c2', 'AskUserQuestion'));
    expect(store.hasHeldQuestion('c1')).toBe(false);
  });
});

// #1434 made the allow-all mirror tell its subscribers when it moves (for a
// tab/row/pill mark that #1462 removed). The notifications stay; these pin them
// against the live id, which is what the approval path reads.
describe('allow-all mirror notifies its subscribers (#1434)', () => {
  let store: SessionStore;
  beforeEach(() => {
    store = new SessionStore();
  });

  it("follows main's pushed truth, and notifies each change", () => {
    const heard = vi.fn();
    store.subscribe(heard);
    store.mapLiveToCard('live-1', 'card-A');
    expect(store.isAllowAll('live-1')).toBe(false);

    heard.mockClear();
    store.setAllowAllFromMain('live-1', true);
    expect(store.isAllowAll('live-1')).toBe(true);
    expect(heard).toHaveBeenCalled();

    // the click's local copy is a no-op when it is already on, and says nothing
    heard.mockClear();
    store.setAllowAll('live-1');
    expect(heard).not.toHaveBeenCalled();

    store.setAllowAllFromMain('live-1', false);
    expect(store.isAllowAll('live-1')).toBe(false);
    expect(heard).toHaveBeenCalled();
  });

  it('the local click notifies too', () => {
    const heard = vi.fn();
    store.mapLiveToCard('live-1', 'card-A');
    store.subscribe(heard);
    store.setAllowAll('live-1');
    expect(store.isAllowAll('live-1')).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('goes with the session: a retired live id takes the grant with it', () => {
    store.mapLiveToCard('live-1', 'card-A');
    store.setAllowAll('live-1');
    const heard = vi.fn();
    store.subscribe(heard);
    store.forgetCardLiveIds('card-A');
    expect(store.isAllowAll('live-1')).toBe(false);
    expect(heard).toHaveBeenCalled();
  });
});

describe('background work (#1752)', () => {
  let store: SessionStore;
  const task = (id: string) => ({ id, kind: 'local_bash', description: `run ${id}`, startedAt: 1 });
  beforeEach(() => {
    store = new SessionStore();
    store.mapLiveToCard('live-a', 'a');
    store.mapLiveToCard('live-b', 'b');
    store.setSessions([session('a', { status: 'done' }), session('b', { status: 'done' })]);
    store.setEvents([event(1, 'live-a', 'done'), event(2, 'live-b', 'done')]);
  });

  it('is "in the background" only while done AND something is listed', () => {
    expect(store.isInBackground('a')).toBe(false);
    store.setBackgroundTasks('a', [task('x')]);
    expect(store.isInBackground('a')).toBe(true);
    expect(store.backgroundTasksFor('a').map((t) => t.id)).toEqual(['x']);
    // the session wakes to report it: working, not background
    store.setSessions([session('a', { status: 'working' }), session('b', { status: 'done' })]);
    expect(store.isInBackground('a')).toBe(false);
    // the list empties: nothing is running any more
    store.setSessions([session('a', { status: 'done' }), session('b', { status: 'done' })]);
    store.setBackgroundTasks('a', []);
    expect(store.isInBackground('a')).toBe(false);
    expect(store.backgroundTasksFor('a')).toEqual([]);
  });

  it('is out of "N finished" while it runs, and back in when the list empties', () => {
    expect([...store.getFinishedCards()].sort()).toEqual(['a', 'b']);
    store.setBackgroundTasks('a', [task('x')]);
    expect([...store.getFinishedCards()]).toEqual(['b']);
    store.setBackgroundTasks('a', []);
    expect([...store.getFinishedCards()].sort()).toEqual(['a', 'b']);
  });

  it('is never in "N need you" either, the number on the app icon (#1764)', () => {
    // the taskbar badge is `needCount` over this set; a finished turn is not a
    // demand (#1219), with or without a background job
    store.setBackgroundTasks('a', [task('x')]);
    expect(store.getNeedingCards().has('a')).toBe(false);
    store.setBackgroundTasks('a', []);
    expect(store.getNeedingCards().has('a')).toBe(false);
    expect(store.getFinishedCards().has('a')).toBe(true);
  });

  it('offers no "mark as seen" while something still runs: there is no waiting to dismiss', () => {
    expect(store.canDismissWait('a')).toBe(true);
    store.setBackgroundTasks('a', [task('x')]);
    expect(store.canDismissWait('a')).toBe(false);
    expect(store.dismissWait('a')).toBe(false);
    store.setBackgroundTasks('a', []);
    expect(store.canDismissWait('a')).toBe(true);
  });

  it('answers the same empty list for none, so a reader settles by identity', () => {
    expect(store.backgroundTasksFor('a')).toBe(store.backgroundTasksFor('b'));
    expect(store.backgroundTasksFor(undefined)).toBe(store.backgroundTasksFor('a'));
  });

  it('a first pull fills in what no push has answered, and never overwrites a push', () => {
    store.setBackgroundTasks('a', [task('pushed')]);
    store.initBackgroundTasks({ a: [task('stale')], b: [task('y')] });
    expect(store.backgroundTasksFor('a').map((t) => t.id)).toEqual(['pushed']);
    expect(store.backgroundTasksFor('b').map((t) => t.id)).toEqual(['y']);
  });

  it('an empty push for a card with nothing listed changes nothing', () => {
    const before = store.getState();
    store.setBackgroundTasks('a', []);
    expect(store.getState()).toBe(before);
  });

  // #1773: main's feed still files the held `done`; the window leaves it out
  describe('the Events list and the Ctrl+Space queue (#1773)', () => {
    const ids = (es: readonly EventDto[]) => es.map((e) => e.id);

    it('leave the finished row out while the job runs, and take it back when the list empties', () => {
      expect(ids(store.getListedEvents())).toEqual([1, 2]);
      expect(ids(store.getQueue())).toEqual([1, 2]);
      store.setBackgroundTasks('a', [task('x')]);
      expect(ids(store.getListedEvents())).toEqual([2]);
      expect(ids(store.getAttentionEvents())).toEqual([2]);
      expect(ids(store.getQueue())).toEqual([2]);
      // the raw feed is untouched: main's hold needs that row
      expect(ids(store.getState().events)).toEqual([1, 2]);
      store.setBackgroundTasks('a', []);
      expect(ids(store.getListedEvents())).toEqual([1, 2]);
      expect(ids(store.getQueue())).toEqual([1, 2]);
    });

    it('the walk never lands on it', () => {
      store.setBackgroundTasks('a', [task('x')]);
      expect(store.advanceQueue()?.id).toBe(2);
      // wraps back to the same one: the background row is not in the round
      expect(store.advanceQueue()?.id).toBe(2);
      store.setBackgroundTasks('b', [task('y')]);
      // nothing left: a dead press, not a jump to a session still running
      expect(store.advanceQueue()).toBeNull();
    });

    it('leaves out a looked-at row too: "calm" is not true of a job still running', () => {
      store.setEvents([event(3, 'live-a', 'ready'), event(2, 'live-b', 'done')]);
      store.setBackgroundTasks('a', [task('x')]);
      expect(ids(store.getListedEvents())).toEqual([2]);
    });

    it('keeps a returned review on the same card: it is about another session', () => {
      store.setEvents([event(1, 'live-a', 'done'), event(4, 'live-a', 'dispatch-result')]);
      store.setBackgroundTasks('a', [task('x')]);
      expect(ids(store.getListedEvents())).toEqual([4]);
      expect(ids(store.getQueue())).toEqual([4]);
    });

    it('follows the status: a card that is not done is not "in the background"', () => {
      store.setBackgroundTasks('a', [task('x')]);
      expect(ids(store.getListedEvents())).toEqual([2]);
      // the status moves first (a resumed session's push before the feed's):
      // the row the feed still holds is not hidden by a list that no longer
      // describes a finished turn
      store.setSessions([session('a', { status: 'working' }), session('b', { status: 'done' })]);
      expect(ids(store.getListedEvents())).toEqual([1, 2]);
    });

    it('a status push that changes nothing here keeps every list identical', () => {
      store.setBackgroundTasks('a', [task('x')]);
      const listed = store.getListedEvents();
      const attention = store.getAttentionEvents();
      const queue = store.getQueue();
      store.setSessions([session('a', { status: 'done', title: 'renamed' }), session('b', { status: 'done' })]);
      expect(store.getListedEvents()).toBe(listed);
      expect(store.getAttentionEvents()).toBe(attention);
      expect(store.getQueue()).toBe(queue);
    });

    it('is the raw feed itself while nothing is in the background', () => {
      expect(store.getListedEvents()).toBe(store.getState().events);
    });
  });
});

describe('the last active session (E43)', () => {
  it('survives an active document, and follows the next session', () => {
    const store = new SessionStore();
    store.setActiveCard('a');
    store.setActiveCard(null); // a document or a diff took the active panel
    expect(store.getState().activeCard).toBeNull();
    expect(store.getState().lastActiveCard).toBe('a');
    store.setActiveCard('b');
    expect(store.getState().lastActiveCard).toBe('b');
  });
});

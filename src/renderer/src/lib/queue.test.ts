import { describe, it, expect } from 'vitest';
import {
  AttentionEvent,
  attentionQueue,
  callOf,
  finishedCards,
  callingCards,
  nextInQueue,
  panelOrder,
  queueable,
  withoutBackground,
  withVisit,
} from './queue';

let nextId = 1;
function ev(
  kind: AttentionEvent['kind'],
  sessionId: string,
  atMinute: number,
  id = nextId++,
): AttentionEvent {
  return { id, sessionId, kind, at: `2026-07-26T10:${String(atMinute).padStart(2, '0')}:00.000Z` };
}

describe('attentionQueue — priority ordering (§5.8)', () => {
  it('orders needs-permission -> needs-input -> crashed -> done', () => {
    // deliberately fed in the WRONG order, and newest-first within it, so a
    // pass-through implementation cannot accidentally satisfy this
    const events = [ev('done', 'd', 1), ev('crashed', 'c', 2), ev('needs-input', 'i', 3), ev('needs-permission', 'p', 4)];
    expect(attentionQueue(events).map((e) => e.sessionId)).toEqual(['p', 'i', 'c', 'd']);
  });

  it('is OLDEST first inside one priority band — longest wait is owed first', () => {
    const events = [ev('needs-permission', 'newer', 30), ev('needs-permission', 'older', 5)];
    expect(attentionQueue(events).map((e) => e.sessionId)).toEqual(['older', 'newer']);
  });

  it('breaks an exact timestamp tie by event id, not input order', () => {
    const later = ev('crashed', 'later', 10, 99);
    const earlier = ev('crashed', 'earlier', 10, 7);
    expect(attentionQueue([later, earlier]).map((e) => e.sessionId)).toEqual(['earlier', 'later']);
  });

  it('EXCLUDES ready — acknowledged work is reviewed, not to-do', () => {
    const events = [ev('ready', 'seen', 1), ev('done', 'unseen', 2)];
    expect(attentionQueue(events).map((e) => e.sessionId)).toEqual(['unseen']);
  });

  it('is empty when nothing needs a human', () => {
    expect(attentionQueue([ev('ready', 'a', 1)])).toEqual([]);
    expect(attentionQueue([])).toEqual([]);
  });

  it('does not mutate the events it was handed', () => {
    const events = [ev('done', 'd', 1), ev('needs-permission', 'p', 2)];
    const before = events.map((e) => e.sessionId);
    attentionQueue(events);
    expect(events.map((e) => e.sessionId)).toEqual(before);
  });
});

describe('nextInQueue — the Ctrl+Space walk', () => {
  it('clears three sessions in priority order under repeated presses', () => {
    // the item's headline done-when, as a unit test: nothing about the
    // sessions' STATE changes between presses — only the visited set moves
    const events = [ev('crashed', 'c', 1), ev('needs-permission', 'p', 2), ev('needs-input', 'i', 3)];
    const seen: string[] = [];
    let visited: ReadonlySet<number> = new Set();
    for (let i = 0; i < 3; i++) {
      const r = nextInQueue(events, visited);
      seen.push(r.next!.sessionId);
      visited = r.visited;
      expect(r.wrapped).toBe(false);
    }
    expect(seen).toEqual(['p', 'i', 'c']);
  });

  it('wraps to the head once everything has been visited', () => {
    const events = [ev('needs-permission', 'p', 1), ev('needs-input', 'i', 2)];
    let visited: ReadonlySet<number> = new Set();
    visited = nextInQueue(events, visited).visited;
    visited = nextInQueue(events, visited).visited;
    const third = nextInQueue(events, visited);
    expect(third.next!.sessionId).toBe('p');
    expect(third.wrapped).toBe(true);
    // and the walk continues cleanly after the wrap rather than sticking
    expect(nextInQueue(events, third.visited).next!.sessionId).toBe('i');
  });

  it('no-ops on an empty queue', () => {
    const r = nextInQueue([ev('ready', 'a', 1)], new Set());
    expect(r.next).toBeNull();
    expect(r.wrapped).toBe(false);
  });

  it('a session that calls AGAIN re-enters the walk (visited is keyed by event id)', () => {
    // visit the only item...
    const first = ev('needs-input', 'talky', 1, 100);
    const r1 = nextInQueue([first], new Set());
    expect(r1.next!.id).toBe(100);
    // ...then the session goes quiet and calls back: EventFeed mints a NEW id
    const again = ev('needs-permission', 'talky', 9, 101);
    const r2 = nextInQueue([again], r1.visited);
    expect(r2.next!.id).toBe(101);
    expect(r2.wrapped).toBe(false); // a genuine new call, not a wrap-around
  });

  it('an answered item leaves the queue and the walk moves on', () => {
    const held = ev('needs-permission', 'p', 1);
    const waiting = ev('needs-input', 'i', 2);
    const r1 = nextInQueue([held, waiting], new Set());
    expect(r1.next!.sessionId).toBe('p');
    // the human allows it: the feed drops that session's event entirely
    const r2 = nextInQueue([waiting], r1.visited);
    expect(r2.next!.sessionId).toBe('i');
  });

  it('prunes visited ids that are no longer queued', () => {
    const gone = ev('crashed', 'gone', 1, 200);
    const stays = ev('crashed', 'stays', 2, 201);
    const r1 = nextInQueue([gone, stays], new Set());
    expect(r1.visited.has(200)).toBe(true);
    // 'gone' is closed; its id must not linger in the set forever
    const r2 = nextInQueue([stays], r1.visited);
    expect(r2.visited.has(200)).toBe(false);
    expect(r2.visited.has(201)).toBe(true);
  });

  it('a newly arrived higher-priority item cuts the line ahead of unvisited work', () => {
    const low = ev('done', 'd', 1);
    const r1 = nextInQueue([low], new Set());
    expect(r1.next!.sessionId).toBe('d');
    const urgent = ev('needs-permission', 'p', 5);
    expect(nextInQueue([low, urgent], r1.visited).next!.sessionId).toBe('p');
  });
});

describe('withVisit — the shared prune rule', () => {
  it('is the same rule the hotkey walk uses, so a click and a jump agree', () => {
    // a click marks a row visited; the very next hotkey press must skip it
    const p = ev('needs-permission', 'p', 1, 300);
    const i = ev('needs-input', 'i', 2, 301);
    const clicked = withVisit(new Set(), [p, i], 300);
    expect(nextInQueue([p, i], clicked).next!.id).toBe(301);
  });

  it('drops ids that are no longer queued rather than growing forever', () => {
    const stays = ev('crashed', 'stays', 2, 401);
    const visited = withVisit(new Set([400, 999]), [stays], 401);
    expect([...visited]).toEqual([401]);
  });

  it('treats an acknowledged (ready) event as gone — it is out of the queue', () => {
    const reviewed = ev('ready', 'r', 1, 500);
    const live = ev('done', 'd', 2, 501);
    expect([...withVisit(new Set([500]), [reviewed, live], 501)]).toEqual([501]);
  });
});

describe('panelOrder — what the Events panel renders', () => {
  it('puts the queue first and the reviewed tail after it', () => {
    const events = [ev('ready', 'r', 1), ev('done', 'd', 2), ev('needs-permission', 'p', 3)];
    expect(panelOrder(events).map((e) => e.sessionId)).toEqual(['p', 'd', 'r']);
  });

  it('shows the reviewed tail newest first — down there it is a log again', () => {
    const events = [ev('ready', 'old', 1), ev('ready', 'new', 20)];
    expect(panelOrder(events).map((e) => e.sessionId)).toEqual(['new', 'old']);
  });

  it('never drops an event the feed is holding', () => {
    const events = [ev('ready', 'r', 1), ev('crashed', 'c', 2), ev('done', 'd', 3)];
    expect(panelOrder(events)).toHaveLength(events.length);
  });
});

describe('callingCards — what every count of calls counts (#621, issue 2341)', () => {
  /** the app's map: live session id -> the card it is bound to */
  const bound = (m: Record<string, string>) => (liveId: string) => m[liveId] ?? liveId;

  it('is the set of cards with an outstanding demand', () => {
    const events = [ev('needs-permission', 'l1', 1), ev('crashed', 'l2', 2)];
    expect([...callingCards(events, bound({ l1: 'c1', l2: 'c2' })).keys()].sort()).toEqual(['c1', 'c2']);
  });

  it('ONLY an approval and a question are "needs you"; the others say what they are', () => {
    const call = (kind: AttentionEvent['kind']) => callingCards([ev(kind, 'l1', 1)], bound({})).get('l1');
    expect(call('needs-permission')).toBe('needs');
    expect(call('needs-input')).toBe('needs');
    expect(call('crashed')).toBe('crashed');
    expect(call('looping')).toBe('looping');
    expect(call('dispatch-result')).toBe('waiting');
    expect(call('done')).toBeUndefined();
    expect(call('ready')).toBeUndefined();
    // two on one card: the more urgent, in whichever order they came
    const two = [ev('looping', 'l1', 1), ev('needs-input', 'l1', 2), ev('dispatch-result', 'l1', 3)];
    for (const events of [two, [...two].reverse()]) expect([...callingCards(events, bound({}))]).toEqual([['l1', 'needs']]);
  });

  it('does NOT hold finished work: that is the other count (#1219)', () => {
    // the owner, of a session showing its summary: "It's kind of waiting for
    // anything, but it doesn't really need me."
    const events = [ev('needs-permission', 'l1', 1), ev('done', 'l2', 2)];
    const map = bound({ l1: 'c1', l2: 'c2' });
    expect([...callingCards(events, map).keys()]).toEqual(['c1']);
    expect([...finishedCards(events, map)]).toEqual(['c2']);
    expect(callOf(ev('done', 'l2', 2))).toBeUndefined();
    // ...while the QUEUE still ends with it: the list's order and the hotkey's
    // walk are unchanged
    expect(queueable(ev('done', 'l2', 2))).toBe(true);
    expect(attentionQueue(events).map((e) => e.kind)).toEqual(['needs-permission', 'done']);
  });

  it('DROPS a dismissed session — the whole of #621', () => {
    // `EventFeed.forget` is what the ✕ calls: the event simply leaves the list.
    // Nothing about the session's STATUS moved, which is why a status-derived
    // counter went on reporting it.
    const events = [ev('needs-permission', 'l1', 1), ev('needs-input', 'l2', 2)];
    const afterDismiss = events.filter((e) => e.sessionId !== 'l1');
    expect([...callingCards(afterDismiss, bound({ l1: 'c1', l2: 'c2' })).keys()]).toEqual(['c2']);
  });

  it('drops an ACKNOWLEDGED done — `ready` is not a demand', () => {
    // EventFeed.acknowledge rewrites done -> ready when you open the session.
    // "Finished, and you have looked at it" is not something still waiting.
    expect([...callingCards([ev('ready', 'l1', 1)], bound({ l1: 'c1' })).keys()]).toEqual([]);
    expect(queueable(ev('ready', 'l1', 1))).toBe(false);
  });

  it('is keyed by CARD, so two live ids of one card count once', () => {
    // a restarted session is a new live id under the same card; the rail draws
    // one row for it and the header must say 1, not 2
    const events = [ev('done', 'l1', 1), ev('needs-input', 'l2', 2)];
    expect([...callingCards(events, bound({ l1: 'c1', l2: 'c1' })).keys()]).toEqual(['c1']);
  });

  it('agrees with the queue about what is outstanding', () => {
    // one predicate behind both, so the to-do list and the counters cannot
    // describe different work
    // ...across the TWO counts since #1219: every queued row is in exactly one
    const events = [ev('ready', 'l1', 1), ev('crashed', 'l2', 2), ev('done', 'l3', 3)];
    expect(callingCards(events, bound({})).size + finishedCards(events, bound({})).size).toBe(
      attentionQueue(events).length
    );
  });

  it('is empty for an empty feed', () => {
    expect(callingCards([], bound({})).size).toBe(0);
  });
});

describe('finishedCards — what every "N finished" counts (#1219)', () => {
  const bound = (m: Record<string, string>) => (liveId: string) => m[liveId] ?? liveId;

  it('is the cards with a done nobody has looked at', () => {
    const events = [ev('done', 'l1', 1), ev('ready', 'l2', 2), ev('needs-input', 'l3', 3)];
    expect([...finishedCards(events, bound({ l1: 'c1', l2: 'c2', l3: 'c3' }))]).toEqual(['c1']);
  });

  it('LOOKING clears it: an acknowledged done is `ready`, and is in neither count', () => {
    const map = bound({ l1: 'c1' });
    expect(finishedCards([ev('ready', 'l1', 1)], map).size).toBe(0);
    expect(callingCards([ev('ready', 'l1', 1)], map).size).toBe(0);
  });

  it('a card is in AT MOST ONE count, and a demand wins', () => {
    // one card, two rows: a restarted session's old done, and a live question.
    // Counted once, for the question: the two numbers must add up to lit rows.
    const events = [ev('done', 'l1', 1), ev('needs-input', 'l2', 2)];
    const map = bound({ l1: 'c1', l2: 'c1' });
    expect([...callingCards(events, map).keys()]).toEqual(['c1']);
    expect(finishedCards(events, map).size).toBe(0);
    // ...and the same for an author whose own turn is done with a review waiting
    const author = [ev('done', 'a', 1), ev('dispatch-result', 'a', 2)];
    expect(finishedCards(author, bound({})).size).toBe(0);
    expect(callingCards(author, bound({})).size).toBe(1);
  });

  it('only a done: looking can never take a blocked session out of a count', () => {
    for (const kind of ['needs-permission', 'needs-input', 'crashed'] as const) {
      expect(finishedCards([ev(kind, 'l1', 1)], bound({})).size).toBe(0);
      expect(callingCards([ev(kind, 'l1', 1)], bound({})).size).toBe(1);
    }
  });
});

describe('dispatch-result in the queue (P2-E13-05)', () => {
  it('is an outstanding demand — a finding nobody has injected still needs you', () => {
    expect(queueable(ev('dispatch-result', 'l1', 1))).toBe(true);
  });

  it('outranks a plain done, and still yields to anything blocked', () => {
    const events = [
      ev('done', 'l1', 1),
      ev('dispatch-result', 'l2', 2),
      ev('needs-permission', 'l3', 3),
      ev('crashed', 'l4', 4),
    ];
    expect(attentionQueue(events).map((e) => e.kind)).toEqual([
      'needs-permission',
      'crashed',
      'dispatch-result',
      'done',
    ]);
  });

  it('counts its CARD as waiting for you', () => {
    const events = [ev('dispatch-result', 'author', 1)];
    expect([...callingCards(events, (id) => (id === 'author' ? 'c1' : id))]).toEqual([['c1', 'waiting']]);
  });

  it("walks with the rest of the queue rather than beside it", () => {
    // Two rows on ONE session is new (the author's own status plus a result),
    // and the walk is keyed by EVENT id, so both are reachable.
    const events = [ev('dispatch-result', 'author', 1), ev('done', 'author', 2)];
    const first = nextInQueue(events, new Set());
    const second = nextInQueue(events, first.visited);
    expect([first.next!.kind, second.next!.kind]).toEqual(['dispatch-result', 'done']);
  });
});

describe('a DELIVERED dispatch result (P2-E13-05)', () => {
  const delivered = (id: number): AttentionEvent => ({
    ...ev('dispatch-result', 'author', 5, id),
    dispatch: { outcome: 'delivered' },
  });

  // `ready`'s relationship to `done`, one family over: the row stays listed —
  // it is how the user knows where the findings went — and stops being a demand.
  it('is not a demand any more, and is not queued', () => {
    expect(queueable(delivered(1))).toBe(false);
    expect(attentionQueue([delivered(1)])).toEqual([]);
  });

  it('still appears in the panel, below the queue', () => {
    const ordered = panelOrder([delivered(1), ev('done', 'l2', 2)]);
    expect(ordered.map((e) => e.kind)).toEqual(['done', 'dispatch-result']);
  });

  it('stops counting its card', () => {
    expect([...callingCards([delivered(1)], () => 'c1').keys()]).toEqual([]);
  });

  // The three that are not `delivered` all still want a human — "your reviewer
  // died" is news even though its row has no button.
  it.each(['reported', 'silent', 'ended'] as const)('an %s result is still queued', (outcome) => {
    const e: AttentionEvent = { ...ev('dispatch-result', 'author', 5), dispatch: { outcome } };
    expect(queueable(e)).toBe(true);
  });

  // A row main pushed before this field existed, or one a test hands over bare.
  it('a result with no outcome on it is queued, not silently dropped', () => {
    expect(queueable(ev('dispatch-result', 'author', 5))).toBe(true);
  });
});

describe('withoutBackground — a session still running something is not finished (#1773)', () => {
  const running = (...ids: string[]) => (sessionId: string) => ids.includes(sessionId);

  it("leaves out a background session's done and ready, and nothing else of anyone's", () => {
    const events = [
      ev('done', 'bg', 1, 501),
      ev('done', 'other', 2, 502),
      ev('needs-permission', 'p', 3, 503),
      ev('ready', 'bg2', 4, 504),
    ];
    expect(withoutBackground(events, running('bg', 'bg2')).map((e) => e.id)).toEqual([502, 503]);
  });

  it("keeps a background session's returned review: it is about another session", () => {
    const events = [ev('done', 'bg', 1, 511), ev('dispatch-result', 'bg', 2, 512)];
    expect(withoutBackground(events, running('bg')).map((e) => e.id)).toEqual([512]);
  });

  it('keeps a demand: a session that asks is not in the background', () => {
    // the store only answers true for a `done` card, so this is the rule's
    // own guard against a probe that says otherwise
    const events = [ev('needs-input', 'bg', 1, 521), ev('crashed', 'bg2', 2, 522)];
    expect(withoutBackground(events, running('bg', 'bg2')).map((e) => e.id)).toEqual([521, 522]);
  });

  it('is the same array when nothing is left out', () => {
    const events = [ev('done', 'a', 1), ev('needs-input', 'b', 2)];
    expect(withoutBackground(events, running())).toBe(events);
    expect(withoutBackground(events, running('b'))).toBe(events);
  });

  it('the queue built over it never reaches the background session', () => {
    const events = [ev('done', 'bg', 1, 531), ev('done', 'other', 2, 532)];
    const listed = withoutBackground(events, running('bg'));
    const first = nextInQueue(listed, new Set());
    expect(first.next?.id).toBe(532);
    expect(nextInQueue(listed, first.visited).next?.id).toBe(532);
  });
});

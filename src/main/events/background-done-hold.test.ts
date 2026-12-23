import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKGROUND_SETTLE_MS, BackgroundDoneHold } from './background-done-hold';
import type { FeedEvent } from './feed';
import type { SessionStatus } from '../../shared/sessions';

// A small world: each session's status, background list and feed row, driven
// in the order main delivers them. The manager applies a status change BEFORE
// it runs its engine-event listeners, and the hold's status listener runs
// before the feed files the row (`index.ts` registers it first). `announced`
// is what reached the notifier.
function world() {
  const status = new Map<string, SessionStatus | undefined>();
  const running = new Map<string, number>();
  const rows = new Map<string, FeedEvent | undefined>();
  let nextId = 1;
  const announced: FeedEvent[] = [];
  // what `feed.onEvent` does in main: announce unless held
  const feedSays = (e: FeedEvent) => {
    if (!hold.offer(e)) announced.push(e);
  };
  const hold: BackgroundDoneHold = new BackgroundDoneHold({
    inBackground: (s) => (running.get(s) ?? 0) > 0,
    statusOf: (s) => status.get(s),
    // `EventFeed.refileDone`: the same row under a new id, back through the listener
    refile: (s) => {
      if (rows.get(s)?.kind !== 'done') return false;
      const row: FeedEvent = { id: nextId++, sessionId: s, kind: 'done', at: '' };
      rows.set(s, row);
      feedSays(row);
      return true;
    },
  });
  const setStatus = (s: string, to: SessionStatus) => {
    if (status.get(s) === to) return; // the manager raises no change for a non-move
    status.set(s, to);
    hold.statusChanged(s, to);
    if (to === 'done') {
      const row: FeedEvent = { id: nextId++, sessionId: s, kind: 'done', at: '' };
      rows.set(s, row);
      feedSays(row);
    } else {
      rows.set(s, undefined);
    }
  };
  const w = {
    hold,
    announced,
    /** a status move that is not a turn's end (a prompt, output, a request) */
    status(to: SessionStatus, s = 's') {
      setStatus(s, to);
    },
    /** the turn's `result`: the status reaches `done`, then the `turn-end` event */
    turnEnd(s = 's') {
      setStatus(s, 'done');
      hold.engineEvent(s, { type: 'turn-end' });
    },
    /** the CLI's background list changed (StreamBackground's onChange, then the raw event) */
    background(n: number, s = 's') {
      running.set(s, n);
      hold.backgroundChanged(s, n);
      hold.engineEvent(s, { type: 'background-work' });
    },
    /** any other engine traffic: the wake turn's `system:init` comes first */
    traffic(s = 's') {
      hold.engineEvent(s, { type: 'commands' });
    },
    /** a turn that produces output and ends: init, output (working), result */
    wakeTurn(s = 's') {
      w.traffic(s);
      w.status('working', s);
      w.turnEnd(s);
    },
    /** the user looked at it: the feed turns `done` into `ready` */
    acknowledge(s = 's') {
      const row = rows.get(s);
      if (row) rows.set(s, { ...row, kind: 'ready' });
    },
    /** the session's record is gone (closed) */
    removed(s = 's') {
      status.set(s, undefined);
      rows.set(s, undefined);
    },
    /** the #1359 order: the status reaches `done` (helpers-done) while the list is not yet updated */
    doneBeforeListEmpties(s = 's') {
      setStatus(s, 'done');
    },
  };
  return w;
}

/** the quiet window runs out, and the one more pass of the event loop after it */
const quietWindow = () => vi.advanceTimersByTime(BACKGROUND_SETTLE_MS + 1);

describe('BackgroundDoneHold (#1764)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('announces a finished turn with nothing in the background at once, as before', () => {
    const w = world();
    w.status('working');
    w.turnEnd();
    expect(w.announced.map((e) => e.kind)).toEqual(['done']);
  });

  it('does not announce a turn that ends with a background job still running', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(w.announced).toEqual([]);
  });

  it('passes every kind but done straight through, background or not', () => {
    const w = world();
    w.background(1);
    for (const kind of ['needs-permission', 'needs-input', 'crashed', 'ready', 'dispatch-result'] as const) {
      expect(w.hold.offer({ id: 9, sessionId: 's', kind, at: '' })).toBe(false);
    }
  });

  it('the job ends and the CLI wakes the session: the wake turn is announced, exactly once', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd(); // held
    // measured order: the list empties, then `system:init` ~90 ms later, then output
    w.background(0);
    vi.advanceTimersByTime(90);
    w.traffic();
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 5); // a very slow model: nothing goes out
    expect(w.announced).toEqual([]);
    w.status('working');
    w.turnEnd();
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(w.announced.map((e) => e.kind)).toEqual(['done']);
  });

  it('a wake turn that ends with no output (the status never moves) announces the held turn, once', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    w.background(0);
    w.traffic(); // init
    w.hold.engineEvent('s', { type: 'turn-end' }); // result with no output: still `done`
    expect(w.announced.map((e) => e.kind)).toEqual(['done']);
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(w.announced).toHaveLength(1);
  });

  it('a turn that starts BEFORE the list empties opens no quiet window, so a slow reply is not doubled', () => {
    // the order measured for `local_bash` is list-empty THEN init; if another
    // kind of job differs, this is what keeps it to one announcement
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    w.traffic(); // init while the job is still listed
    w.background(0);
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 5);
    expect(w.announced).toEqual([]);
    w.status('working');
    w.turnEnd();
    expect(w.announced.map((e) => e.kind)).toEqual(['done']);
  });

  it('the job ends and NO turn follows: the held turn is announced once, after the quiet window', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    w.background(0);
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS - 1);
    expect(w.announced).toEqual([]);
    vi.advanceTimersByTime(2); // the window, then one more pass of the event loop
    expect(w.announced.map((e) => e.kind)).toEqual(['done']);
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(w.announced).toHaveLength(1);
  });

  it('a Monitor: every tick turn that ends with it still listed is held; its last end is announced once', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd(); // held
    for (let tick = 0; tick < 3; tick++) w.wakeTurn(); // each ends still listed: held again
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(w.announced).toEqual([]);
    w.background(0);
    w.wakeTurn();
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(w.announced.map((e) => e.kind)).toEqual(['done']);
  });

  it('the issue-1359 order (status reaches done before the list empties) is announced at once, once', async () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    w.status('working'); // a helper's output after the turn
    // helpers-done: the status moves on the same event that empties the list,
    // and the hold reads the list before StreamBackground has
    w.doneBeforeListEmpties();
    expect(w.announced).toEqual([]);
    w.background(0);
    await Promise.resolve(); // the frame is through: the re-check
    expect(w.announced.map((e) => e.kind)).toEqual(['done']);
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(w.announced).toHaveLength(1);
  });

  it('a released row is a NEW row, so the window sees it as news too', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    const heldId = 1;
    w.background(0);
    quietWindow();
    expect(w.announced).toHaveLength(1);
    expect(w.announced[0].id).not.toBe(heldId);
  });

  it('a tick turn that ends with no output while the job runs does not block the quiet-window release', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    w.traffic(); // a turn starts while the job is listed...
    w.hold.engineEvent('s', { type: 'turn-end' }); // ...and ends without moving the status
    w.background(0); // then the job ends quietly
    quietWindow();
    expect(w.announced.map((e) => e.kind)).toEqual(['done']);
  });

  it('a session that asks for permission after its job ends is not announced as finished', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    w.background(0);
    w.status('needs-permission'); // the feed's own needs-permission row is announced by the feed
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(w.announced).toEqual([]);
  });

  it('a row the user already looked at is not called out when the job ends', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    w.acknowledge();
    w.background(0);
    quietWindow();
    expect(w.announced).toEqual([]);
  });

  it('a new job listed during the quiet window keeps it held', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    w.background(0);
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS / 2);
    w.background(1);
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(w.announced).toEqual([]);
    // and when that one ends quietly, it is announced once
    w.background(0);
    quietWindow();
    expect(w.announced.map((e) => e.kind)).toEqual(['done']);
  });

  it('a session that exits is never announced afterwards, whichever comes first', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    w.hold.forget('s');
    w.background(0); // StreamBackground empties the list when the process goes
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(w.announced).toEqual([]);

    const v = world();
    v.status('working');
    v.background(1);
    v.turnEnd();
    v.background(0);
    v.hold.forget('s');
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(v.announced).toEqual([]);
  });

  it('a session that is closed (its list emptied first, then its record goes) is not announced', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    // tearDownLive empties the list before the manager drops the record
    w.background(0);
    w.removed();
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(w.announced).toEqual([]);
  });

  it('two sessions are held and released independently', () => {
    const w = world();
    for (const s of ['a', 'b']) {
      w.status('working', s);
      w.background(1, s);
      w.turnEnd(s);
    }
    w.background(0, 'a'); // a's job ends quietly
    w.traffic('b'); // b is doing something unrelated
    quietWindow();
    expect(w.announced.map((e) => e.sessionId)).toEqual(['a']);
    w.background(0, 'b');
    w.wakeTurn('b');
    expect(w.announced.map((e) => e.sessionId)).toEqual(['a', 'b']);
  });

  // What the CLI sends after a turn has ended, in the order it is sent. None of
  // it is the session talking (issue 2145 broke both announcements this way).
  describe.each(['prompt-over', 'prompt-suggestion', 'remote-control'])('a `%s` after the turn has ended', (type) => {
    it('leaves the quiet window: a job whose end starts no turn is announced once', () => {
      const w = world();
      w.status('working');
      w.background(1);
      w.turnEnd();
      w.hold.engineEvent('s', { type });
      w.background(0);
      w.hold.engineEvent('s', { type });
      expect(w.announced).toEqual([]);
      quietWindow();
      expect(w.announced.map((e) => e.kind)).toEqual(['done']);
      quietWindow();
      expect(w.announced).toHaveLength(1);
    });

    it('and the wake turn is still seen as one: it stops the window, and is announced once', () => {
      const w = world();
      w.status('working');
      w.background(1);
      w.turnEnd();
      w.hold.engineEvent('s', { type });
      w.background(0);
      expect(vi.getTimerCount()).toBe(1);
      w.traffic();
      expect(vi.getTimerCount()).toBe(0);
      w.wakeTurn();
      quietWindow();
      expect(w.announced).toHaveLength(1);
    });
  });

  it('fails open: a probe that throws in offer announces as usual', () => {
    const hold = new BackgroundDoneHold({
      inBackground: () => {
        throw new Error('boom');
      },
      statusOf: () => 'done',
      refile: () => false,
    });
    expect(hold.offer({ id: 1, sessionId: 's', kind: 'done', at: '' })).toBe(false);
  });

  it('a status probe that throws later costs the fallback, never an exception', async () => {
    let listed = true;
    const refile = vi.fn(() => true);
    const hold = new BackgroundDoneHold({
      inBackground: () => listed,
      statusOf: () => {
        throw new Error('boom');
      },
      refile,
    });
    expect(hold.offer({ id: 1, sessionId: 's', kind: 'done', at: '' })).toBe(true);
    listed = false;
    await Promise.resolve();
    expect(() => hold.backgroundChanged('s', 0)).not.toThrow();
    expect(() => hold.engineEvent('s', { type: 'turn-end' })).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
    expect(refile).not.toHaveBeenCalled();
  });

  it('dispose leaves no timer behind, and none starts after it', () => {
    const w = world();
    w.status('working');
    w.background(1);
    w.turnEnd();
    w.background(0);
    w.hold.dispose();
    expect(vi.getTimerCount()).toBe(0);
    w.background(1);
    w.turnEnd();
    w.background(0);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(BACKGROUND_SETTLE_MS * 10);
    expect(w.announced).toEqual([]);
  });
});

// Restored sessions start a few at a time (issue 2040).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createStartQueue,
  restoredSessionCardIds,
  START_BATCH,
  START_CAP_MS,
  START_GAP_MS,
} from './start-queue';

/** a start main has not answered yet, and the means to answer it */
function pendingStart(): { run: () => Promise<unknown>; answer: () => void; calls: () => number } {
  let resolve: (() => void) | undefined;
  let calls = 0;
  return {
    run: () => {
      calls += 1;
      return new Promise<void>((r) => {
        resolve = r;
      });
    },
    answer: () => resolve?.(),
    calls: () => calls,
  };
}

/** let resolved promises' `.then`s run */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('the restored-start queue (issue 2040)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('starts a few restored cards at once and holds the rest', () => {
    const q = createStartQueue({ batch: 3 });
    const ids = ['a', 'b', 'c', 'd', 'e'];
    q.hold(ids);
    const starts = ids.map(() => pendingStart());
    ids.forEach((id, i) => q.request(id, starts[i].run));
    expect(starts.map((s) => s.calls())).toEqual([1, 1, 1, 0, 0]);
    expect(q.isWaiting('d')).toBe(true);
    expect(q.isWaiting('a')).toBe(false);
    expect(q.waitingCount()).toBe(2);
  });

  it('frees a slot a gap after main answers, then starts the next in line', async () => {
    const q = createStartQueue({ batch: 1, gapMs: 1_000 });
    q.hold(['a', 'b']);
    const a = pendingStart();
    const b = pendingStart();
    q.request('a', a.run);
    q.request('b', b.run);
    expect(b.calls()).toBe(0);
    a.answer();
    await settle();
    vi.advanceTimersByTime(999);
    expect(b.calls()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(b.calls()).toBe(1);
    expect(q.isWaiting('b')).toBe(false);
  });

  it('a failed start frees its slot the same way', async () => {
    const q = createStartQueue({ batch: 1, gapMs: 10 });
    q.hold(['a', 'b']);
    const b = pendingStart();
    q.request('a', () => Promise.reject(new Error('refused')));
    q.request('b', b.run);
    await settle();
    vi.advanceTimersByTime(10);
    expect(b.calls()).toBe(1);
  });

  it('a start main never answers holds its slot only until the cap (fail-open)', () => {
    const q = createStartQueue({ batch: 1, capMs: 5_000 });
    q.hold(['a', 'b']);
    const b = pendingStart();
    q.request('a', pendingStart().run);
    q.request('b', b.run);
    vi.advanceTimersByTime(4_999);
    expect(b.calls()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(b.calls()).toBe(1);
  });

  it('a slot frees once even when both the answer and the cap fire', async () => {
    const q = createStartQueue({ batch: 1, gapMs: 100, capMs: 1_000 });
    q.hold(['a', 'b', 'c']);
    const a = pendingStart();
    const b = pendingStart();
    const c = pendingStart();
    q.request('a', a.run);
    q.request('b', b.run);
    q.request('c', c.run);
    vi.advanceTimersByTime(1_000); // a's cap: b starts (b's own cap is 1 s away)
    expect(b.calls()).toBe(1);
    a.answer();
    await settle();
    vi.advanceTimersByTime(100); // a's late gap must NOT free b's slot too
    expect(c.calls()).toBe(0);
  });

  it('an opened card skips the line and starts at once', () => {
    const q = createStartQueue({ batch: 1 });
    q.hold(['a', 'b', 'focused']);
    q.request('a', pendingStart().run);
    q.request('b', pendingStart().run);
    const f = pendingStart();
    q.request('focused', f.run, { now: true });
    expect(f.calls()).toBe(1);
    expect(q.isWaiting('b')).toBe(true);
  });

  it('promoting a waiting card starts it at once', () => {
    const q = createStartQueue({ batch: 1 });
    q.hold(['a', 'b', 'c']);
    q.request('a', pendingStart().run);
    const b = pendingStart();
    const c = pendingStart();
    q.request('b', b.run);
    q.request('c', c.run);
    q.promote('c');
    expect(c.calls()).toBe(1);
    expect(b.calls()).toBe(0);
    expect(q.isWaiting('c')).toBe(false);
  });

  it('promoting a held card that has not asked yet lets it straight in when it does', () => {
    const q = createStartQueue({ batch: 1 });
    q.hold(['a', 'hidden-tab']);
    q.request('a', pendingStart().run);
    q.promote('hidden-tab');
    const h = pendingStart();
    q.request('hidden-tab', h.run);
    expect(h.calls()).toBe(1);
  });

  it('a card that was not restored is never held', () => {
    const q = createStartQueue({ batch: 1 });
    q.hold(['a', 'b']);
    q.request('a', pendingStart().run);
    q.request('b', pendingStart().run);
    const fresh = pendingStart();
    q.request('new-card', fresh.run);
    expect(fresh.calls()).toBe(1);
  });

  it('a waiting card that is cancelled leaves the line, and waits again when it asks again', () => {
    const q = createStartQueue({ batch: 1 });
    q.hold(['a', 'b']);
    q.request('a', pendingStart().run);
    const b = pendingStart();
    const cancel = q.request('b', b.run);
    cancel();
    expect(q.isWaiting('b')).toBe(false);
    q.request('b', b.run);
    expect(q.isWaiting('b')).toBe(true);
    expect(b.calls()).toBe(0);
  });

  it('tells its subscribers when a card starts waiting and when it stops', () => {
    const q = createStartQueue({ batch: 1 });
    q.hold(['a', 'b']);
    const seen: boolean[] = [];
    const off = q.subscribe(() => seen.push(q.isWaiting('b')));
    q.request('a', pendingStart().run);
    q.request('b', pendingStart().run);
    q.promote('b');
    off();
    expect(seen).toContain(true);
    expect(seen[seen.length - 1]).toBe(false);
  });

  it('a card asks only once per restore: a second request after it started is not held', () => {
    const q = createStartQueue({ batch: 1 });
    q.hold(['a']);
    q.request('a', pendingStart().run);
    const again = pendingStart();
    q.request('a', again.run); // e.g. Restart on the same card
    expect(again.calls()).toBe(1);
  });

  it('says which cards the restore brought back that have not started, nor got in line', () => {
    const q = createStartQueue({ batch: 1 });
    q.hold(['a', 'b']);
    q.request('a', pendingStart().run);
    expect([q.isHeld('a'), q.isHeld('b')]).toEqual([false, true]);
    const cancel = q.request('b', pendingStart().run);
    expect(q.isHeld('b')).toBe(false);
    cancel();
    expect(q.isHeld('b')).toBe(true);
  });

  it('reads the restored session cards off a saved layout, popouts included', () => {
    const layout = {
      grid: {},
      panels: { 'session-a': {}, 'doc-1': {}, 'session-b': {}, 'diff-x': {} },
      popoutGroups: [{ data: { views: ['session-b'] } }],
    };
    expect(restoredSessionCardIds(layout)).toEqual(['a', 'b']);
    expect(restoredSessionCardIds(null)).toEqual([]);
    expect(restoredSessionCardIds({ panels: 'junk' })).toEqual([]);
  });

  it('defaults: a few at a time, a short gap, a cap well past it', () => {
    expect(START_BATCH).toBeGreaterThanOrEqual(2);
    expect(START_BATCH).toBeLessThanOrEqual(4);
    expect(START_GAP_MS).toBeLessThan(START_CAP_MS);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WakeCardRequest } from '../../shared/started-sessions';
import type { Logger } from '../log/logger';
import { CardWaker } from './card-waker';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;

function world() {
  const w = { running: new Map<string, string>(), pushed: [] as WakeCardRequest[], window: true, waker: undefined as unknown as CardWaker };
  w.waker = new CardWaker({
    card: (id) => (id === 'nobody' ? undefined : { folder: `/f/${id}`, title: id }),
    runningFor: (id) => w.running.get(id) ?? null,
    push: (r) => {
      if (w.window) w.pushed.push(r);
      return w.window;
    },
    log,
    waitMs: 1_000,
  });
  return w;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('CardWaker', () => {
  it('waits for the window, hands it every card once, and counts them as on their way', async () => {
    const w = world();
    const a = w.waker.wake('a', true);
    const again = w.waker.wake('a', true);
    void w.waker.wake('b', false);
    expect(w.pushed).toEqual([]);
    expect(w.waker.isWaking('a')).toBe(true);
    // before there is a window, no time runs out
    await vi.advanceTimersByTimeAsync(5_000);
    expect(w.waker.windowReady()).toEqual([
      { cardId: 'a', folder: '/f/a', title: 'a', onlyResume: true },
      { cardId: 'b', folder: '/f/b', title: 'b', onlyResume: false },
    ]);
    w.running.set('a', 's-a');
    w.waker.started('a', 's-a', true);
    expect(await a).toEqual({ ok: true, resumed: true });
    expect(await again).toEqual({ ok: true, resumed: true });
    expect(w.waker.isWaking('a')).toBe(false);
    // the window was loaded again: only what is still to come
    expect(w.waker.windowReady().map((r) => r.cardId)).toEqual(['b']);
  });

  it('asks at once when the window is there', async () => {
    const w = world();
    w.waker.windowReady();
    const a = w.waker.wake('a', true);
    expect(w.pushed.map((r) => r.cardId)).toEqual(['a']);
    w.waker.done('a');
    expect(await a).toEqual({ ok: false });
  });

  it('one that is running is there already, and an empty conversation is told apart', async () => {
    const w = world();
    w.running.set('a', 's-a');
    expect(await w.waker.wake('a', true)).toEqual({ ok: true, resumed: true });
    // the card was on screen and started itself, with nothing to go on with
    w.waker.started('a', 's-a', false);
    expect(await w.waker.wake('a', true)).toEqual({ ok: true, resumed: false });
  });

  it('gives up on a card after a while, on one that is gone at once, and on everything at a quit', async () => {
    const w = world();
    w.waker.windowReady();
    const a = w.waker.wake('a', true);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(await a).toEqual({ ok: false });
    expect(await w.waker.wake('nobody', true)).toEqual({ ok: false });
    const b = w.waker.wake('b', true);
    w.waker.stop();
    expect(await b).toEqual({ ok: false });
    expect(await w.waker.wake('c', true)).toEqual({ ok: false });
  });

  it('no window: kept for the next one', () => {
    const w = world();
    w.waker.windowReady();
    w.window = false;
    void w.waker.wake('a', true);
    expect(w.waker.isWaking('a')).toBe(true);
    expect(w.waker.windowReady().map((r) => r.cardId)).toEqual(['a']);
  });
});

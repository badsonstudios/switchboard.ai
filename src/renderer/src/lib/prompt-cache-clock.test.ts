// The card's cache countdown arithmetic and its ONE shared clock (#1613). No
// wall clock anywhere: every "now" is passed in or faked.
import { describe, it, expect } from 'vitest';
import { cacheReadout, nextChangeAt, PromptCacheClock, readoutKey, FUTURE_SKEW_MS } from './prompt-cache-clock';
import type { PromptCacheFact } from '../../../shared/prompt-cache';

const AT = Date.parse('2026-12-15T10:00:00.000Z');
const MIN = 60_000;
const fact5m: PromptCacheFact = { at: new Date(AT).toISOString(), ttl: '5m' };
const fact1h: PromptCacheFact = { at: new Date(AT).toISOString(), ttl: '1h' };

describe('what the card says', () => {
  it('counts whole minutes down, rounded down, then says cold at expiry', () => {
    expect(cacheReadout(fact5m, AT)).toEqual({ state: 'warm', minutes: 5, ttl: '5m' });
    expect(cacheReadout(fact5m, AT + 1)).toEqual({ state: 'warm', minutes: 4, ttl: '5m' });
    expect(cacheReadout(fact5m, AT + 2 * MIN)).toEqual({ state: 'warm', minutes: 3, ttl: '5m' });
    expect(cacheReadout(fact5m, AT + 5 * MIN - 1)).toEqual({ state: 'warm', minutes: 0, ttl: '5m' });
    expect(cacheReadout(fact5m, AT + 5 * MIN)).toEqual({ state: 'cold' });
    expect(cacheReadout(fact5m, AT + 99 * MIN)).toEqual({ state: 'cold' });
    expect(cacheReadout(fact1h, AT + 59 * MIN)).toEqual({ state: 'warm', minutes: 1, ttl: '1h' });
    expect(cacheReadout(fact1h, AT + 60 * MIN)).toEqual({ state: 'cold' });
  });

  it('says nothing with no fact, or a start too far in the future', () => {
    expect(cacheReadout(undefined, AT)).toBeNull();
    expect(cacheReadout(fact5m, AT - FUTURE_SKEW_MS - 1)).toBeNull();
    expect(cacheReadout({ at: 'not a time', ttl: '5m' }, AT)).toBeNull();
    // a small skew is rounding between processes, and never reads more than the TTL
    expect(cacheReadout(fact5m, AT - 30_000)).toEqual({ state: 'warm', minutes: 5, ttl: '5m' });
  });

  it('keys equal readouts equally', () => {
    expect(readoutKey(cacheReadout(fact5m, AT + 1))).toBe(readoutKey(cacheReadout(fact5m, AT + 30_000)));
    expect(readoutKey(null)).toBe('');
    expect(readoutKey({ state: 'cold' })).toBe('cold');
  });

  it('names the next instant the readout changes, and none once cold', () => {
    expect(nextChangeAt(fact5m, AT)).toBe(AT + 1);
    expect(nextChangeAt(fact5m, AT + 1)).toBe(AT + MIN + 1);
    expect(nextChangeAt(fact5m, AT + 4 * MIN + 1)).toBe(AT + 5 * MIN);
    expect(nextChangeAt(fact5m, AT + 5 * MIN)).toBeNull();
    expect(nextChangeAt(undefined, AT)).toBeNull();
    // a future start wakes when it is no longer too far ahead
    expect(nextChangeAt(fact5m, AT - 10 * MIN)).toBe(AT - FUTURE_SKEW_MS);
    // every named instant really is a change
    for (let now = AT; now < AT + 5 * MIN; ) {
      const next = nextChangeAt(fact5m, now)!;
      expect(readoutKey(cacheReadout(fact5m, next))).not.toBe(readoutKey(cacheReadout(fact5m, now)));
      now = next;
    }
  });
});

/** A clock with hand-cranked time and a visible list of pending timeouts. */
function fakeClock(start: number) {
  let now = start;
  const pending = new Map<number, { at: number; fn: () => void }>();
  let nextId = 1;
  const clock = new PromptCacheClock({
    now: () => now,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      pending.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (h) => {
      pending.delete(h as number);
    },
  });
  return {
    clock,
    pending: () => pending.size,
    /** Move time on, firing due timeouts in order. */
    advance(ms: number): void {
      const until = now + ms;
      for (;;) {
        const due = [...pending.entries()].filter(([, p]) => p.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = until;
    },
  };
}

describe('the shared clock', () => {
  it('holds ONE timeout for any number of cards, and none when nothing is warm', () => {
    const f = fakeClock(AT);
    const a: number[] = [];
    const b: number[] = [];
    const offA = f.clock.watch((n) => nextChangeAt(fact5m, n), () => a.push(1));
    const offB = f.clock.watch((n) => nextChangeAt(fact1h, n), () => b.push(1));
    expect(f.pending()).toBe(1);
    f.advance(5 * MIN);
    // each card was woken once per minute its label dropped (60 → 55 for the
    // 1-hour one), and the 5-minute one once more at expiry
    expect(a.length).toBe(6);
    expect(b.length).toBe(5);
    expect(f.pending()).toBe(1);
    offB();
    // only the cold card is left: it never changes again, so no timer at all
    expect(f.clock.ticking).toBe(false);
    offA();
    expect(f.clock.ticking).toBe(false);
  });

  it('wakes a card only when its own label can change', () => {
    const f = fakeClock(AT + 30_000);
    let wakes = 0;
    f.clock.watch((n) => nextChangeAt(fact1h, n), () => wakes++);
    f.advance(30 * 1000 - 1);
    expect(wakes).toBe(0);
    f.advance(2);
    expect(wakes).toBe(1);
  });

  it('stops when the last card unsubscribes', () => {
    const f = fakeClock(AT);
    const off = f.clock.watch((n) => nextChangeAt(fact5m, n), () => {});
    expect(f.clock.ticking).toBe(true);
    off();
    expect(f.clock.ticking).toBe(false);
    expect(f.pending()).toBe(0);
  });

  it('one card that throws does not stop the others', () => {
    const f = fakeClock(AT);
    let ok = 0;
    f.clock.watch((n) => nextChangeAt(fact5m, n), () => {
      throw new Error('boom');
    });
    f.clock.watch((n) => nextChangeAt(fact5m, n), () => ok++);
    f.advance(1);
    expect(ok).toBe(1);
  });
});

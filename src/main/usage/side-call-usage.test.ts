// #1618 — what switchboard spends on its own side calls, counted beside the
// sessions in the status bar's total.
import { describe, it, expect } from 'vitest';
import { SIDE_CALLS_USAGE_ID, SideCallUsage } from './side-call-usage';

describe('SideCallUsage', () => {
  it('adds every call up under the reserved id, priced', () => {
    const u = new SideCallUsage();
    u.absorb({ input: 900, output: 20, cacheRead: 0, cacheCreate: 0 }, 'claude-haiku-4-5', 0.001);
    const r = u.absorb({ input: 100, output: 5, cacheRead: 10, cacheCreate: 1, thinking: 2 }, undefined, 0.0005);
    expect(r).toEqual({
      sessionId: SIDE_CALLS_USAGE_ID,
      usage: { input: 1000, output: 25, cacheRead: 10, cacheCreate: 1, thinking: 2 },
      model: 'claude-haiku-4-5',
      estimateUsd: 0.0015,
    });
  });

  it('one call it could not price makes the total "no price", never a short figure', () => {
    const u = new SideCallUsage();
    u.absorb({ input: 1, output: 1, cacheRead: 0, cacheCreate: 0 }, 'm', 0.5);
    const r = u.absorb({ input: 1, output: 1, cacheRead: 0, cacheCreate: 0 }, 'unknown-model', undefined);
    expect(r.estimateUsd).toBeUndefined();
    expect(r.usage.input).toBe(2);
  });

  it('a reloaded window is handed nothing before the first call, then the running total (#1880)', () => {
    const u = new SideCallUsage();
    // no entry at all, rather than a zero one the window would add
    expect(u.current()).toBeNull();
    const sent = u.absorb({ input: 40, output: 3, cacheRead: 0, cacheCreate: 0 }, 'claude-haiku-4-5', 0.0002);
    // the same figure the last push carried, so a reload loses nothing
    expect(u.current()).toEqual(sent);
  });

  it('the reserved id cannot be a live session id', () => {
    // live ids are uuids; this has a colon and letters past f
    expect(SIDE_CALLS_USAGE_ID).not.toMatch(/^[0-9a-f-]+$/i);
  });
});

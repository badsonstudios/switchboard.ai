// The prompt-cache clock (#1613): which response starts it, which TTL it runs
// for, and every case where it says nothing rather than guess.
import { describe, it, expect } from 'vitest';
import { PromptCacheTracker, touchesCache, writeTtlOf } from './prompt-cache';

const write5m = { input_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 900, cache_creation: { ephemeral_5m_input_tokens: 900, ephemeral_1h_input_tokens: 0 } };
const write1h = { input_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 900, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 900 } };
const writeBoth = { input_tokens: 3, cache_creation_input_tokens: 900, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 800 } };
const readOnly = { input_tokens: 3, cache_read_input_tokens: 5000, cache_creation_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } };
const noCache = { input_tokens: 3, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

const T0 = '2026-12-15T10:00:00.000Z';
const T1 = '2026-12-15T10:02:00.000Z';
const T2 = '2026-12-15T10:04:00.000Z';

describe('which TTL a response wrote at', () => {
  it('reads the per-TTL split; with both, 5 minutes, as the CLI does', () => {
    expect(writeTtlOf(write5m)).toBe('5m');
    expect(writeTtlOf(write1h)).toBe('1h');
    expect(writeTtlOf(writeBoth)).toBe('5m');
  });

  it('a read or nothing wrote nothing; a write without the split is unknown', () => {
    expect(writeTtlOf(readOnly)).toBeNull();
    expect(writeTtlOf(noCache)).toBeNull();
    expect(writeTtlOf({ cache_creation_input_tokens: 40 })).toBe('unknown');
    expect(writeTtlOf({ cache_creation_input_tokens: 40, cache_creation: { ephemeral_5m_input_tokens: 0 } })).toBe('unknown');
  });

  it('junk counts are not counts', () => {
    expect(touchesCache({ cache_read_input_tokens: 'lots', cache_creation_input_tokens: Number.NaN })).toBe(false);
    expect(touchesCache({ cache_read_input_tokens: -5 })).toBe(false);
    expect(touchesCache(readOnly)).toBe(true);
  });
});

describe('the clock', () => {
  it('starts at the response that wrote cache, with its TTL', () => {
    const c = new PromptCacheTracker();
    expect(c.current()).toBeUndefined();
    c.absorb(write1h, 'msg_a', T0);
    expect(c.current()).toEqual({ at: T0, ttl: '1h' });
  });

  it('a later read restarts it and keeps the TTL of the newest write', () => {
    const c = new PromptCacheTracker();
    c.absorb(write1h, 'msg_a', T0);
    c.absorb(readOnly, 'msg_b', T1);
    expect(c.current()).toEqual({ at: T1, ttl: '1h' });
    c.absorb(write5m, 'msg_c', T2);
    expect(c.current()).toEqual({ at: T2, ttl: '5m' });
  });

  it('a response that touched no cache moves nothing', () => {
    const c = new PromptCacheTracker();
    c.absorb(write5m, 'msg_a', T0);
    c.absorb(noCache, 'msg_b', T2);
    expect(c.current()).toEqual({ at: T0, ttl: '5m' });
  });

  it('runs from the FIRST copy of a response, not the last', () => {
    const c = new PromptCacheTracker();
    c.absorb(write5m, 'msg_a', T0);
    c.absorb(write5m, 'msg_a', T1);
    c.absorb(write5m, 'msg_a', T2);
    expect(c.current()).toEqual({ at: T0, ttl: '5m' });
  });

  it('only reads, with no write seen, says nothing: the TTL is not in the transcript', () => {
    const c = new PromptCacheTracker();
    c.absorb(readOnly, 'msg_a', T0);
    expect(c.current()).toBeUndefined();
  });

  it('a write without the TTL split says nothing until a write that has one', () => {
    const c = new PromptCacheTracker();
    c.absorb(write1h, 'msg_a', T0);
    c.absorb({ cache_creation_input_tokens: 40 }, 'msg_b', T1);
    expect(c.current()).toBeUndefined();
    c.absorb(write5m, 'msg_c', T2);
    expect(c.current()).toEqual({ at: T2, ttl: '5m' });
  });

  it('a timestamp that is missing or does not parse says nothing until the next good one', () => {
    const c = new PromptCacheTracker();
    c.absorb(write5m, 'msg_a', T0);
    c.absorb(readOnly, 'msg_b', undefined);
    expect(c.current()).toBeUndefined();
    // a later copy of the same response with a real time is the best fact
    c.absorb(readOnly, 'msg_b', T1);
    expect(c.current()).toEqual({ at: T1, ttl: '5m' });
    c.absorb(readOnly, 'msg_c', 'yesterday-ish');
    expect(c.current()).toBeUndefined();
  });

  it('a clock that went backwards says nothing, and stays silent across copies', () => {
    const c = new PromptCacheTracker();
    c.absorb(write5m, 'msg_a', T2);
    c.absorb(readOnly, 'msg_b', T0);
    expect(c.current()).toBeUndefined();
    c.absorb(readOnly, 'msg_b', T1);
    expect(c.current()).toBeUndefined();
    // the next response, later than the step back, is sane again
    c.absorb(readOnly, 'msg_c', T1);
    expect(c.current()).toEqual({ at: T1, ttl: '5m' });
  });

  it('reset (a compaction) forgets the TTL as well as the time', () => {
    const c = new PromptCacheTracker();
    c.absorb(write1h, 'msg_a', T0);
    c.reset();
    expect(c.current()).toBeUndefined();
    c.absorb(readOnly, 'msg_b', T1);
    expect(c.current()).toBeUndefined();
  });
});

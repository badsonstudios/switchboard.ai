import { describe, it, expect, vi } from 'vitest';
import { StreamPlanLimit } from './stream-plan-limit';
import type { EngineEvent } from './engine-events';

const reached = (resetsAt?: number, window?: string): EngineEvent => ({
  type: 'plan-limit',
  state: 'reached',
  ...(resetsAt !== undefined && { resetsAt }),
  ...(window !== undefined && { window }),
});

describe('StreamPlanLimit (issue 1607)', () => {
  it('keeps the last report per session and ignores every other event', () => {
    const s = new StreamPlanLimit();
    s.ingest('a', { type: 'model', id: 'm' });
    expect(s.reportFor('a')).toBeNull();
    s.ingest('a', reached(1000, 'seven_day'));
    expect(s.reportFor('a')).toEqual({ state: 'reached', resetsAt: 1000, window: 'seven_day' });
    s.ingest('a', { type: 'plan-limit', state: 'allowed' });
    expect(s.reportFor('a')).toEqual({ state: 'allowed' });
    expect(s.reportFor('b')).toBeNull();
  });

  it('pushes on a CHANGE only', () => {
    const s = new StreamPlanLimit();
    const fn = vi.fn();
    s.onChange(fn);
    s.ingest('a', reached(1000));
    s.ingest('a', reached(1000));
    expect(fn).toHaveBeenCalledTimes(1);
    s.ingest('a', reached(2000));
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith('a', { state: 'reached', resetsAt: 2000 });
  });

  it('a listener that throws costs neither the write nor the other listeners', () => {
    const s = new StreamPlanLimit();
    const other = vi.fn();
    s.onChange(() => {
      throw new Error('boom');
    });
    s.onChange(other);
    s.ingest('a', reached(5));
    expect(other).toHaveBeenCalled();
    expect(s.reportFor('a')?.resetsAt).toBe(5);
  });

  it('reachedUntilAnywhere: the latest FUTURE reset any session says the limit is reached until', () => {
    const s = new StreamPlanLimit();
    expect(s.reachedUntilAnywhere(0)).toBeNull();
    s.ingest('a', reached(1000));
    s.ingest('b', reached(3000));
    s.ingest('c', { type: 'plan-limit', state: 'warning', resetsAt: 9000 });
    s.ingest('d', reached());
    expect(s.reachedUntilAnywhere(0)).toBe(3000);
    expect(s.reachedUntilAnywhere(3000)).toBeNull();
    s.forgetSession('b');
    expect(s.reachedUntilAnywhere(0)).toBe(1000);
  });

  it('a copy is handed out, never the stored report', () => {
    const s = new StreamPlanLimit();
    s.ingest('a', reached(1000));
    const r = s.reportFor('a');
    if (r) r.resetsAt = 1;
    expect(s.reportFor('a')?.resetsAt).toBe(1000);
  });
});

// "Continue when it resets" (issue 1607). Fake clocks throughout: the scheduler
// reads time through `now` and waits through `setTimeout`, and vitest's fake
// timers drive both.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ContinueAtReset, CONTINUE_TICK_MAX_MS } from './continue-at-reset';
import { StreamPlanLimit } from './stream-plan-limit';
import { CONTINUE_MARGIN_MS, CONTINUE_TEXT_MAX, type ContinueChange } from '../../shared/plan-limit';

const T0 = Date.UTC(2026, 11, 15, 12, 0, 0);
const HOUR = 3_600_000;

function rig(opts: { live?: boolean; submit?: boolean } = {}) {
  const limits = new StreamPlanLimit();
  const live = new Map<string, boolean>();
  const submit = vi.fn<(id: string, text: string) => boolean>(() => opts.submit ?? true);
  const record = vi.fn();
  const changes: ContinueChange[] = [];
  const c = new ContinueAtReset({
    limits,
    isLive: (id) => live.get(id) ?? opts.live ?? true,
    submit,
    record,
    now: () => Date.now(),
  });
  c.onChange((ch) => changes.push(ch));
  const reach = (id: string, resetsAt: number) => limits.ingest(id, { type: 'plan-limit', state: 'reached', resetsAt });
  return { c, limits, live, submit, record, changes, reach };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('ContinueAtReset — scheduling (issue 1607)', () => {
  it('sends the user’s OWN text once, a margin after the reset, and records it', () => {
    const { c, reach, submit, record, changes } = rig();
    reach('s', T0 + 2 * HOUR);
    const r = c.schedule('s', '  carry on with the migration\n');
    expect(r).toEqual({
      ok: true,
      pending: { sessionId: 's', text: '  carry on with the migration\n', resetsAt: T0 + 2 * HOUR, fireAt: T0 + 2 * HOUR + CONTINUE_MARGIN_MS },
    });
    vi.advanceTimersByTime(2 * HOUR + CONTINUE_MARGIN_MS - 1);
    expect(submit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith('s', '  carry on with the migration\n');
    expect(record).toHaveBeenCalledWith('s', T0 + 2 * HOUR + CONTINUE_MARGIN_MS);
    expect(c.pendingFor('s')).toBeNull();
    expect(changes.at(-1)).toEqual({ sessionId: 's', pending: null, ended: 'sent' });
    // once: nothing more fires
    vi.advanceTimersByTime(10 * HOUR);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('waits a minute at a time against the WALL clock, so a sleep through the reset sends on wake', () => {
    const { c, reach, submit } = rig();
    reach('s', T0 + 3 * HOUR);
    c.schedule('s', 'go on');
    // the machine "sleeps": the clock jumps past the reset while no timer runs
    vi.setSystemTime(T0 + 5 * HOUR);
    vi.advanceTimersByTime(CONTINUE_TICK_MAX_MS);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('refuses unless the session last said the limit is reached with a reset AHEAD', () => {
    const { c, limits, reach } = rig();
    expect(c.schedule('s', 'go')).toEqual({ ok: false, reason: 'no-limit' });
    limits.ingest('s', { type: 'plan-limit', state: 'reached' });
    expect(c.schedule('s', 'go')).toEqual({ ok: false, reason: 'no-limit' });
    reach('s', T0 - 1);
    expect(c.schedule('s', 'go')).toEqual({ ok: false, reason: 'no-limit' });
    limits.ingest('s', { type: 'plan-limit', state: 'warning', resetsAt: T0 + HOUR });
    expect(c.schedule('s', 'go')).toEqual({ ok: false, reason: 'no-limit' });
    expect(c.pendingFor('s')).toBeNull();
  });

  it('refuses a blank or over-long text, and a session that is not running', () => {
    const { c, reach, live } = rig();
    reach('s', T0 + HOUR);
    expect(c.schedule('s', '   \n')).toEqual({ ok: false, reason: 'empty' });
    expect(c.schedule('s', 'x'.repeat(CONTINUE_TEXT_MAX + 1))).toEqual({ ok: false, reason: 'too-long' });
    live.set('s', false);
    expect(c.schedule('s', 'go')).toEqual({ ok: false, reason: 'not-live' });
  });

  it('a later reset another session already reported is the time it says from the start', () => {
    const { c, reach } = rig();
    reach('other', T0 + 4 * HOUR);
    reach('s', T0 + HOUR);
    const r = c.schedule('s', 'go');
    expect(r.ok && r.pending.resetsAt).toBe(T0 + 4 * HOUR);
  });

  it('a second schedule replaces the first: one timer per session', () => {
    const { c, reach, submit } = rig();
    reach('s', T0 + HOUR);
    c.schedule('s', 'first');
    c.schedule('s', 'second');
    vi.advanceTimersByTime(2 * HOUR);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith('s', 'second');
  });

  it('sessions are independent', () => {
    const { c, reach, submit } = rig();
    reach('a', T0 + HOUR);
    reach('b', T0 + HOUR);
    c.schedule('a', 'A');
    c.schedule('b', 'B');
    c.cancel('a');
    vi.advanceTimersByTime(2 * HOUR);
    expect(submit.mock.calls).toEqual([['b', 'B']]);
  });
});

describe('ContinueAtReset — the re-check at fire time', () => {
  it('a LATER reset reported meanwhile (by any session: the limit is the account’s) moves it instead of sending', () => {
    const { c, reach, submit, changes } = rig();
    reach('s', T0 + HOUR);
    c.schedule('s', 'go');
    // another session hit the limit again, with a later reset
    reach('other', T0 + 5 * HOUR);
    vi.advanceTimersByTime(HOUR + CONTINUE_MARGIN_MS);
    expect(submit).not.toHaveBeenCalled();
    expect(c.pendingFor('s')).toMatchObject({ resetsAt: T0 + 5 * HOUR, fireAt: T0 + 5 * HOUR + CONTINUE_MARGIN_MS });
    expect(changes.at(-1)?.pending?.resetsAt).toBe(T0 + 5 * HOUR);
    vi.advanceTimersByTime(4 * HOUR);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('a session that is not running at fire time is NOT sent, held or retried', () => {
    const { c, reach, live, submit, changes } = rig();
    reach('s', T0 + HOUR);
    c.schedule('s', 'go');
    live.set('s', false);
    vi.advanceTimersByTime(2 * HOUR);
    expect(submit).not.toHaveBeenCalled();
    expect(changes.at(-1)).toEqual({ sessionId: 's', pending: null, ended: 'session-ended' });
  });

  it('a send the session refuses ends it as not-sent, with no Feed line', () => {
    const { c, reach, record, changes } = rig({ submit: false });
    reach('s', T0 + HOUR);
    c.schedule('s', 'go');
    vi.advanceTimersByTime(2 * HOUR);
    expect(record).not.toHaveBeenCalled();
    expect(changes.at(-1)).toEqual({ sessionId: 's', pending: null, ended: 'not-sent' });
    expect(c.pendingFor('s')).toBeNull();
  });
});

describe('ContinueAtReset — cancelling', () => {
  it('the user’s Cancel stops it', () => {
    const { c, reach, submit, changes } = rig();
    reach('s', T0 + HOUR);
    c.schedule('s', 'go');
    expect(c.cancel('s')).toBe(true);
    expect(c.cancel('s')).toBe(false);
    vi.advanceTimersByTime(2 * HOUR);
    expect(submit).not.toHaveBeenCalled();
    expect(changes.at(-1)).toEqual({ sessionId: 's', pending: null, ended: 'cancelled' });
  });

  it('any prompt sent to the session first cancels it', () => {
    const { c, reach, submit, changes } = rig();
    reach('s', T0 + HOUR);
    c.schedule('s', 'go');
    c.promptSent('s');
    vi.advanceTimersByTime(2 * HOUR);
    expect(submit).not.toHaveBeenCalled();
    expect(changes.at(-1)?.ended).toBe('prompt-sent');
  });

  it('its OWN send does not read as "a prompt was sent first"', () => {
    const { c, reach, changes } = rig();
    // the real manager tells prompt-sent listeners from inside submit
    const inner = c as unknown as { deps: { submit: (id: string, t: string) => boolean } };
    const real = inner.deps.submit;
    inner.deps.submit = (id, t) => {
      c.promptSent(id);
      return real(id, t);
    };
    reach('s', T0 + HOUR);
    c.schedule('s', 'go');
    vi.advanceTimersByTime(2 * HOUR);
    expect(changes.map((x) => x.ended).filter(Boolean)).toEqual(['sent']);
  });

  it('the session ending cancels it — never held for later (issue 1634’s rule)', () => {
    const { c, reach, submit, changes } = rig();
    reach('s', T0 + HOUR);
    c.schedule('s', 'go');
    c.sessionEnded('s');
    vi.advanceTimersByTime(2 * HOUR);
    expect(submit).not.toHaveBeenCalled();
    expect(changes.at(-1)?.ended).toBe('session-ended');
  });

  it('dispose (app quit) stops every timer and sends nothing', () => {
    const { c, reach, submit } = rig();
    reach('s', T0 + HOUR);
    c.schedule('s', 'go');
    c.dispose();
    vi.advanceTimersByTime(2 * HOUR);
    expect(submit).not.toHaveBeenCalled();
    expect(c.pendingFor('s')).toBeNull();
  });

  it('a send or Feed line that throws is contained', () => {
    const { c, reach, record, changes } = rig();
    record.mockImplementation(() => {
      throw new Error('feed gone');
    });
    reach('s', T0 + HOUR);
    c.schedule('s', 'go');
    vi.advanceTimersByTime(2 * HOUR);
    expect(changes.at(-1)?.ended).toBe('sent');
  });
});

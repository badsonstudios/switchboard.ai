// @vitest-environment jsdom
// The card's usage-limit line (issue 1607): nothing without a report, "Usage
// limit reached · resets …" while the AI says so, the user's own text as the
// only thing that can be scheduled, Cancel, and the line clearing itself once
// the reset passes. Fake clock; nothing here waits on real time.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { UsageLimitLine } from './UsageLimitLine';
import type { ContinueChange, PendingContinue, PlanLimitReport } from '../../../shared/plan-limit';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const T0 = new Date(2026, 11, 15, 12, 0, 0).getTime();
const HOUR = 3_600_000;

let root: Root | null = null;
let host: HTMLElement;
let pushLimit: ((m: { sessionId: string; report: PlanLimitReport }) => void) | null;
let pushContinue: ((c: ContinueChange) => void) | null;
let pulledLimit: PlanLimitReport | null;
let pulledPending: PendingContinue | null;
let schedule: ReturnType<typeof vi.fn>;
let cancel: ReturnType<typeof vi.fn>;

const line = (): HTMLElement | null => host.querySelector('[data-testid="usage-limit-line"]');
const byTest = (id: string): HTMLElement | null => host.querySelector(`[data-testid="${id}"]`);

async function mount(ended = false): Promise<void> {
  await act(async () => {
    root!.render(<UsageLimitLine sessionId="s1" ended={ended} />);
  });
}

async function report(r: PlanLimitReport, sessionId = 's1'): Promise<void> {
  await act(async () => pushLimit?.({ sessionId, report: r }));
}

async function click(el: HTMLElement | null): Promise<void> {
  expect(el).not.toBeNull();
  await act(async () => el!.click());
}

async function type(text: string): Promise<void> {
  const ta = byTest('usage-limit-text') as HTMLTextAreaElement;
  // kept as the DESCRIPTOR: pulling `.set` into a variable is `unbound-method`
  const valueProp = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
  await act(async () => {
    valueProp.set!.call(ta, text);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(T0);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  pushLimit = null;
  pushContinue = null;
  pulledLimit = null;
  pulledPending = null;
  schedule = vi.fn(async (sessionId: string, text: string) => {
    const pending = { sessionId, text, resetsAt: T0 + 2 * HOUR, fireAt: T0 + 2 * HOUR + 30_000 };
    pushContinue?.({ sessionId, pending });
    return { ok: true, pending };
  });
  cancel = vi.fn(async (sessionId: string) => {
    pushContinue?.({ sessionId, pending: null, ended: 'cancelled' });
    return true;
  });
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: {
      onPlanLimit: (cb: typeof pushLimit) => {
        pushLimit = cb;
        return () => {};
      },
      currentPlanLimit: () => Promise.resolve(pulledLimit),
      onContinueAtReset: (cb: typeof pushContinue) => {
        pushContinue = cb;
        return () => {};
      },
      currentContinueAtReset: () => Promise.resolve(pulledPending),
      scheduleContinueAtReset: schedule,
      cancelContinueAtReset: cancel,
    },
  };
  await initI18nForTests();
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
  vi.useRealTimers();
});

describe('UsageLimitLine (issue 1607)', () => {
  it('draws NOTHING without a report, or for a report that is not "reached" (fail-open)', async () => {
    await mount();
    expect(line()).toBeNull();
    await report({ state: 'allowed' });
    expect(line()).toBeNull();
    await report({ state: 'warning', resetsAt: T0 + HOUR });
    expect(line()).toBeNull();
    // reached, but the AI gave no reset time: nothing to promise
    await report({ state: 'reached' });
    expect(line()).toBeNull();
    // another session's report is not this card's
    await report({ state: 'reached', resetsAt: T0 + HOUR }, 'other');
    expect(line()).toBeNull();
  });

  it('says the limit is reached and when it resets, with the one opt-in action', async () => {
    await mount();
    await report({ state: 'reached', resetsAt: T0 + 2 * HOUR });
    expect(line()?.dataset.usageLimit).toBe('reached');
    expect(line()?.textContent).toContain('Usage limit reached');
    expect(line()?.textContent).toContain('2:00');
    expect(byTest('usage-limit-continue')?.textContent).toBe('Continue when it resets');
  });

  it('reads a report that went out before the card mounted (the pull)', async () => {
    pulledLimit = { state: 'reached', resetsAt: T0 + HOUR };
    await mount();
    expect(line()?.dataset.usageLimit).toBe('reached');
  });

  it('a reset days away names the day', async () => {
    await mount();
    await report({ state: 'reached', resetsAt: T0 + 3 * 24 * HOUR });
    // Fri 18 Dec, in whatever the test locale renders: not a bare time
    expect(line()?.textContent).toMatch(/18/);
  });

  it('the text is the user’s own: the box starts EMPTY and Send stays disabled until they type', async () => {
    await mount();
    await report({ state: 'reached', resetsAt: T0 + 2 * HOUR });
    await click(byTest('usage-limit-continue'));
    const ta = byTest('usage-limit-text') as HTMLTextAreaElement;
    expect(ta.value).toBe('');
    const send = byTest('usage-limit-schedule') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await type('   ');
    expect(send.disabled).toBe(true);
    await click(send);
    expect(schedule).not.toHaveBeenCalled();
    await type('Carry on with the tests');
    expect(send.disabled).toBe(false);
    await click(send);
    expect(schedule).toHaveBeenCalledWith('s1', 'Carry on with the tests');
  });

  it('closing the box drops what was typed: it opens EMPTY again', async () => {
    await mount();
    await report({ state: 'reached', resetsAt: T0 + 2 * HOUR });
    await click(byTest('usage-limit-continue'));
    await type('push the branch');
    await click([...host.querySelectorAll('button')].find((b) => b.textContent === "Don't schedule") ?? null);
    expect(byTest('usage-limit-text')).toBeNull();
    await click(byTest('usage-limit-continue'));
    expect((byTest('usage-limit-text') as HTMLTextAreaElement).value).toBe('');
    // Escape closes it the same way
    await type('again');
    await act(async () => {
      byTest('usage-limit-text')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await click(byTest('usage-limit-continue'));
    expect((byTest('usage-limit-text') as HTMLTextAreaElement).value).toBe('');
    expect(schedule).not.toHaveBeenCalled();
  });

  it('pending: shows the text and the time, and Cancel takes it back', async () => {
    await mount();
    await report({ state: 'reached', resetsAt: T0 + 2 * HOUR });
    await click(byTest('usage-limit-continue'));
    await type('Carry on');
    await click(byTest('usage-limit-schedule'));
    expect(line()?.dataset.usageLimit).toBe('pending');
    expect(line()?.textContent).toContain('Carry on');
    await click(byTest('usage-limit-cancel'));
    expect(cancel).toHaveBeenCalledWith('s1');
    // back to the offer, since the limit is still reached
    expect(line()?.dataset.usageLimit).toBe('reached');
  });

  it('a pending continue made in another window (or before a reload) shows on mount', async () => {
    pulledPending = { sessionId: 's1', text: 'Go on', resetsAt: T0 + HOUR, fireAt: T0 + HOUR + 30_000 };
    await mount();
    expect(line()?.dataset.usageLimit).toBe('pending');
  });

  it('a refusal says why and schedules nothing', async () => {
    schedule.mockResolvedValueOnce({ ok: false, reason: 'no-limit' });
    await mount();
    await report({ state: 'reached', resetsAt: T0 + 2 * HOUR });
    await click(byTest('usage-limit-continue'));
    await type('Go');
    await click(byTest('usage-limit-schedule'));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('no longer reported as reached');
  });

  it('clears itself when the reset passes, with no new report', async () => {
    await mount();
    await report({ state: 'reached', resetsAt: T0 + 90_000 });
    expect(line()).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(60_100);
    });
    expect(line()).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(60_100);
    });
    expect(line()).toBeNull();
  });

  it('a continue the session would not take says so until dismissed', async () => {
    await mount();
    await act(async () => pushContinue?.({ sessionId: 's1', pending: null, ended: 'not-sent' }));
    expect(line()?.dataset.usageLimit).toBe('not-sent');
  });

  it('nothing at all on an ended session', async () => {
    pulledLimit = { state: 'reached', resetsAt: T0 + HOUR };
    await mount(true);
    expect(line()).toBeNull();
  });
});

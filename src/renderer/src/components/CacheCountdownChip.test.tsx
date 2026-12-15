// @vitest-environment jsdom
// The session card's prompt-cache countdown (#1613): off by default, a quiet
// "cache warm · Nm" that turns into "cache cold", a clock glyph in tooltip
// mode, and nothing at all on an exited session or without a fact. The clock
// is injected; nothing here reads the wall clock.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { CacheCountdownChip } from './CacheCountdownChip';
import { setCacheCountdownMode } from '../lib/cache-countdown-pref';
import { PromptCacheClock } from '../lib/prompt-cache-clock';
import { resetPromptCacheFactsForTests } from '../lib/prompt-cache-facts';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const AT = Date.parse('2026-12-15T10:00:00.000Z');
const MIN = 60_000;

let root: Root | null = null;
let host: HTMLElement;
let push: ((snap: unknown) => void) | null = null;
let pulled: unknown[] = [];
let now = AT;
let timers: Array<{ at: number; fn: () => void; id: number }> = [];
let clock: PromptCacheClock;

function advance(ms: number): void {
  const until = now + ms;
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    const due = timers[0];
    if (!due || due.at > until) break;
    timers.shift();
    now = due.at;
    act(() => due.fn());
  }
  now = until;
}

const chip = (): HTMLElement | null => host.querySelector('[data-testid="card-cache-countdown"]');

async function mount(props: { sessionId?: string; running?: boolean } = {}): Promise<void> {
  await act(async () => {
    root!.render(<CacheCountdownChip sessionId={props.sessionId ?? 's1'} running={props.running ?? true} clock={clock} />);
  });
}

async function report(r: Record<string, unknown>): Promise<void> {
  await act(async () => push?.({ sessionId: 's1', usage: {}, ...r }));
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  now = AT;
  timers = [];
  let id = 1;
  clock = new PromptCacheClock({
    now: () => now,
    setTimeout: (fn, ms) => {
      const t = { at: now + ms, fn, id: id++ };
      timers.push(t);
      return t.id;
    },
    clearTimeout: (h) => {
      timers = timers.filter((t) => t.id !== h);
    },
  });
  push = null;
  pulled = [];
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: {
      onUsage: (cb: (snap: unknown) => void) => {
        push = cb;
        return () => {};
      },
      usageAll: () => Promise.resolve(pulled),
    },
  };
  resetPromptCacheFactsForTests();
  setCacheCountdownMode('always');
  await initI18nForTests();
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
  setCacheCountdownMode('off');
  resetPromptCacheFactsForTests();
});

describe('the cache countdown on a session card', () => {
  it('is off by default: nothing drawn, no listener installed', async () => {
    setCacheCountdownMode('off');
    await mount();
    expect(chip()).toBeNull();
    expect(push).toBeNull();
  });

  it('counts down in whole minutes and turns into a neutral "cache cold"', async () => {
    await mount();
    expect(chip()).toBeNull(); // no fact yet
    await report({ promptCache: { at: new Date(AT - 2 * MIN).toISOString(), ttl: '5m' } });
    expect(chip()!.textContent).toBe('cache warm · 3m');
    expect(chip()!.dataset.state).toBe('warm');
    expect(chip()!.title).toMatch(/about 3 minutes left of its 5-minute lifetime/);
    advance(MIN);
    expect(chip()!.textContent).toBe('cache warm · 2m');
    advance(MIN + 1);
    expect(chip()!.textContent).toBe('cache warm · <1m');
    advance(MIN - 2);
    expect(chip()!.textContent).toBe('cache warm · <1m');
    advance(1);
    expect(chip()!.textContent).toBe('cache cold');
    expect(chip()!.dataset.state).toBe('cold');
    expect(chip()!.title).toMatch(/longer ago than its 5-minute lifetime/);
    // cold never changes again: the shared clock holds no timer
    expect(clock.ticking).toBe(false);
    expect(chip()!.getAttribute('style')).not.toMatch(/red|crashed|attention/);
  });

  it('a newer reply restarts it', async () => {
    await mount();
    await report({ promptCache: { at: new Date(AT - 10 * MIN).toISOString(), ttl: '5m' } });
    expect(chip()!.textContent).toBe('cache cold');
    await report({ promptCache: { at: new Date(AT).toISOString(), ttl: '1h' } });
    expect(chip()!.textContent).toBe('cache warm · 60m');
  });

  it('tooltip mode draws a small clock and puts the words on hover', async () => {
    setCacheCountdownMode('tooltip');
    await mount();
    await report({ promptCache: { at: new Date(AT).toISOString(), ttl: '5m' } });
    expect(chip()!.textContent).toBe('');
    expect(chip()!.querySelector('svg')).not.toBeNull();
    expect(chip()!.getAttribute('aria-label')).toMatch(/Prompt cache warm/);
    expect(chip()!.title).toMatch(/Prompt cache warm/);
  });

  it('shows nothing on a session whose process has exited', async () => {
    await mount({ running: false });
    await report({ promptCache: { at: new Date(AT).toISOString(), ttl: '5m' } });
    expect(chip()).toBeNull();
  });

  it('an exited session’s report, or one without a fact, clears it', async () => {
    await mount();
    await report({ promptCache: { at: new Date(AT).toISOString(), ttl: '5m' } });
    expect(chip()).not.toBeNull();
    await report({ promptCache: { at: new Date(AT).toISOString(), ttl: '5m' }, ended: true });
    expect(chip()).toBeNull();
    await report({ promptCache: { at: new Date(AT).toISOString(), ttl: '5m' } });
    expect(chip()).not.toBeNull();
    await report({});
    expect(chip()).toBeNull();
    // and a fact that does not hold together is no fact
    await report({ promptCache: { at: 'soon', ttl: '5m' } });
    expect(chip()).toBeNull();
    await report({ promptCache: { at: new Date(AT).toISOString(), ttl: '10m' } });
    expect(chip()).toBeNull();
  });

  it('ignores other sessions, and a start too far in the future', async () => {
    await mount();
    await act(async () => push?.({ sessionId: 's2', promptCache: { at: new Date(AT).toISOString(), ttl: '5m' } }));
    expect(chip()).toBeNull();
    await report({ promptCache: { at: new Date(AT + 10 * MIN).toISOString(), ttl: '5m' } });
    expect(chip()).toBeNull();
  });

  it('a card that mounts mid-session has its fact from the one pull', async () => {
    pulled = [{ sessionId: 's1', usage: {}, promptCache: { at: new Date(AT - MIN).toISOString(), ttl: '1h' } }];
    await mount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(chip()!.textContent).toBe('cache warm · 59m');
  });
});

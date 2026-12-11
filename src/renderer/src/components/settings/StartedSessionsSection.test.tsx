// @vitest-environment jsdom
// Settings, Sessions, "Sessions started by sessions" (#1800).
//
// Main owns the number (it is the limit `start_session` enforces), so what
// this pins is the wiring: the box shows what main answered, is disabled until
// it has, writes a choice through at once, and settles on main's answer.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { StartedSessionsSection } from './StartedSessionsSection';
import { DEFAULT_MAX_STARTED, MAX_STARTED_LIMIT } from '../../../../shared/started-sessions';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const box = (): HTMLSelectElement => host.querySelector<HTMLSelectElement>('[data-settings-field="maxStarted"]')!;

function stub(settings: Record<string, unknown> | undefined): void {
  (window as unknown as { switchboard: unknown }).switchboard = settings ? { settings } : undefined;
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
}

async function render(): Promise<void> {
  await act(async () => {
    root!.render(<StartedSessionsSection />);
  });
  await settle();
}

async function choose(value: string): Promise<void> {
  await act(async () => {
    box().value = value;
    box().dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await initI18nForTests();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  stub(undefined);
});

describe('the sessions-started-by-sessions limit', () => {
  it('shows what main holds, with Off as the zero', async () => {
    stub({ getMaxStarted: () => Promise.resolve(2) });
    await render();
    expect(box().value).toBe('2');
    expect(box().disabled).toBe(false);
    expect(box().options).toHaveLength(MAX_STARTED_LIMIT + 1);
    expect(box().options[0].textContent).toContain('Off');
  });

  it('falls back to the default without a bridge, or when the read fails', async () => {
    stub(undefined);
    await render();
    expect(box().value).toBe(String(DEFAULT_MAX_STARTED));
    act(() => root?.unmount());
    root = createRoot(host);
    stub({ getMaxStarted: () => Promise.reject(new Error('no')) });
    await render();
    expect(box().value).toBe(String(DEFAULT_MAX_STARTED));
  });

  it('writes a choice through and settles on main’s answer', async () => {
    const set = vi.fn((n: number) => Promise.resolve(Math.min(n, 6)));
    stub({ getMaxStarted: () => Promise.resolve(4), setMaxStarted: set });
    await render();
    await choose('0');
    expect(set).toHaveBeenCalledWith(0);
    expect(box().value).toBe('0');
    await choose('9');
    expect(box().value).toBe('6');
  });

  it('goes back to what it showed when the write fails', async () => {
    stub({ getMaxStarted: () => Promise.resolve(4), setMaxStarted: () => Promise.reject(new Error('no')) });
    await render();
    await choose('1');
    expect(box().value).toBe('4');
  });
});

// @vitest-environment jsdom
// Settings, Sessions, "Sessions started by sessions" (#1800; a switch since
// issue 1922, which removed the count).
//
// Main owns the switch (it is what `start_session` asks), so what this pins is
// the wiring: the box shows what main answered, is disabled until it has,
// writes a flip through at once, and settles on main's answer.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { StartedSessionsSection } from './StartedSessionsSection';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const box = (): HTMLInputElement =>
  host.querySelector<HTMLInputElement>('[data-settings-field="startedSessionsOn"]')!;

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

async function flip(): Promise<void> {
  await act(async () => {
    box().click();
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

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
  stub(undefined);
});

describe('the sessions-started-by-sessions switch', () => {
  it("shows main's answer, and is a switch with no count anywhere", async () => {
    stub({ getStartedSessionsOn: () => Promise.resolve(false), setStartedSessionsOn: vi.fn() });
    await render();
    expect(box().type).toBe('checkbox');
    expect(box().checked).toBe(false);
    expect(box().disabled).toBe(false);
    expect(host.textContent).toMatch(/Sessions started by sessions/);
    expect(host.querySelector('select')).toBeNull();
    expect(host.textContent).not.toMatch(/at once|limit|\bmax/i);
  });

  it('is disabled until main answers, not a guess a click acts on', async () => {
    stub({ getStartedSessionsOn: () => new Promise<boolean>(() => {}), setStartedSessionsOn: vi.fn() });
    await render();
    expect(box().disabled).toBe(true);
  });

  it('shows on without a bridge, or when the read fails: main’s default', async () => {
    stub(undefined);
    await render();
    expect(box().checked).toBe(true);
    await act(async () => root?.unmount());
    root = createRoot(host);
    stub({ getStartedSessionsOn: () => Promise.reject(new Error('no')) });
    await render();
    expect(box().checked).toBe(true);
  });

  it('writes a flip through at once, and settles on main’s answer', async () => {
    const set = vi.fn<(on: boolean) => Promise<boolean>>((on) => Promise.resolve(on));
    stub({ getStartedSessionsOn: () => Promise.resolve(true), setStartedSessionsOn: set });
    await render();
    await flip();
    expect(set).toHaveBeenCalledWith(false);
    expect(box().checked).toBe(false);
    // main refuses the next one and says it is still off
    set.mockImplementation(() => Promise.resolve(false));
    await flip();
    expect(set).toHaveBeenLastCalledWith(true);
    expect(box().checked).toBe(false);
  });

  it('goes back to what it showed when the write fails', async () => {
    stub({ getStartedSessionsOn: () => Promise.resolve(true), setStartedSessionsOn: () => Promise.reject(new Error('no')) });
    await render();
    await flip();
    expect(box().checked).toBe(true);
  });
});

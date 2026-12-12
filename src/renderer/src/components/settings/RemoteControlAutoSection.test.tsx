// @vitest-environment jsdom
// Settings ▸ Sessions ▸ Remote Control for every session (#1847).
//
// Main owns the switch (it turns Remote Control on as each session starts),
// so what this pins is the wiring: the box shows what main answered,
// is disabled until it has, writes a flip through at once, and settles on
// main's answer — not on the click — when the write comes back.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { RemoteControlAutoSection } from './RemoteControlAutoSection';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const box = (): HTMLInputElement =>
  host.querySelector<HTMLInputElement>('[data-settings-field="remoteControlAuto"]')!;

function stub(settings: Record<string, unknown> | undefined): void {
  (window as unknown as { switchboard: unknown }).switchboard = settings ? { settings } : undefined;
}

async function render(): Promise<void> {
  await act(async () => {
    root!.render(<RemoteControlAutoSection />);
  });
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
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

describe('the Remote Control for every session switch', () => {
  it("shows main's answer: off when main says off", async () => {
    stub({ getRemoteControlAuto: () => Promise.resolve(false), setRemoteControlAuto: vi.fn() });
    await render();
    expect(box().checked).toBe(false);
    expect(box().disabled).toBe(false);
    // the label says what it is, and the blurb says who can then reach the sessions
    expect(host.textContent).toMatch(/Remote Control for every session/);
    expect(host.textContent).toMatch(/signed in to your Claude account/);
  });

  it('is disabled until main answers, not a guess a click acts on', async () => {
    stub({ getRemoteControlAuto: () => new Promise<boolean>(() => {}), setRemoteControlAuto: vi.fn() });
    await render();
    expect(box().disabled).toBe(true);
  });

  it('a flip writes through at once, and settles on what main answered', async () => {
    const setRemoteControlAuto = vi.fn<(on: boolean) => Promise<boolean>>(() => Promise.resolve(true));
    stub({ getRemoteControlAuto: () => Promise.resolve(true), setRemoteControlAuto });
    await render();
    expect(box().checked).toBe(true);
    await act(async () => {
      box().click();
    });
    expect(setRemoteControlAuto).toHaveBeenCalledWith(false);
    // main refused the change and said it is still on
    expect(box().checked).toBe(true);
  });

  it('with no bridge it shows on, which is main’s default', async () => {
    stub(undefined);
    await render();
    expect(box().checked).toBe(true);
  });
});

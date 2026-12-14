// @vitest-environment jsdom
// Settings ▸ Notifications ▸ Keep the computer awake (#1670).
//
// Main owns the switch (it holds the OS request), so what this pins is the
// wiring: the box shows what main answered, is disabled until it has, writes
// a flip through at once, and settles on main's answer.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { KeepAwakeSection } from './KeepAwakeSection';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const box = (): HTMLInputElement => host.querySelector<HTMLInputElement>('[data-settings-field="keepAwake"]')!;

function stub(settings: Record<string, unknown> | undefined): void {
  (window as unknown as { switchboard: unknown }).switchboard = settings ? { settings } : undefined;
}

async function render(): Promise<void> {
  await act(async () => {
    root!.render(<KeepAwakeSection />);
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

describe('the keep-awake switch', () => {
  it("shows main's answer, and says what it does on mains, on battery and off", async () => {
    stub({ getKeepAwake: () => Promise.resolve(false), setKeepAwake: vi.fn() });
    await render();
    expect(box().checked).toBe(false);
    expect(box().disabled).toBe(false);
    expect(host.textContent).toMatch(/Keep the computer awake while a session is working/);
    expect(host.textContent).toMatch(/On battery it does not/);
    expect(host.textContent).toMatch(/15%/);
  });

  it('is disabled until main answers', async () => {
    stub({ getKeepAwake: () => new Promise<boolean>(() => {}), setKeepAwake: vi.fn() });
    await render();
    expect(box().disabled).toBe(true);
  });

  it('a flip writes through at once, and settles on what main answered', async () => {
    const setKeepAwake = vi.fn<(on: boolean) => Promise<boolean>>(() => Promise.resolve(false));
    stub({ getKeepAwake: () => Promise.resolve(true), setKeepAwake });
    await render();
    expect(box().checked).toBe(true);
    await act(async () => {
      box().click();
    });
    expect(setKeepAwake).toHaveBeenCalledWith(false);
    expect(box().checked).toBe(false);
  });

  it('a failed write puts the box back', async () => {
    stub({ getKeepAwake: () => Promise.resolve(true), setKeepAwake: () => Promise.reject(new Error('gone')) });
    await render();
    await act(async () => {
      box().click();
    });
    await act(async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    expect(box().checked).toBe(true);
  });

  it('with no bridge it shows on, which is the default', async () => {
    stub(undefined);
    await render();
    expect(box().checked).toBe(true);
  });
});

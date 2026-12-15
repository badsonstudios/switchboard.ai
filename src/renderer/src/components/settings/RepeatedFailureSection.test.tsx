// @vitest-environment jsdom
// Settings ▸ Notifications ▸ A session going in circles (#1668).
//
// Main holds the setting (it runs the detector), so what this pins is the
// wiring: the controls show what main answered, are disabled until it has,
// write a change through at once, and settle on main's answer.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { RepeatedFailureSection } from './RepeatedFailureSection';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const box = (): HTMLInputElement => host.querySelector<HTMLInputElement>('[data-settings-field="repeatedFailure"]')!;
const select = (): HTMLSelectElement =>
  host.querySelector<HTMLSelectElement>('[data-settings-field="repeatedFailureTimes"]')!;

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
    root!.render(<RepeatedFailureSection />);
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

describe('the going-in-circles setting', () => {
  it("shows main's answer, and says what it does and does not do", async () => {
    stub({ getRepeatedFailure: () => Promise.resolve({ on: true, times: 12 }), setRepeatedFailure: vi.fn() });
    await render();
    expect(box().checked).toBe(true);
    expect(select().value).toBe('12');
    expect([...select().options].map((o) => o.value)).toEqual(['5', '8', '12', '20']);
    expect(host.textContent).toMatch(/keeps hitting the same failure/);
    expect(host.textContent).toMatch(/never stops the session itself/);
  });

  it('is disabled until main has answered', async () => {
    let answer: (v: unknown) => void = () => {};
    stub({ getRepeatedFailure: () => new Promise((r) => (answer = r)), setRepeatedFailure: vi.fn() });
    await render();
    expect(box().disabled).toBe(true);
    expect(select().disabled).toBe(true);
    await act(async () => answer({ on: false, times: 8 }));
    await settle();
    expect(box().disabled).toBe(false);
    expect(box().checked).toBe(false);
    // off: the count is not a choice that means anything
    expect(select().disabled).toBe(true);
  });

  it('writes a new count through, and settles on what main holds', async () => {
    const set = vi.fn(() => Promise.resolve({ on: true, times: 20 }));
    stub({ getRepeatedFailure: () => Promise.resolve({ on: true, times: 8 }), setRepeatedFailure: set });
    await render();
    await act(async () => {
      select().value = '20';
      select().dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    expect(set).toHaveBeenCalledWith({ times: 20 });
    expect(select().value).toBe('20');
  });

  it('turning it off writes through; a failed write puts back what was held', async () => {
    const set = vi.fn(() => Promise.reject(new Error('gone')));
    stub({ getRepeatedFailure: () => Promise.resolve({ on: true, times: 8 }), setRepeatedFailure: set });
    await render();
    await act(async () => {
      box().click();
    });
    await settle();
    expect(set).toHaveBeenCalledWith({ on: false });
    expect(box().checked).toBe(true);
  });

  it('with no bridge, shows main’s defaults: on, at 8', async () => {
    stub(undefined);
    await render();
    expect(box().checked).toBe(true);
    expect(select().value).toBe('8');
  });
});

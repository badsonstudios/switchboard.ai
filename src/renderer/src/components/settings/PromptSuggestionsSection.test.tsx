// @vitest-environment jsdom
// Settings ▸ Sessions ▸ Suggest my next prompt (#1635).
//
// Main owns the switch (it asks each new session for suggestions and keeps
// them), so what this pins is the wiring: the box shows what main answered,
// is disabled until it has, writes a flip through at once, and settles on
// main's answer — not on the click — when the write comes back.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { PromptSuggestionsSection } from './PromptSuggestionsSection';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const box = (): HTMLInputElement =>
  host.querySelector<HTMLInputElement>('[data-settings-field="promptSuggestions"]')!;

function stub(settings: Record<string, unknown> | undefined): void {
  (window as unknown as { switchboard: unknown }).switchboard = settings ? { settings } : undefined;
}

async function render(): Promise<void> {
  await act(async () => {
    root!.render(<PromptSuggestionsSection />);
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

describe('the suggest-my-next-prompt switch', () => {
  it("shows main's answer: off when main says off", async () => {
    stub({ getPromptSuggestions: () => Promise.resolve(false), setPromptSuggestions: vi.fn() });
    await render();
    expect(box().checked).toBe(false);
    expect(box().disabled).toBe(false);
    // the label says what it is, and the blurb says it costs usage
    expect(host.textContent).toMatch(/Suggest my next prompt/);
    expect(host.textContent).toMatch(/plan/i);
  });

  it('is disabled until main answers, not a guess a click acts on', async () => {
    stub({ getPromptSuggestions: () => new Promise<boolean>(() => {}), setPromptSuggestions: vi.fn() });
    await render();
    expect(box().disabled).toBe(true);
  });

  it('a flip writes through at once, and settles on what main answered', async () => {
    const setPromptSuggestions = vi.fn<(on: boolean) => Promise<boolean>>(() => Promise.resolve(true));
    stub({ getPromptSuggestions: () => Promise.resolve(true), setPromptSuggestions });
    await render();
    expect(box().checked).toBe(true);
    await act(async () => {
      box().click();
    });
    expect(setPromptSuggestions).toHaveBeenCalledWith(false);
    // main refused the change and said it is still on
    expect(box().checked).toBe(true);
  });

  it('with no bridge it shows on, which is main’s default', async () => {
    stub(undefined);
    await render();
    expect(box().checked).toBe(true);
  });
});

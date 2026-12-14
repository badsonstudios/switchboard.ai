// @vitest-environment jsdom
// Settings ▸ Sessions ▸ Fold long pastes (issue 1661): twenty lines by
// default, a list of sizes and "Never fold", and a choice reaches the
// preference every prompt box reads.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { PasteFoldSection } from './PasteFoldSection';
import { getPasteFoldLines, setPasteFoldLines } from '../../lib/paste-fold-pref';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const list = (): HTMLSelectElement =>
  host.querySelector<HTMLSelectElement>('[data-settings-field="pasteFoldLines"]')!;

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  setPasteFoldLines(20);
  await initI18nForTests();
  await act(async () => {
    root!.render(<PasteFoldSection />);
  });
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
  setPasteFoldLines(20);
});

describe('the Fold long pastes setting', () => {
  it('is twenty lines by default, says what it does, and offers Never', () => {
    expect(list().value).toBe('20');
    expect(host.querySelector('[data-settings-item="paste-fold"]')).not.toBeNull();
    expect(host.textContent).toMatch(/Fold long pastes/);
    expect(host.textContent).toMatch(/word for word/);
    const options = [...list().options].map((o) => o.textContent);
    expect(options[0]).toBe('Never fold');
    expect(options).toContain('20 lines or more');
  });

  it('a choice reaches the preference, Never included', async () => {
    const choose = async (value: string): Promise<void> => {
      await act(async () => {
        list().value = value;
        list().dispatchEvent(new Event('change', { bubbles: true }));
      });
    };
    await choose('100');
    expect(getPasteFoldLines()).toBe(100);
    await choose('0');
    expect(getPasteFoldLines()).toBe(0);
    expect(list().value).toBe('0');
  });
});

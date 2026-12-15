// @vitest-environment jsdom
// Settings ▸ Sessions ▸ Prompt cache countdown (#1613): Off by default, three
// choices, and a choice reaches the preference every card reads.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { CacheCountdownSection } from './CacheCountdownSection';
import {
  CACHE_COUNTDOWN_KEY,
  cacheCountdownModeOf,
  getCacheCountdownMode,
  setCacheCountdownMode,
} from '../../lib/cache-countdown-pref';
import { uiDelete } from '../../lib/ui-state';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const list = (): HTMLSelectElement =>
  host.querySelector<HTMLSelectElement>('[data-settings-field="cacheCountdown"]')!;

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  uiDelete([CACHE_COUNTDOWN_KEY]);
  await initI18nForTests();
  await act(async () => {
    root!.render(<CacheCountdownSection />);
  });
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
  setCacheCountdownMode('off');
});

describe('the Prompt cache countdown setting', () => {
  it('is Off by default, says what it does, and offers the three choices', () => {
    expect(getCacheCountdownMode()).toBe('off');
    expect(list().value).toBe('off');
    expect(host.querySelector('[data-settings-item="cache-countdown"]')).not.toBeNull();
    expect(host.textContent).toMatch(/Prompt cache countdown/);
    expect(host.textContent).toMatch(/never from how long it has been idle/);
    expect([...list().options].map((o) => o.value)).toEqual(['off', 'tooltip', 'always']);
  });

  it('a choice reaches the preference, and Off goes back', async () => {
    const choose = async (value: string): Promise<void> => {
      await act(async () => {
        list().value = value;
        list().dispatchEvent(new Event('change', { bubbles: true }));
      });
    };
    await choose('always');
    expect(getCacheCountdownMode()).toBe('always');
    await choose('tooltip');
    expect(getCacheCountdownMode()).toBe('tooltip');
    expect(list().value).toBe('tooltip');
    await choose('off');
    expect(getCacheCountdownMode()).toBe('off');
  });

  it('a stored value it does not know is Off', () => {
    expect(cacheCountdownModeOf('loud')).toBe('off');
    expect(cacheCountdownModeOf(undefined)).toBe('off');
    expect(cacheCountdownModeOf('always')).toBe('always');
  });
});

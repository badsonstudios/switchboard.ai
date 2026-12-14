// @vitest-environment jsdom
// Settings ▸ Sessions ▸ API key billing badge (issue 1920): the box shows the
// store's answer, on by default, and a click writes through.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { ApiKeyBadgeSection } from './ApiKeyBadgeSection';
import { getApiKeyBadgeShown, resetApiKeyBadgeForTests } from '../../lib/api-key-billing';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const box = (): HTMLInputElement => host.querySelector<HTMLInputElement>('[data-settings-field="apiKeyBadge"]')!;

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  (window as unknown as { switchboard: unknown }).switchboard = {
    workspace: { getUi: () => Promise.resolve({}), setUi: () => {} },
  };
  resetApiKeyBadgeForTests();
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
  resetApiKeyBadgeForTests();
});

describe('ApiKeyBadgeSection', () => {
  it('is ticked by default, with its title and blurb', async () => {
    await act(async () => root!.render(<ApiKeyBadgeSection />));
    expect(box().checked).toBe(true);
    const item = host.querySelector('[data-settings-item="api-key-badge"]')!;
    expect(item.textContent).toContain('API key billing badge');
    expect(item.textContent).toContain('Nothing shows for a session on your subscription');
  });

  it('unticking hides the badge everywhere, ticking shows it again', async () => {
    await act(async () => root!.render(<ApiKeyBadgeSection />));
    await act(async () => box().click());
    expect(box().checked).toBe(false);
    expect(getApiKeyBadgeShown()).toBe(false);
    await act(async () => box().click());
    expect(box().checked).toBe(true);
    expect(getApiKeyBadgeShown()).toBe(true);
  });

  it('follows a change made elsewhere', async () => {
    await act(async () => root!.render(<ApiKeyBadgeSection />));
    await act(async () => resetApiKeyBadgeForTests(false));
    expect(box().checked).toBe(false);
  });
});

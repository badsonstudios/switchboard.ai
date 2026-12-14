// Issue 1920 — when the footer says "Billing an API key", and the switch that
// hides it.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import i18next from 'i18next';

const ui = vi.hoisted((): { store: Record<string, unknown> } => ({ store: {} }));
vi.mock('./ui-state', () => ({
  uiGet: <T,>(key: string, fallback: T): T => (key in ui.store ? (ui.store[key] as T) : fallback),
  uiSet: (key: string, value: unknown): void => {
    ui.store[key] = value;
  },
}));

import {
  API_KEY_BADGE_KEY,
  apiKeyBadgeTooltip,
  apiKeySourceKind,
  billsApiKey,
  getApiKeyBadgeShown,
  initApiKeyBadge,
  resetApiKeyBadgeForTests,
  setApiKeyBadgeShown,
} from './api-key-billing';

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  ui.store = {};
  resetApiKeyBadgeForTests();
});

describe('billsApiKey', () => {
  it('is false for the subscription and for anything that says nothing', () => {
    for (const v of ['none', ' none ', '', '  ', null, undefined, 7, {}]) expect(billsApiKey(v)).toBe(false);
  });

  it('is true for every source the CLI sends, and for one it does not know', () => {
    for (const v of ['ANTHROPIC_API_KEY', 'apiKeyHelper', '/login managed key', 'oauth', 'a-future-word']) {
      expect(billsApiKey(v)).toBe(true);
    }
  });
});

describe('the tooltip', () => {
  it('has its own wording for each source the CLI sends today, and a generic one otherwise', () => {
    expect(apiKeySourceKind('ANTHROPIC_API_KEY')).toBe('envVar');
    expect(apiKeySourceKind('apiKeyHelper')).toBe('helper');
    expect(apiKeySourceKind('/login managed key')).toBe('consoleLogin');
    expect(apiKeySourceKind('user')).toBe('other');
  });

  it('says where the key came from, how to get back, and that Switchboard changes nothing', () => {
    const tip = apiKeyBadgeTooltip(i18next.t, 'apiKeyHelper');
    const parts = tip.split('\n\n');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toContain('apiKeyHelper');
    expect(parts[1]).toContain('remove the apiKeyHelper setting');
    expect(parts[2]).toContain('changes nothing');
    // no key left untranslated
    expect(tip).not.toMatch(/apiKeyBadge\./);
  });
});

describe('Settings ▸ Sessions ▸ API key billing badge', () => {
  it('is shown by default', () => {
    initApiKeyBadge();
    expect(getApiKeyBadgeShown()).toBe(true);
  });

  it('remembers a hide in the ui blob, and reads it back', () => {
    setApiKeyBadgeShown(false);
    expect(ui.store[API_KEY_BADGE_KEY]).toBe(false);
    resetApiKeyBadgeForTests();
    initApiKeyBadge();
    expect(getApiKeyBadgeShown()).toBe(false);
  });

  it('a stored value that is not exactly false reads as shown', () => {
    for (const v of ['false', 0, null, 'nope']) {
      ui.store[API_KEY_BADGE_KEY] = v;
      initApiKeyBadge();
      expect(getApiKeyBadgeShown()).toBe(true);
    }
  });
});

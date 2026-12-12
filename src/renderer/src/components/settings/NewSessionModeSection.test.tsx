// @vitest-environment jsdom
// Settings ▸ Sessions ▸ New sessions start in (#1804): the picker.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import i18next from 'i18next';
import { initI18nForTests } from '../../i18n/test-i18n';
import en from '../../../../shared/i18n/locales/en.json';
import { NewSessionModeSection } from './NewSessionModeSection';
import {
  NEW_SESSION_MODE_ITEM,
  NEW_SESSION_MODE_KEY,
  getNewSessionMode,
  resetNewSessionModeForTests,
} from '../../lib/new-session-mode';
import { autonomyDescription } from '../../lib/autonomy';
import { uiDelete, uiGet } from '../../lib/ui-state';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

async function mount(): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<NewSessionModeSection />);
  });
}

const radios = (): HTMLInputElement[] =>
  Array.from(host.querySelectorAll<HTMLInputElement>('[data-new-session-mode]'));
const checked = (): string | undefined => radios().find((r) => r.checked)?.dataset.newSessionMode;

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  (window as unknown as { switchboard: unknown }).switchboard = { workspace: { setUi: () => {} } };
  uiDelete([NEW_SESSION_MODE_KEY]);
  resetNewSessionModeForTests();
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  resetNewSessionModeForTests();
});

describe('the picker', () => {
  it('offers ask, plan and auto-edit, and no full-auto', async () => {
    await mount();
    expect(radios().map((r) => r.dataset.newSessionMode)).toEqual(['ask', 'plan', 'auto-edit']);
    expect(host.querySelector('[data-new-session-mode="full-auto"]')).toBeNull();
  });

  it('starts on ask, marked as the default', async () => {
    await mount();
    expect(checked()).toBe('ask');
    expect(host.textContent).toContain(i18next.t('newSessionMode.default', { mode: en.autonomy.menu.name.ask }));
  });

  it('wears the chip menu`s names and its descriptions', async () => {
    await mount();
    for (const m of ['plan', 'auto-edit'] as const) {
      const row = radios().find((r) => r.dataset.newSessionMode === m)!.closest('label')!;
      expect(row.textContent).toContain(en.autonomy.menu.name[m]);
      expect(row.textContent).toContain(autonomyDescription(i18next.t, m));
    }
  });

  it('says why full-auto is not there', async () => {
    await mount();
    expect(host.querySelector('[data-new-session-mode-note]')!.textContent).toBe(en.newSessionMode.fullAutoNote);
  });

  it('picking one saves it under the new key, not the old chip`s', async () => {
    await mount();
    const plan = radios().find((r) => r.dataset.newSessionMode === 'plan')!;
    await act(async () => plan.click());
    expect(checked()).toBe('plan');
    expect(getNewSessionMode()).toBe('plan');
    expect(uiGet<unknown>(NEW_SESSION_MODE_KEY, null)).toBe('plan');
    expect(uiGet<unknown>('autonomy', null)).toBeNull();
  });

  it('is a named radio group the keyboard reaches, under its settings item', async () => {
    await mount();
    const group = host.querySelector<HTMLElement>('[role="radiogroup"]')!;
    expect(group.getAttribute('aria-label')).toBe(en.newSessionMode.title);
    expect(host.querySelector(`[data-settings-item="${NEW_SESSION_MODE_ITEM}"]`)).not.toBeNull();
    // native radios sharing one name: one tab stop, arrows move between them
    const names = new Set(radios().map((r) => r.name));
    expect(names.size).toBe(1);
    for (const r of radios()) expect(r.tabIndex).not.toBe(-1);
  });
});

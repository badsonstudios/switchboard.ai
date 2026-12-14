// @vitest-environment jsdom
// Settings ▸ Sessions ▸ Lists and bold in the prompt box (issue 1669): on by
// default, says what it does, and the switch reaches the preference every
// prompt box reads.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { ComposerListsSection } from './ComposerListsSection';
import { composerListsOf, getComposerLists, setComposerLists } from '../../lib/composer-lists-pref';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const box = (): HTMLInputElement => host.querySelector<HTMLInputElement>('[data-settings-field="composerLists"]')!;

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  setComposerLists(true);
  await initI18nForTests();
  await act(async () => {
    root!.render(<ComposerListsSection />);
  });
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
  setComposerLists(true);
});

describe('the Lists and bold setting', () => {
  it('is on by default and says what it does', () => {
    expect(box().checked).toBe(true);
    expect(host.querySelector('[data-settings-item="composer-lists"]')).not.toBeNull();
    expect(host.textContent).toMatch(/Lists and bold in the prompt box/);
    expect(host.textContent).toMatch(/Ctrl\+B/);
  });

  it('switching it off and on reaches the preference', async () => {
    await act(async () => box().click());
    expect(getComposerLists()).toBe(false);
    expect(box().checked).toBe(false);
    await act(async () => box().click());
    expect(getComposerLists()).toBe(true);
  });

  it('anything stored that is not false is on (a blob outlives the code)', () => {
    expect(composerListsOf(undefined)).toBe(true);
    expect(composerListsOf('nonsense')).toBe(true);
    expect(composerListsOf(false)).toBe(false);
  });
});

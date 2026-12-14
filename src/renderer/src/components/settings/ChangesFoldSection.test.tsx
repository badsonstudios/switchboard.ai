// @vitest-environment jsdom
// Settings ▸ General ▸ Fold lockfiles and generated files (issue 1827): ON by
// default, a click turns it off and the panel's preference follows.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { ChangesFoldSection } from './ChangesFoldSection';
import { CHANGES_FOLD_KEY, getChangesFoldGenerated, setChangesFoldGenerated } from '../../lib/changes-fold-pref';
import { uiSet } from '../../lib/ui-state';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const box = (): HTMLInputElement =>
  host.querySelector<HTMLInputElement>('[data-settings-field="changesFoldGenerated"]')!;

async function render(): Promise<void> {
  await act(async () => {
    root!.render(<ChangesFoldSection />);
  });
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  setChangesFoldGenerated(true);
  await initI18nForTests();
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
  setChangesFoldGenerated(true);
});

describe('the Fold lockfiles and generated files setting', () => {
  it('is ON by default, and says what it does', async () => {
    await render();
    expect(box().checked).toBe(true);
    expect(host.textContent).toMatch(/Fold lockfiles and generated files/);
    expect(host.textContent).toMatch(/\.gitattributes/);
    expect(host.querySelector('[data-settings-item="changes-fold"]')).not.toBeNull();
  });

  it('a click turns it off, and the preference follows', async () => {
    await render();
    await act(async () => {
      box().click();
    });
    expect(box().checked).toBe(false);
    expect(getChangesFoldGenerated()).toBe(false);
    await act(async () => {
      box().click();
    });
    expect(getChangesFoldGenerated()).toBe(true);
  });

  it('anything stored that is not a real boolean reads as the default, on', async () => {
    uiSet(CHANGES_FOLD_KEY, 'yes');
    expect(getChangesFoldGenerated()).toBe(true);
    uiSet(CHANGES_FOLD_KEY, false);
    expect(getChangesFoldGenerated()).toBe(false);
  });
});

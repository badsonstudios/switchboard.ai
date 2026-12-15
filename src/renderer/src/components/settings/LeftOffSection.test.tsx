// @vitest-environment jsdom
// Settings ▸ Appearance ▸ Mark where I left off (issue 1871): ON by default,
// a click turns it off and the preference follows.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { LeftOffSection } from './LeftOffSection';
import { LEFT_OFF_KEY, getLeftOffMarker, setLeftOffMarker } from '../../lib/left-off-pref';
import { uiSet } from '../../lib/ui-state';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const box = (): HTMLInputElement => host.querySelector<HTMLInputElement>('[data-settings-field="leftOffMarker"]')!;

async function render(): Promise<void> {
  await act(async () => {
    root!.render(<LeftOffSection />);
  });
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  setLeftOffMarker(true);
  await initI18nForTests();
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
  setLeftOffMarker(true);
});

describe('the Mark where I left off setting', () => {
  it('is ON by default, and says what it does', async () => {
    await render();
    expect(box().checked).toBe(true);
    expect(host.textContent).toMatch(/Mark where I left off/);
    expect(host.textContent).toMatch(/New since you last looked/);
    expect(host.querySelector('[data-settings-item="left-off"]')).not.toBeNull();
  });

  it('a click turns it off, and the preference follows', async () => {
    await render();
    await act(async () => {
      box().click();
    });
    expect(box().checked).toBe(false);
    expect(getLeftOffMarker()).toBe(false);
  });

  it('a stored value that is not a boolean reads as the default', () => {
    uiSet(LEFT_OFF_KEY, 'yes');
    expect(getLeftOffMarker()).toBe(true);
  });
});

// @vitest-environment jsdom
// Settings ▸ Appearance ▸ Sessions list look (issue 2198): the setting and its store.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import en from '../../../../shared/i18n/locales/en.json';
import { ListLookSection } from './ListLookSection';
import {
  DEFAULT_LIST_LOOK,
  LIST_LOOK_KEY,
  LIST_LOOKS,
  initListLook,
  listLookOf,
  resetListLookForTests,
  useStoredListLook,
} from '../../lib/list-look';
import { uiDelete, uiGet, uiSet } from '../../lib/ui-state';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

/** stands in for the list */
function Reader(): React.JSX.Element {
  return <nav data-list-look={useStoredListLook()} />;
}

async function mount(): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <>
        <ListLookSection />
        <Reader />
      </>
    );
  });
}
const radios = (): HTMLInputElement[] => Array.from(host.querySelectorAll<HTMLInputElement>('[data-list-look-option]'));
const ticked = (): string | undefined => radios().find((r) => r.checked)?.dataset.listLookOption;
const drawn = (): string | null => host.querySelector('nav')!.getAttribute('data-list-look');

beforeAll(async () => {
  await initI18nForTests();
});
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  uiDelete([LIST_LOOK_KEY]);
  resetListLookForTests();
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
});

describe('Settings ▸ Appearance ▸ Sessions list look (issue 2198)', () => {
  it('offers Boxed, Tree lines and Status column, and Boxed is what you have until you pick', async () => {
    await mount();
    expect(radios().map((r) => r.dataset.listLookOption)).toEqual(['boxed', 'tree', 'column']);
    expect(DEFAULT_LIST_LOOK).toBe('boxed');
    expect(ticked()).toBe('boxed');
    expect(drawn()).toBe('boxed');
  });

  it('has a name and a plain line for each, and says what it does not reach', async () => {
    const words = en.listLook as Record<string, string>;
    for (const l of LIST_LOOKS) {
      expect(words[l], l).toBeTruthy();
      expect(words[`${l}Note`], l).toBeTruthy();
    }
    await mount();
    expect(host.textContent).toContain('A list across the top keeps its own look.');
    expect(host.textContent).toContain('How a working session looks does not apply');
    expect(host.textContent).not.toMatch(/group/i);
  });

  it('redraws the list at once and stores the choice', async () => {
    await mount();
    for (const l of ['tree', 'column', 'boxed']) {
      await act(async () => radios().find((r) => r.dataset.listLookOption === l)!.click());
      expect(drawn()).toBe(l);
      expect(ticked()).toBe(l);
      expect(uiGet<unknown>(LIST_LOOK_KEY, undefined)).toBe(l);
    }
  });

  it('comes back as it was stored', async () => {
    uiSet(LIST_LOOK_KEY, 'column');
    initListLook();
    await mount();
    expect(drawn()).toBe('column');
    expect(ticked()).toBe('column');
  });

  it('reads anything it does not know as Boxed', () => {
    for (const l of LIST_LOOKS) expect(listLookOf(l)).toBe(l);
    for (const bad of [undefined, null, 'plain', 3, {}]) expect(listLookOf(bad)).toBe('boxed');
  });
});

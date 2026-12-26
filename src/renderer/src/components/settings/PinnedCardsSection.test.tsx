// @vitest-environment jsdom
// Settings ▸ Sessions ▸ Where pinned cards sit, its store, and the one-time
// notice (issue 2253).
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import {
  areaWidth,
  getPinnedCards,
  initPinnedCards,
  noteAreaWidth,
  PINNED_AREA_WIDTH_KEY,
  PINNED_CARDS_KEY,
  pinnedCardsOf,
  PINS_ON_SCREEN_KEY,
  resetPinnedCardsForTests,
  takePinsOnScreen,
} from '../../lib/pinned-cards';
import { uiDelete, uiGet, uiSet } from '../../lib/ui-state';
import { PinsNotice } from '../PinsNotice';
import { PinnedCardsSection } from './PinnedCardsSection';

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
    root!.render(
      <>
        <PinnedCardsSection />
        <PinsNotice />
      </>
    );
  });
}
const radios = (): HTMLInputElement[] => Array.from(host.querySelectorAll<HTMLInputElement>('[data-pinned-cards-option]'));
const ticked = (): string | undefined => radios().find((r) => r.checked)?.dataset.pinnedCardsOption;
const notice = (): HTMLElement => host.querySelector<HTMLElement>('[data-testid="pins-notice"]')!;

beforeAll(async () => {
  await initI18nForTests();
});
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  uiDelete([PINNED_CARDS_KEY, PINNED_AREA_WIDTH_KEY, PINS_ON_SCREEN_KEY]);
  resetPinnedCardsForTests();
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
});

describe('Settings ▸ Sessions ▸ Where pinned cards sit', () => {
  it('starts with an area of their own, and stores the other choice at once', async () => {
    await mount();
    expect(radios().map((r) => r.dataset.pinnedCardsOption)).toEqual(['area', 'inside']);
    expect(ticked()).toBe('area');
    await act(async () => radios()[1].click());
    expect(ticked()).toBe('inside');
    expect(getPinnedCards()).toBe('inside');
    expect(uiGet<unknown>(PINNED_CARDS_KEY, undefined)).toBe('inside');
  });

  it('comes back as it was stored, and reads anything else as the default', async () => {
    uiSet(PINNED_CARDS_KEY, 'inside');
    initPinnedCards();
    await mount();
    expect(ticked()).toBe('inside');
    for (const bad of [undefined, null, 'left', 3, {}]) expect(pinnedCardsOf(bad)).toBe('area');
  });
});

describe('how wide the pinned area is', () => {
  it('is a third of the workspace until the user drags it, within what suits a card', () => {
    expect(areaWidth(1200)).toBe(400);
    expect(areaWidth(3000)).toBe(480);
    expect(areaWidth(800)).toBe(320);
  });

  it('is what the user made it, but never most of a small window, and gets it back in a big one', () => {
    noteAreaWidth(700);
    expect(areaWidth(1600)).toBe(700);
    expect(areaWidth(800)).toBe(480);
    expect(uiGet<unknown>(PINNED_AREA_WIDTH_KEY, undefined)).toBe(700);
    resetPinnedCardsForTests();
    initPinnedCards();
    expect(areaWidth(1600)).toBe(700);
  });
});

describe('the one-time notice', () => {
  it('counts the sessions pinned before the update, stays until it is read, and never comes back', async () => {
    await mount();
    expect(notice().textContent).toBe('');
    await act(async () => {
      expect(takePinsOnScreen(3)).toBe(true);
    });
    expect(notice().textContent).toContain('The 3 sessions you had pinned are on screen now.');
    // a restart before it was read: it is still owed, and the cards are not brought again
    initPinnedCards();
    expect(takePinsOnScreen(3)).toBe(false);
    expect(notice().textContent).toContain('3 sessions');
    await act(async () => host.querySelector<HTMLElement>('[data-testid="pins-notice-read"]')!.click());
    expect(notice().textContent).toBe('');
    initPinnedCards();
    expect(takePinsOnScreen(5)).toBe(false);
    expect(notice().textContent).toBe('');
  });

  it('is never shown to somebody who had nothing pinned, whatever they pin later', async () => {
    await mount();
    expect(takePinsOnScreen(0)).toBe(false);
    expect(takePinsOnScreen(2)).toBe(false);
    expect(notice().textContent).toBe('');
  });
});

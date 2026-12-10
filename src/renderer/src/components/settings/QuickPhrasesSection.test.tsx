// @vitest-environment jsdom
// Settings ▸ Sessions ▸ Quick phrases (#1712): add, edit, delete, move,
// Restore defaults, each written through to the one store the phrases
// button reads. That the button's menu follows the store live is
// `FeedView.quick-phrases.test.tsx`; surviving a relaunch is the store's test
// and `e2e/quick-phrases.spec.ts`.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import en from '../../../../shared/i18n/locales/en.json';
import { QuickPhrasesSection } from './QuickPhrasesSection';
import {
  DEFAULT_QUICK_PHRASES,
  QUICK_PHRASES_KEY,
  getQuickPhrases,
  resetQuickPhrasesForTests,
  setQuickPhrases,
} from '../../lib/quick-phrases';
import { uiGet } from '../../lib/ui-state';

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
    root!.render(<QuickPhrasesSection />);
  });
}

const inputs = (): HTMLInputElement[] =>
  Array.from(host.querySelectorAll<HTMLInputElement>('[data-quick-phrase-input]'));
const shown = (): string[] => inputs().map((i) => i.value);
const row = (i: number): HTMLElement => host.querySelector<HTMLElement>(`[data-quick-phrase-row="${i}"]`)!;
const newBox = (): HTMLInputElement => host.querySelector<HTMLInputElement>('[data-quick-phrases-new]')!;
const buttonNamed = (name: string): HTMLButtonElement =>
  Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === name)!;

async function setValue(el: HTMLInputElement, text: string): Promise<void> {
  const valueProp = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
  await act(async () => {
    valueProp.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const click = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};
const press = async (el: HTMLElement, key: string): Promise<void> => {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
};
const blur = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
};

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  (window as unknown as { switchboard: unknown }).switchboard = { workspace: { setUi: () => {} } };
  resetQuickPhrasesForTests();
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  resetQuickPhrasesForTests();
});

describe('Settings ▸ Quick phrases (#1712)', () => {
  it('lists the phrases in order, each with its own name for a screen reader', async () => {
    await mount();
    expect(shown()).toEqual([...DEFAULT_QUICK_PHRASES]);
    expect(inputs()[0].getAttribute('aria-label')).toBe('Phrase 1');
    expect(host.querySelector('[data-settings-item="quick-phrases"]')).not.toBeNull();
  });

  it('adds one at the end, with the button or with Enter, and empties the box', async () => {
    await mount();
    await setValue(newBox(), '  ship it ');
    await click(buttonNamed(en.quickPhrases.add));
    expect(getQuickPhrases().at(-1)).toBe('ship it');
    expect(newBox().value).toBe('');
    await setValue(newBox(), 'and again');
    await press(newBox(), 'Enter');
    expect(getQuickPhrases().slice(-2)).toEqual(['ship it', 'and again']);
    expect(uiGet(QUICK_PHRASES_KEY, null)).toEqual(getQuickPhrases());
  });

  it('Add is greyed for a blank or a phrase already there', async () => {
    await mount();
    expect(buttonNamed(en.quickPhrases.add).disabled).toBe(true);
    await setValue(newBox(), 'continue');
    expect(buttonNamed(en.quickPhrases.add).disabled).toBe(true);
    await setValue(newBox(), 'continue please');
    expect(buttonNamed(en.quickPhrases.add).disabled).toBe(false);
  });

  it('an edit is stored when you leave the row or press Enter, not on every key', async () => {
    await mount();
    await setValue(inputs()[0], 'continue ');
    // typing a trailing space must not be trimmed out from under the caret
    expect(inputs()[0].value).toBe('continue ');
    expect(getQuickPhrases()[0]).toBe('continue');
    await setValue(inputs()[0], 'continue, carefully');
    await press(inputs()[0], 'Enter');
    expect(getQuickPhrases()[0]).toBe('continue, carefully');
    await setValue(inputs()[1], 'yes');
    await blur(inputs()[1]);
    expect(getQuickPhrases()[1]).toBe('yes');
  });

  it('an edit left unsaved when the window closes is still stored', async () => {
    await mount();
    await setValue(inputs()[2], 'keep at it');
    await act(async () => root!.unmount());
    root = null;
    expect(getQuickPhrases()[2]).toBe('keep at it');
  });

  it('emptying a row and leaving it deletes it', async () => {
    await mount();
    await setValue(inputs()[0], '   ');
    await blur(inputs()[0]);
    expect(getQuickPhrases()).toEqual(DEFAULT_QUICK_PHRASES.slice(1));
  });

  it('emptying a row and then clicking its delete removes that one phrase, not the next (review)', async () => {
    await mount();
    // the button the pointer is on, taken BEFORE pressing it moves the focus
    const del = row(0).querySelector<HTMLElement>('[data-quick-phrase-delete]')!;
    await setValue(inputs()[0], '');
    // pressing the button takes the focus out of the row: that blur stores the
    // emptied row, which deletes it, and only then does the click land
    await blur(inputs()[0]);
    await click(del);
    expect(getQuickPhrases()).toEqual(DEFAULT_QUICK_PHRASES.slice(1));
  });

  it('after a move the keyboard is still on the phrase that moved', async () => {
    await mount();
    const down = row(0).querySelector<HTMLButtonElement>('[data-quick-phrase-down]')!;
    await act(async () => down.focus());
    await click(down);
    expect(shown().slice(0, 2)).toEqual(['yes, go ahead', 'continue']);
    expect(document.activeElement).toBe(row(1).querySelector('[data-quick-phrase-down]'));
    // and at the top, its up arrow greyed, the keyboard goes to the other one
    const up = row(1).querySelector<HTMLButtonElement>('[data-quick-phrase-up]')!;
    await act(async () => up.focus());
    await click(up);
    expect(shown()[0]).toBe('continue');
    expect(document.activeElement).toBe(row(0).querySelector('[data-quick-phrase-down]'));
  });

  it('the keyboard is never dropped out of the window by a button that changed the list', async () => {
    await mount();
    // delete: onto the delete button of the row that took its place
    await click(row(1).querySelector<HTMLElement>('[data-quick-phrase-delete]')!);
    expect(document.activeElement).toBe(row(1).querySelector('[data-quick-phrase-delete]'));
    // Add greys itself once the box is empty: the box keeps the keyboard
    await setValue(newBox(), 'one more');
    await click(buttonNamed(en.quickPhrases.add));
    expect(document.activeElement).toBe(newBox());
    // Restore defaults greys itself: the first phrase has the keyboard
    await click(buttonNamed(en.quickPhrases.restore));
    expect(document.activeElement).toBe(inputs()[0]);
    // the last one deleted: the box
    await act(async () => setQuickPhrases(['only']));
    await click(row(0).querySelector<HTMLElement>('[data-quick-phrase-delete]')!);
    expect(document.activeElement).toBe(newBox());
  });

  it('a row that only gained spaces shows its words again once left', async () => {
    await mount();
    await setValue(inputs()[0], '  continue  ');
    await blur(inputs()[0]);
    expect(inputs()[0].value).toBe('continue');
  });

  it('deletes', async () => {
    await mount();
    await click(row(1).querySelector<HTMLElement>('[data-quick-phrase-delete]')!);
    expect(shown()).toEqual(DEFAULT_QUICK_PHRASES.filter((_, i) => i !== 1));
    expect(getQuickPhrases()).toEqual(shown());
  });

  it('moves up and down, with the ends greyed', async () => {
    await mount();
    const up = (i: number): HTMLButtonElement => row(i).querySelector('[data-quick-phrase-up]')!;
    const down = (i: number): HTMLButtonElement => row(i).querySelector('[data-quick-phrase-down]')!;
    expect(up(0).disabled).toBe(true);
    expect(down(DEFAULT_QUICK_PHRASES.length - 1).disabled).toBe(true);
    await click(down(0));
    expect(shown().slice(0, 2)).toEqual(['yes, go ahead', 'continue']);
    await click(up(1));
    expect(shown().slice(0, 2)).toEqual(['continue', 'yes, go ahead']);
    expect(up(1).getAttribute('aria-label')).toBe('Move “yes, go ahead” up');
  });

  it('Restore defaults puts the six back, and is greyed while they are what is there', async () => {
    await mount();
    expect(buttonNamed(en.quickPhrases.restore).disabled).toBe(true);
    await act(async () => setQuickPhrases(['only this']));
    expect(shown()).toEqual(['only this']);
    await click(buttonNamed(en.quickPhrases.restore));
    expect(shown()).toEqual([...DEFAULT_QUICK_PHRASES]);
  });

  it('with every phrase deleted, says what the menu will offer', async () => {
    await mount();
    await act(async () => setQuickPhrases([]));
    expect(inputs()).toHaveLength(0);
    expect(host.querySelector('[data-quick-phrases-empty]')?.textContent).toBe(en.quickPhrases.emptyList);
  });
});

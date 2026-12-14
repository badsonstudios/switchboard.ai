// @vitest-environment jsdom
// "Open this link in another app?" (#1658): the prompt and the store behind it.
//
// What only a test of the component can pin: the link shown is the exact
// string, in full, selectable, in a box that scrolls rather than pushing the
// buttons away; the keyboard starts on Cancel; each answer reaches the asker;
// and a second ask replaces the first with Cancel rather than leaving it
// hanging or answering it with somebody else's choice.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { APP_LINK_ARM_MS, AppLinkPromptHost } from './AppLinkPrompt';
import { askAboutAppLink, getAppLinkAsk, resetAppLinkAskForTest } from '../lib/app-link-prompt';
import { modalDepth, resetModalLayersForTest } from '../lib/modal-layer';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const dialog = (): HTMLElement | null => document.querySelector('[data-testid="app-link-prompt"]');
const urlBox = (): HTMLElement => document.querySelector<HTMLElement>('[data-app-link-url]')!;
const press = (sel: string): void => {
  act(() => {
    document.querySelector<HTMLButtonElement>(sel)!.click();
  });
};

/** Let the Open buttons arm (real time: the prompt's own timer). */
async function armed(): Promise<void> {
  await act(() => new Promise((r) => setTimeout(r, APP_LINK_ARM_MS + 50)));
}

async function ask(url: string, scheme: string): Promise<{ answer: Promise<string> }> {
  let answer!: Promise<string>;
  await act(async () => {
    answer = askAboutAppLink(url, scheme, document);
  });
  return { answer };
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await initI18nForTests();
  await act(async () => {
    root!.render(<AppLinkPromptHost />);
  });
});

afterEach(async () => {
  act(() => resetAppLinkAskForTest());
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
  resetModalLayersForTest();
});

describe('the prompt', () => {
  it('draws nothing until a link asks', () => {
    expect(dialog()).toBeNull();
  });

  it('shows the FULL link as plain, selectable text, and its kind on the Always button', async () => {
    const long = `vscode://file/C:/repo/${'very-long-segment/'.repeat(300)}end-of-the-link.ts:12`;
    await ask(long, 'vscode');
    expect(dialog()).not.toBeNull();
    expect(dialog()!.getAttribute('aria-label')).toBe('Open this link in another app?');
    expect(urlBox().textContent).toBe(long);
    expect(urlBox().style.userSelect).toBe('text');
    // a long link scrolls INSIDE its box and wraps anywhere; the dialog is capped
    expect(urlBox().style.overflow).toBe('auto');
    expect(urlBox().style.overflowWrap).toBe('anywhere');
    expect(dialog()!.style.maxBlockSize).toBe('80vh');
    expect(document.querySelector('[data-app-link-always]')!.textContent).toBe('Always open vscode links');
    expect(document.querySelector('[data-app-link-open]')!.textContent).toBe('Open');
  });

  it('is a modal, and the keyboard starts on Cancel', async () => {
    await ask('obsidian://open?vault=x', 'obsidian');
    expect(dialog()!.getAttribute('aria-modal')).toBe('true');
    expect(modalDepth(document)).toBe(1);
    expect(document.activeElement).toBe(document.querySelector('[data-app-link-cancel]'));
  });

  for (const [button, expected] of [
    ['[data-app-link-open]', 'once'],
    ['[data-app-link-always]', 'always'],
    ['[data-app-link-cancel]', 'cancel'],
  ] as const) {
    it(`${button} answers "${expected}" and closes`, async () => {
      const { answer } = await ask('slack://channel?id=1', 'slack');
      await armed();
      press(button);
      await expect(answer).resolves.toBe(expected);
      expect(dialog()).toBeNull();
      expect(getAppLinkAsk()).toBeNull();
    });
  }

  it('Open and Always cannot be pressed for a moment, so a double-click cannot land on them; Cancel can', async () => {
    const { answer } = await ask('vscode://file/a', 'vscode');
    const open = document.querySelector<HTMLButtonElement>('[data-app-link-open]')!;
    const always = document.querySelector<HTMLButtonElement>('[data-app-link-always]')!;
    expect(open.disabled).toBe(true);
    expect(always.disabled).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('[data-app-link-cancel]')!.disabled).toBe(false);
    press('[data-app-link-open]');
    expect(getAppLinkAsk()).not.toBeNull();
    await armed();
    expect(open.disabled).toBe(false);
    press('[data-app-link-open]');
    await expect(answer).resolves.toBe('once');
  });

  it('Escape is Cancel', async () => {
    const { answer } = await ask('slack://x', 'slack');
    act(() => {
      dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await expect(answer).resolves.toBe('cancel');
  });

  it('a click outside is Cancel', async () => {
    const { answer } = await ask('slack://x', 'slack');
    act(() => {
      dialog()!.parentElement!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    await expect(answer).resolves.toBe('cancel');
  });

  it('a second ask answers the first with Cancel and shows the second', async () => {
    const first = await ask('vscode://file/a', 'vscode');
    await ask('obsidian://open?vault=b', 'obsidian');
    await expect(first.answer).resolves.toBe('cancel');
    expect(urlBox().textContent).toBe('obsidian://open?vault=b');
    expect(document.querySelectorAll('[data-testid="app-link-prompt"]')).toHaveLength(1);
  });

  it('is drawn into the document that asked (a popped-out window is another one)', async () => {
    const other = document.implementation.createHTMLDocument('popout');
    await act(async () => {
      void askAboutAppLink('vscode://file/a', 'vscode', other);
    });
    expect(dialog()).toBeNull();
    expect(other.querySelector('[data-testid="app-link-prompt"]')).not.toBeNull();
  });
});

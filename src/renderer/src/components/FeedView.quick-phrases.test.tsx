// @vitest-environment jsdom
// The phrases button on the composer's options row (#1712).
//
// Rendered through the PANEL CONTRIBUTION, like `FeedView.session-controls`,
// so the lock the button obeys is the one the card threads down and not a
// prop this file invented.
//
// What is pinned here: the button is on the row left of the context meter and
// there without it; a pick goes out through the composer's own send call with
// nothing but the phrase; the draft is never touched; a working session still
// takes it; a session that cannot take input greys it, saying why; the menu
// is the user's list in order with "Edit phrases…" last, and that row opens
// Settings on the list. The real send into a real (fake) session, Enter on a
// row and the popout are `e2e/quick-phrases.spec.ts`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import en from '../../../shared/i18n/locales/en.json';
import { sessionPanels } from '../extensibility/panels';
import { PanelContext } from '../extensibility/contributions';
import {
  DEFAULT_QUICK_PHRASES,
  resetQuickPhrasesForTests,
  setQuickPhrases,
} from '../lib/quick-phrases';
import { registerSettingsOpener } from '../lib/settings-port';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

/** everything main was asked to send, in order */
let submitted: Array<{ id: string; text: string; attachments?: unknown }>;
/** what the next send answers */
let accept: boolean;

function stubBridge(): void {
  (window as unknown as { switchboard: unknown }).switchboard = {
    transcripts: {
      blocks: () => Promise.resolve([]),
      onBlock: () => () => {},
      onReset: () => () => {},
    },
    pty: { input: () => {} },
    workspace: { setUi: () => {} },
    sessions: {
      slashCommands: () => Promise.resolve([]),
      submitPrompt: (id: string, text: string, attachments?: unknown) => {
        submitted.push(attachments === undefined ? { id, text } : { id, text, attachments });
        return Promise.resolve(accept);
      },
      controls: () =>
        Promise.resolve({ ok: true, controls: { ai: 'Claude', unavailable: [] } }),
      contextUsage: () =>
        Promise.resolve({
          ok: true,
          response: { percentage: 19, totalTokens: 38913, maxTokens: 200000, autoCompactAt: 167000 },
        }),
    },
  };
}

const feedPanel = sessionPanels.find((p) => p.id === 'feed')!;

function ctx(over: Partial<PanelContext>): PanelContext {
  return {
    sessionId: 'live-1',
    cardId: 'card-1',
    title: 'acme-web',
    visible: true,
    dockEpoch: 0,
    theme: 'nordic',
    colorScheme: 'dark',
    changed: 0,
    status: 'idle',
    controlsLock: null,
    setView: () => {},
    ...over,
  };
}

const roots: Root[] = [];

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await act(async () => Promise.resolve());
}

async function mountFeed(over: Partial<PanelContext> = {}): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => {
    root.render(feedPanel.render(ctx(over)));
  });
  await settle();
  return host;
}

const button = (host: HTMLElement): HTMLButtonElement | null =>
  host.querySelector<HTMLButtonElement>('[data-testid="composer-quick-phrases"]');
const menu = (host: HTMLElement): HTMLElement | null =>
  host.querySelector<HTMLElement>('[data-testid="quick-phrases-menu"]');
const rows = (host: HTMLElement): HTMLButtonElement[] =>
  Array.from(menu(host)?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
const box = (host: HTMLElement): HTMLTextAreaElement => host.querySelector('textarea')!;

const click = async (el: HTMLElement | null): Promise<void> => {
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
};

const key = async (el: Element, k: string): Promise<void> => {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  });
};

async function type(el: HTMLTextAreaElement, text: string): Promise<void> {
  const valueProp = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
  await act(async () => {
    valueProp.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  submitted = [];
  accept = true;
  stubBridge();
  resetQuickPhrasesForTests();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  );
  await initI18nForTests();
});

afterEach(async () => {
  while (roots.length) {
    const r = roots.pop()!;
    await act(async () => r.unmount());
  }
  vi.unstubAllGlobals();
  resetQuickPhrasesForTests();
});

describe('the phrases button (#1712)', () => {
  it('is on the options row, named for a screen reader, with a hover saying what it does', async () => {
    const host = await mountFeed();
    const b = button(host)!;
    expect(b).not.toBeNull();
    expect(host.querySelector('[data-testid="composer-options"]')!.contains(b)).toBe(true);
    expect(b.textContent).toBe(en.quickPhrases.button);
    expect(b.getAttribute('aria-label')).toBe(en.quickPhrases.buttonName);
    expect(b.getAttribute('aria-haspopup')).toBe('menu');
    expect(b.disabled).toBe(false);
    expect(b.parentElement!.getAttribute('title')).toBe(en.quickPhrases.buttonHint);
  });

  it('sits immediately left of the context meter', async () => {
    const host = await mountFeed({ transport: 'stream' });
    const meter = host.querySelector('[data-testid="composer-context"]');
    expect(meter).not.toBeNull();
    // the button's wrapper is the meter's previous sibling: nothing between them
    expect(meter!.previousElementSibling).toBe(button(host)!.parentElement);
  });

  it('is there when the meter is not (a session with no control channel)', async () => {
    const host = await mountFeed({ transport: undefined });
    expect(host.querySelector('[data-testid="composer-context"]')).toBeNull();
    expect(button(host)).not.toBeNull();
    expect(button(host)!.disabled).toBe(false);
  });

  it('opens the saved phrases in order, with Edit phrases… last', async () => {
    const host = await mountFeed();
    await click(button(host));
    expect(button(host)!.getAttribute('aria-expanded')).toBe('true');
    expect(rows(host).map((r) => r.textContent)).toEqual([...DEFAULT_QUICK_PHRASES, en.quickPhrases.edit]);
    // the menu is the one the button names
    expect(button(host)!.getAttribute('aria-controls')).toBe(menu(host)!.querySelector('[role="menu"]')!.id);
  });

  it('picking "continue" sends it through the composer’s send, alone, and shuts the menu', async () => {
    const host = await mountFeed();
    await click(button(host));
    await click(rows(host)[0]);
    expect(submitted).toEqual([{ id: 'live-1', text: 'continue' }]);
    expect(menu(host)).toBeNull();
  });

  it('a half-typed draft is not touched: not sent with it, not cleared', async () => {
    const host = await mountFeed();
    await type(box(host), 'half a thought about the');
    await click(button(host));
    await click(rows(host)[1]);
    expect(submitted).toEqual([{ id: 'live-1', text: 'yes, go ahead' }]);
    expect(box(host).value).toBe('half a thought about the');
  });

  it('a working session still takes it, the way it takes a typed send', async () => {
    const host = await mountFeed({ status: 'working' });
    expect(button(host)!.disabled).toBe(false);
    await click(button(host));
    await click(rows(host)[0]);
    expect(submitted).toEqual([{ id: 'live-1', text: 'continue' }]);
  });

  it('a send main declines says so under the box, and the draft is still there', async () => {
    accept = false;
    const host = await mountFeed();
    await type(box(host), 'keep me');
    await click(button(host));
    await click(rows(host)[0]);
    expect(host.textContent).toContain('“continue” wasn\'t sent');
    expect(box(host).value).toBe('keep me');
  });

  it.each([
    ['ended', { controlsLock: 'dead' as const }, en.grid.menuDead],
    ['starting', { controlsLock: 'starting' as const }, en.grid.menuStarting],
    ['no live session', { sessionId: '' }, en.grid.menuDead],
  ])('is greyed when the session cannot take input (%s), saying why', async (_name, over, reason) => {
    const host = await mountFeed(over);
    const b = button(host)!;
    expect(b.disabled).toBe(true);
    expect(b.parentElement!.getAttribute('title')).toBe(reason);
    expect(b.getAttribute('aria-label')).toContain(reason);
  });

  it('an empty list leaves only Edit phrases…', async () => {
    setQuickPhrases([]);
    const host = await mountFeed();
    await click(button(host));
    expect(rows(host).map((r) => r.textContent)).toEqual([en.quickPhrases.edit]);
    expect(menu(host)!.querySelector('[role="separator"]')).toBeNull();
  });

  it('Edit phrases… opens Settings on the Sessions tab at the list', async () => {
    const opened: Array<[unknown, unknown]> = [];
    const unregister = registerSettingsOpener((section, item) => opened.push([section, item]));
    try {
      const host = await mountFeed();
      await click(button(host));
      await click(rows(host).at(-1)!);
      expect(opened).toEqual([['sessions', 'quick-phrases']]);
      expect(submitted).toEqual([]);
      expect(menu(host)).toBeNull();
    } finally {
      unregister();
    }
  });

  it('a change to the list shows in an open menu with no restart', async () => {
    const host = await mountFeed();
    await click(button(host));
    await act(async () => setQuickPhrases(['ship it', 'continue']));
    expect(rows(host).map((r) => r.textContent)).toEqual(['ship it', 'continue', en.quickPhrases.edit]);
  });

  it('the keyboard: focus starts on the first row, arrows move and wrap, Escape shuts it', async () => {
    const host = await mountFeed();
    await click(button(host));
    const list = rows(host);
    expect(document.activeElement).toBe(list[0]);
    await key(list[0], 'ArrowDown');
    expect(document.activeElement).toBe(list[1]);
    await key(list[1], 'ArrowUp');
    await key(list[0], 'ArrowUp');
    expect(document.activeElement).toBe(list.at(-1));
    await key(list.at(-1)!, 'Home');
    expect(document.activeElement).toBe(list[0]);
    await key(list[0], 'Escape');
    expect(menu(host)).toBeNull();
    // Escape in the menu is the menu's: the draft below is not cleared by it
    expect(submitted).toEqual([]);
  });

  it('a second click on the button shuts the menu', async () => {
    const host = await mountFeed();
    await click(button(host));
    await click(button(host));
    expect(menu(host)).toBeNull();
  });

  it('/model saved as a phrase opens the model picker rather than going to the CLI, as typed', async () => {
    setQuickPhrases(['/model']);
    const host = await mountFeed();
    await click(button(host));
    await click(rows(host)[0]);
    expect(submitted).toEqual([]);
  });
});

// @vitest-environment jsdom
// The AI's suggested next prompt, shown in an empty prompt box (#1635).
//
// Claude Code guesses what you will send next once a turn ends. The box shows
// that guess as its dimmed placeholder: Tab or → takes it, typing replaces it,
// Escape dismisses it, and Enter on the still-empty box sends nothing. Tab is
// only taken while the suggestion SHOWS — never from the `/` and `@` lists,
// never when nothing is suggested (it moves focus there).
//
// Mounted through the REAL panel contribution (the #174/#196 rule), with the
// bridge stub of `FeedView.slash-notice.test.tsx`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { sessionPanels } from '../extensibility/panels';
import { PanelContext } from '../extensibility/contributions';
import { loadUiState } from '../lib/ui-state';
import type { SlashCommand } from '../../../shared/slash-commands';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

const COMMANDS: SlashCommand[] = [{ name: 'clear', description: 'Clear the conversation', source: 'builtin' }];
const SUGGESTED = 'run the tests again';

const roots: Root[] = [];
const submitPrompt = vi.fn(() => Promise.resolve(true));
const dismissPromptSuggestion = vi.fn<(id: string) => Promise<boolean>>(() => Promise.resolve(true));
/** what main answers the pull with, per live session id */
let current: Record<string, string | null> = {};
/** the push channel's listeners — `push()` plays main sending a change */
let listeners: Array<(m: { sessionId: string; text: string | null }) => void> = [];

function stubBridge(opts: { noChannel?: boolean } = {}): void {
  const sessions: Record<string, unknown> = {
    slashCommands: () => Promise.resolve(COMMANDS),
    slashHints: () => Promise.resolve([]),
    summaries: () => Promise.resolve([]),
    resolveMentions: (_id: string, text: string) => Promise.resolve({ ok: true, prompt: text }),
    submitPrompt,
  };
  if (!opts.noChannel) {
    sessions.currentPromptSuggestion = (id: string) => Promise.resolve(current[id] ?? null);
    sessions.dismissPromptSuggestion = dismissPromptSuggestion;
    sessions.onPromptSuggestion = (fn: (m: { sessionId: string; text: string | null }) => void) => {
      listeners.push(fn);
      return () => {
        listeners = listeners.filter((l) => l !== fn);
      };
    };
  }
  (window as unknown as { switchboard: unknown }).switchboard = {
    transcripts: { blocks: () => Promise.resolve([]), onBlock: () => () => {}, onReset: () => () => {} },
    pty: { input: () => {} },
    workspace: { getUi: () => Promise.resolve({}), setUi: () => {} },
    sessions,
  };
}

const feedPanel = sessionPanels.find((p) => p.id === 'feed')!;

async function mount(sessionId = 'live-a'): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  const ctx: PanelContext = {
    sessionId,
    cardId: `card-${sessionId}`,
    title: 'Trading',
    visible: true,
    dockEpoch: 0,
    theme: 'nordic',
    colorScheme: 'dark',
    changed: 0,
    transport: 'stream',
    controlsLock: null,
    setView: () => {},
  };
  await act(async () => {
    root.render(feedPanel.render(ctx));
  });
  await flush();
  return host;
}

const boxOf = (host: HTMLElement): HTMLTextAreaElement => host.querySelector('textarea')!;
const listOf = (host: HTMLElement): HTMLElement | null => host.querySelector('[data-completion-list]');
const shows = (host: HTMLElement): boolean => boxOf(host).hasAttribute('data-prompt-suggestion');

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
}

async function push(sessionId: string, text: string | null): Promise<void> {
  await act(async () => {
    for (const l of listeners) l({ sessionId, text });
  });
  await flush();
}

async function type(host: HTMLElement, text: string): Promise<void> {
  const box = boxOf(host);
  const valueProp = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
  await act(async () => {
    valueProp.set!.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
}

/** press a key in the box; answers whether the box let the browser have it */
async function press(host: HTMLElement, key: string, mods: KeyboardEventInit = {}): Promise<boolean> {
  let notPrevented = true;
  await act(async () => {
    notPrevented = boxOf(host).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods })
    );
  });
  await flush();
  return notPrevented;
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  submitPrompt.mockClear();
  dismissPromptSuggestion.mockClear();
  current = {};
  listeners = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  );
  await initI18nForTests();
  await loadUiState();
});

afterEach(async () => {
  while (roots.length) {
    const r = roots.pop()!;
    await act(async () => r.unmount());
  }
  vi.unstubAllGlobals();
});

describe('the suggested next prompt in the prompt box (#1635)', () => {
  it('a suggestion main already holds shows as the placeholder, said to a screen reader with its keys', async () => {
    stubBridge();
    current = { 'live-a': SUGGESTED };
    const host = await mount();
    const box = boxOf(host);
    expect(shows(host)).toBe(true);
    expect(box.placeholder).toBe(SUGGESTED);
    expect(box.value).toBe('');
    const hint = document.getElementById(box.getAttribute('aria-describedby')!);
    expect(hint?.textContent).toContain(SUGGESTED);
    expect(hint?.textContent).toMatch(/Tab/);
  });

  it('a pushed suggestion shows; a push of none takes it away and the usual placeholder returns', async () => {
    stubBridge();
    const host = await mount();
    const usual = boxOf(host).placeholder;
    expect(shows(host)).toBe(false);
    await push('live-a', SUGGESTED);
    expect(boxOf(host).placeholder).toBe(SUGGESTED);
    await push('live-a', null);
    expect(shows(host)).toBe(false);
    expect(boxOf(host).placeholder).toBe(usual);
    expect(boxOf(host).hasAttribute('aria-describedby')).toBe(false);
  });

  it("another session's suggestion never shows in this box", async () => {
    stubBridge();
    current = { 'live-b': 'not yours' };
    const host = await mount('live-a');
    await push('live-b', 'not yours either');
    expect(shows(host)).toBe(false);
    expect(boxOf(host).placeholder).not.toContain('not yours');
  });

  it('Tab takes it into the box, ready to edit, and tells main it is used', async () => {
    stubBridge();
    current = { 'live-a': SUGGESTED };
    const host = await mount();
    expect(await press(host, 'Tab')).toBe(false);
    expect(boxOf(host).value).toBe(SUGGESTED);
    expect(shows(host)).toBe(false);
    expect(dismissPromptSuggestion).toHaveBeenCalledWith('live-a');
    expect(submitPrompt).not.toHaveBeenCalled();
  });

  it('→ takes it too', async () => {
    stubBridge();
    current = { 'live-a': SUGGESTED };
    const host = await mount();
    expect(await press(host, 'ArrowRight')).toBe(false);
    expect(boxOf(host).value).toBe(SUGGESTED);
  });

  it('typing replaces it, and it does not come back when the box is emptied', async () => {
    stubBridge();
    current = { 'live-a': SUGGESTED };
    const host = await mount();
    await type(host, 'something else');
    expect(boxOf(host).value).toBe('something else');
    expect(dismissPromptSuggestion).toHaveBeenCalledWith('live-a');
    await type(host, '');
    expect(shows(host)).toBe(false);
  });

  it('Escape dismisses it', async () => {
    stubBridge();
    current = { 'live-a': SUGGESTED };
    const host = await mount();
    expect(await press(host, 'Escape')).toBe(false);
    expect(shows(host)).toBe(false);
    expect(boxOf(host).value).toBe('');
    expect(dismissPromptSuggestion).toHaveBeenCalledWith('live-a');
  });

  it('Enter on the empty box does not send the suggestion', async () => {
    stubBridge();
    current = { 'live-a': SUGGESTED };
    const host = await mount();
    await press(host, 'Enter');
    expect(submitPrompt).not.toHaveBeenCalled();
    expect(boxOf(host).value).toBe('');
  });

  it('Shift+Tab is left alone: focus still goes back', async () => {
    stubBridge();
    current = { 'live-a': SUGGESTED };
    const host = await mount();
    expect(await press(host, 'Tab', { shiftKey: true })).toBe(true);
    expect(boxOf(host).value).toBe('');
    expect(shows(host)).toBe(true);
  });

  it('with nothing suggested, Tab is not taken: it still moves focus', async () => {
    stubBridge();
    const host = await mount();
    expect(await press(host, 'Tab')).toBe(true);
    expect(boxOf(host).value).toBe('');
  });

  it('the `/` list keeps Tab: it completes the command, not the suggestion', async () => {
    stubBridge();
    current = { 'live-a': SUGGESTED };
    const host = await mount();
    await type(host, '/cl');
    expect(listOf(host)).not.toBeNull();
    await press(host, 'Tab');
    expect(boxOf(host).value.startsWith('/clear')).toBe(true);
    expect(boxOf(host).value).not.toContain(SUGGESTED);
  });

  it('a preload with no such channel shows no suggestion and the box still works', async () => {
    stubBridge({ noChannel: true });
    const host = await mount();
    expect(shows(host)).toBe(false);
    expect(await press(host, 'Tab')).toBe(true);
    await type(host, 'hello');
    expect(boxOf(host).value).toBe('hello');
  });
});

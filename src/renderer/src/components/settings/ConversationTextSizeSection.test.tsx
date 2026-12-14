// @vitest-environment jsdom
// Settings ▸ Appearance ▸ Conversation text size (#1663): the buttons step the
// stored size, the readout follows, a bound greys its button, and anything
// reading the store follows live.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { ConversationTextSizeSection } from './ConversationTextSizeSection';
import {
  CONVERSATION_TEXT_SIZE_KEY,
  MAX_CONVERSATION_TEXT_SIZE,
  MIN_CONVERSATION_TEXT_SIZE,
  setConversationTextSize,
  useConversationTextSize,
} from '../../lib/conversation-text-size';
import { loadUiState, uiGet } from '../../lib/ui-state';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

/** stands in for the feed: what it reads, where it reads it */
function Reader(): React.JSX.Element {
  return <article data-reader={useConversationTextSize()} />;
}

async function mount(): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <>
        <ConversationTextSizeSection />
        <Reader />
      </>
    );
  });
}

const button = (a: string): HTMLButtonElement =>
  host.querySelector<HTMLButtonElement>(`[data-conversation-text-action="${a}"]`)!;
const readout = (): string | null =>
  host.querySelector('[data-conversation-text-size]')!.getAttribute('data-conversation-text-size');
const reader = (): string | null => host.querySelector('article')!.getAttribute('data-reader');

async function press(a: string): Promise<void> {
  await act(async () => {
    button(a).click();
  });
}

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  (window as unknown as { switchboard: unknown }).switchboard = {
    platform: 'win32',
    workspace: { getUi: () => Promise.resolve({}), setUi: () => undefined },
  };
  await loadUiState();
  setConversationTextSize(100);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

describe('the conversation text size section (#1663)', () => {
  it('starts at 100%, with only Reset greyed — there is nothing to reset', async () => {
    await mount();
    expect(readout()).toBe('100');
    expect(host.textContent).toContain('100%');
    expect(button('reset').disabled).toBe(true);
    expect(button('bigger').disabled).toBe(false);
    expect(button('smaller').disabled).toBe(false);
  });

  it('Bigger and Smaller step the stored size, and the conversation follows live', async () => {
    await mount();
    await press('bigger');
    expect(readout()).toBe('110');
    expect(reader()).toBe('110');
    expect(uiGet(CONVERSATION_TEXT_SIZE_KEY, undefined)).toBe(110);
    await press('smaller');
    await press('smaller');
    expect(readout()).toBe('90');
    expect(reader()).toBe('90');
  });

  it('Reset brings it back to 100%', async () => {
    await mount();
    await press('bigger');
    await press('bigger');
    expect(button('reset').disabled).toBe(false);
    await press('reset');
    expect(readout()).toBe('100');
    expect(reader()).toBe('100');
  });

  it('greys Bigger at the largest size and Smaller at the smallest', async () => {
    setConversationTextSize(MAX_CONVERSATION_TEXT_SIZE);
    await mount();
    expect(button('bigger').disabled).toBe(true);
    await act(async () => {
      setConversationTextSize(MIN_CONVERSATION_TEXT_SIZE);
    });
    expect(button('smaller').disabled).toBe(true);
    expect(button('bigger').disabled).toBe(false);
  });

  it('each button’s tooltip names its shortcut', async () => {
    await mount();
    expect(button('bigger').title).toBe('Bigger (Ctrl+Alt+=)');
    expect(button('smaller').title).toBe('Smaller (Ctrl+Alt+-)');
    expect(button('reset').title).toBe('Normal size (Ctrl+Alt+0)');
  });
});

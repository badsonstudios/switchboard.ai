// @vitest-environment jsdom
// Issue 1669: lists and bold in the prompt box, through the real panel.
//
// `lib/composer-lists.test.ts` pins the rules. This pins the WIRING, and above
// all Dan's floor: Enter OUTSIDE a list sends exactly as before, a held Enter
// and an IME composition never do anything, and the Settings switch turns the
// whole thing off. jsdom has no editing engine, so the box takes the edit
// through `replaceInBox`'s fallback; the undo step is covered in e2e.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { sessionPanels } from '../extensibility/panels';
import { PanelContext } from '../extensibility/contributions';
import { loadUiState } from '../lib/ui-state';
import { clearDraft } from '../lib/composer-draft';
import { resetAttachmentDrafts } from '../lib/composer-attachment-draft';
import { setComposerLists } from '../lib/composer-lists-pref';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const NL = String.fromCharCode(10);

let submitted: string[];
const roots: Root[] = [];

function stubBridge(): void {
  (window as unknown as { switchboard: unknown }).switchboard = {
    transcripts: {
      blocks: () => Promise.resolve([]),
      onBlock: () => () => {},
      onReset: () => () => {},
    },
    pty: { input: () => {} },
    workspace: { getUi: () => Promise.resolve({}), setUi: () => {} },
    sessions: {
      slashCommands: () => Promise.resolve([]),
      submitPrompt: (_id: string, text: string) => {
        submitted.push(text);
        return Promise.resolve(true);
      },
    },
  };
}

const feedPanel = sessionPanels.find((p) => p.id === 'feed')!;

async function mount(): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  const ctx: PanelContext = {
    sessionId: 'live-1',
    cardId: 'card-1',
    title: 'acme-web',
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
  return host;
}

const boxOf = (host: HTMLElement): HTMLTextAreaElement => host.querySelector('textarea')!;

/** type into the controlled textarea: the whole new value, selection given or at the end */
async function type(host: HTMLElement, value: string, start = value.length, end = start): Promise<void> {
  const box = boxOf(host);
  const valueProp = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
  await act(async () => {
    valueProp.set!.call(box, value);
    box.setSelectionRange(start, end);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    box.setSelectionRange(start, end);
  });
}

async function press(host: HTMLElement, init: KeyboardEventInit): Promise<KeyboardEvent> {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  await act(async () => {
    boxOf(host).dispatchEvent(ev);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return ev;
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  submitted = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  );
  await initI18nForTests();
  stubBridge();
  await loadUiState();
  clearDraft('card-1');
  resetAttachmentDrafts();
  setComposerLists(true);
});

afterEach(async () => {
  while (roots.length) {
    const r = roots.pop()!;
    await act(async () => r.unmount());
  }
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  setComposerLists(true);
});

describe('Enter in the prompt box', () => {
  it('outside a list it still sends, exactly as before', async () => {
    const host = await mount();
    await type(host, 'fix the build');
    const ev = await press(host, { key: 'Enter' });
    expect(ev.defaultPrevented).toBe(true);
    expect(submitted).toEqual(['fix the build']);
  });

  it('inside a list it adds the next item and sends nothing', async () => {
    const host = await mount();
    await type(host, '1. read the logs');
    await press(host, { key: 'Enter' });
    expect(submitted).toEqual([]);
    expect(boxOf(host).value).toBe(`1. read the logs${NL}2. `);
    expect(boxOf(host).selectionStart).toBe(boxOf(host).value.length);
  });

  it('on an empty item it ends the list, and the next Enter sends', async () => {
    const host = await mount();
    await type(host, `- one${NL}- `);
    await press(host, { key: 'Enter' });
    expect(submitted).toEqual([]);
    expect(boxOf(host).value).toBe(`- one${NL}`);
    await press(host, { key: 'Enter' });
    expect(submitted).toEqual(['- one']);
  });

  it('Shift+Enter in a list is a plain new line, as before; Ctrl+Enter sends', async () => {
    const host = await mount();
    await type(host, '- one');
    const shift = await press(host, { key: 'Enter', shiftKey: true });
    expect(shift.defaultPrevented).toBe(false);
    expect(submitted).toEqual([]);
    await press(host, { key: 'Enter', ctrlKey: true });
    expect(submitted).toEqual(['- one']);
  });

  it('a HELD Enter in a list adds nothing and sends nothing (#1237)', async () => {
    const host = await mount();
    await type(host, '- one');
    await press(host, { key: 'Enter', repeat: true });
    expect(submitted).toEqual([]);
    expect(boxOf(host).value).toBe('- one');
  });

  it('confirming an IME candidate in a list does nothing of ours', async () => {
    const host = await mount();
    await type(host, '- one');
    const ev = await press(host, { key: 'Enter', isComposing: true });
    expect(ev.defaultPrevented).toBe(false);
    expect(boxOf(host).value).toBe('- one');
    expect(submitted).toEqual([]);
  });

  it('with the setting OFF, Enter in a list sends, as it always did', async () => {
    setComposerLists(false);
    const host = await mount();
    await type(host, '- one');
    await press(host, { key: 'Enter' });
    expect(submitted).toEqual(['- one']);
  });
});

describe('Tab in the prompt box', () => {
  it('inside a list it nests the item and stays in the box', async () => {
    const host = await mount();
    await type(host, `- one${NL}- two`);
    const ev = await press(host, { key: 'Tab' });
    expect(ev.defaultPrevented).toBe(true);
    expect(boxOf(host).value).toBe(`- one${NL}  - two`);
    const back = await press(host, { key: 'Tab', shiftKey: true });
    expect(back.defaultPrevented).toBe(true);
    expect(boxOf(host).value).toBe(`- one${NL}- two`);
  });

  it('outside a list it is left alone (focus moves, as before)', async () => {
    const host = await mount();
    await type(host, 'plain words');
    const ev = await press(host, { key: 'Tab' });
    expect(ev.defaultPrevented).toBe(false);
    expect(boxOf(host).value).toBe('plain words');
  });
});

describe('Ctrl/Cmd+B and +I', () => {
  it('wrap the selected words, and the words stay selected', async () => {
    const host = await mount();
    await type(host, 'make this loud', 5, 9);
    const ev = await press(host, { key: 'b', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(true);
    expect(boxOf(host).value).toBe('make **this** loud');
    expect([boxOf(host).selectionStart, boxOf(host).selectionEnd]).toEqual([7, 11]);
    await press(host, { key: 'i', metaKey: true });
    expect(boxOf(host).value).toBe('make ***this*** loud');
  });

  it('do nothing with the setting off', async () => {
    setComposerLists(false);
    const host = await mount();
    await type(host, 'make this loud', 5, 9);
    const ev = await press(host, { key: 'b', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(false);
    expect(boxOf(host).value).toBe('make this loud');
  });
});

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
import { loadUiState, uiAll } from '../lib/ui-state';
import { clearDraft } from '../lib/composer-draft';
import { loadMarks, marksKey } from '../lib/composer-marks';
import { changeDraft } from '../lib/draft-port';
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

/** one key's worth of typing at the end of the box, as the browser reports it */
async function typeKeys(host: HTMLElement, words: string): Promise<void> {
  const box = boxOf(host);
  const valueProp = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
  for (const ch of words) {
    await act(async () => {
      valueProp.set!.call(box, box.value + ch);
      box.setSelectionRange(box.value.length, box.value.length);
      box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch }));
    });
  }
}

/** the box after the browser changed it, as it reports that */
async function change(host: HTMLElement, value: string, caret: number, inputType: string): Promise<void> {
  const box = boxOf(host);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, value);
    box.setSelectionRange(caret, caret);
    box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }));
  });
  await act(async () => {
    await Promise.resolve();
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

  it('Ctrl+Enter in a list sends', async () => {
    const host = await mount();
    await type(host, '- one');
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

describe('Shift+Enter in the prompt box (issue 2141)', () => {
  const SHIFT_ENTER = { key: 'Enter', shiftKey: true };

  it('numbers the next line, and sends nothing', async () => {
    const host = await mount();
    await typeKeys(host, '1. first answer');
    const ev = await press(host, SHIFT_ENTER);
    expect(ev.defaultPrevented).toBe(true);
    await typeKeys(host, 'second answer');
    await press(host, SHIFT_ENTER);
    expect(boxOf(host).value).toBe(`1. first answer${NL}2. second answer${NL}3. `);
    expect(boxOf(host).selectionStart).toBe(boxOf(host).value.length);
    expect(submitted).toEqual([]);
  });

  it('counts on from a number the user typed, and takes away one it added', async () => {
    const host = await mount();
    await typeKeys(host, '1');
    await press(host, SHIFT_ENTER);
    expect(boxOf(host).value).toBe(`1${NL}2`);
    await press(host, SHIFT_ENTER);
    expect(boxOf(host).value).toBe(`1${NL}`);
    // typed by hand under another number, it counts on
    await typeKeys(host, '2');
    await press(host, SHIFT_ENTER);
    expect(boxOf(host).value).toBe(`1${NL}2${NL}3`);
  });

  it('erasing the number it added gives the numbers below back', async () => {
    const host = await mount();
    const box = boxOf(host);
    await change(host, `1. q1${NL}2. q2${NL}3. q3`, 5, 'insertFromPaste');
    await press(host, SHIFT_ENTER);
    expect(box.value).toBe(`1. q1${NL}2. ${NL}3. q2${NL}4. q3`);
    await change(host, `1. q1${NL}${NL}3. q2${NL}4. q3`, 6, 'deleteWordBackward');
    expect(box.value).toBe(`1. q1${NL}${NL}2. q2${NL}3. q3`);
    expect(box.selectionStart).toBe(6);
  });

  it('and those it added below go down by one, also after another tab and back (issue 2234)', async () => {
    let host = await mount();
    await typeKeys(host, '1. a');
    for (const word of ['b', 'c', 'd']) {
      await press(host, SHIFT_ENTER);
      await typeKeys(host, word);
    }
    await typeKeys(host, `${NL}7. his`);
    expect(boxOf(host).value).toBe(`1. a${NL}2. b${NL}3. c${NL}4. d${NL}7. his`);
    await act(async () => roots.pop()!.unmount());
    host = await mount();
    await change(host, `1. a${NL}2. b${NL}c${NL}4. d${NL}7. his`, 10, 'deleteWordBackward');
    expect(boxOf(host).value).toBe(`1. a${NL}2. b${NL}c${NL}3. d${NL}7. his`);
    expect(boxOf(host).selectionStart).toBe(10);
  });

  it('and once Ctrl+Z has taken that back, the next Backspace leaves the numbers alone (issue 2234)', async () => {
    const host = await mount();
    await typeKeys(host, '1. a');
    for (const word of ['b', 'c', 'dd']) {
      await press(host, SHIFT_ENTER);
      await typeKeys(host, word);
    }
    await change(host, `1. a${NL}2. b${NL}c${NL}4. dd`, 10, 'deleteWordBackward');
    expect(boxOf(host).value).toBe(`1. a${NL}2. b${NL}c${NL}3. dd`);
    await change(host, `1. a${NL}2. b${NL}c${NL}4. dd`, 10, 'historyUndo');
    await change(host, `1. a${NL}2. b${NL}c${NL}4. d`, 16, 'deleteContentBackward');
    expect(boxOf(host).value).toBe(`1. a${NL}2. b${NL}c${NL}4. d`);
  });

  it('a draft that was put back has nobody known for its numbers: it counts on', async () => {
    const host = await mount();
    await type(host, `1. a${NL}2. `);
    await press(host, SHIFT_ENTER);
    expect(boxOf(host).value).toBe(`1. a${NL}2. ${NL}3. `);
  });

  it('knows its own number again after words there were taken away', async () => {
    const host = await mount();
    await typeKeys(host, '1. a');
    await press(host, SHIFT_ENTER);
    await typeKeys(host, 'x');
    const box = boxOf(host);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, `1. a${NL}2. `);
      box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    });
    await press(host, SHIFT_ENTER);
    expect(box.value).toBe(`1. a${NL}`);
  });

  it.each([
    ['outside a list', 'fix the build', {}],
    ['after a number and words', '3 files are broken', {}],
    ['in a fenced code block', '```' + NL + '1. one', {}],
    ['held down', '1. one', { repeat: true }],
    ['confirming an IME candidate', '1. one', { isComposing: true }],
  ])('%s it is left to the box: a plain new line', async (_name, text, init) => {
    const host = await mount();
    await typeKeys(host, text);
    const ev = await press(host, { ...SHIFT_ENTER, ...init });
    expect(ev.defaultPrevented).toBe(false);
    expect(boxOf(host).value).toBe(text);
    expect(submitted).toEqual([]);
  });

  it('with the setting OFF it is a plain new line everywhere', async () => {
    setComposerLists(false);
    const host = await mount();
    await typeKeys(host, '1. one');
    const ev = await press(host, SHIFT_ENTER);
    expect(ev.defaultPrevented).toBe(false);
    expect(boxOf(host).value).toBe('1. one');
  });

  it.each([
    ['/', '/comp', '/compact '],
    ['@', '1. ask @Tra', '1. ask @TradingApp '],
  ])('while the %s list is open the key is still that list\'s', async (_name, typed, completed) => {
    // jsdom has no layout; the list scrolls its highlighted row into view
    if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => {};
    const bridge = (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard;
    bridge.sessions.slashCommands = () =>
      Promise.resolve([{ name: 'compact', description: 'Compact', source: 'builtin' }]);
    bridge.sessions.summaries = () =>
      Promise.resolve([
        { id: 'live-a', name: 'TradingApp', folder: '/p/t', providerId: 'claude-code', status: 'done', exited: false },
      ]);
    const host = await mount();
    await typeKeys(host, typed);
    await vi.waitFor(() => expect(host.querySelector('[role="option"]')).not.toBeNull());
    await press(host, SHIFT_ENTER);
    expect(boxOf(host).value).toBe(completed);
    expect(submitted).toEqual([]);
  });
});

describe('what the box remembers of a list, when something else changes the draft (issue 2141)', () => {
  const HIS = `1. a${NL}2. b${NL}4. d`;
  const ADDED = `1. a${NL}2. b${NL}3. ${NL}4. d`;

  /** the user's `1. 2. 4.` with a 3 put in by Shift+Enter, the caret behind it */
  async function withAdded(host: HTMLElement): Promise<void> {
    await change(host, HIS, 9, 'insertFromPaste');
    await press(host, { key: 'Enter', shiftKey: true });
    expect(boxOf(host).value).toBe(ADDED);
  }
  async function typeHere(host: HTMLElement, words: string): Promise<void> {
    for (const ch of words) {
      const { value, selectionStart: at } = boxOf(host);
      await change(host, value.slice(0, at) + ch + value.slice(at), at + 1, 'insertText');
    }
  }
  /** Backspace until the caret is at `to` */
  async function backTo(host: HTMLElement, to: number): Promise<void> {
    while (boxOf(host).selectionStart > to) {
      const { value, selectionStart: at } = boxOf(host);
      await change(host, value.slice(0, at - 1) + value.slice(at), at - 1, 'deleteContentBackward');
    }
  }
  /** select the line with the 3 and delete it */
  async function dropThird(host: HTMLElement): Promise<void> {
    const { value } = boxOf(host);
    const at = value.indexOf(`${NL}3. `);
    await change(host, value.slice(0, at) + value.slice(value.indexOf(NL, at + 1)), at, 'deleteContentBackward');
  }

  it('a name picked from the @ list, then taken back with Backspace, leaves the 4 a 4', async () => {
    if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => {};
    const bridge = (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard;
    bridge.sessions.summaries = () =>
      Promise.resolve([
        { id: 'live-a', name: 'TradingApp', folder: '/p/t', providerId: 'claude-code', status: 'done', exited: false },
      ]);
    const host = await mount();
    await withAdded(host);
    await typeHere(host, '@T');
    await vi.waitFor(() => expect(host.querySelector('[role="option"]')).not.toBeNull());
    await press(host, { key: 'Enter' });
    const picked = `1. a${NL}2. b${NL}3. @TradingApp`;
    expect(boxOf(host).value).toBe(`${picked}${NL}4. d`);
    boxOf(host).setSelectionRange(picked.length, picked.length);
    await backTo(host, 9);
    expect(boxOf(host).value).toBe(HIS);
  });

  it('a note put behind the draft from the document panel leaves the 4 a 4', async () => {
    const host = await mount();
    await withAdded(host);
    await act(async () => changeDraft('card-1', (draft) => `${draft}${NL}${NL}About plan.md`));
    await dropThird(host);
    expect(boxOf(host).value).toBe(`${HIS}${NL}${NL}About plan.md`);
  });

  it('so do another tab and back, and a note added while the box was away', async () => {
    let host = await mount();
    await withAdded(host);
    await act(async () => roots.pop()!.unmount());
    changeDraft('card-1', (draft) => `${draft}${NL}${NL}About plan.md`);
    host = await mount();
    expect(boxOf(host).value).toBe(`${ADDED}${NL}${NL}About plan.md`);
    await dropThird(host);
    expect(boxOf(host).value).toBe(`${HIS}${NL}${NL}About plan.md`);
  });

  it('nothing is remembered once the draft is empty: not after a send, nor after deleting it all (issue 2187)', async () => {
    const host = await mount();
    const nothingKept = async (): Promise<void> => {
      expect(boxOf(host).value).toBe('');
      expect(marksKey('card-1') in uiAll()).toBe(false);
      // nor is it back with the plain words typed next
      await typeKeys(host, 'plain words');
      expect(marksKey('card-1') in uiAll()).toBe(false);
      expect(loadMarks('card-1', 'plain words')).toBeNull();
    };
    await change(host, HIS, HIS.length, 'insertFromPaste');
    expect(marksKey('card-1') in uiAll()).toBe(true);
    await press(host, { key: 'Enter', ctrlKey: true });
    expect(submitted).toEqual([HIS]);
    await nothingKept();
    await change(host, '', 0, 'deleteContentBackward');
    await withAdded(host);
    await change(host, '', 0, 'deleteContentBackward');
    await nothingKept();
  });

  it('nor of a draft with nothing but blank space in it (issue 2187)', async () => {
    const host = await mount();
    await withAdded(host);
    await change(host, NL, 0, 'deleteContentBackward');
    expect(boxOf(host).value).toBe(NL);
    expect(marksKey('card-1') in uiAll()).toBe(false);
    expect(loadMarks('card-1', NL)).toBeNull();
  });

  it.each([
    ['short', 'd'],
    ['very long', 'd'.repeat(21_000)],
  ])('Ctrl+Z after a delete in a %s draft brings back what was known: the 4 stays a 4 (issue 2187)', async (_n, d) => {
    const host = await mount();
    await change(host, `1. a${NL}2. b${NL}4. ${d}`, 9, 'insertFromPaste');
    await press(host, { key: 'Enter', shiftKey: true });
    await typeHere(host, 'x');
    const added = `1. a${NL}2. b${NL}3. x${NL}4. ${d}`;
    expect(boxOf(host).value).toBe(added);
    await dropThird(host);
    expect(boxOf(host).value).toBe(`1. a${NL}2. b${NL}4. ${d}`);
    await change(host, added, 14, 'historyUndo');
    await dropThird(host);
    expect(boxOf(host).value).toBe(`1. a${NL}2. b${NL}4. ${d}`);
  });

  it('a list that was in order still closes up after them', async () => {
    let host = await mount();
    await typeKeys(host, '1.');
    for (const word of ['b', 'c', 'd']) {
      await press(host, { key: 'Enter', shiftKey: true });
      await typeKeys(host, word);
    }
    expect(boxOf(host).value).toBe(`1.${NL}2. b${NL}3. c${NL}4. d`);
    await act(async () => roots.pop()!.unmount());
    host = await mount();
    await act(async () => changeDraft('card-1', (draft) => `${draft}${NL}${NL}About plan.md`));
    await dropThird(host);
    expect(boxOf(host).value).toBe(`1.${NL}2. b${NL}3. d${NL}${NL}About plan.md`);
  });
});

describe('the name a screen reader says', () => {
  it('says what both keys do in a list, while the setting is on', async () => {
    const host = await mount();
    expect(boxOf(host).getAttribute('aria-label')).toBe(
      'Message acme-web — Enter to send, Shift+Enter for a new line; in a list, both start the next item'
    );
    await act(async () => setComposerLists(false));
    expect(boxOf(host).getAttribute('aria-label')).toBe(
      'Message acme-web — Enter to send, Shift+Enter for a new line'
    );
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

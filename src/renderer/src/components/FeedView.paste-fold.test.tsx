// @vitest-environment jsdom
// Issue 1661: a long paste folds into a chip in the prompt box, and the CLI
// still receives the prompt word for word.
//
// `lib/paste-fold.test.ts` pins the model. This mounts the real panel and
// drives it through real events, because the defects that matter here are
// wiring: a paste handler that folds but a submit that forgets to expand, a
// draft that keeps the token but not the text, a chip that is never drawn.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { sessionPanels } from '../extensibility/panels';
import { PanelContext } from '../extensibility/contributions';
import { loadUiState } from '../lib/ui-state';
import { clearDraft, MAX_DRAFT_CHARS } from '../lib/composer-draft';
import { resetAttachmentDrafts } from '../lib/composer-attachment-draft';
import { getPasteMarks, PASTE_MARKS_KEY } from '../lib/paste-fold';
import { setPasteFoldLines } from '../lib/paste-fold-pref';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const NL = String.fromCharCode(10);
const CR = String.fromCharCode(13);

let submitted: string[];
/** while set, a send stays out until it resolves */
let gate: Promise<void> | null = null;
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
        return gate ? gate.then(() => true) : Promise.resolve(true);
      },
    },
  };
}

const feedPanel = sessionPanels.find((p) => p.id === 'feed')!;

async function mount(): Promise<{ host: HTMLElement; root: Root }> {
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
  return { host, root };
}

const boxOf = (host: HTMLElement): HTMLTextAreaElement => host.querySelector('textarea')!;
const chips = (host: HTMLElement): string[] =>
  [...host.querySelectorAll('[data-composer-paste]')].map((el) => el.textContent ?? '');

/** `n` numbered lines of a fake log, with Windows line breaks: a real clipboard */
function windowsLog(n: number, tag = 'line'): string {
  return Array.from({ length: n }, (_v, i) => `${tag} ${i + 1}: at Object.<anonymous>`).join(CR + NL);
}

/** Paste plain text at the caret, the way a browser hands it to the handler. */
async function paste(host: HTMLElement, text: string): Promise<Event> {
  const ev = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'clipboardData', {
    value: { files: [], types: ['text/plain'], getData: (t: string) => (t === 'text/plain' ? text : '') },
  });
  await act(async () => {
    boxOf(host).dispatchEvent(ev);
  });
  return ev;
}

/** type into the controlled textarea: the whole new value, caret at its end */
async function type(host: HTMLElement, value: string): Promise<void> {
  const box = boxOf(host);
  const valueProp = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
  await act(async () => {
    valueProp.set!.call(box, value);
    box.setSelectionRange(value.length, value.length);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function send(host: HTMLElement): Promise<void> {
  await act(async () => {
    boxOf(host).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** What an unfolded box would have sent: the paste as a textarea stores it. */
function unfolded(...pieces: string[]): string {
  return pieces.join('').replace(/\r\n?/g, NL).trimEnd();
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  submitted = [];
  gate = null;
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
  setPasteFoldLines(20);
});

afterEach(async () => {
  while (roots.length) {
    const r = roots.pop()!;
    await act(async () => r.unmount());
  }
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  setPasteFoldLines(20);
});

describe('a long paste in the prompt box', () => {
  it('folds into a token in the box and a chip under it', async () => {
    const { host } = await mount();
    const ev = await paste(host, windowsLog(240));
    expect(ev.defaultPrevented).toBe(true);
    expect(boxOf(host).value).toBe('[Pasted text #1 · 240 lines]');
    expect(chips(host)).toHaveLength(1);
    expect(chips(host)[0]).toContain('Pasted text #1 · 240 lines');
  });

  it('a paste under the threshold goes in as the browser pastes it', async () => {
    const { host } = await mount();
    const ev = await paste(host, windowsLog(19));
    expect(ev.defaultPrevented).toBe(false);
    expect(chips(host)).toEqual([]);
  });

  it('"Never fold" in Settings folds nothing', async () => {
    setPasteFoldLines(0);
    const { host } = await mount();
    const ev = await paste(host, windowsLog(2000));
    expect(ev.defaultPrevented).toBe(false);
    expect(chips(host)).toEqual([]);
  });

  it('SENDS THE PROMPT WORD FOR WORD: typed words and two pastes, each in its place', async () => {
    const { host } = await mount();
    const first = windowsLog(240, 'a');
    const second = windowsLog(60, 'b');
    await type(host, `Why does this fail?${NL}`);
    await paste(host, first);
    await type(host, `${boxOf(host).value}${NL}and this one:${NL}`);
    await paste(host, second);
    await type(host, `${boxOf(host).value}${NL}Thanks  ${NL}`);
    expect(boxOf(host).value).toBe(
      `Why does this fail?${NL}[Pasted text #1 · 240 lines]${NL}and this one:${NL}[Pasted text #2 · 60 lines]${NL}Thanks  ${NL}`
    );
    await send(host);
    expect(submitted).toEqual([
      unfolded(`Why does this fail?${NL}`, first, `${NL}and this one:${NL}`, second, `${NL}Thanks  ${NL}`),
    ]);
    // sent: the box, the chips and the saved pastes are gone
    expect(boxOf(host).value).toBe('');
    expect(chips(host)).toEqual([]);
    // and the sent turn can find both pastes again
    expect(getPasteMarks().map((m) => m.lines).sort((x, y) => x - y)).toEqual([60, 240]);
  });

  it('Expand puts the full text back in the box, in the token’s place', async () => {
    const { host } = await mount();
    const text = windowsLog(30);
    await type(host, 'see ');
    await paste(host, text);
    await type(host, `${boxOf(host).value} ok`);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-paste-expand]')!.click());
    expect(boxOf(host).value).toBe(unfolded('see ', text, ' ok'));
    expect(chips(host)).toEqual([]);
    await send(host);
    expect(submitted).toEqual([unfolded('see ', text, ' ok')]);
  });

  it('Remove takes the token and its paste out; what was typed stays', async () => {
    const { host } = await mount();
    await type(host, 'see ');
    await paste(host, windowsLog(30));
    await type(host, `${boxOf(host).value} ok`);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-paste-remove]')!.click());
    expect(boxOf(host).value).toBe('see  ok');
    await send(host);
    expect(submitted).toEqual(['see  ok']);
  });

  it('an edit that cuts into a token takes the whole token', async () => {
    const { host } = await mount();
    await type(host, 'x ');
    await paste(host, windowsLog(30));
    const v = boxOf(host).value;
    await type(host, v.slice(0, -1)); // one character off the token's end
    expect(boxOf(host).value).toBe('x ');
    expect(chips(host)).toEqual([]);
  });

  it('survives a remount (a tab switch, a popout): the token AND its text', async () => {
    const text = windowsLog(50);
    const one = await mount();
    await type(one.host, 'look: ');
    await paste(one.host, text);
    await act(async () => one.root.unmount());
    roots.splice(roots.indexOf(one.root), 1);
    const two = await mount();
    expect(boxOf(two.host).value).toBe('look: [Pasted text #1 · 50 lines]');
    expect(chips(two.host)).toHaveLength(1);
    await send(two.host);
    expect(submitted).toEqual([unfolded('look: ', text)]);
  });

  it('survives a remount even past the draft ceiling, which only a restart loses', async () => {
    const big = Array.from({ length: 3000 }, (_v, i) => `${i}: ${'x'.repeat(60)}`).join(NL);
    expect(big.length).toBeGreaterThan(MAX_DRAFT_CHARS);
    const one = await mount();
    await paste(one.host, big);
    await act(async () => one.root.unmount());
    roots.splice(roots.indexOf(one.root), 1);
    const two = await mount();
    expect(chips(two.host)).toHaveLength(1);
    await send(two.host);
    expect(submitted).toEqual([big]);
  });

  it('copying a selection that holds a token copies the full text', async () => {
    const { host } = await mount();
    const text = windowsLog(30);
    await type(host, 'a ');
    await paste(host, text);
    const box = boxOf(host);
    box.setSelectionRange(0, box.value.length);
    let copied = '';
    const ev = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'clipboardData', {
      value: { setData: (_t: string, v: string) => (copied = v), getData: () => '' },
    });
    await act(async () => {
      box.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(true);
    expect(copied).toBe(unfolded('a ', text));
  });

  it('a paste folded while a send is still out stays, with its text, for the next prompt', async () => {
    const { host } = await mount();
    let open!: () => void;
    gate = new Promise<void>((r) => (open = r));
    await type(host, 'first prompt');
    await send(host);
    expect(submitted).toEqual(['first prompt']);
    // typed into the box while the send is out
    const text = windowsLog(40);
    await type(host, `${boxOf(host).value} and `);
    await paste(host, text);
    await act(async () => {
      open();
      await gate;
      await Promise.resolve();
    });
    expect(boxOf(host).value).toBe(' and [Pasted text #1 · 40 lines]');
    expect(chips(host)).toHaveLength(1);
    gate = null;
    await send(host);
    expect(submitted[1]).toBe(unfolded(' and ', text));
  });

  it('records only fingerprints for the sent turn, never the text itself', async () => {
    const { host } = await mount();
    await paste(host, windowsLog(30));
    await send(host);
    const stored = JSON.stringify(getPasteMarks());
    expect(stored).not.toContain('line 30');
    expect(PASTE_MARKS_KEY).toBe('pasteFoldMarks');
  });
});

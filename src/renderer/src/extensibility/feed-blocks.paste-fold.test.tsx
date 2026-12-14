// @vitest-environment jsdom
// Issue 1661: the sent turn shows a long paste folded the way the prompt box
// folded it, `[Pasted text · 240 lines]` among the typed words, with the full
// text one click away.
//
// The conversation only has the FULL text, so these blocks carry no token at
// all: the paste is found by the fingerprint the prompt box recorded at the
// send (`recordPastes`). That is exactly the situation after a window reload
// and after a conversation is resumed from its transcript.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { createRendererRegistry } from '../bootstrap';
import { renderFeedBlock } from './feed-render';
import type { FeedBlockDto } from '../lib/feed';
import { PASTE_MARKS_KEY, recordPastes } from '../lib/paste-fold';
import { setPasteFoldLines } from '../lib/paste-fold-pref';
import { uiDelete } from '../lib/ui-state';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const registry = createRendererRegistry();
const NL = String.fromCharCode(10);

function log(n: number, tag = 'line'): string {
  return Array.from({ length: n }, (_v, i) => `${tag} ${i + 1}: something happened`).join(NL);
}

const roots: Root[] = [];

function draw(text: string): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  const b: FeedBlockDto = { seq: 1, kind: 'user', sidechain: false, text };
  act(() => {
    root.render(renderFeedBlock(registry, b));
  });
  return host;
}

const prompt = (host: HTMLElement): HTMLElement => host.querySelector<HTMLElement>('.feed-prompt')!;
const chips = (host: HTMLElement): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-pasted-chip]')];
const opened = (host: HTMLElement): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-pasted-text]')];

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  uiDelete([PASTE_MARKS_KEY]);
  setPasteFoldLines(20);
});

afterEach(() => {
  // unmounted first: the setting and the fingerprints notify every pill still mounted
  while (roots.length) {
    const r = roots.pop()!;
    act(() => r.unmount());
  }
  uiDelete([PASTE_MARKS_KEY]);
  setPasteFoldLines(20);
});

describe('a sent prompt with a folded paste', () => {
  it('shows the typed words and a chip in the paste’s place; one click opens the full text', () => {
    const paste = log(240);
    recordPastes([paste]);
    const host = draw(`Why does this fail?${NL}${paste}${NL}Thanks`);
    // the typed words stay in view: no #717 fold on top of the chip
    expect(host.querySelector('[data-prompt-hint]')).toBeNull();
    expect(prompt(host).textContent).toBe(`Why does this fail?${NL}[Pasted text · 240 lines]${NL}Thanks`);
    expect(chips(host)).toHaveLength(1);
    const button = chips(host)[0].closest('button')!;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    act(() => button.click());
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(opened(host)).toHaveLength(1);
    expect(opened(host)[0].textContent).toBe(paste);
    // the opened text is for reading: a click in it must not fold anything
    expect(opened(host)[0].hasAttribute('data-no-toggle')).toBe(true);
    act(() => button.click());
    expect(opened(host)).toHaveLength(0);
  });

  it('folds several pastes, each in its place', () => {
    const a = log(30, 'a');
    const b = log(50, 'b');
    recordPastes([a, b]);
    const host = draw(`compare${NL}${a}${NL}with${NL}${b}`);
    expect(chips(host).map((c) => c.textContent)).toEqual([
      '[Pasted text · 30 lines]',
      '[Pasted text · 50 lines]',
    ]);
  });

  it('a prompt with no recorded paste renders exactly as before', () => {
    const host = draw(`Why?${NL}${log(240)}`);
    expect(chips(host)).toHaveLength(0);
    expect(host.querySelector('[data-prompt-hint]')).not.toBeNull(); // the #717 fold
  });

  it('"Never fold" shows the conversation unfolded too', () => {
    const paste = log(240);
    recordPastes([paste]);
    setPasteFoldLines(0);
    const host = draw(`Why?${NL}${paste}`);
    expect(chips(host)).toHaveLength(0);
  });

  it('long typed words around a paste still fold to their first line (#717)', () => {
    const paste = log(30);
    recordPastes([paste]);
    const typed = 'Please read this carefully. '.repeat(20);
    const host = draw(`${typed}${NL}${paste}`);
    const fold = host.querySelector<HTMLElement>('[data-prompt-hint]')!.closest('button')!;
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    act(() => fold.click());
    expect(chips(host)).toHaveLength(1);
  });
});

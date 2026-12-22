// @vitest-environment jsdom
// The file finder as the user meets it (issue 2093). What matches and in what
// order is `lib/quick-open-match.test.ts`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import type { FileListResult } from '../../../shared/ipc/fs';
import { setDocumentOpener } from '../lib/document-open';
import {
  resetDocumentLines,
  subscribeDocumentLine,
  takeDocumentFocus,
  takeDocumentLine,
} from '../lib/document-reveal';
import { resetFileLists } from '../lib/file-lists';
import { closeQuickOpen, openingFrom, openQuickOpen, quickOpenTarget } from '../lib/quick-open';
import { noteOpenedFile, resetRecentFiles } from '../lib/recent-files';
import { QuickOpen } from './QuickOpen';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const FILES = ['src/PayoutHandler.cs', 'src/PaymentHandler.cs', 'README.md'];
const listed = (over: Partial<Extract<FileListResult, { ok: true }>> = {}): FileListResult => ({
  ok: true,
  root: 'C:\\repo',
  files: FILES,
  cut: null,
  cap: 50_000,
  ...over,
});

let root: Root;
let host: HTMLElement;
let answer: (r: FileListResult) => void;
const listFiles = vi.fn(() => new Promise<FileListResult>((resolve) => (answer = resolve)));
const opened: unknown[][] = [];

const q = (id: string): HTMLElement | null => document.body.querySelector(`[data-testid="${id}"]`);
const rows = (): string[] =>
  [...document.body.querySelectorAll<HTMLElement>('[data-testid="quick-open-row"]')].map((r) => r.dataset.path!);
const chosen = (): string | undefined =>
  document.body.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')?.dataset.path;
const box = (): HTMLInputElement => q('quick-open-input') as HTMLInputElement;
const type = (text: string): Promise<void> =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), text);
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });
const press = (key: string, more: KeyboardEventInit = {}): Promise<void> =>
  act(async () => {
    box().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));
  });
const show = (): Promise<void> =>
  act(async () => openQuickOpen({ folder: 'C:\\repo', cardId: 'card-1', title: 'Shop' }));
const answers = (r: FileListResult): Promise<void> => act(async () => answer(r));

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = (): void => {};
  document.body.innerHTML = '<button id="before">before</button>';
  opened.length = 0;
  listFiles.mockClear();
  resetFileLists();
  resetRecentFiles();
  resetDocumentLines();
  (window as unknown as { switchboard: unknown }).switchboard = { platform: 'win32', files: { listFiles } };
  setDocumentOpener((...args) => void opened.push(args));
  await initI18nForTests();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<QuickOpen platform="other" />));
});
afterEach(async () => {
  await act(async () => closeQuickOpen());
  await act(async () => root.unmount());
  setDocumentOpener(null);
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

describe('Go to file', () => {
  it('types, chooses and opens, in the colour of the session it was asked about', async () => {
    await show();
    expect(document.activeElement).toBe(box());
    expect(box().placeholder).toBe('Go to a file in Shop…');
    expect(q('quick-open-status')?.textContent).toBe('Reading the folder…');
    await answers(listed());
    expect(q('quick-open-status')?.textContent).toBe('3 files');
    await type('hand');
    expect(rows()).toEqual(['src/PayoutHandler.cs', 'src/PaymentHandler.cs'].sort((a, b) => a.length - b.length));
    expect(chosen()).toBe(rows()[0]);
    await press('ArrowDown');
    expect(chosen()).toBe(rows()[1]);
    await press('ArrowDown'); // round to the top again
    expect(chosen()).toBe(rows()[0]);
    await type('payout');
    await press('Enter');
    expect(opened).toEqual([['C:\\repo\\src\\PayoutHandler.cs', 'card-1']]);
    expect(quickOpenTarget()).toBeNull();
  });

  it('Ctrl+Enter opens to the side, and :20 asks for the line', async () => {
    await show();
    await answers(listed());
    await type('payout:20:3');
    await press('Enter', { ctrlKey: true });
    expect(opened).toEqual([['C:\\repo\\src\\PayoutHandler.cs', 'card-1', true]]);
    expect(takeDocumentLine('C:\\repo\\src\\PayoutHandler.cs')).toEqual({ line: 20, column: 3 });
  });

  it.each([
    ['Escape', {}],
    ['p', { ctrlKey: true }],
  ])('%s closes it and hands the keyboard back', async (key, more) => {
    await act(async () => closeQuickOpen());
    const before = document.getElementById('before')!;
    before.focus();
    await show();
    await press(key, more);
    expect(q('quick-open')).toBeNull();
    await act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    expect(document.activeElement).toBe(before);
    expect(opened).toEqual([]);
  });

  it('is off the page when a file already open is offered the keyboard', async () => {
    await show();
    await answers(listed());
    await type('payout');
    const took: boolean[] = [];
    // what the viewer of an open file does when it is told
    const off = subscribeDocumentLine(() => {
      took.push(takeDocumentFocus('C:/repo/src/PayoutHandler.cs', document.activeElement === document.body));
    });
    await press('Enter');
    off();
    expect(took).toEqual([true]);
  });

  it('opened from the palette, Esc goes back to where the palette was opened from', async () => {
    const before = document.getElementById('before')!;
    await act(async () =>
      openingFrom(before, () => openQuickOpen({ folder: 'C:\\repo', cardId: 'card-1', title: 'Shop' }))
    );
    await press('Escape');
    await act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    expect(document.activeElement).toBe(before);
  });

  it('a read that ran out of time does not replace a longer list', async () => {
    await show();
    await answers(listed());
    await act(async () => closeQuickOpen());
    await show();
    await answers(listed({ files: ['README.md'], cut: 'time' }));
    expect(rows()).toHaveLength(3);
    expect(q('quick-open-status')?.textContent).toContain('the list from last time');
  });

  it('shows the last list at once, reads again, and keeps the choice when the new one lands', async () => {
    await show();
    await answers(listed());
    await act(async () => closeQuickOpen());
    await show();
    expect(rows()).toHaveLength(3);
    expect(listFiles).toHaveBeenCalledTimes(2);
    await press('ArrowDown');
    const was = chosen();
    await answers(listed({ files: ['A-NEW-ONE.md', ...FILES] }));
    expect(rows()).toHaveLength(4);
    expect(chosen()).toBe(was);
  });

  it('puts what was opened lately first, and says so', async () => {
    noteOpenedFile('C:\\repo\\src\\PaymentHandler.cs');
    await show();
    await answers(listed());
    expect(rows()[0]).toBe('src/PaymentHandler.cs');
    expect(document.body.querySelector('[data-testid="quick-open-row"]')?.textContent).toContain('recently opened');
  });

  it("a row wears its file's type symbol, hidden from a screen reader", async () => {
    await show();
    await answers(listed({ files: ['src/PaymentHandler.cs', 'data.json'] }));
    const marks = [...document.body.querySelectorAll<HTMLElement>('[data-testid="quick-open-row"] [data-file-symbol]')];
    expect(marks.map((m) => m.textContent).sort()).toEqual(['C#', '{}']);
    for (const m of marks) expect(m.getAttribute('aria-hidden')).toBe('true');
  });

  it('says when the list is short, when it is old, and when there is none', async () => {
    await show();
    await answers(listed({ cut: 'count' }));
    expect(q('quick-open-status')?.textContent).toContain('more than the 3 files listed here');
    await act(async () => closeQuickOpen());
    await show();
    await answers({ ok: false, reason: 'unreadable' });
    expect(q('quick-open-status')?.textContent).toContain('the list from last time');
    expect(rows()).toHaveLength(3);

    await act(async () => closeQuickOpen());
    resetFileLists();
    await show();
    await answers({ ok: false, reason: 'out-of-scope' });
    expect(q('quick-open-status')?.textContent).toBe('This folder could not be read.');
    await press('Enter'); // nothing to open, and nothing breaks
    expect(opened).toEqual([]);
    expect(q('quick-open')).not.toBeNull();
  });

  it('says when nothing matches', async () => {
    await show();
    await answers(listed());
    await type('zzz');
    expect(q('quick-open-empty')?.textContent).toBe('No file matches');
  });
});

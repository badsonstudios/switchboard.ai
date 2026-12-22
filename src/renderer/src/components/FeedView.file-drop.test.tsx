// @vitest-environment jsdom
// Files from the Explorer in a prompt (E43 step 8, the file half of issue 1519):
// dropped on it, or sent from the tree's menu.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { sessionPanels } from '../extensibility/panels';
import type { PanelContext } from '../extensibility/contributions';
import { resetAttachmentDrafts } from '../lib/composer-attachment-draft';
import { askFilesIntoPrompt, encodeFiles, FILE_DND_TYPE, resetFilesForPrompt } from '../lib/file-drag';
import type { TreeItem } from '../lib/tree-selection';
import { loadUiState } from '../lib/ui-state';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const f = (path: string, kind: TreeItem['kind'] = 'file'): TreeItem => ({ path, name: path.split('/').pop()!, kind });
let root: Root;
let host: HTMLElement;
const submitPrompt = vi.fn(async () => true);
const readAttachment = vi.fn();

const box = (): HTMLTextAreaElement => host.querySelector('textarea')!;
const chips = (): string[] =>
  [...host.querySelectorAll('[data-composer-attachment]')].map((c) => c.getAttribute('data-composer-attachment')!);
const notice = (): string => host.querySelector('[data-composer-attach-notice]')?.textContent ?? '';
const settle = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

async function drop(items: readonly TreeItem[], shiftKey = false): Promise<Event> {
  const raw = encodeFiles(items);
  const dataTransfer = { types: [FILE_DND_TYPE], files: [], items: [], getData: (k: string) => (k === FILE_DND_TYPE ? raw : '') };
  const zone = host.querySelector('[data-composer-dropzone]')!;
  let last!: Event;
  for (const type of ['dragenter', 'dragover', 'drop']) {
    last = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(last, 'dataTransfer', { value: dataTransfer });
    Object.defineProperty(last, 'shiftKey', { value: shiftKey });
    await act(async () => void zone.dispatchEvent(last));
    if (type === 'dragover') {
      expect(last.defaultPrevented).toBe(true);
      expect(host.querySelector('[data-composer-drop-hint]')?.textContent).toContain('Hold Shift');
    }
  }
  await settle();
  return last;
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  submitPrompt.mockClear();
  readAttachment.mockReset();
  readAttachment.mockImplementation(async (path: string) => ({ ok: true, name: f(path).name, bytes: new TextEncoder().encode('hello') }));
  (window as unknown as { switchboard: unknown }).switchboard = {
    transcripts: { blocks: async () => [], onBlock: () => () => {}, onReset: () => () => {} },
    pty: { input: () => {} },
    workspace: { getUi: async () => ({}), setUi: () => {} },
    sessions: { slashCommands: async () => [], submitPrompt },
    files: { readAttachment },
  };
  resetAttachmentDrafts();
  await loadUiState();
  await initI18nForTests();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const ctx: PanelContext = {
    sessionId: 'live-1', cardId: 'card-1', title: 'acme', visible: true, dockEpoch: 0, theme: 'nordic',
    colorScheme: 'dark', changed: 0, transport: 'stream', controlsLock: null, setView: () => {},
  };
  await act(async () => root.render(sessionPanels.find((p) => p.id === 'feed')!.render(ctx)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  resetFilesForPrompt();
  vi.unstubAllGlobals();
});

describe('a file from the Explorer in the prompt', () => {
  it('becomes an attachment, and nothing is sent', async () => {
    const outer = vi.fn();
    window.addEventListener('drop', outer);
    const ev = await drop([f('/p/notes.md')]);
    window.removeEventListener('drop', outer);
    expect(ev.defaultPrevented).toBe(true);
    // or the window would open it as well (App's own drop)
    expect(outer).not.toHaveBeenCalled();
    expect(chips()).toEqual(['notes.md']);
    expect(notice()).toBe('');
    expect(box().value).toBe('');
    expect(submitPrompt).not.toHaveBeenCalled();
  });

  it('with Shift, and for a folder, it is the path, in quotes', async () => {
    await drop([f('/p/a b.md')], true);
    expect(box().value).toBe('"/p/a b.md" ');
    await drop([f('/p/src', 'dir')]);
    expect(box().value).toContain('"/p/src"');
    expect(chips()).toEqual([]);
    expect(readAttachment).not.toHaveBeenCalled();
    expect(submitPrompt).not.toHaveBeenCalled();
  });

  it('one that cannot be attached goes in as its path, and that is said', async () => {
    await drop([f('/p/app.exe'), f('/p/notes.md')]);
    expect(chips()).toEqual(['notes.md']);
    expect(box().value).toBe('"/p/app.exe" ');
    expect(notice()).toContain('“app.exe” can\'t be attached');
    readAttachment.mockResolvedValueOnce({ ok: false, reason: 'too-large' });
    await drop([f('/p/big.log')]);
    expect(box().value).toContain('"/p/big.log"');
  });

  it('one that is gone says so, and the others are attached', async () => {
    readAttachment.mockResolvedValueOnce({ ok: false, reason: 'not-found' });
    await drop([f('/p/notes.md')]);
    expect([chips(), box().value]).toEqual([[], '']);
    expect(notice()).toContain("notes.md isn't there any more");
    readAttachment.mockResolvedValueOnce({ ok: false, reason: 'not-found' });
    await drop([f('/p/notes.md'), f('/p/b.md')]);
    expect(chips()).toEqual(['b.md']);
    expect(notice()).toContain("notes.md isn't there any more, so it wasn't added");
  });

  it.each([
    ['locked', 'a.csv', { ok: false, reason: 'unreadable' }],
    ['empty', 'a.md', { ok: true, name: 'a.md', bytes: new Uint8Array() }],
    ['a picture that is too large to send', 'a.png', { ok: true, name: 'a.png', bytes: new Uint8Array(4_300_000) }],
  ])('one that is %s goes in as its path', async (_why, name, answer) => {
    readAttachment.mockResolvedValueOnce(answer);
    await drop([f(`/p/${name}`)]);
    expect([chips(), box().value]).toEqual([[], `"/p/${name}" `]);
    expect(notice()).toContain("can't be attached, so its path is in your prompt");
  });

  it('what is selected in the box stays: the path goes after it', async () => {
    await drop([f('/p/one.md')], true);
    box().setSelectionRange(0, box().value.length);
    await drop([f('/p/two.md')], true);
    expect(box().value).toBe('"/p/one.md" "/p/two.md" ');
  });

  it('more than fit: no more are read than it takes to say so', async () => {
    await drop(Array.from({ length: 500 }, (_, i) => f(`/p/${i}.md`)));
    expect(readAttachment.mock.calls.length).toBeLessThan(50);
    expect(notice()).toContain('up to');
  });

  it('sent from the menu it is the same, for this card only', async () => {
    await act(async () => askFilesIntoPrompt('card-2', [f('/p/notes.md')]));
    await settle();
    expect(chips()).toEqual([]);
    await act(async () => askFilesIntoPrompt('card-1', [f('/p/notes.md')]));
    await settle();
    expect(chips()).toEqual(['notes.md']);
    expect(document.activeElement).toBe(box());
    expect(submitPrompt).not.toHaveBeenCalled();
  });
});

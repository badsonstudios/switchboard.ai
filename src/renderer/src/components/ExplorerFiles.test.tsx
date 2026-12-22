// @vitest-environment jsdom
// Making, renaming and deleting in the tree, as the user meets it (E43 step 8).
// Main is stood in for: what it refuses is `main/fs/file-ops.test.ts`'s.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { FileCreateRequest, FileRenameRequest, FileTrashRequest } from '../../../shared/ipc/file-ops';
import type { DirEntry } from '../../../shared/ipc/fs';
import { initI18nForTests } from '../i18n/test-i18n';
import { openBuffer, resetBuffers } from '../lib/edit-buffer';
import { FakeModel } from '../lib/edit-buffer.fake';
import { announceFileChange } from '../lib/file-changes';
import { resetExplorerMemory } from '../lib/explorer-memory';
import { FILE_DND_TYPE, resetFilesForPrompt, takeFilesForPrompt } from '../lib/file-drag';
import { resetGitStatusStore } from '../lib/git-status-store';
import { ExplorerFiles, type ExplorerFilesHandle } from './ExplorerFiles';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const e = (path: string, kind: DirEntry['kind'] = 'file'): DirEntry => ({ path, name: path.split('/').pop()!, kind });
const FILES: Record<string, DirEntry[]> = {
  '/p': [e('/p/src', 'dir'), e('/p/a.txt'), e('/p/b.txt'), e('/p/link', 'link'), e('/p/z.txt')],
  '/p/src': [e('/p/src/x.ts')],
};

let root: Root;
let opened: string[];
const handle: { current: ExplorerFilesHandle | null } = { current: null };
const listDir = vi.fn(async (r: string, dir?: string) => ({ ok: true, path: dir ?? r, entries: FILES[dir ?? r] ?? [], truncated: false, cap: 500 }));
const create = vi.fn();
const rename = vi.fn();
const trash = vi.fn();
const writeText = vi.fn(async () => undefined);

const q = (id: string): HTMLElement | null => document.querySelector(`[data-testid="${id}"]`);
const rows = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-path]')].map((r) => r.dataset.path!);
const row = (path: string): HTMLElement => document.querySelector<HTMLElement>(`[data-path="${path}"]`)!;
const chosen = (): string[] => rows().filter((p) => row(p).getAttribute('aria-selected') === 'true');
const active = (): string | undefined => (document.activeElement as HTMLElement | null)?.dataset.path;
const field = (): HTMLInputElement | null => q('file-tree-name') as HTMLInputElement | null;
const problem = (): string | undefined => q('file-tree-name-problem')?.textContent ?? undefined;
const item = (id: string): HTMLElement | null => document.querySelector(`[data-group-menu-item="${id}"]`);

const click = (el: Element | null, init: MouseEventInit = {}): Promise<void> =>
  act(async () => void el!.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init })));
const key = (el: Element | null, k: string, init: KeyboardEventInit = {}): Promise<void> =>
  act(async () => void el!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })));
const menuOn = (el: Element | null): Promise<void> =>
  act(async () => void el!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })));
const typeName = (name: string): Promise<void> =>
  act(async () => {
    const el = field()!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, name);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = async (name: string): Promise<void> => {
  await typeName(name);
  await key(field(), 'Enter');
};

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '<div id="host"></div><input id="elsewhere">';
  opened = [];
  for (const f of [create, rename, trash, writeText, listDir]) f.mockClear();
  create.mockImplementation(async (r: FileCreateRequest) => ({ ok: true, path: `${r.dir}/${r.name}` }));
  rename.mockImplementation(async (r: FileRenameRequest) => ({ ok: true, from: r.path, path: r.path.replace(/[^/]+$/, r.name) }));
  trash.mockImplementation(async (r: FileTrashRequest) => ({ ok: true, results: r.paths.map((path) => ({ path, ok: true, real: path })) }));
  (window as unknown as { switchboard: unknown }).switchboard = { platform: 'win32', files: { listDir, create, rename, trash, reveal: vi.fn() } };
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  resetExplorerMemory();
  resetGitStatusStore();
  await initI18nForTests();
  root = createRoot(document.getElementById('host')!);
  await act(async () =>
    root.render(<ExplorerFiles folder="/p" cardId="card" refreshSignal={0} onOpenFile={(p) => opened.push(p)} handle={handle} />)
  );
  listDir.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  resetBuffers();
  resetFilesForPrompt();
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

describe('something new', () => {
  it('a file: the name is typed in the tree, it shows up without a listing, and opens', async () => {
    await act(async () => handle.current!.startNew('file'));
    expect(document.activeElement).toBe(field());
    expect(field()?.getAttribute('aria-label')).toBe('Name of the new file');
    await submit('m.txt');
    expect(create).toHaveBeenCalledWith({ root: '/p', dir: '/p', name: 'm.txt', kind: 'file' });
    expect(rows()).toEqual(['/p/src', '/p/a.txt', '/p/b.txt', '/p/link', '/p/m.txt', '/p/z.txt']);
    expect(field()).toBeNull();
    expect(listDir).not.toHaveBeenCalled();
    expect(opened).toEqual(['/p/m.txt']);
    expect(active()).toBe('/p/m.txt');
  });

  it('goes in the folder that is selected, which opens for it', async () => {
    await click(row('/p/src'));
    await click(row('/p/src')); // closed again, still selected
    await act(async () => handle.current!.startNew('dir'));
    expect(rows()).toContain('/p/src/x.ts');
    await submit('deep');
    expect(create).toHaveBeenCalledWith({ root: '/p', dir: '/p/src', name: 'deep', kind: 'dir' });
    expect(rows().slice(0, 3)).toEqual(['/p/src', '/p/src/deep', '/p/src/x.ts']);
    expect(opened).toEqual([]);
  });

  it('and beside a file that is', async () => {
    await click(row('/p/src'));
    await click(row('/p/src/x.ts'));
    await act(async () => handle.current!.startNew('file'));
    await submit('y.ts');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ dir: '/p/src' }));
  });

  it.each([
    ['', 'Type a name'],
    ['a/b', 'slash'],
    ['a:b', 'Windows'],
    ['nul.txt', 'keeps'],
    ['a.', 'ends in a dot'],
  ])('“%s” is refused under the field, which stays open, and main is not asked', async (name, said) => {
    await act(async () => handle.current!.startNew('file'));
    await submit(name);
    expect(problem()).toContain(said);
    expect(field()?.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(field()!.getAttribute('aria-describedby')!)?.textContent).toBe(problem());
    expect(create).not.toHaveBeenCalled();
    await typeName('fine');
    expect(problem()).toBeUndefined();
  });

  it('a name in use: main’s no is shown the same way, and another name goes through', async () => {
    create.mockResolvedValueOnce({ ok: false, reason: 'exists' });
    await act(async () => handle.current!.startNew('file'));
    await submit('a.txt');
    expect(problem()).toContain('“a.txt” is already used');
    expect(document.activeElement).toBe(field());
    await submit('c.txt');
    expect(field()).toBeNull();
    expect(rows()).toContain('/p/c.txt');
  });

  it('Escape and going elsewhere both give up; the window losing the keyboard does not', async () => {
    await act(async () => handle.current!.startNew('file'));
    await typeName('x');
    await key(field(), 'Escape');
    expect(field()).toBeNull();
    await act(async () => handle.current!.startNew('file'));
    await act(async () => void field()!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect(field()).not.toBeNull();
    await act(async () => document.getElementById('elsewhere')!.focus());
    expect(field()).toBeNull();
    expect(document.activeElement?.id).toBe('elsewhere');
    expect(create).not.toHaveBeenCalled();
  });

  it('a no that comes when the user is elsewhere is shown, and does not take the keyboard', async () => {
    let answer: (v: unknown) => void = () => undefined;
    rename.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    await key(row('/p/a.txt'), 'F2');
    await submit('c.txt');
    await act(async () => document.getElementById('elsewhere')!.focus());
    // and another name is not asked for until this one is answered
    await key(row('/p/b.txt'), 'F2');
    expect(field()?.value).toBe('c.txt');
    await act(async () => answer({ ok: false, reason: 'busy' }));
    expect(problem()).toContain('open in another program');
    expect(document.activeElement?.id).toBe('elsewhere');
    // the next one starts clean
    await key(row('/p/b.txt'), 'F2');
    expect([field()?.value, problem()]).toEqual(['b.txt', undefined]);
    await key(field(), 'Escape');
    expect(rename).toHaveBeenCalledTimes(1);
  });

  it('a yes that comes when the user is on another row leaves the keyboard there', async () => {
    for (const [start, ask] of [
      [() => key(row('/p/a.txt'), 'F2'), rename],
      [() => act(async () => handle.current!.startNew('file')), create],
    ] as const) {
      let answer: (v: unknown) => void = () => undefined;
      ask.mockImplementationOnce(() => new Promise((r) => (answer = r)));
      await start();
      await submit('late.txt');
      await act(async () => row('/p/z.txt').focus());
      await click(row('/p/z.txt'));
      await act(async () => answer({ ok: true, from: '/p/a.txt', path: '/p/late.txt' }));
      expect(field()).toBeNull();
      expect(rows()).toContain('/p/late.txt');
      expect(active()).toBe('/p/z.txt');
      expect(chosen()).toEqual(['/p/z.txt']);
      await act(async () => announceFileChange({ type: 'gone', paths: ['/p/late.txt'] }));
      await act(async () => announceFileChange({ type: 'made', dir: '/p', path: '/p/a.txt', kind: 'file' }));
    }
  });

  it('Escape puts the keyboard back in the tree when nothing was selected', async () => {
    await act(async () => handle.current!.startNew('file'));
    await key(field(), 'Escape');
    expect(active()).toBe('/p/src');
  });

  it('a closed folder that turns out to be gone does not swallow the field', async () => {
    await act(async () => row('/p/src').focus());
    await key(row('/p/src'), ' ', { ctrlKey: true }); // selected, never opened
    listDir.mockImplementationOnce(async () => ({ ok: false, reason: 'not-found' }) as never);
    await act(async () => handle.current!.startNew('file'));
    expect(document.activeElement).toBe(field());
    await submit('n.txt');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ dir: '/p' }));
  });

  it('goes in the session’s folder when the selected one is not to be seen any more', async () => {
    await click(row('/p/src'));
    await click(row('/p/src/x.ts'));
    const { [`/p/src`]: src, '/p': top } = FILES;
    FILES['/p'] = top.filter((f) => f.path !== '/p/src');
    try {
      await act(async () =>
        root.render(<ExplorerFiles folder="/p" cardId="card" refreshSignal={1} onOpenFile={(p) => opened.push(p)} handle={handle} />)
      );
      expect(rows()).not.toContain('/p/src');
      await act(async () => handle.current!.startNew('file'));
      expect(field()).not.toBeNull();
      await submit('n.txt');
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ dir: '/p' }));
    } finally {
      Object.assign(FILES, { '/p': top, '/p/src': src });
    }
  });

  it('Enter twice asks once', async () => {
    let answer: (v: unknown) => void = () => undefined;
    create.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    await act(async () => handle.current!.startNew('file'));
    await submit('m.txt');
    await key(field(), 'Enter');
    await key(field(), 'Escape');
    expect(create).toHaveBeenCalledTimes(1);
    expect(field()).not.toBeNull();
    await act(async () => answer({ ok: true, path: '/p/m.txt' }));
    expect(field()).toBeNull();
  });
});

describe('renaming', () => {
  it('F2: the name without its extension is selected, and the row keeps the keyboard', async () => {
    await act(async () => row('/p/a.txt').focus());
    await key(row('/p/a.txt'), 'F2');
    expect([field()?.value, field()?.selectionStart, field()?.selectionEnd]).toEqual(['a.txt', 0, 1]);
    await submit('y.txt');
    expect(rename).toHaveBeenCalledWith({ root: '/p', path: '/p/a.txt', name: 'y.txt' });
    expect(rows()).toEqual(['/p/src', '/p/b.txt', '/p/link', '/p/y.txt', '/p/z.txt']);
    expect(active()).toBe('/p/y.txt');
    expect(listDir).not.toHaveBeenCalled();
  });

  it('the same name again asks nothing; Escape goes back to the row', async () => {
    await key(row('/p/a.txt'), 'F2');
    await key(field(), 'Enter');
    expect(field()).toBeNull();
    await key(row('/p/a.txt'), 'F2');
    await typeName('other');
    await key(field(), 'Escape');
    expect(rename).not.toHaveBeenCalled();
    expect(active()).toBe('/p/a.txt');
  });

  it('a session writing it: that is said, by name', async () => {
    rename.mockResolvedValueOnce({ ok: false, reason: 'session-writing', by: ['Fix the login'] });
    await key(row('/p/a.txt'), 'F2');
    await submit('c.txt');
    expect(problem()).toContain('Fix the login is writing here');
  });

  it('keys typed in the field do nothing to the tree', async () => {
    await key(row('/p/a.txt'), 'F2');
    for (const k of ['Delete', 'F2', 'ArrowDown', ' ']) await key(field(), k);
    await menuOn(field());
    expect(q('file-tree-menu')).toBeNull();
    expect(field()).not.toBeNull();
    expect(q('delete-files-dialog')).toBeNull();
  });
});

describe('deleting', () => {
  const text = (): string => q('delete-files-dialog')?.textContent ?? '';

  it('asks first, by name; then the row is gone and the next one has the keyboard', async () => {
    await act(async () => row('/p/a.txt').focus());
    await key(row('/p/a.txt'), 'Delete');
    expect(text()).toContain('Delete a.txt?');
    expect(text()).toContain('Recycle Bin');
    expect(trash).not.toHaveBeenCalled();
    await click(q('delete-files-go'));
    expect(trash).toHaveBeenCalledWith({ root: '/p', paths: ['/p/a.txt'] });
    expect(q('delete-files-dialog')).toBeNull();
    expect(rows()).toEqual(['/p/src', '/p/b.txt', '/p/link', '/p/z.txt']);
    expect(active()).toBe('/p/b.txt');
    expect(listDir).not.toHaveBeenCalled();
  });

  it('several at once: how many, that a folder takes its contents, and that a link leaves its target', async () => {
    await click(row('/p/src'));
    await click(row('/p/link'), { ctrlKey: true });
    await click(row('/p/z.txt'), { ctrlKey: true });
    await key(row('/p/z.txt'), 'Delete');
    expect(text()).toContain('Delete 3 items?');
    expect(text()).toContain('A folder goes with everything in it');
    expect(text()).toContain('What it points to stays');
    await key(q('delete-files-dialog'), 'Escape');
    expect(q('delete-files-dialog')).toBeNull();
    expect(trash).not.toHaveBeenCalled();
  });

  it('says which has unsaved text, also inside a folder', async () => {
    openBuffer('doc-1', { path: '/p/src/x.ts', root: '/p', version: { mtimeMs: 1, size: 1, hash: 'h' }, text: 'x', encoding: 'utf-8', bom: false })
      .modelFrom((s) => new FakeModel(s))
      .edit(1, 1, 1, 1, 'new');
    await key(row('/p/src'), 'Delete');
    expect(q('delete-files-unsaved')?.textContent).toContain('x.ts');
    await key(q('delete-files-dialog'), 'Escape');
    await key(row('/p/a.txt'), 'Delete');
    expect(q('delete-files-unsaved')).toBeNull();
  });

  it('what would not go stays, in the tree and in the question, with the reason', async () => {
    trash.mockImplementationOnce(async (r: FileTrashRequest) => ({
      ok: true,
      results: r.paths.map((path) => (path === '/p/b.txt' ? { path, ok: false, reason: 'no-bin' } : { path, ok: true, real: path })),
    }));
    await click(row('/p/a.txt'));
    await click(row('/p/b.txt'), { shiftKey: true });
    await key(row('/p/b.txt'), 'Delete');
    await click(q('delete-files-go'));
    expect(rows()).toEqual(['/p/src', '/p/b.txt', '/p/link', '/p/z.txt']);
    expect(q('delete-files-refused')?.textContent).toContain("“b.txt” can't go to the Recycle Bin, so it was left where it is");
    await click(q('delete-files-go'));
    expect(trash).toHaveBeenLastCalledWith({ root: '/p', paths: ['/p/b.txt'] });
    expect(q('delete-files-dialog')).toBeNull();
  });

  it('while it runs it can neither be asked twice nor waved away', async () => {
    let answer: (v: unknown) => void = () => undefined;
    trash.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    await key(row('/p/a.txt'), 'Delete');
    await click(q('delete-files-go'));
    await click(q('delete-files-go'));
    await key(q('delete-files-dialog'), 'Escape');
    await act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    expect(q('delete-files-dialog')?.contains(document.activeElement)).toBe(true);
    expect(trash).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Deleting');
    await act(async () => answer({ ok: false, reason: 'off' }));
    expect(q('delete-files-refused')?.textContent).toContain('not switched on');
    expect(rows()).toContain('/p/a.txt');
  });
});

describe('selecting, the menu and dragging', () => {
  it('Ctrl adds without opening, Shift takes a range, arrows move, Shift+arrows extend', async () => {
    await click(row('/p/a.txt'));
    await click(row('/p/z.txt'), { ctrlKey: true });
    expect(chosen()).toEqual(['/p/a.txt', '/p/z.txt']);
    expect(opened).toEqual(['/p/a.txt']);
    await click(row('/p/a.txt'));
    await key(row('/p/a.txt'), 'ArrowDown', { shiftKey: true });
    expect(chosen()).toEqual(['/p/a.txt', '/p/b.txt']);
    await key(row('/p/b.txt'), 'ArrowDown');
    expect(chosen()).toEqual(['/p/link']);
    await key(row('/p/link'), 'ArrowDown', { ctrlKey: true });
    await key(row('/p/z.txt'), ' ', { ctrlKey: true });
    expect(chosen()).toEqual(['/p/link', '/p/z.txt']);
  });

  it('a row’s menu: everything for a file, only what is safe for a link', async () => {
    const ids = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-group-menu-item]')].map((m) => m.dataset.groupMenuItem!);
    await menuOn(row('/p/a.txt'));
    expect(ids()).toEqual(['newFile', 'newFolder', 'addToPrompt', 'openInEditor', 'copyPath', 'copyRelativePath', 'reveal', 'rename', 'delete']);
    await key(q('file-tree-menu'), 'Escape');
    expect(active()).toBe('/p/a.txt');
    await menuOn(row('/p/link'));
    expect(ids()).toEqual(['newFile', 'newFolder', 'copyPath', 'copyRelativePath', 'rename', 'delete']);
    await menuOn(q('file-tree-rows'));
    expect(ids()).toEqual(['newFile', 'newFolder', 'copyPath', 'reveal']);
  });

  it('copies the path, and the one from the folder', async () => {
    await click(row('/p/src'));
    await menuOn(row('/p/src/x.ts'));
    await click(item('copyPath'));
    expect(writeText).toHaveBeenLastCalledWith('/p/src/x.ts');
    await menuOn(row('/p/src/x.ts'));
    await click(item('copyRelativePath'));
    expect(writeText).toHaveBeenLastCalledWith('src/x.ts');
  });

  it('the menu on one of several is about all of them', async () => {
    await click(row('/p/a.txt'));
    await click(row('/p/b.txt'), { ctrlKey: true });
    await menuOn(row('/p/a.txt'));
    expect(item('delete')?.textContent).toContain('Delete 2 items');
    await click(item('addToPrompt'));
    expect(takeFilesForPrompt('card').map((i) => i.name)).toEqual(['a.txt', 'b.txt']);
  });

  it('a drag carries the selection it began in, or the one row it began on', async () => {
    const drag = async (path: string): Promise<string[]> => {
      const data: Record<string, string> = {};
      const ev = new Event('dragstart', { bubbles: true });
      Object.defineProperty(ev, 'dataTransfer', { value: { setData: (k: string, v: string) => (data[k] = v) } });
      await act(async () => void row(path).dispatchEvent(ev));
      return (JSON.parse(data[FILE_DND_TYPE]) as DirEntry[]).map((i) => i.name);
    };
    await click(row('/p/a.txt'));
    await click(row('/p/b.txt'), { ctrlKey: true });
    expect(await drag('/p/b.txt')).toEqual(['a.txt', 'b.txt']);
    expect(await drag('/p/z.txt')).toEqual(['z.txt']);
    expect(row('/p/link').draggable).toBe(false);
  });
});

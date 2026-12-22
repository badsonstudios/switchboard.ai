// @vitest-environment jsdom
// The Explorer and the activity bar as the user meets them (E43 step 1). The
// tree itself is `FileTree.test.tsx`; the rules are `lib/activity-bar.test.ts`
// and `lib/explorer-target.test.ts`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { ExplorerView } from './ExplorerView';
import { ActivityBar } from './ActivityBar';
import { activityViews } from '../extensibility/activity-views';
import { setDocumentOpener } from '../lib/document-open';
import { resetExplorerMemory } from '../lib/explorer-memory';
import { readFileList, resetFileLists } from '../lib/file-lists';
import { closeQuickOpen, quickOpenTarget } from '../lib/quick-open';
import { putGitStatus, resetGitStatusStore } from '../lib/git-status-store';
import type { DirEntry } from '../../../shared/ipc/fs';
import type { RailSession } from '../model/types';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const session = (id: string, folder?: string, extra: Partial<RailSession> = {}): RailSession =>
  ({ id, title: `title-${id}`, folder, ...extra });
const A = session('a', '/one', { accent: 'var(--link)' });
const B = session('b', '/two');
const NONE = session('n');

const FILES: Record<string, DirEntry[]> = {
  '/one': [
    { name: 'src', path: '/one/src', kind: 'dir' },
    { name: 'one.md', path: '/one/one.md', kind: 'file' },
  ],
  '/one/src': [{ name: 'deep.ts', path: '/one/src/deep.ts', kind: 'file' }],
  '/two': [{ name: 'two.md', path: '/two/two.md', kind: 'file' }],
};

let root: Root;
let host: HTMLElement;
const listDir = vi.fn(async (r: string, dir?: string) => ({
  ok: true,
  path: dir ?? r,
  entries: FILES[dir ?? r] ?? [],
  truncated: false,
  cap: 500,
}));

const q = (id: string): HTMLElement | null => document.body.querySelector(`[data-testid="${id}"]`);
const treeRoot = (): string | undefined => q('file-tree')?.dataset.root;
const row = (name: string): HTMLElement | undefined =>
  [...document.body.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((r) =>
    r.textContent?.includes(name)
  );
const click = (el: Element | null | undefined): Promise<void> =>
  act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
const show = (sessions: RailSession[], focused: string | null): Promise<void> =>
  act(async () => root.render(<ExplorerView sessions={sessions} focusedCardId={focused} />));
const pickSession = async (id: string): Promise<void> => {
  await click(q('explorer-session'));
  await click(document.body.querySelector(`[data-group-menu-item="${id}"]`));
};

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  listDir.mockClear();
  resetExplorerMemory();
  resetFileLists();
  closeQuickOpen();
  resetGitStatusStore();
  (window as unknown as { switchboard: unknown }).switchboard = { files: { listDir } };
  await initI18nForTests();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  setDocumentOpener(null);
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

describe('the Explorer', () => {
  it('shows the focused session’s folder, and swaps when focus moves', async () => {
    await show([A, B], 'a');
    expect(treeRoot()).toBe('/one');
    expect(q('explorer-session-title')?.textContent).toBe('title-a');
    expect(row('one.md')).toBeTruthy();
    await show([A, B], 'b');
    expect(treeRoot()).toBe('/two');
    expect(row('two.md')).toBeTruthy();
    expect(row('one.md')).toBeUndefined();
  });

  it('remembers what was open in each folder', async () => {
    await show([A, B], 'a');
    await click(row('src'));
    expect(row('deep.ts')).toBeTruthy();
    await show([A, B], 'b');
    await show([A, B], 'a');
    expect(row('deep.ts')).toBeTruthy();
  });

  it('shows where the session WORKS, when its agent moved into a worktree', async () => {
    await show([session('a', '/one', { workFolder: '/two' })], 'a');
    expect(treeRoot()).toBe('/two');
  });

  it('the picker browses another folder without focus moving, and a focus change ends it', async () => {
    const C = session('c', '/one/src');
    await show([A, B, C], 'a');
    await pickSession('b');
    expect(treeRoot()).toBe('/two');
    // the way back is on screen while it is not following
    await click(q('explorer-follow'));
    expect(treeRoot()).toBe('/one');
    expect(q('explorer-follow')).toBeNull();

    await pickSession('b');
    await show([A, B, C], 'c');
    expect(treeRoot()).toBe('/one/src');
    // ...for good: going back to the first session does not revive the pick
    await show([A, B, C], 'a');
    expect(treeRoot()).toBe('/one');
  });

  it('a file opens attributed to the session being browsed', async () => {
    const opened: unknown[][] = [];
    setDocumentOpener((...args) => void opened.push(args));
    await show([A, B], 'a');
    await pickSession('b');
    await click(row('two.md'));
    expect(opened).toEqual([['/two/two.md', 'b']]);
  });

  it('says so when the session has no folder, and when there is no session', async () => {
    await show([NONE], 'n');
    expect(q('explorer-empty')?.textContent).toBe('This session has no folder.');
    expect(q('file-tree')).toBeNull();
    await show([A], null);
    expect(q('explorer-empty')?.textContent).toContain('No session is focused');
  });

  it('Refresh lists the folder again; New file and New folder need a folder', async () => {
    await show([A], 'a');
    listDir.mockClear();
    await click(q('explorer-refresh'));
    expect(listDir).toHaveBeenCalledTimes(1);
    for (const id of ['explorer-new-file', 'explorer-new-folder']) {
      expect(q(id)?.getAttribute('aria-disabled')).toBeNull();
      expect(q(id)?.getAttribute('aria-label')).toBeTruthy();
    }
    await show([NONE], 'n');
    for (const id of ['explorer-new-file', 'explorer-new-folder']) {
      expect(q(id)?.getAttribute('aria-disabled')).toBe('true');
    }
  });

  it('its box opens the finder on the folder it is SHOWING, picked or followed', async () => {
    await show([A, B], 'a');
    await click(q('explorer-go-to-file'));
    expect(quickOpenTarget()).toEqual({ folder: '/one', cardId: 'a', title: 'title-a' });
    await pickSession('b');
    await click(q('explorer-go-to-file'));
    expect(quickOpenTarget()).toEqual({ folder: '/two', cardId: 'b', title: 'title-b' });
    await show([NONE], 'n');
    expect((q('explorer-go-to-file') as HTMLButtonElement).disabled).toBe(true);
  });

  it('Refresh reads the finder’s list again, once it has one', async () => {
    const listFiles = vi.fn(async (r: string) => ({ ok: true, root: r, files: ['one.md'], cut: null, cap: 9 }));
    (window as unknown as { switchboard: unknown }).switchboard = { files: { listDir, listFiles } };
    await show([A], 'a');
    await click(q('explorer-refresh'));
    expect(listFiles).not.toHaveBeenCalled();
    await act(async () => readFileList('/one'));
    await click(q('explorer-refresh'));
    expect(listFiles).toHaveBeenCalledTimes(2);
  });

  it('names the branch once git has answered', async () => {
    await show([A], 'a');
    expect(q('explorer-branch')).toBeNull();
    await act(async () => putGitStatus('/one', { isRepo: true, files: [], branch: 'feat/x' }));
    expect(q('explorer-branch')?.textContent).toBe('feat/x');
  });
});

describe('the activity bar', () => {
  const bar = (shown: string, onToggle = vi.fn(), views = activityViews): Promise<void> =>
    act(async () =>
      root.render(
        <ActivityBar
          views={views}
          isShown={(id) => id === shown}
          onToggle={onToggle}
          bindingFor={(id) => (id === 'view.explorer' ? 'Ctrl+Shift+E' : '')}
        />
      )
    );
  const btn = (id: string): HTMLElement =>
    document.body.querySelector<HTMLElement>(`[data-activity-view="${id}"]`)!;

  it('names every button, says which is showing, and gives the key', async () => {
    await bar('explorer');
    const buttons = [...document.body.querySelectorAll('[data-activity-view]')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Sessions', 'Explorer', 'Search']);
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    expect(btn('explorer').title).toBe('Explorer (Ctrl+Shift+E)');
  });

  it('a greyed view can be reached and says why, and a click on it does nothing', async () => {
    const onToggle = vi.fn();
    // none of ours is greyed today, so one is
    await bar('sessions', onToggle, activityViews.map((v) => (v.id === 'search' ? { ...v, enabled: () => false } : v)));
    expect(btn('search').getAttribute('aria-disabled')).toBe('true');
    expect((btn('search') as HTMLButtonElement).disabled).toBe(false);
    expect(btn('search').title).toBe('Search: not built yet');
    await click(btn('search'));
    expect(onToggle).not.toHaveBeenCalled();
    await click(btn('explorer'));
    expect(onToggle).toHaveBeenCalledWith('explorer');
  });
});

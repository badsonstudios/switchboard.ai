// @vitest-environment jsdom
// Which clicks on the Changes tab load a file again (#1757).
//
// A click on the row that is ALREADY selected used to do nothing at all, so a
// file that was locked when it was clicked kept its "could not be read" line
// after the lock went. It now reloads — but ONLY while that line is showing: a
// drawn diff reloaded is two new models and the reader back at the top, which
// is the flicker the issue says not to buy.
//
// ⚠️ **THE EDITOR AND THE SIDEBAR ARE STAND-INS**, and that is the point: the
// claim is what `DiffPane` ASKS the editor for (the `reload` counter), which a
// real Monaco would hide behind a layout engine jsdom does not have. The real
// pair is driven end to end in `e2e/diff.spec.ts`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import type { GitStatusDto } from '../lib/git-status';
import { putGitStatus, resetGitStatusStore } from '../lib/git-status-store';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

/** every `reload` value the stand-in editor was rendered with, per path */
const reloadsSeen: Array<{ path: string | null; reload: number | undefined }> = [];
/** the latest `onSkipped` the stand-in editor was handed */
let reportSkip: ((skip: unknown, path: string) => void) | undefined;

vi.mock('./MonacoDiff', () => ({
  MonacoDiff: (props: {
    source: { path: string | null };
    reload?: number;
    onSkipped?: (skip: unknown, path: string) => void;
  }) => {
    reloadsSeen.push({ path: props.source.path, reload: props.reload });
    reportSkip = props.onSkipped;
    return null;
  },
}));

vi.mock('./ScmSidebar', () => ({
  ScmSidebar: (props: {
    status: GitStatusDto | null;
    onSelect: (path: string) => void;
    onRefresh: () => void;
  }) => (
    <div>
      {(props.status?.files ?? []).map((f) => (
        <button key={f.path} type="button" data-row={f.path} onClick={() => props.onSelect(f.path)}>
          {f.path}
        </button>
      ))}
      <button type="button" data-refresh onClick={props.onRefresh} />
    </div>
  ),
}));

// the comment-only classifier pulls in Monaco's tokenizer; the toggle is off here
vi.mock('../lib/comment-only-monaco', () => ({
  findCommentOnlyHunks: () => Promise.resolve({ hunks: [] }),
  wholeFileCommentOnly: () => false,
}));

const STATUS: GitStatusDto = {
  isRepo: true,
  files: [
    { path: 'held.txt', staged: false, unstaged: true, untracked: false, xy: '.M' },
    { path: 'other.txt', staged: false, unstaged: true, untracked: false, xy: '.M' },
  ],
};

let root: Root | null = null;
let statusReads = 0;

async function mount(): Promise<void> {
  const { DiffPane } = await import('./DiffPane');
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<DiffPane folder="/proj" colorScheme="dark" />);
  });
}

async function click(sel: string): Promise<void> {
  await act(async () => {
    document.body.querySelector(sel)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** the reload counter the editor is showing `path` with now */
function reloadNow(): { path: string | null; reload: number | undefined } {
  return reloadsSeen[reloadsSeen.length - 1];
}

async function skip(path: string, answer: unknown): Promise<void> {
  await act(async () => {
    reportSkip?.(answer, path);
  });
}

const UNREADABLE = { reason: 'unreadable', side: 'modified' };

describe('DiffPane: a click on the selected file (#1757)', () => {
  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '';
    reloadsSeen.length = 0;
    reportSkip = undefined;
    statusReads = 0;
    await initI18nForTests();
    (window as unknown as { switchboard: unknown }).switchboard = {
      git: {
        status: () => {
          statusReads += 1;
          return Promise.resolve(STATUS);
        },
        fileVersions: () => Promise.resolve({ original: '', modified: '' }),
      },
    };
  });
  afterEach(async () => {
    await act(async () => root?.unmount());
    root = null;
  });

  it('reloads a file whose notice is showing, every time it is clicked', async () => {
    await mount();
    await click('[data-row="held.txt"]');
    expect(reloadNow()).toEqual({ path: 'held.txt', reload: 0 });
    await skip('held.txt', UNREADABLE);

    await click('[data-row="held.txt"]');
    expect(reloadNow()).toEqual({ path: 'held.txt', reload: 1 });
    // still a notice (the lock is still held): the next click asks again
    await click('[data-row="held.txt"]');
    expect(reloadNow()).toEqual({ path: 'held.txt', reload: 2 });
  });

  it('⚠️ leaves a DRAWN diff alone: no reload, so no flicker and no lost place', async () => {
    await mount();
    await click('[data-row="other.txt"]');
    await skip('other.txt', null);
    const before = reloadNow();
    await click('[data-row="other.txt"]');
    await click('[data-row="other.txt"]');
    expect(reloadNow()).toEqual(before);
    expect(before.reload).toBe(0);
  });

  it('a notice that has since become a diff stops reloading', async () => {
    await mount();
    await click('[data-row="held.txt"]');
    await skip('held.txt', UNREADABLE);
    await click('[data-row="held.txt"]');
    await skip('held.txt', null); // the lock went; the reload drew the diff
    await click('[data-row="held.txt"]');
    expect(reloadNow()).toEqual({ path: 'held.txt', reload: 1 });
  });

  it('a notice for ANOTHER file does not make this one reload', async () => {
    await mount();
    await click('[data-row="held.txt"]');
    await skip('held.txt', UNREADABLE);
    await click('[data-row="other.txt"]'); // a new selection loads by itself
    await click('[data-row="other.txt"]'); // before its own answer came back
    expect(reloadNow()).toEqual({ path: 'other.txt', reload: 0 });
  });

  it('⟲ re-reads the status, and the selected file too while its notice shows', async () => {
    await mount();
    expect(statusReads).toBe(1);
    await click('[data-row="other.txt"]');
    await skip('other.txt', null);
    await click('[data-refresh]');
    expect(statusReads).toBe(2);
    expect(reloadNow()).toEqual({ path: 'other.txt', reload: 0 });

    await click('[data-row="held.txt"]');
    await skip('held.txt', UNREADABLE);
    await click('[data-refresh]');
    expect(statusReads).toBe(3);
    expect(reloadNow()).toEqual({ path: 'held.txt', reload: 1 });
  });
});

// The Explorer stands beside this tab and reads git on its own Refresh, so the
// two can be on screen with two answers (E43).
describe('DiffPane: another reader saw different changes (E43)', () => {
  let answer: GitStatusDto;
  const NEWER: GitStatusDto = {
    ...STATUS,
    files: [...STATUS.files, { path: 'new.txt', staged: false, unstaged: true, untracked: false, xy: '.M' }],
  };
  const rows = (): (string | undefined)[] =>
    [...document.body.querySelectorAll<HTMLElement>('[data-row]')].map((r) => r.dataset.row);

  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '';
    resetGitStatusStore();
    statusReads = 0;
    answer = STATUS;
    await initI18nForTests();
    (window as unknown as { switchboard: unknown }).switchboard = {
      git: {
        status: () => {
          statusReads += 1;
          return Promise.resolve(answer);
        },
        fileVersions: () => Promise.resolve({ original: '', modified: '' }),
      },
    };
  });
  afterEach(async () => {
    await act(async () => root?.unmount());
    root = null;
    resetGitStatusStore();
  });

  it('reads again and lists the file the Explorer already shows', async () => {
    await mount();
    expect(rows()).toEqual(['held.txt', 'other.txt']);
    expect(statusReads).toBe(1);
    answer = NEWER;
    await act(async () => putGitStatus('/proj', NEWER));
    expect(rows()).toEqual(['held.txt', 'other.txt', 'new.txt']);
    // ONE more read, and its own answer going into the store starts no third
    expect(statusReads).toBe(2);
  });

  it('does nothing for the same changes, or for another folder', async () => {
    await mount();
    await act(async () => putGitStatus('/proj', { ...STATUS, files: [...STATUS.files] }));
    await act(async () => putGitStatus('/elsewhere', NEWER));
    expect(statusReads).toBe(1);
  });

  it('⚠️ TWO PANES ON ONE FOLDER SETTLE rather than re-asking each other forever', async () => {
    const { DiffPane } = await import('./DiffPane');
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <>
          <DiffPane folder="/proj" colorScheme="dark" />
          <DiffPane folder="/proj" colorScheme="dark" />
        </>
      );
    });
    expect(statusReads).toBe(2);
    answer = NEWER;
    await act(async () => putGitStatus('/proj', NEWER));
    expect(rows().filter((r) => r === 'new.txt')).toHaveLength(2);
    expect(statusReads).toBe(4);
  });
});

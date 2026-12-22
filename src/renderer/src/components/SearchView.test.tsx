// @vitest-environment jsdom
// The Search view as the user meets it (issue 2094). What main finds is
// `main/fs/search/file-search.test.ts`; here main is a stand-in that answers when
// it is told to, because WHEN is what most of this is about.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileSearchEvent, FileSearchHit, FileSearchRequest, FileSearchStart } from '../../../shared/ipc/file-search';
import { initI18nForTests } from '../i18n/test-i18n';
import { setDocumentOpener } from '../lib/document-open';
import { resetDocumentLines, takeDocumentLine } from '../lib/document-reveal';
import { openBuffer, resetBuffers } from '../lib/edit-buffer';
import { announceFileChange } from '../lib/file-changes';
import { fileSearchState, goToRow, resetFileSearch, setSearchQuery, summonSearch } from '../lib/file-search';
import type { RailSession } from '../model/types';
import { SearchView } from './SearchView';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const session = (id: string, folder?: string): RailSession => ({ id, title: `title-${id}`, folder });
const A = session('a', '/one');
const B = session('b', '/two');

let root: Root;
let push: (e: FileSearchEvent) => void = () => undefined;
const search = vi.fn<(req: FileSearchRequest) => Promise<FileSearchStart>>();
const cancelSearch = vi.fn<(id: string) => void>();
const opened = vi.fn();

const q = (id: string): HTMLElement | null => document.body.querySelector(`[data-testid="${id}"]`);
const all = (id: string): HTMLElement[] => [...document.body.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const input = (id = 'search-input'): HTMLInputElement => q(id) as HTMLInputElement;
const status = (): string => q('search-status')!.textContent;
const paths = (): Array<string | undefined> => all('search-file').map((r) => r.dataset.path);

const show = (sessions: RailSession[] = [A, B], focused: string | null = 'a'): Promise<void> =>
  act(async () => root.render(<SearchView sessions={sessions} focusedCardId={focused} />));
const away = (): Promise<void> => act(async () => root.render(<p />));
const click = (el: Element | null | undefined, init: MouseEventInit = {}): Promise<void> =>
  act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }));
  });
const press = (el: Element, key: string, init: KeyboardEventInit = {}): Promise<void> =>
  act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  });
const type = (text: string, id?: string): Promise<void> =>
  act(async () => {
    const el = input(id);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const wait = (ms: number): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const last = (): FileSearchRequest => search.mock.lastCall![0];
const tell = (e: FileSearchEvent): Promise<void> => act(async () => push(e));

const hit = (line: number, over: Partial<FileSearchHit> = {}): FileSearchHit => ({
  line,
  column: 5,
  text: 'the needle here',
  at: 4,
  ranges: [[4, 10]],
  cutBefore: false,
  cutAfter: false,
  ...over,
});
const found = (id: string, path: string, hits: FileSearchHit[] = [hit(1)], folder = '/one'): Promise<void> =>
  tell({ id, type: 'found', files: [{ folder, root: folder, path, hits }] });
const done = (id: string, over: Partial<Extract<FileSearchEvent, { type: 'done' }>> = {}): Promise<void> =>
  tell({ id, type: 'done', cut: null, tooLong: 0, incomplete: false, problem: null, ...over });

/** type it, and be asked at once */
async function look(text = 'needle'): Promise<string> {
  await type(text);
  await press(input(), 'Enter');
  return last().id;
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  document.body.innerHTML = '<button id="elsewhere"></button><div id="host"></div>';
  resetFileSearch();
  resetBuffers();
  resetDocumentLines();
  search.mockReset().mockResolvedValue({ ok: true });
  cancelSearch.mockReset();
  opened.mockReset();
  setDocumentOpener(opened);
  (window as unknown as { switchboard: unknown }).switchboard = {
    files: {
      search,
      cancelSearch,
      onSearch: (cb: (e: FileSearchEvent) => void) => {
        push = cb;
        return () => undefined;
      },
    },
  };
  await initI18nForTests();
  root = createRoot(document.getElementById('host')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  setDocumentOpener(null);
  resetBuffers();
  vi.useRealTimers();
});

describe('asking', () => {
  it('a moment after the last letter, once, in the focused session’s folder', async () => {
    await show();
    expect(status()).toContain('Type something');
    for (const text of ['n', 'ne', 'nee']) {
      await type(text);
      await wait(100);
    }
    expect(search).not.toHaveBeenCalled();
    expect(status()).toBe('Searching…');
    await wait(300);
    expect(search).toHaveBeenCalledTimes(1);
    expect(last()).toMatchObject({ text: 'nee', folders: ['/one'], regex: false, matchCase: false, wholeWord: false });
  });

  it('at once on Enter, and not a second time when the moment is up', async () => {
    await show();
    await look();
    expect(search).toHaveBeenCalledTimes(1);
    await wait(1000);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('again when a switch or a glob changes', async () => {
    await show();
    await look();
    for (const id of ['search-matchCase', 'search-wholeWord', 'search-regex']) {
      await click(q(id));
      expect(q(id)!.getAttribute('aria-pressed')).toBe('true');
    }
    await type('*.ts', 'search-include');
    await type('docs', 'search-exclude');
    await wait(300);
    expect(last()).toMatchObject({ regex: true, matchCase: true, wholeWord: true, include: '*.ts', exclude: 'docs' });
  });

  it('an empty box asks nothing and shows nothing', async () => {
    await show();
    await found(await look(), 'a.ts');
    expect(paths()).toEqual(['a.ts']);
    await type('');
    await wait(1000);
    expect(paths()).toEqual([]);
    expect(search).toHaveBeenCalledTimes(1);
  });
});

describe('answers', () => {
  it('come in pieces, by path, with the matches marked and the counts said', async () => {
    await show();
    const id = await look();
    await found(id, 'src/b.ts', [hit(3)]);
    await found(id, 'a.ts');
    await found(id, 'src/b.ts', [hit(9, { cutBefore: true, cutAfter: true })]);
    expect(status()).toBe('Searching… 3 lines in 2 files.');
    await done(id);
    expect(status()).toBe('3 lines in 2 files.');
    expect(paths()).toEqual(['a.ts', 'src/b.ts']);
    expect(all('search-hit').map((r) => r.dataset.line)).toEqual(['1', '3', '9']);
    expect([...document.body.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['needle', 'needle', 'needle']);
    expect(all('search-text').at(-1)!.textContent).toBe('…the needle here…');
    // the Explorer's symbol for the type
    expect(document.body.querySelector('[data-file-symbol]')).not.toBeNull();
  });

  it('text from a file is text', async () => {
    await show();
    await found(await look('<img'), 'a.html', [hit(1, { text: '<img src=x onerror=boom>', at: 0, ranges: [[0, 4]] })]);
    expect(document.body.querySelector('img')).toBeNull();
    expect(q('search-text')!.textContent).toBe('<img src=x onerror=boom>');
  });

  it('of an old search never show under a new one', async () => {
    await show();
    const old = await look('one');
    await found(old, 'old.ts');
    await type('two');
    // the first new letter ends it: nobody waits for the rest
    expect(cancelSearch).toHaveBeenCalledWith(old);
    await found(old, 'late.ts');
    expect(paths()).toEqual(['old.ts']);
    await wait(300);
    expect(paths()).toEqual([]);
    await found(old, 'later.ts');
    await done(old);
    expect(paths()).toEqual([]);
    expect(status()).toBe('Searching…');
    await found(last().id, 'new.ts');
    expect(paths()).toEqual(['new.ts']);
  });

  it.each([
    [{}, 'No results.'],
    [{ cut: 'time' as const }, 'The search took too long and was stopped, so there may be more.'],
    [{ tooLong: 1 }, 'No results. 1 matching line is too long to show.'],
    [{ incomplete: true }, 'No results. Some files or folders could not be read to the end'],
    [{ problem: { kind: 'unavailable' as const } }, 'missing or would not start'],
    [{ problem: { kind: 'failed' as const } }, 'The search did not work'],
  ])('an end with nothing found says why: %j', async (over, said) => {
    await show();
    await done(await look(), over);
    expect(status()).toContain(said);
  });

  it('says when it is only the first ones', async () => {
    await show();
    const id = await look();
    await found(id, 'a.ts');
    await done(id, { cut: 'count' });
    expect(status()).toContain('Showing the first 1 lines, in 1 file. There are more');
  });

  it('a bad pattern or glob is said beside its box, and is not “no results”', async () => {
    await show();
    await done(await look('('), { problem: { kind: 'pattern', detail: 'missing closing parenthesis' } });
    expect(q('search-problem')!.textContent).toContain('missing closing parenthesis');
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(input().getAttribute('aria-describedby')).toBe(q('search-problem')!.id);
    expect(status()).toBe('');
    await done(await look('a'), { problem: { kind: 'line-break' } });
    expect(q('search-problem')!.textContent).toContain('one line at a time');
    expect(input().getAttribute('aria-invalid')).toBe('true');
    await type('{a', 'search-include');
    // still being typed: the old complaint is not about this
    await wait(300);
    expect(q('search-problem')).toBeNull();
    await done(last().id, { problem: { kind: 'include' } });
    expect(input('search-include').getAttribute('aria-invalid')).toBe('true');
    expect(input().getAttribute('aria-invalid')).toBeNull();
  });

  it('a refusal, a failure and no bridge at all end in words', async () => {
    await show();
    search.mockResolvedValueOnce({ ok: false, reason: 'no-folder' });
    await look();
    expect(status()).toContain('moved or deleted');
    search.mockRejectedValueOnce(new Error('gone'));
    await look('other');
    expect(status()).toContain('did not work');
    (window as unknown as { switchboard: unknown }).switchboard = {};
    await type('third');
    await press(input(), 'Enter');
    expect(status()).toContain('did not work');
  });
});

describe('where it looks', () => {
  const menu = async (): Promise<HTMLElement[]> => {
    await click(q('search-where'));
    return [...document.body.querySelectorAll<HTMLElement>('[data-group-menu-item]')];
  };

  it('every open session, each folder once in the request, and says whose a file is', async () => {
    await show();
    await look();
    await click((await menu())[0]);
    await wait(300);
    expect(last().folders).toEqual(['/one', '/two']);
    const { id } = last();
    await found(id, 'z.ts', [hit(1)], '/one');
    await found(id, 'a.ts', [hit(1)], '/two');
    // by session first
    expect(paths()).toEqual(['z.ts', 'a.ts']);
    expect(all('search-file')[1].textContent).toContain('title-b');
    await click(all('search-hit')[1]);
    expect(opened).toHaveBeenCalledWith('/two/a.ts', 'b');
  });

  it('another session, until focus moves; a closed one is not in the list', async () => {
    await show();
    await look();
    const items = await menu();
    expect(items.map((i) => i.dataset.groupMenuItem)).toEqual(['every-open-session', 'a', 'b']);
    await click(items[2]);
    await wait(300);
    expect(last().folders).toEqual(['/two']);
    // it closes: back to the focused one, and asked again there
    await show([A], 'a');
    await wait(300);
    expect(last().folders).toEqual(['/one']);
    expect((await menu()).map((i) => i.dataset.groupMenuItem)).toEqual(['every-open-session', 'a']);
  });

  it('follows the focused session, and stepping past sessions asks only where it stops', async () => {
    const C = session('c', '/three');
    await show([A, B, C]);
    await look();
    await show([A, B, C], 'b');
    await wait(100);
    await show([A, B, C], 'c');
    await wait(300);
    expect(search.mock.calls.map(([r]) => r.folders)).toEqual([['/one'], ['/three']]);
  });

  it('with no session it says so, and asks nothing', async () => {
    await show([], null);
    await look0();
    expect(search).not.toHaveBeenCalled();
    expect(status()).toContain('no session folder');
    async function look0(): Promise<void> {
      await type('needle');
      await press(input(), 'Enter');
    }
  });
});

describe('going away and coming back', () => {
  it('keeps the question, the results, what was folded and the row, and asks nothing', async () => {
    await show();
    const id = await look();
    await found(id, 'a.ts', [hit(1), hit(2)]);
    await found(id, 'b.ts');
    await done(id);
    await click(all('search-file')[1]);
    await click(all('search-hit')[1]);
    await away();
    expect(cancelSearch).not.toHaveBeenCalled();
    await show();
    await wait(1000);
    expect(search).toHaveBeenCalledTimes(1);
    expect(input().value).toBe('needle');
    expect(all('search-hit').map((r) => r.dataset.line)).toEqual(['1', '2']);
    expect(document.body.querySelector('[aria-selected="true"]')!.getAttribute('data-line')).toBe('2');
  });

  it('in the middle, the search is ended, and asked again on the way back', async () => {
    await show();
    const id = await look();
    await found(id, 'a.ts');
    await away();
    expect(cancelSearch).toHaveBeenCalledWith(id);
    expect(fileSearchState().phase).toBe('stopped');
    await show();
    await wait(300);
    expect(search).toHaveBeenCalledTimes(2);
  });
});

describe('opening', () => {
  it('a click shows the line and leaves the keyboard here; with Ctrl it is to the side', async () => {
    await show();
    await found(await look(), 'src/a.ts', [hit(7)]);
    await click(q('search-hit'));
    expect(opened).toHaveBeenLastCalledWith('/one/src/a.ts', 'a');
    expect(takeDocumentLine('/one/src/a.ts')).toEqual({ line: 7, column: 5 });
    await click(q('search-hit'), { ctrlKey: true });
    expect(opened).toHaveBeenLastCalledWith('/one/src/a.ts', 'a', true);
  });

  it('a file with unsaved text opens where the words are now, and both places say it was not searched', async () => {
    await show();
    const id = await look();
    await found(id, 'a.ts', [hit(2, { column: 7, text: 'the needle here' })]);
    await done(id);
    expect(q('search-unsaved')).toBeNull();
    const text = 'first\n  the needle here\n';
    const version = { mtimeMs: 1, size: text.length, hash: 'h' };
    let now = text;
    let changed: (e: { changes: []; isEolChange: boolean }) => void = () => undefined;
    let versionId = 1;
    await act(async () => {
      openBuffer('doc-1', { path: '/one/a.ts', root: '/one', version, text, encoding: 'utf-8', bom: false } as never).modelFrom(
        () =>
          ({
            getAlternativeVersionId: () => versionId,
            getLinesContent: () => now.split('\n'),
            onDidChangeContent: (cb: typeof changed) => {
              changed = cb;
              return { dispose: () => undefined };
            },
            dispose: () => undefined,
          }) as never
      );
      now = `new\nnew\nnew\n${text}`;
      versionId = 2;
      changed({ changes: [], isEolChange: false });
    });
    expect(q('search-unsaved')).not.toBeNull();
    expect(status()).toContain('1 open file has unsaved text, which is not searched.');
    await click(q('search-hit'));
    expect(takeDocumentLine('/one/a.ts')).toEqual({ line: 5, column: 7 });
    // the words are only in the unsaved text: the one time it matters most
    await done(await look('new'));
    expect(status()).toBe('No results. 1 open file has unsaved text, which is not searched.');
  });
});

describe('files renamed and deleted in the Explorer (step 8)', () => {
  const change = (c: Parameters<typeof announceFileChange>[0]): Promise<void> => act(async () => announceFileChange(c));

  it('a renamed file’s rows go along, with what was folded and where the keyboard is', async () => {
    await show();
    const id = await look();
    await found(id, 'src/a.ts', [hit(1), hit(7)]);
    await found(id, 'src/b.ts');
    await found(id, 'srcs/c.ts');
    await done(id);
    await click(all('search-file')[1]);
    await click(all('search-hit')[1]);
    // the view is not even there: it is the Explorer that is on show
    await away();
    await change({ type: 'moved', from: '/one/src', to: '/one/zoo' });
    await show();
    await wait(1000);
    expect(search).toHaveBeenCalledTimes(1);
    expect(paths()).toEqual(['srcs/c.ts', 'zoo/a.ts', 'zoo/b.ts']);
    expect(all('search-file')[2].getAttribute('aria-expanded')).toBe('false');
    const at = document.body.querySelector<HTMLElement>('[aria-selected="true"]')!;
    expect([at.dataset.path, at.dataset.line]).toEqual(['zoo/a.ts', '7']);
    await click(at);
    expect(opened).toHaveBeenLastCalledWith('/one/zoo/a.ts', 'a');
    expect(takeDocumentLine('/one/zoo/a.ts')).toEqual({ line: 7, column: 5 });
  });

  it('a deleted file’s rows go, and the count with them; a new file changes nothing', async () => {
    await show();
    const id = await look();
    await found(id, 'src/a.ts', [hit(1), hit(7)]);
    await found(id, 'b.ts');
    await done(id);
    await click(all('search-hit')[1]);
    await change({ type: 'made', dir: '/one', path: '/one/c.ts', kind: 'file' });
    expect(status()).toBe('3 lines in 2 files.');
    await change({ type: 'gone', paths: ['/one/src'] });
    expect(paths()).toEqual(['b.ts']);
    expect(status()).toBe('1 line in 1 file.');
    expect(document.body.querySelector('[aria-selected="true"]')).toBeNull();
    await change({ type: 'gone', paths: ['/one/b.ts'] });
    expect(status()).toBe('No results.');
  });

  it('while a search is running: what it still says under the old names is put right', async () => {
    await show();
    const id = await look();
    await change({ type: 'moved', from: '/one/a.ts', to: '/one/new.ts' });
    await change({ type: 'gone', paths: ['/one/b.ts'] });
    await found(id, 'a.ts', [hit(1), hit(2)]);
    await found(id, 'b.ts');
    // and the same file again, under the name it has now
    await found(id, 'new.ts', [hit(1), hit(2)]);
    await done(id);
    expect(paths()).toEqual(['new.ts']);
    expect(all('search-hit').map((r) => r.dataset.line)).toEqual(['1', '2']);
    // the next search is asked of the disk as it is, and believed
    const next = await look('other');
    await found(next, 'b.ts');
    expect(paths()).toEqual(['b.ts']);
  });

  it('a file made again at a name that went is that file', async () => {
    await show();
    const id = await look();
    await change({ type: 'gone', paths: ['/one/b.ts'] });
    await change({ type: 'made', dir: '/one', path: '/one/b.ts', kind: 'file' });
    await found(id, 'b.ts');
    expect(paths()).toEqual(['b.ts']);
  });

  it('F2 and Delete are nothing in the results, and only typing in the boxes', async () => {
    const files = (window as unknown as { switchboard: { files: Record<string, unknown> } }).switchboard.files;
    const rename = (files.rename = vi.fn());
    const trash = (files.trash = vi.fn());
    await show();
    await found(await look(), 'a.ts');
    await press(input(), 'ArrowDown');
    for (const el of [q('search-results')!, input(), input('search-include'), input('search-exclude')]) {
      for (const [key, init] of [['F2', {}], ['Delete', {}], ['Backspace', { metaKey: true }], ['F10', { shiftKey: true }], ['ContextMenu', {}]] as const) {
        const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
        await act(async () => void el.dispatchEvent(ev));
        // left to the box itself
        expect([key, ev.defaultPrevented]).toEqual([key, false]);
      }
    }
    expect(paths()).toEqual(['a.ts']);
    expect(document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')).toBeNull();
    expect([rename.mock.calls, trash.mock.calls]).toEqual([[], []]);
  });
});

describe('by keyboard', () => {
  const at = (): string | null | undefined => {
    const id = q('search-results')!.getAttribute('aria-activedescendant');
    const row = id ? document.getElementById(id) : null;
    return row && `${row.dataset.path}:${row.dataset.line ?? ''}`;
  };

  it('down into the results, through them, folding, and Enter gives the file the keyboard', async () => {
    await show();
    const id = await look();
    await found(id, 'a.ts', [hit(1), hit(2)]);
    await found(id, 'b.ts');
    await done(id);
    input().focus();
    await press(input(), 'ArrowDown');
    const list = q('search-results')!;
    expect(document.activeElement).toBe(list);
    expect(at()).toBe('a.ts:');
    await press(list, 'ArrowDown');
    await press(list, 'ArrowDown');
    expect(at()).toBe('a.ts:2');
    await press(list, 'ArrowLeft');
    expect(at()).toBe('a.ts:');
    await press(list, 'ArrowLeft');
    expect(all('search-hit')).toHaveLength(1);
    await press(list, 'ArrowRight');
    expect(all('search-hit')).toHaveLength(3);
    await press(list, 'End');
    expect(at()).toBe('b.ts:1');
    await press(list, ' ');
    expect(opened).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(list);
    await press(list, 'Enter', { ctrlKey: true });
    expect(opened).toHaveBeenLastCalledWith('/one/b.ts', 'a', true);
    expect(document.activeElement).toBe(document.body);
  });

  it('Escape goes from the results to the box, and from the box to where you were', async () => {
    const elsewhere = document.getElementById('elsewhere')!;
    elsewhere.focus();
    summonSearch(elsewhere, 'needle');
    await show();
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe('needle');
    await wait(300);
    await found(last().id, 'a.ts');
    await press(input(), 'ArrowDown');
    // asked for again from in here: still that first place
    await act(async () => summonSearch(document.activeElement as HTMLElement, ''));
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe('needle');
    await press(input(), 'ArrowDown');
    await press(q('search-results')!, 'Escape');
    expect(document.activeElement).toBe(input());
    await press(input(), 'Escape');
    expect(document.activeElement).toBe(elsewhere);
  });

  it('selected text is looked for as it is, also as a regular expression', async () => {
    await show();
    await act(async () => setSearchQuery({ regex: true }));
    await act(async () => summonSearch(null, 'a.b(c)'));
    const BS = String.fromCharCode(92);
    const sought = `a${BS}.b${BS}(c${BS})`;
    expect(input().value).toBe(sought);
    // pressed again, the box itself is what is selected: it is not a new thing to look for
    await act(async () => summonSearch(input(), sought));
    expect(input().value).toBe(sought);
    await act(async () => summonSearch(input('search-include'), '*.ts'));
    expect(input().value).toBe(sought);
    // but what is selected in a session's own window is, while the box here has the focus
    await act(async () => summonSearch(input(), 'egret', true));
    expect(input().value).toBe('egret');
  });
});

describe('thousands of rows', () => {
  it('only the ones on show are drawn, and rows that arrive above do not move them', async () => {
    await show();
    const id = await look();
    await found(id, 'm.ts', Array.from({ length: 3000 }, (_, i) => hit(i + 1)));
    expect(all('search-hit').length).toBeLessThan(60);
    const list = q('search-results')!;
    await act(async () => {
      list.scrollTop = 22 * 1000;
      list.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    expect(all('search-hit').some((r) => r.dataset.line === '1000')).toBe(true);
    await found(id, 'a.ts', [hit(1), hit(2)]);
    expect(list.scrollTop).toBe(22 * 1003);
    expect(all('search-hit').some((r) => r.dataset.line === '1000')).toBe(true);
  });

  const scrolledFar = async (): Promise<HTMLElement> => {
    await show();
    await found(await look(), 'm.ts', Array.from({ length: 3000 }, (_, i) => hit(i + 1)));
    const list = q('search-results')!;
    await act(async () => {
      list.scrollTop = 22 * 1000;
      list.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    return list;
  };

  it('a new search starts at the top, however far down the old one was', async () => {
    await scrolledFar();
    await found(await look('other'), 'a.ts');
    expect(all('search-hit')).toHaveLength(1);
    expect(q('search-results')!.scrollTop).toBe(0);
  });

  it('a file folded from far down in it leaves the rows that are left', async () => {
    const list = await scrolledFar();
    await found(last().id, 'z.ts');
    await act(async () => goToRow('/one|m.ts'));
    await press(list, 'ArrowLeft');
    expect(paths()).toEqual(['m.ts', 'z.ts']);
    expect(all('search-hit')).toHaveLength(1);
  });
});

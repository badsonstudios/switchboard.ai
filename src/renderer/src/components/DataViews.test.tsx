// @vitest-environment jsdom
// The table and the tree (issue 2089): what is on the page, what the keyboard
// does, and what is kept when the file is written again. Layout is
// `e2e/data-views.spec.ts`'s: jsdom has none.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStatusItem, EditorViewContext, EditorViewFind } from '../extensibility/contributions';
import { initI18nForTests } from '../i18n/test-i18n';
import { CsvView } from './CsvView';
import { JsonView } from './JsonView';

let host: HTMLDivElement;
let root: Root;
let status: readonly EditorStatusItem[];
let find: EditorViewFind | null;
let sentTo: ({ line: number; column: number } | undefined)[];
let memory: { value?: unknown };
let beside: boolean;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  status = [];
  find = null;
  sentTo = [];
  memory = {};
  beside = false;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const context = (text: string, extra: Partial<EditorViewContext> = {}): EditorViewContext => ({
  path: '/p/data.csv',
  version: 1,
  moved: 0,
  text,
  unsaved: false,
  truncated: false,
  unfinished: false,
  size: text.length,
  openExternally: () => {},
  revealInFolder: () => {},
  setStatus: setStatus,
  setFind: setFind,
  openFind: () => {},
  showSource: showSource,
  beside,
  memory,
  ...extra,
});
const setStatus = (items: readonly EditorStatusItem[]): void => void (status = items);
const setFind = (f: EditorViewFind | null): void => void (find = f);
const showSource = (at?: { line: number; column: number }): void => {
  sentTo.push(at && { line: at.line, column: at.column });
  beside = true;
};

const table = (text: string, extra?: Partial<EditorViewContext>): void =>
  act(() => root.render(<CsvView ctx={context(text, extra)} />));
const tree = (text: string, extra?: Partial<EditorViewContext>): void =>
  act(() => root.render(<JsonView lines={false} ctx={context(text, extra)} />));
const lines = (text: string, extra?: Partial<EditorViewContext>): void =>
  act(() => root.render(<JsonView lines ctx={context(text, extra)} />));
/** taken down and put up again, as a look at Source does */
const away = (): void => act(() => root.render(null));

/** a big file is read in slices, so it is there a moment later */
const arrives = (id: string): Promise<void> =>
  vi.waitFor(
    async () => {
      await act(() => new Promise<void>((r) => setTimeout(r, 5)));
      expect(by(id)).not.toBeNull();
    },
    { timeout: 4_000 }
  );

const by = (id: string): HTMLElement | null => host.querySelector(`[data-testid="${id}"]`);
const all = (selector: string): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(selector)];
const press = (on: string, key: string, extra: KeyboardEventInit = {}): void =>
  act(() => void by(on)!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra })));
const click = (el: HTMLElement): void => act(() => el.click());
const says = (id: string): string | undefined => status.find((s) => s.id === id)?.text;
const search = async (term: string): Promise<number> => {
  let count = 0;
  await act(async () => {
    count = (await find!.search({ term, caseSensitive: false, wholeWord: false })).matches.length;
  });
  return count;
};

describe('the table', () => {
  const cells = (row: number): string[] =>
    [...all('.csv-row')[row].querySelectorAll('.csv-cell')].map((c) => c.textContent ?? '');
  const active = (): string | undefined => host.querySelector('.csv-cell[aria-selected="true"]')?.textContent ?? undefined;

  it('has a header, the rows, and what they come to in the status bar', () => {
    table('key;amount\nk-0;1,50\nk-1;\n');
    expect(all('[role="columnheader"]').map((c) => c.textContent)).toEqual(['key', 'amount']);
    expect(cells(1)).toEqual(['k-0', '1,50']);
    expect(status.map((s) => s.text)).toEqual(['2 rows', '2 columns', 'Semicolons']);
    expect(by('csv-grid')!.getAttribute('aria-rowcount')).toBe('3');
  });

  it('is text only: no link, no formula, no markup', () => {
    table('a,b,c\n=1+1,https://example.com,<img src=x onerror=alert(1)>\n');
    expect(cells(1)).toEqual(['=1+1', 'https://example.com', '<img src=x onerror=alert(1)>']);
    expect(all('a, img')).toEqual([]);
  });

  it('shows a row that is short and one that is long, and says which cells are not there', () => {
    table('a,b\n1\n1,2,3\n,\n');
    expect(cells(0)).toEqual(['a', 'b', '']);
    const missing = (r: number): boolean[] =>
      [...all('.csv-row')[r].querySelectorAll('.csv-cell')].map((c) => c.hasAttribute('data-missing'));
    expect(missing(1)).toEqual([false, true, true]);
    expect(missing(3)).toEqual([false, false, true]);
  });

  it('puts a screenful of a long file on the page, and says how many rows there are', async () => {
    table(`n\n${Array.from({ length: 50_000 }, (_, i) => i).join('\n')}`);
    await arrives('csv-grid');
    expect(says('rows')).toBe('50,000 rows');
    expect(all('.csv-row').length).toBeLessThan(80);
    press('csv-grid', 'End', { ctrlKey: true });
    expect(by('csv-detail')!.textContent).toBe('n, line 50,00149999');
  });

  it('draws the columns in view of a row with a million, and says it stops', async () => {
    table(','.repeat(1_000_000));
    await arrives('csv-grid');
    expect(all('.csv-cell').length).toBeLessThan(40);
    expect(by('csv-more-columns')!.textContent).toContain('10,000');
  });

  it('says so when it is empty, only a header, cut short, or swallowed by a quote', () => {
    table('');
    expect(by('data-empty')!.textContent).toBe('There are no rows in this file.');
    table('a,b');
    expect(says('rows')).toBe('0 rows');
    table('a,b\n1,2\n3', { truncated: true });
    expect(says('rows')).toBe('First 1 row');
    table('a,b\n1,"2\n3,4');
    expect(by('csv-open-quote')!.textContent).toContain('everything after it is in one cell');
    table('a,b\n1,2\n3,"4\n5,6', { truncated: true });
    expect(by('csv-open-quote')!.textContent).toContain("line 3 isn't closed in the part of the file shown");
  });

  it('is walked with the arrows, and the picked cell is shown whole under it', () => {
    table('name,note\nann,"two\nlines"\nbob,x\n');
    const grid = by('csv-grid')!;
    press('csv-grid', 'ArrowDown');
    expect(active()).toBe('name');
    press('csv-grid', 'ArrowDown');
    press('csv-grid', 'ArrowRight');
    expect(active()).toBe('two ⏎ lines');
    expect(by('csv-detail')!.querySelector('.csv-detail-text')!.textContent).toBe('two\nlines');
    const id = grid.getAttribute('aria-activedescendant')!;
    expect(document.getElementById(id)!.textContent).toBe('two ⏎ lines');
    press('csv-grid', 'End', { ctrlKey: true });
    expect(active()).toBe('x');
    press('csv-grid', 'ArrowDown');
    expect(active()).toBe('x');
    press('csv-grid', 'Home');
    expect(active()).toBe('bob');
  });

  it('keeps its column widths and the picked cell when the file is written again, and over a look at Source', () => {
    const widths = (): string[] => all('[role="columnheader"]').map((c) => c.style.inlineSize);
    table('a,b\n1,2\n');
    click(all('.csv-cell')[3]);
    press('csv-grid', 'ArrowRight', { shiftKey: true });
    press('csv-grid', 'ArrowRight', { shiftKey: true });
    expect(widths()).toEqual(['48px', '80px']);
    table('a,b,c\n1,a much longer cell than before,3\n4,5,6\n');
    expect(widths().slice(0, 2)).toEqual(['48px', '80px']);
    expect(active()).toBe('a much longer cell than before');
    away();
    table('a,b,c\n1,again,3\n4,5,6\n');
    expect(widths().slice(0, 2)).toEqual(['48px', '80px']);
    expect(active()).toBe('again');
    // and a picked cell that is gone is not
    table('a\n');
    expect(active()).toBeUndefined();
  });

  it('is searched as it reads, off screen too, and goes to what is found', async () => {
    const rows = Array.from({ length: 5_000 }, (_, i) => `${i},plain`);
    rows[4_000] = '4000,"say ""here"""';
    table(`n,what\n${rows.join('\n')}`);
    await arrives('csv-grid');
    expect(await search('"HERE"')).toBe(1);
    act(() => void find!.reveal(0));
    expect(by('csv-detail')!.textContent).toBe('what, line 4,002say "here"');
    expect(by('csv-detail')!.querySelector('mark')!.textContent).toBe('"here"');
    act(() => find!.clear());
    expect(all('mark')).toEqual([]);
  });

  it('written again under an open find bar leaves the reader where they are, that once', async () => {
    table('n,what\n1,x\n2,x\n3,y\n');
    await search('x');
    click(all('.csv-cell')[7]);
    expect(active()).toBe('y');
    table('n,what\n1,x\n2,x\n3,y\n4,z\n');
    await search('x');
    act(() => void find!.reveal(0));
    expect(active()).toBe('y');
    act(() => void find!.reveal(1));
    expect(by('csv-detail')!.textContent).toBe('what, line 3x');
    // what was searched for is gone from the file, and something else is typed
    table('n,what\n1,q\n2,r\n');
    expect(await search('x')).toBe(0);
    await search('r');
    act(() => void find!.reveal(0));
    expect(active()).toBe('r');
    table('n,what\n1,q\n2,r\n3,s\n');
    await search('s');
    act(() => void find!.reveal(0));
    expect(active()).toBe('s');
  });
});

describe('the tree', () => {
  const rows = (): string[] => all('.json-row').map((r) => r.textContent ?? '');
  const row = (text: string): HTMLElement => all('.json-row').find((r) => r.textContent?.includes(text))!;
  const active = (): string | undefined => host.querySelector('.json-row[aria-selected="true"]')?.textContent ?? undefined;
  const SETTINGS = '{"Logging": {"a": 1.0, "b": 2}, "Ids": [9007199254740993], "RetryCount": 3, "RetryCount": 1e400}';

  it('opens with the top level, and a count on what is shut', () => {
    tree(SETTINGS);
    expect(rows()).toEqual(['▾{4}', '▸"Logging": {2}', '▸"Ids": [1]', '"RetryCount": 3', '"RetryCount": 1e400']);
    click(row('Logging'));
    click(row('Ids'));
    expect(rows().slice(1, 6)).toEqual(['▾"Logging": {2}', '"a": 1.0', '"b": 2', '▾"Ids": [1]', '0 9007199254740993']);
    expect(sentTo).toEqual([]);
  });

  it('says where each row stands to a screen reader', () => {
    tree(SETTINGS);
    const ids = row('Ids');
    const said = ['role', 'aria-level', 'aria-posinset', 'aria-setsize', 'aria-expanded'].map((a) => ids.getAttribute(a));
    expect(said).toEqual(['treeitem', '2', '2', '4', 'false']);
    expect(row('"RetryCount": 3').hasAttribute('aria-expanded')).toBe(false);
  });

  it('is walked with the arrows', () => {
    tree(SETTINGS);
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight']) press('json-tree', key);
    expect(active()).toBe('"a": 1.0');
    press('json-tree', 'ArrowLeft');
    expect(active()).toBe('▾"Logging": {2}');
    press('json-tree', 'ArrowLeft');
    expect(active()).toBe('▸"Logging": {2}');
    press('json-tree', 'End');
    expect(active()).toBe('"RetryCount": 1e400');
    const at = by('json-tree')!.getAttribute('aria-activedescendant')!;
    expect(document.getElementById(at)!.textContent).toBe('"RetryCount": 1e400');
  });

  it('puts a screenful of a huge list on the page, open all the way', async () => {
    tree(`[${'1,'.repeat(200_000)}2]`);
    await arrives('json-tree');
    expect(all('.json-row').length).toBeLessThan(80);
    click(all('button').find((b) => b.textContent === 'Expand all')!);
    expect(all('.json-row').length).toBeLessThan(80);
    press('json-tree', 'End');
    expect(memory.value).toMatchObject({ tree: { active: 200_001 } });
  });

  it('that is not JSON goes to Source at the place, and the strip there follows the text', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const wrong = '{\n  "a": 1\n  "b": 2\n}';
    tree(wrong);
    expect(sentTo).toEqual([{ line: 3, column: 3 }]);
    tree(wrong);
    expect(by('json-problem')!.textContent).toContain('Line 3, column 3: a comma or a closing bracket');
    expect(by('json-tree')).toBeNull();
    expect(find).toBeNull();
    // mended, as someone would by typing
    tree(wrong.replace('1\n', '1,\n'));
    act(() => void vi.advanceTimersByTime(300));
    expect(by('json-problem')!.textContent).toContain('valid JSON now');
    expect(sentTo).toHaveLength(1);
    beside = false;
    tree(wrong.replace('1\n', '1,\n'));
    expect(rows()).toHaveLength(3);
  });

  it('mended, and looked at before the strip has read it again, is not sent back to Source', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    tree('{"a" 1}');
    tree('{"a" 1}');
    tree('{"a": 1}');
    beside = false;
    tree('{"a": 1}');
    expect(rows()).toEqual(['▾{1}', '"a": 1']);
    expect(by('json-problem')).toBeNull();
    expect(sentTo).toHaveLength(1);
  });

  it('that is empty says that, and names no line', () => {
    tree('');
    expect(sentTo).toEqual([undefined]);
    tree('');
    expect(by('json-problem')!.textContent).toBe('There is nothing in this file, so there is no tree.');
  });

  it('written again keeps what is open; written again half-done keeps the tree and says so', () => {
    tree(SETTINGS);
    click(row('Logging'));
    tree(SETTINGS.replace('{"Logging"', '{"New": [], "Logging"'));
    expect(rows().slice(0, 5)).toEqual(['▾{5}', '"New": []', '▾"Logging": {2}', '"a": 1.0', '"b": 2']);
    expect(active()).toBe('▾"Logging": {2}');
    tree(SETTINGS.slice(0, 40), { version: 2 });
    expect(rows()).toHaveLength(8);
    expect(by('json-problem')!.textContent).toContain('the tree from before');
    expect(sentTo).toEqual([]);
    tree(SETTINGS);
    expect(by('json-problem')).toBeNull();
    expect(rows()).toHaveLength(7);
  });

  it('whose text catches up with typing a moment late goes to Source, not to the tree from before', () => {
    tree(SETTINGS);
    tree(SETTINGS.slice(0, 40));
    expect(sentTo).toHaveLength(1);
  });

  it('comes back from Source as it was left, and with the text as it is now', () => {
    tree(SETTINGS);
    click(row('Logging'));
    away();
    expect(find).toBeNull();
    tree(SETTINGS.replace('"b": 2', '"b": 5'));
    expect(rows().slice(1, 4)).toEqual(['▾"Logging": {2}', '"a": 1.0', '"b": 5']);
    // changed there into something that is not JSON: that is seen in Source
    away();
    tree('{"Logging"');
    expect(sentTo).toHaveLength(1);
  });

  it('cut short is not called wrong, and its counts say there is more', () => {
    tree('{"list": [1, 2, 3', { truncated: true });
    expect(sentTo).toEqual([]);
    expect(rows()).toEqual(['▾{1+}', '▸"list": [3+]']);
  });

  it('opened in the middle of a write is drawn as far as it goes, and judged when it is whole', () => {
    tree('{"a": [1, 2', { unfinished: true });
    expect(sentTo).toEqual([]);
    expect(rows()).toEqual(['▾{1+}', '▸"a": [2+]']);
    tree('{"a": [1, 2]}', { version: 2 });
    expect(rows()).toEqual(['▾{1}', '▸"a": [2]']);
  });

  it('with comments and trailing commas is drawn, and says what it left out', () => {
    tree('{\n  // why\n  "a": [1,],\n}');
    expect(rows()).toEqual(['▾{1}', '▸"a": [1]']);
    expect(by('json-extras')!.textContent).toMatch(/line 2.*line 3/);
  });

  it('is searched in what is shut too, and opens the way to it', async () => {
    tree('{"a": {"deep": [0, {"x": "needle"}]}, "needle": 1, "b": 2}');
    expect(await search('needle')).toBe(2);
    act(() => void find!.reveal(0));
    expect(active()).toBe('"x": "needle"');
    expect(host.querySelector('.json-row[aria-selected="true"] mark')!.textContent).toBe('needle');
    act(() => void find!.reveal(1));
    expect(active()).toBe('"needle": 1');
    // punctuation between the parts is not something the tree shows
    expect(await search('": ')).toBe(0);
  });

  it('a very long value is cut, and says by how much', () => {
    tree(`["${'x'.repeat(5_000)}"]`);
    expect(rows()[1]).toContain('… 4,002 more characters');
    expect(rows()[1].length).toBeLessThan(1_100);
    tree(`{"${'k'.repeat(2_000)}": 1}`);
    expect(rows()[1]).toContain('… 1,002 more characters: 1');
  });
});

describe('JSON Lines', () => {
  const rows = (): HTMLElement[] => all('.json-row');

  it('is a row a line, shut, with its number and its beginning; a bad one is marked', () => {
    lines('{"type":"user","n":1}\n\nnot json\n[1]\n');
    expect(rows().map((r) => r.textContent)).toEqual([
      '▸1 {2}{"type":"user","n":1}',
      '3 Not JSON, column 1: a value should be herenot json',
      '▸4 [1][1]',
    ]);
    expect(rows().map((r) => r.hasAttribute('data-bad'))).toEqual([false, true, false]);
    expect(status.map((s) => s.text)).toEqual(['3 lines', '1 not JSON']);
    click(rows()[0]);
    expect(rows().slice(0, 3).map((r) => r.textContent)).toEqual(['▾1 {2}', '"type": "user"', '"n": 1']);
    expect(rows().map((r) => r.getAttribute('aria-level'))).toEqual(['1', '2', '2', '1', '1']);
    expect(sentTo).toEqual([]);
  });

  it('grows at the end without shutting what is open', () => {
    lines('{"a":1}\n');
    click(rows()[0]);
    lines('{"a":1}\n{"b":2}\n');
    expect(rows().map((r) => r.textContent)).toEqual(['▾1 {1}', '"a": 1', '▸2 {1}{"b":2}']);
  });

  it('read in the middle of a write does not mark the line that is still coming', () => {
    lines('{"a":1}\n{"b":', { unfinished: true });
    expect(rows().map((r) => r.hasAttribute('data-bad'))).toEqual([false, false]);
    expect(status.map((s) => s.text)).toEqual(['2 lines']);
    // the same text once the writing has stopped: now it is wrong
    lines('{"a":1}\n{"b":', { version: 2 });
    expect(rows().map((r) => r.hasAttribute('data-bad'))).toEqual([false, true]);
  });

  it('keeps what is opened while a long file is being read again', async () => {
    const text = Array.from({ length: 60_000 }, (_, i) => `{"n":${i}}\n`).join('');
    lines(text);
    await arrives('json-tree');
    lines(`${text}{"n":"new"}\n`);
    expect(says('lines')).toBe('60,000 lines');
    click(rows()[0]);
    await vi.waitFor(async () => {
      await act(() => new Promise<void>((r) => setTimeout(r, 5)));
      expect(says('lines')).toBe('60,001 lines');
    });
    expect(rows().slice(0, 3).map((r) => r.textContent)).toEqual(['▾1 {1}', '"n": 0', '▸2 {1}{"n":1}']);
    expect(rows()[0].getAttribute('aria-selected')).toBe('true');
  });

  it('with no lines says so, and has them when they come', () => {
    lines('');
    expect(by('data-empty')!.textContent).toBe('There are no lines in this file.');
    lines('{"a":1}\n');
    expect(rows()).toHaveLength(1);
  });
});

// CSV as a table, JSON and JSON Lines as a tree, in an editor panel (issue 2089,
// DESIGN §5.37).
//
// The parsers and the views have unit tests. What only the real app can show is
// LAYOUT and what hangs on it: that the header stays put and lines up with the
// cells, that a million rows can be scrolled to their end, that a column can be
// dragged, that a picked or found row is really in view; and that the pieces
// around the views are joined up (Source, find, a file written again, a window).
//
// Every test runs at 1008x700, the size the Windows CI screen really gives.
import { test, expect, Page, Locator } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, LaunchOptions, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';

const panel = (w: Page, name: string): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: name }) });
const lines = (view: Locator): Locator => view.locator('[data-testid="doc-source"] .view-lines');
test.describe('CSV, JSON and JSON Lines in an editor panel (issue 2089)', () => {
  let a: LaunchedApp | undefined;
  let folder = '';
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  async function boot(files: Record<string, string>, opts: LaunchOptions = {}): Promise<Page> {
    folder = tempProjectFolder();
    for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), body);
    a = await launchApp({ seedFolder: folder, ...opts });
    const w = a.window;
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMaximized()) win.unmaximize();
      win.setContentSize(1008, 700);
    });
    await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
    await w.locator('[data-activity-view="explorer"]').click();
    await expect(w.locator('[data-testid="file-tree"]')).toHaveAttribute('data-root', folder, { timeout: 15_000 });
    return w;
  }
  async function open(w: Page, name: string): Promise<Locator> {
    await w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name }).click();
    await expect(panel(w, name)).toBeVisible({ timeout: 15_000 });
    return panel(w, name);
  }
  /** the toggle, which a narrow pane folds into "…" */
  async function show(w: Page, view: Locator, mode: string): Promise<void> {
    const button = view.getByRole('button', { name: mode, exact: true });
    if (await button.isVisible()) {
      await button.click();
      return;
    }
    await view.getByTestId('doc-more').click();
    await w.getByRole('menu', { name: 'More document options' }).getByText(mode, { exact: true }).click();
  }
  const write = (name: string, body: string): void => fs.writeFileSync(path.join(folder, name), body);

  test('a CSV is a table: a header that stays, columns that resize, and Source', async () => {
    const body = Array.from({ length: 2_000 }, (_, i) => `k-${i},"Payout, ${i}",${i}.50,paid`).join('\r\n');
    const w = await boot({ 'payouts.csv': `key,what,amount,status\r\n${body}\r\n` });
    const view = await open(w, 'payouts.csv');
    const grid = view.getByTestId('csv-grid');
    await expect(view.getByTestId('doc-status-rows')).toHaveText('2,000 rows');
    await expect(view.getByTestId('doc-status-separator')).toHaveText('Commas');
    const head = view.getByRole('columnheader');
    await expect(head).toHaveText(['key', 'what', 'amount', 'status']);

    // the far end: the header is still at the top, over its own column
    await grid.click({ position: { x: 90, y: 60 } });
    await w.keyboard.press('Control+End');
    const last = view.getByRole('gridcell', { selected: true });
    await expect(last).toHaveText('paid');
    await expect(view.getByTestId('csv-detail')).toContainText('status, line 2,001');
    const boxes = async (): Promise<{ grid: DOMRect; head: DOMRect; cell: DOMRect }> => {
      const rect = (l: Locator): Promise<DOMRect> => l.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
      return { grid: await rect(grid), head: await rect(head.last()), cell: await rect(last) };
    };
    await expect.poll(async () => (await boxes()).cell.bottom <= (await boxes()).grid.bottom).toBe(true);
    const far = await boxes();
    expect(Math.abs(far.head.top - far.grid.top)).toBeLessThanOrEqual(1);
    expect(far.cell.top).toBeGreaterThanOrEqual(far.head.bottom - 1);
    expect(far.head.left).toBeCloseTo(far.cell.left, 0);
    expect(far.head.width).toBeCloseTo(far.cell.width, 0);

    // drag the first column's edge
    await w.keyboard.press('Control+Home');
    const first = head.first();
    const before = (await first.boundingBox())!;
    const edge = (await view.getByTestId('csv-edge').first().boundingBox())!;
    await w.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await w.mouse.down();
    await w.mouse.move(edge.x + edge.width / 2 + 60, edge.y + edge.height / 2, { steps: 4 });
    await w.mouse.up();
    await expect.poll(async () => Math.round((await first.boundingBox())!.width - before.width)).toBe(60);

    // Source is the text as it is, and the table comes back as it was left
    await show(w, view, 'Source');
    await expect(lines(view)).toContainText('"Payout, 0"', { timeout: 15_000 });
    await show(w, view, 'Table');
    await expect.poll(async () => Math.round((await first.boundingBox())!.width - before.width)).toBe(60);

    // written again: more rows, the same place and widths
    await grid.evaluate((el) => (el.scrollTop = 10_000));
    write('payouts.csv', `key,what,amount,status\r\n${body}\r\nk-new,x,1,held\r\n`);
    await expect(view.getByTestId('doc-status-rows')).toHaveText('2,001 rows', { timeout: 15_000 });
    expect(await grid.evaluate((el) => el.scrollTop)).toBe(10_000);
    expect(Math.round((await first.boundingBox())!.width - before.width)).toBe(60);
  });

  test('a JSON file is a tree, drawn as written, and Source; find opens the way to a hit', async () => {
    const list = Array.from({ length: 400 }, (_, i) => `    {"n": ${i}, "deep": {"word": "w${i}"}}`).join(',\n');
    const w = await boot({
      'appsettings.json': `{\n  "Logging": {"a": 1.0, "b": 2},\n  "Id": 9007199254740993,\n  "Id": 1e400,\n  "List": [\n${list}\n  ]\n}\n`,
    });
    const view = await open(w, 'appsettings.json');
    const rows = view.getByTestId('json-row');
    await expect(rows).toHaveText(['▾{4}', '▸"Logging": {2}', '"Id": 9007199254740993', '"Id": 1e400', '▸"List": [400]']);
    await rows.nth(1).click();
    await expect(rows.nth(2)).toHaveText('"a": 1.0');
    await w.keyboard.press('ArrowLeft');
    await expect(rows).toHaveCount(5);

    // a word in something shut, far down
    await w.keyboard.press('Control+f');
    await w.keyboard.type('w399');
    const hit = view.locator('.json-row[aria-selected="true"]');
    await expect(hit).toHaveText('"word": "w399"');
    await expect(hit.locator('mark')).toHaveText('w399');
    const tree = view.getByTestId('json-tree');
    const inside = async (): Promise<boolean> => {
      const [h, t] = [await hit.boundingBox(), await tree.boundingBox()];
      return !!h && !!t && h.y >= t.y - 1 && h.y + h.height <= t.y + t.height + 1;
    };
    await expect.poll(inside).toBe(true);
    await w.keyboard.press('Escape');
    await expect(view.locator('.json-row mark')).toHaveCount(0);

    const at = await tree.evaluate((el) => el.scrollTop);
    await show(w, view, 'Source');
    await expect(lines(view)).toContainText('"Logging"', { timeout: 15_000 });
    await expect(view.getByTestId('doc-language')).toHaveText('JSON');
    await show(w, view, 'Tree');
    await expect(hit).toHaveText('"word": "w399"');
    expect(await tree.evaluate((el) => el.scrollTop)).toBe(at);
  });

  test('a JSON file that is wrong opens in Source at the line, and says why; mended, it is a tree again', async () => {
    const good = `{\n${Array.from({ length: 120 }, (_, i) => `  "k${i}": ${i}`).join(',\n')}\n}\n`;
    const w = await boot({ 'broken.json': good.replace('"k90": 90,', '"k90": 90'), 'other.json': '{"a": {"b": 1}}' });
    const view = await open(w, 'broken.json');
    await expect(view.getByTestId('json-problem')).toContainText('Line 93, column 3', { timeout: 15_000 });
    await expect(view.getByTestId('doc-position')).toHaveText('Ln 93, Col 3');
    await expect(lines(view)).toContainText('"k91"');
    await expect(view.getByTestId('json-tree')).toHaveCount(0);

    write('broken.json', good);
    await expect(view.getByTestId('json-problem')).toContainText('valid JSON now', { timeout: 15_000 });
    await show(w, view, 'Tree');
    await expect(view.getByTestId('json-row').first()).toHaveText('▾{120}');

    // one that is being read, and is written again half-done, stays
    const other = await open(w, 'other.json');
    await other.getByTestId('json-row').nth(1).click();
    write('other.json', '{"a": {"b": 1');
    await expect(other.getByTestId('json-problem')).toContainText('the tree from before', { timeout: 15_000 });
    await expect(other.getByTestId('json-row')).toHaveCount(3);
    write('other.json', '{"a": {"b": 2}, "c": 3}');
    await expect(other.getByTestId('json-row')).toHaveText(['▾{2}', '▾"a": {1}', '"b": 2', '"c": 3'], { timeout: 15_000 });
    await expect(other.getByTestId('json-problem')).toHaveCount(0);
  });

  test('JSON Lines is a row a line, a bad one marked; a line asked for by number is in Source', async () => {
    const w = await boot({ 'events.jsonl': '{"type":"user"}\n{"type":\n{"type":"done"}\n' });
    const view = await open(w, 'events.jsonl');
    const rows = view.getByTestId('json-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toHaveAttribute('data-bad', 'true');
    await expect(rows.nth(1)).toContainText('2 Not JSON');
    await expect(view.getByTestId('doc-status-lines')).toHaveText('3 lines');
    await expect(view.getByTestId('doc-status-bad')).toHaveText('1 not JSON');
    fs.appendFileSync(path.join(folder, 'events.jsonl'), '{"type":"more"}\n');
    await expect(rows).toHaveCount(4, { timeout: 15_000 });

    await w.keyboard.press('Control+p');
    await expect(w.getByTestId('quick-open-input')).toBeFocused();
    await w.keyboard.type('events.jsonl:3');
    await expect(w.locator('[data-testid^="quick-open-row"]').first()).toContainText('events.jsonl');
    await w.keyboard.press('Enter');
    await expect(view.getByTestId('doc-position')).toHaveText('Ln 3, Col 1', { timeout: 15_000 });
  });

  test('the largest files: scrolled to the end, cut short and saying so, with the window still answering', async () => {
    const MB = 1024 * 1024;
    const w = await boot({
      'big.json': `[${'1,'.repeat(MB)}1]`,
      'big.csv': 'a,b\n'.repeat(MB),
    });
    // how long the window ever went without drawing
    await w.evaluate(() => {
      const s = window as unknown as { __gap: number };
      s.__gap = 0;
      let was = performance.now();
      const tick = (now: number): void => {
        s.__gap = Math.max(s.__gap, now - was);
        was = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const tree = await open(w, 'big.json');
    await expect(tree.getByTestId('json-row').first()).toHaveText(/^▾\[104\d{4}\+\]$/, { timeout: 30_000 });
    await expect(tree.getByTestId('doc-truncated')).toBeVisible();
    await expect(tree.getByTestId('json-problem')).toHaveCount(0);
    await tree.getByTestId('json-tree').press('End');
    await expect(tree.locator('.json-row[aria-selected="true"]')).toContainText('10485', { timeout: 15_000 });
    expect(await tree.getByTestId('json-row').count()).toBeLessThan(80);

    const table = await open(w, 'big.csv');
    await expect(table.getByTestId('doc-status-rows')).toHaveText('First 524,287 rows', { timeout: 30_000 });
    await table.getByTestId('csv-grid').press('Control+End');
    await expect(table.getByTestId('csv-detail')).toContainText('line 524,288');
    await expect(table.getByRole('gridcell', { selected: true })).toBeInViewport();
    test.info().annotations.push({
      type: 'longest gap between frames, ms',
      description: String(Math.round(await w.evaluate(() => (window as unknown as { __gap: number }).__gap))),
    });
  });

  test('with editing on, the tree and the table show the unsaved text, and lose none of it', async () => {
    const w = await boot({ 'a.json': '{"a": 1}\n', 'a.csv': 'x,y\n1,2\n' }, { env: { SWITCHBOARD_EDIT_FILES: '1' } });
    const dot = (name: string): Locator => w.locator('.dv-tab').filter({ hasText: name }).getByTestId('editor-tab-dirty');
    const json = await open(w, 'a.json');
    await show(w, json, 'Source');
    await json.locator('.view-line').first().click();
    await w.keyboard.press('Control+Home');
    await w.keyboard.type('[0, ');
    await expect(dot('a.json')).toBeVisible();
    // not JSON as it stands: back to the text, with the reason, and nothing lost
    await show(w, json, 'Tree');
    await expect(json.getByTestId('json-problem')).toContainText("isn't valid JSON", { timeout: 15_000 });
    await expect(lines(json)).toContainText('[0, {"a": 1}');
    await json.locator('.view-line').first().click();
    await w.keyboard.press('End');
    await w.keyboard.type(']');
    await expect(json.getByTestId('json-problem')).toContainText('valid JSON now', { timeout: 15_000 });
    await show(w, json, 'Tree');
    await expect(json.getByTestId('json-row')).toHaveText(['▾[2]', '0 0', '▸1 {1}']);
    await expect(dot('a.json')).toBeVisible();
    expect(fs.readFileSync(path.join(folder, 'a.json'), 'utf8')).toBe('{"a": 1}\n');
    await json.getByTestId('json-row').first().click();
    await w.keyboard.press('Control+s');
    await expect(dot('a.json')).toHaveCount(0);
    expect(fs.readFileSync(path.join(folder, 'a.json'), 'utf8')).toBe('[0, {"a": 1}]\n');

    const csv = await open(w, 'a.csv');
    await show(w, csv, 'Source');
    await csv.locator('.view-line').nth(1).click();
    await w.keyboard.press('End');
    await w.keyboard.type('3');
    await show(w, csv, 'Table');
    await expect(csv.getByRole('gridcell')).toHaveText(['1', '23']);
    await expect(dot('a.csv')).toBeVisible();
    await w.keyboard.press('Control+z');
    await show(w, csv, 'Source');
    await expect(lines(csv)).toContainText('1,23');
    // leave nothing unsaved for the quit question
    await csv.locator('.view-line').first().click();
    await w.keyboard.press('Control+s');
    await expect(dot('a.csv')).toHaveCount(0);
  });

  for (const editing of [false, true]) {
    const opts: LaunchOptions = editing ? { env: { SWITCHBOARD_EDIT_FILES: '1' } } : {};
    test(`a file written again on disk keeps the reader's place (editing ${editing ? 'on' : 'off'})`, async () => {
      const csv = (status: string, more = ''): string =>
        `key,what,status\n${Array.from({ length: 2_000 }, (_, i) => `k-${i},payout,${status}`).join('\n')}\n${more}`;
      const log = Array.from({ length: 3_000 }, (_, i) => `{"n":${i},"what":"line"}\n`).join('');
      const w = await boot({ 'a.csv': csv('new'), 'log.jsonl': log, 'a.json': '{"a": {"b": 1}, "c": 2}' }, opts);

      const table = await open(w, 'a.csv');
      const grid = table.getByTestId('csv-grid');
      const scrolled = (l: Locator): Promise<number> => l.evaluate((el) => Math.round(el.scrollTop));
      const width = async (): Promise<number> =>
        Math.round((await table.getByRole('columnheader').first().boundingBox())!.width);
      await grid.click({ position: { x: 70, y: 60 } });
      await w.keyboard.press('Shift+ArrowRight');
      await w.keyboard.press('Shift+ArrowRight');
      await w.keyboard.press('Control+End');
      for (let i = 0; i < 40; i += 1) await w.keyboard.press('PageUp');
      const picked = table.getByRole('gridcell', { selected: true });
      await expect(picked).toHaveText('new');
      const before = { top: await scrolled(grid), width: await width(), where: await table.locator('.csv-detail-place').textContent() };
      expect(before.top).toBeGreaterThan(500);
      write('a.csv', csv('paid', 'k-x,payout,late\n'));
      await expect(table.getByTestId('doc-status-rows')).toHaveText('2,001 rows', { timeout: 15_000 });
      await expect(picked).toHaveText('paid');
      await expect(picked).toBeInViewport();
      expect({
        top: await scrolled(grid),
        width: await width(),
        where: await table.locator('.csv-detail-place').textContent(),
      }).toEqual(before);

      // a log that grows
      const events = await open(w, 'log.jsonl');
      const list = events.getByTestId('json-tree');
      await list.evaluate((el) => (el.scrollTop = 20_000));
      await events.getByTestId('json-row').filter({ hasText: '"n":1005,' }).click();
      await expect(events.getByTestId('json-row').filter({ hasText: '"n": 1005' })).toBeVisible();
      const at = await scrolled(list);
      for (let i = 0; i < 5; i += 1) fs.appendFileSync(path.join(folder, 'log.jsonl'), `{"n":"more ${i}"}\n`);
      await expect(events.getByTestId('doc-status-lines')).toHaveText('3,005 lines', { timeout: 15_000 });
      await expect(events.getByTestId('json-row').filter({ hasText: '"n": 1005' })).toBeVisible();
      expect(await scrolled(list)).toBe(at);

      // JSON written again broken, by somebody else: the tree stays
      const tree = await open(w, 'a.json');
      await tree.getByTestId('json-row').nth(1).click();
      write('a.json', '{"a": {"b": 1');
      await expect(tree.getByTestId('json-problem')).toContainText('the tree from before', { timeout: 15_000 });
      await expect(tree.getByTestId('json-row')).toHaveCount(4);
      write('a.json', '{"a": {"b": 5}, "c": 2}');
      await expect(tree.getByTestId('json-row').nth(2)).toHaveText('"b": 5', { timeout: 15_000 });
      await expect(tree.getByTestId('json-problem')).toHaveCount(0);
    });
  }

  test('a file written in pieces is never called broken on the way', async () => {
    const big = (n: number): string => JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ id: i, n })), null, 1);
    const w = await boot({ 'a.json': big(1), 'log.jsonl': '{"n":0}\n' });
    const watch = (): Promise<void> =>
      w.evaluate(() => {
        const s = window as unknown as { __broken: string[] };
        s.__broken = [];
        new MutationObserver(() => {
          for (const el of document.querySelectorAll('[data-testid="json-problem"], .json-row[data-bad]'))
            s.__broken.push(el.textContent ?? '');
        }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
      });
    const inPieces = async (name: string, body: string, flag: 'w' | 'a'): Promise<void> => {
      const fd = fs.openSync(path.join(folder, name), flag);
      const size = Math.ceil(body.length / 25);
      for (let i = 0; i < body.length; i += size) {
        fs.writeSync(fd, body.slice(i, i + size));
        await new Promise((r) => setTimeout(r, 60));
      }
      fs.closeSync(fd);
    };
    const tree = await open(w, 'a.json');
    await tree.getByTestId('json-row').nth(1).click();
    const log = await open(w, 'log.jsonl');
    await watch();
    await inPieces('log.jsonl', Array.from({ length: 40 }, (_, i) => `{"n":${i + 1},"what":"a line"}\n`).join(''), 'a');
    await expect(log.getByTestId('doc-status-lines')).toHaveText('41 lines', { timeout: 15_000 });
    await open(w, 'a.json');
    await inPieces('a.json', big(2), 'w');
    await expect(tree.getByTestId('json-row').nth(3)).toHaveText('"n": 2', { timeout: 15_000 });
    expect(await w.evaluate(() => (window as unknown as { __broken: string[] }).__broken)).toEqual([]);
  });

  test('the clash bar over a table and a tree: each shows the unsaved text, then the one that was chosen', async () => {
    const w = await boot({ 'a.csv': 'x,y\n1,2\n', 'a.json': '{"a": 1}\n' }, { env: { SWITCHBOARD_EDIT_FILES: '1' } });
    const dot = (name: string): Locator => w.locator('.dv-tab').filter({ hasText: name }).getByTestId('editor-tab-dirty');
    const disk = (name: string): string => fs.readFileSync(path.join(folder, name), 'utf8');
    const type = async (view: Locator, line: number, text: string): Promise<void> => {
      await show(w, view, 'Source');
      await view.locator('.view-line').nth(line).click();
      await w.keyboard.press('Home');
      await w.keyboard.type(text);
    };

    const csv = await open(w, 'a.csv');
    const bar = csv.getByTestId('doc-clash');
    await type(csv, 1, 'mine');
    await show(w, csv, 'Table');
    await expect(csv.getByRole('gridcell')).toHaveText(['mine1', '2']);
    write('a.csv', 'x,y\ntheirs,2\n3,4\n');
    await expect(bar).toBeVisible({ timeout: 15_000 });
    await expect(csv.getByRole('gridcell')).toHaveText(['mine1', '2']);
    // above the table, not over it
    const [b, g] = [(await bar.boundingBox())!, (await csv.getByTestId('csv-grid').boundingBox())!];
    expect(b.y + b.height).toBeLessThanOrEqual(g.y + 1);
    expect(g.height).toBeGreaterThan(100);
    await csv.getByTestId('doc-keep-mine').click();
    await expect(bar).toHaveCount(0);
    await expect(csv.getByRole('gridcell')).toHaveText(['mine1', '2']);
    await expect(csv.getByTestId('csv-grid')).toBeFocused();
    await w.keyboard.press('Control+s');
    await expect(dot('a.csv')).toHaveCount(0);
    expect(disk('a.csv')).toBe('x,y\nmine1,2\n');

    await type(csv, 1, 'more ');
    await show(w, csv, 'Table');
    write('a.csv', 'x,y\ntheirs,2\n3,4\n');
    await expect(bar).toBeVisible({ timeout: 15_000 });
    await csv.getByTestId('doc-take-theirs').click();
    await expect(csv.getByRole('gridcell')).toHaveText(['theirs', '2', '3', '4']);
    await expect(bar).toHaveCount(0);
    await expect(dot('a.csv')).toHaveCount(0);
    await expect(csv.getByTestId('csv-grid')).toBeFocused();
    // and Undo in Source still has what was typed
    await show(w, csv, 'Source');
    await csv.locator('.view-line').first().click();
    await w.keyboard.press('Control+z');
    await expect(lines(csv)).toContainText('more mine1,2');
    await w.keyboard.press('Control+y');
    await expect(dot('a.csv')).toHaveCount(0);

    const json = await open(w, 'a.json');
    await type(json, 0, ' ');
    await show(w, json, 'Tree');
    await expect(json.getByTestId('json-row')).toHaveText(['▾{1}', '"a": 1']);
    write('a.json', '{"a": 7, "b": 8}');
    await expect(json.getByTestId('doc-clash')).toBeVisible({ timeout: 15_000 });
    await expect(json.getByTestId('json-row')).toHaveText(['▾{1}', '"a": 1']);
    await json.getByTestId('doc-take-theirs').click();
    await expect(json.getByTestId('json-row')).toHaveText(['▾{2}', '"a": 7', '"b": 8']);
    await expect(json.getByTestId('json-tree')).toBeFocused();
    await expect(dot('a.json')).toHaveCount(0);
    // chosen, but not JSON: its text, with the reason
    await type(json, 0, ' ');
    await show(w, json, 'Tree');
    write('a.json', '{"a": 7, "b"');
    await expect(json.getByTestId('doc-clash')).toBeVisible({ timeout: 15_000 });
    await json.getByTestId('doc-take-theirs').click();
    await expect(json.getByTestId('json-problem')).toContainText("isn't valid JSON", { timeout: 15_000 });
    await expect(lines(json)).toHaveText('{"a": 7, "b"');
  });

  test('a table and a tree work in a popped-out window, and come back as they were', async () => {
    skipPopoutOnLinux();
    const rows = Array.from({ length: 500 }, (_, i) => `${i},x`).join('\n');
    const w = await boot({ 'a.csv': `n,what\n${rows}\n`, 'a.json': '{"a": {"b": {"c": 1}}}' });
    const popOut = async (name: string): Promise<Page> => {
      const before = new Set(a!.app.windows());
      await (await open(w, name)).getByTestId('doc-popout').click();
      await expect.poll(() => a!.app.windows().filter((p) => !before.has(p)).length, { timeout: 15_000 }).toBe(1);
      const popout = a!.app.windows().find((p) => !before.has(p))!;
      await popout.waitForLoadState('domcontentloaded');
      return popout;
    };
    const tableWindow = await popOut('a.csv');
    const table = panel(tableWindow, 'a.csv');
    await table.getByTestId('csv-grid').click({ position: { x: 70, y: 60 } });
    await tableWindow.keyboard.press('Control+End');
    await expect(table.getByRole('gridcell', { selected: true })).toHaveText('x');
    await expect(table.getByRole('gridcell', { selected: true })).toBeInViewport();
    const width = async (): Promise<number> =>
      Math.round((await table.getByRole('columnheader').first().boundingBox())!.width);
    const was = await width();
    const edge = (await table.getByTestId('csv-edge').first().boundingBox())!;
    await tableWindow.mouse.move(edge.x + 3, edge.y + 8);
    await tableWindow.mouse.down();
    await tableWindow.mouse.move(edge.x + 43, edge.y + 8, { steps: 4 });
    await tableWindow.mouse.up();
    await expect.poll(width).toBe(was + 40);
    // hand the window back through its own close (the popout teardown rule)
    await tableWindow.evaluate(() => window.close());
    const docked = panel(w, 'a.csv');
    await expect(docked.getByTestId('csv-detail')).toContainText('line 501', { timeout: 15_000 });
    await expect.poll(() => docked.getByTestId('csv-grid').evaluate((el) => el.scrollTop)).toBeGreaterThan(5_000);

    const treeWindow = await popOut('a.json');
    const tree = panel(treeWindow, 'a.json');
    await tree.getByTestId('json-row').nth(1).click();
    await tree.getByTestId('json-row').nth(2).click();
    await expect(tree.getByTestId('json-row')).toHaveCount(4);
    await treeWindow.evaluate(() => window.close());
    await expect(panel(w, 'a.json').getByTestId('json-row')).toHaveCount(4, { timeout: 15_000 });
  });
});

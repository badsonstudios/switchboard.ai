// The language list in an editor's status bar (E43 step 9, issue 2096, §5.37).
//
// What a choice means, which files it is for and how the list behaves have unit
// tests (`editor-language`, `language-memory`, `LanguagePicker`). What only the
// real app can show:
//
//   1. Monaco really recolours text that is already on screen, and nothing about
//      the text, the cursor, the scroll, or what can be undone moves;
//   2. opening the list loads no grammar;
//   3. the list fits a short window, and works in a popped-out one;
//   4. a remembered choice is still there after a relaunch.
//
// Each at 1008x700 and 1008x560: the width Windows CI gives, and a short window.
import { test, expect, Page, Locator } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import {
  closeSettings,
  expectSaved,
  launchApp,
  LaunchedApp,
  LaunchOptions,
  openSettings,
  openSettingsTab,
  skipPopoutOnLinux,
  tempProjectFolder,
  uiValue,
} from './fixtures/app';

const PY = `# totals\ndef total(items):\n    return "sum" + str(items)\n`;
const LONG = PY + Array.from({ length: 300 }, (_, i) => `\ndef step_${i}(a):\n    return ${i}\n`).join('');

const editor = (w: Page, name: string): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: name }) });
const lines = (pane: Locator): Locator => pane.locator('[data-testid="doc-source"] .view-lines');
const language = (pane: Locator): Locator => pane.getByTestId('doc-language');
const picker = (page: Page): Locator => page.getByTestId('language-picker');
const search = (page: Page): Locator => page.getByTestId('language-search');
const forAll = (page: Page): Locator => page.getByTestId('language-for-all');

/** are these two words in different inks? Plain text has one for both */
const coloured = (pane: Locator, keyword: string, other: string): Promise<boolean> =>
  lines(pane).evaluate(
    (el, [a, b]) => {
      const leaves = [...el.querySelectorAll('.view-line span span')];
      const ink = (word: string): string | undefined => {
        // Monaco draws a space as a no-break space
        const hit = leaves.find((s) => s.textContent?.replaceAll(String.fromCharCode(160), ' ').includes(word));
        return hit && el.ownerDocument.defaultView!.getComputedStyle(hit).color;
      };
      const inks = [ink(a), ink(b)];
      return inks.every(Boolean) && inks[0] !== inks[1];
    },
    [keyword, other]
  );
const asPython = (pane: Locator): Promise<boolean> => coloured(pane, 'def', '# totals');

for (const height of [700, 560]) {
  test.describe(`the language list at 1008x${height} (issue 2096)`, () => {
    let a: LaunchedApp | undefined;
    let folder = '';
    test.afterEach(async () => {
      const launched = a;
      a = undefined;
      await launched?.cleanup();
    });

    async function boot(files: Record<string, string>, opts: LaunchOptions = {}): Promise<Page> {
      if (!opts.home) {
        folder = tempProjectFolder();
        for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), text);
      }
      a = await launchApp({ ...(opts.home ? {} : { seedFolder: folder }), ...opts });
      const w = a.window;
      await a.app.evaluate(({ BrowserWindow }, h) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (win.isMaximized()) win.unmaximize();
        win.setContentSize(1008, h);
      }, height);
      await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
      if (!(await w.locator('[data-testid="file-tree"]').isVisible())) {
        await w.locator('[data-activity-view="explorer"]').click();
      }
      await expect(w.locator('[data-testid="file-tree"]')).toHaveAttribute('data-root', folder, { timeout: 15_000 });
      return w;
    }

    async function open(w: Page, name: string): Promise<Locator> {
      await w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name }).click();
      await expect(editor(w, name)).toBeVisible({ timeout: 15_000 });
      return editor(w, name);
    }

    async function openList(page: Page, pane: Locator): Promise<void> {
      await pane.getByTestId('doc-language-button').click();
      await expect(search(page)).toBeFocused();
    }

    /** a view control, on the header or in the menu a narrow pane folds it into */
    async function show(w: Page, pane: Locator, name: string): Promise<void> {
      const button = pane.getByRole('button', { name, exact: true });
      if (await button.isVisible()) await button.click();
      else {
        await pane.getByTestId('doc-more').click();
        await w.getByRole('menu', { name: 'More document options' }).getByText(name, { exact: true }).click();
      }
    }

    test('an unknown type asks; a pick colours it; "use for all" reaches the next file, a relaunch, and Settings', async () => {
      const w = await boot({ 'one.xyz': PY, 'two.xyz': PY });
      const one = await open(w, 'one.xyz');
      await expect(language(one)).toHaveText('Choose a language');
      await expect(lines(one)).toContainText('totals');
      expect(await asPython(one)).toBe(false);
      // the words are all there, in the narrowest pane this window gives
      const bar = await one.evaluate((el) => {
        const button = el.querySelector('[data-testid="doc-language-button"]')!;
        return {
          edge: el.getBoundingClientRect().right,
          right: button.getBoundingClientRect().right,
          clipped: button.scrollWidth > button.clientWidth + 1,
        };
      });
      expect(bar.right, JSON.stringify(bar)).toBeLessThanOrEqual(bar.edge + 0.5);
      expect(bar.clipped, JSON.stringify(bar)).toBe(false);

      const scripts = (): Promise<string[]> =>
        w.evaluate(() =>
          performance
            .getEntriesByType('resource')
            .map((r) => r.name)
            .filter((n) => n.endsWith('.js') && !n.includes('worker'))
        );
      const before = await scripts();
      await openList(w, one);
      expect(await picker(w).getByRole('option').count()).toBeGreaterThan(85);
      const box = (await picker(w).boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(height + 1);
      expect(box.x + box.width).toBeLessThanOrEqual((await w.evaluate(() => window.innerWidth)) + 1);
      // over its button, and ending where it ends
      const button = (await one.getByTestId('doc-language-button').boundingBox())!;
      expect(Math.abs(box.x + box.width - (button.x + button.width))).toBeLessThanOrEqual(2);
      expect(box.y + box.height).toBeLessThanOrEqual(button.y);
      // the far end of the list, by keyboard, is brought into view
      await w.keyboard.press('ArrowUp');
      await expect(picker(w).locator('[data-language="yaml"]')).toBeInViewport({ ratio: 1 });
      await expect(forAll(w)).toBeInViewport({ ratio: 1 });
      expect(await scripts()).toEqual(before);

      await w.keyboard.type('pyth');
      await w.keyboard.press('Enter');
      await expect(language(one)).toHaveText('Python');
      await expect.poll(() => asPython(one), { timeout: 15_000 }).toBe(true);
      // one grammar, the one that was picked
      expect((await scripts()).filter((s) => !before.includes(s)).map((s) => path.posix.basename(s))).toEqual([
        expect.stringMatching(/^python/),
      ]);
      await picker(w).getByText('Use Python for all .xyz files').click();
      await expect(forAll(w)).toBeChecked();
      await w.keyboard.press('Escape');
      await expect(picker(w)).toHaveCount(0);
      const two = await open(w, 'two.xyz');
      await expect(language(two)).toHaveText('Python');
      await expect.poll(() => asPython(two), { timeout: 15_000 }).toBe(true);

      // ── a relaunch ─────────────────────────────────────────────────────────
      const home = a!.home;
      await expectSaved(home, (ws) => uiValue(ws, 'fileLanguages') !== undefined, 'the remembered language');
      await a!.close();
      const again = await boot({}, { home });
      const pane = await open(again, 'two.xyz');
      await expect(language(pane)).toHaveText('Python', { timeout: 15_000 });
      await expect.poll(() => asPython(pane), { timeout: 15_000 }).toBe(true);
      const d = await openSettings(again);
      await openSettingsTab(again, 'general');
      const row = d.locator('[data-file-language="*.xyz"]');
      await row.scrollIntoViewIfNeeded();
      await expect(row.locator('select')).toHaveValue('python');
      await row.getByRole('button', { name: 'Remove .xyz' }).click();
      await expect(row).toHaveCount(0);
      await closeSettings(again);
      await expect(language(pane)).toHaveText('Choose a language');
      await expect.poll(() => asPython(pane)).toBe(false);
    });

    test('recolouring moves nothing: unsaved text, the dot, undo, the cursor and the scroll', async () => {
      const w = await boot({ 'long.xyz': LONG }, { env: { SWITCHBOARD_EDIT_FILES: '1' } });
      const pane = await open(w, 'long.xyz');
      const dot = w.locator('.dv-tab').filter({ hasText: 'long.xyz' }).getByTestId('editor-tab-dirty');
      await pane.locator('.view-line', { hasText: 'totals' }).click();
      await w.keyboard.press('Control+End');
      // the end of the last function's last line
      await w.keyboard.press('ArrowUp');
      await w.keyboard.press('End');
      await w.keyboard.type('MINE');
      await expect(dot).toBeVisible();
      const place = async (): Promise<unknown> => ({
        cursor: await pane.getByTestId('doc-position').textContent(),
        first: await lines(pane).evaluate((el) => (el as HTMLElement).style.top + getComputedStyle(el).transform),
      });
      const was = await place();
      await openList(w, pane);
      await w.keyboard.type('py');
      await w.keyboard.press('Enter');
      await expect(language(pane)).toHaveText('Python');
      await expect.poll(() => coloured(pane, 'def', 'step_299'), { timeout: 15_000 }).toBe(true);
      // the row above the text knows Python's functions now
      await expect(pane.getByTestId('doc-symbol')).toHaveText('step_299');
      // again on the one that is on: the list closes, and the keyboard is back on the bar
      await w.keyboard.press('Enter');
      await expect(picker(w)).toHaveCount(0);
      await expect(pane.getByTestId('doc-language-button')).toBeFocused();
      expect(await place()).toEqual(was);
      await expect(lines(pane)).toContainText('MINE');
      await expect(dot).toBeVisible();

      await pane.locator('.view-line', { hasText: 'MINE' }).click();
      await w.keyboard.press('Control+z');
      await expect(lines(pane)).not.toContainText('MINE');
      await expect(dot).toHaveCount(0);
      expect(fs.readFileSync(path.join(folder, 'long.xyz'), 'utf8')).toBe(LONG);
    });

    test('in the middle of a merge: the compare is recoloured where it is, and its answers stay', async () => {
      const w = await boot({ 'merge.xyz': PY }, { env: { SWITCHBOARD_EDIT_FILES: '1' } });
      const pane = await open(w, 'merge.xyz');
      await pane.locator('.view-line', { hasText: 'totals' }).click();
      await w.keyboard.press('Home');
      await w.keyboard.type('# MINE ');
      await expect(lines(pane)).toContainText('MINE');
      fs.writeFileSync(path.join(folder, 'merge.xyz'), PY.replace('"sum"', '"theirs"'));
      await pane.getByTestId('doc-compare-open').click({ timeout: 15_000 });
      const counter = pane.getByTestId('compare-counter');
      await expect(counter).toHaveText('1 of 2, 2 to choose', { timeout: 15_000 });
      await pane.locator('[data-testid="compare-row"][data-current="true"]').getByTestId('compare-row-mine').click();
      await expect(counter).toHaveText('2 of 2, 1 to choose');
      const mine = pane.locator('.editor.modified');
      const inks = (): Promise<number> =>
        mine.locator('.view-line', { hasText: 'def' }).first().evaluate((el) =>
          new Set([...el.querySelectorAll('span span')].map((x) => getComputedStyle(x).color)).size
        );
      expect(await inks()).toBe(1);
      await openList(w, pane);
      await w.keyboard.type('pyth');
      await w.keyboard.press('Enter');
      await expect(language(pane)).toHaveText('Python');
      await expect.poll(inks, { timeout: 15_000 }).toBeGreaterThan(1);
      await w.keyboard.press('Escape');
      await expect(picker(w)).toHaveCount(0);
      await expect(counter).toHaveText('2 of 2, 1 to choose');
    });

    test('a file that is only read keeps its place too, and the choice when it changes on disk', async () => {
      const w = await boot({ 'long.xyz': LONG });
      const pane = await open(w, 'long.xyz');
      await pane.locator('.view-line', { hasText: 'totals' }).click();
      await w.keyboard.press('Control+End');
      await expect(lines(pane)).toContainText('step_299');
      const at = await pane.getByTestId('doc-position').textContent();
      await openList(w, pane);
      await picker(w).locator('[data-language="python"]').click();
      await expect.poll(() => coloured(pane, 'def', 'step_299'), { timeout: 15_000 }).toBe(true);
      await expect(pane.getByTestId('doc-position')).toHaveText(at!);
      // it is over the text
      await w.keyboard.press('Escape');
      await expect(picker(w)).toHaveCount(0);
      fs.writeFileSync(path.join(folder, 'long.xyz'), `${LONG}\ndef added(a):\n    return 1\n`);
      await expect(lines(pane)).toContainText('step_299');
      await pane.locator('.view-line', { hasText: 'return 299' }).click();
      await w.keyboard.press('Control+End');
      await expect(lines(pane)).toContainText('added', { timeout: 15_000 });
      await expect(language(pane)).toHaveText('Python');
    });

    test('a remembered language colours Source and leaves the rich view alone', async () => {
      const files = {
        'a.csv': 'def,class\n1,2\n',
        'a.json': '{"def": 1}\n',
        'a.md': '# Title\n\nWords.\n',
        'a.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>\n',
      };
      const w = await boot(files);
      const rich = { 'a.csv': 'Table', 'a.json': 'Tree', 'a.md': 'Rendered', 'a.svg': 'Image' };
      const body = { 'a.csv': 'grid', 'a.json': 'tree', 'a.md': 'heading', 'a.svg': 'img' } as const;
      for (const name of Object.keys(files) as Array<keyof typeof files>) {
        const pane = await open(w, name);
        await expect(pane.getByRole(body[name]).first(), name).toBeVisible({ timeout: 15_000 });
        await openList(w, pane);
        await w.keyboard.type('ruby');
        await w.keyboard.press('Enter');
        await forAll(w).check();
        await w.keyboard.press('Escape');
        await expect(language(pane)).toHaveText('Ruby');
        await expect(pane.getByRole(body[name]).first(), name).toBeVisible();
        await show(w, pane, 'Source');
        await expect(lines(pane)).toBeVisible({ timeout: 15_000 });
        await expect(language(pane)).toHaveText('Ruby');
        if (name === 'a.csv') await expect.poll(() => coloured(pane, 'def', ','), { timeout: 15_000 }).toBe(true);
        await show(w, pane, rich[name]);
        await expect(pane.getByRole(body[name]).first(), name).toBeVisible();
        // closed and opened again, it is still its rich view
        await w.locator('.dv-tab').filter({ hasText: name }).click({ button: 'middle' });
        await expect(editor(w, name)).toHaveCount(0);
        await open(w, name);
        await expect(editor(w, name).getByRole(body[name]).first(), name).toBeVisible({ timeout: 15_000 });
      }
    });

    test('in a popped-out window: the choice comes along, and the list opens and works there', async () => {
      skipPopoutOnLinux();
      const w = await boot({ 'one.xyz': PY });
      const pane = await open(w, 'one.xyz');
      await openList(w, pane);
      await w.keyboard.type('python');
      await w.keyboard.press('Enter');
      await w.keyboard.press('Escape');
      const button = pane.getByTestId('doc-popout');
      if (await button.isVisible()) await button.click();
      else {
        await pane.getByTestId('doc-more').click();
        await w.getByRole('menu', { name: 'More document options' }).getByText(/own window/i).click();
      }
      const popouts = (): Page[] => a!.app.windows().filter((p) => p.url().includes('popout.html'));
      await expect.poll(() => popouts().length, { timeout: 15_000 }).toBe(1);
      const page = popouts()[0];
      await page.waitForLoadState('domcontentloaded');
      const out = editor(page, 'one.xyz');
      await expect(language(out)).toHaveText('Python', { timeout: 15_000 });
      await expect.poll(() => asPython(out), { timeout: 15_000 }).toBe(true);

      await openList(page, out);
      const box = (await picker(page).boundingBox())!;
      const outButton = (await out.getByTestId('doc-language-button').boundingBox())!;
      expect(Math.abs(box.x + box.width - (outButton.x + outButton.width))).toBeLessThanOrEqual(2);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual((await page.evaluate(() => window.innerHeight)) + 1);
      await expect(picker(w)).toHaveCount(0);
      await page.keyboard.type('plain');
      await page.keyboard.press('Enter');
      await expect(language(out)).toHaveText('Plain text');
      await expect.poll(() => asPython(out)).toBe(false);
      await forAll(page).check();
      // a press in the text puts it away
      await out.locator('.view-line', { hasText: 'totals' }).click({ position: { x: 5, y: 5 } });
      await expect(picker(page)).toHaveCount(0);

      await page.evaluate(() => window.close());
      await expect(language(editor(w, 'one.xyz'))).toHaveText('Plain text', { timeout: 15_000 });
    });
  });
}

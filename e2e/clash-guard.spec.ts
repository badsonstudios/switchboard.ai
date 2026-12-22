// The AI and the user in one file (E43 step 6a, issue 2106, §5.37).
//
// The rules have unit tests (`edit-buffer`, `file-watch`, `file-writers`,
// `ipc`), on a stand-in for Monaco and a pretend disk. What only the real app
// can show: a session's own write, its hook, the real watcher, the real text
// model and the bar, joined up, in the main window and in a popped-out one.
//
// The fake CLI does the writing: `!write <file> <text>` writes the file and
// fires the `PostToolUse` hook the real one fires after a Write; `!shellwrite`
// is the same file written by a shell command, whose hook names no file.
//
// Every test runs at 1008x700, the size the Windows CI screen really gives.
import { test, expect, Page, Locator } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import {
  clickClosingItsWindow,
  findFile,
  launchApp,
  LaunchedApp,
  LaunchOptions,
  skipPopoutOnLinux,
  streamPrompter,
  tempProjectFolder,
} from './fixtures/app';

const FILE = 'ledger.txt';
const LOADED = 'one\r\ntwo\r\nthree\r\n';

const treeRow = (w: Page, name: string): Locator =>
  w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name });
const tab = (w: Page, name = FILE): Locator => w.locator('.dv-tab').filter({ hasText: name });
const dot = (w: Page, name = FILE): Locator => tab(w, name).getByTestId('editor-tab-dirty');
const editor = (w: Page, name = FILE): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: name }) });
const lines = (pane: Locator): Locator => pane.locator('[data-testid="doc-source"] .view-lines');
const bar = (pane: Locator): Locator => pane.getByTestId('doc-clash');
const save = (page: Page): Promise<void> => page.keyboard.press('Control+s');

type Stash = typeof globalThis & { __sbAsked?: string[] };

test.describe('the AI changes a file that is being edited (issue 2106)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  interface Booted {
    w: Page;
    file: string;
    /** the card's name, which is the folder's */
    session: string;
    /** have the session write the file, as its AI would */
    prompt: (text: string) => Promise<void>;
  }

  async function boot(opts: LaunchOptions = {}, text = LOADED): Promise<Booted> {
    const folder = tempProjectFolder();
    const file = path.join(folder, FILE);
    fs.writeFileSync(file, text);
    a = await launchApp({
      seedFolder: folder,
      ...opts,
      env: { SWITCHBOARD_EDIT_FILES: '1', SWITCHBOARD_FAKE_PROVIDER: 'stream', ...opts.env },
    });
    const w = a.window;
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMaximized()) win.unmaximize();
      win.setContentSize(1008, 700);
    });
    await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
    await w.locator('[data-activity-view="explorer"]').click();
    await expect(w.locator('[data-testid="file-tree"]')).toHaveAttribute('data-root', folder, { timeout: 15_000 });
    const session = path.basename(folder);
    const send = streamPrompter(a);
    return { w, file, session, prompt: (p) => send(session, p) };
  }

  async function open(w: Page, name = FILE): Promise<Locator> {
    await treeRow(w, name).click();
    const pane = editor(w, name);
    await expect(lines(pane)).toBeVisible({ timeout: 15_000 });
    return pane;
  }

  async function typeAt(page: Page, pane: Locator, text: string, typed: string): Promise<void> {
    await pane.locator('.view-line', { hasText: text }).click();
    await page.keyboard.press('Home');
    await page.keyboard.type(typed);
    await expect(lines(pane)).toContainText(typed);
  }

  const onDisk = (file: string): string => fs.readFileSync(file, 'utf8');

  test('the bar names the session; Keep mine and Take theirs each do what they say', async () => {
    const { w, file, session, prompt } = await boot();
    const pane = await open(w);
    await typeAt(w, pane, 'two', 'MINE ');

    await prompt(`!write ${FILE} the AI wrote this`);
    await expect(bar(pane)).toContainText(`${session} changed this file while you were editing.`, { timeout: 15_000 });
    await expect(lines(pane)).toContainText('MINE two');
    expect(onDisk(file)).toBe('the AI wrote this');

    // the whole bar is on screen in a narrow panel: nothing cut off or pushed out
    const box = (await pane.boundingBox())!;
    for (const part of [bar(pane), pane.getByTestId('doc-keep-mine'), pane.getByTestId('doc-take-theirs')]) {
      const b = (await part.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(box.x - 1);
      expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 1);
    }
    expect(await bar(pane).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

    // Keep mine: the file is written by the next save and not before
    await pane.getByTestId('doc-keep-mine').click();
    await expect(bar(pane)).toHaveCount(0);
    await expect(dot(w)).toBeVisible();
    expect(onDisk(file)).toBe('the AI wrote this');
    await save(w);
    await expect(dot(w)).toHaveCount(0);
    expect(onDisk(file)).toBe('one\r\nMINE two\r\nthree\r\n');
    await expect(bar(pane)).toHaveCount(0);

    // Take theirs: the typing goes, and one Undo has it back
    await typeAt(w, pane, 'three', 'MORE ');
    await prompt(`!write ${FILE} the AI wrote this too`);
    await expect(bar(pane)).toContainText(session, { timeout: 15_000 });
    await pane.getByTestId('doc-take-theirs').click();
    await expect(bar(pane)).toHaveCount(0);
    await expect(lines(pane)).toHaveText('the AI wrote this too');
    await expect(dot(w)).toHaveCount(0);
    expect(onDisk(file)).toBe('the AI wrote this too');
    // the keyboard is already in the text
    await w.keyboard.press('Control+z');
    await expect(lines(pane)).toContainText('MORE three');
    await expect(dot(w)).toBeVisible();
    await expect(bar(pane)).toHaveCount(0);
    expect(onDisk(file)).toBe('the AI wrote this too');

    // taken again, and the session goes on writing: Undo still gets there
    await w.keyboard.press('Control+y');
    await expect(dot(w)).toHaveCount(0);
    await prompt(`!write ${FILE} and it went on`);
    await expect(lines(pane)).toHaveText('and it went on', { timeout: 15_000 });
    await expect(dot(w)).toHaveCount(0);
    await w.keyboard.press('Control+z');
    await expect(lines(pane)).toHaveText('the AI wrote this too');
    await w.keyboard.press('Control+z');
    await expect(lines(pane)).toContainText('MORE three');
    expect(onDisk(file)).toBe('and it went on');
  });

  test('a change nobody owns up to names nobody, and Keep mine is only about the version it was shown', async () => {
    const { w, file, session, prompt } = await boot();
    const pane = await open(w);
    await typeAt(w, pane, 'one', 'MINE ');

    await prompt(`!shellwrite ${FILE} from a shell command`);
    await expect(bar(pane)).toContainText('This file changed on disk while you were editing.', { timeout: 15_000 });
    await expect(bar(pane)).not.toContainText(session);
    await pane.getByTestId('doc-keep-mine').click();
    await expect(bar(pane)).toHaveCount(0);

    // changed again since: whether the save or the notice gets there first, the
    // file is not written over, and the question is asked again
    await lines(pane).click();
    fs.writeFileSync(file, 'a third version');
    await save(w);
    await expect(bar(pane)).toBeVisible({ timeout: 15_000 });
    await expect(lines(pane)).toContainText('MINE one');
    await expect(dot(w)).toBeVisible();
    expect(onDisk(file)).toBe('a third version');

    // this one was shown, so it may be replaced
    await pane.getByTestId('doc-keep-mine').click();
    await save(w);
    await expect(dot(w)).toHaveCount(0);
    expect(onDisk(file)).toBe('MINE one\r\ntwo\r\nthree\r\n');
  });

  test('replaced by a rename, twice, and deleted: the unsaved text stays through all of it', async () => {
    const { w, file } = await boot();
    const pane = await open(w);
    const renameOver = (text: string): void => {
      fs.writeFileSync(`${file}.new`, text);
      fs.renameSync(`${file}.new`, file);
    };
    // clean: followed each time, so the watch is on the name and not the old file
    renameOver('first rename');
    await expect(lines(pane)).toHaveText('first rename', { timeout: 15_000 });
    renameOver('second rename');
    await expect(lines(pane)).toHaveText('second rename', { timeout: 15_000 });

    await typeAt(w, pane, 'second', 'MINE ');
    renameOver('third rename');
    await expect(bar(pane)).toBeVisible({ timeout: 15_000 });

    fs.rmSync(file);
    await expect(pane.getByTestId('doc-gone')).toContainText('unsaved', { timeout: 15_000 });
    await expect(bar(pane)).toHaveCount(0);
    await expect(lines(pane)).toContainText('MINE second rename');
    await expect(dot(w)).toBeVisible();

    fs.writeFileSync(file, 'back again');
    await expect(bar(pane)).toBeVisible({ timeout: 15_000 });
    await expect(pane.getByTestId('doc-gone')).toHaveCount(0);
    await expect(lines(pane)).toContainText('MINE second rename');
    expect(onDisk(file)).toBe('back again');
  });

  for (const editing of ['1', '']) {
    test(`with editing ${editing ? 'on' : 'off'}, a file with nothing unsaved reloads where it is`, async () => {
      const numbered = (first: string): string =>
        [first, ...Array.from({ length: 199 }, (_v, i) => `line ${i + 2}`)].join('\n');
      const { w, file, session, prompt } = await boot({ env: { SWITCHBOARD_EDIT_FILES: editing } }, numbered('line 1'));
      const pane = await open(w);
      await pane.locator('.view-line').first().click();
      for (let i = 0; i < 4; i += 1) await w.keyboard.press('PageDown');
      await w.keyboard.press('Home');
      await w.keyboard.press('ArrowRight');
      await w.keyboard.press('ArrowRight');
      const where = pane.getByTestId('doc-position');
      await expect(where).toContainText('3');
      const place = (await where.textContent())!;
      const top = (): Promise<string | null> => pane.locator('.view-line').first().textContent();
      const firstShown = await top();
      expect(place).not.toMatch(/\b1\b.*\b3\b/);

      // the marker is in the part on screen, so seeing it is seeing the reload
      const shown = Number(/\d+/.exec(place)![0]);
      fs.writeFileSync(file, numbered('line 1').replace(`line ${shown}\n`, `line ${shown} from outside\n`));
      await expect(lines(pane)).toContainText('from outside', { timeout: 15_000 });
      await expect(where).toHaveText(place);
      expect(await top()).toBe(firstShown);
      await expect(bar(pane)).toHaveCount(0);
      await expect(dot(w)).toHaveCount(0);

      // and the same for the session's own write
      await prompt(`!write ${FILE} short now`);
      await expect(lines(pane)).toHaveText('short now', { timeout: 15_000 });
      await expect(bar(pane)).toHaveCount(0);

      // its turn over, that session's card is the active panel; the keyboard is
      // still here, and so is what a key does
      await expect(w.locator('.dv-active-group .dv-active-tab')).toContainText(session, { timeout: 15_000 });
      await w.keyboard.press('Control+f');
      await expect(pane.locator('.find-widget.visible')).toBeVisible();
    });
  }

  test('in a popped-out panel the bar is there too, and works there', async () => {
    skipPopoutOnLinux();
    const { w, file, session, prompt } = await boot();
    await open(w);
    const button = editor(w).getByTestId('doc-popout');
    if (await button.isVisible()) await button.click();
    else {
      await editor(w).getByTestId('doc-more').click();
      await w.getByRole('menu', { name: 'More document options' }).getByText(/own window/i).click();
    }
    const popouts = (): Page[] => a!.app.windows().filter((p) => p.url().includes('popout.html'));
    await expect.poll(() => popouts().length, { timeout: 15_000 }).toBe(1);
    const page = popouts()[0];
    const out = editor(page);
    await expect(lines(out)).toBeVisible({ timeout: 15_000 });

    await typeAt(page, out, 'two', 'MINE ');
    await prompt(`!write ${FILE} the AI wrote this`);
    await expect(bar(out)).toContainText(session, { timeout: 15_000 });
    // closing its window brings the panel, the text and the question back
    await clickClosingItsWindow(out.getByTestId('doc-popout'));
    const back = editor(w);
    await expect(lines(back)).toContainText('MINE two', { timeout: 15_000 });
    await expect(bar(back)).toContainText(session);
    await back.getByTestId('doc-take-theirs').click();
    await expect(lines(back)).toHaveText('the AI wrote this');
    await expect(dot(w)).toHaveCount(0);
    expect(onDisk(file)).toBe('the AI wrote this');
  });

  test('quitting with the question open: Save cannot answer it, so the app stays; the watch ends with the panel', async () => {
    const { w, file, prompt } = await boot({ env: { SWITCHBOARD_NO_QUIT_CONFIRM: '' } });
    const pane = await open(w);
    await typeAt(w, pane, 'one', 'MINE ');
    await prompt(`!write ${FILE} the AI wrote this`);
    await expect(bar(pane)).toBeVisible({ timeout: 15_000 });

    // "Save all" in the box that asks on the way out
    await a!.app.evaluate(({ dialog }) => {
      const g = globalThis as Stash;
      g.__sbAsked = [];
      dialog.showMessageBoxSync = (...args: unknown[]) => {
        const o = (args.length > 1 ? args[1] : args[0]) as { message?: string; detail?: string };
        g.__sbAsked!.push(`${o?.message ?? ''} ${o?.detail ?? ''}`);
        return 0;
      };
    });
    await a!.app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows()[0]?.close());
    await expect
      .poll(() => a!.app.evaluate(() => (globalThis as Stash).__sbAsked?.[0] ?? ''), { timeout: 15_000 })
      .toContain(FILE);
    await expect(bar(pane)).toBeVisible();
    await expect(lines(pane)).toContainText('MINE one');
    expect(onDisk(file)).toBe('the AI wrote this');

    await pane.getByTestId('doc-take-theirs').click();
    await expect(dot(w)).toHaveCount(0);
    const closes = (): number => {
      const log = findFile(a!.home, 'switchboard.log');
      return log ? [...fs.readFileSync(log, 'utf8').matchAll(/"msg":"fs watch closed"/g)].length : 0;
    };
    const before = closes();
    await tab(w).click({ button: 'middle' });
    await expect(tab(w)).toHaveCount(0);
    await expect.poll(closes, { timeout: 15_000 }).toBe(before + 1);
  });
});

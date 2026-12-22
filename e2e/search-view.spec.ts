// The Search view (E43 step 7b, issue 2094, §5.37), in the real app.
//
// The options, the caps, the refusals and the late answers have unit tests, with
// the real ripgrep where it matters. What only the real app can show:
//
//   1. the program that comes with the app is found and started, and a click on a
//      line opens the editor AT that line;
//   2. the chord arrives from the prompt box and from Monaco, with what was
//      selected in it, and the keyboard goes back where it came from;
//   3. the view keeps what it had while the Explorer is on show; and
//   4. a file with unsaved text opens where the words are now.
//
// 1008x700 is the size the Windows CI screen really gives; the last test checks
// that it all still fits at 560 high.
import { test, expect, Page, Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const numbered = (word: string): string[] => Array.from({ length: 200 }, (_, i) => `// ${word} ${i + 1}`);

function put(folder: string, name: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
  fs.writeFileSync(path.join(folder, name), text);
}

function project(name?: string): string {
  const folder = name ? path.join(tempProjectFolder(), name) : tempProjectFolder();
  fs.mkdirSync(folder, { recursive: true });
  const payout = numbered('payout');
  payout[119] = '  const heron = settle(payout);';
  put(folder, 'src/payments/PayoutHandler.cs', payout.join('\n'));
  put(folder, 'src/payments/RefundPolicy.cs', ['// refunds', 'Heron h1;', 'Heron h22;'].join('\n'));
  put(folder, 'built/PayoutHandler.cs', 'heron in what was built');
  put(folder, 'node_modules/pay/index.js', 'heron in a dependency');
  put(folder, '.gitignore', 'built/\n');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: folder, stdio: 'pipe' });
  return folder;
}

const box = (w: Page): Locator => w.getByTestId('search-input');
const status = (w: Page): Locator => w.getByTestId('search-status');
const hits = (w: Page): Locator => w.getByTestId('search-hit');
const hit = (w: Page, file: string, line: number): Locator =>
  w.locator(`[data-testid="search-hit"][data-path$="${file}"][data-line="${line}"]`);
const icon = (w: Page, id: string): Locator => w.locator(`[data-activity-view="${id}"]`);
const composer = (w: Page): Locator => w.locator('textarea.composer-box:visible').first();
const editor = (w: Page, name: string): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: name }) });
const position = (w: Page, name: string): Locator => editor(w, name).getByTestId('doc-position');
const inEditor = (w: Page, name: string): Promise<void> =>
  expect
    .poll(() => editor(w, name).evaluate((el) => el.contains(document.activeElement)), { timeout: 15_000 })
    .toBe(true);

test.describe('search across files (issue 2094)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  async function boot(folder = project(), height = 700): Promise<{ w: Page; folder: string }> {
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await a.app.evaluate(({ BrowserWindow }, h) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMaximized()) win.unmaximize();
      win.setContentSize(1008, h);
    }, height);
    await expect(composer(w)).toBeVisible({ timeout: 25_000 });
    return { w, folder };
  }

  /** type it and wait until main has said it is finished */
  async function look(w: Page, text: string): Promise<void> {
    await box(w).fill(text);
    await box(w).press('Enter');
    await expect(status(w)).toHaveAttribute('data-phase', 'done', { timeout: 20_000 });
  }

  test('a search, a click on a hit, and the editor is at that line', async () => {
    const { w } = await boot();
    await icon(w, 'search').click();
    // ready to be typed in
    await expect(box(w)).toBeFocused();
    await look(w, 'heron');
    // what git ignores and what is installed is not in it
    await expect(status(w)).toHaveText('3 lines in 2 files.');
    await expect(w.getByTestId('search-file')).toHaveCount(2);
    await expect(hits(w).locator('mark')).toHaveText(['heron', 'Heron', 'Heron']);

    await hit(w, 'PayoutHandler.cs', 120).click();
    await expect(position(w, 'PayoutHandler.cs')).toHaveText('Ln 120, Col 9', { timeout: 15_000 });
    await expect(editor(w, 'PayoutHandler.cs').locator('.view-line', { hasText: 'heron' })).toBeInViewport();
    // a second one, in a file that is only now opened, and back in the first
    await hit(w, 'RefundPolicy.cs', 3).click();
    await expect(position(w, 'RefundPolicy.cs')).toHaveText('Ln 3, Col 1', { timeout: 15_000 });
    await hit(w, 'PayoutHandler.cs', 120).click();
    await expect(position(w, 'PayoutHandler.cs')).toHaveText('Ln 120, Col 9');
  });

  test('a regular expression, a wrong one, the switches and the globs', async () => {
    const { w } = await boot();
    await icon(w, 'search').click();
    await w.getByTestId('search-regex').click();
    await look(w, 'heron h[0-9]{2}');
    await expect(hits(w)).toHaveCount(1);
    await expect(hits(w).locator('mark')).toHaveText('Heron h22');

    await look(w, 'heron (');
    await expect(w.getByTestId('search-problem')).toContainText('does not work');
    await expect(status(w)).toHaveText('');

    await w.getByTestId('search-regex').click();
    await w.getByTestId('search-matchCase').click();
    await look(w, 'heron');
    await expect(hits(w)).toHaveCount(1);
    await w.getByTestId('search-matchCase').click();
    await expect(hits(w)).toHaveCount(3);
    await w.getByTestId('search-exclude').fill('Payout*');
    await expect(hits(w)).toHaveCount(2);
    await w.getByTestId('search-exclude').fill('');
    await w.getByTestId('search-include').fill('Payout*');
    await expect(hits(w)).toHaveCount(1);
    await look(w, 'no such words');
    await expect(status(w)).toHaveText('No results.');
  });

  test('all of it by keyboard: from the prompt box and back, and out of a file with what is selected', async () => {
    const { w } = await boot();
    await composer(w).click();
    await w.keyboard.type('half a prompt');
    await w.keyboard.press(`${MOD}+Shift+F`);
    await expect(box(w)).toBeFocused();
    await w.keyboard.type('heron');
    await expect(status(w)).toHaveText('3 lines in 2 files.', { timeout: 20_000 });
    // Escape goes back to where it was, with nothing lost
    await w.keyboard.press('Escape');
    await expect(composer(w)).toBeFocused();
    await expect(composer(w)).toHaveValue('half a prompt');

    await w.keyboard.press(`${MOD}+Shift+F`);
    await expect(box(w)).toBeFocused();
    await w.keyboard.press('ArrowDown');
    await expect(w.getByTestId('search-results')).toBeFocused();
    await w.keyboard.press('ArrowDown');
    await w.keyboard.press('Enter');
    await inEditor(w, 'PayoutHandler.cs');
    await expect(position(w, 'PayoutHandler.cs')).toHaveText('Ln 120, Col 9', { timeout: 15_000 });

    // select some of the line and ask again: it is in the box
    for (let i = 0; i < 'heron ='.length; i += 1) await w.keyboard.press('Shift+ArrowRight');
    await expect(position(w, 'PayoutHandler.cs')).toHaveText('Ln 120, Col 16');
    await w.keyboard.press(`${MOD}+Shift+F`);
    await expect(box(w)).toBeFocused();
    await expect(box(w)).toHaveValue('heron =');
    await expect(status(w)).toHaveText('1 line in 1 file.', { timeout: 20_000 });
    await w.keyboard.press('Escape');
    await inEditor(w, 'PayoutHandler.cs');
  });

  test('it is all still there after the Explorer, and from the command palette', async () => {
    const { w } = await boot();
    await icon(w, 'search').click();
    await look(w, 'heron');
    await w.getByTestId('search-file').filter({ hasText: 'PayoutHandler' }).click();
    await expect(hits(w)).toHaveCount(2);
    await icon(w, 'explorer').click();
    await expect(box(w)).toHaveCount(0);

    await composer(w).click();
    await w.keyboard.press(`${MOD}+Shift+P`);
    await w.keyboard.type('search across files');
    await w.keyboard.press('Enter');
    await expect(box(w)).toBeFocused();
    await expect(box(w)).toHaveValue('heron');
    await expect(hits(w)).toHaveCount(2);
    await expect(status(w)).toHaveText('3 lines in 2 files.');
  });

  test('every open session’s folder', async () => {
    const { w } = await boot(project('first-project'));
    const second = project('second-project');
    put(second, 'only-here.txt', 'a heron of its own');
    await a!.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, second);
    await w.locator('[data-rail-add-session]').click();
    await expect(w.locator('.dv-tab').filter({ hasText: 'second-project' }).first()).toBeVisible({ timeout: 25_000 });

    await icon(w, 'search').click();
    await expect(w.getByTestId('search-where-name')).toHaveText('second-project', { timeout: 15_000 });
    await look(w, 'heron');
    await expect(status(w)).toHaveText('4 lines in 3 files.');
    await w.getByTestId('search-where').click();
    await w.locator('[data-group-menu-item="every-open-session"]').click();
    await expect(status(w)).toHaveText('7 lines in 5 files.', { timeout: 20_000 });
    await expect(w.getByTestId('search-file').filter({ hasText: 'first-project' })).toHaveCount(2);
  });

  test('a file with unsaved text opens where the words are now, and says it was not searched', async () => {
    const { w } = await boot();
    await icon(w, 'search').click();
    await look(w, 'heron');
    await hit(w, 'PayoutHandler.cs', 120).click();
    await expect(position(w, 'PayoutHandler.cs')).toHaveText('Ln 120, Col 9', { timeout: 15_000 });
    await editor(w, 'PayoutHandler.cs').locator('.view-line', { hasText: 'heron' }).click();
    await w.keyboard.press(`${MOD}+Home`);
    await w.keyboard.type('new');
    await w.keyboard.press('Enter');
    await w.keyboard.press('Enter');
    await expect(w.getByTestId('search-unsaved')).toBeVisible();
    await expect(status(w)).toContainText('1 open file has unsaved text');
    await hit(w, 'PayoutHandler.cs', 120).click();
    await expect(position(w, 'PayoutHandler.cs')).toHaveText('Ln 122, Col 9');
    // saved, so the note goes, and "search again" has the new line number
    await w.keyboard.press(`${MOD}+Shift+F`);
    await w.keyboard.press('Escape');
    await editor(w, 'PayoutHandler.cs').locator('.view-line', { hasText: 'heron' }).click();
    await w.keyboard.press(`${MOD}+S`);
    await expect(w.getByTestId('search-unsaved')).toHaveCount(0, { timeout: 15_000 });
    await w.getByTestId('search-again').click();
    await expect(hit(w, 'PayoutHandler.cs', 122)).toBeVisible({ timeout: 20_000 });
  });

  /** a project with two files at its top that have the word, and the search for it done */
  async function withTwo(): Promise<{ w: Page; folder: string; row: (name: string) => Locator; field: Locator }> {
    const folder = project();
    put(folder, 'one.txt', 'egret 1\nplain\negret 3');
    put(folder, 'two.txt', 'egret in two');
    const { w } = await boot(folder);
    await icon(w, 'search').click();
    await look(w, 'egret');
    await expect(status(w)).toHaveText('3 lines in 2 files.');
    const row = (name: string): Locator => w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name });
    return { w, folder, row, field: w.getByTestId('file-tree-name') };
  }

  test('a file renamed in the Explorer opens under its new name, and one deleted elsewhere says so', async () => {
    const { w, folder, row, field } = await withTwo();
    await hit(w, 'one.txt', 3).click();
    await expect(position(w, 'one.txt')).toHaveText('Ln 3, Col 1', { timeout: 15_000 });
    await icon(w, 'explorer').click();
    await row('one.txt').press('F2');
    await field.pressSequentially('uno');
    await field.press('Enter');
    // at once, while the rename may still be on its way
    await icon(w, 'search').click();
    await expect(hit(w, 'uno.txt', 1)).toBeVisible({ timeout: 15_000 });
    await expect(hit(w, 'one.txt', 1)).toHaveCount(0);
    await hit(w, 'uno.txt', 1).click();
    await expect(position(w, 'uno.txt')).toHaveText('Ln 1, Col 1', { timeout: 15_000 });
    // the tab that was open, and no second one
    await expect(w.locator('[data-editor-stripe]')).toHaveCount(1);

    // nobody told the app about this one
    fs.rmSync(path.join(folder, 'two.txt'));
    await hit(w, 'two.txt', 1).click();
    await expect(editor(w, 'two.txt')).toContainText('isn\'t there any more', { timeout: 15_000 });
    await expect(editor(w, 'two.txt').locator('.view-line')).toHaveCount(0);
    await w.keyboard.press(`${MOD}+S`);
    await w.getByTestId('search-again').click();
    await expect(status(w)).toHaveText('2 lines in 1 file.', { timeout: 20_000 });
    expect(fs.existsSync(path.join(folder, 'two.txt'))).toBe(false);
    expect(fs.existsSync(path.join(folder, 'one.txt'))).toBe(false);
  });

  test('the Explorer’s keys do nothing here, and a name half typed there is given up', async () => {
    const { w, folder, row, field } = await withTwo();
    const names = (): string[] => fs.readdirSync(folder).sort();
    const before = names();
    await icon(w, 'explorer').click();
    await row('one.txt').press('F2');
    await field.pressSequentially('half');
    // the name box keeps the keys to itself: nothing is lost and nothing is taken
    await w.keyboard.press(`${MOD}+Shift+F`);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('half.txt');
    await expect(box(w)).toHaveCount(0);
    // going to Search with the mouse is going somewhere else, which gives the name up
    await icon(w, 'search').click();
    await expect(box(w)).toBeFocused();
    await expect(box(w)).toHaveValue('egret');

    await box(w).press('Home');
    await box(w).press('Delete');
    await box(w).press('F2');
    await expect(box(w)).toHaveValue('gret');
    await look(w, 'egret');
    await box(w).press('ArrowDown');
    for (const key of ['F2', 'Delete', 'Shift+F10']) await w.keyboard.press(key);
    await expect(field).toHaveCount(0);
    await expect(w.getByTestId('delete-files-dialog')).toHaveCount(0);
    await expect(w.getByTestId('file-tree-menu')).toHaveCount(0);

    await icon(w, 'explorer').click();
    await expect(row('one.txt')).toBeVisible({ timeout: 15_000 });
    await expect(field).toHaveCount(0);
    expect(names()).toEqual(before);
    // and back: nothing was asked again
    await icon(w, 'search').click();
    await expect(status(w)).toHaveText('3 lines in 2 files.');
  });

  test('from a session in its own window it comes up in the main one', async () => {
    skipPopoutOnLinux();
    const { w } = await boot();
    await w.getByTitle('Pop out into its own window').first().click();
    await expect
      .poll(() => a!.app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 15_000 })
      .toBe(1);
    const popout = a!.app.windows().find((p) => p.url().includes('popout.html'))!;
    await popout.waitForLoadState('domcontentloaded');
    // what is selected in THAT window is what is looked for
    await composer(popout).click();
    await popout.keyboard.type('heron');
    await popout.keyboard.press(`${MOD}+A`);
    await popout.keyboard.press(`${MOD}+Shift+F`);
    await expect(box(w)).toHaveValue('heron');
    await expect(box(popout)).toHaveCount(0);
    await look(w, 'heron');
    await hit(w, 'RefundPolicy.cs', 2).click();
    await expect(position(w, 'RefundPolicy.cs')).toHaveText('Ln 2, Col 1', { timeout: 15_000 });
    // and again, while the main window's keyboard is in the Search view
    await box(w).focus();
    await composer(popout).click();
    await popout.keyboard.press(`${MOD}+A`);
    await popout.keyboard.type('refunds');
    await popout.keyboard.press(`${MOD}+A`);
    await popout.keyboard.press(`${MOD}+Shift+F`);
    await expect(box(w)).toHaveValue('refunds');
    // hand the window back through its own close (the popout teardown rule)
    await popout.evaluate(() => window.close());
  });

  test('in a short window the results still have room, and scroll', async () => {
    const folder = project();
    put(folder, 'many.txt', Array.from({ length: 900 }, (_, i) => `egret ${i + 1}`).join('\n'));
    const { w } = await boot(folder, 560);
    await icon(w, 'search').click();
    await look(w, 'egret');
    await expect(status(w)).toHaveText('900 lines in 1 file.');
    const list = (await w.getByTestId('search-results').boundingBox())!;
    const size = await w.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    expect(list.height).toBeGreaterThan(100);
    expect(list.y + list.height).toBeLessThanOrEqual(size.h);
    expect(list.x + list.width).toBeLessThanOrEqual(size.w);
    // only what is on show is in the page, and the end is one key away
    expect(await hits(w).count()).toBeLessThan(80);
    await box(w).press('ArrowDown');
    await w.keyboard.press('End');
    await expect(hit(w, 'many.txt', 900)).toBeInViewport();
    // a new search from down there starts at the top
    await look(w, 'heron');
    await expect(hits(w)).toHaveCount(3);
    await look(w, 'egret');
    await expect(hit(w, 'many.txt', 1)).toBeInViewport();
    await box(w).press('ArrowDown');
    await w.keyboard.press('End');
    await w.keyboard.press('Enter');
    await expect(position(w, 'many.txt')).toHaveText('Ln 900, Col 1', { timeout: 15_000 });
  });
});

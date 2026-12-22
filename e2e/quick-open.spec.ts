// Go to file (E43 step 7a, issue 2093, §5.37), in the real app.
//
// What matches a few letters and in what order, the bounds and the refusals all
// have unit tests. What only the real app can show:
//
//   1. the chord arrives with the keyboard in the prompt box and in Monaco;
//   2. the list comes from the real main process and the real git, and what git
//      ignores is not in it;
//   3. a line is really gone to, in a viewer that is only now being built and in
//      one that is already open behind another tab; and
//   4. "to the side" is a second group on screen, beside the first.
//
// Every test runs at 1008x700, the size the Windows CI screen really gives.
import { test, expect, Page, Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const numbered = (word: string): string =>
  Array.from({ length: 200 }, (_, i) => `// ${word} ${i + 1}`).join('\n');

function project(): string {
  const folder = tempProjectFolder();
  const put = (name: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), text);
  };
  put('src/payments/PayoutHandler.cs', numbered('payout'));
  put('src/payments/RefundPolicy.cs', numbered('refund'));
  put('built/PayoutHandler.cs', numbered('ignored'));
  put('node_modules/pay/PayoutHandler.js', numbered('dependency'));
  put('.gitignore', 'built/\n');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: folder, stdio: 'pipe' });
  return folder;
}

const finder = (w: Page): Locator => w.getByTestId('quick-open');
const rows = (w: Page): Locator => w.getByTestId('quick-open-row');
const composer = (w: Page): Locator => w.locator('textarea.composer-box:visible').first();
const editor = (w: Page, name: string): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: name }) });
const position = (w: Page, name: string): Locator => editor(w, name).getByTestId('doc-position');
const line = (w: Page, name: string, text: RegExp): Locator =>
  editor(w, name).locator('.view-line', { hasText: text });

test.describe('go to file (issue 2093)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  async function boot(): Promise<{ w: Page; folder: string }> {
    const folder = project();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMaximized()) win.unmaximize();
      win.setContentSize(1008, 700);
    });
    await expect(composer(w)).toBeVisible({ timeout: 25_000 });
    return { w, folder };
  }

  async function goTo(w: Page, typed: string, keys = 'Enter'): Promise<void> {
    await w.keyboard.press(`${MOD}+P`);
    await expect(finder(w)).toBeVisible();
    await w.keyboard.type(typed);
    await expect(rows(w).first()).toBeVisible({ timeout: 15_000 });
    await w.keyboard.press(keys);
    await expect(finder(w)).toHaveCount(0);
  }

  test('Ctrl+P, type, Enter: from the prompt box, and what git ignores is never offered', async () => {
    const { w, folder } = await boot();
    await composer(w).click();
    await w.keyboard.type('half a prompt');
    await w.keyboard.press(`${MOD}+P`);
    await expect(finder(w)).toHaveAttribute('data-folder', folder);
    await expect(w.getByTestId('quick-open-input')).toBeFocused();

    await w.keyboard.type('pyhand');
    await expect(rows(w)).toHaveCount(1, { timeout: 15_000 });
    await expect(rows(w)).toHaveAttribute('data-path', 'src/payments/PayoutHandler.cs');
    // the letters that matched are the bold ones
    expect((await rows(w).locator('strong').allTextContents()).join('')).toBe('PyHand');

    // Esc changes nothing and gives the prompt box back
    await w.keyboard.press('Escape');
    await expect(finder(w)).toHaveCount(0);
    await expect(composer(w)).toBeFocused();
    await expect(composer(w)).toHaveValue('half a prompt');

    await goTo(w, 'pyhand');
    await expect(line(w, 'PayoutHandler.cs', /payout.1$/)).toBeVisible({ timeout: 15_000 });
    await expect(w.locator('[data-editor-stripe]')).toHaveCount(1);
    // the box is gone, so the keyboard goes to the file it opened
    await expect
      .poll(() => w.evaluate(() => !!document.activeElement?.closest('[data-testid=document-viewer]')))
      .toBe(true);
  });

  test(':line goes there in a new file, and in one already open behind another tab', async () => {
    const { w } = await boot();
    await goTo(w, 'payout:120:4');
    await expect(position(w, 'PayoutHandler.cs')).toHaveText('Ln 120, Col 4', { timeout: 15_000 });
    await expect(line(w, 'PayoutHandler.cs', /payout.120$/)).toBeInViewport();

    // from inside an open file, whose keys are Monaco's
    await line(w, 'PayoutHandler.cs', /payout.120$/).click();
    await goTo(w, 'refund');
    await expect(line(w, 'RefundPolicy.cs', /refund.1$/)).toBeVisible({ timeout: 15_000 });

    // the first one is behind this one now
    await goTo(w, 'payout:35');
    await expect(position(w, 'PayoutHandler.cs')).toHaveText('Ln 35, Col 1');
    await expect(line(w, 'PayoutHandler.cs', /payout.35$/)).toBeInViewport();
    // the keyboard came with it: the arrow moves THIS file's cursor
    await w.keyboard.press('ArrowDown');
    await expect(position(w, 'PayoutHandler.cs')).toHaveText('Ln 36, Col 1');
    await expect(w.locator('[data-editor-stripe]')).toHaveCount(2);

    // both have been opened, so both are offered before anything is typed
    await w.keyboard.press(`${MOD}+P`);
    await expect(rows(w).nth(0)).toHaveAttribute('data-path', 'src/payments/PayoutHandler.cs');
    await expect(rows(w).nth(1)).toHaveAttribute('data-path', 'src/payments/RefundPolicy.cs');
    await expect(rows(w).nth(0)).toContainText('recently opened');
  });

  test('Ctrl+Enter opens beside the files that are open, and moves one that is open already', async () => {
    const { w } = await boot();
    const x = async (name: string): Promise<number> => (await editor(w, name).boundingBox())!.x;
    await goTo(w, 'payout');
    await expect(editor(w, 'PayoutHandler.cs')).toBeVisible({ timeout: 15_000 });
    await goTo(w, 'refund', `${MOD}+Enter`);
    await expect(editor(w, 'RefundPolicy.cs')).toBeVisible({ timeout: 15_000 });
    // both on screen at once, and the session with them
    await expect(editor(w, 'PayoutHandler.cs')).toBeVisible();
    await expect(composer(w)).toBeVisible();
    expect(await x('RefundPolicy.cs')).toBeGreaterThan(await x('PayoutHandler.cs'));

    // a third lands in the first group's strip, then moves over: no third group
    await goTo(w, 'readme');
    const groups = await w.locator('.dv-groupview:visible').count();
    await goTo(w, 'readme', `${MOD}+Enter`);
    await expect(editor(w, 'README.md')).toBeVisible();
    await expect(w.locator('[data-editor-stripe]')).toHaveCount(3);
    expect(await w.locator('.dv-groupview:visible').count()).toBe(groups);
  });

  test('the Explorer’s box searches the folder on show', async () => {
    const { w, folder } = await boot();
    await w.locator('[data-activity-view="explorer"]').click();
    const box = w.getByTestId('explorer-go-to-file');
    await expect(box).toBeEnabled({ timeout: 15_000 });
    await box.click();
    await expect(finder(w)).toHaveAttribute('data-folder', folder);
    await expect(rows(w).first()).toBeVisible({ timeout: 15_000 });
    // it all fits the smallest window CI has
    const at = (await finder(w).boundingBox())!;
    const size = await w.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(size.w);
    expect(at.y + at.height).toBeLessThanOrEqual(size.h);
    await rows(w).filter({ hasText: 'RefundPolicy' }).click();
    await expect(editor(w, 'RefundPolicy.cs')).toBeVisible({ timeout: 15_000 });
  });

  test('from the command palette too, and Esc gives the prompt box back', async () => {
    const { w } = await boot();
    await composer(w).click();
    await w.keyboard.press(`${MOD}+Shift+P`);
    await w.keyboard.type('go to file');
    await w.keyboard.press('Enter');
    await expect(finder(w)).toBeVisible();
    await w.keyboard.press('Escape');
    await expect(finder(w)).toHaveCount(0);
    await expect(composer(w)).toBeFocused();
  });

  test('from a session in its own window it opens in the main one, on that session’s folder', async () => {
    skipPopoutOnLinux();
    const { w, folder } = await boot();
    await w.getByTitle('Pop out into its own window').first().click();
    await expect
      .poll(() => a!.app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 15_000 })
      .toBe(1);
    const popout = a!.app.windows().find((p) => p.url().includes('popout.html'))!;
    await popout.waitForLoadState('domcontentloaded');
    await composer(popout).click();
    await popout.keyboard.press(`${MOD}+P`);
    await expect(finder(w)).toHaveAttribute('data-folder', folder);
    await expect(finder(popout)).toHaveCount(0);
    await w.getByTestId('quick-open-input').fill('refund');
    await expect(rows(w)).toHaveCount(1, { timeout: 15_000 });
    await w.getByTestId('quick-open-input').press('Enter');
    await expect(editor(w, 'RefundPolicy.cs')).toBeVisible({ timeout: 15_000 });
    // hand the window back through its own close (the popout teardown rule)
    await popout.evaluate(() => window.close());
  });
});

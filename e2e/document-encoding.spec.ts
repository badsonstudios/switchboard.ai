// A file saved in an old Windows encoding, end to end (issue 2022).
//
// The unit tests own the detector and the read; what only the real app can
// show is the status bar under the text (it was the header until issue 2086):
// that the guess is NAMED there at the narrowest window CI gives us, that the
// menu opens and re-decodes in place, that a UTF-8 file offers no choice, that
// the file on disk is never touched, and that all of it holds in a popped-out
// window (a second document).
//
// Every non-ASCII byte and character here is built from a code point: a spec
// that relies on its own bytes surviving an editor and git is a test of those.
import { test, expect, Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, onTestDisplay, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';

const cp = (...points: number[]): string => String.fromCodePoint(...points);
const ascii = (s: string): number[] => [...Buffer.from(s, 'ascii')];

/**
 * "# Legacy notes / He said “hello” — it’s café. / [plain](plain.md)" as
 * Windows-1252 wrote it: 0x93 0x94 are the curly quotes, 0x97 the dash, 0x92
 * the apostrophe, 0xE9 the é.
 */
const LEGACY_BYTES = Buffer.from([
  ...ascii('# Legacy notes\n\nHe said '),
  0x93,
  ...ascii('hello'),
  0x94,
  0x20,
  0x97,
  ...ascii(' it'),
  0x92,
  ...ascii('s caf'),
  0xe9,
  ...ascii('.\n\n[the plain one](plain.md)\n'),
]);
/** the sentence as Windows-1252 reads it */
const AS_1252 = `He said ${cp(0x201c)}hello${cp(0x201d)} ${cp(0x2014)} it${cp(0x2019)}s caf${cp(0xe9)}.`;
/** ...and as Windows-1251 does: the punctuation is shared, 0xE9 is "й" */
const AS_1251 = `He said ${cp(0x201c)}hello${cp(0x201d)} ${cp(0x2014)} it${cp(0x2019)}s caf${cp(0x439)}.`;

function project(): { folder: string; doc: string } {
  const folder = tempProjectFolder();
  const doc = path.join(folder, 'legacy.md');
  fs.writeFileSync(doc, LEGACY_BYTES);
  fs.writeFileSync(path.join(folder, 'plain.md'), `# Plain\n\nUTF-8 caf${cp(0xe9)}.\n`, 'utf8');
  return { folder, doc };
}

const viewer = (w: Page) => w.locator('[data-testid="document-viewer"]');
const chip = (w: Page) => viewer(w).locator('[data-testid="doc-encoding"]');
const prose = (w: Page) => viewer(w).locator('[data-testid="doc-rendered"] p').first();
const menu = (w: Page) => w.locator('[data-testid="doc-encoding-menu"]');
const item = (w: Page, id: string) => menu(w).locator(`[data-group-menu-item="${id}"]`);

/**
 * Where the header's and the status bar's items end against where the pane
 * does, per item (#1408's measure, kept here so this spec stands alone): a flex
 * row's own `scrollWidth` hides what its children wanted. And the chip itself
 * whole, not clipped: its text is the point of it.
 */
async function rowsFit(w: Page): Promise<{ edge: number; worst: number; chipClipped: boolean; chipRight: number }> {
  return w.evaluate(() => {
    const pane = document.querySelector('[data-testid="document-viewer"]') as HTMLElement;
    const rights = [...pane.querySelectorAll('.doc-header button, .doc-status-item')]
      .map((b) => b.getBoundingClientRect())
      .filter((r) => r.width > 0)
      .map((r) => r.right);
    const c = pane.querySelector('.doc-status [data-testid="doc-encoding"]') as HTMLElement;
    return {
      edge: pane.getBoundingClientRect().right,
      worst: Math.max(...rights),
      chipClipped: c.scrollWidth > c.clientWidth + 1,
      chipRight: c.getBoundingClientRect().right,
    };
  });
}

test.describe('a file that is not UTF-8 (issue 2022)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('the guess is named under the text, the menu re-decodes, UTF-8 has no other reading, the file is untouched', async () => {
    const { folder, doc } = project();
    a = await launchApp({ seedFolder: folder, seedDocument: doc });
    const w = a.window;

    // read as Windows-1252: curly quotes, not replacement glyphs
    await expect(prose(w)).toHaveText(AS_1252);
    await expect(viewer(w)).not.toContainText(cp(0xfffd));
    await expect(chip(w)).toHaveText(/Windows-1252/);
    await expect(chip(w)).toHaveAttribute('data-encoding-source', 'detected');

    // ...and in the bar whole at the narrowest window CI gives us. Windows
    // CI's screen is ~1024 wide and its window opens at 1008, so ask for 1024
    // and assert at whatever was applied.
    const box = onTestDisplay(a, { x: 20, y: 20, width: 1024, height: 768 });
    await a.app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0]?.setBounds(b), box);
    const applied = await a.app.evaluate(
      ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getContentSize()[0] ?? -1
    );
    await expect.poll(() => w.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(applied + 2);
    await expect
      .poll(async () => {
        const f = await rowsFit(w);
        return f.worst <= f.edge + 0.5 && f.chipRight <= f.edge + 0.5 && !f.chipClipped;
      })
      .toBe(true);
    const fit = await rowsFit(w);
    expect(fit.worst, `at ${applied}px: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(fit.edge + 0.5);
    expect(fit.chipClipped, `at ${applied}px: ${JSON.stringify(fit)}`).toBe(false);

    // the menu, by mouse: the guess is the checked one
    await chip(w).click();
    await expect(menu(w)).toBeVisible();
    // the bar is at the bottom of the window: the menu is still all on screen
    const box2 = (await menu(w).boundingBox())!;
    expect(box2.y).toBeGreaterThanOrEqual(0);
    expect(box2.y + box2.height).toBeLessThanOrEqual((await w.evaluate(() => window.innerHeight)) + 1);
    await expect(item(w, 'windows-1252')).toHaveAttribute('aria-checked', 'true');
    await expect(item(w, 'shift_jis')).toContainText('Japanese');
    await item(w, 'windows-1251').click();
    await expect(menu(w)).toHaveCount(0);
    await expect(prose(w)).toHaveText(AS_1251);
    await expect(chip(w)).toHaveText(/Windows-1251/);
    await expect(chip(w)).toHaveAttribute('data-encoding-source', 'chosen');

    // ...and by keyboard, back to the guess; Escape hands focus back
    await chip(w).focus();
    await w.keyboard.press('Enter');
    await expect(menu(w)).toBeVisible();
    await w.keyboard.press('Escape');
    await expect(menu(w)).toHaveCount(0);
    await expect(chip(w)).toBeFocused();
    await w.keyboard.press('Enter');
    await item(w, 'windows-1252').focus();
    await w.keyboard.press('Enter');
    await expect(prose(w)).toHaveText(AS_1252);

    // read-only display: whatever was picked, the bytes on disk are the same
    expect(fs.readFileSync(doc).equals(LEGACY_BYTES)).toBe(true);

    // a UTF-8 file has one reading: it can be saved differently, not read differently
    await viewer(w).getByText('the plain one').click();
    await expect(viewer(w).locator('[data-testid="doc-rendered"] h1')).toHaveText('Plain');
    await expect(chip(w)).toHaveText(/^UTF-8/);
    await chip(w).click();
    await expect(menu(w)).toContainText('Save as UTF-8 with BOM');
    await expect(item(w, 'windows-1252')).toHaveCount(0);
  });

  test('in a popped-out window: the choice comes along and the menu works there', async () => {
    skipPopoutOnLinux();
    const { folder, doc } = project();
    a = await launchApp({ seedFolder: folder, seedDocument: doc });
    const w = a.window;
    await expect(prose(w)).toHaveText(AS_1252);
    await chip(w).click();
    await item(w, 'windows-1251').click();
    await expect(prose(w)).toHaveText(AS_1251);

    await viewer(w).locator('[data-testid="doc-popout"]').click();
    await expect
      .poll(() => a.app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 15_000 })
      .toBe(1);
    const popout = a.app.windows().find((p) => p.url().includes('popout.html'))!;
    await popout.waitForLoadState('domcontentloaded');
    // remounted in a second document, and still in the encoding chosen
    await expect(prose(popout)).toHaveText(AS_1251, { timeout: 15_000 });
    await expect(chip(popout)).toHaveText(/Windows-1251/);

    // the menu opens in THAT window and re-decodes there
    await chip(popout).click();
    await expect(menu(popout)).toBeVisible();
    await item(popout, 'windows-1252').click();
    await expect(prose(popout)).toHaveText(AS_1252);
    await expect(chip(popout)).toHaveText(/Windows-1252/);

    // hand the window back through its own close (the popout teardown rule)
    await popout.evaluate(() => window.close());
    await expect(viewer(w)).toBeVisible({ timeout: 15_000 });
  });
});

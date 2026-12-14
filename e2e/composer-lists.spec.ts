// Issue 1669: lists and bold in the prompt box, in the real engine.
//
// `lib/composer-lists.test.ts` pins the rules and `FeedView.composer-lists`
// the wiring in jsdom. What only the real app can show: that each edit goes in
// through the browser's own editing, so Ctrl+Z takes it back like typing (jsdom
// has no editing engine); that real keys from a real keyboard reach the rules;
// and that Enter OUTSIDE a list still sends, all the way to the CLI.
//
// The window is put at about the Windows CI size first (1008 by 700) and the
// spec reads back the size it got, so it cannot pass only on a large desktop.
import { test, expect, Page } from '@playwright/test';
import path from 'path';
import { launchApp, LaunchedApp, tempProjectFolder } from './fixtures/app';

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const composer = (w: Page) => w.getByPlaceholder(/^Message .+…$/);
const prompts = (w: Page) => w.locator('.feed-prompt');
const NL = String.fromCharCode(10);
const lines = (...l: string[]): string => l.join(NL);

test.describe('lists and bold in the prompt box (issue 1669)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('Enter continues a list, Tab nests, Ctrl+B bolds, Ctrl+Z undoes, and Enter outside a list sends', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1008, 700);
    });
    const size = await w.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    test.info().annotations.push({ type: 'window', description: `${size.width}x${size.height}` });
    expect(size.width).toBeLessThan(1100);

    const box = composer(w);
    await box.click();
    await box.pressSequentially('Steps:');
    await box.press('Shift+Enter');
    await box.pressSequentially('1. read the logs');

    // Enter inside the list: the next number, nothing sent
    await box.press('Enter');
    await expect(box).toHaveValue(lines('Steps:', '1. read the logs', '2. '));
    await box.pressSequentially('fix it');
    await box.press('Enter');
    await expect(box).toHaveValue(lines('Steps:', '1. read the logs', '2. fix it', '3. '));

    // Enter on the empty item ends the list...
    await box.press('Enter');
    await expect(box).toHaveValue(lines('Steps:', '1. read the logs', '2. fix it', ''));
    // ...and Ctrl+Z takes each edit back like typing, one at a time
    await box.press('Control+z');
    await expect(box).toHaveValue(lines('Steps:', '1. read the logs', '2. fix it', '3. '));
    await box.press('Control+z');
    await expect(box).toHaveValue(lines('Steps:', '1. read the logs', '2. fix it'));
    expect(await prompts(w).count()).toBe(0);

    // Tab nests the item under the one above; Shift+Tab steps it back out
    await box.press('Tab');
    await expect(box).toHaveValue(lines('Steps:', '1. read the logs', '   1. fix it'));
    await expect(box).toBeFocused();
    await box.press('Shift+Tab');
    await expect(box).toHaveValue(lines('Steps:', '1. read the logs', '2. fix it'));

    // Ctrl+B on a selection: bold, the words still selected, Ctrl+Z undoes it
    await box.evaluate((el: HTMLTextAreaElement) => {
      const at = el.value.indexOf('logs');
      el.setSelectionRange(at, at + 4);
    });
    await box.press('Control+b');
    await expect(box).toHaveValue(lines('Steps:', '1. read the **logs**', '2. fix it'));
    expect(await box.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(
      'logs'
    );
    await box.press('Control+z');
    await expect(box).toHaveValue(lines('Steps:', '1. read the logs', '2. fix it'));
    await box.press('Control+b');
    await expect(box).toHaveValue(lines('Steps:', '1. read the **logs**', '2. fix it'));

    // end the list, then a line of plain words: Enter there SENDS
    await box.press('Control+End');
    await box.press('Enter');
    await box.press('Enter');
    await expect(box).toHaveValue(lines('Steps:', '1. read the **logs**', '2. fix it', ''));
    await box.pressSequentially('Thanks');
    await box.press('Enter');
    await expect(prompts(w)).toHaveCount(1, { timeout: 30_000 });
    await expect(box).toHaveValue('');
    // a sent prompt of several lines shows folded to its first; open it and
    // read what the fake CLI echoed back: the list and the stars, as typed
    const turn = prompts(w).first();
    await expect(turn).toContainText('Steps:');
    await turn.getByText('Steps:').click();
    await expect(turn).toContainText('1. read the **logs**');
    await expect(turn).toContainText('2. fix it');
    await expect(turn).toContainText('Thanks');
  });
});

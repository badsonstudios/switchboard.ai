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
import { launchApp, LaunchedApp, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';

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

test.describe('Shift+Enter continues a list (issue 2141)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  /** answering questions one by one: what the ticket is for */
  async function answersInOrder(p: Page): Promise<void> {
    const box = composer(p);
    await box.click();
    await box.pressSequentially('1. first answer');
    await box.press('Shift+Enter');
    await box.pressSequentially('second answer');
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1. first answer', '2. second answer', '3. '));
    await expect(box).toBeFocused();
    expect(await prompts(p).count()).toBe(0);
  }

  test('it numbers the next line, ends on its own empty number, and Ctrl+Z takes each back in one step', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    const box = composer(w);
    const empty = async (): Promise<void> => {
      await box.press('Control+a');
      await box.press('Delete');
      await expect(box).toHaveValue('');
    };

    await answersInOrder(w);
    // on the number it added and nobody filled in, it takes the number away
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1. first answer', '2. second answer', ''));
    await box.press('Control+z');
    await expect(box).toHaveValue(lines('1. first answer', '2. second answer', '3. '));
    await box.press('Control+z');
    await expect(box).toHaveValue(lines('1. first answer', '2. second answer'));

    // a new item in the middle moves the numbers below it; one Ctrl+Z for both
    const toEndOfFirst = async (): Promise<void> => {
      await box.press('Control+Home');
      await box.press('End');
    };
    await toEndOfFirst();
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1. first answer', '2. ', '3. second answer'));
    await box.press('Control+z');
    await expect(box).toHaveValue(lines('1. first answer', '2. second answer'));

    // Backspace over the new number: a plain line, and the numbers below go back
    // (undo leaves the caret where the edit was, on line 2: put it back first)
    await toEndOfFirst();
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1. first answer', '2. ', '3. second answer'));
    for (let k = 0; k < 3; k++) await box.press('Backspace');
    await box.pressSequentially('and more');
    await expect(box).toHaveValue(lines('1. first answer', 'and more', '2. second answer'));

    // a number the user chose stays on its answer
    await empty();
    await box.pressSequentially('1. yes');
    await box.press('Shift+Enter');
    for (let k = 0; k < 3; k++) await box.press('Backspace');
    await box.pressSequentially('4. no');
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1. yes', '4. no', '5. '));

    // its own empty number between items that came in as one edit goes again, and
    // after Ctrl+Z it is still known as its own (`fill` and not a paste: this
    // machine's clipboard belongs to whoever is using it)
    await box.fill(lines('1. q1', '2. q2', '3. q3'));
    await expect(box).toHaveValue(lines('1. q1', '2. q2', '3. q3'));
    await toEndOfFirst();
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1. q1', '2. ', '3. q2', '4. q3'));
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1. q1', '', '2. q2', '3. q3'));
    await box.press('Control+z');
    await expect(box).toHaveValue(lines('1. q1', '2. ', '3. q2', '4. q3'));
    await toEndOfFirst();
    await box.press('ArrowDown');
    await box.press('End');
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1. q1', '', '2. q2', '3. q3'));

    // stepping all the way back over numbers the user chose changes none of them
    await box.fill(lines('1. yes', '4. no'));
    await toEndOfFirst();
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1. yes', '2. ', '4. no'));
    for (let k = 0; k < 4; k++) await box.press('Backspace');
    await expect(box).toHaveValue(lines('1. yes', '4. no'));
    // nor does taking back one that made room, or a digit typed again
    await box.fill(lines('1. a', '2. b', '4. d'));
    await toEndOfFirst();
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1. a', '2. ', '3. b', '4. d'));
    await box.press('Home');
    await box.press('Delete');
    await box.pressSequentially('2');
    await expect(box).toHaveValue(lines('1. a', '2. ', '3. b', '4. d'));
    await box.press('End');
    await box.press('Shift+Home');
    await box.press('Shift+ArrowLeft');
    await box.press('Backspace');
    await expect(box).toHaveValue(lines('1. a', '2. b', '4. d'));

    // a list that was in order closes up when an item the app added is deleted,
    // whichever key added it
    for (const key of ['Enter', 'Shift+Enter']) {
      await box.fill(lines('1. a', '2. b', '3. c'));
      await toEndOfFirst();
      await box.press(key);
      await box.pressSequentially('x');
      await box.press(key);
      await box.pressSequentially('y');
      await expect(box).toHaveValue(lines('1. a', '2. x', '3. y', '4. b', '5. c'));
      // select the line `2. x` with its line break
      await toEndOfFirst();
      await box.press('ArrowDown');
      await box.press('Home');
      await box.press('Shift+ArrowDown');
      await box.press('Delete');
      await expect(box).toHaveValue(lines('1. a', '2. y', '3. b', '4. c'));
    }

    // numbers with no dot go back too, with words typed after the new one
    await box.fill(lines('1', '2'));
    await toEndOfFirst();
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1', '2', '3'));
    await box.pressSequentially(' foo');
    for (let k = 0; k < 6; k++) await box.press('Backspace');
    await expect(box).toHaveValue(lines('1', '2'));

    // a ticket number is not a list
    await empty();
    await box.pressSequentially('2141');
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('2141', ''));

    // a number alone on its line counts on, in the style typed
    await empty();
    await box.pressSequentially('1');
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1', '2'));
    await box.press('Control+z');
    await expect(box).toHaveValue('1');
    await box.pressSequentially('.');
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1.', '2. '));
    // take its number away, type one by hand: that one counts on
    for (let k = 0; k < 3; k++) await box.press('Backspace');
    await box.pressSequentially('2.');
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1.', '2.', '3. '));

    // not a list: a plain new line
    await empty();
    await box.pressSequentially('3 files are broken');
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('3 files are broken', ''));
    expect(await prompts(w).count()).toBe(0);
  });

  test('it does the same in a popped-out session window', async () => {
    skipPopoutOnLinux();
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    await w.getByTitle('Pop out into its own window').click();
    await expect.poll(() => a.app.windows().length, { timeout: 15_000 }).toBe(2);
    const popout = a.app.windows().find((p) => p !== w)!;
    await popout.waitForLoadState('domcontentloaded');

    await answersInOrder(popout);
    const box = composer(popout);
    await box.press('Shift+Enter');
    await expect(box).toHaveValue(lines('1. first answer', '2. second answer', ''));
    await box.press('Control+z');
    await expect(box).toHaveValue(lines('1. first answer', '2. second answer', '3. '));
  });
});

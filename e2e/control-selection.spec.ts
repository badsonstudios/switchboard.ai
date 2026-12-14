// WHAT A DRAG CAN SELECT (issue 1708).
//
// Dragging across the app's own controls used to paint the browser's blue
// text-selection highlight over them, as on a web page. One base rule in
// `theme/tokens.css` makes the controls unselectable; content (the feed, the
// prompt box, the terminal, the viewers, dialogs and error text) stays
// selectable. `tokens.selection.test.ts` pins the rule's selectors; this file
// is the half it cannot see: what Chromium actually lets a real mouse drag
// select, in the main window and in a popout, which is a second document that
// only has the rule because dockview copies the opener's stylesheets into it.
import { test, expect, Page, Locator } from '@playwright/test';
import path from 'path';
import { launchApp, LaunchedApp, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';

const PROMPT = 'these words are content and can be copied';

/** press at the left of `box`, move to its right, release — a real drag */
async function dragAcross(w: Page, el: Locator, insetStart: number, insetEnd: number): Promise<void> {
  const box = await el.boundingBox();
  expect(box, 'the element to drag across is on screen').not.toBeNull();
  const y = box!.y + box!.height / 2;
  await w.mouse.move(box!.x + insetStart, y);
  await w.mouse.down();
  await w.mouse.move(box!.x + box!.width - insetEnd, y, { steps: 12 });
  await w.mouse.up();
}

/** what the window's selection holds as text, right now */
const selectionText = (w: Page): Promise<string> => w.evaluate(() => window.getSelection()?.toString() ?? '');

const clearSelection = (w: Page): Promise<void> => w.evaluate(() => window.getSelection()?.removeAllRanges());

test.describe('controls are not selectable, content is (issue 1708)', () => {
  let a: LaunchedApp | undefined;

  test.afterEach(async () => {
    for (const p of a?.app.windows().filter((w) => w.url().includes('popout.html')) ?? []) {
      await p.evaluate(() => window.close()).catch(() => undefined);
    }
    await a?.cleanup();
    a = undefined;
  });

  test('a drag across the view tabs selects nothing; a drag across a sent prompt selects it', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });

    // --- the tab strip ---------------------------------------------------
    // From the strip row's own padding, left of the first tab, to the end of
    // the last one. Before the rule this painted every tab's label.
    const strip = w.getByTestId('view-tabs').filter({ visible: true }).first();
    await expect(strip).toBeVisible({ timeout: 25_000 });
    await clearSelection(w);
    await dragAcross(w, strip, -4, 2);
    expect((await selectionText(w)).trim()).toBe('');

    // --- the feed ----------------------------------------------------------
    // The prompt you sent is content: copying from the conversation keeps
    // working (issue 526).
    const box = w.getByPlaceholder(/^Message .+…$/);
    await box.click();
    await box.fill(PROMPT);
    await box.press('Enter');
    const sent = w.locator('[data-feed-block]').getByText(PROMPT).first();
    await expect(sent).toBeVisible({ timeout: 25_000 });
    await clearSelection(w);
    await dragAcross(w, sent, 2, 2);
    const picked = await selectionText(w);
    expect(picked.length).toBeGreaterThan(10);
    expect(PROMPT).toContain(picked.trim().slice(0, 10));

    // --- the prompt box ----------------------------------------------------
    // Text inputs keep their own selection: Select All in the box selects
    // what was typed.
    await box.fill('still editable');
    await box.press('ControlOrMeta+a');
    expect(
      await box.evaluate((el) => {
        const t = el as HTMLTextAreaElement;
        return t.value.slice(t.selectionStart, t.selectionEnd);
      })
    ).toBe('still editable');
  });

  test('a popped-out card gets the same rule', async () => {
    skipPopoutOnLinux();
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    await expect(a.window.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });

    await a.window.getByTitle('Pop out into its own window').click();
    const isPopout = (w: Page): boolean => w.url().includes('popout.html');
    await expect.poll(() => a!.app.windows().some(isPopout), { timeout: 15_000 }).toBe(true);
    const popout = a.app.windows().find(isPopout)!;

    const strip = popout.getByTestId('view-tabs').first();
    await expect(strip).toBeVisible({ timeout: 25_000 });
    // the rule arrived with the copied stylesheet: a tab computes to `none`
    await expect
      .poll(() => strip.locator('[role="tab"]').first().evaluate((el) => getComputedStyle(el).userSelect), {
        timeout: 15_000,
      })
      .toBe('none');
    await clearSelection(popout);
    await dragAcross(popout, strip, -4, 2);
    expect((await selectionText(popout)).trim()).toBe('');
  });
});

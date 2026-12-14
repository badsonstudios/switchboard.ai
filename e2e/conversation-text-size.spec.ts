// #1663 — the conversation text size, apart from the window zoom.
//
// Owner, 2026-12-14: "A conversation text size separate from window zoom, for
// the conversation and the prompt box, in Settings and on rebindable shortcuts,
// remembered, and reaching popped-out windows."
//
// WHAT THIS CAN FAIL ON: the conversation's text getting bigger while a piece of
// CHROME — the sessions-list row, and the Quiet/Normal/Firehose buttons on the
// card itself — stays exactly the size it was. A window zoom would grow both, so
// the chrome is the half of the assertion that tells the two apart. Sizes are
// RATIOS of what this run measured first, never pixel literals: Linux CI's fonts
// are wider and its window shorter.
//
// The chords go in through Playwright's keyboard, i.e. into the renderer: they
// are ordinary registry commands, unlike window zoom's, which main claims in
// `before-input-event` (`window-zoom.spec.ts` explains why that one cannot).
import { test, expect, Page, Locator } from '@playwright/test';
import path from 'path';
import {
  closeSettings,
  launchApp,
  LaunchedApp,
  openSettingsTab,
  skipPopoutOnLinux,
  streamPrompter,
  tempProjectFolder,
} from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };

const height = async (l: Locator): Promise<number> => (await l.boundingBox())!.height;
/** the prompt box's font size in px, as a number: 12 at 100% */
const composerFont = (box: Locator): Promise<number> =>
  box.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

/** A session with a few lines of prose in its conversation. */
async function withConversation(
  a: LaunchedApp,
  folder: string
): Promise<{ w: Page; title: string; prose: Locator }> {
  const w = a.window;
  const title = path.basename(folder);
  await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
  await streamPrompter(a)(title, 'Conversation text that should grow and shrink');
  const prose = w.locator('[data-feed-region] .feed-md', { hasText: 'Conversation text that' }).first();
  await expect(prose).toBeVisible({ timeout: 15_000 });
  return { w, title, prose };
}

/** Keyboard in the conversation itself — `app`-scope chords do not fire while typing. */
async function focusConversation(w: Page): Promise<void> {
  await w.locator('[data-feed-region]').first().focus();
}

test.describe('conversation text size (#1663)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('grows the conversation and the prompt box, and not the chrome', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const { w, prose } = await withConversation(a, folder);
    const box = w.getByPlaceholder(/^Message .+…$/);
    const railRow = w.locator('[data-rail-open]').first();
    const normal = w.getByRole('button', { name: 'normal' }).first();

    // today's look exactly at the default: nothing on the content, 12px box
    await expect(w.locator('[data-feed-region] > div').first()).not.toHaveAttribute('style', /zoom/);
    expect(await composerFont(box)).toBeCloseTo(12, 1);
    const before = {
      prose: await height(prose),
      rail: await height(railRow),
      normal: await height(normal),
    };

    // two presses of Ctrl+Alt+= → 125%
    await focusConversation(w);
    await w.keyboard.press(`${MOD}+Alt+Equal`);
    await w.keyboard.press(`${MOD}+Alt+Equal`);
    await expect.poll(() => composerFont(box)).toBeCloseTo(15, 1);
    await expect.poll(async () => (await height(prose)) / before.prose).toBeGreaterThan(1.15);
    // the chrome did not move: not the sessions list, not the card's own buttons
    expect(await height(railRow)).toBeCloseTo(before.rail, 1);
    expect(await height(normal)).toBeCloseTo(before.normal, 1);
    // …and the window itself was not zoomed
    expect(await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomLevel())).toBe(0);

    // Settings shows where it is, and its Reset puts today's look back
    const dialog = await openSettingsTab(w, 'appearance');
    await expect(dialog.locator('[data-conversation-text-size]')).toHaveAttribute('data-conversation-text-size', '125');
    await dialog.locator('[data-conversation-text-action="reset"]').click();
    await expect(dialog.locator('[data-conversation-text-size]')).toHaveAttribute('data-conversation-text-size', '100');
    await closeSettings(w);
    await expect.poll(() => composerFont(box)).toBeCloseTo(12, 1);
    await expect.poll(async () => Math.abs((await height(prose)) - before.prose)).toBeLessThan(0.5);

    // Smaller from the keyboard
    await focusConversation(w);
    await w.keyboard.press(`${MOD}+Alt+Minus`);
    await expect.poll(() => composerFont(box)).toBeCloseTo(10.8, 1);
    await w.keyboard.press(`${MOD}+Alt+Digit0`);
    await expect.poll(() => composerFont(box)).toBeCloseTo(12, 1);
  });

  test('the size you chose is still there after a restart', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    const dialog = await openSettingsTab(w, 'appearance');
    await dialog.locator('[data-conversation-text-action="bigger"]').click();
    await expect(dialog.locator('[data-conversation-text-size]')).toHaveAttribute('data-conversation-text-size', '110');
    await closeSettings(w);

    const home = a.home;
    await a.close(); // keeps the home, so workspace.json survives
    a = await launchApp({ home, env: DIRECT });
    await expect(a.window.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    const box = a.window.getByPlaceholder(/^Message .+…$/);
    await expect.poll(() => composerFont(box), { timeout: 10_000 }).toBeCloseTo(13.2, 1);
  });

  test('a popped-out conversation follows, live', async () => {
    skipPopoutOnLinux();
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const { w } = await withConversation(a, folder);
    await w.getByTitle('Pop out into its own window').click();
    await expect.poll(() => a.app.windows().length, { timeout: 15_000 }).toBe(2);
    const popout = a.app.windows().find((p) => p !== w)!;
    await popout.waitForLoadState('domcontentloaded');
    const box = popout.getByPlaceholder(/^Message .+…$/);
    await expect(box).toBeVisible({ timeout: 15_000 });
    expect(await composerFont(box)).toBeCloseTo(12, 1);

    // changed from the MAIN window's Settings: the popout redraws with it
    const dialog = await openSettingsTab(w, 'appearance');
    await dialog.locator('[data-conversation-text-action="bigger"]').click();
    await closeSettings(w);
    await expect.poll(() => composerFont(box)).toBeCloseTo(13.2, 1);
    await expect(popout.locator('[data-feed-region] > div').first()).toHaveAttribute('style', /zoom: 1\.1/);

    // and the chord pressed IN the popout acts there too
    await popout.locator('[data-feed-region]').first().focus();
    await popout.keyboard.press(`${MOD}+Alt+Digit0`);
    await expect.poll(() => composerFont(box)).toBeCloseTo(12, 1);
  });
});

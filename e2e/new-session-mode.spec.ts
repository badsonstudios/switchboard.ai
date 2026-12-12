// Settings ▸ Sessions ▸ New sessions start in (#1804), in the real app.
//
// What only the real app can show: that the choice made in Settings reaches a
// session started with `+ session` all the way to its chip (renderer stamp,
// main's start, the session's own mode coming back), that it is saved across a
// relaunch, and that a RESTORED session keeps its own mode rather than taking
// the setting's. The unit tests hold the pieces: which cards are stamped
// (`SessionGrid.new-session-mode.test.tsx`), what a card sends
// (`SessionGrid.mode.test.tsx`), main's `prior ?? template ?? sent`
// (`ipc.test.ts`), and the mode-to-flag mapping (`claude.test.ts`).
import { test, expect, Page, Locator } from '@playwright/test';
import path from 'path';
import { closeSettings, launchApp, LaunchedApp, openSettingsTab, tempProjectFolder } from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const choice = (d: Locator, mode: string): Locator => d.locator(`[data-new-session-mode="${mode}"]`);

/**
 * The shell is mounted and listening, as `about.spec.ts` waits for it.
 *
 * Both tests here launch with no session, and `launchApp` resolves on
 * `domcontentloaded`, before React has mounted: App renders an empty div until
 * its UI state loads, so no key handler exists yet. A chord pressed in that
 * window goes nowhere. It got lucky on Windows and failed on the slower Linux
 * runner, where the palette never opened. Specs that launch with a session
 * wait on its card instead; with none, the title bar's build stamp is the sign.
 */
async function shellReady(w: Page): Promise<void> {
  await expect(w.getByRole('button', { name: 'Version and build — click for details' })).toBeVisible({
    timeout: 25_000,
  });
}

async function pickNewSessionMode(w: Page, mode: string): Promise<void> {
  const d = await openSettingsTab(w, 'sessions');
  await choice(d, mode).check();
  await expect(choice(d, mode)).toBeChecked();
  await closeSettings(w);
}

test.describe('New sessions start in (#1804)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('a new session starts at the chosen mode; a restored one keeps its own', async () => {
    a = await launchApp();
    const first = a;
    const w = first.window;
    await shellReady(w);

    // the picker: ask by default, plan and auto-edit, no full-auto
    const d = await openSettingsTab(w, 'sessions');
    await expect(d.locator('[data-settings-item="new-session-mode"]')).toBeVisible();
    await expect(d.locator('[data-new-session-mode]')).toHaveCount(3);
    await expect(choice(d, 'full-auto')).toHaveCount(0);
    await expect(choice(d, 'ask')).toBeChecked();
    await closeSettings(w);

    await pickNewSessionMode(w, 'plan');

    const folder = tempProjectFolder();
    await first.app.evaluate(({ dialog }, f) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [f] });
    }, folder);
    await w.getByRole('button', { name: '+ session' }).click();
    const title = path.basename(folder);
    await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
    const chip = w.getByTestId('composer-autonomy');
    await expect(chip).toContainText('plan', { timeout: 20_000 });
    // the mode itself, not "ask now, plan at next start"
    await expect(chip).not.toContainText('ask');

    // change the setting AFTER the card exists: the card keeps the mode it
    // started at
    await pickNewSessionMode(w, 'auto-edit');
    await expect(chip).toContainText('plan');

    // ...and the card's OWN chip is what it restarts at: switched back to ask
    // here, it must come back as ask, neither the plan it was made at nor the
    // auto-edit the setting says now
    await chip.click();
    await expect(w.getByTestId('autonomy-menu')).toBeVisible();
    await w.locator('[data-autonomy-row="ask"]').click();
    await expect(w.getByTestId('autonomy-menu')).toHaveCount(0);
    await expect(chip).toContainText('ask');

    await w.waitForTimeout(900); // debounced store save
    await first.close();
    a = await launchApp({ home: first.home });
    const w2 = a.window;
    await expect(w2.getByText(title).first()).toBeVisible({ timeout: 25_000 });
    const restored = w2.getByTestId('composer-autonomy');
    await expect(restored).toContainText('ask', { timeout: 20_000 });
    await expect(restored).not.toContainText('plan');
    await expect(restored).not.toContainText('auto-edit');

    // ...and the setting itself was saved
    const again = await openSettingsTab(w2, 'sessions');
    await expect(choice(again, 'auto-edit')).toBeChecked();
    await closeSettings(w2);
  });

  test('the palette finds it by "new sessions start in"', async () => {
    a = await launchApp();
    const w = a.window;
    // the cause of the Linux CI failure: the chord used to go before the shell
    // had mounted a handler to hear it
    await shellReady(w);
    await w.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await w.keyboard.press(`${MOD}+Shift+P`);
    await expect(w.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    await w.keyboard.type('new sessions start in');
    await w.keyboard.press('Enter');
    const d = w.locator('[role="dialog"]:has([data-settings-tab])');
    await expect(d.locator('[data-settings-tab="sessions"]')).toHaveAttribute('aria-selected', 'true');
    await expect(d.locator('[data-settings-item="new-session-mode"]')).toBeInViewport();
  });
});

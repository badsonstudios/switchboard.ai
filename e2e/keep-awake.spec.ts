// Keep the computer awake while a session works (#1670): the status-bar
// indicator appears while a session is mid-turn, names it on hover, and goes
// when the turn stops; the one setting turns it off.
//
// NO REAL OS POWER BLOCKER: `SWITCHBOARD_FAKE_POWER` swaps in a fixed power
// source and a blocker that only counts (`src/main/power/keep-awake-wiring.ts`).
// Since issue 1935 the fixture sets it to `ac` on EVERY launch, so the two
// "on mains" tests below run on that default and prove it shows the indicator;
// the battery test overrides it, which proves a spec still can. The decisions
// themselves are `keep-awake.test.ts`'s; this is what a glance at the bar shows.
//
// The session is held in `working` with the fake CLI's `!hang`, and released
// with the Stop button (the shape `approval-stays-counted.spec.ts` uses).
import { test, expect, Page } from '@playwright/test';
import path from 'path';
import { launchApp, LaunchedApp, streamPrompter, tempProjectFolder } from './fixtures/app';

const rail = (w: Page) => w.locator('nav');
const row = (w: Page, title: string) => rail(w).locator('.rail-row').filter({ hasText: title });
const indicator = (w: Page) => w.getByTestId('status-keep-awake');

test.describe('keep-awake (#1670)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  test('on mains: the indicator shows while a session works, names it, and goes when it stops', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    // the fixture's default fake power source: mains
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const title = path.basename(folder);
    await expect(row(w, title)).toBeVisible({ timeout: 25_000 });
    // idle: nothing on the bar
    await expect(indicator(w)).toHaveCount(0);
    // the battery level comes from the window: Electron's main process has
    // none, so the warning depends on Chromium still offering this here
    expect(await w.evaluate(() => typeof (navigator as { getBattery?: unknown }).getBattery)).toBe('function');

    await streamPrompter(a)(title, '!hang');
    await expect(indicator(w)).toBeVisible({ timeout: 20_000 });
    await expect(indicator(w)).toHaveAttribute('title', new RegExp(`Keeping the computer awake.*${title}`));

    // the bar still holds what it held before: the session count is not pushed out
    const footer = w.locator('footer').filter({ has: indicator(w) });
    const bar = await footer.boundingBox();
    const cup = await indicator(w).boundingBox();
    expect(bar && cup && cup.x + cup.width <= bar.x + bar.width).toBe(true);

    const stop = w.getByTitle(/interrupts the current turn/i);
    await expect(stop).toBeVisible({ timeout: 10_000 });
    await stop.click();
    await expect(w.getByText('INTERRUPTED', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await expect(indicator(w)).toHaveCount(0, { timeout: 15_000 });
  });

  test('the one setting turns it off while a session is still working', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const title = path.basename(folder);
    await expect(row(w, title)).toBeVisible({ timeout: 25_000 });

    await streamPrompter(a)(title, '!hang');
    await expect(indicator(w)).toBeVisible({ timeout: 20_000 });

    expect(await w.evaluate(() => window.switchboard.settings.setKeepAwake(false))).toBe(false);
    await expect(indicator(w)).toHaveCount(0, { timeout: 10_000 });
    expect(await w.evaluate(() => window.switchboard.keepAwake())).toEqual({ active: false, sessions: [] });

    expect(await w.evaluate(() => window.switchboard.settings.setKeepAwake(true))).toBe(true);
    await expect(indicator(w)).toBeVisible({ timeout: 10_000 });
  });

  test('on battery: a working session does not keep the computer awake', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_POWER: 'battery' } });
    const w = a.window;
    const title = path.basename(folder);
    await expect(row(w, title)).toBeVisible({ timeout: 25_000 });

    await streamPrompter(a)(title, '!hang');
    await expect(w.getByTitle(/interrupts the current turn/i)).toBeVisible({ timeout: 20_000 });
    expect(await w.evaluate(() => window.switchboard.keepAwake())).toEqual({ active: false, sessions: [] });
    await expect(indicator(w)).toHaveCount(0);
  });
});

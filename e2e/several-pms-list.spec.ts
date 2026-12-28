import { test, expect, type Locator, type Page } from '@playwright/test';
import path from 'path';
import { closeSettings, launchApp, type LaunchedApp, openSettingsTab, setTheme, streamPrompter } from './fixtures/app';
import { teardown } from './fixtures/stream-session';
import { rail } from './fixtures/two-projects';
import { LOOSE, OWN, PMS, savedSeveralPms, SEVERAL_ENV, WORKERS } from './fixtures/several-pms';

test.afterAll(async () => teardown());

test('shots', async () => {
  test.setTimeout(240_000);
  const saved = await savedSeveralPms();
  const a: LaunchedApp = await launchApp({ home: saved.home, env: SEVERAL_ENV });
  const w = a.window;
  const open = (id: string): Locator => rail(w).locator(`[data-rail-open="${id}"]`);
  await expect(open(saved.id(PMS.builds))).toBeVisible({ timeout: 25_000 });
  const say = streamPrompter(a);
  for (const [name, words] of [
    [WORKERS.cards, '!workers 200 - - -'],
    [WORKERS.date, '!perm x.sh'],
    [OWN[0], 'hello'],
    [PMS.builds, '!hang'],
    [LOOSE, 'hello'],
  ] as const) {
    await open(saved.id(name)).click();
    await expect(rail(w).locator(`[data-rail-open="${saved.id(name)}"][aria-current="true"]`)).toBeVisible({ timeout: 15_000 });
    await say(name, words);
  }
  const out = process.env.SHOTS_DIR!;
  const widen = async (to: number): Promise<void> => {
    const nav = (await rail(w).boundingBox())!;
    const handle = (await w.getByTitle('Drag to resize the rail').boundingBox())!;
    const y = handle.y + handle.height / 2;
    await w.mouse.move(handle.x + handle.width / 2, y);
    await w.mouse.down();
    await w.mouse.move(nav.x + to, y, { steps: 5 });
    await w.mouse.up();
  };
  for (const look of ['tree', 'boxed', 'column']) {
    const dialog = await openSettingsTab(w, 'appearance');
    await dialog.locator(`[data-list-look-option="${look}"]`).check();
    await closeSettings(w);
    for (const theme of ['nordic', 'daylight']) {
      await setTheme(w, theme);
      for (const px of [286, 360, 200]) {
        await widen(px);
        await w.mouse.move(700, 300);
        await w.waitForTimeout(250);
        await rail(w).screenshot({ path: path.join(out, `${look}-${theme}-${px}.png`), scale: 'css' });
      }
      await widen(286);
    }
    await setTheme(w, 'nordic');
  }
  await a.close();
});

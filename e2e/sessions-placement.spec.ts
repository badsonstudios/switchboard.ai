import { test, expect, Locator } from '@playwright/test';
import path from 'path';
import {
  launchApp,
  LaunchedApp,
  openSettings,
  closeSettings,
  tempProjectFolder,
  permissionHolder,
} from './fixtures/app';
import { makeRepo, openProject, row } from './fixtures/two-projects';

// Where the sessions are listed (#1143): the rail down the left, or one strip
// across the top. This spec is the claim the unit tests cannot make — that in
// the real window the three doors (the title bar's switch, Ctrl+B and Settings)
// move ONE thing, and that the choice is still there after a restart.
//
// It covers the frame, the projects, the pills, the two rows the strip replaces,
// the right-click menus and dragging.
test.describe('sessions list placement', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('the left / top switch swaps the rail for the strip, and back', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const { window } = a;
    const rail = window.locator('nav');
    const strip = window.getByTestId('sessions-strip');
    const left = window.locator('[data-placement="left"]');
    const top = window.locator('[data-placement="top"]');

    // the default: the list on the left
    await expect(rail).toBeVisible();
    await expect(strip).toHaveCount(0);
    await expect(left).toHaveAttribute('aria-pressed', 'true');
    await expect(top).toHaveAttribute('aria-pressed', 'false');
    // ONE "+ session", and it is in the list beside "+ project" (#1163): the bar
    // it used to have to itself above the workspace is gone
    const addSession = window.getByRole('button', { name: '+ session' });
    await expect(addSession).toHaveCount(1);
    await expect(rail.locator('[data-rail-add-session]')).toBeVisible();

    await top.click();
    await expect(strip).toBeVisible();
    await expect(rail).toHaveCount(0);
    // …and still exactly one, now on the strip
    await expect(addSession).toHaveCount(1);
    await expect(strip.locator('[data-strip-add-session]')).toBeVisible();
    // NOTHING ELSE is between the top bar and the workspace: the strip is the
    // only thing that lists sessions up here (#1164 removed the row of lamps
    // and the Collapsed strip from every placement). Measured, because their
    // test ids no longer exist anywhere and "count 0" of one could not fail.
    const stripBottom = (await strip.boundingBox())!;
    const workspaceTop = (await window.locator('main').boundingBox())!;
    expect(workspaceTop.y - (stripBottom.y + stripBottom.height)).toBeLessThan(4);
    await expect(top).toHaveAttribute('aria-pressed', 'true');
    await expect(left).toHaveAttribute('aria-pressed', 'false');
    // the one session, which is part of no project, is a pill — and the row has
    // nothing to say about sessions it is not showing, because there are none
    await expect(strip.locator('[data-strip-pill]')).toHaveCount(1);
    await expect(strip.locator('[data-strip-pill-title]')).toHaveText(path.basename(folder));
    await expect(strip.locator('[data-strip-empty]')).toHaveCount(0);

    await left.click();
    await expect(rail).toBeVisible();
    await expect(strip).toHaveCount(0);
  });

  test('a project is an entry on the strip, and opens a list of its sessions', async () => {
    const { repo } = makeRepo('shop', ['own']);
    a = await launchApp({ seedFolder: repo });
    const { window } = a;
    await expect(row(window, 'shop')).toBeVisible({ timeout: 25_000 });
    await openProject(a, repo);

    await window.locator('[data-placement="top"]').click();
    const strip = window.getByTestId('sessions-strip');
    const entry = strip.locator('[data-strip-project]');
    await expect(entry).toHaveCount(1);
    await expect(entry.locator('[data-strip-project-name]')).toHaveText('shop');
    // its PM; the session of the user's own beside it is a pill
    await expect(entry.locator('[data-strip-project-count]')).toHaveText('1');
    await expect(strip.locator('[data-strip-pill]')).toHaveCount(1);
    // the PM of the first project is Ctrl+1, here as in the rail
    await expect(entry.locator('[data-strip-project-range]')).toHaveText('1');
    await expect(strip.locator('[data-strip-empty]')).toHaveCount(0);

    const list = window.locator('[data-strip-list]');
    await expect(list).toHaveCount(0);
    await entry.locator('[data-strip-project-open]').click();
    await expect(list).toBeVisible();
    await expect(list.locator('.rail-row')).toHaveCount(1);
    await expect(list.locator('[data-rail-title]')).toHaveText('PM: shop');
    // not clipped by the strip's sideways scroll: it hangs BELOW the strip
    const stripBox = (await strip.boundingBox())!;
    const listBox = (await list.boundingBox())!;
    expect(listBox.y + listBox.height).toBeGreaterThan(stripBox.y + stripBox.height);

    // going to the session is what the list is for, and it gets out of the way
    await list.locator('[data-rail-open]').click();
    await expect(list).toHaveCount(0);
  });

  test('a folded-away session is a dashed pill, and a click brings it back', async () => {
    const first = tempProjectFolder();
    a = await launchApp({ seedFolder: first });
    const { window } = a;
    await window.locator('[data-placement="top"]').click();
    const strip = window.getByTestId('sessions-strip');

    // a second session, in its own folder
    const second = tempProjectFolder();
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, second);
    await strip.locator('[data-strip-add-session]').click();
    const pills = strip.locator('[data-strip-pill]');
    await expect(pills).toHaveCount(2, { timeout: 25_000 });
    const pillOf = (folder: string) =>
      pills.filter({ has: window.locator('[data-strip-pill-title]', { hasText: path.basename(folder) }) });
    await expect(pillOf(second)).toHaveAttribute('data-folded', 'false');

    // fold the one that is focused (the new one) out of the workspace
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await window.keyboard.press(`${mod}+Shift+P`);
    await window.getByPlaceholder('Type a command or a session name…').fill('Collapse session');
    await window.keyboard.press('Enter');

    // the collapsed row is not where it went: in this placement its pill says so
    await expect(pillOf(second)).toHaveAttribute('data-folded', 'true');
    await expect(pillOf(first)).toHaveAttribute('data-folded', 'false');

    await pillOf(second).click();
    await expect(pillOf(second)).toHaveAttribute('data-folded', 'false');
  });

  test('a jump lights the pill it landed on, and the light goes out', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const { window } = a;
    await window.locator('[data-placement="top"]').click();
    const strip = window.getByTestId('sessions-strip');
    const pill = strip.locator('[data-strip-pill]');
    await expect(pill).toHaveCount(1);

    // Only ONE jump lights anything: "go to the next session that needs you".
    // So the session has to need you first — held on a permission question.
    await permissionHolder(a)(path.basename(folder));
    await expect(pill).toHaveAttribute('data-needs-you', 'true', { timeout: 15_000 });
    // …which is also the one total, read from the same set as the pill
    await expect(strip.locator('[data-strip-need]')).toHaveText('1 needs you');

    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    // The highlight is a ~1.5s transient measured against `Date.now()`, so
    // polling for it against the wall clock is a race a loaded machine loses
    // (urgency.spec.ts has the history). Stop the page's clock for the half of
    // the claim that is "it is lit", and let it run again for "it goes out".
    await window.evaluate(() => {
      const w = window as unknown as { __realNow?: () => number };
      const real = Date.now;
      w.__realNow = real;
      const frozen = real();
      Date.now = () => frozen;
    });
    try {
      await window.keyboard.press(`${mod}+Space`);
      await expect(pill).toHaveAttribute('data-flash', 'true');
    } finally {
      await window.evaluate(() => {
        const w = window as unknown as { __realNow?: () => number };
        if (w.__realNow) Date.now = w.__realNow;
        delete w.__realNow;
      });
    }
    // …and it ENDS. Nothing on screen times this any more: the app does, and
    // a highlight lit for good is the failure.
    await expect(pill).not.toHaveAttribute('data-flash', 'true', { timeout: 10_000 });
  });

  test('a pill is renamed by right-click, and an empty part of the strip has the way back to the left', async () => {
    // The whole point of the menus: with the sessions across the top there is
    // no list on the left to go back to. So this never touches the rail until
    // the last step, which is the menu sending you there.
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const { window } = a;
    const name = path.basename(folder);
    await window.locator('[data-placement="top"]').click();
    const strip = window.getByTestId('sessions-strip');
    const menu = window.getByTestId('strip-menu');
    const pill = strip.locator('[data-strip-pill]');
    await expect(pill).toHaveCount(1);

    await pill.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Rename…' }).click();
    const box = strip.locator('[data-strip-rename] input');
    await expect(box).toHaveValue(name);
    await box.fill('renamed-here');
    await box.press('Enter');
    await expect(pill.locator('[data-strip-pill-title]')).toHaveText('renamed-here');
    await expect(window.locator('[data-strip-list]')).toHaveCount(0);

    // the way back to the list on the left; nothing there is about groups
    await strip.locator('[data-strip-line]').click({ button: 'right', position: { x: 400, y: 8 } });
    await expect(menu).not.toContainText(/group/i);
    await menu.getByRole('menuitemradio', { name: 'Sessions on the left' }).click();
    await expect(window.locator('nav')).toBeVisible();
    await expect(strip).toHaveCount(0);
  });

  test('order is by dragging: a pill sideways, and it is the order of the list on the left', async () => {
    // Dispatched drag events on a real DataTransfer, as rail-reorder.spec.ts
    // does: Playwright's mouse cannot start an HTML5 drag in Electron, and what
    // is under test is what the handlers do with one, through to the STORE —
    // the order has to come back from main the way it was dropped.
    const folders = [tempProjectFolder(), tempProjectFolder(), tempProjectFolder()];
    const names = folders.map((f) => path.basename(f));
    a = await launchApp({ seedFolder: folders[0] });
    const { window } = a;
    await window.locator('[data-placement="top"]').click();
    const strip = window.getByTestId('sessions-strip');
    const pills = strip.locator('[data-strip-pill]');
    for (const [i, folder] of folders.slice(1).entries()) {
      await a.app.evaluate(({ dialog }, d) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
      }, folder);
      await strip.locator('[data-strip-add-session]').click();
      await expect(pills).toHaveCount(i + 2, { timeout: 25_000 });
    }
    const titles = (): Promise<string[]> =>
      strip.locator('[data-strip-pill-title]').allTextContents();
    const pillOf = (name: string) =>
      pills.filter({ has: window.locator('[data-strip-pill-title]', { hasText: name }) });
    expect(await titles()).toEqual(names);

    /** drag `from` onto the left or right half of `to` */
    const dragOnto = async (from: Locator, to: Locator, half: 'left' | 'right'): Promise<void> => {
      const box = (await to.boundingBox())!;
      const clientX = box.x + box.width * (half === 'left' ? 0.25 : 0.75);
      const dt = await window.evaluateHandle(() => new DataTransfer());
      await from.dispatchEvent('dragstart', { dataTransfer: dt });
      await to.dispatchEvent('dragover', { dataTransfer: dt, clientX });
      await to.dispatchEvent('drop', { dataTransfer: dt, clientX });
    };

    // a pill sideways: the first to after the last
    await dragOnto(pillOf(names[0]), pillOf(names[2]), 'right');
    await expect.poll(titles).toEqual([names[1], names[2], names[0]]);

    // …and it is the same order in the list on the left, because it is one order
    await window.locator('[data-placement="left"]').click();
    await expect(window.locator('nav [data-rail-title]')).toHaveText([names[1], names[2], names[0]]);
  });

  test('the lit half hides the strip, and Ctrl+B brings it back where it was', async () => {
    a = await launchApp();
    const { window } = a;
    const strip = window.getByTestId('sessions-strip');
    const top = window.locator('[data-placement="top"]');
    const left = window.locator('[data-placement="left"]');

    await top.click();
    await expect(strip).toBeVisible();

    await top.click(); // the lit half: put it away
    await expect(strip).toHaveCount(0);
    // and nothing takes its place: put away is put away (#1164). No list of
    // sessions of any kind is left in the window. (Not measured as "the
    // workspace starts under the top bar": on CI a notice that `claude` is
    // missing sits between them, which is not this test's business.)
    await expect(window.locator('[data-rail-open], [data-strip-pill], [data-strip-project]')).toHaveCount(0);
    await expect(window.locator('nav')).toHaveCount(0);
    // hidden is not a third half: neither is lit
    await expect(top).toHaveAttribute('aria-pressed', 'false');
    await expect(left).toHaveAttribute('aria-pressed', 'false');

    // `Mod+B` is scope 'app': it is ignored while focus is in a prompt box
    await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await window.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+b`);
    await expect(strip).toBeVisible();
    await expect(top).toHaveAttribute('aria-pressed', 'true');
  });

  test('Settings shows the same choice, and it survives a restart', async () => {
    a = await launchApp();
    const home = a.home;
    let { window } = a;

    const dialog = await openSettings(window);
    await expect(dialog.locator('[data-sessions-placement="left"]')).toBeChecked();
    await dialog.locator('[data-sessions-placement="top"]').check();
    // visible behind the modal the instant it is picked — no Save button
    await expect(window.getByTestId('sessions-strip')).toBeVisible();
    await expect(window.locator('[data-placement="top"]')).toHaveAttribute('aria-pressed', 'true');
    await closeSettings(window);

    await a.close();
    a = await launchApp({ home });
    ({ window } = a);
    await expect(window.getByTestId('sessions-strip')).toBeVisible();
    await expect(window.locator('nav')).toHaveCount(0);
  });
});

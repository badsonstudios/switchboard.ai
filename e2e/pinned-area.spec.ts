// Pin session keeps a card on screen (issue 2253, DESIGN §5.40 part I), in the
// real app.
//
// The moves are unit-tested against a real dock (`pinned-area.test`). What only
// the app can show: that the card on screen is the same card, at the same place
// and size to the pixel, through real switches of project and a restart; what
// the pin menu, the row, the keys and the setting do to it; and the one time a
// workspace pinned before the update is opened.
import { test, expect, type Page } from '@playwright/test';
import {
  closeSettings,
  expectSaved,
  launchApp,
  type LaunchedApp,
  openSettingsTab,
  permissionHolder,
  permissionHolderBash,
  readWorkspaceFile,
  skipPopoutOnLinux,
  writeWorkspaceFile,
} from './fixtures/app';
import {
  focused,
  MOD,
  palette,
  project,
  row,
  savedBeforeTheUpdate,
  screen,
  tabsOn,
} from './fixtures/two-projects';

/** `savedBeforeTheUpdate`, with these sessions pinned as 0.8.166 kept a pin. */
async function pinnedBeforeTheUpdate(...titles: string[]): Promise<string> {
  const { home, cardId } = await savedBeforeTheUpdate();
  const ws = readWorkspaceFile(home);
  const ui: Record<string, unknown> = { ...ws.ui, ...(titles.length > 0 ? { pinned: titles.map(cardId) } : {}) };
  delete ui.pinsOnScreen;
  ws.ui = ui;
  writeWorkspaceFile(home, ws);
  return home;
}

/** where a session's card is, to the pixel */
const cardBox = (w: Page, title: string): Promise<{ x: number; y: number; width: number; height: number }> =>
  w
    .locator('.dv-groupview')
    .filter({ has: w.locator('.dv-tab', { hasText: title }) })
    .evaluate((g) => {
      const { x, y, width, height } = g.getBoundingClientRect();
      return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
    });

async function togglePin(w: Page, title: string, item: 'Pin session' | 'Unpin session'): Promise<void> {
  await row(w, title).click({ button: 'right' });
  await w.getByRole('menu').getByRole('menuitem', { name: item, exact: true }).click();
  await expect(row(w, title)).toHaveAttribute('data-pinned', String(item === 'Pin session'));
}

/**
 * The dividers between the cards, looked at every few pixels along their length:
 * how many of those points are under `box` (anywhere, without one), and at how
 * many of them the divider is what a click would land on.
 */
const dividers = (w: Page, box?: string): Promise<{ under: number; onTop: number }> =>
  w.evaluate((sel) => {
    const over = sel ? document.querySelector(sel)?.getBoundingClientRect() : new DOMRect(0, 0, innerWidth, innerHeight);
    const out = { under: 0, onTop: 0 };
    if (!over) return out;
    for (const sash of document.querySelectorAll('.dv-sash.dv-enabled')) {
      const r = sash.getBoundingClientRect();
      const upright = r.height > r.width;
      const long = upright ? r.height : r.width;
      for (let at = 3; at < long; at += 6) {
        const x = upright ? r.x + r.width / 2 : r.x + at;
        const y = upright ? r.y + at : r.y + r.height / 2;
        if (x <= over.left + 1 || x >= over.right - 1 || y <= over.top + 1 || y >= over.bottom - 1) continue;
        out.under += 1;
        if (document.elementFromPoint(x, y)?.closest('.dv-sash')) out.onTop += 1;
      }
    }
    return out;
  }, box);

const showing = (w: Page, name: string) => expect(project(w, name).locator('[data-showing-mark]')).toHaveCount(1);

test.describe('pinned cards stay on screen (issue 2253)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  test('pinned before the update: on screen in every project, in the same place, until it is unpinned', async () => {
    test.setTimeout(180_000);
    const home = await pinnedBeforeTheUpdate('two');
    a = await launchApp({ home });
    let w = a.window;

    // beta was being looked at, and alpha's pinned card is there with it
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*', 'two*']);
    await expect(row(w, 'two')).toHaveAttribute('data-pinned', 'true');
    const notice = w.getByTestId('pins-notice');
    await expect(notice).toContainText('The session you had pinned is on screen now.');
    await notice.getByRole('button', { name: 'Got it' }).click();
    await expect(notice).toBeEmpty();

    // ── the same card in the same place, whichever project shows ──
    // (measured once the notice has given its room back)
    await expect.poll(async () => (await cardBox(w, 'two')).y).toBeLessThanOrEqual((await cardBox(w, 'three')).y);
    const at = await cardBox(w, 'two');
    await w.locator('.dv-groupview').filter({ has: w.locator('.dv-tab', { hasText: 'two' }) }).evaluate((g) => {
      g.dataset.sameCard = 'yes';
    });
    await row(w, 'one').click();
    await expect.poll(() => tabsOn(w)).toEqual(['one*', 'two*']);
    await showing(w, 'alpha');
    expect(await cardBox(w, 'two')).toEqual(at);
    await row(w, 'loose').click();
    await expect.poll(() => tabsOn(w)).toEqual(['loose*', 'two*']);
    expect(await cardBox(w, 'two')).toEqual(at);
    await row(w, 'three').click();
    await expect.poll(() => tabsOn(w)).toEqual(['three*', 'four*', 'two*']);
    expect(await cardBox(w, 'two')).toEqual(at);
    await expect(w.locator('.dv-groupview[data-same-card="yes"]')).toHaveCount(1);

    // ── going to it never switches project: its row, and its number ──
    await row(w, 'two').click();
    await expect(focused(w)).toHaveText(/two/);
    await showing(w, 'beta');
    expect(await tabsOn(w)).toEqual(['three*', 'four*', 'two*']);
    // pinned first, then beta's own: its PM, three and four
    await w.keyboard.press(`${MOD}+3`);
    await expect(focused(w)).toHaveText(/three/);
    await w.keyboard.press(`${MOD}+4`);
    await expect(focused(w)).toHaveText(/four/);
    await w.keyboard.press(`${MOD}+1`);
    await expect(focused(w)).toHaveText(/two/);
    await showing(w, 'beta');

    // ── the user makes it wider, and it stays that wide ──
    await w.mouse.move(at.x, at.y + at.height / 2);
    await w.mouse.down();
    await w.mouse.move(at.x - 60, at.y + at.height / 2, { steps: 6 });
    await w.mouse.up();
    await expect.poll(async () => (await cardBox(w, 'two')).width).toBeGreaterThan(at.width + 40);
    const wider = await cardBox(w, 'two');
    await row(w, 'loose').click();
    await expect.poll(() => tabsOn(w)).toEqual(['loose*', 'two*']);
    expect(await cardBox(w, 'two')).toEqual(wider);

    // ── a restart: the same, and the notice does not come back ──
    await expectSaved(home, (ws) => typeof (ws.ui as Record<string, unknown>).pinnedAreaWidth === 'number', 'the width');
    await a.close();
    a = await launchApp({ home });
    w = a.window;
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['loose*', 'two*']);
    expect(Math.abs((await cardBox(w, 'two')).width - wider.width)).toBeLessThanOrEqual(2);
    await expect(w.getByTestId('pins-notice')).toBeEmpty();

    // ── unpinned away from home: off the screen, and back in alpha ──
    await togglePin(w, 'two', 'Unpin session');
    await expect.poll(() => tabsOn(w)).toEqual(['loose*']);
    // no strip, and no empty pane where it was
    expect(await w.locator('.dv-groupview').evaluateAll((gs) => gs.filter((g) => g.getBoundingClientRect().width > 1).length)).toBe(1);
    await row(w, 'one').click();
    await expect.poll(async () => (await tabsOn(w)).sort()).toEqual(['one*', 'two*']);
  });

  test('pinned by hand: folded away and called back, and the layout modes leave it alone', async () => {
    test.setTimeout(180_000);
    const home = await pinnedBeforeTheUpdate();
    a = await launchApp({ home });
    const w = a.window;
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*']);
    await expect(w.getByTestId('pins-notice')).toBeEmpty();

    // one from the project on screen, one from the other: that one comes on screen
    await togglePin(w, 'four', 'Pin session');
    await togglePin(w, 'one', 'Pin session');
    await expect.poll(() => tabsOn(w)).toEqual(['three*', 'four*', 'one*']);
    await showing(w, 'beta');
    const [four, one] = [await cardBox(w, 'four'), await cardBox(w, 'one')];
    // one above the other, in one strip
    expect(one.x).toBe(four.x);
    expect(one.width).toBe(four.width);
    expect(one.y).toBeGreaterThan(four.y);

    // a project with nothing else open: the strip keeps its place and its size
    await row(w, 'loose').click();
    await expect.poll(() => tabsOn(w)).toEqual(['loose*', 'four*', 'one*']);
    await palette(w, 'Hide session (keeps it running)');
    await expect.poll(() => tabsOn(w)).toEqual(['four*', 'one*']);
    expect(await cardBox(w, 'four')).toEqual(four);
    expect(await cardBox(w, 'one')).toEqual(one);

    // Focus folds the project's cards round the big one, and not the pinned ones
    await row(w, 'two').click();
    await expect.poll(() => tabsOn(w)).toEqual(['two*', 'four*', 'one*']);
    await palette(w, 'Layout: Focus — one big card, the rest folded away');
    await row(w, 'three').click();
    await expect.poll(() => tabsOn(w)).toEqual(['three*', 'four*', 'one*']);
    await palette(w, 'Layout: Queue — only the sessions that need you');
    await expect.poll(() => tabsOn(w)).toEqual(['three*', 'four*', 'one*']);
    await palette(w, 'Layout: Grid — every session gets a card');
    expect(await cardBox(w, 'four')).toEqual(four);

    // folded away by hand it goes, and it comes back by itself when it needs the user
    await row(w, 'one').click();
    await expect(focused(w)).toHaveText(/one/);
    await expect(w.getByPlaceholder(/^Message .+…$/).first()).toBeVisible({ timeout: 25_000 });
    await palette(w, 'Hide session (keeps it running)');
    await expect.poll(() => tabsOn(w)).toEqual(['three*', 'four*']);
    await permissionHolder(a)('one');
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*', 'one*']);
    await showing(w, 'beta');
    expect((await cardBox(w, 'one')).x).toBe(four.x);
  });

  test("the setting: inside each project's workspace, each keeps its own spot", async () => {
    test.setTimeout(150_000);
    const home = await pinnedBeforeTheUpdate();
    a = await launchApp({ home });
    const w = a.window;
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*']);
    const settings = await openSettingsTab(w, 'sessions');
    const choice = settings.locator('[data-settings-block="pinned-cards"]');
    await expect(choice.getByRole('radio', { name: /^In their own area/ })).toBeChecked();
    await choice.getByRole('radio', { name: /^Inside each project/ }).check();
    await closeSettings(w);

    // it stays where it was in its own project, and joins the other one's cards
    await togglePin(w, 'three', 'Pin session');
    const beta = await screen(w);
    expect(beta.map((p) => p.tabs)).toEqual(['three*', 'four*']);
    await row(w, 'one').click();
    await expect.poll(() => tabsOn(w)).toEqual(['one*', 'two*', 'three*']);
    // made narrower here, and that is this project's own
    const box = await cardBox(w, 'three');
    await w.mouse.move(box.x, box.y + box.height / 2);
    await w.mouse.down();
    await w.mouse.move(box.x + 50, box.y + box.height / 2, { steps: 6 });
    await w.mouse.up();
    await expect.poll(async () => (await cardBox(w, 'three')).width).toBeLessThan(box.width - 30);
    const alpha = await screen(w);
    await row(w, 'four').click();
    await expect.poll(() => screen(w)).toEqual(beta);
    await row(w, 'two').click();
    await expect.poll(() => screen(w)).toEqual(alpha);

    // back to an area of its own, at once
    const again = await openSettingsTab(w, 'sessions');
    await again.getByRole('radio', { name: /^In their own area/ }).check();
    await closeSettings(w);
    await row(w, 'four').click();
    await expect.poll(() => tabsOn(w)).toEqual(['four*', 'three*']);
  });

  test('no divider lies over a window, a menu or the drawer that is open', async () => {
    test.setTimeout(150_000);
    const home = await pinnedBeforeTheUpdate('four', 'one');
    a = await launchApp({ home });
    const w = a.window;
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toHaveLength(3);
    // low enough for a menu of the upper pinned card to reach the divider under it
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1024, 560);
    });
    // one beside the pinned area, one between its two cards: both can be taken hold of
    await expect.poll(() => w.locator('.dv-sash.dv-enabled').count()).toBe(2);
    await expect.poll(async () => (await dividers(w)).onTop).toBeGreaterThan(0);

    const covered = async (what: string, box?: string): Promise<void> => {
      await expect.poll(async () => (await dividers(w, box)).under, { message: `${what} is over a divider` }).toBeGreaterThan(0);
      await expect.poll(async () => (await dividers(w, box)).onTop, { message: `a divider is over ${what}` }).toBe(0);
    };

    // the notice at the top takes room of its own: no divider reaches it
    await expect(w.getByTestId('pins-notice')).toContainText('2 sessions');
    expect((await dividers(w, '[data-testid="pins-notice"]')).under).toBe(0);

    await openSettingsTab(w, 'sessions');
    await covered('Settings');
    await closeSettings(w);

    await w.keyboard.press(`${MOD}+Shift+P`);
    await expect(w.getByPlaceholder('Type a command or a session name…')).toBeVisible();
    await covered('the command palette');
    await w.keyboard.press('Escape');

    const upper = w.locator('.dv-groupview').filter({ has: w.locator('.dv-tab', { hasText: 'four' }) });
    await upper.locator('.dv-tab').click({ button: 'right' });
    await covered('the menu of a tab', '[data-testid="tab-menu"]');
    await w.keyboard.press('Escape');

    await upper.getByTestId('card-menu-button').click();
    await covered('the menu of a card', '[data-testid="card-menu"]');
    await w.keyboard.press('Escape');

    await palette(w, 'Show or hide the events drawer');
    await covered('the Events drawer', '[data-testid="events-drawer"]');
    await palette(w, 'Show or hide the events drawer');
    await expect(w.getByTestId('events-drawer')).toHaveCount(0);

    // the window with all of a command (issues 2203 and 2216)
    await expect(upper.getByPlaceholder(/^Message .+…$/)).toBeVisible({ timeout: 25_000 });
    await permissionHolderBash(a)('four', Array.from({ length: 120 }, (_, i) => `node step-${i}.js --input part-${i}.json`).join(' && '));
    await w.locator('[data-approval-read-all]').click({ timeout: 25_000 });
    await expect(w.getByTestId('approval-reader')).toBeVisible();
    await covered('the window with all of a command');
  });

  test('a pinned card in a window of its own comes back to the pinned area, whichever project shows', async () => {
    skipPopoutOnLinux();
    test.setTimeout(150_000);
    const home = await pinnedBeforeTheUpdate('four');
    a = await launchApp({ home });
    const w = a.window;
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*']);
    const at = await cardBox(w, 'four');
    const opened = a.app.waitForEvent('window');
    await palette(w, 'Go to four');
    await expect(focused(w)).toHaveText(/four/);
    await palette(w, 'Pop out / dock in session');
    const popout = await opened;
    await popout.waitForLoadState('domcontentloaded');
    await expect(popout.locator('.dv-tab', { hasText: 'four' })).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => tabsOn(w)).toEqual(['three*']);

    await row(w, 'one').click();
    await expect.poll(async () => (await tabsOn(w)).sort()).toEqual(['one*', 'two*']);
    await expect(popout.locator('.dv-tab', { hasText: 'four' })).toBeVisible();
    const closed = popout.waitForEvent('close');
    await popout.getByTitle('Pop back into the main window').dispatchEvent('click');
    await closed;
    await expect.poll(async () => (await tabsOn(w)).slice(-1)).toEqual(['four*']);
    await showing(w, 'alpha');
    expect((await cardBox(w, 'four')).x).toBe(at.x);
    expect((await cardBox(w, 'four')).width).toBe(at.width);
  });
});

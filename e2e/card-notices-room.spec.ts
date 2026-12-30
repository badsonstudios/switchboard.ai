// The notices on a card never take the card (issue 2334, review).
//
// A returned review stays until "Got it", so they add up. Before they had a
// limit, five of them left the conversation 12 px in a 700 px window, and with
// six Allow could not be clicked. What only a real window can say is GEOMETRY:
// the message box and an open approval are on the card and can be clicked,
// however many notices there are and however small the card is, and the first
// notice is in sight and says that there are more.
//
// EVERY SIZE IS READ, NEVER ASSUMED: CI's windows and fonts are not ours.
import { test, expect, type Locator, type Page } from '@playwright/test';
import path from 'path';
import {
  expectQueue,
  expectSaved,
  launchApp,
  type LaunchedApp,
  permissionHolderEdit,
  readWorkspaceFile,
  skipPopoutOnLinux,
  streamPrompter,
  tempProjectFolder,
  writeWorkspaceFile,
} from './fixtures/app';

const HOW_MANY = 8;

const size = (a: LaunchedApp, width: number, height: number): Promise<void> =>
  a.app.evaluate(
    ({ BrowserWindow }, s) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(s.width, s.height);
    },
    { width, height }
  );

async function addSession(a: LaunchedApp): Promise<void> {
  const dir = tempProjectFolder();
  await a.app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
  }, dir);
  const before = await a.window.locator('nav .rail-row').count();
  await a.window.getByRole('button', { name: '+ session' }).click();
  await expect(a.window.locator('nav .rail-row')).toHaveCount(before + 1, { timeout: 25_000 });
}

/** an app of `cards` sessions, each with `HOW_MANY` notices, as after a restart */
async function withNotices(cards: number, env: Record<string, string> = {}): Promise<LaunchedApp> {
  let a = await launchApp({ seedFolder: tempProjectFolder() });
  await expect(a.window.locator('nav .rail-row')).toHaveCount(1, { timeout: 25_000 });
  for (let i = 1; i < cards; i++) await addSession(a);
  if (cards > 1) await a.window.locator('[data-layout-preset="grid"]').click();
  await expect(a.window.locator('.dv-groupview:visible')).toHaveCount(cards);
  const [card] = await a.window.evaluate(() => window.switchboard.sessions.cards());
  await expectSaved(a.home, (ws) => !!ws.layout, 'a layout');
  await a.close();
  const ws = readWorkspaceFile(a.home) as Record<string, unknown>;
  ws.historyRepairs = Array.from({ length: HOW_MANY }, (_, i) => ({
    id: `adopted:${card.cardId}:n${i}`,
    kind: 'adopted',
    cardId: card.cardId,
    cardTitle: card.title,
    nativeSessionId: `n${i}`,
  }));
  writeWorkspaceFile(a.home, ws);
  a = await launchApp({ home: a.home, env });
  return a;
}

const BOX = '[data-testid="card-notices"]';
const PANE = '.dv-groupview';
const box = (w: Page): Locator => w.locator(BOX);
/** the pane the notices are in */
const pane = (w: Page): Locator => w.locator(PANE, { has: box(w) });

/** null when a click at its centre lands on it, inside of `within`; otherwise what is wrong */
const usable = (el: Locator, within: string): Promise<string | null> =>
  el.evaluate(
    (node, p) => {
      const r = node.getBoundingClientRect();
      const b = node.closest(p)!.getBoundingClientRect();
      if (r.height === 0) return 'no box';
      if (r.top < b.top - 1 || r.bottom > b.bottom + 1) return `${r.top}..${r.bottom} is not in ${b.top}..${b.bottom}`;
      const hit = node.ownerDocument.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === node || node.contains(hit) ? null : `covered by ${hit?.outerHTML.slice(0, 90)}`;
    },
    within
  );

/** what every size of card has to keep */
async function keepsItsRoom(w: Page): Promise<void> {
  // the first one, with "1 of 8" on its first line, without a scroll
  await expect(w.locator('[data-notice-place="1"]')).toContainText(`1 of ${HOW_MANY}`);
  expect(await usable(w.locator('[data-notice-place="1"]'), BOX), 'the newest notice').toBeNull();
  expect(await usable(pane(w).getByPlaceholder(/^Message .+…$/), PANE), 'the message box').toBeNull();
  const sizes = await box(w).evaluate((el) => ({
    shown: el.clientHeight,
    all: el.scrollHeight,
    card: el.parentElement!.clientHeight,
  }));
  console.log('[room]', JSON.stringify(sizes));
  expect(sizes.all, 'they do not fit, or this shows nothing').toBeGreaterThan(sizes.shown);
  expect(sizes.shown).toBeLessThanOrEqual(Math.max(28, Math.ceil(sizes.card / 3)));
}

test.describe('many notices on one card (issue 2334)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    await a?.cleanup();
    a = undefined;
  });

  test('the conversation, the message box and an approval keep their room, and the keyboard reads the rest', async () => {
    test.setTimeout(150_000);
    a = await withNotices(1);
    const w = a.window;
    await size(a, 1008, 700);
    await expect(box(w)).toBeVisible({ timeout: 25_000 });
    await expect(w.getByPlaceholder(/^Message .+…$/)).toBeVisible({ timeout: 25_000 });
    await keepsItsRoom(w);

    // the keyboard gets into the box and to the last of them
    await box(w).focus();
    await expect(box(w)).toBeFocused();
    await w.keyboard.press('End');
    await expect.poll(() => usable(w.locator(`[data-notice-place="${HOW_MANY}"]`), BOX)).toBeNull();
    await w.keyboard.press('Home');
    await expect.poll(() => usable(w.locator('[data-notice-place="1"]'), BOX)).toBeNull();

    const [card] = await w.evaluate(() => window.switchboard.sessions.cards());
    await permissionHolderEdit(a)(card.title);
    const allow = w.locator('[data-approval-bar]').getByRole('button', { name: 'Allow', exact: true });
    await expect(allow).toBeVisible({ timeout: 30_000 });
    await keepsItsRoom(w);
    expect(await usable(allow, PANE), 'Allow').toBeNull();
    await expect(allow).toBeEnabled();
    await allow.click();
    await expect(w.locator('[data-approval-bar]')).toHaveCount(0, { timeout: 15_000 });
    await expect(box(w).locator('[data-card-notice]')).toHaveCount(HOW_MANY);
  });

  /** a card of four in a small window, with the notices and an approval on it */
  const smallAndAsking = async (zoom: number): Promise<{ w: Page; bar: Locator; message: Locator }> => {
    a = await withNotices(4);
    const w = a.window;
    await size(a, 1008, 700);
    await a.app.evaluate(({ BrowserWindow }, z) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(z), zoom);
    await expect(w.getByPlaceholder(/^Message .+…$/)).toHaveCount(4, { timeout: 40_000 });
    await expect(box(w)).toHaveCount(1);
    if (zoom === 1) await keepsItsRoom(w);
    const title = await w.evaluate(async () => (await window.switchboard.sessions.cards())[0].title);
    await permissionHolderEdit(a)(title);
    const bar = w.locator('[data-approval-bar]');
    await expect(bar).toBeVisible({ timeout: 30_000 });
    return { w, bar, message: w.locator(PANE, { has: bar }).getByPlaceholder(/^Message .+…$/) };
  };

  test('and on one of four small cards', async () => {
    test.setTimeout(180_000);
    const { w, bar, message } = await smallAndAsking(1);
    await expect.poll(() => usable(message, PANE), 'the message box').toBeNull();
    // whether there is room for them as well depends on the runner's fonts
    if (await box(w).isVisible()) await keepsItsRoom(w);
    // too small for the text of the request, so it may not offer Allow here;
    // what it does offer is on the card
    const deny = bar.getByRole('button', { name: 'Deny', exact: true });
    await expect(deny).toBeVisible();
    for (const b of [deny, ...(await bar.getByRole('button', { name: 'Allow', exact: true }).all())]) {
      expect(await usable(b, PANE), await b.innerText()).toBeNull();
    }
    await deny.click();
    await expect(bar).toHaveCount(0, { timeout: 15_000 });
    await expect(box(w)).toBeVisible();
    await keepsItsRoom(w);
  });

  test('on a smaller one they make way for the approval, and are back when it is answered', async () => {
    test.setTimeout(180_000);
    // smaller on every runner than what an approval, the message box and one line take
    const { w, bar } = await smallAndAsking(1.12);
    await expect(box(w)).toBeHidden();
    // the header says so, and where there is no room a click changes nothing
    const mark = w.locator('[data-testid="card-header"] [data-hidden-notices]');
    await expect(mark).toHaveText(new RegExp(`${HOW_MANY}$`));
    expect(await usable(mark, PANE), 'the mark').toBeNull();
    await mark.click();
    await expect(box(w)).toBeHidden();
    await expect(mark).toBeVisible();
    await a!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
    await bar.getByRole('button', { name: 'Deny', exact: true }).click();
    await expect(bar).toHaveCount(0, { timeout: 15_000 });
    await expect(box(w)).toBeVisible();
    await expect(mark).toHaveCount(0);
    await keepsItsRoom(w);
  });

  test('a small window of its own with a message that waits: the mark says it, and leads to them once there is room', async () => {
    skipPopoutOnLinux();
    test.setTimeout(180_000);
    a = await withNotices(2, { SWITCHBOARD_E2E_SIBLING_SEND: '1' });
    const app = a.app;
    const w = a.window;
    await expect(box(w)).toBeVisible({ timeout: 25_000 });
    await expect(w.getByPlaceholder(/^Message .+…$/)).toHaveCount(2, { timeout: 40_000 });
    await pane(w).getByTitle('Pop out into its own window').click();
    const popouts = (): Page[] => app.windows().filter((p) => p.url().includes('popout.html'));
    await expect.poll(() => popouts().length, { timeout: 15_000 }).toBe(1);
    const own = popouts()[0];
    const message = own.getByPlaceholder(/^Message .+…$/);
    await expect(message).toBeVisible({ timeout: 25_000 });
    const height = (h: number): Promise<void> =>
      app.evaluate(({ BrowserWindow }, to) => {
        const win = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('popout.html'))!;
        win.setContentSize(520, to);
      }, h);
    await height(420);
    const [to, from] = await w.evaluate(() => window.switchboard.sessions.cards());
    await app.evaluate(
      async (_e, [caller, ref, text]) =>
        (globalThis as unknown as { __switchboardSendToSession: (c: string, r: string, m: string) => Promise<unknown> })
          .__switchboardSendToSession(caller, ref, text),
      [from.liveId!, to.liveId!, 'The totals are wrong.\n'.repeat(12)] as const
    );
    await expect(own.locator('[data-sibling-message]')).toBeVisible({ timeout: 25_000 });
    await expect(own.locator(BOX)).toBeHidden();
    const mark = own.locator('[data-testid="card-header"] [data-hidden-notices]');
    await expect(mark).toHaveText(new RegExp(`${HOW_MANY}$`));
    expect(await usable(message, PANE), 'the message box').toBeNull();

    // a taller window has the room, and the keyboard goes from the mark to them
    await mark.focus();
    await own.keyboard.press('Enter');
    await expect(own.locator(BOX)).toBeHidden();
    await height(760);
    await expect(own.locator(BOX)).toBeVisible();
    await expect(own.locator(BOX)).toBeFocused();
    await expect(mark).toHaveCount(0);
    await height(420);
    await expect(mark).toBeVisible();
    // and so has this one, once the message is put away
    await own.locator('[data-sibling-dismiss]').click();
    await expect(own.locator('[data-sibling-message]')).toHaveCount(0);
    await expect(mark).toHaveCount(0);
    await keepsItsRoom(own);
  });

  test('and in a window of its own', async () => {
    skipPopoutOnLinux();
    test.setTimeout(150_000);
    a = await withNotices(1);
    const app = a.app;
    await expect(box(a.window)).toBeVisible({ timeout: 25_000 });
    await a.window.getByTitle('Pop out into its own window').click();
    const popouts = (): Page[] => app.windows().filter((p) => p.url().includes('popout.html'));
    await expect.poll(() => popouts().length, { timeout: 15_000 }).toBe(1);
    const own = popouts()[0];
    await expect(own.getByPlaceholder(/^Message .+…$/)).toBeVisible({ timeout: 25_000 });
    // lower than it opens, so that the eight do not fit on any runner
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('popout.html'))!;
      win.setContentSize(700, 480);
    });
    await expect.poll(() => own.evaluate(() => innerHeight), { timeout: 10_000 }).toBeLessThan(560);
    await keepsItsRoom(own);
  });

  test('the banners over the workspace have a limit as well', async () => {
    test.setTimeout(120_000);
    a = await launchApp({ seedFolder: tempProjectFolder() });
    await expect(a.window.locator('nav .rail-row')).toHaveCount(1, { timeout: 25_000 });
    await expectSaved(a.home, (ws) => !!ws.layout, 'a layout');
    await a.close();
    const ws = readWorkspaceFile(a.home) as Record<string, unknown>;
    ws.historyRepairs = Array.from({ length: 10 }, (_, i) => ({
      id: `ceded:gone${i}:n`,
      kind: 'ceded',
      cardId: `gone${i}`,
      cardTitle: `Storefront ${i}`,
      nativeSessionId: 'n',
      keptByTitle: 'Billing',
    }));
    writeWorkspaceFile(a.home, ws);
    a = await launchApp({ home: a.home });
    const w = a.window;
    await size(a, 1008, 700);
    await expect(w.locator('[data-shell-notice="history"]')).toHaveCount(10, { timeout: 15_000 });
    const strip = await w
      .getByTestId('shell-notices')
      .evaluate((el) => ({ shown: el.clientHeight, all: el.scrollHeight, window: innerHeight }));
    expect(strip.all).toBeGreaterThan(strip.shown);
    expect(strip.shown).toBeLessThanOrEqual(strip.window * 0.38 + 1);
    const message = w.getByPlaceholder(/^Message .+…$/);
    await expect(message).toBeVisible({ timeout: 25_000 });
    expect(await usable(message, PANE)).toBeNull();
  });
});

test.describe('"Mark as seen" for a crash (issue 2334)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    await a?.cleanup();
    a = undefined;
  });

  test('from the menu of its tab, and of its pill when the sessions are on top', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const name = path.basename(folder);
    await expect(w.locator('nav .rail-row')).toHaveCount(1, { timeout: 25_000 });
    await addSession(a);
    const [one, two] = await w.evaluate(() => window.switchboard.sessions.cards());
    for (const c of [one, two]) await streamPrompter(a)(c.title, '!exit 3');
    await expectQueue(w, 2, 'crashed');

    await w.locator('.dv-tab .identity-tab').filter({ hasText: name }).click({ button: 'right' });
    await w.getByTestId('tab-menu').getByRole('menuitem', { name: 'Mark as seen', exact: true }).click();
    await expectQueue(w, 1, 'crashed');

    await w.locator('[data-placement="top"]').click();
    const other = [one, two].find((c) => c.title !== name)!;
    await w.locator(`[data-strip-pill="${other.cardId}"]`).click({ button: 'right' });
    await w.getByTestId('strip-menu').getByRole('menuitem', { name: 'Mark as seen', exact: true }).click();
    await expectQueue(w, 0);
  });
});

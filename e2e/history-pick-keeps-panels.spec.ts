// Issue 1695: picking a conversation from one card's History must change THAT
// card's conversation and nothing else.
//
// Dan's report: "I had about three or four tabs open with other sessions, and
// it closed out all my other sessions except for the one I was going to History
// in. They're still open over in the session list." Off the grid, still in the
// list: that is a fold (the ladder's `collapsed` rung), not a close.
//
// THE CAUSE. The History dialog is drawn INSIDE the card header, and a
// double-click on that header maximizes the card. A history row is a plain
// `div`, so the header's "not on a control" guard let it through: the first
// click of a double-click picked the row, and the double-click itself then
// reached the header and maximized the card, which folds every other card away.
// Double-clicking is how a lot of people open a row in a list.
//
// What only this spec can see: the real dialog inside the real header, the real
// maximize, and dockview's grid afterwards. Each variant opens three sessions,
// picks a past conversation in ONE of them, and then counts what is left.
import { test, expect, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  launchApp,
  LaunchedApp,
  pollAsync,
  registerTempDir,
  rungOf,
  sessionStatuses,
  skipPopoutOnLinux,
  tempProjectFolder,
} from './fixtures/app';

/** `slugForCwd`, restated, as in `session-history.spec.ts` (which says why) */
const slug = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();

const TITLE = 'A conversation from last week';
const OPENING = 'what did we settle on for the retry budget';

const rail = (w: Page) => w.locator('nav');
const row = (w: Page, title: string) => rail(w).locator('[draggable="true"]', { hasText: title }).first();
const tabs = (w: Page) => w.locator('.dv-tabs-container .dv-tab');
/** the places on screen that hold sessions */
const panes = (w: Page) => w.locator('.dv-groupview').filter({ visible: true });
/** the History button of the card whose tab is the open one in its place */
const historyOf = (w: Page, name: string) =>
  w
    .locator('.dv-groupview')
    .filter({ has: w.locator('.dv-tab.dv-active-tab', { hasText: name }) })
    .getByTestId('card-history');

/** a past conversation in `folder`, written where the CLI keeps them */
function seedConversation(home: string, folder: string): void {
  const conversation = '44444444-5555-6666-7777-888888888888';
  const dir = path.join(home, '.claude', 'projects', slug(folder));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, `${conversation}.jsonl`),
    [
      JSON.stringify({
        type: 'user',
        isSidechain: false,
        cwd: folder,
        message: { role: 'user', content: OPENING },
        uuid: 'u1',
      }),
      JSON.stringify({ type: 'ai-title', aiTitle: TITLE, sessionId: conversation }),
    ].join('\n') + '\n'
  );
}

/** open one more session, in its own folder (so nothing auto-groups) */
async function addSession(a: LaunchedApp): Promise<string> {
  const dir = tempProjectFolder();
  await a.app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
  }, dir);
  await a.window.getByRole('button', { name: '+ session' }).click();
  const name = path.basename(dir);
  await expect(row(a.window, name)).toBeVisible({ timeout: 25_000 });
  return name;
}

/** three sessions open; the first one's folder holds a past conversation */
async function threeSessions(
  env: Record<string, string> = {}
): Promise<{ a: LaunchedApp; first: string; others: string[] }> {
  const folder = tempProjectFolder();
  const home = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-1695-')));
  seedConversation(home, folder);
  const a = await launchApp({ seedFolder: folder, home, env });
  const first = path.basename(folder);
  await expect(tabs(a.window)).toHaveCount(1, { timeout: 25_000 });
  const others = [await addSession(a), await addSession(a)];
  await expect(tabs(a.window)).toHaveCount(3);
  return { a, first, others };
}

/** is a maximize held? Read off the ui blob, the same record a relaunch reads */
async function maximized(w: Page): Promise<string | null> {
  return w.evaluate(async () => {
    const ui = (await window.switchboard.workspace.getUi()) as {
      layoutMode?: { maximized?: string | null };
    } | null;
    return ui?.layoutMode?.maximized ?? null;
  });
}

/**
 * Everything the done-when names, still as it was: the main window's tabs, in
 * the same number of places, the other two sessions on the `expanded` rung, no
 * maximize, and three cards in main (nothing was closed either).
 */
async function expectUntouched(
  a: LaunchedApp,
  others: string[],
  placesBefore: number,
  tabsInMain = 3
): Promise<void> {
  const w = a.window;
  // "nothing moved" is only a claim once something has had time to: the fold
  // came from a sweep that runs after the click
  await w.waitForTimeout(1_500);
  await expect(tabs(w)).toHaveCount(tabsInMain);
  await expect(panes(w)).toHaveCount(placesBefore);
  for (const name of others) {
    expect(await rungOf(w, name), `${name} must still be on the grid`).toBe('expanded');
  }
  expect(await maximized(w)).toBeNull();
  expect(((await w.evaluate(() => window.switchboard.sessions.cards())) as unknown[]).length).toBe(3);
}

/** the card is IN the picked conversation: its opening prompt is replayed */
async function expectPicked(w: Page): Promise<void> {
  await expect(w.locator('[data-history-dialog]')).toHaveCount(0, { timeout: 15_000 });
  await expect(w.getByText(OPENING)).toBeVisible({ timeout: 25_000 });
}

test.describe('a History pick leaves the other panels alone (issue 1695)', () => {
  let a: LaunchedApp;

  test.afterEach(async () => {
    await a?.cleanup();
  });

  test('tabs in one place: a DOUBLE-CLICKED row changes only that card', async () => {
    test.setTimeout(180_000);
    const opened = await threeSessions();
    a = opened.a;
    const w = a.window;
    await row(w, opened.first).click();
    await expect(w.locator('.dv-active-tab')).toContainText(opened.first);
    const placesBefore = await panes(w).count();

    await historyOf(w, opened.first).click();
    const pick = w.locator('[data-history-row]').filter({ hasText: TITLE });
    await expect(pick).toHaveCount(1, { timeout: 15_000 });
    await pick.dblclick();

    await expectPicked(w);
    await expectUntouched(a, opened.others, placesBefore);
  });

  test('tabs in one place: a single click changes only that card', async () => {
    test.setTimeout(180_000);
    const opened = await threeSessions();
    a = opened.a;
    const w = a.window;
    await row(w, opened.first).click();
    await expect(w.locator('.dv-active-tab')).toContainText(opened.first);
    const placesBefore = await panes(w).count();

    await historyOf(w, opened.first).click();
    const pick = w.locator('[data-history-row]').filter({ hasText: TITLE });
    await expect(pick).toHaveCount(1, { timeout: 15_000 });
    await pick.click();

    await expectPicked(w);
    await expectUntouched(a, opened.others, placesBefore);
  });

  test('side by side: a double-clicked row leaves the other two places as they were', async () => {
    test.setTimeout(180_000);
    const opened = await threeSessions();
    a = opened.a;
    const w = a.window;
    await w.locator('[data-layout-preset="columns3"]').click();
    await expect(panes(w)).toHaveCount(3, { timeout: 15_000 });

    await historyOf(w, opened.first).click();
    const pick = w.locator('[data-history-row]').filter({ hasText: TITLE });
    await expect(pick).toHaveCount(1, { timeout: 15_000 });
    await pick.dblclick();

    await expectPicked(w);
    await expectUntouched(a, opened.others, 3);
  });

  test('popped out: a double-clicked row in the popout leaves the main window as it was', async () => {
    // a second OS window, hence the Linux skip every popout spec takes
    skipPopoutOnLinux();
    test.setTimeout(180_000);
    const opened = await threeSessions();
    a = opened.a;
    const w = a.window;
    await row(w, opened.first).click();
    await expect(w.locator('.dv-active-tab')).toContainText(opened.first);
    await w.getByTitle('Pop out into its own window').filter({ visible: true }).click();
    // BY URL, not by "the other one" (session.spec.ts's rule)
    await expect
      .poll(() => a.app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 15_000 })
      .toBe(1);
    const popout = a.app.windows().find((p) => p.url().includes('popout.html'))!;
    await popout.waitForLoadState('domcontentloaded');
    await expect(tabs(w)).toHaveCount(2, { timeout: 15_000 });
    const placesBefore = await panes(w).count();

    await popout.getByTestId('card-history').filter({ visible: true }).click();
    const pick = popout.locator('[data-history-row]').filter({ hasText: TITLE });
    await expect(pick).toHaveCount(1, { timeout: 15_000 });
    await pick.dblclick();

    await expectPicked(popout);
    await expectUntouched(a, opened.others, placesBefore, 2);
    // the popped-out card is still out, in its own window
    expect(a.app.windows().filter((p) => p.url().includes('popout.html'))).toHaveLength(1);
    // close it the way the popout specs do, before teardown
    await popout.evaluate(() => window.close());
  });

  test('a WORKING session: double-click, say yes, and only that card changes', async () => {
    test.setTimeout(180_000);
    const opened = await threeSessions({ SWITCHBOARD_FAKE_PROVIDER: 'stream' });
    a = opened.a;
    const w = a.window;
    await row(w, opened.first).click();
    await expect(w.locator('.dv-active-tab')).toContainText(opened.first);
    const placesBefore = await panes(w).count();

    // a turn that never ends, in the card the pick is made from
    const box = w.getByPlaceholder(/^Message .+…$/).filter({ visible: true });
    await box.click();
    await box.fill('!hang');
    await box.press('Enter');
    await pollAsync(
      async () => ((await sessionStatuses(a)).get(opened.first) === 'working' ? true : null),
      'the session to be working'
    );

    await historyOf(w, opened.first).click();
    const pick = w.locator('[data-history-row]').filter({ hasText: TITLE });
    await expect(pick).toHaveCount(1, { timeout: 15_000 });
    await pick.dblclick();
    // the question is drawn where the list was; whatever the second click hit,
    // answer it yes once it can be pressed
    const ok = w.locator('[data-history-confirm-ok]');
    await expect(ok).toBeEnabled({ timeout: 15_000 });
    await ok.click();

    await expectPicked(w);
    await expectUntouched(a, opened.others, placesBefore);
  });
});

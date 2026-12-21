// After a relaunch, restored sessions start a few at a time (issue 2040).
//
// A tiled workspace of eight session cards, every one of them on screen, is
// relaunched. Before this change all eight called `sessions:create` in the same
// tick. Now the card being looked at starts at once, a few more start beside
// it, and the rest say "Not started yet" until their turn comes — or until the
// user opens one, which starts it at once. In the end every card is running.
//
// The workspace is made by `fixtures/tile-workspace` (boot once with one real
// card, clone it, tile the saved layout, boot again). Fake CLI, direct
// transport, no real turns.
import { test, expect } from '@playwright/test';
import { launchApp, LaunchedApp, persistedLayout, expectSaved, tempProjectFolder } from './fixtures/app';
import { teardown } from './fixtures/stream-session';
import { tileWorkspace } from './fixtures/tile-workspace';

test.afterAll(async () => teardown());

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const CARDS = 8;

test.describe('restored sessions start a few at a time (issue 2040)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('a tiled relaunch: some cards wait and say so, opening one starts it, and all of them start', async () => {
    test.setTimeout(150_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const first = a;
    await expect(first.window.getByPlaceholder(/^Message .+…$/)).toBeVisible({ timeout: 25_000 });
    await expectSaved(
      first.home,
      (ws) => Object.keys(persistedLayout(ws).panels ?? {}).some((k) => k.startsWith('session-')),
      'the card in the layout'
    );
    await first.close();
    tileWorkspace(first.home, CARDS);

    // The gap a start slot stays taken after main answers, stretched from
    // 1.5 s to 10 s (a test-build seam) so a waiting card holds still long
    // enough to look at and click: with the fake CLI every start answers in
    // well under a second, and at 1.5 s the queue drains before a click lands.
    a = await launchApp({ home: first.home, env: { ...DIRECT, SWITCHBOARD_RESTORE_START_GAP_MS: '10000' } });
    const w = a.window;
    const groups = w.locator('.dv-groupview');
    const prompts = w.getByPlaceholder(/^Message .+…$/);
    await expect(groups).toHaveCount(CARDS, { timeout: 25_000 });

    // A few start at once — the focused one among them — and the rest wait
    // their turn and say so. (Three slots, plus the focused card when it asked
    // after the slots had filled.)
    const waiting = w.getByTestId('card-waiting-to-start');
    await expect(prompts.first()).toBeVisible({ timeout: 25_000 });
    await expect(groups.first().getByPlaceholder(/^Message .+…$/)).toBeVisible();
    await expect(waiting.first()).toContainText('Not started yet');
    const waitingAtFirst = await waiting.count();
    expect(waitingAtFirst).toBeGreaterThanOrEqual(CARDS - 4);
    expect(await prompts.count()).toBeLessThanOrEqual(4);

    // Start now on the LAST card in line starts it at once, ahead of the ones
    // queued before it: they are still waiting when it is up.
    const lastId = await waiting.last().getAttribute('data-card-id');
    expect(lastId).toBeTruthy();
    const index = await groups.evaluateAll(
      (els, id) => els.findIndex((g) => !!g.querySelector(`[data-card-id="${id}"]`)),
      lastId
    );
    expect(index).toBeGreaterThan(0);
    const clicked = groups.nth(index);
    await clicked.getByRole('button', { name: 'Start now' }).click();
    await expect(clicked.getByPlaceholder(/^Message .+…$/)).toBeVisible({ timeout: 8_000 });
    await expect(clicked.getByTestId('card-waiting-to-start')).toHaveCount(0);
    expect(await waiting.count(), 'the others are still in line').toBeGreaterThan(0);

    // ...and in the end every one of them is running, without being touched
    await expect(waiting).toHaveCount(0, { timeout: 60_000 });
    await expect(prompts).toHaveCount(CARDS, { timeout: 30_000 });
  });
});

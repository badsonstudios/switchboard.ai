// P2-E9-07 — §5.8's layout modes (grid · focus · queue) and the maximize toggle.
//
// E9-05 proved the LADDER: one session moving between four rungs, and coming
// back to exactly the slot it left. This file is the workspace-level claim —
// one setting that puts EVERY session on a rung at once:
//
//   • focus folds everything but the card you are in, and the big card FOLLOWS
//     you when you click another session;
//   • queue expands only the sessions that need a human, and expands one the
//     instant it starts needing one — driven through the REAL hook listener, so
//     what moves the card is the real status machine and not a mock;
//   • the mode survives a relaunch (§5.25, the ui blob);
//   • maximize round-trips, by double-click and by its command, and puts the
//     PRIOR arrangement back rather than re-applying the mode.
import { test, expect, Page } from '@playwright/test';
import path from 'path';
import {
  launchApp,
  LaunchedApp,
  tempProjectFolder,
  persistedUi,
  readWorkspaceFile,
  skipPopoutOnLinux,
  permissionHolder,
  rungOf,
  streamPrompter,
  expectSaved,
} from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const rail = (w: Page) => w.locator('nav');
const row = (w: Page, title: string) =>
  rail(w).locator('[draggable="true"]', { hasText: title }).first();
const tabs = (w: Page) => w.locator('.dv-tabs-container .dv-tab');
// THE COLLAPSED STRIP IS GONE (#1164). What it listed is marked in the Sessions
// list instead: a session that is folded away (collapsed or hidden) has a dashed
// edge on its row. So "the strip" below is the list's folded rows, and a click
// on one brings the session back exactly as a click on a strip row did. The
// names are kept so the bodies below read as they always have.
const strip = (w: Page) => w.locator('nav .rail-row[data-folded="true"]');
const stripRows = strip;
const stripRow = (w: Page, title: string) => strip(w).filter({ hasText: title });
const modeChip = (w: Page) => w.getByTestId('layout-mode');
/**
 * The header of whichever card is on screen.
 *
 * ONE element, because every card these tests open lands in the same dockview
 * group (addSessionCard reuses the first grid group) and dockview mounts only
 * the visible panel. A future change that splits new cards across groups would
 * turn this into a strict-mode failure rather than a silent wrong answer.
 *
 * A card handed back by a CLOSED POPOUT does not always land in the group it
 * left, which is why the suspended-header test below locates its header by
 * name instead of through this helper.
 */
const cardHeader = (w: Page) => w.getByTestId('card-header').filter({ visible: true });

/** run a palette command by its visible title */
async function palette(w: Page, title: string): Promise<void> {
  await w.keyboard.press(`${MOD}+Shift+P`);
  await w.getByPlaceholder('Type a command or a session name…').fill(title);
  await w.keyboard.press('Enter');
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

/** how many live sessions the main process is running */
async function liveCount(w: Page): Promise<number> {
  return w.evaluate(async () => (await window.switchboard.sessions.list()).length);
}

test.describe('layout modes (E9-07)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('focus mode leaves one card and folds the rest — and the big card follows you', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const first = path.basename(folder);
    await expect(tabs(w)).toHaveCount(1, { timeout: 25_000 });
    const second = await addSession(a);
    const third = await addSession(a);
    await expect(tabs(w)).toHaveCount(3);
    // grid is the default: nothing is folded until a mode is chosen
    await expect(strip(w)).toHaveCount(0);

    await row(w, second).click();
    await expect(w.locator('.dv-active-tab')).toContainText(second);
    await palette(w, 'Layout: Focus — one big card, the rest folded away');

    // one large + slim strips (§5.8), and the large one is the card you are in
    await expect(tabs(w)).toHaveCount(1, { timeout: 15_000 });
    await expect(tabs(w).first()).toContainText(second);
    await expect(stripRows(w)).toHaveCount(2);
    await expect(stripRow(w, first)).toBeVisible();
    await expect(stripRow(w, third)).toBeVisible();
    // NOTHING was closed: a mode is a map of card -> rung, never a close
    await expect(rail(w).locator('[draggable="true"]')).toHaveCount(3);
    expect(await liveCount(w)).toBe(3);

    // click another session: it becomes the big card and the old one folds. This
    // is what makes focus a MODE and not a one-off rearrangement.
    await stripRow(w, third).click();
    await expect(tabs(w).first()).toContainText(third, { timeout: 25_000 });
    await expect(tabs(w)).toHaveCount(1);
    await expect(stripRow(w, second)).toBeVisible();
    await expect(stripRows(w)).toHaveCount(2);

    // ...and grid gives every session its card back
    await palette(w, 'Layout: Grid — every session gets a card');
    await expect(tabs(w)).toHaveCount(3, { timeout: 25_000 });
    await expect(strip(w)).toHaveCount(0);
    expect(await liveCount(w)).toBe(3);
  });

  test('queue mode expands a session the instant it needs attention', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const first = path.basename(folder);
    await expect(tabs(w)).toHaveCount(1, { timeout: 25_000 });
    const second = await addSession(a);
    const third = await addSession(a);
    await expect(tabs(w)).toHaveCount(3);

    await row(w, first).click();
    await palette(w, 'Layout: Queue — only the sessions that need you');
    // nothing needs a human yet, so only the card you are IN is left standing —
    // the workspace must not empty itself out from under you
    await expect(tabs(w)).toHaveCount(1, { timeout: 15_000 });
    await expect(tabs(w).first()).toContainText(first);
    await expect(stripRows(w)).toHaveCount(2);

    // now one of the folded sessions blocks on a permission. Nobody clicked
    // anything: the status machine did this.
    // A REAL held request (#952): `PreToolUse` is no longer registered, and a
    // permission `Notification` is dropped before it can move a badge (#313).
    // `!perm` is what a permission IS on this transport. Assertions unchanged.
    await permissionHolder(a)(third);
    await expect(tabs(w)).toHaveCount(2, { timeout: 25_000 });
    await expect(stripRows(w)).toHaveCount(1);
    await expect(stripRow(w, second)).toBeVisible();

    // Move to the session that is NOT blocked. The blocked one must stay
    // expanded — queue mode holds it up, and this is the assertion E9-05's
    // reveal-on-attention cannot produce on its own: the card you LEFT folds,
    // and the one that needs a human does not.
    await stripRow(w, second).click();
    await expect(tabs(w).filter({ hasText: second })).toHaveCount(1, { timeout: 25_000 });
    await expect(stripRow(w, first)).toBeVisible({ timeout: 25_000 });
    await expect(tabs(w).filter({ hasText: third })).toHaveCount(1);
    await expect(tabs(w)).toHaveCount(2);
    expect(await liveCount(w)).toBe(3);
  });

  // #1427: since #1413 a dismissed "waiting" reads calm on every surface, and
  // the layout rules read the same derived value — so queue mode stops holding
  // the session up, focus mode stops sparing it, and the NEXT finished turn
  // holds it up again. Driven by the fake stream CLI: `hello` is a turn that
  // finishes, exactly as dismiss-waiting.spec drives it.
  test('a dismissed "waiting" lets go in queue and focus mode; the next finished turn holds it up again (#1427)', async () => {
    test.setTimeout(240_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    const first = path.basename(folder);
    await expect(tabs(w)).toHaveCount(1, { timeout: 25_000 });
    const second = await addSession(a);
    await expect(tabs(w)).toHaveCount(2);
    const railRow = (title: string) => rail(w).locator('.rail-row').filter({ hasText: title });
    const prompt = streamPrompter(a);

    await row(w, first).click();
    await expect(w.locator('.dv-active-tab')).toContainText(first);
    await palette(w, 'Layout: Queue — only the sessions that need you');
    await expect(tabs(w)).toHaveCount(1, { timeout: 15_000 });
    await expect(stripRow(w, second)).toBeVisible();

    // its turn finishes: "waiting", and queue mode holds it up
    await prompt(second, 'hello');
    await expect(railRow(second)).toHaveAttribute('data-wait-state', 'waiting', { timeout: 30_000 });
    await expect(tabs(w)).toHaveCount(2, { timeout: 25_000 });

    // dismissed on its row (the word only: it does not open the session), and
    // queue mode lets it go like any calm session
    await railRow(second).locator('[data-dismiss-waiting="row"]').click();
    await expect(railRow(second)).not.toHaveAttribute('data-wait-state', /./);
    await expect(tabs(w)).toHaveCount(1, { timeout: 15_000 });
    await expect(tabs(w).first()).toContainText(first);
    await expect(stripRow(w, second)).toBeVisible();

    // the next turn that finishes is "waiting" again, and held up again
    await prompt(second, 'hello');
    await expect(railRow(second)).toHaveAttribute('data-wait-state', 'waiting', { timeout: 30_000 });
    await expect(tabs(w)).toHaveCount(2, { timeout: 25_000 });

    // focus mode folds everything but the card you are in, and spares a
    // session that needs you — until its "waiting" is dismissed
    await palette(w, 'Layout: Focus — one big card, the rest folded away');
    await expect(modeChip(w)).toContainText('Focus');
    await w.waitForTimeout(500); // let a stray sweep fold it before we believe it is spared
    await expect(tabs(w)).toHaveCount(2);
    await railRow(second).locator('[data-dismiss-waiting="row"]').click();
    await expect(tabs(w)).toHaveCount(1, { timeout: 15_000 });
    await expect(tabs(w).first()).toContainText(first);
    await expect(stripRow(w, second)).toBeVisible();
    expect(await liveCount(w)).toBe(2);
  });

  test('the mode survives a relaunch, and the chip says which one you are on', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const first = path.basename(folder);
    await expect(tabs(a.window)).toHaveCount(1, { timeout: 25_000 });
    const second = await addSession(a);
    await expect(tabs(a.window)).toHaveCount(2);

    // The chip is the answer to "why is everything folded away all of a
    // sudden?", so it is only drawn when there is something to answer: not
    // in the plain grid (#1147 gave that spot to the arrangement buttons),
    // and back the moment a mode is on. The key is how you get there.
    await expect(modeChip(a.window)).toHaveCount(0);
    await row(a.window, first).click();
    await a.window.keyboard.press(`${MOD}+Shift+L`);
    await expect(modeChip(a.window)).toContainText('Focus');
    await expect(tabs(a.window)).toHaveCount(1, { timeout: 15_000 });
    await expect(stripRow(a.window, second)).toBeVisible();

    const home = a.home;
    await expectSaved(home, (ws) => persistedUi(ws).layoutMode?.mode === 'focus', 'the Focus mode');
    await a.close();

    // the mode is in the ui blob, where the done-when says it lives
    const ui = persistedUi(readWorkspaceFile(home));
    expect(ui.layoutMode?.mode).toBe('focus');

    a = await launchApp({ home });
    const w = a.window;
    await expect(row(w, first)).toBeVisible({ timeout: 25_000 });
    await expect(modeChip(w)).toContainText('Focus');
    // and the workspace comes back arranged, not merely labelled
    await expect(tabs(w)).toHaveCount(1);
    await expect(stripRow(w, second)).toBeVisible();
  });

  test('double-clicking a card header maximizes it, and puts the PRIOR layout back', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const first = path.basename(folder);
    await expect(tabs(w)).toHaveCount(1, { timeout: 25_000 });
    const second = await addSession(a);
    const third = await addSession(a);
    await expect(tabs(w)).toHaveCount(3);

    // hide one BY HAND first: "restores the prior layout" has to mean the
    // arrangement that was there, not a re-run of the current mode — which
    // would drag this session back into the grid uninvited
    await row(w, third).click();
    await palette(w, 'Hide session (keeps it running)');
    await expect(tabs(w)).toHaveCount(2);

    await row(w, first).click();
    await expect(w.locator('.dv-active-tab')).toContainText(first);
    await cardHeader(w).dblclick({ position: { x: 4, y: 4 } });

    await expect(tabs(w)).toHaveCount(1, { timeout: 15_000 });
    await expect(tabs(w).first()).toContainText(first);
    await expect(stripRow(w, second)).toBeVisible();
    // the hand-hidden session is still hidden: maximize put the rest away, it
    // did not go and fetch one
    await expect(stripRows(w)).toHaveCount(2); // the folded one, and the hand-hidden one
    await expect.poll(() => rungOf(w, third)).toBe('hidden');

    // A held maximize is not a trap: §5.8 says clicking a session anywhere
    // reveals it, so going to look at the folded one has to work — and stick.
    await stripRow(w, second).click();
    await expect(tabs(w)).toHaveCount(2, { timeout: 25_000 });
    await expect(strip(w)).toHaveCount(1); // only the hand-hidden one is still away
    // give a stray reactive sweep a chance to undo it before we believe it
    await w.waitForTimeout(500);
    await expect(tabs(w)).toHaveCount(2);

    // #813: and LEAVING it again must not fold it. The owner's repro — a card
    // clicked while a maximize was held collapsed the moment focus moved on, by
    // clicking a card in the workspace or a row in the rail alike. Asserted
    // BEFORE the un-maximize below, whose restore would otherwise re-expand
    // the folded card and hide the bug (it did, for six weeks).
    await tabs(w).filter({ hasText: first }).click();
    await expect(w.locator('.dv-active-tab')).toContainText(first);
    await w.waitForTimeout(500);
    await expect(tabs(w)).toHaveCount(2);
    await expect(strip(w)).toHaveCount(1); // only the hand-hidden one is still away
    await row(w, second).click();
    await expect(w.locator('.dv-active-tab')).toContainText(second);
    await row(w, first).click();
    await expect(w.locator('.dv-active-tab')).toContainText(first);
    await w.waitForTimeout(500);
    await expect(tabs(w)).toHaveCount(2);
    await expect(strip(w)).toHaveCount(1); // only the hand-hidden one is still away

    // ...and again puts it back exactly as it was — including the hidden one
    // STAYING hidden
    await cardHeader(w).dblclick({ position: { x: 4, y: 4 } });
    await expect(tabs(w)).toHaveCount(2, { timeout: 25_000 });
    await expect(strip(w)).toHaveCount(1); // only the hand-hidden one is still away
    await expect(rail(w).locator('[draggable="true"]')).toHaveCount(3);
    expect(await liveCount(w)).toBe(3);

    // the keyboard is an equal of the gesture (§5.8: hiding chrome never
    // removes capability)
    await w.keyboard.press(`${MOD}+Shift+M`);
    await expect(tabs(w)).toHaveCount(1, { timeout: 15_000 });
    await w.keyboard.press(`${MOD}+Shift+M`);
    await expect(tabs(w)).toHaveCount(2, { timeout: 25_000 });
    await expect(strip(w)).toHaveCount(1); // only the hand-hidden one is still away
  });

  // #216 — the gesture on the one card that used to have nowhere to receive it.
  // A suspended card (restored with the app, or handed back by a popout window
  // closing) drew its overlay and no header at all, so `Ctrl+Shift+M` worked on
  // it and the double-click had no target: the manual had to write that
  // exception down. This is the exception being gone.
  test('a SUSPENDED card takes the same double-click (#216)', async () => {
    // the only route to a suspended card a user can drive: pop out, close the
    // OS window (E8-04). That is a second window, hence the Linux skip the
    // popout tests all take.
    skipPopoutOnLinux();
    test.slow(); // two sessions, a popout round trip, then the maximize pair
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const first = path.basename(folder);
    await expect(tabs(w)).toHaveCount(1, { timeout: 25_000 });
    const second = await addSession(a);
    await expect(tabs(w)).toHaveCount(2);

    await row(w, first).click();
    await expect(w.locator('.dv-active-tab')).toContainText(first);
    await w.getByTitle('Pop out into its own window').click();
    // BY URL, not by "the other one": devtools or a rescued window would both
    // satisfy `!== w` and neither hosts a session (session.spec.ts's rule).
    await expect
      .poll(() => a.app.windows().filter((p) => p.url().includes('popout.html')).length, {
        timeout: 15_000,
      })
      .toBe(1);
    const popout = a.app.windows().find((p) => p.url().includes('popout.html'))!;
    // and let it finish arriving before closing it — closing the shell
    // mid-adoption is a CI-only flake nobody enjoys diagnosing
    await popout.waitForLoadState('domcontentloaded');
    await popout.evaluate(() => window.close());
    await expect.poll(() => a.app.windows().length, { timeout: 15_000 }).toBe(1);
    await expect(w.getByTestId('card-overlay').getByText('Session suspended')).toBeVisible({
      timeout: 15_000,
    });

    // BY NAME rather than by `cardHeader`: a card handed back by a closed
    // popout does not always land in the group it left, so "the visible header"
    // can legitimately be two of them here. By its group's OPEN TAB, because
    // #905 took the name out of the header itself.
    const suspendedHeader = w
      .locator('.dv-groupview')
      .filter({ has: w.locator('.dv-tab.dv-active-tab', { hasText: first }) })
      .getByTestId('card-header')
      .filter({ visible: true });
    await expect(suspendedHeader).toBeVisible({ timeout: 15_000 });
    await suspendedHeader.dblclick({ position: { x: 4, y: 4 } });

    await expect(tabs(w)).toHaveCount(1, { timeout: 15_000 });
    await expect(tabs(w).first()).toContainText(first);
    await expect(stripRow(w, second)).toBeVisible();
    // ...and it is still SUSPENDED. Maximizing a card is a request about the
    // workspace, not about the session — nothing here may quietly resume it.
    await expect(w.getByTestId('card-overlay').getByText('Session suspended')).toBeVisible();

    await suspendedHeader.dblclick({ position: { x: 4, y: 4 } });
    await expect(tabs(w)).toHaveCount(2, { timeout: 25_000 });
    await expect(strip(w)).toHaveCount(0);
    await expect(w.getByTestId('card-overlay').getByText('Session suspended')).toBeVisible();
  });
});

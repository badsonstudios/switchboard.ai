// P2-E9-10 — §5.8's focus-stealing policy (i3 `focus_on_window_activation`).
//
// The four modes govern one thing: what a session that finishes or needs a
// human is allowed to do to the screen you are looking at. The rules themselves
// are pure and unit-tested (lib/focus-policy, lib/ladder); this file proves the
// wiring against the REAL status machine — the hook listener, dockview's own
// idea of what is on screen, and the ui blob on disk.
//
// The done-when, in the item's own words:
//   • under `urgent` nothing ever steals focus (its row is marked, and that is all);
//   • under `smart` a visible card focuses while a hidden one only marks urgent;
//   • the setting persists.
import { test, expect, Page } from '@playwright/test';
import path from 'path';
import {
  answerHeldPermissions,
  E2E_NO_ACTIVATE_ENV,
  launchApp,
  LaunchedApp,
  tempProjectFolder,
  hookPoster,
  gridLeafViews,
  persistedLayout,
  persistedUi,
  readWorkspaceFile,
  writeWorkspaceFile,
  openEventsDrawer,
  permissionHolder,
  setOnFrontCard,
  readOnFrontCard,
  skipPopoutOnLinux,
  expectSaved,
  firstLeafViewCount,
} from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const rail = (w: Page) => w.locator('nav');
const row = (w: Page, title: string) =>
  rail(w).locator('[draggable="true"]', { hasText: title }).first();
const tabs = (w: Page) => w.locator('.dv-tabs-container .dv-tab');
const groups = (w: Page) => w.locator('.dv-groupview');
/** a session's row in the Sessions list — where "this one needs you" shows
 *  since the row of lamps was removed (#1164) */
const listed = (w: Page, title: string) =>
  w.locator('nav .rail-row', { hasText: title }).first();
const eventRows = (w: Page) => w.locator('[data-event-kind]');
const nextUp = (w: Page) => w.locator('[data-event-kind][data-next="true"]');

/** The session the workspace is FOCUSED on — the rail marks its row current,
 *  from dockview's own active panel, so this is the app's answer not the
 *  test's. Same handle `a11y-keyboard.spec.ts` reads. */
const focused = (w: Page) => rail(w).locator('[data-rail-open][aria-current="true"]');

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

/** the rail's session titles, in rail order */
async function railTitles(w: Page): Promise<string[]> {
  const cards = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{
    title: string;
  }>;
  return cards.map((c) => c.title);
}

/** Set ONE session's focus-stealing override, on its own card's "…" menu
 *  (#1168: it was on the list's right-click menu). Brings that session to the
 *  front to do it. */
async function setSessionFocusPolicy(w: Page, title: string, value: string): Promise<void> {
  await row(w, title).click();
  await expect(focused(w)).toHaveText(new RegExp(title));
  await setOnFrontCard(w, 'card-focus-policy', value);
}

/**
 * Two REAL session cards in two side-by-side dockview groups — the only
 * arrangement in which "its card is visible" and "its card exists" differ, and
 * therefore the only one in which `smart` can be told from `urgent` at all.
 *
 * Arranged by rewriting the persisted layout rather than performed, for the
 * reason ladder.spec.ts gives: splitting through the UI needs dockview's own
 * drag-and-drop state, which a synthetic dragstart does not produce.
 */
async function twoGroups(): Promise<LaunchedApp> {
  const first = await launchApp({ seedFolder: tempProjectFolder() });
  await expect(tabs(first.window)).toHaveCount(1, { timeout: 25_000 });
  await addSession(first);
  await expect(tabs(first.window)).toHaveCount(2);
  await expectSaved(first.home, (ws) => firstLeafViewCount(ws) === 2, 'two panels in the layout');
  await first.close();

  const ws = readWorkspaceFile(first.home);
  const layout = persistedLayout(ws);
  const views = gridLeafViews(layout.grid.root.data[0]);
  expect(views.length, 'need two panels to split').toBe(2);
  const half = Math.floor(layout.grid.width / 2);
  layout.grid.root.data = [
    { type: 'leaf', data: { views: views.slice(0, 1), activeView: views[0], id: '1' }, size: half },
    { type: 'leaf', data: { views: views.slice(1), activeView: views[1], id: '2' }, size: half },
  ];
  writeWorkspaceFile(first.home, ws);

  const a = await launchApp({ home: first.home });
  await expect(a.window.locator('.dv-groupview')).toHaveCount(2, { timeout: 25_000 });
  return a;
}

test.describe('focus-stealing policy (E9-10)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('smart: a card you can SEE takes focus; one behind a tab does not', async () => {
    // The done-when's first half, and the distinction the whole default turns
    // on. "Visible" is dockview's answer, not a rung — by default every card
    // lands in ONE group, so a rung test would call three stacked sessions
    // visible when two of them show nothing but a tab label, and the default
    // mode would flip the tab out from under whatever you were typing in.
    a = await twoGroups();
    const w = a.window;
    await expect(groups(w)).toHaveCount(2);
    const [first, second] = await railTitles(w);
    const post = await hookPoster(a, 2);

    // stand in the first card; the second is beside it, on screen
    await row(w, first).click();
    await expect(focused(w)).toHaveText(new RegExp(first));

    // it finishes. Both cards are on screen, so `smart` jumps.
    await post(second, { hook_event_name: 'Stop' });
    await expect(focused(w)).toHaveText(new RegExp(second), { timeout: 20_000 });

    // Now a THIRD session, which lands in the first group and pushes `first`
    // behind a tab — a card that still has a panel but shows nothing.
    const third = await addSession(a);
    await expect(tabs(w)).toHaveCount(3);
    await expect(focused(w)).toHaveText(new RegExp(third), { timeout: 20_000 });

    // the hidden-behind-a-tab session finishes: its row says so and NOTHING
    // else moves. This is the case the naive rung test gets wrong.
    await post(first, { hook_event_name: 'Stop' });
    // ("finished", its own count since #1219, and not "needs you")
    await expect(listed(w, first)).toHaveAttribute('data-finished', 'true', { timeout: 20_000 });
    await expect(focused(w)).toHaveText(new RegExp(third));
    await expect(tabs(w)).toHaveCount(3); // and no card was rearranged
  });

  test('urgent: nothing ever steals focus (the row is marked, no more) — and `focus` always does', async () => {
    // The done-when's headline, and its opposite in the same launch, so the two
    // are proved against the same workspace rather than two similar ones.
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const first = path.basename(folder);
    await expect(tabs(w)).toHaveCount(1, { timeout: 25_000 });
    const second = await addSession(a);
    await expect(tabs(w)).toHaveCount(2);

    await palette(w, 'When any session needs you: never jump, just mark it in the list');

    // take the second session out of the workspace entirely, then stand in the
    // first: anything that moved would be unmistakable
    await row(w, second).click();
    await palette(w, 'Hide session (keeps it running)');
    await expect(tabs(w)).toHaveCount(1);
    await row(w, first).click();
    await expect(focused(w)).toHaveText(new RegExp(first));

    // it blocks on a permission. Under `urgent` the marked row is the WHOLE response:
    // no focus, and the workspace is not rearranged either — E9-05's reveal is
    // itself a rearrangement, and "never steal" cannot coexist with it.
    // A REAL held request (#952): `PreToolUse` is no longer registered, and a
    // permission `Notification` is dropped before it can move a badge (#313).
    // `!perm` is what a permission IS on this transport. Assertions unchanged.
    await permissionHolder(a)(second);
    await expect(listed(w, second)).toHaveAttribute('data-needs-you', 'true', { timeout: 20_000 });
    await expect(tabs(w)).toHaveCount(1);
    await expect(focused(w)).toHaveText(new RegExp(first));

    // ...and at the other end of the ladder, `focus` brings a session that is
    // not even in the workspace all the way back, and hands it the cursor.
    await palette(w, 'When any session needs you: always jump to it');
    // ANSWER the hold, through the door the bar's own button uses. This used
    // to be a posted `UserPromptSubmit`, which only ever looked like an
    // answer because a hook could clear a request that was still held (#1258).
    expect(await answerHeldPermissions(a)).toBe(1);
    await expect(listed(w, second)).toHaveAttribute('data-needs-you', 'false', { timeout: 20_000 });
    await permissionHolder(a)(second);
    await expect(tabs(w)).toHaveCount(2, { timeout: 20_000 });
    await expect(focused(w)).toHaveText(new RegExp(second));
  });

  test('a per-session `none` override stays silent, and survives a relaunch', async () => {
    // §5.8 names `none` without glossing it; i3's own manual is the reference
    // the bullet cites, and there `none` means the request is ignored — neither
    // focused nor marked urgent. Here that is: nothing moves, and the session
    // does not join the attention queue. It is still in the LOG, because §5.12
    // draws that line and a silenced session must not become an invisible one.
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const first = path.basename(folder);
    await expect(tabs(w)).toHaveCount(1, { timeout: 25_000 });
    const second = await addSession(a);
    await expect(tabs(w)).toHaveCount(2);
    await hookPoster(a, 2);

    await setSessionFocusPolicy(w, second, 'none');
    await row(w, first).click();
    await expect(focused(w)).toHaveText(new RegExp(first));

    await permissionHolder(a)(second);
    // the event lands — the log still has it, and so does the rail. The drawer
    // is collapsed by default (P2-E14-01), and this test reads BOTH a presence
    // and an absence off its rows, so it has to be open for either to mean
    // anything.
    await openEventsDrawer(w);
    await expect(eventRows(w)).toHaveCount(1, { timeout: 20_000 });
    // ...but nothing is next up, so Ctrl+Space has nowhere to go and the count
    // that enables it is zero
    await expect(nextUp(w)).toHaveCount(0);
    await expect(focused(w)).toHaveText(new RegExp(first));

    // the OTHER session is not silenced, and proves the filter is per session
    // (A held permission, not a finished turn: `first` is the card in front
    // and we have just been clicking, so its finishing would be SEEN at once
    // and never queued, #1219. A permission is never cleared by looking.)
    await permissionHolder(a)(first);
    await expect(nextUp(w)).toHaveCount(1, { timeout: 20_000 });

    // and the choice is in the blob, and comes back saying the same thing
    const cards = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{
      title: string;
      cardId: string;
    }>;
    const cardId = cards.find((c) => c.title === second)!.cardId;
    const home = a.home;
    await a.close();
    const ui = persistedUi(readWorkspaceFile(home));
    expect(ui.focusPolicy?.cards?.[cardId]).toBe('none');
    // the global was never touched, so it writes nothing at all: an untouched
    // setting must not accrete a record
    expect(ui.focusPolicy?.global).toBeUndefined();

    a = await launchApp({ home });
    await expect(row(a.window, second)).toBeVisible({ timeout: 25_000 });
    await row(a.window, second).click();
    await expect(focused(a.window)).toHaveText(new RegExp(second));
    expect(await readOnFrontCard(a.window, 'card-focus-policy')).toBe('none');
  });
});

// #756 — the OS half: the WINDOW hosting the session comes forward too.
//
// PLAYWRIGHT CANNOT SEE OS FOCUS MOVE BETWEEN WINDOWS, so this proves the raise
// is REQUESTED and DECIDED, not that Windows performed it. Main records every
// request it receives (non-packaged builds only) with its outcome; the spec
// reads that list. The raise itself — the measured minimize/restore — is unit
// tested in `window-activation.test.ts`, and `spike/findings/756-foreground-lock.md`
// is the measurement of what Windows allows.
//
// LAUNCHED QUIET ON PURPOSE, everywhere including CI (`[E2E_NO_ACTIVATE_ENV]:
// '1'`). Two reasons: a spec must never take the developer's foreground (#1332),
// and the outcome is then deterministic — `no-activate` sits below the person's
// own gates (master switch, quiet hours) and above "was it already in front",
// which depends on what else the machine is doing.
const QUIET = { [E2E_NO_ACTIVATE_ENV]: '1' };

type RaiseRecord = { outcome: string; window: string };
/** every attention raise main has been asked for, in order */
const raises = (a: LaunchedApp): Promise<RaiseRecord[]> =>
  a.app.evaluate(() => {
    const g = globalThis as { __switchboardAttentionRaises?: RaiseRecord[] };
    return (g.__switchboardAttentionRaises ?? []).map((r) => ({ outcome: r.outcome, window: r.window }));
  });

/** quiet hours that contain the app's NOW: an hour either side, local time */
async function quietHoursNow(w: Page): Promise<void> {
  await w.evaluate(async () => {
    const hhmm = (d: Date) =>
      `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const now = Date.now();
    await window.switchboard.notifications.setPrefs({
      enabled: true,
      quietStart: hhmm(new Date(now - 3_600_000)),
      quietEnd: hhmm(new Date(now + 3_600_000)),
    });
  });
}

test.describe('the hosting window comes forward too (#756)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  test('`focus` asks for the main window; a per-session `urgent` and quiet hours do not get one', async () => {
    test.setTimeout(150_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: QUIET });
    const w = a.window;
    const first = path.basename(folder);
    await expect(tabs(w)).toHaveCount(1, { timeout: 25_000 });
    const second = await addSession(a);
    await expect(tabs(w)).toHaveCount(2);

    await palette(w, 'When any session needs you: always jump to it');
    // the second session out of the workspace, and stand in the first
    await row(w, second).click();
    await palette(w, 'Hide session (keeps it running)');
    await expect(tabs(w)).toHaveCount(1);
    await row(w, first).click();
    await expect(focused(w)).toHaveText(new RegExp(first));
    expect(await raises(a)).toEqual([]);

    // it needs you: back in the workspace, focused (the shipped in-app half)…
    await permissionHolder(a)(second);
    await expect(tabs(w)).toHaveCount(2, { timeout: 20_000 });
    await expect(focused(w)).toHaveText(new RegExp(second));
    // …and main was asked to bring the MAIN window (where the card lives) to
    // the front, and — launched quiet — declined to activate
    await expect.poll(() => raises(a!), { timeout: 15_000 }).toEqual([{ outcome: 'no-activate', window: 'main' }]);

    // a PER-SESSION `urgent` beats the global `focus` for the OS level exactly
    // as it does for the jump: one resolution, both levels
    // (set BEFORE answering: an answered `!perm` turn then finishes, and under
    // `focus` that `done` is a request of its own)
    await setSessionFocusPolicy(w, second, 'urgent');
    expect(await answerHeldPermissions(a)).toBe(1);
    await expect(listed(w, second)).toHaveAttribute('data-needs-you', 'false', { timeout: 20_000 });
    await row(w, first).click();
    await expect(focused(w)).toHaveText(new RegExp(first));
    const before = (await raises(a)).length;
    await permissionHolder(a)(second);
    await expect(listed(w, second)).toHaveAttribute('data-needs-you', 'true', { timeout: 20_000 });
    await expect(focused(w)).toHaveText(new RegExp(first));
    // give a wrongly-sent request the time a right one took above
    await w.waitForTimeout(1500);
    expect(await raises(a)).toHaveLength(before);

    // QUIET HOURS suppress the raise (the 2026-10-18 decision): the request
    // still arrives — the in-app jump is not a notification — and main says no
    await quietHoursNow(w);
    await permissionHolder(a)(first);
    await expect
      .poll(async () => (await raises(a!)).slice(before), { timeout: 15_000 })
      .toEqual([{ outcome: 'quiet-hours', window: 'main' }]);
    // and nothing before it was ever anything but the quiet launch declining
    expect((await raises(a)).slice(0, before).every((r) => r.outcome === 'no-activate')).toBe(true);
  });

  test('a popped-out session asks for ITS window, not the main one', async () => {
    test.setTimeout(150_000);
    skipPopoutOnLinux();
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: QUIET });
    const w = a.window;
    const name = path.basename(folder);
    await expect(tabs(w)).toHaveCount(1, { timeout: 25_000 });
    await palette(w, 'When any session needs you: always jump to it');

    await w.getByTitle('Pop out into its own window').click();
    await expect
      .poll(() => a!.app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 20_000 })
      .toBe(1);

    await permissionHolder(a)(name);
    await expect.poll(() => raises(a!), { timeout: 20_000 }).toEqual([{ outcome: 'no-activate', window: 'popout' }]);
  });
});

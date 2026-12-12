// Remote Control (#1782): turn it on for a session so you can work on it from
// your phone.
//
// Driven by the fake stream CLI, which answers `remote_control` the way #1782's
// probe measured the real CLI 2.1.337 doing it
// (`spike/findings/1782-remote-control.md`): `bridge_state` `ready`, the answer
// with the session's claude.ai address, `bridge_state` `connected`; a turn-off
// that answers with no payload and no frame. Its verbs `!rc-drop`,
// `!rc-refuse` and `!rc-secret` play the three things that can go wrong: the
// link dropping, a turn-on refused, and the CLI asking us for a work secret;
// `!rc-flap` / `!rc-back` a drop the CLI keeps the link through and rejoins.
//
// What this cannot show is the phone: that the session is listed in the Claude
// app and that a prompt typed there runs. Those are hand tests.
import { test, expect, Page, Locator } from '@playwright/test';
import path from 'path';
import {
  expectSaved,
  launchApp,
  LaunchedApp,
  openSettingsTab,
  streamPrompter,
  tempProjectFolder,
} from './fixtures/app';

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const LINK = 'https://claude.ai/code/session_fake_bridge_1';

const rail = (w: Page) => w.locator('nav');
const row = (w: Page, title: string) => rail(w).locator('.rail-row').filter({ hasText: title });
const tab = (w: Page, title: string) =>
  w.locator('.dv-tabs-container .dv-tab').filter({ hasText: title }).locator('.identity-tab');
const header = (w: Page, title: string) => w.getByTestId('card-header').filter({ hasText: title });
const pill = (w: Page, title: string) =>
  w
    .getByTestId('sessions-strip')
    .locator('[data-strip-pill]')
    .filter({ has: w.locator('[data-strip-pill-title]', { hasText: title }) });
const badge = (scope: Locator) => scope.getByTestId('remote-control-badge');
const composer = (w: Page): Locator => w.getByPlaceholder(/^Message .+…$/);
const menuRow = (w: Page) => w.getByTestId('card-menu').getByTestId('card-remote-control');
const notice = (w: Page) => w.getByTestId('remote-control-notice');
const onTip = (name: string): string =>
  `Remote Control is on as “${name}”. Open it in the Claude app or at claude.ai/code.`;

// DELIBERATELY NO WAIT between the fill and the Enter (#1811). Filling a slash
// command starts the fetch of the command list, and this Enter lands inside
// it. The app used to throw that Enter away, which failed this spec on a slow
// runner and is what a person hits pasting a command and pressing Enter at
// once. The app now keeps the press until the list arrives. On a fast machine
// the list is already there and this proves nothing new (the component tests
// hold the list back and carry the proof); on a slow one it is the real-app
// check. Either way: do not add a wait for the menu here.
async function typed(w: Page, text: string): Promise<void> {
  await composer(w).click();
  await composer(w).fill(text);
  await composer(w).press('Enter');
}

/** Open the card's ⋯ menu and wait for the Remote Control row (it needs the AI's declaration). */
async function openMenu(w: Page): Promise<void> {
  await expect(async () => {
    await w.getByTitle('Session menu').click();
    try {
      await expect(menuRow(w)).toBeVisible({ timeout: 2_000 });
    } catch (e) {
      await w.keyboard.press('Escape');
      throw e;
    }
  }).toPass({ timeout: 30_000 });
}

type BadgeState = 'on' | 'connecting' | 'reconnecting' | null;

/**
 * The badge on every surface that draws the session, in one state, or on
 * none. The list row with the sessions down the left (the default); the
 * strip pill is `stripBadgeIs`, with them across the top.
 */
async function badgesAre(w: Page, title: string, state: BadgeState): Promise<void> {
  for (const scope of [tab(w, title), header(w, title), row(w, title)]) {
    if (state === null) await expect(badge(scope)).toHaveCount(0, { timeout: 15_000 });
    else await expect(badge(scope)).toHaveAttribute('data-remote-state', state, { timeout: 15_000 });
  }
}

/** The sessions across the top, the strip pill's badge checked, and back down the left. */
async function stripBadgeIs(w: Page, title: string, state: BadgeState): Promise<void> {
  await w.locator('[data-placement="top"]').click();
  await expect(w.getByTestId('sessions-strip')).toBeVisible();
  if (state === null) await expect(badge(pill(w, title))).toHaveCount(0, { timeout: 15_000 });
  else {
    await expect(badge(pill(w, title))).toHaveAttribute('data-remote-state', state, { timeout: 15_000 });
    // the pill's own name says it: the glyph there is decoration
    await expect(pill(w, title)).toHaveAttribute('aria-label', /Remote Control on/);
  }
  await w.locator('[data-placement="left"]').click();
  await expect(row(w, title)).toBeVisible();
}

test.describe('Remote Control (#1782)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  test('⋯ → Remote Control: the phone badge everywhere, the link to copy, and off again', async () => {
    test.setTimeout(180_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const w = a.window;
    const title = path.basename(folder);
    await expect(row(w, title)).toBeVisible({ timeout: 25_000 });
    await streamPrompter(a)(title, 'hello');
    await expect(w.getByText('FAKE-REPLY: hello').first()).toBeVisible({ timeout: 30_000 });
    await badgesAre(w, title, null);

    // ── on, from the menu: listed under the session's own name ──
    await openMenu(w);
    await expect(menuRow(w)).toHaveAttribute('aria-pressed', 'false');
    await expect(w.getByTestId('card-menu').getByTestId('card-remote-control-copy')).toHaveCount(0);
    await menuRow(w).click();
    await badgesAre(w, title, 'on');
    await expect(badge(tab(w, title))).toHaveAttribute('title', onTip(title));
    await expect(badge(header(w, title))).toHaveAttribute('title', /claude\.ai\/code/);
    // the list row's own name says it: the glyph there is decoration
    await expect(row(w, title).locator('[aria-label*="Remote Control on"]').first()).toBeAttached();
    await stripBadgeIs(w, title, 'on');

    // ── Copy Remote Control link ──
    await a.app.evaluate(({ clipboard }) => clipboard.writeText('before'));
    await openMenu(w);
    await expect(menuRow(w)).toHaveAttribute('aria-pressed', 'true');
    await w.getByTestId('card-menu').getByTestId('card-remote-control-copy').click();
    await expect.poll(() => a!.app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 10_000 }).toBe(LINK);

    // ── off: gone everywhere ──
    await openMenu(w);
    await menuRow(w).click();
    await badgesAre(w, title, null);
    await stripBadgeIs(w, title, null);
    await expect(notice(w)).toHaveCount(0);
  });

  test('/remote-control, a refusal, a dropped link, a work-secret ask, and the session ending', async () => {
    test.setTimeout(240_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const w = a.window;
    const title = path.basename(folder);
    await expect(row(w, title)).toBeVisible({ timeout: 25_000 });
    const prompt = streamPrompter(a);
    await prompt(title, 'hello');
    await expect(w.getByText('FAKE-REPLY: hello').first()).toBeVisible({ timeout: 30_000 });

    // ── typed, with a name: on under that name, and nothing sent to the AI ──
    await expect(async () => {
      await typed(w, '/remote-control Phone work');
      await expect(badge(tab(w, title))).toHaveAttribute('data-remote-state', 'on', { timeout: 3_000 });
    }).toPass({ timeout: 30_000 });
    await expect(badge(tab(w, title))).toHaveAttribute('title', onTip('Phone work'));
    await expect(composer(w)).toHaveValue('');
    await expect(w.getByText('FAKE-REPLY: /remote-control')).toHaveCount(0);

    // ── a drop the CLI rejoins from: the badge stays, says so, comes back ──
    await prompt(title, '!rc-flap');
    await expect(w.getByText('RC-FLAPPED').first()).toBeVisible({ timeout: 30_000 });
    await badgesAre(w, title, 'reconnecting');
    await expect(notice(w)).toHaveCount(0);
    await prompt(title, '!rc-back');
    await expect(w.getByText('RC-BACK').first()).toBeVisible({ timeout: 30_000 });
    await badgesAre(w, title, 'on');

    // ── the link drops: the badge goes, and the CLI's reason is said ──
    await prompt(title, '!rc-drop');
    await expect(w.getByText('RC-DROPPED').first()).toBeVisible({ timeout: 30_000 });
    await badgesAre(w, title, null);
    await expect(notice(w)).toContainText('Remote Control went off: FAKE: the connection to claude.ai was lost');
    await w.getByTestId('remote-control-notice-dismiss').click();
    await expect(notice(w)).toHaveCount(0);

    // ── refused: the CLI's reason, no badge, and the session carries on ──
    await prompt(title, '!rc-refuse');
    await expect(w.getByText('RC-REFUSE-ARMED').first()).toBeVisible({ timeout: 30_000 });
    await typed(w, '/remote-control');
    await expect(notice(w)).toContainText(
      'Remote Control could not be turned on: Remote Control initialization failed: FAKE refusal',
      { timeout: 15_000 }
    );
    await badgesAre(w, title, null);
    await prompt(title, 'still here');
    await expect(w.getByText('FAKE-REPLY: still here').first()).toBeVisible({ timeout: 30_000 });

    // ── the CLI asks us for a work secret: refused at once, never left hanging ──
    await prompt(title, '!rc-secret');
    await expect(
      w.getByText('WORK-SECRET: refused (switchboard holds no Remote Control work secret)').first()
    ).toBeVisible({ timeout: 30_000 });

    // ── bare, while off: on under the session's own name ──
    await typed(w, '/remote-control');
    await expect(badge(tab(w, title))).toHaveAttribute('data-remote-state', 'on', { timeout: 15_000 });
    await expect(badge(tab(w, title))).toHaveAttribute('title', onTip(title));
    // the attempt that worked takes the old reason away
    await expect(notice(w)).toHaveCount(0);

    // ── the session ends: so does Remote Control ──
    await prompt(title, '!exit 0');
    await expect(badge(tab(w, title))).toHaveCount(0, { timeout: 30_000 });
    await expect(badge(row(w, title))).toHaveCount(0);
  });

  // Issue 1847. Every other spec runs with the setting's effect switched off
  // by the fixture (`SWITCHBOARD_NO_AUTO_REMOTE_CONTROL`); this one hands it
  // back, which is the app as a person gets it.
  test('by the setting: on with no click when a session starts; off by hand stays off; the switch survives a relaunch', async () => {
    test.setTimeout(240_000);
    const AUTO = { ...DIRECT, SWITCHBOARD_NO_AUTO_REMOTE_CONTROL: '' };
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: AUTO });
    const first = a;
    const w = first.window;
    const title = path.basename(folder);
    await expect(row(w, title)).toBeVisible({ timeout: 25_000 });

    // ── nobody clicked and nobody typed: it is on, under the session's name ──
    await badgesAre(w, title, 'on');
    await expect(badge(tab(w, title))).toHaveAttribute('title', onTip(title));
    await expect(notice(w)).toHaveCount(0);

    // ── turned off by hand, it stays off: a turn later it has not come back ──
    await openMenu(w);
    await expect(menuRow(w)).toHaveAttribute('aria-pressed', 'true');
    await menuRow(w).click();
    await badgesAre(w, title, null);
    await streamPrompter(first)(title, 'hello');
    await expect(w.getByText('FAKE-REPLY: hello').first()).toBeVisible({ timeout: 30_000 });
    await badgesAre(w, title, null);

    // ── the switch: ticked by default; ticking it again reaches the open session ──
    const settings = await openSettingsTab(w, 'sessions');
    const box = settings.locator('[data-settings-field="remoteControlAuto"]');
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect(box).not.toBeChecked();
    await box.check();
    await badgesAre(w, title, 'on');
    // ...and unticked, the session that has it keeps it
    await box.uncheck();
    await expect(box).not.toBeChecked();
    await w.keyboard.press('Escape');
    await expect(settings).toBeHidden();
    await badgesAre(w, title, 'on');

    // ── relaunch with it off: the session comes back with no badge ──
    await expectSaved(
      first.home,
      (ws) => (ws as { remoteControlAuto?: boolean }).remoteControlAuto === false,
      'the switch, off'
    );
    await first.close();
    a = await launchApp({ home: first.home, env: AUTO });
    const w2 = a.window;
    await expect(row(w2, title)).toBeVisible({ timeout: 25_000 });
    await streamPrompter(a)(title, 'again');
    await expect(w2.getByText('FAKE-REPLY: again').first()).toBeVisible({ timeout: 30_000 });
    await badgesAre(w2, title, null);
    const settings2 = await openSettingsTab(w2, 'sessions');
    const box2 = settings2.locator('[data-settings-field="remoteControlAuto"]');
    await expect(box2).not.toBeChecked();

    // -- relaunch with it on: the restored session has it again, and nobody clicked --
    await box2.check();
    await expectSaved(
      a.home,
      (ws) => (ws as { remoteControlAuto?: boolean }).remoteControlAuto === true,
      'the switch, on'
    );
    const second = a;
    await second.close();
    a = await launchApp({ home: second.home, env: AUTO });
    const w3 = a.window;
    await expect(row(w3, title)).toBeVisible({ timeout: 25_000 });
    await badgesAre(w3, title, 'on');
    await expect(notice(w3)).toHaveCount(0);
  });
});

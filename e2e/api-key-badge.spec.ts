// "Billing an API key", end to end (issue 1920).
//
// WHAT THIS PROVES THAT A UNIT TEST CANNOT. `claude-events.test.ts` pins the
// field's translation, `stream-api-key.test.ts` the store, `ipc.test.ts` the
// push and the pull, and `FeedView.api-key-badge.test.tsx` the footer — and all
// of them stay green with the store never subscribed in `main/index.ts`, the
// channels missing from the preload, or the card never asking after a reload.
//
// The fake reports `apiKeySource: none` like the real CLI on a Claude login;
// `!api-key <word>` changes what its NEXT turn's `system:init` says
// (`fake-stream-protocol.ts`). The real CLI's values were read off its binary,
// not run: `spike/findings/1920-api-key-source.md`.
import { test, expect } from '@playwright/test';
import path from 'path';
import {
  clickClosingItsWindow,
  closeSettings,
  launchApp,
  LaunchedApp,
  openSettingsTab,
  skipPopoutOnLinux,
  tempProjectFolder,
} from './fixtures/app';

/** the dual-capable fake, asked for nothing — i.e. the app's own default */
const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };

test.describe.configure({ mode: 'serial' });

test.describe('the API key billing badge (issue 1920)', () => {
  let a: LaunchedApp;
  let title: string;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    title = path.basename(folder);
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    await expect(a.window.getByText(title).first()).toBeVisible({ timeout: 25_000 });
  });

  test.afterAll(async () => {
    // popout e2e convention: hand every child window back before teardown
    for (const p of a?.app.windows().filter((w) => w.url().includes('popout.html')) ?? []) {
      await p.evaluate(() => window.close()).catch(() => undefined);
    }
    await a?.cleanup();
  });

  const box = () => a.window.locator('textarea.composer-box').first();
  const badge = () => a.window.locator('[data-testid="api-key-badge"]');

  /** send, and wait for ONE MORE of `reply` than there was (the verb's reply repeats) */
  async function send(text: string, reply: string): Promise<void> {
    const replies = a.window.getByText(reply, { exact: true });
    const before = await replies.count();
    await box().click();
    await box().fill(text);
    await box().press('Enter');
    await expect(replies).toHaveCount(before + 1, { timeout: 30_000 });
  }

  test('nothing on the subscription; the badge once the CLI reports a key', async () => {
    await send('on the subscription', 'FAKE-REPLY: on the subscription');
    await expect(a.window.locator('[data-testid="composer-options"]').first()).toBeVisible();
    await expect(badge()).toHaveCount(0);

    // this turn's init already went out saying `none`; the next one says the key
    await send('!api-key ANTHROPIC_API_KEY', 'api key source set');
    await expect(badge()).toHaveCount(0);
    await send('now on a key', 'FAKE-REPLY: now on a key');
    await expect(badge()).toHaveCount(1, { timeout: 15_000 });
    await expect(badge()).toHaveText('Billing an API key');
    await expect(badge()).toHaveAttribute('data-api-key-source', 'ANTHROPIC_API_KEY');
    await expect(badge()).toHaveAttribute('title', /ANTHROPIC_API_KEY environment variable/);
    await expect(badge()).toHaveAttribute('title', /restart this session/);
  });

  test('Settings ▸ Sessions hides it, and shows it again', async () => {
    const d = await openSettingsTab(a.window, 'sessions');
    const field = d.locator('[data-settings-field="apiKeyBadge"]');
    await expect(field).toBeChecked();
    await field.uncheck();
    await closeSettings(a.window);
    await expect(badge()).toHaveCount(0);

    const d2 = await openSettingsTab(a.window, 'sessions');
    await d2.locator('[data-settings-field="apiKeyBadge"]').check();
    await closeSettings(a.window);
    await expect(badge()).toHaveCount(1);
  });

  // The card MOVES into the popout's document (dockview does not rebuild it),
  // so this proves the badge draws there, not the pull: the reload below is
  // the pull's proof.
  test('a popped-out session shows it too', async () => {
    skipPopoutOnLinux();
    const { app, window: w } = a;
    await w.getByTitle('Pop out into its own window').click();
    await expect
      .poll(() => app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 15_000 })
      .toBe(1);
    const popout = app.windows().find((p) => p.url().includes('popout.html'))!;
    await expect(popout.locator('[data-testid="api-key-badge"]')).toHaveCount(1, { timeout: 20_000 });
    await clickClosingItsWindow(popout.getByTitle('Pop back into the main window'));
    await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(1);
  });

  test('it is still there after the window reloads', async () => {
    await a.window.reload();
    // The seed adds a fresh card on every window load and selects it, so go
    // back to the original one: the FIRST tab named after the folder.
    await a.window.getByRole('tab', { name: title }).first().click();
    // the CLI says it only on a turn's init; this is the card's pull
    await expect(badge()).toHaveCount(1, { timeout: 25_000 });
    await expect(badge()).toHaveAttribute('data-api-key-source', 'ANTHROPIC_API_KEY');
  });

  test('back on the subscription, the badge goes', async () => {
    await send('!api-key none', 'api key source set');
    await send('back on the subscription', 'FAKE-REPLY: back on the subscription');
    await expect(badge()).toHaveCount(0, { timeout: 15_000 });
  });
});

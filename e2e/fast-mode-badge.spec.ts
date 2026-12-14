// "Fast mode", end to end (issue 1793).
//
// WHAT THIS PROVES THAT A UNIT TEST CANNOT. `claude-events.test.ts` pins the
// field's translation, `stream-fast-mode.test.ts` the store, `ipc.test.ts` the
// push and the pull, and `FeedView.fast-mode-badge.test.tsx` the footer — and
// all of them stay green with the store never subscribed in `main/index.ts`,
// the channels missing from the preload, or the card never asking after a
// reload.
//
// The fake reports `fast_mode_state: off` on every init and result, like the
// real CLI with fast mode off; `!fast-mode <word>` changes it, and that turn's
// own `result` already carries the new word, the way a mid-session `/fast`
// reaches the host (`fake-stream-protocol.ts`). The real CLI's contract was
// read off its binary, not run: `spike/findings/1793-fast-mode-state.md`.
import { test, expect } from '@playwright/test';
import path from 'path';
import { launchApp, LaunchedApp, tempProjectFolder } from './fixtures/app';

/** the dual-capable fake, asked for nothing — i.e. the app's own default */
const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };

test.describe.configure({ mode: 'serial' });

test.describe('the fast mode badge (issue 1793)', () => {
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
    await a?.cleanup();
  });

  const box = () => a.window.locator('textarea.composer-box').first();
  const badge = () => a.window.locator('[data-testid="fast-mode-badge"]');
  const apiKeyBadge = () => a.window.locator('[data-testid="api-key-badge"]');

  /** send, and wait for ONE MORE of `reply` than there was (the verb's reply repeats) */
  async function send(text: string, reply: string): Promise<void> {
    const replies = a.window.getByText(reply, { exact: true });
    const before = await replies.count();
    await box().click();
    await box().fill(text);
    await box().press('Enter');
    await expect(replies).toHaveCount(before + 1, { timeout: 30_000 });
  }

  test('nothing while fast mode is off; the badge once the CLI says it is on', async () => {
    await send('fast mode is off', 'FAKE-REPLY: fast mode is off');
    await expect(a.window.locator('[data-testid="composer-options"]').first()).toBeVisible();
    await expect(badge()).toHaveCount(0);

    // the turn's own result carries the new state, as after a real `/fast`
    await send('!fast-mode on', 'fast mode state set');
    await expect(badge()).toHaveCount(1, { timeout: 15_000 });
    await expect(badge()).toHaveText('Fast mode');
    await expect(badge()).toHaveAttribute('data-fast-mode-state', 'on');
    await expect(badge()).toHaveAttribute('title', /fast mode is on for this session/);
    await expect(badge()).toHaveAttribute('title', /draws from your usage credits/);
  });

  test('it sits beside "Billing an API key" without the two overlapping', async () => {
    await send('!api-key ANTHROPIC_API_KEY', 'api key source set');
    await send('now on a key too', 'FAKE-REPLY: now on a key too');
    await expect(apiKeyBadge()).toHaveCount(1, { timeout: 15_000 });
    await expect(badge()).toHaveCount(1);
    const k = (await apiKeyBadge().boundingBox())!;
    const f = (await badge().boundingBox())!;
    const apart = f.x >= k.x + k.width || f.y >= k.y + k.height;
    expect(apart, `api-key ${JSON.stringify(k)} vs fast ${JSON.stringify(f)}`).toBe(true);
    // both inside the options row, which wraps rather than overflowing (#903)
    const row = (await a.window.locator('[data-testid="composer-options"]').first().boundingBox())!;
    for (const b of [k, f]) {
      expect(b.x).toBeGreaterThanOrEqual(row.x - 0.5);
      expect(b.x + b.width).toBeLessThanOrEqual(row.x + row.width + 0.5);
    }
    // back on the subscription for the rest of the file
    await send('!api-key none', 'api key source set');
    await send('back on the subscription', 'FAKE-REPLY: back on the subscription');
    await expect(apiKeyBadge()).toHaveCount(0, { timeout: 15_000 });
    await expect(badge()).toHaveCount(1);
  });

  test('it is still there after the window reloads', async () => {
    await a.window.reload();
    // The seed adds a fresh card on every window load and selects it, so go
    // back to the original one: the FIRST tab named after the folder.
    await a.window.getByRole('tab', { name: title }).first().click();
    // nothing new was said since the reload; this is the card's pull
    await expect(badge()).toHaveCount(1, { timeout: 25_000 });
    await expect(badge()).toHaveAttribute('data-fast-mode-state', 'on');
  });

  test('cooling down after a rate limit, it stays and says it is paused', async () => {
    await send('!fast-mode cooldown', 'fast mode state set');
    await expect(badge()).toHaveAttribute('data-fast-mode-state', 'cooldown', { timeout: 15_000 });
    await expect(badge()).toHaveAttribute('title', /paused for the moment/);
  });

  test('fast mode off again, the badge goes', async () => {
    await send('!fast-mode off', 'fast mode state set');
    await expect(badge()).toHaveCount(0, { timeout: 15_000 });
  });
});

// The card's usage-limit line, end to end (issue 2042, for issue 1607).
//
// WHAT THIS PROVES THAT A UNIT TEST CANNOT. `claude-events.test.ts` pins the
// frame's translation, `stream-plan-limit.test.ts` the store,
// `continue-at-reset.test.ts` the scheduler and `UsageLimitLine.test.tsx` the
// line — and all of them stay green with the store never fed from the stream
// in `main/index.ts`, the push or pull channels missing from the preload, the
// line never mounted on the card, or a typed prompt never reaching the
// scheduler's cancel.
//
// `!rate-limit <status> [seconds-until-reset] [window]` makes the fake send
// one `rate_limit_event` in the shape read off CLI 2.1.337
// (`spike/findings/1607-rate-limit-event.md`; `fake-stream-protocol.ts`).
//
// NOT HERE: the send itself at reset time. It fires 30 s after the reset
// (`CONTINUE_MARGIN_MS`), so proving it end to end would hold the suite for
// 30 s and more; `continue-at-reset.test.ts` pins it on a fake clock.
import { test, expect } from '@playwright/test';
import path from 'path';
import { launchApp, LaunchedApp, tempProjectFolder } from './fixtures/app';

/** the dual-capable fake, asked for nothing — i.e. the app's own default */
const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };

test.describe.configure({ mode: 'serial' });

test.describe('the usage-limit line (issue 1607)', () => {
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
  const line = () => a.window.locator('[data-testid="usage-limit-line"]');
  const continueButton = () => a.window.locator('[data-testid="usage-limit-continue"]');
  const continueText = () => a.window.locator('[data-testid="usage-limit-text"]');
  const scheduleButton = () => a.window.locator('[data-testid="usage-limit-schedule"]');
  const cancelButton = () => a.window.locator('[data-testid="usage-limit-cancel"]');

  /** send, and wait for ONE MORE of `reply` than there was (the verb's reply repeats) */
  async function send(text: string, reply: string): Promise<void> {
    const replies = a.window.getByText(reply, { exact: true });
    const before = await replies.count();
    await box().click();
    await box().fill(text);
    await box().press('Enter');
    await expect(replies).toHaveCount(before + 1, { timeout: 30_000 });
  }

  /** open the box, type, and schedule; the line turns to the pending one quoting the text */
  async function schedule(text: string): Promise<void> {
    await continueButton().click();
    // nothing typed: nothing to send, and Switchboard writes no words of its own
    await expect(continueText()).toHaveValue('');
    await expect(scheduleButton()).toBeDisabled();
    await continueText().fill(text);
    await expect(scheduleButton()).toBeEnabled();
    await scheduleButton().click();
    await expect(line()).toHaveAttribute('data-usage-limit', 'pending', { timeout: 15_000 });
    await expect(line()).toContainText(`Will send “${text}” when the limit resets, at`);
  }

  test('nothing until the AI reports the limit; then the line, with the reset time', async () => {
    await send('before any limit', 'FAKE-REPLY: before any limit');
    await expect(line()).toHaveCount(0);

    // a limit that is not reached says nothing on the card
    await send('!rate-limit allowed_warning 3600 seven_day', 'rate limit sent');
    await expect(line()).toHaveCount(0);

    await send('!rate-limit rejected 3600 five_hour', 'rate limit sent');
    await expect(line()).toHaveCount(1, { timeout: 15_000 });
    await expect(line()).toHaveAttribute('data-usage-limit', 'reached');
    // the time is the reader's locale; today's "3:40 PM" or, across midnight, a dated one
    await expect(line()).toContainText(/^Usage limit reached · resets .*\d{1,2}:\d{2}/);
    await expect(continueButton()).toHaveText('Continue when it resets');
  });

  test('"Continue when it resets" schedules the typed message; Cancel takes it back', async () => {
    await schedule('Carry on from the limit');
    await expect(continueButton()).toHaveCount(0);
    await cancelButton().click();
    await expect(line()).toHaveAttribute('data-usage-limit', 'reached', { timeout: 15_000 });
    await expect(continueButton()).toBeVisible();
  });

  test('"Don\'t schedule" closes the box and drops what was typed', async () => {
    await continueButton().click();
    await continueText().fill('never mind');
    await a.window.getByRole('button', { name: "Don't schedule" }).click();
    await expect(continueText()).toHaveCount(0);
    await expect(line()).toHaveAttribute('data-usage-limit', 'reached');
    await continueButton().click();
    await expect(continueText()).toHaveValue('');
    await continueText().press('Escape');
    await expect(continueText()).toHaveCount(0);
  });

  test('a prompt you send yourself first cancels the scheduled one', async () => {
    await schedule('Pick it back up');
    await send('typed by hand', 'FAKE-REPLY: typed by hand');
    // the session is no longer waiting for the nudge; the limit itself still stands
    await expect(line()).toHaveAttribute('data-usage-limit', 'reached', { timeout: 15_000 });
    await expect(a.window.getByText(/Will send “Pick it back up”/)).toHaveCount(0);
  });

  test('the line is still there after the window reloads', async () => {
    await a.window.reload();
    // The seed adds a fresh card on every window load and selects it, so go
    // back to the original one: the FIRST tab named after the folder.
    await a.window.getByRole('tab', { name: title }).first().click();
    // nothing new was said since the reload; this is the card's pull
    await expect(line()).toHaveAttribute('data-usage-limit', 'reached', { timeout: 25_000 });
  });

  test('once the AI says requests are served again, the line goes', async () => {
    await send('!rate-limit allowed', 'rate limit sent');
    await expect(line()).toHaveCount(0, { timeout: 15_000 });
  });
});

// #1668 — "tell me when a busy session is going in circles".
//
// Dan, 2026-12-14: "One quiet Events item when a session hits the same failure
// many times; Peek and Stop only, it never stops anything by itself."
//
// The rule itself (what counts as the same failure, what resets it, the
// window, the bounds) is unit tested in `main/events/repeated-failure.test.ts`,
// the row in `EventsPanel.looping.test.tsx`. What is left for the real app:
//
//   * THE WHOLE WAY, from the CLI's own stream: the fake CLI runs the same
//     failing command eight times with edits in between, each failure printed
//     with a different duration and pid, and main files ONE row quoting it.
//   * Peek lands on the last failure in the conversation.
//   * Stop is the session's own Stop: the turn ends, and the row goes with it.
//   * the setting lives on the Notifications tab and main keeps what you pick.
//
// At Windows CI's window (about 1008 x 700), read rather than assumed.
import { test, expect, Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, openEventsDrawer, openSettings, closeSettings, tempProjectFolder } from './fixtures/app';

const PROMPT = 'make the sum tests pass';
const TIMES = 8;

/** One failing run of the tests, the way a test runner prints it: the noise differs every time. */
function failingRun(i: number): string {
  return [
    // what the real CLI puts first on a failed shell result (spike/findings/1200)
    'Exit code 1',
    '> app@1.0.0 test',
    '> vitest run',
    '',
    `FAIL src/sum.test.ts > adds [${10 + i * 7}ms]`,
    `AssertionError: expected 3 to be 4 (pid ${4000 + i})`,
  ].join('\n');
}

function script(folder: string): Record<string, unknown> {
  const file = path.join(folder, 'src', 'sum.ts');
  const tools: Record<string, unknown>[] = [];
  for (let i = 1; i <= TIMES; i++) {
    tools.push({
      id: `toolu_loop_test_${i}`,
      name: 'Bash',
      input: { command: 'npm test', description: `Run the tests (try ${i})` },
      result: failingRun(i),
      isError: true,
    });
    tools.push({
      id: `toolu_loop_edit_${i}`,
      name: 'Edit',
      input: { file_path: file, old_string: `a + ${i}`, new_string: `a + ${i + 1}` },
      result: 'The file has been updated.',
    });
  }
  // and it is running them again: the turn stays open, the session `working`
  tools.push({ id: 'toolu_loop_test_again', name: 'Bash', input: { command: 'npm test' } });
  return { [PROMPT]: { say: 'Running the tests.', tools, open: true } };
}

/** Windows CI's window, and the size it really got. */
async function ciWindow(a: LaunchedApp): Promise<{ width: number; height: number }> {
  await a.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.unmaximize();
    win.setContentSize(1008, 700);
  });
  await expect.poll(() => a.window.evaluate(() => window.innerWidth), { timeout: 10_000 }).toBeLessThanOrEqual(1016);
  return a.window.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
}

const looping = (w: Page) => w.locator('aside [data-event-kind="looping"]');

test.describe('a session going in circles (#1668)', () => {
  let a: LaunchedApp | undefined;

  test.afterEach(async () => {
    await a?.cleanup();
    a = undefined;
  });

  test('one quiet row quoting the failure; Peek goes to it; Stop ends the turn and the row', async () => {
    test.setTimeout(180_000);
    const folder = tempProjectFolder();
    fs.mkdirSync(path.join(folder, 'src'), { recursive: true });
    const scriptFile = path.join(folder, 'fake-script.json');
    fs.writeFileSync(scriptFile, JSON.stringify(script(folder)), 'utf8');
    a = await launchApp({
      seedFolder: folder,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_FAKE_SCRIPT: scriptFile },
    });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    const size = await ciWindow(a);
    test.info().annotations.push({ type: 'window', description: `${size.width} x ${size.height}` });

    const box = w.getByPlaceholder(/^Message .+…$/);
    await box.click();
    await box.fill(PROMPT);
    await box.press('Enter');

    // ── ONE row, from the stream, quoting the line ──────────────────────────
    await openEventsDrawer(w);
    await expect(looping(w)).toHaveCount(1, { timeout: 60_000 });
    await expect(looping(w)).toContainText(`Same failure ${TIMES} times in the last 20 minutes`);
    await expect(looping(w).getByTestId('event-looping-line')).toHaveText(
      `FAIL src/sum.test.ts > adds [${10 + TIMES * 7}ms]`
    );
    // Peek and Stop, and nothing else to act with but the row's own Dismiss
    await expect(looping(w).locator('[data-event-looping] button')).toHaveText(['Peek', 'Stop']);
    // the row fits the drawer at this width: its buttons are on screen
    await expect(looping(w).locator('[data-event-looping-stop]')).toBeInViewport();
    // it never stopped anything: the session is still on its turn
    const statusOf = (): Promise<string | undefined> =>
      w.evaluate(async () => {
        const cards = (await window.switchboard.sessions.cards()) as Array<{ status?: string }>;
        return cards[0]?.status;
      });
    expect(await statusOf()).toBe('working');

    // ── PEEK: the last failure, on screen ───────────────────────────────────
    const seq = await w.evaluate(async () => {
      const list = (await window.switchboard.events.list()) as Array<{ kind: string; looping?: { seq: number } }>;
      return list.find((e) => e.kind === 'looping')?.looping?.seq ?? null;
    });
    expect(seq).not.toBeNull();
    await looping(w).locator('[data-event-looping-peek]').click();
    await expect(w.locator(`[data-feed-seq="${seq}"]`)).toBeInViewport({ timeout: 15_000 });

    // ── STOP: the session's own Stop; the turn ends and takes the row ───────
    await openEventsDrawer(w);
    await looping(w).locator('[data-event-looping-stop]').click();
    await expect(looping(w)).toHaveCount(0, { timeout: 30_000 });
    await expect.poll(statusOf, { timeout: 30_000 }).not.toBe('working');
  });

  test('the setting is on the Notifications tab, and main keeps what you pick', async () => {
    test.setTimeout(120_000);
    a = await launchApp();
    const w = a.window;
    const size = await ciWindow(a);
    test.info().annotations.push({ type: 'window', description: `${size.width} x ${size.height}` });
    let d = await openSettings(w);
    await d.locator('[data-settings-tab="attention"]').click();
    const item = d.locator('[data-settings-item="repeated-failure"]');
    await item.scrollIntoViewIfNeeded();
    await expect(item).toBeVisible();
    const check = item.locator('[data-settings-field="repeatedFailure"]');
    const times = item.locator('[data-settings-field="repeatedFailureTimes"]');
    await expect(check).toBeChecked();
    await expect(times).toHaveValue('8');
    await times.selectOption('5');
    await expect(times).toHaveValue('5');
    expect(await w.evaluate(() => window.switchboard.settings.getRepeatedFailure())).toEqual({ on: true, times: 5 });
    await check.uncheck();
    await expect(times).toBeDisabled();
    await closeSettings(w);
    d = await openSettings(w);
    await d.locator('[data-settings-tab="attention"]').click();
    await expect(d.locator('[data-settings-field="repeatedFailure"]')).not.toBeChecked();
    await expect(d.locator('[data-settings-field="repeatedFailureTimes"]')).toHaveValue('5');
  });
});

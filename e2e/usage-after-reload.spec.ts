// Issue 1897 — a session's own usage stays in the status bar's total across a
// window reload, before the session spends again.
//
// MEASURED FIRST, against the build before the fix: the bar read
// `↓4.3k · ~$0.06 est` before the reload and showed NO usage readout for the
// 8 s the measurement watched after it, with the session idle. Main pushes a
// session's usage only when it counts something new, and a reloaded window
// starts from an empty map; issue 1880 had fixed the same gap for the app's
// own side calls only. The window now pulls every live session's figure once
// on load (`sessions:usageAll`).
//
// The session is IDLE across the reload: nothing is written to its transcript
// after the first total shows, so the figure the reloaded window shows can only
// have come from the pull.
import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import {
  findFile,
  launchApp,
  LaunchedApp,
  pollAsync,
  streamPrompter,
  tempProjectFolder,
  workspaceJsonPath,
} from './fixtures/app';
import { FAKE_SESSION_ID } from '../src/main/providers/fake-stream-ids';

let a: LaunchedApp | undefined;
test.afterEach(async () => {
  const app = a;
  a = undefined;
  await app?.cleanup();
});

test('a session’s own usage is still in the total after a window reload (#1897)', async () => {
  test.setTimeout(120_000);
  const folder = tempProjectFolder();
  const title = path.basename(folder);
  a = await launchApp({ seedFolder: folder });
  const w = a.window;
  await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
  // one real turn, so the fake writes the transcript the watcher binds to
  await streamPrompter(a)(title, 'hello');
  await expect(w.getByText(/FAKE-REPLY/).first()).toBeVisible({ timeout: 30_000 });

  // The fake writes no usage of its own, so the spend is one assistant line in
  // the shape the real CLI writes, appended to the transcript the app follows.
  const file = await pollAsync(
    () => Promise.resolve(findFile(a!.home, `${FAKE_SESSION_ID}.jsonl`)),
    'the fake never wrote its transcript',
    30_000
  );
  fs.appendFileSync(
    file,
    JSON.stringify({
      type: 'assistant',
      sessionId: FAKE_SESSION_ID,
      cwd: folder,
      timestamp: new Date().toISOString(),
      message: {
        id: 'msg_usage_1897',
        role: 'assistant',
        model: 'claude-sonnet-4-5',
        content: [{ type: 'text', text: 'USAGE LINE' }],
        usage: { input_tokens: 10, output_tokens: 4321, cache_read_input_tokens: 0 },
      },
    }) + '\n'
  );
  const total = w.getByText(/^↓4\.3k · /);
  await expect(total).toBeVisible({ timeout: 25_000 });
  const before = await total.textContent();

  await w.reload();
  await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
  // the same figure, tokens and price, with nothing new written
  await expect(w.getByText(/^↓[\d.]+[kM]? · /)).toHaveText(before!, { timeout: 10_000 });
});

/** One assistant line in the shape the real CLI writes, `output` tokens spent. */
function usageLine(folder: string, id: string, output: number): string {
  return (
    JSON.stringify({
      type: 'assistant',
      sessionId: FAKE_SESSION_ID,
      cwd: folder,
      timestamp: new Date().toISOString(),
      message: {
        id,
        role: 'assistant',
        model: 'claude-sonnet-4-5',
        content: [{ type: 'text', text: 'USAGE LINE' }],
        usage: { input_tokens: 10, output_tokens: output, cache_read_input_tokens: 0 },
      },
    }) + '\n'
  );
}

// Issue 1916 — the CLI writes its cost line AS it exits, so its transcript
// drains after the exit. That push used to put the exited session back in the
// total the exit had just pruned it from, and the load-time pull (which leaves
// exited sessions out) then made the total drop on the next reload.
test('a usage line written after a session exits stays out of the total, before and after a reload (#1916)', async () => {
  test.setTimeout(120_000);
  const folder = tempProjectFolder();
  const title = path.basename(folder);
  // the stream fake, for its `!exit <code>` (`fake-stream-protocol.ts`)
  a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
  const w = a.window;
  await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
  await streamPrompter(a)(title, 'hello');
  await expect(w.getByText(/FAKE-REPLY/).first()).toBeVisible({ timeout: 30_000 });
  const file = await pollAsync(
    () => Promise.resolve(findFile(a!.home, `${FAKE_SESSION_ID}.jsonl`)),
    'the fake never wrote its transcript',
    30_000
  );
  fs.appendFileSync(file, usageLine(folder, 'msg_usage_1916_a', 4321));
  const total = w.getByText(/^↓[\d.]+[kM]? · /);
  await expect(w.getByText(/^↓4\.3k · /)).toBeVisible({ timeout: 25_000 });

  // the session exits: the window drops it from the total
  const box = w.getByPlaceholder(/^Message .+…$/);
  await box.click();
  await box.fill('!exit 0');
  await box.press('Enter');
  await expect(w.getByTestId('card-overlay').getByText('Session ended')).toBeVisible({ timeout: 25_000 });
  await expect(total).toHaveCount(0, { timeout: 10_000 });

  // ...and its last cost line lands after the exit. Main still reads it: the
  // card stores the final figure, which is how this spec knows the push went.
  fs.appendFileSync(file, usageLine(folder, 'msg_usage_1916_b', 1000));
  await pollAsync(
    () => {
      let ws: { sessions?: Array<{ usage?: { output?: number } }> } = {};
      try {
        ws = JSON.parse(fs.readFileSync(workspaceJsonPath(a!.home), 'utf8')) as typeof ws;
      } catch {
        // not written yet, or caught mid-write: ask again
      }
      return Promise.resolve(ws.sessions?.some((s) => s.usage?.output === 5321) ? true : null);
    },
    'the line written after the exit was never read',
    25_000
  );
  // A render barrier, not a wait: the push went out before this answer did
  // (one ordered pipe), so after it and two frames the window has drawn it.
  await w.evaluate(async () => {
    await (window as unknown as { switchboard: { sessions: { usageAll: () => Promise<unknown> } } }).switchboard.sessions.usageAll();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await expect(total).toHaveCount(0);

  // the reloaded window agrees: nothing for the exited session
  await w.reload();
  await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
  await w.evaluate(async () => {
    await (window as unknown as { switchboard: { sessions: { usageAll: () => Promise<unknown> } } }).switchboard.sessions.usageAll();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await expect(total).toHaveCount(0);
});

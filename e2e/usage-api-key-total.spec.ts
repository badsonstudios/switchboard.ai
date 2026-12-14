// Issue 1932 — the status bar's usage total says when part of it is billed
// per token to an API key, rather than reading as all subscription.
//
// WHAT THIS PROVES THAT A UNIT TEST CANNOT. `usage.test.ts` pins the sum and
// `status-bar-usage.test.tsx` the tooltip, and both stay green with App never
// listening for the `sessions:apiKeySource` push, or never asking for it
// after a reload (the CLI says it only on a turn's init, so a reloaded window
// has only the pull).
//
// The fake reports `apiKeySource: none` like the real CLI on a Claude login;
// `!api-key <word>` changes what its NEXT turn's `system:init` says
// (`fake-stream-protocol.ts`). The usage line is appended to the transcript in
// the real CLI's shape, as `usage-after-reload.spec.ts` does, since the fake
// writes no usage of its own.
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
} from './fixtures/app';
import { FAKE_SESSION_ID } from '../src/main/providers/fake-stream-ids';

let a: LaunchedApp | undefined;
test.afterEach(async () => {
  const app = a;
  a = undefined;
  await app?.cleanup();
});

test('the status-bar total names the part billed to an API key, before and after a reload (issue 1932)', async () => {
  test.setTimeout(150_000);
  const folder = tempProjectFolder();
  const title = path.basename(folder);
  a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
  const w = a.window;
  await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
  const prompt = streamPrompter(a);
  await prompt(title, 'on the subscription');
  await expect(w.getByText('FAKE-REPLY: on the subscription').first()).toBeVisible({ timeout: 30_000 });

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
        id: 'msg_usage_1932',
        role: 'assistant',
        model: 'claude-sonnet-4-5',
        content: [{ type: 'text', text: 'USAGE LINE' }],
        usage: { input_tokens: 10, output_tokens: 4321, cache_read_input_tokens: 0 },
      },
    }) + '\n'
  );
  const total = w.getByText(/^↓[\d.]+[kM]? · /);
  await expect(w.getByText(/^↓4\.3k · /)).toBeVisible({ timeout: 25_000 });
  // on the subscription: nothing about an API key
  await expect(total).not.toHaveAttribute('title', /API key/);

  // this turn's init already went out saying `none`; the next one says the key
  await prompt(title, '!api-key ANTHROPIC_API_KEY');
  await expect(w.getByText('api key source set', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await prompt(title, 'now on a key');
  await expect(w.getByText('FAKE-REPLY: now on a key').first()).toBeVisible({ timeout: 30_000 });
  await expect(total).toHaveAttribute('title', /1 session uses an API key/, { timeout: 15_000 });
  await expect(total).toHaveAttribute('title', /billed per token to an API account/);
  await expect(total).toHaveAttribute('title', /of this total is billed that way/);

  // a reloaded window has no init to hear: this is App's pull
  await w.reload();
  await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
  await expect(total).toHaveAttribute('title', /1 session uses an API key/, { timeout: 25_000 });
});

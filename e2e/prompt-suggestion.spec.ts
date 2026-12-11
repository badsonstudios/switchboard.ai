// The AI's suggested next prompt, end to end (#1635).
//
// WHAT THIS PROVES THAT A UNIT TEST CANNOT. `claude-prompt-suggestions.test.ts`
// pins the request and the frame, `stream-suggestions.test.ts` the store's
// clearing rules, and `FeedView.prompt-suggestion.test.tsx` the box's keys —
// and all three would stay green with `initialize` never written at spawn, the
// push channel missing from the preload, or the Settings switch wired to
// nothing. The fake asks the same way the real CLI does: it sends a
// `prompt_suggestion` after a turn's `result` ONLY when the session's
// `initialize` asked for one (`!suggest <text>`, `fake-stream-protocol.ts`).
import { test, expect } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { closeSettings, launchApp, LaunchedApp, openSettingsTab, registerTempDir } from './fixtures/app';

/** the dual-capable fake, asked for nothing — i.e. the app's own default */
const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };

test.describe.configure({ mode: 'serial' });

test.describe('the suggested next prompt (#1635)', () => {
  let a: LaunchedApp;
  let folder: string;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-suggest-'));
    fs.writeFileSync(path.join(folder, 'README.md'), '# e2e\n');
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    await expect(a.window.getByText(path.basename(folder)).first()).toBeVisible({
      timeout: 25_000,
    });
  });

  test.afterAll(async () => {
    registerTempDir(folder);
    await a?.cleanup();
  });

  const box = () => a.window.locator('textarea.composer-box').first();
  const replies = () => a.window.getByText('suggested', { exact: true });

  async function send(text: string, repliesAfter: number): Promise<void> {
    await box().click();
    await box().fill(text);
    await box().press('Enter');
    await expect(replies()).toHaveCount(repliesAfter, { timeout: 30_000 });
  }

  test('shows dimmed in the empty box, and Tab takes it', async () => {
    await send('!suggest run the tests again', 1);
    await expect(box()).toHaveAttribute('data-prompt-suggestion', '', { timeout: 15_000 });
    await expect(box()).toHaveAttribute('placeholder', 'run the tests again');
    await expect(box()).toHaveValue('');
    // said to a screen reader, with its keys
    const hint = a.window.locator('[data-prompt-suggestion-hint]').first();
    await expect(hint).toContainText('run the tests again');

    await box().focus();
    await box().press('Tab');
    await expect(box()).toHaveValue('run the tests again');
    await expect(box()).not.toHaveAttribute('data-prompt-suggestion', '');
    // taken is gone: emptying the box does not bring it back
    await box().fill('');
    await expect(box()).not.toHaveAttribute('data-prompt-suggestion', '');
  });

  test('Escape dismisses it, and Enter on the empty box sends nothing', async () => {
    await send('!suggest commit it', 2);
    await expect(box()).toHaveAttribute('placeholder', 'commit it', { timeout: 15_000 });
    await box().focus();
    await box().press('Enter');
    await expect(box()).toHaveValue('');
    // nothing went: no third reply, and the suggestion is still offered
    await expect(replies()).toHaveCount(2);
    await expect(box()).toHaveAttribute('placeholder', 'commit it');
    await box().press('Escape');
    await expect(box()).not.toHaveAttribute('data-prompt-suggestion', '');
    await expect(box()).toHaveValue('');
  });

  test('switched off in Settings, the one showing goes at once and no new one shows', async () => {
    await send('!suggest push the branch', 3);
    await expect(box()).toHaveAttribute('placeholder', 'push the branch', { timeout: 15_000 });

    // ON is the shipped state, so the box starts ticked — also the proof the
    // default is on
    const d = await openSettingsTab(a.window, 'sessions');
    const field = d.locator('[data-settings-field="promptSuggestions"]');
    await expect(field).toBeChecked();
    await field.uncheck();
    await expect(field).not.toBeChecked();
    await closeSettings(a.window);
    await expect(box()).not.toHaveAttribute('data-prompt-suggestion', '');

    // The session was asked at spawn, so the fake still sends one (CLI 2.1.337
    // does too: it does not honour the pause). The fake writes it in the same
    // tick as the turn's `result`, so by the time the reply is drawn main has
    // read it; it must not show.
    await send('!suggest open a pull request', 4);
    await expect(box()).not.toHaveAttribute('data-prompt-suggestion', '');
    await expect(box()).not.toHaveAttribute('placeholder', 'open a pull request');

    // back on, for whatever runs after
    const d2 = await openSettingsTab(a.window, 'sessions');
    await d2.locator('[data-settings-field="promptSuggestions"]').check();
    await closeSettings(a.window);
  });
});

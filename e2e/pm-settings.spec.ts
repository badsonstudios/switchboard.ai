// Settings > PM sessions in the real app (issue 2143, part C).
//
// What only the real app can show: the page is reachable and fits its window;
// its lists really come from a running session; the two texts really are files,
// so an edit made outside is seen and never written over; and a relaunch finds
// what was changed.
import { test, expect, type Locator } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, openSettingsTab, workspaceJsonPath } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const field = (d: Locator, name: string): Locator => d.locator(`[data-settings-field="${name}"]`);
const option = (d: Locator, choice: string, value: string): Locator =>
  d.locator(`[data-pm-choice="${choice}"] [data-pm-option="${value}"]`);
const reset = (d: Locator, key: string): Locator => d.locator(`[data-pm-reset="${key}"] button`);

test.describe('Settings > PM sessions (issue 2143)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('settings, a stage template and the worker brief are changed, and a relaunch finds them', async () => {
    test.setTimeout(150_000);
    const repo = tempProjectFolder();
    const first = (a = await launchApp({ seedFolder: repo, env: ENV }));
    await expect(first.window.getByText(path.basename(repo)).first()).toBeVisible({ timeout: 25_000 });
    let d = await openSettingsTab(first.window, 'pm');
    await expect(field(d, 'atOnce')).toHaveValue('5');

    // nothing on the page is wider than the window it is in, folded or open
    const body = d.locator('[data-settings-body]');
    await d.locator('[data-pm-template="code"] [data-pm-template-toggle]').click();
    expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

    // ── the models are the running session's own ─────────────────────────────
    await expect(field(d, 'light.model').locator('option[value="haiku"]')).toHaveCount(1, { timeout: 15_000 });
    await field(d, 'light.model').selectOption('haiku');
    await expect(field(d, 'light.effort')).toHaveValue('');

    await field(d, 'atOnce').fill('7');
    await field(d, 'atOnce').press('Enter');
    await option(d, 'mergePolicy', 'open-pr').check();
    await option(d, 'whenDone', 'keep').check();

    // ── a stage renamed, and one that is not a stage yet ─────────────────────
    const code = d.locator('[data-pm-template="code"]');
    await code.locator('[data-pm-stage-box]').nth(2).fill('Checks');
    await code.locator('[data-pm-stage-add]').click();
    await expect(code.locator('[data-pm-template-problem="empty-stage"]')).toBeVisible();
    await expect(code.locator('[data-pm-template-trail]')).toHaveText('Queued → Working → Checks → PR → Done');

    // ── the line for a skill has the renamed stage in it, and is what is copied
    const snippet = d.locator('[data-pm-snippet]');
    await expect(snippet.locator('[data-pm-snippet-text]')).toContainText('"Working", "Checks", "PR"');
    // the clipboard belongs to whoever is at this machine, so a stand-in takes it
    await first.window.evaluate(() => {
      navigator.clipboard.writeText = (text) => {
        document.body.dataset.copied = text;
        return Promise.resolve();
      };
    });
    await snippet.getByRole('button').click();
    await expect(snippet.locator('[data-pm-snippet-said="copied"]')).toBeVisible();
    expect(await first.window.evaluate(() => document.body.dataset.copied)).toBe(await snippet.locator('[data-pm-snippet-text]').innerText());
    expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

    // ── the worker brief, saved over a file that changed outside ─────────────
    const file = path.join(path.dirname(workspaceJsonPath(first.home)), 'pm-sessions', 'worker-brief.md');
    const brief = d.locator('[data-settings-item="pm-workerBrief"]');
    await expect(brief.locator('[data-pm-text-state="builtIn"]')).toBeVisible();
    await expect(brief.locator('[data-pm-text-path]')).toHaveText(file);
    await brief.locator('textarea').fill('# My brief\n');
    fs.writeFileSync(file, '# From my editor\n');
    await brief.getByRole('button', { name: 'Save: Worker brief' }).click();
    await expect(brief.locator('[data-pm-text-clash]')).toBeVisible();
    expect(fs.readFileSync(file, 'utf8')).toBe('# From my editor\n');
    await brief.getByRole('button', { name: 'Keep my text' }).click();
    await expect.poll(() => fs.readFileSync(file, 'utf8')).toBe('# My brief\n');
    await expect(brief.locator('[data-pm-text-state="changed"]')).toBeVisible();

    await expectSaved(first.home, (ws) => JSON.stringify(ws).includes('"Checks"'), 'the renamed stage');
    await first.close();

    // ── a relaunch ───────────────────────────────────────────────────────────
    a = await launchApp({ home: first.home, env: ENV });
    d = await openSettingsTab(a.window, 'pm');
    await expect(field(d, 'atOnce')).toHaveValue('7');
    await expect(field(d, 'light.model')).toHaveValue('haiku');
    await expect(option(d, 'mergePolicy', 'open-pr')).toBeChecked();
    await expect(option(d, 'whenDone', 'keep')).toBeChecked();
    await expect(option(d, 'whenFailed', 'keep')).toBeChecked();
    await expect(d.locator('[data-pm-template="code"] [data-pm-template-trail]')).toHaveText(
      'Queued → Working → Checks → PR → Done'
    );
    await expect(d.locator('[data-pm-text="workerBrief"]')).toHaveValue('# My brief\n');

    // ...and each goes back by itself
    await reset(d, 'atOnce').click();
    await expect(field(d, 'atOnce')).toHaveValue('5');
    await expect(reset(d, 'atOnce')).toBeDisabled();
    await expect(option(d, 'mergePolicy', 'open-pr')).toBeChecked();
    a.window.once('dialog', (box) => void box.accept());
    await d.getByRole('button', { name: 'Reset to the built-in text: Worker brief' }).click();
    await expect(d.locator('[data-settings-item="pm-workerBrief"] [data-pm-text-state="builtIn"]')).toBeVisible();
  });
});

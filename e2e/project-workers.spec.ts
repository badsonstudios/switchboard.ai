// A session's helpers in the Sessions list (#1776, issue 2256) — in the real app.
//
// A temp repo with two linked worktrees, opened as a project. The fake stream
// CLI's `!workers` starts one background subagent per folder, in the frames
// #1776's probe measured on the real CLI. Whichever folder each works in, they
// are counted on the row of the session that started them, and that line opens
// to one slim line for each. When they end, the first reads "done", the second
// "failed", and one that named no folder, whose end nobody hears, is gone.
//
// Only the real app can show this: the placement runs `git worktree list` in
// main against a real repo, and the rows cross the session IPC keyed by card.
import { test, expect, Page, Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, streamPrompter } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
};

const row = (within: Page | Locator, title: string): Locator => {
  const page = 'page' in within ? within.page() : within;
  return within.locator('.rail-row:not([data-pm])').filter({ has: page.locator('[data-rail-title]', { hasText: title }) });
};

test.describe('project workers (#1776)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('a session’s helpers are counted on its row, open to a line each, and say how they ended', async () => {
    test.setTimeout(150_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'orch-repo');
    const alpha = path.join(base, 'orch-wt-alpha');
    const beta = path.join(base, 'orch-wt-beta');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/alpha', alpha);
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/beta', beta);

    a = await launchApp({ seedFolder: repo });
    const w = a.window;
    await expect(row(w, 'orch-repo')).toBeVisible({ timeout: 25_000 });

    // open the repo as a project
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await w.locator('[data-rail-open-project]').click();
    const dlg = w.getByTestId('open-project-dialog');
    await dlg.locator('[data-open-project-browse]').click();
    await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', {
      timeout: 15_000,
    });
    await dlg.locator('[data-open-project-ok]').click();
    await expect(dlg).toBeHidden();

    const card = w.locator('[data-project-card]');
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(w.locator('nav [data-worker-row]')).toHaveCount(0);
    await expect(w.locator('nav [data-helpers-toggle]')).toHaveCount(0);

    // ── three helpers: two in worktrees, one nowhere ──
    await streamPrompter(a)('orch-repo', `!workers 12 ${alpha} ${beta} -`);

    const rollup = row(w, 'orch-repo').locator('[data-rail-workers]');
    await expect(rollup).toContainText('3 helpers:', { timeout: 20_000 });
    await expect(rollup.locator('[data-worker-count="working"]')).toHaveText('3 working');
    // the count is all, until it is opened
    await expect(rollup).toHaveAttribute('aria-expanded', 'false');
    await expect(w.locator('nav [data-worker-row]')).toHaveCount(0);
    await rollup.click();
    const lines = w.locator('nav [data-worker-row]');
    await expect(lines).toHaveCount(3);
    await expect(lines.locator('[data-worker-name]')).toHaveText(['Worker 1', 'Worker 2', 'Worker 3']);
    const [one, two, loose] = [lines.nth(0), lines.nth(1), lines.nth(2)];
    await expect(one).toHaveAttribute('data-worker-state', 'working');
    await expect(one.locator('[data-worker-activity]')).toHaveText('Running the tests for Worker 1');
    await expect(loose).toHaveAttribute('data-worker-state', 'working');
    // the user's own session is not the project's work
    await expect(card.locator('[data-project-summary]')).toHaveText('idle');

    // ── a click opens the session that started it; it never starts or selects anything else ──
    await one.click();
    await expect(row(w, 'orch-repo')).toHaveAttribute('data-selected', 'true');

    // ── they end: done, failed, and the one with no worktree has no row left ──
    await expect(one).toHaveAttribute('data-worker-state', 'done', { timeout: 30_000 });
    await expect(one.locator('[data-worker-status]')).toContainText('done');
    await expect(two).toHaveAttribute('data-worker-state', 'failed');
    await expect(two.locator('[data-worker-activity]')).toHaveText('could not finish');
    await expect(lines).toHaveCount(2);
    await expect(rollup.locator('[data-worker-count="done"]')).toHaveText('1 done');
    await expect(rollup.locator('[data-worker-count="failed"]')).toHaveText('1 failed');
    await expect(rollup.locator('[data-worker-count="working"]')).toHaveCount(0);
  });
});

// An orchestrator's workers in the project card (#1776) — in the real app.
//
// A temp repo with two linked worktrees, opened as a project. The seeded
// session plays the orchestrator: the fake stream CLI's `!workers` starts one
// background subagent per folder, in the frames #1776's probe measured on the
// real CLI. Each worker must appear under the worktree its prompt named, as
// "working"; a third whose prompt names no folder appears under the
// orchestrator's own worktree; the orchestrator's row counts them. When they
// end, the first reads "done", the second "failed", and the one with no
// worktree is gone.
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

  test('workers appear under their worktrees, are counted on their session, and say how they ended', async () => {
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
    const sections = card.locator('[data-project-worktree]');
    await expect(sections).toHaveCount(3);
    const primary = sections.filter({ has: w.locator('[data-worktree-primary]') });
    const inAlpha = sections.filter({ has: w.locator('[data-worktree-branch]', { hasText: 'feat/alpha' }) });
    const inBeta = sections.filter({ has: w.locator('[data-worktree-branch]', { hasText: 'feat/beta' }) });
    await expect(card.locator('[data-worker-row]')).toHaveCount(0);
    await expect(inAlpha.locator('[data-worktree-empty]')).toBeVisible();

    // ── the orchestrator starts three workers: two in worktrees, one nowhere ──
    await streamPrompter(a)('orch-repo', `!workers 12 ${alpha} ${beta} -`);

    const one = inAlpha.locator('[data-worker-row]');
    const two = inBeta.locator('[data-worker-row]');
    const loose = primary.locator('[data-worker-row]');
    await expect(one).toHaveCount(1, { timeout: 20_000 });
    await expect(two).toHaveCount(1);
    await expect(loose).toHaveCount(1);
    await expect(one).toHaveAttribute('data-worker-state', 'working');
    await expect(one.locator('[data-worker-name]')).toHaveText('Worker 1');
    await expect(one.locator('[data-worker-activity]')).toHaveText('Running the tests for Worker 1');
    await expect(one).toContainText('helper of orch-repo');
    await expect(two.locator('[data-worker-name]')).toHaveText('Worker 2');
    await expect(loose.locator('[data-worker-name]')).toHaveText('Worker 3');
    // a worktree with a worker in it no longer says nothing is there
    await expect(inAlpha.locator('[data-worktree-empty]')).toHaveCount(0);

    // the session that started them counts them, on its own row and on the card
    const rollup = row(primary, 'orch-repo').locator('[data-rail-workers]');
    await expect(rollup).toContainText('3 helpers:');
    await expect(rollup.locator('[data-worker-count="working"]')).toHaveText('3 working');
    await expect(card.locator('[data-project-header] [data-worker-count="working"]')).toHaveText('3 working');

    // ── folded, the header says ONE working count (issue 2043) ──
    // It used to say the session's own count beside the workers' "3 working".
    // The orchestrator's turn is over (the fake ends it while its workers run),
    // so the one count is the three workers.
    const header = card.locator('[data-project-header]');
    await card.locator('[data-project-toggle]').click();
    await expect(one).toBeHidden();
    await expect(header.locator('[data-folded-rollup="project"] [data-rollup-part="working"]')).toHaveText(
      '3 working'
    );
    await expect(header.locator('[data-worker-count="working"]')).toHaveCount(0);
    await expect(header.locator('[data-project-workers]')).toHaveText('3 helpers');
    await card.locator('[data-project-toggle]').click();
    await expect(one).toBeVisible();

    // ── a click opens the orchestrator; it never starts or selects anything else ──
    await one.click();
    await expect(row(primary, 'orch-repo')).toHaveAttribute('data-selected', 'true');

    // ── they end: done, failed, and the one with no worktree has no row left ──
    await expect(one).toHaveAttribute('data-worker-state', 'done', { timeout: 30_000 });
    await expect(one.locator('[data-worker-status]')).toContainText('done');
    await expect(two).toHaveAttribute('data-worker-state', 'failed');
    await expect(two.locator('[data-worker-activity]')).toHaveText('could not finish');
    await expect(loose).toHaveCount(0);
    await expect(rollup.locator('[data-worker-count="done"]')).toHaveText('1 done');
    await expect(rollup.locator('[data-worker-count="failed"]')).toHaveText('1 failed');
    await expect(rollup.locator('[data-worker-count="working"]')).toHaveCount(0);
  });
});

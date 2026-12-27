// Clean up finished worktrees… (#1666), in the real app.
//
// A temp repo with five worktrees besides its main folder: one whose branch
// has nothing main lacks, one detached on main's own commit (the shape an
// orchestration run's pool leaves behind), one with a commit main lacks, one
// with an uncommitted file, and one with a session open in it. Only the first
// two are finished. The dialog must tick exactly those, grey the rest with
// the reason, and Remove must take the two folders (and the finished branch)
// and nothing else.
//
// Only the real app can show this: "finished" is git's answer in main for
// every worktree, the open session is the window's, and the removal is the
// same path Remove worktree… runs.
import { test, expect, Page, Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp } from './fixtures/app';
import { closeWorktrees, openWorktrees } from './fixtures/two-projects';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.afterAll(async () => teardown());

const row = (within: Page | Locator, title: string): Locator => {
  const page = 'page' in within ? within.page() : within;
  return within.locator('.rail-row:not([data-pm])').filter({ has: page.locator('[data-rail-title]', { hasText: title }) });
};

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

test.describe('clean up finished worktrees (#1666)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('the finished ones are ticked and go together; the rest are greyed with why and stay', async () => {
    test.setTimeout(180_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'cu-repo');
    const at = (name: string): string => path.join(base, name);
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/done', at('cu-done'));
    git(repo, 'worktree', 'add', '-q', '--detach', at('cu-pool'), 'main');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/ahead', at('cu-ahead'));
    fs.writeFileSync(path.join(at('cu-ahead'), 'new.txt'), 'one\n');
    git(at('cu-ahead'), 'add', '.');
    git(at('cu-ahead'), 'commit', '-q', '-m', 'not on main');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/dirty', at('cu-dirty'));
    fs.writeFileSync(path.join(at('cu-dirty'), 'scratch.txt'), 'not committed\n');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/busy', at('cu-busy'));

    // the seeded session sits in cu-busy: that worktree is in use
    a = await launchApp({ seedFolder: at('cu-busy') });
    const w = a.window;
    await expect(row(w, 'cu-busy')).toBeVisible({ timeout: 25_000 });
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await w.locator('[data-rail-open-project]').click();
    const open = w.getByTestId('open-project-dialog');
    await open.locator('[data-open-project-browse]').click();
    await expect(open.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', {
      timeout: 15_000,
    });
    await open.locator('[data-open-project-ok]').click();

    const card = w.locator('[data-project-card]');
    await expect((await openWorktrees(w)).locator('[data-worktree]')).toHaveCount(6, { timeout: 20_000 });
    await closeWorktrees(w);

    // ── the project's own menu ──
    await card.locator('[data-project-menu]').first().click();
    await w.getByTestId('project-menu').locator('[data-group-menu-item="cleanup-worktrees"]').click();
    const dlg = w.getByTestId('cleanup-worktrees-dialog');
    const item = (name: string): Locator => dlg.locator(`[data-cleanup-worktree="${name}"]`);
    const tick = (name: string): Locator => item(name).locator('[data-cleanup-tick]');
    await expect(dlg.locator('[data-cleanup-summary]')).toHaveText('2 of 5 look finished.', { timeout: 30_000 });

    // finished: ticked, and able to be unticked
    for (const name of ['cu-done', 'cu-pool']) {
      await expect(item(name)).toHaveAttribute('data-cleanup-state', 'finished');
      await expect(tick(name)).toBeChecked();
      await expect(tick(name)).toBeEnabled();
    }
    await expect(item('cu-done')).toContainText('Everything on it is already on main');
    await expect(item('cu-pool')).toContainText('cu-pool (no branch)');
    // not finished: greyed, each with its own reason
    await expect(item('cu-ahead')).toHaveAttribute('data-cleanup-state', 'unmerged');
    await expect(item('cu-ahead')).toContainText('1 commit is not on main');
    await expect(item('cu-dirty')).toHaveAttribute('data-cleanup-state', 'dirty');
    await expect(item('cu-dirty')).toContainText('1 file is not committed');
    await expect(item('cu-busy')).toHaveAttribute('data-cleanup-state', 'sessions');
    await expect(item('cu-busy')).toContainText('A session is open in it');
    for (const name of ['cu-ahead', 'cu-dirty', 'cu-busy']) {
      await expect(tick(name)).not.toBeChecked();
      await expect(tick(name)).toBeDisabled();
    }

    // ── Cancel removes nothing ──
    await dlg.locator('[data-cleanup-cancel]').click();
    await expect(dlg).toBeHidden();
    expect(fs.existsSync(at('cu-done'))).toBe(true);
    expect(fs.existsSync(at('cu-pool'))).toBe(true);

    // ── Remove takes the two, their branch with them, and nothing else ──
    await card.locator('[data-project-menu]').first().click();
    await w.getByTestId('project-menu').locator('[data-group-menu-item="cleanup-worktrees"]').click();
    await expect(dlg.locator('[data-cleanup-confirm]')).toHaveText('Remove 2 worktrees', { timeout: 30_000 });
    await dlg.locator('[data-cleanup-confirm]').click();
    await expect(dlg).toBeHidden();

    await expect((await openWorktrees(w)).locator('[data-worktree]')).toHaveCount(4, { timeout: 45_000 });
    await closeWorktrees(w);
    await expect.poll(() => fs.existsSync(at('cu-done')), { timeout: 15_000 }).toBe(false);
    expect(fs.existsSync(at('cu-pool'))).toBe(false);
    expect(fs.existsSync(at('cu-ahead'))).toBe(true);
    expect(fs.existsSync(path.join(at('cu-dirty'), 'scratch.txt'))).toBe(true);
    expect(fs.existsSync(at('cu-busy'))).toBe(true);
    await expect(row(w, 'cu-busy')).toBeVisible();
    const branches = git(repo, 'branch', '--format=%(refname:short)').split(/\r?\n/);
    expect(branches).not.toContain('feat/done');
    expect(branches).toEqual(expect.arrayContaining(['main', 'feat/ahead', 'feat/dirty', 'feat/busy']));
  });
});

// A worktree whose removal stopped half way (issue 2184), in the real app.
//
// The worktree is left as git leaves it when it is stopped: without its `.git`,
// with git's record of it still there. It has to stay in the project's list of worktrees and say so;
// Remove worktree… has to show what is left, ask again when there is more by the
// time the user agrees, and then delete it, with nothing behind a link touched.
//
// Its branch is checked out in a second worktree, so git won't delete it: that is
// the detail the window has to show about a worktree that did go.
import { test, expect } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp } from './fixtures/app';
import { openWorktrees } from './fixtures/two-projects';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

test.describe('a removal that stopped half way (issue 2184)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('stays in the list of worktrees, shows what is left, asks again when there is more, and then goes', async () => {
    test.setTimeout(180_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'half-repo');
    const half = path.join(base, 'half-wt');
    const data = path.join(base, 'my data');
    fs.mkdirSync(repo);
    fs.mkdirSync(data);
    fs.writeFileSync(path.join(data, 'precious.txt'), 'keep me\n');
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/half', half);
    git(repo, 'worktree', 'add', '-q', '-f', path.join(base, 'same-branch'), 'feat/half');
    fs.unlinkSync(path.join(half, '.git'));
    fs.writeFileSync(path.join(half, 'notes.txt'), 'mine\n');
    fs.symlinkSync(data, path.join(half, 'mydata'), 'junction');

    a = await launchApp({ seedFolder: tempProjectFolder() });
    const w = a.window;
    const alerts: string[] = [];
    w.on('dialog', (d) => {
      alerts.push(d.message());
      void d.accept();
    });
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

    // ── the project's worktrees say so, on that one alone ──
    const list = await openWorktrees(w);
    const line = list.locator('[data-worktree-half]');
    await expect(line).toHaveCount(1, { timeout: 20_000 });
    await expect(line).toContainText('Removing it stopped half way');
    const box = list.locator('[data-worktree]').filter({ has: w.locator('[data-worktree-half]') });

    // ── the box: what is left, and what of it git does not have ──
    await box.locator('[data-worktree-menu]').click();
    await w.locator('[data-group-menu-item="remove-worktree"]').click();
    const dlg = w.getByTestId('remove-worktree-dialog');
    // in the system's own order, which is not the same everywhere
    for (const name of ['README.md', 'mydata', 'notes.txt'])
      await expect(dlg.locator('[data-remove-worktree-rest]')).toContainText(name, { timeout: 30_000 });
    await expect(dlg.locator('[data-remove-worktree-rest-own]')).toContainText('notes.txt');
    await expect(dlg.locator('[data-remove-worktree-confirm]')).toHaveText('Delete the rest');

    // ── more in it than was shown: nothing goes, and the box is there again with it ──
    fs.writeFileSync(path.join(half, 'late.txt'), 'hours of work\n');
    await dlg.locator('[data-remove-worktree-confirm]').click();
    await expect.poll(() => alerts.length, { timeout: 45_000 }).toBe(1);
    expect(alerts[0]).toContain('(late.txt), so nothing was deleted');
    await expect(dlg.locator('[data-remove-worktree-rest-own]')).toContainText('late.txt', { timeout: 30_000 });
    expect(fs.readdirSync(half).sort()).toEqual(['README.md', 'late.txt', 'mydata', 'notes.txt']);

    // ── agreed to: the list says that it is being removed, then it goes, and the window says what git had to add ──
    await w.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { __removing: seen });
      new MutationObserver(() => {
        const line = document.querySelector('[data-worktree-removing]');
        if (line) seen.push(line.textContent + (document.querySelector('[data-worktree-half]') ? ' (and half way)' : ''));
      }).observe(document.body, { subtree: true, childList: true });
    });
    await dlg.locator('[data-remove-worktree-keep]').uncheck();
    await dlg.locator('[data-remove-worktree-confirm]').click();
    await expect.poll(() => alerts.length, { timeout: 45_000 }).toBe(2);
    await expect(line).toHaveCount(0, { timeout: 15_000 });
    await expect(w.locator('[data-worktree-removing]')).toHaveCount(0, { timeout: 15_000 });
    const removing = await w.evaluate(() => (window as unknown as { __removing: string[] }).__removing);
    expect([...new Set(removing)]).toEqual(['Removing this worktree…']);
    expect(alerts[1]).toContain('Removed the worktree. The branch feat/half was kept.');
    expect(alerts[1]).toContain('same-branch');
    expect(fs.existsSync(half)).toBe(false);
    expect(fs.readdirSync(base).filter((n) => n.includes('.links-'))).toEqual([]);
    expect(git(repo, 'worktree', 'list')).not.toContain('half-wt');
    expect(fs.readFileSync(path.join(data, 'precious.txt'), 'utf8')).toBe('keep me\n');
  });
});

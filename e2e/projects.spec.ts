// Projects in the Sessions list (E42 step 1, #1637) — in the real app.
//
// A temp repo with one linked worktree. Opened as a project, the card must show
// both worktrees with the seeded session under the primary one; the ⊕ on the
// linked worktree starts a session THERE, and it lands under that worktree;
// removing the project stops no session and puts both back in the plain list.
//
// Only the real app can show this: the card's membership comes from `git
// rev-parse --git-common-dir` in main, the worktrees from `git worktree list`,
// and the new session's folder from the worktree row, through the ordinary
// new-session flow.
import { test, expect, Page, Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.afterAll(async () => teardown());

/** a session's row, inside `within` (the page, or one worktree section) */
const row = (within: Page | Locator, title: string): Locator => {
  const page = 'page' in within ? within.page() : within;
  return within
    .locator('.rail-row')
    .filter({ has: page.locator('[data-rail-title]', { hasText: title }) });
};

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
};

test.describe('projects (#1637)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('open a repo as a project, start a session in a worktree, remove the project', async () => {
    test.setTimeout(150_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'proj-repo');
    const linked = path.join(base, 'proj-wt');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/e2e', linked);

    a = await launchApp({ seedFolder: repo });
    const w = a.window;
    await expect(row(w, 'proj-repo')).toBeVisible({ timeout: 25_000 });

    // ── 1. Open project: the dialog reads the repo and lists both worktrees ──
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await w.locator('[data-rail-open-project]').click();
    const dlg = w.getByTestId('open-project-dialog');
    await expect(dlg).toBeVisible();
    await dlg.locator('[data-open-project-browse]').click();
    await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute(
      'data-open-project-status',
      'repo',
      { timeout: 15_000 }
    );
    await expect(dlg.locator('[data-open-project-worktrees] > div')).toHaveCount(2);
    await expect(dlg).toContainText('1 open session in this repo moves into the project');
    await dlg.locator('[data-open-project-ok]').click();
    await expect(dlg).toBeHidden();

    // ── 2. The card: two worktrees, the seeded session under the primary ──
    const card = w.locator('[data-project-card]');
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.locator('[data-project-name]')).toHaveText('proj-repo');
    const sections = card.locator('[data-project-worktree]');
    await expect(sections).toHaveCount(2);
    const primary = sections.filter({ has: w.locator('[data-worktree-primary]') });
    const other = sections.filter({ has: w.locator('[data-worktree-found]') });
    await expect(primary.locator('[data-worktree-branch]')).toContainText('main');
    await expect(other.locator('[data-worktree-branch]')).toContainText('feat/e2e');
    await expect(row(primary, 'proj-repo')).toBeVisible();
    await expect(other.locator('[data-worktree-empty]')).toBeVisible();

    // ── 3. ⊕ on the linked worktree starts a session in ITS folder ──
    await other.locator('[data-worktree-new-session]').click();
    const name = w.getByTestId('name-session-dialog');
    if (await name.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await name.locator('[data-name-session-input]').fill('in the worktree');
      await name.locator('[data-name-session-ok]').click();
    }
    await expect(other.locator('.rail-row')).toHaveCount(1, { timeout: 25_000 });
    await expect(other.locator('[data-worktree-empty]')).toHaveCount(0);

    // ── 4. Remove the project: the card goes, the sessions stay ──
    await card.locator('[data-project-menu]').click();
    await w.getByTestId('project-menu').getByRole('menuitem', { name: 'Remove project from the list' }).click();
    await expect(card).toHaveCount(0, { timeout: 10_000 });
    await expect(row(w, 'proj-repo')).toBeVisible();
    await expect(w.locator('nav .rail-row')).toHaveCount(2);
  });

  // ── step 2 (#1506): make a worktree from the project, and the busy-folder prompt ──
  test('project settings, then ＋ builds a worktree outside the repo and starts its session', async () => {
    test.setTimeout(180_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'mk-repo');
    const wtRoot = path.join(base, 'wt-root');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\nlocal.cfg\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    fs.mkdirSync(path.join(repo, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
    fs.writeFileSync(path.join(repo, 'local.cfg'), 'x=1\n');

    a = await launchApp({ seedFolder: repo });
    const w = a.window;
    await expect(row(w, 'mk-repo')).toBeVisible({ timeout: 25_000 });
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
    await expect(card).toBeVisible({ timeout: 15_000 });

    // ── 1. Project settings: a folder outside the repo, copy, share, setup ──
    await card.locator('[data-project-menu]').click();
    await w.getByTestId('project-menu').getByRole('menuitem', { name: 'Project settings…' }).click();
    const settings = w.getByTestId('project-settings-dialog');
    await expect(settings).toBeVisible();
    await settings.locator('[data-project-settings-root]').fill(wtRoot);
    await settings.locator('[data-project-settings-copy]').fill('local.cfg');
    // README.md is tracked: main refuses to share it and says so
    await settings.locator('[data-project-settings-share]').fill('node_modules\nREADME.md');
    await settings.locator('[data-project-settings-setup]').fill('node -e "1"');
    await settings.locator('[data-project-settings-save]').click();
    await expect(settings.locator('[data-project-settings-problems]')).toContainText('README.md');
    await settings.locator('[data-project-settings-share]').fill('node_modules');
    await settings.locator('[data-project-settings-save]').click();
    await expect(settings).toBeHidden({ timeout: 10_000 });

    // ── 2. ＋ on the project: the dialog closes at once, the build shows, the session starts ──
    await card.locator('[data-project-new-worktree]').click();
    const dlg = w.getByTestId('new-worktree-dialog');
    await expect(dlg).toBeVisible();
    await dlg.locator('[data-new-worktree-purpose]').fill('e2e work');
    await expect(dlg.locator('[data-new-worktree-branch]')).toHaveValue('e2e-work');
    await dlg.locator('[data-new-worktree-ok]').click();
    await expect(dlg).toBeHidden();

    const made = card.locator('[data-project-worktree]').filter({
      has: w.locator('[data-worktree-branch]', { hasText: 'e2e-work' }),
    });
    await expect(made).toHaveCount(1, { timeout: 60_000 });
    // made by the app: no FOUND tag
    await expect(made.locator('[data-worktree-found]')).toHaveCount(0);
    await expect(row(made, 'e2e work')).toBeVisible({ timeout: 30_000 });
    await expect(card.locator('[data-worktree-job]')).toHaveCount(0);

    const folder = path.join(wtRoot, 'mk-repo', 'e2e-work');
    expect(fs.readFileSync(path.join(folder, 'local.cfg'), 'utf8')).toBe('x=1\n');
    expect(fs.lstatSync(path.join(folder, 'node_modules')).isSymbolicLink()).toBe(true);
    // unlink before anything deletes the temp folder (#916)
    fs.unlinkSync(path.join(folder, 'node_modules'));
    expect(fs.existsSync(path.join(repo, 'node_modules', 'pkg', 'index.js'))).toBe(true);
  });

  test('a plain session in a checkout another session is using asks first', async () => {
    test.setTimeout(150_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'busy-repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');

    a = await launchApp({ seedFolder: repo });
    const w = a.window;
    await expect(row(w, 'busy-repo')).toBeVisible({ timeout: 25_000 });
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);

    await w.locator('[data-rail-add-session]').click();
    const busy = w.getByTestId('busy-folder-dialog');
    await expect(busy).toBeVisible({ timeout: 15_000 });
    await expect(busy).toContainText('busy-repo');
    // "Share folder" carries on to the ordinary start
    await busy.locator('[data-busy-folder-share]').click();
    await expect(busy).toBeHidden();
    const name = w.getByTestId('name-session-dialog');
    if (await name.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await name.locator('[data-name-session-ok]').click();
    }
    await expect(w.locator('nav .rail-row')).toHaveCount(2, { timeout: 25_000 });

    // "New worktree…" opens the new-worktree dialog (opening the repo as a project), never a silent create
    await w.locator('[data-rail-add-session]').click();
    await expect(busy).toBeVisible({ timeout: 15_000 });
    await busy.locator('[data-busy-folder-worktree]').click();
    await expect(w.getByTestId('new-worktree-dialog')).toBeVisible({ timeout: 15_000 });
    await expect(w.locator('[data-project-card]')).toHaveCount(1);
    await w.getByTestId('new-worktree-dialog').locator('[data-new-worktree-cancel]').click();
    await expect(w.locator('nav .rail-row')).toHaveCount(2);
  });

  // ── #1714: project cards move the way groups do ──
  // A REAL pointer drag (Playwright's mouse in Chromium is a native HTML5
  // drag), so the browser's own hit testing decides where it lands; then the
  // ⋯ menu; then a relaunch, because an order that does not survive a restart
  // is not an order.
  test('two projects: drag the lower card above the upper, Move up / down from ⋯, and the order survives a relaunch', async () => {
    test.setTimeout(180_000);
    const base = tempProjectFolder();
    const mkRepo = (name: string): string => {
      const repo = path.join(base, name);
      fs.mkdirSync(repo);
      fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
      git(repo, 'init', '-q', '-b', 'main');
      git(repo, 'add', '.');
      git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
      return repo;
    };
    const one = mkRepo('ord-one');
    const two = mkRepo('ord-two');

    a = await launchApp({ seedFolder: one });
    const first = a;
    const w = first.window;
    await expect(row(w, 'ord-one')).toBeVisible({ timeout: 25_000 });
    for (const repo of [one, two]) {
      await first.app.evaluate(({ dialog }, d) => {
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
    }
    const order = (page: Page): Promise<string[]> =>
      page.locator('nav [data-project-card] [data-project-name]').allTextContents();
    const card = (page: Page, name: string): Locator =>
      page.locator('nav [data-project-card]', { has: page.locator('[data-project-name]', { hasText: name }) });
    // new projects go at the bottom
    await expect.poll(() => order(w), { timeout: 15_000 }).toEqual(['ord-one', 'ord-two']);

    // ── 1. BY A DRAG: the lower card's header onto the top edge of the upper card ──
    const from = (await card(w, 'ord-two').locator('[data-project-name]').boundingBox())!;
    await w.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await w.mouse.down();
    // the first short move is what starts the drag
    await w.mouse.move(from.x + from.width / 2 + 4, from.y + from.height / 2 - 8, { steps: 4 });
    const to = (await card(w, 'ord-one').boundingBox())!;
    const at = { x: to.x + to.width / 2, y: to.y + Math.min(6, to.height / 4) };
    await w.mouse.move(at.x, at.y, { steps: 12 });
    // a browser repeats dragover while the pointer rests; Playwright sends one per move
    await w.mouse.move(at.x + 1, at.y);
    await expect(w.locator('nav [data-project-drop-line="before"]')).toHaveCount(1);
    await w.mouse.up();
    await expect.poll(() => order(w)).toEqual(['ord-two', 'ord-one']);
    await expect(w.locator('[data-project-drop-line]')).toHaveCount(0);

    // ── 2. BY THE MENU: the top card's Move up is dimmed; Move down moves it ──
    const menu = w.getByTestId('project-menu');
    await card(w, 'ord-two').locator('[data-project-menu]').click();
    await expect(menu.getByRole('menuitem', { name: 'Move project up' })).toHaveAttribute('aria-disabled', 'true');
    await menu.getByRole('menuitem', { name: 'Move project down' }).click();
    await expect.poll(() => order(w)).toEqual(['ord-one', 'ord-two']);
    // the keyboard stays with the card that moved
    await expect(card(w, 'ord-two').locator('[data-project-toggle]')).toBeFocused();
    // ...and now it is last: Move down is dimmed, Move up takes it back to the top
    await card(w, 'ord-two').locator('[data-project-menu]').click();
    await expect(menu.getByRole('menuitem', { name: 'Move project down' })).toHaveAttribute('aria-disabled', 'true');
    await menu.getByRole('menuitem', { name: 'Move project up' }).click();
    await expect.poll(() => order(w)).toEqual(['ord-two', 'ord-one']);

    // ── 3. survives a relaunch ──
    await expectSaved(
      first.home,
      (ws) => (ws.projects ?? []).map((p) => p.name).join(',') === 'ord-two,ord-one',
      'the projects in their new order'
    );
    await first.close();
    a = await launchApp({ home: first.home });
    const w2 = a.window;
    await expect(card(w2, 'ord-one')).toBeVisible({ timeout: 25_000 });
    expect(await order(w2)).toEqual(['ord-two', 'ord-one']);
  });

  // ── step 3 (#1638): where a worktree stands, and removing it safely ──
  test('a worktree shows ↑ahead; Remove worktree… closes its session, keeps the unmerged branch, and the section goes', async () => {
    test.setTimeout(180_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'fin-repo');
    const linked = path.join(base, 'fin-wt');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/finish', linked);
    fs.writeFileSync(path.join(linked, 'new.txt'), 'one\ntwo\n');
    git(linked, 'add', '.');
    git(linked, 'commit', '-q', '-m', 'not on main');

    a = await launchApp({ seedFolder: linked });
    const w = a.window;
    await expect(row(w, 'fin-wt')).toBeVisible({ timeout: 25_000 });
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
    const wt = card.locator('[data-project-worktree]').filter({ has: w.locator('[data-worktree-found]') });
    await expect(row(wt, 'fin-wt')).toBeVisible({ timeout: 15_000 });
    // no remote: compared with local main, one commit ahead, two lines added
    await expect(wt.locator('[data-worktree-ahead-behind]')).toHaveText('↑1 ↓0', { timeout: 15_000 });
    await expect(wt.locator('[data-worktree-lines]')).toHaveText('+2 −0');

    // the menu: no remote, so Merge into main locally rather than a pull request
    await wt.locator('[data-worktree-menu]').click();
    const menu = w.getByTestId('project-menu');
    await expect(menu.locator('[data-group-menu-item="merge-local"]')).toBeVisible();
    await expect(menu.locator('[data-group-menu-item="pr"]')).toHaveCount(0);
    await menu.locator('[data-group-menu-item="remove-worktree"]').click();

    const dlg = w.getByTestId('remove-worktree-dialog');
    await expect(dlg.locator('[data-remove-worktree-unmerged]')).toContainText('1 commit', { timeout: 15_000 });
    await expect(dlg.locator('[data-remove-worktree-keep]')).toBeChecked();
    await expect(dlg.locator('[data-remove-worktree-sessions]')).toContainText('fin-wt');
    await dlg.locator('[data-remove-worktree-confirm]').click();
    await expect(dlg).toBeHidden();

    // the session closed first, the folder went, the branch stayed
    await expect(wt).toHaveCount(0, { timeout: 30_000 });
    await expect(row(w, 'fin-wt')).toHaveCount(0);
    expect(fs.existsSync(linked)).toBe(false);
    expect(execFileSync('git', ['log', '--format=%s', '-1', 'feat/finish'], { cwd: repo, encoding: 'utf8' }).trim()).toBe(
      'not on main'
    );
  });
});

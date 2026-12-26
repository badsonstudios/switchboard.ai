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
import { expectSaved, launchApp, LaunchedApp, pollAsync, skipPopoutOnLinux, streamPrompter, uiValue } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.afterAll(async () => teardown());

/** a session's row, inside `within` (the page, or one worktree section); the project's PM is not one of them */
const row = (within: Page | Locator, title: string): Locator => {
  const page = 'page' in within ? within.page() : within;
  return within
    .locator('.rail-row:not([data-pm])')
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
    // two parts (issue 2248), and it opens on this one; `pm-rules.spec` has the other
    await expect(settings.getByRole('tab')).toHaveText(['Worktrees', 'Project rules']);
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
    await expect(w.locator('nav .rail-row:not([data-pm])')).toHaveCount(2);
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

  // ── issue 1869: worktree sections move inside their card ──
  // A real pointer drag of a section's header, then the section's ⋯ menu, then
  // a relaunch. The starting order is read off the card rather than assumed:
  // git lists linked worktrees in its own directory order, which is not the
  // same on every file system.
  test('worktree sections: drag one above another, Move worktree up / down from ⋯, and the order survives a relaunch', async () => {
    test.setTimeout(180_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'wto-repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'wto/orchestrate', path.join(base, 'wto-orchestrate'));
    git(repo, 'worktree', 'add', '-q', '-b', 'wto/tickets', path.join(base, 'wto-tickets'));

    a = await launchApp({ seedFolder: repo });
    const first = a;
    const w = first.window;
    await expect(row(w, 'wto-repo')).toBeVisible({ timeout: 25_000 });
    await first.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await w.locator('[data-rail-open-project]').click();
    const open = w.getByTestId('open-project-dialog');
    await open.locator('[data-open-project-browse]').click();
    await expect(open.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', {
      timeout: 15_000,
    });
    await open.locator('[data-open-project-ok]').click();
    await expect(open).toBeHidden();

    const card = (page: Page): Locator => page.locator('nav [data-project-card]');
    const box = (page: Page, branch: string): Locator =>
      card(page)
        .locator('[data-project-worktree]')
        .filter({ has: page.locator('[data-worktree-branch]', { hasText: branch }) });
    const order = async (page: Page): Promise<string[]> =>
      (await card(page).locator('[data-worktree-branch]').allTextContents()).map((s) => s.replace(/ · .*$/, '').trim());
    await expect(card(w).locator('[data-project-worktree]')).toHaveCount(3, { timeout: 15_000 });
    // never reordered: git's order, the main folder first
    const start = await order(w);
    expect(start[0]).toBe('main');
    expect([...start].sort()).toEqual(['main', 'wto/orchestrate', 'wto/tickets']);
    const [top, middle, last] = start;

    // ── 1. BY A DRAG: the last section's header onto the top edge of the first ──
    const from = (await box(w, last).locator('[data-worktree-branch]').boundingBox())!;
    await w.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await w.mouse.down();
    // the first short move is what starts the drag
    await w.mouse.move(from.x + from.width / 2 + 4, from.y + from.height / 2 - 8, { steps: 4 });
    const to = (await box(w, top).boundingBox())!;
    const at = { x: to.x + to.width / 2, y: to.y + Math.min(6, to.height / 4) };
    await w.mouse.move(at.x, at.y, { steps: 12 });
    // a browser repeats dragover while the pointer rests; Playwright sends one per move
    await w.mouse.move(at.x + 1, at.y);
    await expect(box(w, top).locator('[data-worktree-drop-line="before"]')).toHaveCount(1);
    await w.mouse.up();
    await expect.poll(() => order(w)).toEqual([last, top, middle]);
    await expect(w.locator('[data-worktree-drop-line]')).toHaveCount(0);
    // a drag, not a click: nothing folded on the way
    await expect(box(w, last)).not.toHaveAttribute('data-collapsed', 'true');

    // ── 2. BY THE MENU: the first section's Move up is dimmed; Move down moves it ──
    const menu = w.getByTestId('project-menu');
    await box(w, last).locator('[data-worktree-menu]').click();
    await expect(menu.getByRole('menuitem', { name: 'Move worktree up' })).toHaveAttribute('aria-disabled', 'true');
    await menu.getByRole('menuitem', { name: 'Move worktree down' }).click();
    await expect.poll(() => order(w)).toEqual([top, last, middle]);
    // the keyboard stays with the section that moved
    await expect(box(w, last).locator('[data-worktree-menu]')).toBeFocused();
    await box(w, middle).locator('[data-worktree-menu]').click();
    await expect(menu.getByRole('menuitem', { name: 'Move worktree down' })).toHaveAttribute('aria-disabled', 'true');
    await menu.getByRole('menuitem', { name: 'Move worktree up' }).click();
    await expect.poll(() => order(w)).toEqual([top, middle, last]);
    await box(w, top).locator('[data-worktree-menu]').click();
    await menu.getByRole('menuitem', { name: 'Move worktree down' }).click();
    await expect.poll(() => order(w)).toEqual([middle, top, last]);

    // ── 3. survives a relaunch ──
    await expectSaved(
      first.home,
      (ws) => (ws.projects ?? [])[0]?.worktreeOrder?.length === 3,
      'the worktree sections in their new order'
    );
    await first.close();
    a = await launchApp({ home: first.home });
    const w2 = a.window;
    await expect(card(w2).locator('[data-project-worktree]')).toHaveCount(3, { timeout: 25_000 });
    await expect.poll(() => order(w2)).toEqual([middle, top, last]);
  });

  // ── issue 1868: an orchestrator's workers' sections sit under its section ──
  // The orchestrator's worktree is named to sort LAST, as in the run Dan
  // watched. The fake CLI has no bus, so start_session is played through its
  // production handler (start-session.spec.ts's seam). Where each worktree
  // starts in git's order is not assumed; what is checked is the relation.
  test('an orchestrator’s three workers sit under its section, move with it, and become ordinary when it closes', async () => {
    test.setTimeout(240_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'sbw-repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    const boss = path.join(base, 'sbw-zboss');
    git(repo, 'worktree', 'add', '-q', '-b', 'u/zboss', boss);
    git(repo, 'worktree', 'add', '-q', '-b', 'u/plain', path.join(base, 'sbw-plain'));
    const workers = ['a1', 'a2', 'a3'];
    for (const n of workers) git(repo, 'worktree', 'add', '-q', '-b', `u/${n}`, path.join(base, `sbw-${n}`));

    a = await launchApp({
      seedFolder: boss,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' },
    });
    const w = a.window;
    await expect(row(w, 'sbw-zboss')).toBeVisible({ timeout: 25_000 });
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
    await expect(open).toBeHidden();

    const card = w.locator('nav [data-project-card]');
    // the branch exactly: the strip reads "branch · folder", and "main" alone
    // must never match a box whose folder or branch merely contains it
    const box = (branch: string): Locator =>
      card.locator('[data-project-worktree]').filter({
        has: w.locator('[data-worktree-branch]', { hasText: new RegExp(`^${branch}( · |$)`) }),
      });
    const order = async (): Promise<string[]> =>
      (await card.locator('[data-worktree-branch]').allTextContents()).map((s) => s.replace(/ · .*$/, '').trim());
    await expect(card.locator('[data-project-worktree]')).toHaveCount(6, { timeout: 15_000 });
    // Deliberately short and CI-narrow, so this machine sees what the CI
    // runners see. The window's own minimum may clamp it upward; that is fine.
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1008, 560);
    });
    // nobody started anything yet: nothing hangs under anything
    await expect(card.locator('[data-worktree-under]')).toHaveCount(0);
    const gitOrder = await order();
    expect(gitOrder[0]).toBe('main');

    // ── the orchestrator starts three workers, one per worktree ──
    const bossId = await pollAsync(async () => {
      const cards = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{
        title: string;
        liveId?: string;
      }>;
      return cards.find((c) => c.title === 'sbw-zboss')?.liveId ?? null;
    }, 'no live session for the orchestrator');
    for (const n of workers) {
      const asked = await a.app.evaluate(
        (_e, [caller, input]) =>
          (
            globalThis as unknown as {
              __switchboardStartAsBefore: (c: string, i: Record<string, unknown>) => Promise<{ ok: boolean; reason?: string }>;
            }
          ).__switchboardStartAsBefore(caller, input),
        [bossId, { folder: path.join(base, `sbw-${n}`), prompt: `do ${n}`, name: `T-${n}` }] as const
      );
      expect(asked.ok, asked.reason).toBe(true);
      // issue 1893: a worker's box arrives folded, two lines, its name on top
      await expect(box(`u/${n}`).locator('[data-worktree-session-name]')).toHaveText(`T-${n}`, { timeout: 30_000 });
      await expect(box(`u/${n}`)).toHaveAttribute('data-collapsed', 'true');
      await expect(row(box(`u/${n}`), `T-${n}`)).toBeHidden();
    }
    // the name has line 1 to itself; the branch is on line 2
    const titleLine = box('u/a1').locator('[data-worktree-title-line]');
    await expect(titleLine.locator('[data-worktree-branch]')).toHaveCount(0);
    await expect(box('u/a1').locator('[data-worktree-detail-line] [data-worktree-branch]')).toHaveCount(1);

    // the three sit directly under the orchestrator's section, its own, the
    // last ending the line. Among themselves they keep git's order, which is
    // not by name on every file system, so that is read, not assumed.
    const workerBranches = workers.map((n) => `u/${n}`);
    const after = async (branch: string): Promise<string[]> => {
      const now = await order();
      const i = now.indexOf(branch);
      return now.slice(i + 1, i + 4);
    };
    const underBoss = async (): Promise<void> => {
      await expect.poll(async () => [...(await after('u/zboss'))].sort()).toEqual(workerBranches);
      for (const b of workerBranches) await expect(box(b)).toHaveAttribute('data-worktree-under', /sbw-zboss$/);
      const last = (await after('u/zboss'))[2];
      await expect(box(last)).toHaveAttribute('data-worktree-under-end', 'true');
      await expect(card.locator('[data-worktree-under-end]')).toHaveCount(1);
      await expect(box('u/zboss')).not.toHaveAttribute('data-worktree-under');
    };
    await underBoss();
    // indented: the worker boxes start to the right of the orchestrator's
    const bossX = (await box('u/zboss').boundingBox())!.x;
    expect((await box('u/a1').boundingBox())!.x).toBeGreaterThan(bossX + 6);
    // the main folder and the plain worktree are untouched, in git's order
    expect((await order()).filter((b) => b === 'main' || b === 'u/plain')).toEqual(
      gitOrder.filter((b) => b === 'main' || b === 'u/plain')
    );

    // ── BY THE MENU: Move worktree up until the top; the workers come along every step ──
    const menu = w.getByTestId('project-menu');
    for (let step = 0; step < 3; step++) {
      await box('u/zboss').locator('[data-worktree-menu]').click();
      const up = menu.getByRole('menuitem', { name: 'Move worktree up' });
      if ((await up.getAttribute('aria-disabled')) === 'true') {
        await w.keyboard.press('Escape');
        break;
      }
      const before = (await order()).indexOf('u/zboss');
      await up.click();
      await expect.poll(async () => (await order()).indexOf('u/zboss')).toBeLessThan(before);
      await underBoss();
    }
    await expect.poll(async () => (await order())[0]).toBe('u/zboss');
    // a worker's section has no move items of its own
    await box('u/a2').locator('[data-worktree-menu]').click();
    await expect(menu.getByRole('menuitem', { name: 'Move worktree up' })).toHaveCount(0);
    await w.keyboard.press('Escape');

    // ── BY A DRAG: the orchestrator's header onto the lower half of the next
    // section below its workers ──
    // The pointer needs the orchestrator's strip and the drop spot on screen
    // at once. Open, four tall boxes lie between them, which a short window
    // (Linux CI's, Windows CI's 1008-wide one, the 560 set above) cannot show
    // together: the drop spot fell below the list and nothing was under the
    // pointer. So the orchestrator's and the workers' boxes are folded first.
    // A fold moves nothing (each box folds on its own, the starter's fold
    // hides none of its workers), and they are opened again after the drop.
    const fold = async (branches: string[], folded: boolean): Promise<void> => {
      for (const b of branches) {
        if (((await box(b).getAttribute('data-collapsed')) === 'true') !== folded) {
          await box(b).locator('[data-worktree-toggle]').click();
        }
        if (folded) await expect(box(b)).toHaveAttribute('data-collapsed', 'true');
        else await expect(box(b)).not.toHaveAttribute('data-collapsed', 'true');
      }
    };
    const workersNow = await after('u/zboss');
    // the workers' boxes start folded (issue 1893); open one, so folding the
    // starter can be seen to leave it alone
    await fold(['u/a1'], false);
    await fold(['u/zboss'], true);
    // folding the starter folds only the starter
    await expect(box('u/a1')).not.toHaveAttribute('data-collapsed', 'true');
    for (const b of ['u/a2', 'u/a3']) await expect(box(b)).toHaveAttribute('data-collapsed', 'true');
    await fold(workerBranches, true);
    const [nextOne, lastOne] = (await order()).slice(4);
    await box(nextOne).scrollIntoViewIfNeeded();
    const from = (await box('u/zboss').locator('[data-worktree-branch]').boundingBox())!;
    const grab = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
    const to = (await box(nextOne).boundingBox())!;
    const at = { x: to.x + to.width / 2, y: to.y + to.height * 0.75 };
    // the pointer is really over those two boxes, not past the list's edge
    const boxAt = (p: { x: number; y: number }): Promise<string | null> =>
      w.evaluate(
        ([x, y]) =>
          document
            .elementFromPoint(x, y)
            ?.closest('[data-project-worktree]')
            ?.querySelector('[data-worktree-branch]')
            ?.textContent?.replace(/ · .*$/, '')
            .trim() ?? null,
        [p.x, p.y] as const
      );
    expect(await boxAt(grab), JSON.stringify({ grab, size: w.viewportSize() })).toBe('u/zboss');
    expect(await boxAt(at), JSON.stringify({ at, size: w.viewportSize() })).toBe(nextOne);
    await w.mouse.move(grab.x, grab.y);
    await w.mouse.down();
    try {
      await w.mouse.move(grab.x + 4, grab.y + 8, { steps: 4 });
      await w.mouse.move(at.x, at.y, { steps: 12 });
      // a browser repeats dragover while the pointer rests; Playwright sends one per move
      await w.mouse.move(at.x + 1, at.y);
      await expect(box(nextOne).locator('[data-worktree-drop-line="after"]')).toHaveCount(1);
    } finally {
      // never leave the button down for whatever runs next
      await w.mouse.up();
    }
    await expect.poll(() => order()).toEqual([nextOne, 'u/zboss', ...workersNow, lastOne]);
    await underBoss();
    await fold(['u/zboss', ...workerBranches], false);

    // ── the orchestrator's card closes: its workers' sections are ordinary again ──
    await row(box('u/zboss'), 'sbw-zboss').locator('.rail-x').click();
    const dlg = w.getByTestId('close-session-dialog');
    await expect(dlg).toBeVisible();
    await dlg.locator('[data-close-session-confirm]').click();
    await expect(dlg).toBeHidden();
    await expect(row(w, 'sbw-zboss')).toHaveCount(0, { timeout: 15_000 });
    await expect(card.locator('[data-worktree-under]')).toHaveCount(0);
    await expect(card.locator('[data-worktree-placed]')).toHaveCount(0);
    // they join the END of the saved order, in git's order; the
    // orchestrator's emptied worktree keeps the place it had
    await expect.poll(async () => (await order()).slice(0, 3)).toEqual([nextOne, 'u/zboss', lastOne]);
    expect((await order()).slice(3).sort()).toEqual(workerBranches);
    for (const n of workers) await expect(row(box(`u/${n}`), `T-${n}`)).toBeVisible();
    // and now they are the user's to move
    await box('u/a1').locator('[data-worktree-menu]').click();
    await expect(menu.getByRole('menuitem', { name: 'Move worktree up' })).toHaveAttribute('aria-disabled', 'false');
    await w.keyboard.press('Escape');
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
    // no remote, so `gh` is never asked: no pull-request label (issue 1667)
    await expect(wt.locator('[data-worktree-pr]')).toHaveCount(0);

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

  // ── issue 1815: a worktree a session removes or adds, with the window focused ──
  // The card used to re-read its worktrees only at launch, on window focus and
  // for a session in a folder it did not know, so a `git worktree remove` run
  // by a session left the section up until you clicked away and back. The git
  // commands here run outside the app (nothing gives the window a focus event)
  // and the session then ends a turn, which is the moment the card looks again.
  test('a worktree removed, then one added, while the window keeps focus: the card follows when a session in the repo ends a turn', async () => {
    test.setTimeout(150_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'turn-repo');
    const linked = path.join(base, 'turn-wt');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'turn/one', linked);

    a = await launchApp({ seedFolder: repo });
    const w = a.window;
    await expect(row(w, 'turn-repo')).toBeVisible({ timeout: 25_000 });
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

    const sections = w.locator('[data-project-card] [data-project-worktree]');
    await expect(sections).toHaveCount(2, { timeout: 15_000 });
    const prompt = streamPrompter(a);

    // removed behind the app's back: a turn ending in the repo drops the section
    git(repo, 'worktree', 'remove', linked);
    // nothing has told the card yet: it is the turn below that does
    await w.waitForTimeout(1_000);
    await expect(sections).toHaveCount(2);
    await prompt('turn-repo', 'after the remove');
    await expect(sections).toHaveCount(1, { timeout: 15_000 });

    // and one added the same way appears
    git(repo, 'worktree', 'add', '-q', '-b', 'turn/two', path.join(base, 'turn-wt-two'));
    await w.waitForTimeout(1_000);
    await expect(sections).toHaveCount(1);
    await prompt('turn-repo', 'after the add');
    await expect(sections).toHaveCount(2, { timeout: 15_000 });
    await expect(sections.locator('[data-worktree-branch]').filter({ hasText: 'turn/two' })).toHaveCount(1);
  });

  // ── issues 1730 and 1725: a box per worktree, and folding at every level ──
  // A repo with two linked worktrees and the seeded session in the primary
  // checkout, plus one group. Folds one worktree, then all of them from the
  // card's ⋯, then everything from the list's ⋯, and checks the folds come
  // back after a relaunch.
  test('worktree boxes fold one at a time and all at once, and the folds survive a relaunch', async () => {
    test.setTimeout(180_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'fold-repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'fold/one', path.join(base, 'fold-one'));
    git(repo, 'worktree', 'add', '-q', '-b', 'fold/two', path.join(base, 'fold-two'));

    a = await launchApp({ seedFolder: repo });
    const first = a;
    const w = first.window;
    await expect(row(w, 'fold-repo')).toBeVisible({ timeout: 25_000 });
    await first.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await w.locator('[data-rail-open-project]').click();
    const open = w.getByTestId('open-project-dialog');
    await open.locator('[data-open-project-browse]').click();
    await expect(open.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', {
      timeout: 15_000,
    });
    await open.locator('[data-open-project-ok]').click();
    await w.getByTitle('Create a persistent group').click();

    const card = (page: Page): Locator => page.locator('nav [data-project-card]');
    const box = (page: Page, branch: string): Locator =>
      card(page)
        .locator('[data-project-worktree]')
        .filter({ has: page.locator('[data-worktree-branch]', { hasText: branch }) });
    const groupBody = (page: Page): Locator => page.locator('nav [data-group-kind="group"] [data-rail-body]');
    await expect(card(w).locator('[data-project-worktree]')).toHaveCount(3, { timeout: 15_000 });
    await expect(row(box(w, 'main'), 'fold-repo')).toBeVisible();
    await expect(w.locator('[data-projects-heading]')).toHaveAttribute('data-projects-heading', 'open');
    await expect(groupBody(w)).toBeVisible();

    // ── 1. one worktree folds on its own, by its chevron ──
    await box(w, 'fold/one').locator('[data-worktree-toggle]').click();
    await expect(box(w, 'fold/one').locator('[data-worktree-empty]')).toBeHidden();
    await expect(box(w, 'fold/one').locator('[data-worktree-count]')).toHaveText('no sessions');
    await expect(box(w, 'fold/two').locator('[data-worktree-empty]')).toBeVisible();
    await expect(row(box(w, 'main'), 'fold-repo')).toBeVisible();

    // ── 2. the card's ⋯: every worktree folds, the card stays open ──
    const menu = w.getByTestId('project-menu');
    await card(w).locator('[data-project-menu]').click();
    await menu.getByRole('menuitem', { name: 'Collapse all worktrees' }).click();
    await expect(row(w, 'fold-repo')).toBeHidden();
    // the session and the project's PM; a box with one session leads with its
    // name (issue 1893), which `rail-tree.spec.ts` has
    await expect(box(w, 'main')).toContainText('2 sessions');
    await expect(card(w).locator('[data-worktree-head]')).toHaveCount(3);
    await card(w).locator('[data-project-menu]').click();
    await expect(menu.getByRole('menuitem', { name: 'Collapse all worktrees' })).toHaveAttribute('aria-disabled', 'true');
    await menu.getByRole('menuitem', { name: 'Expand all worktrees' }).click();
    await expect(row(w, 'fold-repo')).toBeVisible();
    await expect(box(w, 'fold/one').locator('[data-worktree-empty]')).toBeVisible();

    // ── 3. the list's ⋯: everything, then nothing ──
    const list = w.getByTestId('rail-list-menu');
    await w.locator('[data-rail-list-menu]').click();
    await list.getByRole('menuitem', { name: 'Collapse everything' }).click();
    await expect(w.locator('[data-projects-heading]')).toHaveAttribute('data-projects-heading', 'folded');
    await expect(card(w).locator('[data-project-worktree]').first()).toBeHidden();
    await expect(groupBody(w)).toBeHidden();
    // issue 1982: folded, the header says what its session is doing, in the
    // folded group header's words (which state depends on where the fixture's
    // session is, so the word is read, not assumed)
    const rollup = card(w).locator('[data-project-header] [data-folded-rollup="project"]');
    await expect(rollup).toBeVisible();
    await expect(rollup).toHaveText(/^(1 working|1 waiting|calm)$/);
    // opened by hand, the card shows its sections still folded
    await card(w).locator('[data-project-toggle]').click();
    // ...and leaves what its sessions are doing to the rows (issue 1982)
    await expect(rollup).toHaveCount(0);
    await expect(card(w).locator('[data-worktree-head]')).toHaveCount(3);
    await expect(row(w, 'fold-repo')).toBeHidden();
    await w.locator('[data-rail-list-menu]').click();
    await list.getByRole('menuitem', { name: 'Expand everything' }).click();
    await expect(row(w, 'fold-repo')).toBeVisible();
    await expect(groupBody(w)).toBeVisible();

    // ── 4. "Collapse all groups" folds the group and leaves the project open ──
    await w.locator('[data-rail-list-menu]').click();
    await list.getByRole('menuitem', { name: 'Collapse all groups' }).click();
    await expect(groupBody(w)).toBeHidden();
    await expect(row(w, 'fold-repo')).toBeVisible();
    await box(w, 'fold/two').locator('[data-worktree-toggle]').click();

    // ── 5. the folds survive a relaunch ──
    await expectSaved(
      first.home,
      (ws) => {
        const folds = (uiValue(ws, 'railCollapsed') as string[] | undefined) ?? [];
        return folds.some((k) => k.startsWith('worktree:') && k.endsWith('/fold-two')) && folds.length === 2;
      },
      'the group and the fold/two worktree folded'
    );
    await first.close();
    a = await launchApp({ home: first.home });
    const w2 = a.window;
    await expect(card(w2)).toBeVisible({ timeout: 25_000 });
    await expect(box(w2, 'fold/two').locator('[data-worktree-count]')).toBeVisible({ timeout: 15_000 });
    await expect(box(w2, 'fold/one').locator('[data-worktree-empty]')).toBeVisible();
    await expect(groupBody(w2)).toBeHidden();
  });

  // ── issue 1728: closing the last session in a worktree offers to remove it ──
  // A temp repo with one linked worktree whose branch has a commit main has
  // not. Opened as a project, with the session seeded IN the worktree.
  const closeRepo = async (
    name: string
  ): Promise<{ repo: string; linked: string; w: Page; wt: Locator; branch: string }> => {
    const base = tempProjectFolder();
    const repo = path.join(base, `${name}-repo`);
    const linked = path.join(base, `${name}-wt`);
    const branch = `feat/${name}`;
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', branch, linked);
    fs.writeFileSync(path.join(linked, 'new.txt'), 'one\n');
    git(linked, 'add', '.');
    git(linked, 'commit', '-q', '-m', 'not on main');

    // the naming step on, so the sessions this test starts have names to find them by
    a = await launchApp({ seedFolder: linked, env: { SWITCHBOARD_NO_NAME_PROMPT: '' } });
    const w = a.window;
    await expect(row(w, `${name}-wt`)).toBeVisible({ timeout: 25_000 });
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
    const wt = w
      .locator('[data-project-card] [data-project-worktree]')
      .filter({ has: w.locator('[data-worktree-branch]', { hasText: branch }) });
    await expect(row(wt, `${name}-wt`)).toBeVisible({ timeout: 15_000 });
    return { repo, linked, w, wt, branch };
  };

  /** the worktree's ⊕: a session in ITS folder, named */
  const newSessionIn = async (w: Page, wt: Locator, title: string): Promise<void> => {
    const before = await wt.locator('.rail-row').count();
    await wt.locator('[data-worktree-new-session]').click();
    const name = w.getByTestId('name-session-dialog');
    await expect(name).toBeVisible({ timeout: 15_000 });
    await name.locator('[data-name-session-input]').fill(title);
    await name.locator('[data-name-session-ok]').click();
    await expect(wt.locator('.rail-row')).toHaveCount(before + 1, { timeout: 25_000 });
    await expect(row(wt, title)).toBeVisible();
  };

  test('closing the last session in a worktree: a second session gets the plain confirm; Cancel, untick and dirty leave the worktree; tick removes it', async () => {
    test.setTimeout(240_000);
    const { repo, linked, w, wt, branch } = await closeRepo('cls');
    const dlg = w.getByTestId('close-session-dialog');
    const box = dlg.locator('[data-close-remove-worktree]');

    // ── 1. another session still in the worktree: today's plain confirm, no offer ──
    await newSessionIn(w, wt, 'second');
    const asked: string[] = [];
    w.once('dialog', (d) => {
      asked.push(d.message());
      void d.accept();
    });
    await row(wt, 'second').locator('.rail-x').click();
    await expect(wt.locator('.rail-row')).toHaveCount(1, { timeout: 15_000 });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('This ends the session and removes the card.');
    await expect(dlg).toHaveCount(0);

    // ── 2. the last one, from the Sessions list: the offer; Cancel does nothing ──
    await row(wt, 'cls-wt').locator('.rail-x').click();
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText(`Also remove the worktree cls-wt (branch ${branch})`);
    await expect(dlg.locator('[data-close-remove-unmerged]')).toContainText('1 commit', { timeout: 15_000 });
    await expect(dlg.locator('[data-close-remove-branch]')).toHaveAttribute('data-close-remove-branch', 'kept');
    await expect(box).toBeEnabled();
    await expect(box).not.toBeChecked();
    await dlg.locator('[data-close-session-cancel]').click();
    await expect(dlg).toBeHidden();
    await expect(row(wt, 'cls-wt')).toBeVisible();

    // ── 3. unticked, Close: the session goes, the worktree stays ──
    await row(wt, 'cls-wt').locator('.rail-x').click();
    await expect(box).toBeEnabled({ timeout: 15_000 });
    await dlg.locator('[data-close-session-confirm]').click();
    await expect(dlg).toBeHidden();
    await expect(wt.locator('.rail-row')).toHaveCount(0, { timeout: 15_000 });
    await expect(wt.locator('[data-worktree-empty]')).toBeVisible();
    expect(fs.existsSync(linked)).toBe(true);

    // the project shows nothing now, so its PM's card comes, and stays beside the next one (issue 2254)
    const tab = (title: string): Locator => w.locator('.dv-tab').filter({ hasText: title });
    await expect(tab('PM: cls-repo')).toBeVisible({ timeout: 15_000 });

    // ── 4. uncommitted changes: the box is disabled with the reason; closing still works ──
    await newSessionIn(w, wt, 'third');
    fs.writeFileSync(path.join(linked, 'scratch.txt'), 'not committed\n');
    await tab('third').getByTitle('Close (ends the session)').click();
    await expect(dlg).toBeVisible();
    await expect(dlg.locator('[data-close-remove-reason]')).toContainText('scratch.txt', { timeout: 15_000 });
    await expect(box).toBeDisabled();
    await dlg.locator('[data-close-session-cancel]').click();
    await expect(dlg).toBeHidden();
    fs.unlinkSync(path.join(linked, 'scratch.txt'));

    // ── 5. the tab's ✕, ticked: the session ends, the folder goes, the branch stays ──
    await tab('third').getByTitle('Close (ends the session)').click();
    await expect(box).toBeEnabled({ timeout: 15_000 });
    await box.check();
    await expect(dlg.locator('[data-close-session-confirm]')).toHaveText('Close and remove');
    await dlg.locator('[data-close-session-confirm]').click();
    await expect(dlg).toBeHidden();
    await expect(wt).toHaveCount(0, { timeout: 30_000 });
    expect(fs.existsSync(linked)).toBe(false);
    expect(execFileSync('git', ['log', '--format=%s', '-1', branch], { cwd: repo, encoding: 'utf8' }).trim()).toBe(
      'not on main'
    );
  });

  test('a popped-out tab asks in ITS window, and a tick there removes the worktree', async () => {
    skipPopoutOnLinux();
    test.setTimeout(180_000);
    const { repo, linked, w, wt, branch } = await closeRepo('pop');
    await w.getByTitle('Pop out into its own window').click();
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(2);
    const popout = a!.app.windows().find((p) => p !== w)!;
    await popout.waitForLoadState('domcontentloaded');
    const close = popout.getByTitle('Close (ends the session)');
    await expect(close).toHaveCount(1, { timeout: 15_000 });

    // asked in the popout, not in the main window; Cancel there does nothing
    await close.click();
    const dlg = popout.getByTestId('close-session-dialog');
    await expect(dlg).toBeVisible({ timeout: 15_000 });
    await expect(w.getByTestId('close-session-dialog')).toHaveCount(0);
    await dlg.locator('[data-close-session-cancel]').click();
    await expect(dlg).toHaveCount(0);
    await expect(row(wt, 'pop-wt')).toBeVisible();

    // ticked: the session ends (and its window with it), the folder goes
    await close.click();
    const box = dlg.locator('[data-close-remove-worktree]');
    await expect(box).toBeEnabled({ timeout: 15_000 });
    await box.check();
    await dlg.locator('[data-close-session-confirm]').click();
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(1);
    await expect(wt).toHaveCount(0, { timeout: 30_000 });
    expect(fs.existsSync(linked)).toBe(false);
    expect(execFileSync('git', ['branch', '--list', branch], { cwd: repo, encoding: 'utf8' }).trim()).toContain(branch);
  });

  // ── issue 1746: Close all / Close others offer to remove the worktrees they empty ──
  // A temp repo with TWO linked worktrees, each on a branch with a commit main
  // has not, opened as a project, with the session seeded in the first.
  const bulkRepo = async (
    name: string
  ): Promise<{
    repo: string;
    wtA: string;
    wtB: string;
    w: Page;
    secA: Locator;
    secB: Locator;
    branchA: string;
    branchB: string;
  }> => {
    const base = tempProjectFolder();
    const repo = path.join(base, `${name}-repo`);
    const wtA = path.join(base, `${name}-a`);
    const wtB = path.join(base, `${name}-b`);
    const branchA = `feat/${name}-a`;
    const branchB = `feat/${name}-b`;
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    for (const [dir, branch] of [
      [wtA, branchA],
      [wtB, branchB],
    ] as const) {
      git(repo, 'worktree', 'add', '-q', '-b', branch, dir);
      fs.writeFileSync(path.join(dir, 'new.txt'), `${branch}\n`);
      git(dir, 'add', '.');
      git(dir, 'commit', '-q', '-m', 'not on main');
    }

    // the naming step on, so the sessions this test starts have names to find them by
    a = await launchApp({ seedFolder: wtA, env: { SWITCHBOARD_NO_NAME_PROMPT: '' } });
    const w = a.window;
    await expect(row(w, `${name}-a`)).toBeVisible({ timeout: 25_000 });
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
    const section = (branch: string): Locator =>
      w
        .locator('[data-project-card] [data-project-worktree]')
        .filter({ has: w.locator('[data-worktree-branch]', { hasText: branch }) });
    const secA = section(branchA);
    const secB = section(branchB);
    await expect(row(secA, `${name}-a`)).toBeVisible({ timeout: 15_000 });
    await expect(secB).toHaveCount(1, { timeout: 15_000 });
    return { repo, wtA, wtB, w, secA, secB, branchA, branchB };
  };

  const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
  const palette = async (w: Page, title: string): Promise<void> => {
    await w.keyboard.press(`${MOD}+Shift+P`);
    await w.getByPlaceholder('Type a command or a session name…').fill(title);
    await w.keyboard.press('Enter');
  };
  const branchExists = (repo: string, branch: string): boolean =>
    execFileSync('git', ['branch', '--list', branch], { cwd: repo, encoding: 'utf8' }).includes(branch);

  test('Close all with two emptied worktrees: Cancel does nothing; the clean ticked one is removed (branch kept), the dirty one is greyed and stays', async () => {
    test.setTimeout(240_000);
    const { repo, wtA, wtB, w, secA, secB, branchA, branchB } = await bulkRepo('ca');
    await newSessionIn(w, secB, 'in-b');
    fs.writeFileSync(path.join(wtB, 'scratch.txt'), 'not committed\n');
    // the native bulk confirm must NOT be asked: the dialog replaces it
    const native: string[] = [];
    w.on('dialog', (d) => {
      native.push(d.message());
      void d.dismiss();
    });
    const dlg = w.getByTestId('bulk-close-dialog');
    const rowA = dlg.locator('[data-bulk-close-worktree="ca-a"]');
    const rowB = dlg.locator('[data-bulk-close-worktree="ca-b"]');
    const boxA = rowA.locator('[data-bulk-close-remove]');
    const boxB = rowB.locator('[data-bulk-close-remove]');

    // ── 1. the list, both unticked; the dirty one greyed with its reason; Cancel ──
    await palette(w, 'Close all sessions (keeps pinned ones)');
    await expect(dlg).toBeVisible({ timeout: 15_000 });
    await expect(dlg.locator('[data-bulk-close-question]')).toContainText('Close 2 sessions?');
    await expect(dlg.locator('[data-bulk-close-worktree]')).toHaveCount(2);
    await expect(rowA).toContainText(`Also remove the worktree ca-a (branch ${branchA})`);
    await expect(boxA).toBeEnabled({ timeout: 15_000 });
    await expect(boxA).not.toBeChecked();
    await expect(rowA.locator('[data-bulk-close-unmerged]')).toContainText('1 commit');
    await expect(rowA.locator('[data-bulk-close-branch]')).toContainText(`The branch ${branchA} is kept.`);
    await expect(rowB.locator('[data-bulk-close-reason]')).toContainText('scratch.txt', { timeout: 15_000 });
    await expect(boxB).toBeDisabled();
    await expect(boxB).not.toBeChecked();
    await dlg.locator('[data-bulk-close-cancel]').click();
    await expect(dlg).toBeHidden();
    await expect(row(secA, 'ca-a')).toBeVisible();
    await expect(row(secB, 'in-b')).toBeVisible();

    // ── 2. tick the clean one, Close: every session goes, only the ticked worktree with them ──
    await palette(w, 'Close all sessions (keeps pinned ones)');
    await expect(boxA).toBeEnabled({ timeout: 15_000 });
    await boxA.check();
    await expect(dlg.locator('[data-bulk-close-confirm]')).toHaveText('Close and remove 1 worktree');
    await dlg.locator('[data-bulk-close-confirm]').click();
    await expect(dlg).toBeHidden();
    await expect(secA).toHaveCount(0, { timeout: 30_000 });
    await expect(secB.locator('.rail-row')).toHaveCount(0, { timeout: 15_000 });
    await expect(secB.locator('[data-worktree-empty]')).toBeVisible();
    expect(fs.existsSync(wtA)).toBe(false);
    expect(fs.existsSync(wtB)).toBe(true);
    expect(fs.existsSync(path.join(wtB, 'scratch.txt'))).toBe(true);
    expect(branchExists(repo, branchA)).toBe(true);
    expect(branchExists(repo, branchB)).toBe(true);
    expect(native).toEqual([]);
  });

  test('Close others: the kept tab’s worktree is never offered, the other emptied one is', async () => {
    test.setTimeout(240_000);
    const { wtA, wtB, w, secA, secB } = await bulkRepo('co');
    await newSessionIn(w, secA, 'a-two');
    await newSessionIn(w, secB, 'in-b');
    const tabs = w.locator('.dv-tab .identity-tab');
    await expect(tabs).toHaveCount(3, { timeout: 15_000 });
    const native: string[] = [];
    w.on('dialog', (d) => {
      native.push(d.message());
      void d.dismiss();
    });

    await tabs.filter({ hasText: 'co-a' }).click({ button: 'right' });
    await w
      .getByTestId('tab-menu')
      .getByRole('menuitem', { name: 'Close other tabs in this group', exact: true })
      .click();
    const dlg = w.getByTestId('bulk-close-dialog');
    await expect(dlg).toBeVisible({ timeout: 15_000 });
    await expect(dlg.locator('[data-bulk-close-question]')).toContainText('Close the 2 other tabs in this group?');
    // co-a keeps its worktree alive: only co-b is listed
    await expect(dlg.locator('[data-bulk-close-worktree]')).toHaveCount(1);
    await expect(dlg.locator('[data-bulk-close-worktree="co-b"]')).toBeVisible();
    await expect(dlg.locator('[data-bulk-close-remove]')).toBeEnabled({ timeout: 15_000 });

    // nothing ticked: exactly the old Close others
    await dlg.locator('[data-bulk-close-confirm]').click();
    await expect(dlg).toBeHidden();
    await expect(secA.locator('.rail-row')).toHaveCount(1, { timeout: 15_000 });
    await expect(row(secA, 'co-a')).toBeVisible();
    await expect(secB.locator('.rail-row')).toHaveCount(0, { timeout: 15_000 });
    await expect(tabs).toHaveCount(1);
    expect(fs.existsSync(wtA)).toBe(true);
    expect(fs.existsSync(wtB)).toBe(true);
    expect(native).toEqual([]);
  });

  test('Close others in a popped-out window asks there, and a tick removes the emptied worktree', async () => {
    skipPopoutOnLinux();
    test.setTimeout(240_000);
    const { repo, wtA, wtB, w, secB, branchB } = await bulkRepo('pc');
    await w.getByTitle('Pop out into its own window').click();
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(2);
    const popout = a!.app.windows().find((p) => p !== w)!;
    await popout.waitForLoadState('domcontentloaded');
    const tabs = popout.locator('.dv-tab .identity-tab');
    await expect(tabs).toHaveCount(1, { timeout: 15_000 });

    // a second session, born in the popout, in the other worktree
    await a!.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, wtB);
    await popout.getByTestId('card-new-session').click();
    const named = popout.getByTestId('name-session-dialog');
    await expect(named).toBeVisible({ timeout: 15_000 });
    await named.locator('[data-name-session-input]').fill('in-b');
    await named.locator('[data-name-session-ok]').click();
    await expect(tabs).toHaveCount(2, { timeout: 25_000 });
    await expect(row(secB, 'in-b')).toBeVisible({ timeout: 25_000 });

    await tabs.filter({ hasText: 'pc-a' }).click({ button: 'right' });
    await popout
      .getByTestId('tab-menu')
      .getByRole('menuitem', { name: 'Close other tabs in this group', exact: true })
      .click();
    const dlg = popout.getByTestId('bulk-close-dialog');
    await expect(dlg).toBeVisible({ timeout: 15_000 });
    await expect(w.getByTestId('bulk-close-dialog')).toHaveCount(0);
    await expect(dlg.locator('[data-bulk-close-worktree]')).toHaveCount(1);
    const box = dlg.locator('[data-bulk-close-worktree="pc-b"] [data-bulk-close-remove]');
    await expect(box).toBeEnabled({ timeout: 15_000 });
    await box.check();
    await dlg.locator('[data-bulk-close-confirm]').click();
    await expect(dlg).toHaveCount(0);
    await expect(tabs).toHaveCount(1, { timeout: 15_000 });
    await expect(secB).toHaveCount(0, { timeout: 30_000 });
    expect(fs.existsSync(wtB)).toBe(false);
    expect(fs.existsSync(wtA)).toBe(true);
    expect(branchExists(repo, branchB)).toBe(true);
    // done with the popout: close it the way the popout specs do
    await popout.evaluate(() => window.close());
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(1);
  });

  // ── issue 1667: each worktree's pull request, one quiet label per row ──
  // `gh` is the e2e stand-in (`SWITCHBOARD_FAKE_GH_PRS`, unpackaged only): it
  // answers `gh pr list` from a file, so this runs the same with or without a
  // signed-in `gh` on the machine and never reaches GitHub. The remote is a
  // bare repo on disk. The row is narrow: the label must not push the ⊕ and ⋯
  // buttons out, at whatever size the window really got.
  test('each worktree row says its pull request quietly, marks unpushed commits, and a click opens the PR', async () => {
    test.setTimeout(150_000);
    const base = tempProjectFolder();
    const remote = path.join(base, 'pr-remote.git');
    const repo = path.join(base, 'pr-repo');
    const longBranch = 'feat/a-rather-long-branch-name-for-a-narrow-row';
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(base, 'init', '-q', '--bare', '-b', 'main', remote);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    git(repo, 'remote', 'add', 'origin', remote);
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    const wtOpen = path.join(base, 'pr-wt-open');
    git(repo, 'worktree', 'add', '-q', '-b', longBranch, wtOpen);
    git(wtOpen, 'push', '-q', '-u', 'origin', longBranch);
    fs.writeFileSync(path.join(wtOpen, 'later.txt'), 'not pushed\n');
    git(wtOpen, 'add', '.');
    git(wtOpen, 'commit', '-q', '-m', 'not pushed yet');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/merged', path.join(base, 'pr-wt-merged'));
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/none', path.join(base, 'pr-wt-none'));
    // a merged PR counts only when its head IS the branch tip (a reused name otherwise)
    const mergedTip = execFileSync('git', ['rev-parse', 'feat/merged'], { cwd: repo, encoding: 'utf8' }).trim();
    const prs = path.join(base, 'fake-gh-prs.json');
    fs.writeFileSync(
      prs,
      JSON.stringify([
        { number: 41, url: 'https://github.com/o/r/pull/41', state: 'OPEN', isDraft: false, headRefName: longBranch, isCrossRepository: false },
        { number: 40, url: 'https://github.com/o/r/pull/40', state: 'MERGED', isDraft: false, headRefName: 'feat/merged', headRefOid: mergedTip, isCrossRepository: false },
      ])
    );

    a = await launchApp({ seedFolder: repo, env: { SWITCHBOARD_FAKE_GH_PRS: prs } });
    const w = a.window;
    await expect(row(w, 'pr-repo')).toBeVisible({ timeout: 25_000 });
    // the label's click goes to main's external-link path: record it, open nothing
    await a.app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __opened: string[] };
      g.__opened = [];
      Object.defineProperty(shell, 'openExternal', {
        configurable: true,
        value: (url: string): Promise<void> => {
          g.__opened.push(url);
          return Promise.resolve();
        },
      });
    });
    // CI-narrow, so this machine sees what the runners see; the window's own
    // minimum or the screen may clamp it, and the checks below read what it got
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1008, 700);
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

    const card = w.locator('[data-project-card]');
    await expect(card.locator('[data-project-worktree]')).toHaveCount(4, { timeout: 15_000 });
    const box = (branch: string): Locator =>
      card.locator('[data-project-worktree]').filter({
        has: w.locator('[data-worktree-branch]', { hasText: new RegExp(`^${branch}( · |$)`) }),
      });
    const openBox = box(longBranch);
    await expect(openBox.locator('[data-worktree-pr]')).toHaveText(/^PR open/, { timeout: 20_000 });
    await expect(openBox.locator('[data-worktree-pr-unpushed]')).toHaveCount(1, { timeout: 15_000 });
    await expect(box('feat/merged').locator('[data-worktree-pr]')).toHaveText('PR merged');
    await expect(box('feat/none').locator('[data-worktree-pr]')).toHaveText('no PR');
    // the branch PRs go into gets none
    await expect(box('main').locator('[data-worktree-pr]')).toHaveCount(0);

    // ── the narrow row: the label sits before ⊕ and ⋯, which stay inside the card ──
    const width = await w.evaluate(() => window.innerWidth);
    test.info().annotations.push({ type: 'window width', description: String(width) });
    const rect = async (l: Locator): Promise<{ x: number; right: number; y: number; bottom: number }> => {
      const b = await l.boundingBox();
      expect(b, `no box at window width ${width}`).not.toBeNull();
      return { x: b!.x, right: b!.x + b!.width, y: b!.y, bottom: b!.y + b!.height };
    };
    const cardBox = await rect(card);
    for (const branch of [longBranch, 'feat/merged', 'feat/none']) {
      const head = box(branch).locator('[data-worktree-head]');
      const label = await rect(head.locator('[data-worktree-pr]'));
      const plus = await rect(head.locator('[data-worktree-new-session]'));
      const more = await rect(head.locator('[data-worktree-menu]'));
      const at = `${branch} at window width ${width}`;
      expect(label.right, at).toBeLessThanOrEqual(plus.x + 0.5);
      expect(plus.right, at).toBeLessThanOrEqual(more.x + 0.5);
      expect(more.right, at).toBeLessThanOrEqual(cardBox.right + 0.5);
      // one line: the label did not wrap the row
      expect(Math.abs((label.y + label.bottom) / 2 - (more.y + more.bottom) / 2), at).toBeLessThan(6);
      await expect(head.locator('[data-worktree-menu]')).toBeVisible();
    }

    // ── a click opens the PR, and does not fold the box ──
    await openBox.locator('[data-worktree-pr]').click();
    await expect
      .poll(() => a!.app.evaluate(() => (globalThis as unknown as { __opened?: string[] }).__opened ?? []))
      .toEqual(['https://github.com/o/r/pull/41']);
    await expect(openBox).not.toHaveAttribute('data-collapsed', 'true');
    // "no PR" is not a link
    await expect(box('feat/none').locator('button[data-worktree-pr]')).toHaveCount(0);
  });
});

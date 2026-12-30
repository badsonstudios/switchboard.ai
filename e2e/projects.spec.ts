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
import {
  addSession,
  closeWorktrees,
  makeRepo,
  openProject,
  openWorktrees,
  worksIn,
  worksOn,
  worktreeGone,
  worktreeOn,
} from './fixtures/two-projects';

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

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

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
    // the session at work in it stays a plain session, and nothing says it moves (issue 2257)
    await expect(dlg).not.toContainText(/open session|moves? into/i);
    await dlg.locator('[data-open-project-ok]').click();
    await expect(dlg).toBeHidden();

    // ── 2. The project with its PM, and the seeded session, which is the user's own
    //       in it, after that (issue 2354); its worktrees are in a window of their own ──
    const card = w.locator('[data-project-card]');
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.locator('[data-project-name]')).toHaveText('proj-repo');
    await expect(w.locator('[data-plain-heading]')).toHaveCount(0);
    await expect(card.locator('[data-rail-title]')).toHaveText(['PM: proj-repo', 'proj-repo']);
    await expect(row(w, 'proj-repo')).toHaveCount(1);
    await expect(w.locator('nav [data-worktree]')).toHaveCount(0);
    const list = await openWorktrees(w);
    await expect(list.locator('[data-worktree]')).toHaveCount(2);
    const primary = worktreeOn(list, 'main');
    const other = worktreeOn(list, 'feat/e2e');
    await expect(primary.locator('[data-worktree-primary]')).toHaveText('The main folder');
    await expect(other.locator('[data-worktree-found]')).toHaveCount(1);
    // (the project's PM is in there too, and is not counted)
    await worksIn(primary, 1, 'proj-repo');
    await worksIn(other, 0);

    // ── 3. New session here, on the linked worktree, starts one in ITS folder ──
    await other.locator('[data-worktree-menu]').click();
    await w.getByTestId('worktree-menu').locator('[data-group-menu-item="new-session"]').click();
    await expect(list).toHaveCount(0);
    const name = w.getByTestId('name-session-dialog');
    if (await name.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await name.locator('[data-name-session-input]').fill('in the worktree');
      await name.locator('[data-name-session-ok]').click();
    }
    await worksOn(w, 'feat/e2e', 1);
    await expect(w.locator('nav .rail-row:not([data-pm])')).toHaveCount(2);

    // ── 4. Remove the project: the card goes, the sessions stay ──
    await card.locator('[data-project-menu]').click();
    await w.getByTestId('project-menu').getByRole('menuitem', { name: 'Remove project from the list' }).click();
    await expect(card).toHaveCount(0, { timeout: 10_000 });
    await expect(row(w, 'proj-repo')).toBeVisible();
    await expect(w.locator('nav .rail-row')).toHaveCount(2);
  });

  // ── step 2 (#1506): make a worktree from the project, and the busy-folder prompt ──
  test('project settings, then New worktree… builds a worktree outside the repo and starts its session', async () => {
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

    // ── 2. New worktree… in its menu: the dialog closes at once, the build shows, the session starts ──
    await card.locator('[data-project-menu]').click();
    await w.locator('[data-group-menu-item="new-worktree"]').click();
    const dlg = w.getByTestId('new-worktree-dialog');
    await expect(dlg).toBeVisible();
    await dlg.locator('[data-new-worktree-purpose]').fill('e2e work');
    await expect(dlg.locator('[data-new-worktree-branch]')).toHaveValue('e2e-work');
    await dlg.locator('[data-new-worktree-ok]').click();
    await expect(dlg).toBeHidden();

    // (its row is in the list only once it is built)
    await expect(row(w, 'e2e work')).toBeVisible({ timeout: 60_000 });
    const made = worktreeOn(await openWorktrees(w), 'e2e-work');
    // made by the app: nothing says it was not
    await expect(made.locator('[data-worktree-found]')).toHaveCount(0);
    await worksIn(made, 1, 'e2e work');
    await closeWorktrees(w);
    await expect(row(w, 'e2e work')).toBeVisible();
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

  // ── issue 1868, and one rule for it since issue 2256: what a session started is under it ──
  // Whichever worktree each is in: the sessions are among the plain ones, one
  // step in under their starter, and the worktrees are in git's own order. The
  // fake CLI has no bus, so start_session is played through its production
  // handler (start-session.spec.ts's seam).
  test('a plain session’s three sessions, each in a worktree of its own, sit under it, move with it, and become ordinary when it closes', async () => {
    test.setTimeout(180_000);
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
    const pick = (dir: string): Promise<void> =>
      a!.app.evaluate(({ dialog }, d) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
      }, dir);
    await pick(repo);
    await w.locator('[data-rail-open-project]').click();
    const open = w.getByTestId('open-project-dialog');
    await open.locator('[data-open-project-browse]').click();
    await expect(open.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', {
      timeout: 15_000,
    });
    await open.locator('[data-open-project-ok]').click();
    await expect(open).toBeHidden();
    // a second plain session, to move past
    await pick(path.join(base, 'sbw-plain'));
    await w.getByRole('button', { name: '+ session' }).click();
    await expect(row(w, 'sbw-plain')).toBeVisible({ timeout: 25_000 });

    const card = w.locator('nav [data-project-card]');
    const rows = (): Promise<string[]> =>
      w.locator('nav .rail-row').evaluateAll((els) =>
        els.map((e) => `${e.getAttribute('data-rail-depth') ?? '0'} ${e.querySelector('[data-rail-title]')?.textContent ?? ''}`)
      );
    // both in the project, after its PM: no PM manages them
    const PM = '0 PM: sbw-repo';
    await expect.poll(rows).toEqual([PM, '0 sbw-zboss', '0 sbw-plain']);

    const bossId = await pollAsync(async () => {
      const cards = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{
        title: string;
        liveId?: string;
      }>;
      return cards.find((c) => c.title === 'sbw-zboss')?.liveId ?? null;
    }, 'no live session for the starter');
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
      await expect(row(w, `T-${n}`)).toBeVisible({ timeout: 30_000 });
    }
    const THREE = workers.map((n) => `1 T-${n}`);
    await expect.poll(rows).toEqual([PM, '0 sbw-zboss', ...THREE, '0 sbw-plain']);
    // none of them is the PM's: they are among the user's own in the project
    await expect(card.locator('[data-pm-block] .rail-row')).toHaveCount(1);
    await expect(card.locator('[data-project-own] .rail-row')).toHaveCount(5);
    // indented
    const x = async (title: string): Promise<number> => (await row(w, title).locator('[data-rail-title]').boundingBox())!.x;
    expect(await x('T-a1')).toBeGreaterThan((await x('sbw-plain')) + 6);

    // ── moved down past the other one, and the three come along ──
    await row(w, 'sbw-zboss').click();
    await expect(row(w, 'sbw-zboss')).toHaveAttribute('data-selected', 'true');
    await w.keyboard.press(`${MOD}+Alt+ArrowDown`);
    await expect.poll(rows).toEqual([PM, '0 sbw-plain', '0 sbw-zboss', ...THREE]);

    // ── each worktree says who is in it, in git's own order ──
    const list = await openWorktrees(w);
    for (const n of workers) await worksIn(worktreeOn(list, `u/${n}`), 1, `T-${n}`);
    await worksIn(worktreeOn(list, 'u/zboss'), 1, 'sbw-zboss');
    await expect(list.locator('[data-worktree-branch]').first()).toHaveText('main');
    await closeWorktrees(w);

    // ── the starter closes: what it started is the user's own now ──
    await row(w, 'sbw-zboss').getByRole('button', { name: 'Close session' }).click();
    const dlg = w.getByTestId('close-session-dialog');
    await expect(dlg).toBeVisible();
    await dlg.locator('[data-close-session-confirm]').click();
    await expect(dlg).toBeHidden();
    await expect(row(w, 'sbw-zboss')).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(async () => (await rows()).sort()).toEqual([PM, '0 T-a1', '0 T-a2', '0 T-a3', '0 sbw-plain']);
    await worksOn(w, 'u/zboss', 0);
  });

  // ── step 3 (#1638): where a worktree stands, and removing it safely ──
  test('a worktree shows ↑ahead; Remove worktree… closes its session, keeps the unmerged branch, and the worktree goes', async () => {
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

    const wt = worktreeOn(await openWorktrees(w), 'feat/finish');
    await worksIn(wt, 1, 'fin-wt');
    await expect(row(w, 'fin-wt')).toBeVisible();
    // no remote: compared with local main, one commit ahead, two lines added
    await expect(wt.locator('[data-worktree-ahead-behind]')).toHaveText('↑1 ↓0', { timeout: 15_000 });
    await expect(wt.locator('[data-worktree-lines]')).toHaveText('+2 −0');
    // no remote, so `gh` is never asked: no pull-request label (issue 1667)
    await expect(wt.locator('[data-worktree-pr]')).toHaveCount(0);

    // the menu: no remote, so Merge into main locally rather than a pull request
    await wt.locator('[data-worktree-menu]').click();
    const menu = w.getByTestId('worktree-menu');
    await expect(menu.locator('[data-group-menu-item="merge-local"]')).toBeVisible();
    await expect(menu.locator('[data-group-menu-item="pr"]')).toHaveCount(0);
    // it brings a file that git ignores in the main folder: refused, by name (issue 2364)
    fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), 'new.txt\n');
    fs.writeFileSync(path.join(repo, 'new.txt'), 'mine\n');
    w.once('dialog', (d) => void d.accept());
    await menu.locator('[data-group-menu-item="merge-local"]').click();
    const stopped = w.getByTestId('update-stopped-dialog');
    await expect(stopped.locator('[data-update-words]')).toContainText('already in the main folder', { timeout: 30_000 });
    await expect(stopped.locator('[data-update-files]')).toHaveText('new.txt');
    expect(fs.readFileSync(path.join(repo, 'new.txt'), 'utf8')).toBe('mine\n');
    await stopped.getByRole('button', { name: 'Close' }).click();
    await expect(stopped).toBeHidden();

    // the other way round, "Update from main": the same box, and nothing changed (issue 2399)
    const at = (): string => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: linked, encoding: 'utf8' }).trim();
    const tip = at();
    fs.writeFileSync(path.join(repo, 'local.cfg'), 'from main\n');
    git(repo, 'add', 'local.cfg');
    git(repo, 'commit', '-q', '-m', 'main has a local.cfg');
    fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), 'local.cfg\n');
    fs.writeFileSync(path.join(linked, 'local.cfg'), 'mine\n');
    await wt.locator('[data-worktree-menu]').click();
    await menu.locator('[data-group-menu-item="update"]').click();
    await expect(stopped.locator('[data-update-words]')).toContainText('already in this folder', { timeout: 30_000 });
    await expect(stopped.locator('[data-update-files]')).toHaveText('local.cfg');
    expect(fs.readFileSync(path.join(linked, 'local.cfg'), 'utf8')).toBe('mine\n');
    expect(at()).toBe(tip);
    await stopped.getByRole('button', { name: 'Close' }).click();
    await expect(stopped).toBeHidden();

    await wt.locator('[data-worktree-menu]').click();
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
  test('a worktree removed, then one added, while the window keeps focus: the project follows when a session in the repo ends a turn', async () => {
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

    const has = async (count: number, timeout = 15_000): Promise<void> => {
      await expect((await openWorktrees(w)).locator('[data-worktree]')).toHaveCount(count, { timeout });
      await closeWorktrees(w);
    };
    await has(2);
    const prompt = streamPrompter(a);

    // removed behind the app's back: a turn ending in the repo drops it
    git(repo, 'worktree', 'remove', linked);
    // nothing has told the card yet: it is the turn below that does
    await w.waitForTimeout(1_000);
    await has(2, 1_000);
    await prompt('turn-repo', 'after the remove');
    await has(1);

    // and one added the same way appears
    git(repo, 'worktree', 'add', '-q', '-b', 'turn/two', path.join(base, 'turn-wt-two'));
    await w.waitForTimeout(1_000);
    await has(1, 1_000);
    await prompt('turn-repo', 'after the add');
    await has(2);
    await expect(worktreeOn(await openWorktrees(w), 'turn/two')).toHaveCount(1);
  });

  // ── issue 2376: a turn that ends reads its own project again, and no other ──
  // Every project's figures used to be read after each turn, about five git
  // processes a worktree. Which reads are ASKED FOR is counted where main answers
  // them; how many git run at once is `git-service-gate.test`'s.
  test('a turn that ends in one project does not read the figures of the other', async () => {
    test.setTimeout(150_000);
    const near = makeRepo('near', ['one']);
    const far = makeRepo('far', ['two']);
    a = await launchApp({ seedFolder: near.dirs[0] });
    const w = a.window;
    await expect(row(w, 'one')).toBeVisible({ timeout: 25_000 });
    await addSession(a, far.dirs[0]);
    await openProject(a, near.repo);
    await openProject(a, far.repo);
    const named = await w.evaluate(async () => (await window.switchboard.projects.list()).map((p) => [p.id, p.name]));
    const nameOf = new Map(named as [string, string][]);
    expect([...nameOf.values()].sort()).toEqual(['far', 'near']);

    await a.app.evaluate(({ ipcMain }) => {
      type Handler = (event: unknown, ...args: unknown[]) => unknown;
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
      const real = handlers.get('projects:worktreeStats');
      if (!real) throw new Error('nobody answers projects:worktreeStats');
      const asked: unknown[] = [];
      (globalThis as unknown as { statsAsked: unknown[] }).statsAsked = asked;
      handlers.set('projects:worktreeStats', (event, id, ...rest) => {
        asked.push(id);
        return real(event, id, ...rest);
      });
    });
    const asked = async (): Promise<string[]> =>
      (await a!.app.evaluate(() => (globalThis as unknown as { statsAsked: string[] }).statsAsked)).map((id) => nameOf.get(id) ?? id);
    const forget = (): Promise<unknown> =>
      a!.app.evaluate(() => (globalThis as unknown as { statsAsked: string[] }).statsAsked.splice(0));

    // what opening the projects still had to read is over: nothing for three seconds
    await expect(async () => {
      await forget();
      await w.waitForTimeout(3_000);
      expect(await asked()).toEqual([]);
    }).toPass({ timeout: 45_000 });

    const prompt = streamPrompter(a);
    await prompt('one', 'work in near');
    await expect.poll(asked, { timeout: 25_000 }).toContain('near');
    await w.waitForTimeout(2_000);
    expect(new Set(await asked())).toEqual(new Set(['near']));

    // and the other way round: it is the session that says which
    await forget();
    await prompt('two', 'work in far');
    await expect.poll(asked, { timeout: 25_000 }).toContain('far');
    await w.waitForTimeout(2_000);
    expect(new Set(await asked())).toEqual(new Set(['far']));
  });

  // ── issue 1725: a project folds, and so does the whole list ──
  // The fold in the list is the project's own and nothing else's since issue
  // 2257. A 0.8.167 list also kept which worktrees were open and which groups were
  // folded; those words stay in the file, unread.
  test('a project folds by its line, the list folds and unfolds by its ⋯, and the fold survives a relaunch', async () => {
    test.setTimeout(180_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'fold-repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');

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

    const card = (page: Page): Locator => page.locator('nav [data-project-card]');
    const toggle = (page: Page): Locator => card(page).locator('[data-project-toggle]');
    await expect(toggle(w)).toHaveAttribute('aria-expanded', 'true', { timeout: 15_000 });
    await expect(row(w, 'fold-repo')).toBeVisible();

    // ── the list's ⋯: everything, then nothing. The user's own session in it goes along ──
    const list = w.getByTestId('rail-list-menu');
    await w.locator('[data-rail-list-menu]').click();
    await expect(list.getByRole('menuitem')).toHaveText(['Collapse all projects', 'Collapse everything', 'Expand everything']);
    await list.getByRole('menuitem', { name: 'Collapse everything' }).click();
    await expect(w.locator('[data-projects-heading]')).toHaveAttribute('data-projects-heading', 'folded');
    await expect(toggle(w)).toHaveAttribute('aria-expanded', 'false');
    await expect(row(w, 'fold-repo')).toBeHidden();
    // folded, the project's row says how it stands, as it does open
    await expect(card(w).locator('[data-project-summary]')).toHaveText('idle');
    await w.locator('[data-rail-list-menu]').click();
    await list.getByRole('menuitem', { name: 'Expand everything' }).click();
    await expect(toggle(w)).toHaveAttribute('aria-expanded', 'true');
    await expect(row(w, 'fold-repo')).toBeVisible();

    // ── by its own line, and it is still folded after a relaunch ──
    await toggle(w).click();
    await expect(toggle(w)).toHaveAttribute('aria-expanded', 'false');
    await expectSaved(first.home, (ws) => ((uiValue(ws, 'railCollapsed') as string[] | undefined) ?? []).length > 0, 'the fold');
    await first.close();
    a = await launchApp({ home: first.home });
    await expect(toggle(a.window)).toHaveAttribute('aria-expanded', 'false', { timeout: 25_000 });
  });

  // ── issue 1728: closing the last session in a worktree offers to remove it ──
  // A temp repo with one linked worktree whose branch has a commit main has
  // not. Opened as a project, with the session seeded IN the worktree.
  const closeRepo = async (
    name: string
  ): Promise<{ repo: string; linked: string; w: Page; branch: string }> => {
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
    await worksOn(w, branch, 1, `${name}-wt`);
    await expect(row(w, `${name}-wt`)).toBeVisible();
    return { repo, linked, w, branch };
  };

  /** New session here, on the worktree's own menu: a session in ITS folder, named */
  const newSessionIn = async (w: Page, branch: string, title: string): Promise<void> => {
    const wt = worktreeOn(await openWorktrees(w), branch);
    await expect(wt).toBeVisible();
    const says = wt.locator('[data-worktree-sessions]');
    const before = (await says.count()) ? Number(await says.getAttribute('data-worktree-sessions')) : 0;
    await wt.locator('[data-worktree-menu]').click();
    await w.getByTestId('worktree-menu').locator('[data-group-menu-item="new-session"]').click();
    const name = w.getByTestId('name-session-dialog');
    await expect(name).toBeVisible({ timeout: 15_000 });
    await name.locator('[data-name-session-input]').fill(title);
    await name.locator('[data-name-session-ok]').click();
    await expect(row(w, title)).toBeVisible({ timeout: 25_000 });
    await worksOn(w, branch, before + 1, title);
  };

  test('closing the last session in a worktree: a second session gets the plain confirm; Cancel, untick and dirty leave the worktree; tick removes it', async () => {
    test.setTimeout(240_000);
    const { repo, linked, w, branch } = await closeRepo('cls');
    const dlg = w.getByTestId('close-session-dialog');
    const box = dlg.locator('[data-close-remove-worktree]');

    // ── 1. another session still in the worktree: today's plain confirm, no offer ──
    await newSessionIn(w, branch, 'second');
    const asked: string[] = [];
    w.once('dialog', (d) => {
      asked.push(d.message());
      void d.accept();
    });
    await row(w, 'second').locator('.rail-x').click();
    await worksOn(w, branch, 1);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('This ends the session and removes the card.');
    await expect(dlg).toHaveCount(0);

    // ── 2. the last one, from the Sessions list: the offer; Cancel does nothing ──
    await row(w, 'cls-wt').locator('.rail-x').click();
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText(`Also remove the worktree cls-wt (branch ${branch})`);
    await expect(dlg.locator('[data-close-remove-unmerged]')).toContainText('1 commit', { timeout: 15_000 });
    await expect(dlg.locator('[data-close-remove-branch]')).toHaveAttribute('data-close-remove-branch', 'kept');
    await expect(box).toBeEnabled();
    await expect(box).not.toBeChecked();
    await dlg.locator('[data-close-session-cancel]').click();
    await expect(dlg).toBeHidden();
    await expect(row(w, 'cls-wt')).toBeVisible();

    // ── 3. unticked, Close: the session goes, the worktree stays ──
    await row(w, 'cls-wt').locator('.rail-x').click();
    await expect(box).toBeEnabled({ timeout: 15_000 });
    await dlg.locator('[data-close-session-confirm]').click();
    await expect(dlg).toBeHidden();
    await worksOn(w, branch, 0);
    expect(fs.existsSync(linked)).toBe(true);

    // the project shows nothing now, so its PM's card comes, and stays beside the next one (issue 2254)
    const tab = (title: string): Locator => w.locator('.dv-tab').filter({ hasText: title });
    await expect(tab('PM: cls-repo')).toBeVisible({ timeout: 15_000 });

    // ── 4. uncommitted changes: the box is disabled with the reason; closing still works ──
    await newSessionIn(w, branch, 'third');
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
    await worktreeGone(w, branch);
    expect(fs.existsSync(linked)).toBe(false);
    expect(execFileSync('git', ['log', '--format=%s', '-1', branch], { cwd: repo, encoding: 'utf8' }).trim()).toBe(
      'not on main'
    );
  });

  test('a popped-out tab asks in ITS window, and a tick there removes the worktree', async () => {
    skipPopoutOnLinux();
    test.setTimeout(180_000);
    const { repo, linked, w, branch } = await closeRepo('pop');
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
    await expect(row(w, 'pop-wt')).toBeVisible();

    // ticked: the session ends (and its window with it), the folder goes
    await close.click();
    const box = dlg.locator('[data-close-remove-worktree]');
    await expect(box).toBeEnabled({ timeout: 15_000 });
    await box.check();
    await dlg.locator('[data-close-session-confirm]').click();
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(1);
    await worktreeGone(w, branch);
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
    await worksOn(w, branchA, 1, `${name}-a`);
    await worksOn(w, branchB, 0);
    return { repo, wtA, wtB, w, branchA, branchB };
  };

  const palette = async (w: Page, title: string): Promise<void> => {
    await w.keyboard.press(`${MOD}+Shift+P`);
    await w.getByPlaceholder('Type a command or a session name…').fill(title);
    await w.keyboard.press('Enter');
  };
  const branchExists = (repo: string, branch: string): boolean =>
    execFileSync('git', ['branch', '--list', branch], { cwd: repo, encoding: 'utf8' }).includes(branch);

  test('Close all with two emptied worktrees: Cancel does nothing; the clean ticked one is removed (branch kept), the dirty one is greyed and stays', async () => {
    test.setTimeout(240_000);
    const { repo, wtA, wtB, w, branchA, branchB } = await bulkRepo('ca');
    await newSessionIn(w, branchB, 'in-b');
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
    await expect(row(w, 'ca-a')).toBeVisible();
    await expect(row(w, 'in-b')).toBeVisible();

    // ── 2. tick the clean one, Close: every session goes, only the ticked worktree with them ──
    await palette(w, 'Close all sessions (keeps pinned ones)');
    await expect(boxA).toBeEnabled({ timeout: 15_000 });
    await boxA.check();
    await expect(dlg.locator('[data-bulk-close-confirm]')).toHaveText('Close and remove 1 worktree');
    await dlg.locator('[data-bulk-close-confirm]').click();
    await expect(dlg).toBeHidden();
    await worktreeGone(w, branchA);
    await worksOn(w, branchB, 0);
    expect(fs.existsSync(wtA)).toBe(false);
    expect(fs.existsSync(wtB)).toBe(true);
    expect(fs.existsSync(path.join(wtB, 'scratch.txt'))).toBe(true);
    expect(branchExists(repo, branchA)).toBe(true);
    expect(branchExists(repo, branchB)).toBe(true);
    expect(native).toEqual([]);
  });

  test('Close others: the kept tab’s worktree is never offered, the other emptied one is', async () => {
    test.setTimeout(240_000);
    const { wtA, wtB, w, branchA, branchB } = await bulkRepo('co');
    await newSessionIn(w, branchA, 'a-two');
    await newSessionIn(w, branchB, 'in-b');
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
    await worksOn(w, branchA, 1, 'co-a');
    await expect(row(w, 'co-a')).toBeVisible();
    await worksOn(w, branchB, 0);
    await expect(tabs).toHaveCount(1);
    expect(fs.existsSync(wtA)).toBe(true);
    expect(fs.existsSync(wtB)).toBe(true);
    expect(native).toEqual([]);
  });

  test('Close others in a popped-out window asks there, and a tick removes the emptied worktree', async () => {
    skipPopoutOnLinux();
    test.setTimeout(240_000);
    const { repo, wtA, wtB, w, branchB } = await bulkRepo('pc');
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
    await worksOn(w, branchB, 1, 'in-b');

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
    await worktreeGone(w, branchB);
    expect(fs.existsSync(wtB)).toBe(false);
    expect(fs.existsSync(wtA)).toBe(true);
    expect(branchExists(repo, branchB)).toBe(true);
    // done with the popout: close it the way the popout specs do
    await popout.evaluate(() => window.close());
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(1);
  });

  // ── issue 1667: each worktree's pull request, one quiet label per line ──
  // `gh` is the e2e stand-in (`SWITCHBOARD_FAKE_GH_PRS`, unpackaged only): it
  // answers `gh pr list` from a file, so this runs the same with or without a
  // signed-in `gh` on the machine and never reaches GitHub. The remote is a
  // bare repo on disk. The window is narrow: the label must not push the ⋯ button
  // out, at whatever size the window really got.
  test('each worktree says its pull request quietly, marks unpushed commits, and a click opens the PR', async () => {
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

    const list = await openWorktrees(w);
    await expect(list.locator('[data-worktree]')).toHaveCount(4, { timeout: 15_000 });
    const box = (branch: string): Locator => worktreeOn(list, branch);
    const openBox = box(longBranch);
    await expect(openBox.locator('[data-worktree-pr]')).toHaveText(/^PR open/, { timeout: 20_000 });
    await expect(openBox.locator('[data-worktree-pr-unpushed]')).toHaveCount(1, { timeout: 15_000 });
    await expect(box('feat/merged').locator('[data-worktree-pr]')).toHaveText('PR merged');
    await expect(box('feat/none').locator('[data-worktree-pr]')).toHaveText('no PR');
    // the branch PRs go into gets none
    await expect(box('main').locator('[data-worktree-pr]')).toHaveCount(0);

    // ── the label sits before the ⋯, which stays inside the window ──
    const width = await w.evaluate(() => window.innerWidth);
    test.info().annotations.push({ type: 'window width', description: String(width) });
    const rect = async (l: Locator): Promise<{ x: number; right: number; y: number; bottom: number }> => {
      const b = await l.boundingBox();
      expect(b, `no box at window width ${width}`).not.toBeNull();
      return { x: b!.x, right: b!.x + b!.width, y: b!.y, bottom: b!.y + b!.height };
    };
    const listBox = await rect(list);
    for (const branch of [longBranch, 'feat/merged', 'feat/none']) {
      const label = await rect(box(branch).locator('[data-worktree-pr]'));
      const more = await rect(box(branch).locator('[data-worktree-menu]'));
      const at = `${branch} at window width ${width}`;
      expect(label.right, at).toBeLessThanOrEqual(more.x + 0.5);
      expect(more.right, at).toBeLessThanOrEqual(listBox.right + 0.5);
      // one line: the label did not wrap it
      expect(Math.abs((label.y + label.bottom) / 2 - (more.y + more.bottom) / 2), at).toBeLessThan(6);
      await expect(box(branch).locator('[data-worktree-menu]')).toBeVisible();
    }

    // ── a click opens the PR, and leaves the window open ──
    await openBox.locator('[data-worktree-pr]').click();
    await expect
      .poll(() => a!.app.evaluate(() => (globalThis as unknown as { __opened?: string[] }).__opened ?? []))
      .toEqual(['https://github.com/o/r/pull/41']);
    await expect(list).toBeVisible();
    // "no PR" is not a link
    await expect(box('feat/none').locator('button[data-worktree-pr]')).toHaveCount(0);
  });
});

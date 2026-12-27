// Where an item is worked on (issue 2257), in the real app: its branch and its
// pull request's state on its row of the board, its worktree in its details, and
// every worktree of the project in the window from the project's menu.
//
// Which state is said when is unit tests (`item-worktree.test.ts`,
// `PmBoard.test.tsx`). What only the app can show: git's and GitHub's answers
// reach the board, both layouts fit a card of 400 px, and hiding a worktree, a
// new session in one and the way back all work from their new places.
//
// `gh` is the stand-in (`SWITCHBOARD_FAKE_GH_PRS`): nothing here reaches GitHub.
import { test, expect, type Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, type LaunchedApp, pollAsync, tempProjectFolder } from './fixtures/app';
import { makePm, startJob } from './fixtures/pm-job';
import { closeWorktrees, openPm, openProject, openWorktrees, project, worksIn, worktreeOn } from './fixtures/two-projects';

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};
interface Answer {
  ok: boolean;
  reason?: string;
}

test.describe('where an item is worked on (issue 2257)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  test('branch and pull request on the row, the worktree in the details, all of them in the window, in 400 pixels', async () => {
    test.setTimeout(150_000);
    const base = fs.realpathSync.native(tempProjectFolder());
    const remote = path.join(base, 'remote.git');
    const repo = path.join(base, 'shop');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# shop\n');
    git(base, 'init', '-q', '--bare', '-b', 'main', remote);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'remote', 'add', 'origin', remote);
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    // the longest name a branch is likely to have: it may not push anything out of the card
    const LONG = 'feature/2257-a-branch-with-a-name-that-goes-on-for-longer-than-any-card-is-wide';
    const trees: Record<string, string> = {};
    for (const [name, branch] of [['one', LONG], ['two', 'feat/two'], ['three', 'feat/three']]) {
      trees[name] = path.join(base, `wt-${name}`);
      git(repo, 'worktree', 'add', '-q', '-b', branch, trees[name]);
    }
    const file = path.join(base, 'gh.json');
    const pr = (number: number, headRefName: string, state: string, isDraft = false): Record<string, unknown> => ({
      number, headRefName, state, isDraft, url: `https://github.com/o/r/pull/${number}`, isCrossRepository: false,
    });
    // #1 by its branch, #2 has none, #4 by the address the PM wrote down
    fs.writeFileSync(file, JSON.stringify([pr(41, LONG, 'OPEN', true), pr(44, 'gone/four', 'MERGED')]));

    a = await launchApp({
      seedFolder: repo,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_FAKE_GH_PRS: file, SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' },
    });
    const w = a.window;
    const live = (title: string): Promise<{ cardId: string; liveId: string }> =>
      pollAsync(async () => {
        const c = (await w.evaluate(() => window.switchboard.sessions.cards())).find((x) => x.title === title);
        return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
      }, `no live session for "${title}"`);
    const pm = await live('shop');
    await makePm(a, pm.cardId);
    await openProject(a, repo);
    await startJob(a, pm, { words: 'Four tickets', atOnce: 4 });
    const pmDoes = async (tool: 'addItems' | 'updateItem', input: unknown): Promise<void> => {
      const r = await a!.app.evaluate(
        (_e, [t, from, i]) => (globalThis as unknown as { __switchboardPm: Record<string, (c: string, i: unknown) => Answer> }).__switchboardPm[t](from, i),
        [tool, pm.liveId, input] as const
      );
      expect(r.ok, r.reason).toBe(true);
    };
    await pmDoes('addItems', { items: [1, 2, 3, 4].map((n) => ({ id: `#${n}`, title: `Ticket number ${n}` })) });
    for (const [item, name] of [['#1', 'one'], ['#2', 'two']]) {
      const r = await a.app.evaluate(
        (_e, [from, folder, session, id]) =>
          (
            globalThis as unknown as { __switchboardStartSession: (c: string, i: Record<string, unknown>) => Promise<Answer> }
          ).__switchboardStartSession(from, { folder, prompt: 'Do it', name: session, item: id }),
        [pm.liveId, trees[name], `W-${name}`, item] as const
      );
      expect(r.ok, r.reason).toBe(true);
      await live(`W-${name}`);
    }
    await pmDoes('updateItem', { item: '#4', pr: 'https://github.com/o/r/pull/44' });

    // ── the row, in a card of 400 px, as a list and as columns ───────────────
    await openPm(w, 'shop');
    await w.locator('[data-vtab="pm-board"]').click();
    const board = w.locator('[data-pm-board]');
    await board.evaluate((el: HTMLElement) => {
      el.style.width = '400px';
      el.style.flex = 'none';
    });
    expect(Math.round((await board.boundingBox())!.width)).toBe(400);
    const item = (id: string): Locator => board.locator(`[data-pm-row="${id}"]`);
    /** nothing of the row's own place is outside the row, or on top of another part of it */
    const fits = async (id: string): Promise<void> => {
      const row = (await item(id).boundingBox())!;
      for (const what of ['[data-pm-branch]', '[data-pm-pr-state]', '[data-pm-details]']) {
        if ((await item(id).locator(what).count()) === 0) continue;
        const at = (await item(id).locator(what).boundingBox())!;
        expect(at.width, `${id} ${what}`).toBeGreaterThan(8);
        expect(at.x, `${id} ${what}`).toBeGreaterThanOrEqual(row.x - 1);
        expect(at.x + at.width, `${id} ${what}`).toBeLessThanOrEqual(row.x + row.width + 1);
      }
    };
    for (const layout of ['list', 'columns']) {
      await board.locator(`[data-board-layout="${layout}"]`).click();
      await expect(item('#1').locator('[data-pm-branch]')).toHaveText(LONG, { timeout: 20_000 });
      await expect(item('#1').locator('[data-pm-pr-state]')).toHaveAttribute('data-pm-pr-state', 'draft', { timeout: 30_000 });
      await expect(item('#1')).toContainText('#41');
      await expect(item('#2').locator('[data-pm-branch]')).toHaveText('feat/two');
      await expect(item('#2').locator('[data-pm-pr-state]')).toHaveAttribute('data-pm-pr-state', 'none');
      await expect(item('#4').locator('[data-pm-pr-state]')).toHaveAttribute('data-pm-pr-state', 'merged');
      await expect(item('#4').locator('[data-pm-branch]')).toHaveCount(0);
      // nobody has started on it: there is nothing to say, and no details
      await expect(item('#3').locator('[data-pm-branch], [data-pm-pr-state], [data-pm-details]')).toHaveCount(0);
      for (const id of ['#1', '#2', '#4']) await fits(id);
    }

    // ── the details: the item's worktree, and what can be done with it ───────
    await board.locator('[data-board-layout="list"]').click();
    const opens = item('#2').locator('[data-pm-details]');
    await expect(opens).toHaveAttribute('aria-expanded', 'false');
    await opens.click();
    await expect(opens).toHaveAttribute('aria-expanded', 'true');
    const details = board.locator('[data-pm-details-of="#2"]');
    const worktree = details.locator('[data-worktree]');
    await expect(worktree.locator('[data-worktree-branch]')).toHaveText('feat/two');
    await expect(worktree.locator('[data-worktree-path]')).toContainText('wt-two');
    await worksIn(worktree, 1);
    // reading in it is not a click on the row: the PM's card is still in front
    await expect(board).toBeVisible();
    await worktree.locator('[data-worktree-menu]').click();
    const menu = w.getByTestId('worktree-menu');
    await expect(menu.locator('[data-group-menu-item]')).toHaveCount(6);
    for (const id of ['new-session', 'open-editor', 'hide', 'update', 'pr', 'remove-worktree'])
      await expect(menu.locator(`[data-group-menu-item="${id}"]`)).toBeVisible();
    await w.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await opens.click();
    await expect(details).toHaveCount(0);

    // ── every worktree of the project, in the window from its menu ───────────
    const list = await openWorktrees(w, project(w, 'shop'));
    await expect(list.locator('[data-worktree]')).toHaveCount(4);
    // the main folder first; git decides the order of the others
    await expect(list.locator('[data-worktree-branch]').first()).toHaveText('main');
    for (const branch of [LONG, 'feat/two', 'feat/three']) await expect(worktreeOn(list, branch)).toBeVisible();
    await expect(list.locator('[data-worktree-kind="primary"] [data-worktree-primary]')).toBeVisible();
    await expect(worktreeOn(list, LONG).locator('[data-worktree-pr]')).toHaveAttribute('data-worktree-pr', 'draft');
    const three = worktreeOn(list, 'feat/three');
    await worksIn(three, 0);

    // hidden, and shown again from the same window
    await three.locator('[data-worktree-menu]').click();
    await w.locator('[data-group-menu-item="hide"]').click();
    await expect(three).toHaveCount(0);
    // the keyboard is on the row that took its place, so Escape still closes the window
    await expect(list.locator('[data-worktree-menu]:focus')).toHaveCount(1);
    await w.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await openWorktrees(w, project(w, 'shop'));
    const hidden = list.locator('[data-worktrees-show-hidden]');
    await expect(hidden).toHaveText('Show 1 hidden worktree');
    await hidden.click();
    await expect(three).toBeVisible();
    await expect(hidden).toHaveCount(0);
    // ...and it is back on the button after Remove… and Cancel
    await three.locator('[data-worktree-menu]').click();
    await w.locator('[data-group-menu-item="remove-worktree"]').click();
    await expect(w.getByTestId('remove-worktree-dialog')).toBeVisible();
    await w.keyboard.press('Escape');
    await expect(w.getByTestId('remove-worktree-dialog')).toHaveCount(0);
    await expect(three.locator('[data-worktree-menu]')).toBeFocused();
    await w.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await openWorktrees(w, project(w, 'shop'));

    // a session in it: the window goes, and the session is there
    await three.locator('[data-worktree-menu]').click();
    await w.locator('[data-group-menu-item="new-session"]').click();
    await expect(list).toHaveCount(0);
    await live('wt-three');
    const again = await openWorktrees(w, project(w, 'shop'));
    await worksIn(worktreeOn(again, 'feat/three'), 1, 'wt-three');
    await closeWorktrees(w);
  });
});

// A workspace that version 0.8.167 left, with session groups, a group of
// projects, worktrees in an order of the user's own and one of them hidden
// (issue 2257), in the real app.
//
// Nothing in the Sessions list shows any of it, in the three looks and across
// the top. The sessions that were in a group are plain sessions, in the order
// they had on screen. The file says nothing of the groups any more, since the
// upgrade read them (issue 2260); what it says of the worktrees is left alone.
import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import path from 'path';
import { pathKey } from '../src/shared/projects';
import {
  closeSettings,
  expectSaved,
  launchApp,
  type LaunchedApp,
  openSettingsTab,
  readWorkspaceFile,
  tempProjectFolder,
  writeWorkspaceFile,
} from './fixtures/app';
import { teardown } from './fixtures/stream-session';
import { addSession, closeWorktrees, makeRepo, openProject, openWorktrees, project, rail, row } from './fixtures/two-projects';

test.afterAll(async () => teardown());

interface OldFile {
  version?: number;
  orderFrom?: unknown;
  groups?: unknown;
  projectGroups?: unknown;
  projects: Array<Record<string, unknown> & { id: string; name: string }>;
  sessions: Array<Record<string, unknown> & { id: string; groupId?: string; identity: { title: string; folder: string } }>;
  ui: Record<string, unknown>;
  layout?: unknown;
  workspaces?: unknown;
}
/** what the file says about the order of worktrees and the hidden ones */
const worktreesOf = (ws: OldFile): unknown => ws.projects.map((p) => [p.id, p.worktreeOrder, p.hiddenWorktrees]);
/** ...and about groups: who was in which, how they looked, and the orders of their lists */
const groupsOf = (ws: OldFile): unknown => ({
  groups: ws.groups ?? [],
  projectGroups: ws.projectGroups ?? [],
  members: ws.sessions.filter((s) => s.groupId).length,
  ui: ['railOrder', 'groupStyle', 'projectGroupStyle'].filter((k) => k in ws.ui),
  from: ws.orderFrom,
});
const NO_GROUPS = { groups: [], projectGroups: [], members: 0, ui: [], from: undefined };

test.describe('groups, worktree boxes and their order have left the list (issue 2257)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('an old workspace: nothing of them on screen, the order kept, and the file is done with the groups', async () => {
    test.setTimeout(240_000);
    const { repo } = makeRepo('shop', ['own']);
    const side = path.join(path.dirname(repo), 'shop-side');
    const away = path.join(path.dirname(repo), 'shop-away');
    for (const [branch, at] of [['feat/side', side], ['feat/away', away]])
      execFileSync('git', ['worktree', 'add', '-q', '-b', branch, at], { cwd: repo, stdio: 'ignore', windowsHide: true });

    const folders = Array.from({ length: 8 }, () => tempProjectFolder());
    // the last one is the card in front, which starts by itself and says its folder again:
    // not one whose folder is changed below
    const [one, inA, inB, inSide, two, three, four, five] = folders.map((f) => path.basename(f));
    a = await launchApp({ seedFolder: folders[0] });
    const home = a.home;
    await expect(row(a.window, one)).toBeVisible({ timeout: 25_000 });
    for (const f of folders.slice(1)) await addSession(a, f);
    await openProject(a, repo);
    await expectSaved(home, (ws) => (ws.sessions ?? []).length === 9 && (ws.projects ?? []).length === 1, 'the sessions and the project');
    await a.close();
    a = undefined;

    // ── as 0.8.167 wrote it down ─────────────────────────────────────────────
    const ws = readWorkspaceFile(home) as unknown as OldFile;
    const id = (title: string): string => ws.sessions.find((s) => s.identity.title === title)!.id;
    ws.groups = [
      { id: 'g-clients', name: 'Clients', color: '#6f9ceb', notifyScope: 'important' },
      { id: 'g-office', name: 'Back office', color: '#4fb08a' },
      { id: 'g-empty', name: 'Nobody yet', color: '#c98bdb' },
    ];
    ws.projectGroups = [{ id: 'pg-1', name: 'The big shops', color: '#6f9ceb', projectIds: [ws.projects[0].id] }];
    Object.assign(ws.projects[0], { worktreeOrder: [side, repo, away].map(pathKey), hiddenWorktrees: [pathKey(away)] });
    // three of them work in the project: two in its main folder, one in a worktree
    for (const [title, folder] of [[inA, repo], [inB, repo], [inSide, side]]) ws.sessions.find((s) => s.identity.title === title)!.identity.folder = folder;
    // (a saved card names its folder too, and one that starts by itself would say the old one again)
    delete ws.layout;
    delete ws.workspaces;
    const inProject = (folder: string): string => `project:${ws.projects[0].id}:${pathKey(folder)}`;
    // (one that was in a project and in a group stood in the project)
    for (const [title, group] of [[four, 'g-clients'], [one, 'g-clients'], [three, 'g-office'], [inA, 'g-clients']]) ws.sessions.find((s) => s.identity.title === title)!.groupId = group;
    delete ws.ui.plainOrder;
    delete ws.orderFrom;
    ws.version = 4;
    const oldFolds = ['g-office', `worktrees-open:${ws.projects[0].id}`, 'ungrouped'];
    Object.assign(ws.ui, {
      railOrder: {
        [inProject(repo)]: [id(inB), id(inA)],
        [inProject(side)]: [id(inSide)],
        'g-clients': [id(four), id(one), id(inA)],
        ungrouped: [id(five), id(two)],
      },
      groupStyle: 'spine',
      projectGroupStyle: 'band',
      railCollapsed: oldFolds,
    });
    writeWorkspaceFile(home, ws as never);
    const before = worktreesOf(ws);

    a = await launchApp({ home });
    const w = a.window;
    const titles = (page: Page): Promise<string[]> => page.locator('nav .rail-row:not([data-pm]) [data-rail-title]').allTextContents();
    // the project's: the worktree the user had put first, then the main folder's in its own
    // order; the first group's in its own; the second's, though it was folded; the rest in theirs
    const first = [inSide, inB, inA, four, one, three, five, two];
    await expect.poll(() => titles(w), { timeout: 25_000 }).toEqual(first);
    // on record as it is drawn
    const onRecord = (x: unknown): string[] =>
      ((x as OldFile).ui.plainOrder as string[] | undefined ?? []).filter((c) => ws.sessions.some((s) => s.id === c && s.pm !== true));
    await expectSaved(home, (x) => JSON.stringify(onRecord(x)) === JSON.stringify(first.map(id)), 'the first order');

    // ── the three looks ──────────────────────────────────────────────────────
    const GONE = /Clients|Back office|Nobody yet|The big shops|group|PRIMARY|FOUND|feat\/|shop-side|shop-away|\bPR\b|[↑↓]/i;
    for (const look of ['boxed', 'tree', 'column']) {
      const dialog = await openSettingsTab(w, 'appearance');
      await dialog.locator(`[data-list-look-option="${look}"]`).check();
      await expect(dialog).not.toContainText(/group style|session group/i);
      await closeSettings(w);
      await expect(rail(w)).toHaveAttribute('data-list-look', look);
      await expect(project(w, 'shop')).toBeVisible();
      expect(await rail(w).innerText(), look).not.toMatch(GONE);
      await expect(rail(w).locator('[data-worktree], [data-worktree-pr], [data-worktree-branch]')).toHaveCount(0);
      expect(await titles(w), look).toEqual(first);
    }
    await expect(rail(w).locator('[data-rail-add-buttons] button')).toHaveText(['+ project', '+ session']);

    // ── the menus ────────────────────────────────────────────────────────────
    await row(w, one).click({ button: 'right' });
    const menu = w.getByRole('menu');
    await expect(menu.locator('[data-rail-menu-item="rename"]')).toBeVisible();
    await expect(menu).not.toContainText(/group/i);
    await w.keyboard.press('Escape');
    await project(w, 'shop').locator('[data-project-menu]').click();
    await expect(menu.locator('[data-group-menu-item="worktrees"]')).toBeVisible();
    await expect(menu).not.toContainText(/group|worktree up|worktree down/i);
    await w.keyboard.press('Escape');

    // ── across the top ───────────────────────────────────────────────────────
    await w.locator('[data-placement="top"]').click();
    const strip = w.getByTestId('sessions-strip');
    // a pill for each that is in no project; the project's three are in its box
    await expect(strip.locator('[data-strip-pill-title]')).toHaveText(first.slice(3));
    await expect(strip).not.toContainText(GONE);
    await strip.locator('[data-strip-project]').click();
    await expect(w.locator('.rail-row:not([data-pm]) [data-rail-title]').filter({ visible: true })).toHaveText(first.slice(0, 3));
    await w.keyboard.press('Escape');
    await w.locator('[data-placement="left"]').click();

    // ── a hidden worktree is still hidden, and can be shown ──────────────────
    const list = await openWorktrees(w);
    await expect(list.locator('[data-worktree-branch]')).toHaveText(['main', 'feat/side']);
    await expect(list.locator('[data-worktrees-show-hidden]')).toHaveText('Show 1 hidden worktree');
    await closeWorktrees(w);

    // ── other things are saved, and what the file says of the worktrees stays ──
    await row(w, five).locator('[data-rail-title]').dblclick();
    await w.locator('nav input:focus').fill('renamed');
    await w.locator('nav input:focus').press('Enter');
    await project(w, 'shop').locator('[data-project-toggle]').click();
    await row(w, one).click();
    await w.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+Alt+ArrowUp`);
    // (the project is folded, and its own three with it)
    const mine = [one, four, three, 'renamed', two];
    await expect.poll(() => titles(w)).toEqual(mine);
    const saved = (): OldFile => readWorkspaceFile(home) as unknown as OldFile;
    await expectSaved(
      home,
      (x) => {
        const file = x as unknown as OldFile;
        return onRecord(x)[3] === id(one) && file.sessions.some((s) => s.identity.title === 'renamed');
      },
      'the new name and the new order'
    );
    expect(worktreesOf(saved())).toEqual(before);
    // the folds of the lists that are gone went with them
    expect(saved().ui.railCollapsed).toEqual([`project:${ws.projects[0].id}`]);
    await a.close();
    expect(worktreesOf(saved())).toEqual(before);

    // ── and the order is the user's from here on ─────────────────────────────
    a = await launchApp({ home });
    await expect.poll(() => titles(a!.window), { timeout: 25_000 }).toEqual(mine);
    await project(a.window, 'shop').locator('[data-project-toggle]').click();
    await expect.poll(() => titles(a!.window)).toEqual([inSide, inB, inA, ...mine]);
    await a.close();
    a = undefined;
    expect(worktreesOf(saved())).toEqual(before);
    expect(groupsOf(saved())).toEqual(NO_GROUPS);
  });
});

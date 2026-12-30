// Two projects, their sessions, and what the main window shows of them: what the
// specs about a workspace for each project (issue 2252) and about pinned cards
// (issue 2253) start from.
import { expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  expectSaved,
  launchApp,
  type LaunchedApp,
  persistedLayout,
  type PersistedGridNode,
  type PersistedWorkspaceFile,
  readWorkspaceFile,
  tempProjectFolder,
  workspaceJsonPath,
  writeWorkspaceFile,
} from './app';

export const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};

export const rail = (w: Page): Locator => w.locator('nav');
export const row = (w: Page, title: string): Locator =>
  w.locator('nav .rail-row').filter({ has: w.locator('[data-rail-title]').getByText(title, { exact: true }) });
export const focused = (w: Page): Locator => rail(w).locator('[data-rail-open][aria-current="true"]');
export const project = (w: Page, name: string): Locator =>
  w.locator('[data-project-card]').filter({ has: w.locator('[data-project-name]').getByText(name, { exact: true }) });

/** The row of a project's PM, under the project's heading (issue 2354): the first, when it has several. */
export const pmRow = (w: Page, name: string): Locator => project(w, name).locator('.rail-row[data-pm="true"]').first();
export const openPm = (w: Page, name: string): Promise<void> => pmRow(w, name).locator('[data-rail-title]').click();
export async function pmMenu(w: Page, name: string, item?: string): Promise<void> {
  await pmRow(w, name).click({ button: 'right' });
  await expect(w.locator('[data-rail-menu-item="rename"]')).toBeVisible();
  if (item) await w.locator(`[data-rail-menu-item="${item}"]`).click();
}

/** Closing a PM asks what is meant (issue 2380): `keep` = Close for now, `remove` = Remove this PM. */
export async function answerClosePm(w: Page, what: 'keep' | 'remove' | 'cancel'): Promise<void> {
  const asked = w.getByTestId('close-pm');
  await asked.locator(`[data-close-pm="${what}"]`).click();
  await expect(asked).toHaveCount(0);
}

/**
 * A session's row by the session's OWN name. A line of a PM's work has its
 * item's title (issue 2256), and says the session's name in its label.
 */
export const sessionRow = (w: Page, name: string): Locator =>
  w.locator('nav .rail-row').filter({ has: w.locator(`[data-rail-open][aria-label*="${name}"]`) });
/** What a click on it opens it by. */
// (a project's own PM is called "PM: " and the project's name: not what a session of that name is asked for by)
export const opener = (w: Page, name: string): Locator =>
  w.locator(`nav [data-rail-open][aria-label*="${name}"]${name.startsWith('PM: ') ? '' : ':not([aria-label^="PM: "])'}`).first();
/** A click on its name. Not on the middle of the row: "waiting for you" can stand there, and a click on that only takes it away. */
export const openByName = (w: Page, name: string): Promise<void> => opener(w, name).locator('[data-rail-title]').click();
/** The PM's row, whether it is a project's or not. */
export const pmOpener = (w: Page): Locator => w.locator('nav .rail-row[data-pm="true"] [data-rail-title]');

/** The window with every worktree of a project, from its ⋯ menu (issue 2257). Open after this, whatever it was. */
export async function openWorktrees(w: Page, card: Locator = w.locator('[data-project-card]').first()): Promise<Locator> {
  const list = w.getByTestId('worktrees-dialog');
  if (!(await list.isVisible())) {
    await card.locator('[data-project-menu]').click({ timeout: 15_000 });
    await w.locator('[data-group-menu-item="worktrees"]').click();
  }
  await expect(list).toBeVisible();
  return list;
}
export async function closeWorktrees(w: Page): Promise<void> {
  await w.locator('[data-worktrees-close]').click();
  await expect(w.getByTestId('worktrees-dialog')).toHaveCount(0);
}
/** One worktree of that window, or of an item's details, by its branch. */
export const worktreeOn = (within: Locator, branch: string): Locator =>
  within.locator('[data-worktree]').filter({ has: within.page().locator('[data-worktree-branch]').getByText(branch, { exact: true }) });
/** How many sessions are at work in this worktree, and the names of some of them. */
export async function worksIn(worktree: Locator, count: number, ...names: string[]): Promise<void> {
  if (count === 0) return expect(worktree.locator('[data-worktree-empty]')).toBeVisible({ timeout: 25_000 });
  const said = worktree.locator('[data-worktree-sessions]');
  await expect(said).toHaveAttribute('data-worktree-sessions', String(count), { timeout: 30_000 });
  for (const name of names) await expect(said).toHaveAttribute('title', new RegExp(`(^|\\n)${name}(\\n|$)`));
}
/** The same of the worktree on this branch, read in the project's window of them, which is closed again. */
export async function worksOn(w: Page, branch: string, count: number, ...names: string[]): Promise<void> {
  await worksIn(worktreeOn(await openWorktrees(w), branch), count, ...names);
  await closeWorktrees(w);
}
/** That worktree is not one of the project's any more. */
export async function worktreeGone(w: Page, branch: string): Promise<void> {
  const list = await openWorktrees(w);
  await expect(list.locator('[data-worktree]').first()).toBeVisible();
  await expect(worktreeOn(list, branch)).toHaveCount(0, { timeout: 30_000 });
  await closeWorktrees(w);
}

/** What the main window shows: each pane's tabs, the one in front starred, and its width, left to right. */
export const screen = (w: Page): Promise<{ tabs: string; width: number }[]> =>
  w.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.dv-groupview')]
      .map((g) => ({ g, box: g.getBoundingClientRect() }))
      .filter(({ g, box }) => box.width > 1 && g.querySelector('.dv-tab'))
      .sort((a, b) => a.box.left - b.box.left || a.box.top - b.box.top)
      .map(({ g, box }) => ({
        tabs: [...g.querySelectorAll('.dv-tab')]
          // the name alone: a tab also says, out of sight, what its session is doing
          .map((t) => {
            const name = t.cloneNode(true) as HTMLElement;
            for (const word of name.querySelectorAll('[data-tab-state]')) word.remove();
            return (name.textContent ?? '').replace(/[·✕]/g, '').trim() + (t.classList.contains('dv-active-tab') ? '*' : '');
          })
          .join(' + '),
        width: Math.round(box.width),
      }))
  );
export const tabsOn = async (w: Page): Promise<string[]> => (await screen(w)).map((p) => p.tabs);

export async function palette(w: Page, title: string): Promise<void> {
  await w.keyboard.press(`${MOD}+Shift+P`);
  await w.getByPlaceholder('Type a command or a session name…').fill(title);
  await w.keyboard.press('Enter');
}

export const pick = (a: LaunchedApp, dir: string): Promise<void> =>
  a.app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
  }, dir);

export async function addSession(a: LaunchedApp, dir: string, sharesRepo = false): Promise<void> {
  await pick(a, dir);
  await a.window.getByRole('button', { name: '+ session' }).click();
  if (sharesRepo) await a.window.getByTestId('busy-folder-dialog').locator('[data-busy-folder-share]').click();
  await expect(row(a.window, path.basename(dir))).toBeVisible({ timeout: 25_000 });
}

export async function openProject(a: LaunchedApp, repo: string): Promise<void> {
  const w = a.window;
  await pick(a, repo);
  await w.locator('[data-rail-open-project]').click();
  const dlg = w.getByTestId('open-project-dialog');
  await dlg.locator('[data-open-project-browse]').click();
  await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
  await dlg.locator('[data-open-project-ok]').click();
  await expect(dlg).toBeHidden();
  await expect(project(w, path.basename(repo))).toBeVisible({ timeout: 15_000 });
}

/** a repository with a folder for each session, so each is its own folder and all are in the one project */
export function makeRepo(name: string, folders: string[]): { repo: string; dirs: string[] } {
  const repo = path.join(fs.realpathSync.native(tempProjectFolder()), name);
  const dirs = folders.map((f) => path.join(repo, f));
  for (const d of dirs) {
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'README.md'), `# ${name}\n`);
    fs.writeFileSync(path.join(d, 'notes.txt'), 'first line\n');
  }
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return { repo, dirs };
}

export type Workspaces = { showing?: string; kept?: Record<string, unknown> } | null;
export const workspacesOf = (ws: PersistedWorkspaceFile): Workspaces =>
  (ws as PersistedWorkspaceFile & { workspaces?: Workspaces }).workspaces ?? null;
export const projectId = (ws: PersistedWorkspaceFile, name: string): string | undefined =>
  ws.projects?.find((p) => p.name === name)?.id;
export const beforePath = (home: string): string => workspaceJsonPath(home).replace(/\.json$/, '.before-projects.json');

/**
 * Two projects, `alpha` with sessions one and two and `beta` with three and
 * four, and `loose` in no project, saved the way 0.8.166 saved them: ONE
 * workspace with all five cards in it,
 *
 *   [ one + loose + three* | two / four ]
 *
 * Returned closed, with the file as it was written.
 */
export async function savedBeforeTheUpdate(): Promise<{ home: string; file: string; cardId: (title: string) => string }> {
  const alpha = makeRepo('alpha', ['one', 'two']);
  const beta = makeRepo('beta', ['three', 'four']);
  const loose = path.join(fs.realpathSync.native(tempProjectFolder()), 'loose');
  fs.mkdirSync(loose);

  const first = await launchApp({ seedFolder: alpha.dirs[0] });
  await expect(row(first.window, 'one')).toBeVisible({ timeout: 25_000 });
  await addSession(first, alpha.dirs[1], true);
  await addSession(first, beta.dirs[0]);
  await addSession(first, beta.dirs[1], true);
  await addSession(first, loose);
  const cards = await first.window.evaluate(() => window.switchboard.sessions.cards());
  const cardId = (title: string): string => cards.find((c) => c.title === title)!.cardId;
  const id = (title: string): string => `session-${cardId(title)}`;
  // read with all five in one place, before there is a project to take any out
  await expectSaved(first.home, (ws) => Object.keys(persistedLayout(ws).panels ?? {}).length === 5, 'five panels in the layout');
  const layout = persistedLayout(readWorkspaceFile(first.home));
  await openProject(first, alpha.repo);
  await openProject(first, beta.repo);
  await expectSaved(first.home, (ws) => (ws.projects ?? []).length === 2, 'two projects');
  await first.close();

  const ws = readWorkspaceFile(first.home) as PersistedWorkspaceFile & { workspaces?: unknown };
  delete ws.workspaces;
  const leaf = (gid: string, size: number, titles: string[], front: string): PersistedGridNode => ({
    type: 'leaf',
    size,
    data: { id: gid, views: titles.map(id), activeView: id(front) },
  });
  const { width } = layout.grid;
  const height = layout.grid.height ?? 600;
  const left = Math.round(width * 0.6);
  layout.grid.orientation = 'HORIZONTAL';
  layout.grid.root = {
    type: 'branch',
    size: height,
    data: [
      leaf('1', left, ['one', 'loose', 'three'], 'three'),
      { type: 'branch', size: width - left, data: [leaf('2', height / 2, ['two'], 'two'), leaf('3', height / 2, ['four'], 'four')] },
    ],
  };
  (layout as unknown as { activeGroup: string }).activeGroup = '1';
  ws.layout = layout;
  // where each card sits, as the app notes it for this layout (and not for the
  // one these cards were made in)
  const places: [string, string, number][] = [
    ['one', '1', 0],
    ['loose', '1', 1],
    ['three', '1', 2],
    ['two', '2', 0],
    ['four', '3', 0],
  ];
  const presentation = Object.fromEntries(
    places.map(([title, groupId, index]) => {
      const slot = { groupId, index, location: 'grid' };
      return [cardId(title), { slot, home: slot }];
    })
  );
  // the card the user was last in, which the app keeps by itself
  ws.ui = { ...ws.ui, presentation, focusedCardId: cardId('three') } as PersistedWorkspaceFile['ui'];
  writeWorkspaceFile(first.home, ws);
  fs.rmSync(beforePath(first.home), { force: true });
  return { cardId, home: first.home, file: fs.readFileSync(workspaceJsonPath(first.home), 'utf8') };
}

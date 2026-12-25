// A workspace for each project (issue 2252, DESIGN §5.40 part I), in the real app.
//
// The swap itself is unit-tested against a real dock (`grid-workspaces.test`).
// What only the app can show: that each way of going to a session switches and
// nothing else does, that a pop-out is not touched, that a session off screen
// keeps its feed, and that the workspace file from before the update is split
// once, kept as it was, and comes back the same after a restart.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  closeSettings,
  expectSaved,
  launchApp,
  type LaunchedApp,
  openEventsDrawer,
  openSettingsTab,
  permissionHolder,
  persistedLayout,
  type PersistedGridNode,
  type PersistedWorkspaceFile,
  readWorkspaceFile,
  skipPopoutOnLinux,
  streamPrompter,
  tempProjectFolder,
  workspaceJsonPath,
  writeWorkspaceFile,
} from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};

const rail = (w: Page): Locator => w.locator('nav');
const row = (w: Page, title: string): Locator =>
  w.locator('nav .rail-row').filter({ has: w.locator('[data-rail-title]').getByText(title, { exact: true }) });
const focused = (w: Page): Locator => rail(w).locator('[data-rail-open][aria-current="true"]');
const project = (w: Page, name: string): Locator =>
  w.locator('[data-project-card]').filter({ has: w.locator('[data-project-name]').getByText(name, { exact: true }) });

/** What the main window shows: each pane's tabs, the one in front starred, and its width, left to right. */
const screen = (w: Page): Promise<{ tabs: string; width: number }[]> =>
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
const tabsOn = async (w: Page): Promise<string[]> => (await screen(w)).map((p) => p.tabs);

async function palette(w: Page, title: string): Promise<void> {
  await w.keyboard.press(`${MOD}+Shift+P`);
  await w.getByPlaceholder('Type a command or a session name…').fill(title);
  await w.keyboard.press('Enter');
}

const pick = (a: LaunchedApp, dir: string): Promise<void> =>
  a.app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
  }, dir);

async function addSession(a: LaunchedApp, dir: string, sharesRepo = false): Promise<void> {
  await pick(a, dir);
  await a.window.getByRole('button', { name: '+ session' }).click();
  if (sharesRepo) await a.window.getByTestId('busy-folder-dialog').locator('[data-busy-folder-share]').click();
  await expect(row(a.window, path.basename(dir))).toBeVisible({ timeout: 25_000 });
}

async function openProject(a: LaunchedApp, repo: string): Promise<void> {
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
function makeRepo(name: string, folders: string[]): { repo: string; dirs: string[] } {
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

type Workspaces = { showing?: string; kept?: Record<string, unknown> } | null;
const workspacesOf = (ws: PersistedWorkspaceFile): Workspaces =>
  (ws as PersistedWorkspaceFile & { workspaces?: Workspaces }).workspaces ?? null;
const projectId = (ws: PersistedWorkspaceFile, name: string): string | undefined =>
  ws.projects?.find((p) => p.name === name)?.id;
const beforePath = (home: string): string => workspaceJsonPath(home).replace(/\.json$/, '.before-projects.json');

/**
 * Two projects, `alpha` with sessions one and two and `beta` with three and
 * four, and `loose` in no project, saved the way 0.8.166 saved them: ONE
 * workspace with all five cards in it,
 *
 *   [ one + loose + three* | two / four ]
 *
 * Returned closed, with the file as it was written.
 */
async function savedBeforeTheUpdate(): Promise<{ home: string; file: string }> {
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
  const id = (title: string): string => `session-${cards.find((c) => c.title === title)!.cardId}`;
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
  // the card the user was last in, which the app keeps by itself
  ws.ui = { ...ws.ui, focusedCardId: id('three').replace('session-', '') } as PersistedWorkspaceFile['ui'];
  writeWorkspaceFile(first.home, ws);
  fs.rmSync(beforePath(first.home), { force: true });
  return { home: first.home, file: fs.readFileSync(workspaceJsonPath(first.home), 'utf8') };
}

test.describe('a workspace for each project (issue 2252)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  test('the update splits the one workspace, each project keeps its own, and a restart brings both back', async () => {
    test.setTimeout(180_000);
    const old = await savedBeforeTheUpdate();
    a = await launchApp({ home: old.home });
    let w = a.window;

    // ── the split: beta's own cards, where they were, and the others gone ──
    // (three was the card in front, so beta is the project being looked at)
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*']);
    await expect(focused(w)).toHaveText(/three/);
    // nobody was closed, and the old file is kept
    await expect(w.locator('nav .rail-row')).toHaveCount(5);
    expect(fs.readFileSync(beforePath(old.home), 'utf8')).toBe(old.file);
    // the marker: on beta, and nowhere else
    await expect(project(w, 'beta').locator('[data-showing-mark]')).toHaveCount(1);
    await expect(rail(w).locator('[data-showing-mark]')).toHaveCount(1);

    // ── a row in the list goes to its project's workspace ──
    await row(w, 'two').click();
    await expect.poll(() => tabsOn(w)).toEqual(['one*', 'two*']);
    await expect(focused(w)).toHaveText(/two/);
    await expect(project(w, 'alpha').locator('[data-showing-mark]')).toHaveCount(1);
    await row(w, 'loose').click();
    await expect.poll(() => tabsOn(w)).toEqual(['loose*']);
    await expect(row(w, 'loose').locator('[data-showing-mark]')).toHaveCount(1);
    await expect(rail(w).locator('[data-showing-mark]')).toHaveCount(1);

    // ── each is left its own way: alpha with a dragged divider, beta stacked ──
    await row(w, 'one').click();
    await expect.poll(() => tabsOn(w)).toEqual(['one*', 'two*']);
    const panes = await screen(w);
    const box = (await w.locator('.dv-groupview').filter({ has: w.locator('.dv-tab', { hasText: 'one' }) }).boundingBox())!;
    await w.mouse.move(box.x + box.width, box.y + box.height / 2);
    await w.mouse.down();
    await w.mouse.move(box.x + box.width - 130, box.y + box.height / 2, { steps: 8 });
    await w.mouse.up();
    await expect.poll(async () => (await screen(w))[0].width).toBeLessThan(panes[0].width - 90);
    const alpha = await screen(w);

    await row(w, 'four').click();
    await expect.poll(() => tabsOn(w)).toEqual(['three*', 'four*']);
    await palette(w, 'Arrange: one place, every session as a tab');
    await expect.poll(async () => (await tabsOn(w)).length).toBe(1);
    await row(w, 'three').click();
    await expect(focused(w)).toHaveText(/three/);
    const beta = await screen(w);

    // through the command list, and back by the row: exactly as each was left
    await palette(w, 'Go to one');
    await expect.poll(() => screen(w)).toEqual(alpha);
    await expect(focused(w)).toHaveText(/one/);
    await palette(w, 'Go to three');
    await expect.poll(() => screen(w)).toEqual(beta);

    // ── the number keys count beta's two, and never leave it ──
    await w.keyboard.press(`${MOD}+2`);
    await expect(focused(w)).toHaveText(/four/);
    await w.keyboard.press(`${MOD}+3`);
    await w.keyboard.press(`${MOD}+5`);
    await expect(focused(w)).toHaveText(/four/);
    await w.keyboard.press(`${MOD}+1`);
    await expect(focused(w)).toHaveText(/three/);
    expect(await screen(w)).toEqual(beta);

    // ── a restart: beta again, and alpha as it was ──
    await expectSaved(a.home, (ws) => Object.keys(workspacesOf(ws)?.kept ?? {}).length === 2, 'the other two arrangements');
    await a.close();
    a = await launchApp({ home: old.home });
    w = a.window;
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(beta.map((p) => p.tabs));
    await expect(focused(w)).toHaveText(/three/);
    await row(w, 'one').click();
    await expect.poll(() => tabsOn(w)).toEqual(alpha.map((p) => p.tabs));
    const back = await screen(w);
    for (const [i, p] of alpha.entries()) expect(Math.abs(back[i].width - p.width)).toBeLessThanOrEqual(2);
    // the copy from before the update is written once
    expect(fs.readFileSync(beforePath(old.home), 'utf8')).toBe(old.file);
  });

  test('after a restart the sessions of the other projects run too, without going there', async () => {
    test.setTimeout(180_000);
    const old = await savedBeforeTheUpdate();
    /** the sessions that have a process, by name */
    const running = async (w: Page): Promise<string[]> =>
      (await w.evaluate(() => window.switchboard.sessions.cards())).filter((c) => c.liveId).map((c) => c.title).sort();
    const everybody = ['four', 'loose', 'one', 'three', 'two'];

    // the first start after the update, which splits the workspace, and an ordinary one
    for (const start of ['the update', 'a restart']) {
      a = await launchApp({ home: old.home });
      const w = a.window;
      await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*']);
      await expect.poll(() => running(w), { timeout: 40_000, message: start }).toEqual(everybody);
      // nobody went anywhere: beta is still the project on screen
      expect(await tabsOn(w)).toEqual(['three*', 'four*']);
      await expect(project(w, 'beta').locator('[data-showing-mark]')).toHaveCount(1);
      if (start === 'the update') {
        await expectSaved(a.home, (ws) => Object.keys(workspacesOf(ws)?.kept ?? {}).length === 2, 'the other two arrangements');
        await a.close();
        continue;
      }
      // the card, when it is looked at, is on the session that was started
      const live = (await w.evaluate(() => window.switchboard.sessions.cards())).find((c) => c.title === 'one')?.liveId;
      await row(w, 'one').click();
      await expect.poll(() => tabsOn(w)).toEqual(['one*', 'two*']);
      await expect(w.getByPlaceholder(/^Message .+…$/).first()).toBeVisible({ timeout: 25_000 });
      expect((await w.evaluate(() => window.switchboard.sessions.cards())).find((c) => c.title === 'one')?.liveId).toBe(live);
      expect(await running(w)).toEqual(everybody);
    }
  });

  test('a session that needs the user in another project changes nothing on screen, and keeps its output', async () => {
    test.setTimeout(150_000);
    const old = await savedBeforeTheUpdate();
    a = await launchApp({ home: old.home });
    const w = a.window;
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*']);
    await palette(w, 'When any session needs you: always jump to it');

    // both of alpha's are started and said something; then one is folded away
    await row(w, 'one').click();
    await expect.poll(() => tabsOn(w)).toEqual(['one*', 'two*']);
    const say = streamPrompter(a);
    await say('one', 'said while on screen');
    await expect(w.locator('.dv-groupview').getByText('said while on screen').first()).toBeVisible({ timeout: 25_000 });
    await row(w, 'two').click();
    await palette(w, 'Hide session (keeps it running)');
    await expect.poll(() => tabsOn(w)).toEqual(['one*']);

    await row(w, 'three').click();
    await expect.poll(() => tabsOn(w)).toEqual(['three*', 'four*']);
    const before = await screen(w);
    await say('one', 'said while off screen');

    // both ask, off screen, with Always jump to it set: the open one and the folded one
    await permissionHolder(a)('one');
    await expect(row(w, 'one')).toHaveAttribute('data-needs-you', 'true', { timeout: 25_000 });
    await permissionHolder(a)('two');
    await expect(row(w, 'two')).toHaveAttribute('data-needs-you', 'true', { timeout: 25_000 });
    // ...and the session on screen asks after it: THIS one may take the focus,
    // so once it has, the other one's turn to do anything is over
    await row(w, 'four').click();
    await permissionHolder(a)('three');
    await expect(focused(w)).toHaveText(/three/, { timeout: 25_000 });
    expect(await screen(w)).toEqual(before);
    await expect(project(w, 'beta').locator('[data-showing-mark]')).toHaveCount(1);

    // Ctrl+Space goes to the one that has waited longest: its project comes on
    // screen, the folded card that asked is back beside it, and everything it
    // said meanwhile is there
    await w.keyboard.press('Control+Space');
    await expect.poll(async () => (await tabsOn(w)).map((t) => t.replace('*', '')).sort()).toEqual(['one', 'two']);
    await expect(focused(w)).toHaveText(/one/);
    const pane = w.locator('.dv-groupview');
    await expect(pane.getByText('said while on screen').first()).toBeAttached({ timeout: 25_000 });
    await expect(pane.getByText('said while off screen').first()).toBeAttached();

    // and so does its line in Events
    await openEventsDrawer(w);
    // (its own button: under it are the answers, which do not go anywhere)
    const line = w.locator('[data-event-kind="needs-permission"]').filter({ hasText: 'three' }).first();
    await line.locator('[data-event-open]').click();
    await expect.poll(async () => (await tabsOn(w)).map((t) => t.replace('*', '')).sort()).toEqual(['four', 'three']);
    await expect(focused(w)).toHaveText(/three/);
  });

  test('unsaved text in a file is there after a switch and back', async () => {
    test.setTimeout(150_000);
    const old = await savedBeforeTheUpdate();
    a = await launchApp({ home: old.home });
    const w = a.window;
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*']);
    await w.locator('[data-activity-view="explorer"]').click();
    await w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: 'notes.txt' }).first().click();
    const lines = w.locator('.dv-groupview .view-lines');
    await expect(lines).toContainText('first line', { timeout: 15_000 });
    await lines.locator('.view-line', { hasText: 'first line' }).click();
    await w.keyboard.press('Home');
    await w.keyboard.type('not saved yet ');
    await expect(lines).toContainText('not saved yet first line');

    await w.locator('[data-activity-view="sessions"]').click();
    await row(w, 'one').click();
    await expect.poll(() => tabsOn(w)).toEqual(['one*', 'two*']);
    await expect(lines).toHaveCount(0);
    await row(w, 'four').click();
    await w.locator('.dv-tab', { hasText: 'notes.txt' }).click();
    await expect(lines).toContainText('not saved yet first line', { timeout: 15_000 });
  });

  test('the marker is on the project on screen in all three looks of the list', async () => {
    test.setTimeout(150_000);
    const old = await savedBeforeTheUpdate();
    a = await launchApp({ home: old.home });
    const w = a.window;
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*']);
    for (const look of ['boxed', 'tree', 'column']) {
      const dialog = await openSettingsTab(w, 'appearance');
      await dialog.locator(`[data-list-look-option="${look}"]`).check();
      await expect(rail(w)).toHaveAttribute('data-list-look', look);
      await closeSettings(w);
      await row(w, 'four').click();
      await expect(project(w, 'beta').locator('[data-showing-mark]')).toBeVisible();
      await expect(rail(w).locator('[data-showing-mark]')).toHaveCount(1);
      if (process.env.SB_SHOT_2252) await rail(w).screenshot({ path: path.join(process.env.SB_SHOT_2252, `${look}-project.png`) });
      await row(w, 'loose').click();
      await expect(row(w, 'loose').locator('[data-showing-mark]')).toBeVisible();
      await expect(rail(w).locator('[data-showing-mark]')).toHaveCount(1);
      if (process.env.SB_SHOT_2252) await rail(w).screenshot({ path: path.join(process.env.SB_SHOT_2252, `${look}-home.png`) });
    }
    // ...and with the sessions listed across the top
    await w.locator('[data-placement="top"]').click();
    await expect(w.locator('[data-strip-pill] [data-showing-mark]')).toHaveCount(1, { timeout: 15_000 });
    await expect(w.locator('[data-showing-mark]')).toHaveCount(1);
    if (process.env.SB_SHOT_2252) await w.screenshot({ path: path.join(process.env.SB_SHOT_2252, 'strip.png') });
  });

  test('a pop-out window stays put through a switch, and docks back into its own project', async () => {
    skipPopoutOnLinux();
    test.setTimeout(150_000);
    const old = await savedBeforeTheUpdate();
    a = await launchApp({ home: old.home });
    let w = a.window;
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*']);

    await w
      .locator('.dv-groupview')
      .filter({ has: w.locator('.dv-tab', { hasText: 'four' }) })
      .getByTitle('Pop out into its own window')
      .click();
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(2);
    let popout = a.app.windows().find((p) => p !== w)!;
    await popout.waitForLoadState('domcontentloaded');
    await expect(popout.locator('.dv-tab', { hasText: 'four' })).toBeVisible({ timeout: 15_000 });
    await popout.evaluate(() => ((window as unknown as { mark: number }).mark = 7));
    await expect.poll(() => tabsOn(w)).toEqual(['three*']);

    for (const [title, tabs] of [['one', ['one*', 'two*']], ['three', ['three*']], ['two', ['one*', 'two*']]] as const) {
      await row(w, title).click();
      await expect.poll(() => tabsOn(w)).toEqual(tabs);
      expect(a.app.windows()).toHaveLength(2);
      // the same window, not one like it, and still with its session
      expect(await popout.evaluate(() => (window as unknown as { mark: number }).mark)).toBe(7);
      await expect(popout.locator('.dv-tab', { hasText: 'four' })).toBeVisible();
    }

    // a restart with it open, and alpha on screen: both are as they were
    await expectSaved(a.home, (ws) => workspacesOf(ws)?.showing === projectId(ws, 'alpha'), 'alpha on screen');
    await expectSaved(a.home, (ws) => (persistedLayout(ws).popoutGroups ?? []).length === 1, 'the pop-out');
    await a.close();
    a = await launchApp({ home: old.home });
    w = a.window;
    await expect.poll(() => a!.app.windows().length, { timeout: 25_000 }).toBe(2);
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['one*', 'two*']);
    popout = a.app.windows().find((p) => p !== w)!;
    await expect(popout.locator('.dv-tab', { hasText: 'four' })).toBeVisible({ timeout: 15_000 });
    await expect(project(w, 'alpha').locator('[data-showing-mark]')).toHaveCount(1);
    expect(await tabsOn(w)).toEqual(['one*', 'two*']);

    // docked back while alpha shows: alpha is left alone, and it is in beta
    const closed = popout.waitForEvent('close');
    await popout.getByTitle('Pop back into the main window').dispatchEvent('click');
    await closed;
    await expect.poll(() => tabsOn(w)).toEqual(['one*', 'two*']);
    await row(w, 'three').click();
    await expect.poll(async () => (await tabsOn(w)).join(' ').replace(/\*/g, '').split(/ \+ | /).sort()).toEqual(['four', 'three']);
  });
});

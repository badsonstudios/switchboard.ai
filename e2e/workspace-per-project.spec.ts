// A workspace for each project (issue 2252, DESIGN §5.40 part I), in the real app.
//
// The swap itself is unit-tested against a real dock (`grid-workspaces.test`).
// What only the app can show: that each way of going to a session switches and
// nothing else does, that a pop-out is not touched, that a session off screen
// keeps its feed, and that the workspace file from before the update is split
// once, kept as it was, and comes back the same after a restart.
import { test, expect, type Page } from '@playwright/test';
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
  rungOf,
  skipPopoutOnLinux,
  streamPrompter,
} from './fixtures/app';
import {
  rail,
  row,
  focused,
  project,
  addSession,
  openPm,
  screen,
  tabsOn,
  palette,
  workspacesOf,
  projectId,
  beforePath,
  savedBeforeTheUpdate,
  MOD,
} from './fixtures/two-projects';

/** what in the list has the mark of the workspace on screen: projects and sessions, by name */
const marked = (w: Page): Promise<string[]> =>
  rail(w).locator('[data-showing-mark]').evaluateAll((els) =>
    els
      .map((el) => el.closest('.rail-row')?.querySelector('[data-rail-title]') ?? el.closest('[data-project-header]')?.querySelector('[data-project-name]'))
      .map((name) => name?.textContent?.trim() ?? '?')
      .sort()
  );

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
    // (each of the two projects has its PM besides, which has not started)
    await expect(w.locator('nav .rail-row:not([data-pm])')).toHaveCount(5);
    await expect(w.locator('nav [data-project-card] .rail-row[data-pm="true"]')).toHaveCount(2);
    expect(fs.readFileSync(beforePath(old.home), 'utf8')).toBe(old.file);
    // the marker: on beta, which its sessions stand under, and nowhere else
    await expect.poll(() => marked(w)).toEqual(['beta']);

    // ── a row in the list goes to its project's workspace ──
    await row(w, 'two').click();
    await expect.poll(() => tabsOn(w)).toEqual(['one*', 'two*']);
    await expect(focused(w)).toHaveText(/two/);
    await expect.poll(() => marked(w)).toEqual(['alpha']);
    await row(w, 'loose').click();
    await expect.poll(() => tabsOn(w)).toEqual(['loose*']);
    await expect.poll(() => marked(w)).toEqual(['loose']);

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

    // ── the number keys count beta's own, its PM first, and never leave it ──
    await w.keyboard.press(`${MOD}+3`);
    await expect(focused(w)).toHaveText(/four/);
    await w.keyboard.press(`${MOD}+4`);
    await w.keyboard.press(`${MOD}+6`);
    await expect(focused(w)).toHaveText(/four/);
    await w.keyboard.press(`${MOD}+2`);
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
    // in the conversation: the card's header has the same words as its label, and
    // at Windows CI's 1008 px there is no room left for that
    const said = w.getByRole('region', { name: 'Conversation — one' }).getByText('said while on screen');
    await expect(said.first()).toBeVisible({ timeout: 25_000 });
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

  test('a maximized session is closed: what was folded for it is back, in this project and in one off screen (issue 2285)', async () => {
    test.setTimeout(180_000);
    const old = await savedBeforeTheUpdate();
    a = await launchApp({ home: old.home });
    let w = a.window;
    const close = async (title: string): Promise<void> => {
      w.once('dialog', (d) => void d.accept());
      await row(w, title).getByTitle('Close session').click();
      await expect(row(w, title)).toHaveCount(0, { timeout: 15_000 });
    };
    const maximize = (): Promise<void> => w.keyboard.press(`${MOD}+Shift+M`);
    const restart = async (): Promise<void> => {
      await a!.close();
      a = await launchApp({ home: old.home });
      w = a.window;
      await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*']);
    };
    await expect.poll(() => tabsOn(w), { timeout: 25_000 }).toEqual(['three*', 'four*']);

    // alpha gets a third session, and its first one maximized
    await row(w, 'one').click();
    await expect.poll(() => tabsOn(w)).toEqual(['one*', 'two*']);
    const one = (await w.evaluate(() => window.switchboard.sessions.cards())).find((c) => c.title === 'one')!;
    const extra = path.join(path.dirname(one.folder), 'extra');
    fs.mkdirSync(extra);
    await addSession(a, extra, true);
    await expect.poll(async () => (await tabsOn(w)).join(' ')).toContain('extra');
    await row(w, 'one').click();
    await expect(focused(w)).toHaveText(/one/);
    await maximize();
    await expect.poll(() => tabsOn(w)).toEqual(['one*']);

    // a FOLDED one of it is closed from beta: the maximize stands, and its undo works
    await row(w, 'three').click();
    await expect.poll(() => tabsOn(w)).toEqual(['three*', 'four*']);
    await close('extra');
    await row(w, 'one').click();
    await expect.poll(() => tabsOn(w)).toEqual(['one*']);
    await maximize();
    await expect.poll(() => tabsOn(w)).toEqual(['one*', 'two*']);
    await maximize();
    await expect.poll(() => tabsOn(w)).toEqual(['one*']);

    // the MAXIMIZED one is closed from beta, with a restart before it and one after
    await row(w, 'three').click();
    await expect.poll(() => tabsOn(w)).toEqual(['three*', 'four*']);
    await expectSaved(a.home, (ws) => JSON.stringify(workspacesOf(ws)?.kept).includes(`"maximized":"${one.cardId}"`), 'the maximize');
    await restart();
    expect(await rungOf(w, 'two')).toBe('collapsed');
    await close('one');
    await expect.poll(() => rungOf(w, 'two')).toBe('expanded');
    expect(await tabsOn(w)).toEqual(['three*', 'four*']);
    await expectSaved(a.home, (ws) => !JSON.stringify(workspacesOf(ws)?.kept).includes(one.cardId), 'alpha without it');
    await restart();
    // (to alpha by its PM: a click on two itself would bring it out whatever happened)
    await openPm(w, 'alpha');
    await expect.poll(async () => (await tabsOn(w)).join(' ')).toContain('two');

    // and in the project on screen: the other one is back, and not the PM's card
    await row(w, 'three').click();
    await expect.poll(() => tabsOn(w)).toEqual(['three*', 'four*']);
    await maximize();
    await expect.poll(() => tabsOn(w)).toEqual(['three*']);
    await close('three');
    await expect.poll(() => tabsOn(w)).toEqual(['four*']);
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
      // its sessions stand under it, so it says it for them
      await expect.poll(() => marked(w)).toEqual(['beta']);
      if (process.env.SB_SHOT_2252) await rail(w).screenshot({ path: path.join(process.env.SB_SHOT_2252, `${look}-project.png`) });
      await row(w, 'loose').click();
      await expect(row(w, 'loose').locator('[data-showing-mark]')).toBeVisible();
      await expect.poll(() => marked(w)).toEqual(['loose']);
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

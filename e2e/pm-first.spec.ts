// Every project has one PM, from the moment it is added, and it costs nothing
// until it is written to (issue 2254), in the real app.
//
// The units hold which session it is (`project-pm.test.ts`), its first message
// (`PmNotStarted.test.tsx`, `pm-sessions.test.ts`) and when its card comes up
// (`grid-workspaces.test.ts`). What only the real app can show: that opening a
// project puts it in the list with no process behind it; that looking at its
// card starts none; that the first message typed there does, and arrives; that
// two jobs run beside each other on its board; and what closing it, removing
// its project and a relaunch leave.
//
// The fake AI, no real turns. It calls no tools, so what a PM makes of a message
// is played through the production handler, as `fixtures/pm-job.ts` says.
import { test, expect, type Locator, type Page } from '@playwright/test';
import path from 'path';
import { expectSaved, launchApp, type LaunchedApp, pollAsync, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';
import { startJob } from './fixtures/pm-job';
import { teardown } from './fixtures/stream-session';
import { answerClosePm, addSession, makeRepo, openPm, openProject, pmMenu, pmRow, project, row, screen, tabsOn } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };

interface Card {
  cardId: string;
  title: string;
  liveId?: string;
  notStarted?: true;
}
const cards = (w: Page): Promise<Card[]> => w.evaluate(() => window.switchboard.sessions.cards());
const named = async (w: Page, title: string): Promise<Card | undefined> => (await cards(w)).find((c) => c.title === title);
const records = (w: Page) => w.evaluate(() => window.switchboard.pm.all());
const first = (w: Page): Locator => w.locator('[data-pm-first]');
const says = (w: Page, title: string): Locator => w.getByRole('region', { name: `Conversation — ${title}` });
const live = (w: Page, title: string): Promise<{ cardId: string; liveId: string }> =>
  pollAsync(async () => {
    const c = await named(w, title);
    return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
  }, `no live session for "${title}"`);

test.describe('a project’s PM (issue 2254)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('there when the project is added, not started; the first message starts it, and two jobs run side by side', async () => {
    test.setTimeout(180_000);
    const { repo } = makeRepo('shop', ['a']);
    const start = (a = await launchApp({ seedFolder: tempProjectFolder(), env: ENV }));
    const w = start.window;
    await expect(w.locator('nav .rail-row')).toHaveCount(1, { timeout: 25_000 });
    await openProject(a, repo);

    // ── in the list, under its project, and nothing runs ─────────────────────
    const { cardId } = (await named(w, 'PM: shop'))!;
    await expect(pmRow(w, 'shop').locator('[data-rail-open]')).toHaveAttribute('data-rail-open', cardId);
    await expect(pmRow(w, 'shop').locator('[data-rail-state]')).toHaveText('not started');
    await expect(project(w, 'shop').locator('.rail-row')).toHaveCount(1);
    await expect(project(w, 'shop').locator('[data-project-summary]')).toHaveText('idle');
    expect(await named(w, 'PM: shop')).toMatchObject({ notStarted: true });

    // ── the ways in to a job form are gone ───────────────────────────────────
    await expect(w.locator('[data-rail-add-buttons]')).not.toContainText('PM');
    await pmMenu(w, 'shop');
    // of the PM's own there is one: nobody has written to it, so it can be taken away (issue 2352)
    const ofThePm = w.locator('[data-rail-menu-item*="pm-"]');
    await expect.poll(() => ofThePm.evaluateAll((els) => els.map((e) => e.getAttribute('data-rail-menu-item')))).toEqual(['pm-remove']);
    await w.keyboard.press('Escape');

    // ── looking at its card starts none ──────────────────────────────────────
    await openPm(w, 'shop');
    await expect(first(w)).toBeVisible({ timeout: 15_000 });
    await expect(first(w)).toContainText('This PM has not started');
    expect(await tabsOn(w)).toEqual(['PM: shop*']);
    expect((await named(w, 'PM: shop'))?.liveId).toBeUndefined();
    await expect(first(w).locator('[data-pm-first-send]')).toBeDisabled();

    // ── typed, and gone away from: the words stay ────────────────────────────
    await first(w).locator('textarea').fill('Do tickets 12 and 13');
    await w.locator('nav .rail-row:not([data-pm])').locator('[data-rail-title]').click();
    await expect(first(w)).toBeHidden();
    await openPm(w, 'shop');
    await expect(first(w).locator('textarea')).toHaveValue('Do tickets 12 and 13', { timeout: 15_000 });

    // ── sent: it starts, with the words as its first message ─────────────────
    await first(w).locator('textarea').press('Enter');
    const pm = await live(w, 'PM: shop');
    await expect(first(w)).toHaveCount(0);
    await expect(says(w, 'PM: shop')).toContainText('Do tickets 12 and 13', { timeout: 25_000 });
    await expect(w.getByPlaceholder(/^Message PM: shop/)).toHaveValue('');
    expect((await named(w, 'PM: shop'))?.notStarted).toBeUndefined();
    // it knows it is the PM without a word of it in the conversation
    await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!system-prompt'), pm.liveId);
    await expect(says(w, 'PM: shop').getByText(/FAKE-SYSTEM:/).last()).toContainText('You are a PM of the project', { timeout: 25_000 });
    await expect(says(w, 'PM: shop')).toContainText('start_job');
    // a message is no job by itself
    expect((await records(w)).filter((r) => r.job)).toEqual([]);

    // ── new work: a job; more of it: another, beside the first ───────────────
    await startJob(a, pm, { words: 'Do tickets 12 and 13' });
    const told = await startJob(a, pm, { words: 'And the import tickets', instruction: 'wait for me before merging', typed: true });
    expect(told).toContain('wait for me before merging');
    await w.locator('[data-vtab="pm-board"]').click();
    const jobs = w.locator('[data-pm-job]');
    await expect(jobs).toHaveCount(2, { timeout: 15_000 });
    await expect(jobs.nth(0)).toContainText('Do tickets 12 and 13');
    await expect(jobs.nth(0).locator('[data-pm-instruction]')).toHaveCount(0);
    await expect(jobs.nth(1)).toContainText('And the import tickets');
    await expect(jobs.nth(1).locator('[data-pm-instruction]')).toContainText('wait for me before merging');
    await expect(w.locator('[data-pm-control="pause"]')).toHaveCount(1);

    // ── a relaunch: the same PM, and both jobs ───────────────────────────────
    await expectSaved(start.home, (ws) => JSON.stringify(ws).includes('And the import tickets'), 'both jobs');
    await start.close();
    a = await launchApp({ home: start.home, env: ENV });
    const again = a.window;
    await expect(pmRow(again, 'shop').locator('[data-rail-open]')).toHaveAttribute('data-rail-open', pm.cardId, { timeout: 25_000 });
    expect((await cards(again)).filter((c) => c.title === 'PM: shop').map((c) => c.cardId)).toEqual([pm.cardId]);
    expect((await records(again)).map((r) => [r.job?.text, r.also?.map((j) => j.text)])).toEqual([
      ['Do tickets 12 and 13', ['And the import tickets']],
    ]);
  });

  test('its card fills a project with nothing in it, closing it ends only its process, and it goes with its project only while unused', async () => {
    test.setTimeout(180_000);
    const { repo, dirs } = makeRepo('mill', ['one']);
    const other = makeRepo('barn', ['x']);
    a = await launchApp({ env: ENV });
    const w = a.window;
    await openProject(a, repo);
    await addSession(a, dirs[0]);
    await expect.poll(() => tabsOn(w)).toEqual(['one*']);
    w.on('dialog', (d) => void d.accept());

    // ── the last card closed: the PM's, alone and at full size, and it starts nothing ──
    await w.locator('.dv-tab .identity-tab').first().click({ button: 'middle' });
    await expect.poll(() => tabsOn(w), { timeout: 15_000 }).toEqual(['PM: mill*']);
    await expect(first(w)).toBeVisible();
    const [only] = await screen(w);
    const room = await w.locator('nav').first().evaluate((el) => innerWidth - el.getBoundingClientRect().right);
    expect(only.width).toBeGreaterThan(room * 0.9);
    expect(await named(w, 'PM: mill')).toMatchObject({ notStarted: true });

    // ── at work, then closed: the row, the conversation and the PM stay ──────
    await first(w).locator('textarea').fill('hello there');
    await first(w).locator('[data-pm-first-send]').click();
    const pm = await live(w, 'PM: mill');
    await expect(says(w, 'PM: mill')).toContainText('hello there', { timeout: 25_000 });
    await pmMenu(w, 'mill', 'close');
    await answerClosePm(w, 'keep');
    await expect.poll(async () => (await named(w, 'PM: mill'))?.liveId, { timeout: 15_000 }).toBeUndefined();
    expect((await named(w, 'PM: mill'))?.cardId).toBe(pm.cardId);
    // looking at it is not starting it (issue 2256)
    await openPm(w, 'mill');
    const closed = w.getByTestId('card-overlay');
    await expect(closed).toBeVisible({ timeout: 15_000 });
    expect((await named(w, 'PM: mill'))?.liveId).toBeUndefined();
    await closed.getByRole('button', { name: 'Open this PM again' }).click();
    await live(w, 'PM: mill');
    await expect(says(w, 'PM: mill')).toContainText('hello there', { timeout: 25_000 });

    // ── a project taken off the list: a PM nobody wrote to goes with it ──────
    await openProject(a, other.repo);
    await openPm(w, 'barn');
    await expect(first(w)).toBeVisible({ timeout: 15_000 });
    const remove = async (name: string): Promise<void> => {
      await project(w, name).locator('[data-project-menu]').click();
      await w.getByTestId('project-menu').getByRole('menuitem', { name: 'Remove project from the list' }).click();
      await expect(project(w, name)).toHaveCount(0, { timeout: 15_000 });
    };
    await remove('barn');
    await expect(row(w, 'PM: barn')).toHaveCount(0, { timeout: 15_000 });
    await expect(first(w)).toHaveCount(0);
    await expect(w.locator('.dv-tab').filter({ hasText: 'PM: barn' })).toHaveCount(0);
    // one that has worked is a session of the user's, and stays
    await remove('mill');
    await expect(row(w, 'PM: mill')).toBeVisible();
    expect((await named(w, 'PM: mill'))?.cardId).toBe(pm.cardId);
  });

  test('its first message can be sent from a window of its own', async () => {
    skipPopoutOnLinux();
    test.setTimeout(120_000);
    const { repo } = makeRepo('kiln', ['a']);
    a = await launchApp({ env: ENV });
    const w = a.window;
    await openProject(a, repo);
    await openPm(w, 'kiln');
    await expect(first(w)).toBeVisible({ timeout: 15_000 });
    await w.locator('.dv-tab .identity-tab').filter({ hasText: 'PM: kiln' }).click({ button: 'right' });
    await w.getByTestId('tab-menu').getByRole('menuitem', { name: 'Pop out to a new window', exact: true }).click();
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(2);
    const popout = a.app.windows().find((p) => p !== w)!;
    await expect(first(popout)).toBeVisible({ timeout: 15_000 });
    await first(popout).locator('textarea').fill('from out here');
    await first(popout).locator('textarea').press('Enter');
    await live(w, 'PM: kiln');
    await expect(says(popout, 'PM: kiln')).toContainText('from out here', { timeout: 25_000 });
    expect(path.basename((await w.evaluate(() => window.switchboard.projects.list()))[0].primaryPath)).toBe('kiln');
  });
});

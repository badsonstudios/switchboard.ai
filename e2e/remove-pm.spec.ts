// Removing a PM (issue 2380), and a PM the user closed that stays closed (issue
// 2316), in the real app.
//
// What may be removed, what the question says and the three ways in which a closed
// PM came back are the units' (`project-pm.test`, `ClosePmDialog.test`,
// `SessionGrid.restored-start.test`, `hand-to-pm.test`). What only the real app can
// show: that the MOUSE reaches the ✕ of a PM's row in all three looks; that the row
// is gone at once and after a restart, with nothing of the PM left in the saved
// file; that its conversation opens from the history as a plain session; and the
// same for a PM in a window of its own.
//
// The fake AI, no real turns.
import { test, expect, type Locator, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import {
  closeSettings,
  expectSaved,
  launchApp,
  type LaunchedApp,
  openSettingsTab,
  pollAsync,
  readWorkspaceFile,
  skipPopoutOnLinux,
  uiValue,
  writeWorkspaceFile,
} from './fixtures/app';
import { startJob, writeReport } from './fixtures/pm-job';
import { BILLING, LOOSE, PMS, savedSeveralPms, SEVERAL_ENV, SHOP } from './fixtures/several-pms';
import { teardown } from './fixtures/stream-session';
import { addSession, answerClosePm, makeRepo, openPm, openProject, pmMenu, pmRow, project, rail, row } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };
/** `slugForCwd`, restated: see `session-history.spec.ts` */
const slug = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();

const cards = (w: Page) => w.evaluate(() => window.switchboard.sessions.cards());
const named = async (w: Page, title: string) => (await cards(w)).find((c) => c.title === title);
const liveOf = async (w: Page, title: string): Promise<string | undefined> => (await named(w, title))?.liveId;
const first = (w: Page): Locator => w.locator('[data-pm-first] textarea');
const says = (w: Page, title: string): Locator => w.getByRole('region', { name: `Conversation — ${title}` });
const question = (w: Page): Locator => w.getByTestId('close-pm');
const closedCard = (w: Page): Locator => w.getByTestId('card-overlay').filter({ hasText: 'This PM is closed' });
const rowOf = (w: Page, id: string): Locator => rail(w).locator(`.rail-row:has([data-rail-open="${id}"])`);

/** Where the saved file still names this card: nowhere, once it is gone. */
function placesOf(home: string, id: string): string[] {
  const at: string[] = [];
  const walk = (v: unknown, where: string): void => {
    if (typeof v === 'string' && v.includes(id)) at.push(where);
    if (typeof v === 'object' && v) {
      for (const [k, x] of Object.entries(v)) {
        if (k.includes(id)) at.push(`${where}.${k}`);
        walk(x, `${where}.${k}`);
      }
    }
  };
  walk(readWorkspaceFile(home), '');
  return at;
}
const nothingLeft = (home: string, id: string): Promise<void> => expect.poll(() => placesOf(home, id), { timeout: 10_000 }).toEqual([]);

async function begin(w: Page, name: string): Promise<{ cardId: string; liveId: string }> {
  await openPm(w, name);
  await first(w).fill('hello there');
  await first(w).press('Enter');
  const pm = await pollAsync(async () => {
    const c = await named(w, `PM: ${name}`);
    return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
  }, 'the PM to run');
  await expect(says(w, `PM: ${name}`)).toContainText('hello there', { timeout: 25_000 });
  return pm;
}

/** The mouse goes to the row, then to where its ✕ is, and presses there: whatever lies on top gets it. */
async function clickTheX(w: Page, id: string): Promise<void> {
  await rowOf(w, id).locator('[data-rail-title]').hover();
  const x = (await rowOf(w, id).locator('[data-row-actions] .rail-x').boundingBox())!;
  await w.mouse.move(x.x + x.width / 2, x.y + x.height / 2, { steps: 5 });
  // it comes up a beat late, so that a click on the row is not a click on it
  await w.waitForTimeout(300);
  await w.mouse.down();
  await w.mouse.up();
}

test.describe('removing a PM (issue 2380)', () => {
  let a: LaunchedApp | undefined;
  const alerts: string[] = [];
  test.beforeEach(() => void (alerts.length = 0));
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });
  const launch = async (home?: string, env: Record<string, string> = ENV): Promise<Page> => {
    a = await launchApp({ ...(home ? { home } : {}), env });
    a.window.on('dialog', (d) => {
      alerts.push(d.message());
      void d.accept();
    });
    return a.window;
  };

  test('the ✕ of its row asks what is meant, in all three looks; one with a job open stays, and one from an older version goes for good', async () => {
    test.setTimeout(180_000);
    const saved = await savedSeveralPms();
    const id = saved.id(PMS.release);
    // as 0.9.1 left it: the user had closed this one, and nothing takes its jobs' place
    const file = readWorkspaceFile(saved.home) as unknown as { ui?: Record<string, unknown>; pmRecords?: { cardId: string }[]; sessions: { id: string }[] };
    // it had worked: there is a conversation to say something about
    file.sessions = file.sessions.map((s) => (s.id === id ? { ...s, nativeSessionId: 'a5c3b1d2-0000-4000-8000-000000002380' } : s));
    file.ui = { ...file.ui, presentation: { ...(file.ui?.presentation as object), [id]: { ladder: 'hidden', keptClosed: true } } };
    file.pmRecords = file.pmRecords?.filter((r) => r.cardId !== id);
    writeWorkspaceFile(saved.home, file);
    let w = await launch(saved.home, SEVERAL_ENV);
    await expect(rowOf(w, id)).toBeVisible({ timeout: 25_000 });

    for (const look of ['boxed', 'tree', 'column']) {
      const settings = await openSettingsTab(w, 'appearance');
      await settings.locator(`[data-list-look-option="${look}"]`).check();
      await closeSettings(w);
      await expect(rail(w)).toHaveAttribute('data-list-look', look);
      for (const name of [PMS.release, BILLING]) {
        await clickTheX(w, saved.id(name));
        await expect(question(w), `${look}, ${name}`).toContainText(`${name} is not running`);
        await expect(question(w).locator('[data-close-pm="keep"]')).toBeFocused();
        await w.keyboard.press('Escape');
        await expect(question(w)).toHaveCount(0);
      }
    }
    expect((await cards(w)).filter((c) => c.liveId && [PMS.release, BILLING].includes(c.title))).toEqual([]);

    // ── one with a job open: why not, and what to do ─────────────────────────
    await clickTheX(w, saved.id(PMS.builds));
    await expect(question(w).locator('[data-close-pm="remove"]')).toBeDisabled();
    await expect(question(w).locator('[data-close-pm-block]')).toContainText('tell it to cancel what is left');
    await answerClosePm(w, 'cancel');

    // ── the closed one, from its card: what the card says, and then it is gone ─
    await rowOf(w, id).locator('[data-rail-title]').click();
    await expect(closedCard(w)).toBeVisible({ timeout: 15_000 });
    await expect(closedCard(w).getByRole('button')).toHaveText(['Open this PM again', 'Remove this PM']);
    expect(await liveOf(w, PMS.release)).toBeUndefined();
    await closedCard(w).getByRole('button', { name: 'Remove this PM' }).click();
    await expect(question(w)).toContainText('every file, branch and worktree');
    await answerClosePm(w, 'remove');
    await expect(rowOf(w, id)).toHaveCount(0);
    await expect(closedCard(w)).toHaveCount(0);
    await expect(rowOf(w, saved.id(PMS.builds))).toBeVisible();

    // ── across the top it is gone too ────────────────────────────────────────
    // the next card comes forward first: the list of a project closes when that changes
    await expect(w.locator('.dv-active-tab').filter({ hasText: PMS.builds })).toBeVisible();
    await w.locator('[data-placement="top"]').click();
    await w.getByTestId('sessions-strip').locator(`[data-strip-project="${saved.project(SHOP)}"]`).click();
    const shown = w.locator('.rail-row [data-rail-title]').filter({ visible: true });
    await expect(shown.filter({ hasText: PMS.builds })).toHaveCount(1);
    await expect(shown.filter({ hasText: PMS.release })).toHaveCount(0);
    await w.keyboard.press('Escape');

    // ── ...and after a restart, with nothing of it left in the saved file ────
    await expectSaved(saved.home, (ws) => !(ws.sessions ?? []).some((s) => s.id === id), 'that it is gone');
    await a!.close();
    w = await launch(saved.home, SEVERAL_ENV);
    await expect.poll(async () => (await cards(w)).map((c) => c.title), { timeout: 25_000 }).toContain(LOOSE);
    expect((await cards(w)).map((c) => c.cardId)).not.toContain(id);
    await nothingLeft(saved.home, id);
    expect(alerts).toEqual([]);
  });

  test('closed for now it stays; removed, its conversation opens from the history as a plain session, and the project has no PM', async () => {
    test.setTimeout(240_000);
    const { repo } = makeRepo('mill', ['wheel']);
    let w = await launch();
    const { home } = a!;
    await openProject(a!, repo);
    const pm = await begin(w, 'mill');
    await startJob(a!, pm, { words: 'Grease the axle' });
    const tool = (name: string, input: unknown): Promise<{ ok: boolean; reason?: string }> =>
      a!.app.evaluate(
        (_e, [n, caller, i]) =>
          (globalThis as unknown as { __switchboardPm: Record<string, (c: string, i: unknown) => Promise<{ ok: boolean; reason?: string }>> }).__switchboardPm[n](caller, i),
        [name, pm.liveId, input] as const
      );
    expect(await tool('addItems', { items: [{ id: '5', title: 'The axle' }] })).toMatchObject({ ok: true });

    // ── the menu, with the job open: it stays ────────────────────────────────
    await pmMenu(w, 'mill', 'pm-remove');
    await expect(question(w)).toContainText('PM: mill cannot be removed yet');
    await expect(question(w).locator('[data-close-pm="remove"]')).toHaveCount(0);
    await answerClosePm(w, 'cancel');
    expect(await tool('endItem', { item: '5', ending: 'done' })).toMatchObject({ ok: true });
    await writeReport(a!, pm);
    const box = w.getByPlaceholder(/^Message .+…$/);
    await box.fill('Mind the cat');

    // ── closed for now: the row stays, and the next app starts none ──────────
    await pmMenu(w, 'mill', 'close');
    await expect(question(w)).toContainText('Close PM: mill?');
    await answerClosePm(w, 'keep');
    await expect.poll(() => liveOf(w, 'PM: mill'), { timeout: 15_000 }).toBeUndefined();
    await expect(pmRow(w, 'mill')).toBeVisible();
    await expectSaved(home, (ws) => (uiValue(ws, 'presentation') as Record<string, { keptClosed?: boolean }> | undefined)?.[pm.cardId]?.keptClosed === true, 'that it was closed');
    const conversation = (await named(w, 'PM: mill'))!.conversation!.id;
    await a!.close();
    w = await launch(home);
    await openPm(w, 'mill');
    await expect(closedCard(w)).toBeVisible({ timeout: 25_000 });
    await expect(closedCard(w)).not.toContainText('Resume');
    expect(await liveOf(w, 'PM: mill')).toBeUndefined();

    // ── opened again it goes on, and is removed while it runs ────────────────
    await closedCard(w).getByRole('button', { name: 'Open this PM again' }).click();
    await expect.poll(() => liveOf(w, 'PM: mill'), { timeout: 25_000 }).toBeTruthy();
    await pmMenu(w, 'mill', 'pm-remove');
    await expect(question(w).locator('[data-close-pm-lost]')).toContainText('Mind the cat');
    await expect(question(w)).toContainText('Its finished job leaves the board.');
    await answerClosePm(w, 'remove');
    await expect(project(w, 'mill').locator('[data-project-no-pm]')).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => (await cards(w)).length).toBe(0);
    expect(await w.evaluate(() => window.switchboard.pm.all())).toEqual([]);
    expect((await w.evaluate(() => window.switchboard.sessions.summaries())).filter((s) => !s.exited)).toEqual([]);
    await expect(w.locator('.dv-tab', { hasText: 'PM: mill' })).toHaveCount(0);
    // the readable copy of its job is where the question says
    const jobs = path.join(await a!.app.evaluate(({ app }) => app.getPath('userData')), 'pm-sessions', 'jobs');
    expect(fs.readdirSync(jobs).map((f) => fs.readFileSync(path.join(jobs, f), 'utf8')).join()).toContain('# Job: Grease the axle');

    // ── its conversation, from the history, in a session of the user's own ───
    const dir = path.join(home, '.claude', 'projects', slug(repo));
    fs.mkdirSync(dir, { recursive: true });
    // (the fake AI writes none; this is what the real one leaves on the disk)
    const line = { type: 'user', isSidechain: false, cwd: repo, message: { role: 'user', content: 'what the PM was told' }, uuid: 'u1' };
    fs.writeFileSync(path.join(dir, `${conversation}.jsonl`), `${JSON.stringify(line)}\n`);
    await addSession(a!, repo);
    await w.locator('[data-testid="card-history"]').first().click();
    const past = w.locator('[data-history-row]').filter({ hasText: 'what the PM was told' });
    await expect(past).toHaveCount(1, { timeout: 15_000 });
    await past.click();
    await expect.poll(async () => (await cards(w)).map((c) => c.conversation?.id), { timeout: 25_000 }).toEqual([conversation]);
    await expect(w.locator('[data-vtab="pm-board"]')).toHaveCount(0);

    // ── and all of that after a restart ──────────────────────────────────────
    await expectSaved(home, (ws) => ws.projects?.[0]?.pms?.length === 0, 'a project with no PM');
    await nothingLeft(home, pm.cardId);
    await a!.close();
    w = await launch(home);
    await expect(project(w, 'mill').locator('[data-project-no-pm]')).toBeVisible({ timeout: 25_000 });
    expect((await cards(w)).map((c) => c.title)).toEqual([path.basename(repo)]);
    expect(alerts).toEqual([]);
  });

  // 0.9.0 named one PM for each project, and 0.9.1 has a list of them
  test('a closed PM in a file from 0.9.0 is shown closed, and can be removed', async () => {
    test.setTimeout(120_000);
    const { repo, dirs } = makeRepo('barn', ['door']);
    let w = await launch();
    const { home } = a!;
    await openProject(a!, repo);
    const pm = await begin(w, 'barn');
    await addSession(a!, dirs[0], true);
    await expectSaved(home, (ws) => (ws.sessions ?? []).length === 2, 'the PM and a session');
    await a!.close();
    const ws = readWorkspaceFile(home) as unknown as { ui: Record<string, unknown>; projects: Record<string, unknown>[] };
    ws.projects = ws.projects.map((p) => ({ ...p, pms: undefined, pm: pm.cardId }));
    ws.ui = { ...ws.ui, presentation: { [pm.cardId]: { ladder: 'hidden', keptClosed: true } } };
    writeWorkspaceFile(home, ws);

    w = await launch(home);
    await openPm(w, 'barn');
    await expect(closedCard(w)).toBeVisible({ timeout: 25_000 });
    expect(await liveOf(w, 'PM: barn')).toBeUndefined();
    await closedCard(w).getByRole('button', { name: 'Remove this PM' }).click();
    await answerClosePm(w, 'remove');
    await expect(project(w, 'barn').locator('[data-project-no-pm]')).toBeVisible({ timeout: 15_000 });
    await expect(row(w, 'door')).toBeVisible();
    await expectSaved(home, (f) => f.projects?.[0]?.pms?.length === 0 && (f.sessions ?? []).length === 1, 'a project with no PM');
    expect(alerts).toEqual([]);
  });

  // Exit asks about work under way and unsaved files, and by then the other windows
  // are closing: that is not the user closing the PM (issue 2316).
  test('a PM in a window of its own, and an exit that was cancelled: nobody closed the PM', async () => {
    skipPopoutOnLinux();
    test.setTimeout(180_000);
    const { repo } = makeRepo('loom', ['thread']);
    const w = await launch(undefined, { ...ENV, SWITCHBOARD_NO_QUIT_CONFIRM: '' });
    const { home } = a!;
    // the person at the question: Cancel, and what it asked
    await a!.app.evaluate(({ dialog }) => {
      const g = globalThis as unknown as { asked: string[] };
      g.asked = [];
      dialog.showMessageBoxSync = (...args: unknown[]) => {
        g.asked.push(String((args[args.length - 1] as { message?: string }).message));
        return 1;
      };
    });
    const asked = (): Promise<string[]> => a!.app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked);
    const shown = (): { keptClosed?: boolean } | undefined =>
      (uiValue(readWorkspaceFile(home), 'presentation') as Record<string, { keptClosed?: boolean }> | undefined)?.[pm.cardId];
    const popOut = async (): Promise<Page> => {
      await w.locator('.dv-tab .identity-tab').filter({ hasText: 'PM: loom' }).click({ button: 'right' });
      await w.getByTestId('tab-menu').getByRole('menuitem', { name: 'Pop out to a new window', exact: true }).click();
      await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(2);
      return a!.app.windows().find((p) => p !== w)!;
    };
    await openProject(a!, repo);
    const pm = await begin(w, 'loom');
    const popout = await popOut();
    const box = popout.getByPlaceholder(/^Message .+…$/);
    await box.fill('!hang');
    await box.press('Enter');
    await expect.poll(async () => (await named(w, 'PM: loom'))?.status, { timeout: 15_000 }).toBe('working');

    await a!.app.evaluate(({ app }) => app.quit());
    await expect.poll(asked, { timeout: 15_000 }).toHaveLength(1);
    expect((await asked())[0]).toContain('PM: loom');
    // its window went all the same, and its session with it
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(1);
    await expect.poll(() => liveOf(w, 'PM: loom'), { timeout: 15_000 }).toBeUndefined();
    // long enough for the mark to be there, if it were coming
    await w.waitForTimeout(2_000);
    expect(shown()?.keptClosed ?? false).toBe(false);

    // ── the user closes the next one with its own ✕: that does count ─────────
    await openPm(w, 'loom');
    const again = closedCard(w).getByRole('button', { name: 'Open this PM again' });
    await expect(again.or(w.getByPlaceholder(/^Message .+…$/)).first()).toBeVisible({ timeout: 15_000 });
    if (await again.isVisible()) await again.click();
    await expect.poll(() => liveOf(w, 'PM: loom'), { timeout: 25_000 }).toBeTruthy();
    await popOut();
    await a!.app.evaluate(({ BrowserWindow }) => {
      const [main] = BrowserWindow.getAllWindows().sort((x, y) => x.id - y.id);
      for (const win of BrowserWindow.getAllWindows()) if (win !== main) win.close();
    });
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(1);
    await expect.poll(() => shown()?.keptClosed, { timeout: 15_000 }).toBe(true);
    // its row says what its card says
    await expect(pmRow(w, 'loom').locator('[data-rail-state]')).toHaveText('closed');

    // so that this app can go
    await a!.app.evaluate(() => void (process.env.SWITCHBOARD_NO_QUIT_CONFIRM = '1'));
    expect(alerts).toEqual([]);
  });

  test('a PM in a window of its own: closing that window closes the PM, for the next app too; its tab there can remove it', async () => {
    skipPopoutOnLinux();
    test.setTimeout(240_000);
    const { repo, dirs } = makeRepo('kiln', ['pot']);
    let w = await launch();
    const { home } = a!;
    await openProject(a!, repo);
    await addSession(a!, dirs[0]);
    const pm = await begin(w, 'kiln');
    const popOut = async (): Promise<Page> => {
      await w.locator('.dv-tab .identity-tab').filter({ hasText: 'PM: kiln' }).click({ button: 'right' });
      await w.getByTestId('tab-menu').getByRole('menuitem', { name: 'Pop out to a new window', exact: true }).click();
      await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(2);
      const popout = a!.app.windows().find((p) => p !== w)!;
      await expect(says(popout, 'PM: kiln')).toBeVisible({ timeout: 15_000 });
      return popout;
    };
    const kept = (is: boolean): Promise<void> =>
      expectSaved(home, (ws) => ((uiValue(ws, 'presentation') as Record<string, { keptClosed?: boolean }> | undefined)?.[pm.cardId]?.keptClosed === true) === is, `closed by the user: ${is}`);

    // ── the app goes with the window open: that is not closing the PM ────────
    await popOut();
    await kept(false);
    await a!.close();
    w = await launch(home);
    await kept(false);
    await expect.poll(() => liveOf(w, 'PM: kiln'), { timeout: 25_000 }).toBeTruthy();
    await expect.poll(() => a!.app.windows().length, { timeout: 25_000 }).toBe(2);

    // ── the user closes it: the PM is closed, now and in the next app ────────
    const again = a!.app.windows().find((p) => p !== w)!;
    const gone = again.waitForEvent('close');
    await again.evaluate(() => window.close()).catch(() => undefined);
    await gone;
    await expect.poll(() => liveOf(w, 'PM: kiln'), { timeout: 15_000 }).toBeUndefined();
    await kept(true);
    await a!.close();
    w = await launch(home);
    await row(w, 'pot').locator('[data-rail-title]').click();
    await expect.poll(() => liveOf(w, 'pot'), { timeout: 25_000 }).toBeTruthy();
    await openPm(w, 'kiln');
    await expect(closedCard(w)).toBeVisible({ timeout: 15_000 });
    expect(await liveOf(w, 'PM: kiln')).toBeUndefined();

    // ── opened, popped out, and removed from its own window ──────────────────
    await closedCard(w).getByRole('button', { name: 'Open this PM again' }).click();
    await expect.poll(() => liveOf(w, 'PM: kiln'), { timeout: 25_000 }).toBeTruthy();
    const popout = await popOut();
    await popout.locator('.dv-tab .identity-tab').click({ button: 'middle' });
    await expect(question(popout)).toContainText('Close PM: kiln?', { timeout: 15_000 });
    await expect(question(w)).toHaveCount(0);
    await popout.locator('[data-close-pm="remove"]').click();
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(1);
    await expect(project(w, 'kiln').locator('[data-project-no-pm]')).toBeVisible({ timeout: 15_000 });
    expect((await cards(w)).map((c) => c.title)).toEqual(['pot']);
    expect(alerts).toEqual([]);
  });
});

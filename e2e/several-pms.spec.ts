// A project with any number of PMs (issue 2352), in the real app.
//
// The units hold which sessions are a project's PMs and what may change that
// (`project-pm.test.ts`), what one PM is refused because of another
// (`item-clash.test.ts`, `started-sessions-pm.test.ts`) and how the list draws
// them (`SessionsRail.several-pms.test.tsx`). What only the real app can show:
// two PMs made and started by hand, each with a job and a worker session at work
// at the same time; both there after the app was closed in the middle; a session
// that is made a PM and a plain one again with its conversation and its board; a
// project whose last PM was taken away still without one after a relaunch.
//
// The fake AI, no real turns: what a PM makes of a message is played through the
// production handlers, as `fixtures/pm-job.ts` says.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import path from 'path';
import { expectSaved, launchApp, type LaunchedApp, pollAsync } from './fixtures/app';
import { startJob, writeReport } from './fixtures/pm-job';
import { teardown } from './fixtures/stream-session';
import { addSession, makeRepo, openPm, openProject, pmMenu, project, row, sessionRow } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };

interface Answer {
  ok: boolean;
  reason?: string;
}
interface Live {
  cardId: string;
  liveId: string;
}

const cards = (w: Page) => w.evaluate(() => window.switchboard.sessions.cards());
const named = async (w: Page, title: string) => (await cards(w)).find((c) => c.title === title);
const live = (w: Page, title: string): Promise<Live> =>
  pollAsync(async () => {
    const c = await named(w, title);
    return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
  }, `no live session for "${title}"`);
const first = (w: Page): Locator => w.locator('[data-pm-first] textarea');
const says = (w: Page, title: string): Locator => w.getByRole('region', { name: `Conversation — ${title}` });
const show = (w: Page, title: string): Promise<void> => row(w, title).locator('[data-rail-title]').click();
const records = (w: Page) => w.evaluate(() => window.switchboard.pm.all());

async function menuOf(w: Page, title: string, item: string): Promise<Locator> {
  await row(w, title).click({ button: 'right' });
  await expect(w.locator('[data-rail-menu-item="rename"]')).toBeVisible();
  return w.locator(`[data-rail-menu-item="${item}"]`);
}

/** Click a PM's own row (the project has several) and write to it, which starts it. */
async function begin(w: Page, title: string, words: string): Promise<Live> {
  await show(w, title);
  await expect(first(w)).toBeVisible({ timeout: 15_000 });
  await first(w).fill(words);
  await first(w).press('Enter');
  const pm = await live(w, title);
  await expect(says(w, title)).toContainText(words, { timeout: 25_000 });
  return pm;
}

/** + PM in the project's ⋯ menu. */
async function addPm(w: Page, name: string, ask: { name: string; worktree?: string }): Promise<void> {
  await project(w, name).locator('[data-project-menu]').click();
  await w.locator('[data-group-menu-item="add-pm"]').click();
  await fillPm(w, ask);
}
async function fillPm(w: Page, ask: { name: string; worktree?: string }): Promise<void> {
  const dlg = w.getByTestId('new-pm');
  await dlg.locator('[data-new-pm-name]').fill(ask.name);
  if (ask.worktree) await dlg.locator('[data-new-pm-folder]').selectOption({ label: ask.worktree });
  await dlg.locator('[data-new-pm-add]').click();
  await expect(dlg).toHaveCount(0, { timeout: 15_000 });
}

test.describe('several PMs in a project (issue 2352)', () => {
  let a: LaunchedApp | undefined;
  const alerts: string[] = [];
  test.beforeEach(() => void (alerts.length = 0));
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });
  const launch = async (home?: string): Promise<Page> => {
    a = await launchApp({ ...(home ? { home } : {}), env: ENV });
    a.window.on('dialog', (d) => {
      if (d.type() === 'alert') alerts.push(d.message());
      void d.accept();
    });
    return a.window;
  };
  const start = (from: string, args: Record<string, unknown>): Promise<Answer> =>
    a!.app.evaluate(
      (_e, [caller, input]) =>
        (
          globalThis as unknown as { __switchboardStartSession: (c: string, i: Record<string, unknown>) => Promise<Answer> }
        ).__switchboardStartSession(caller, input),
      [from, args] as const
    );
  const tool = (name: string, from: string, args: Record<string, unknown>): Promise<Answer> =>
    a!.app.evaluate(
      (_e, [t, caller, input]) =>
        (globalThis as unknown as { __switchboardPm: Record<string, (c: string, i: unknown) => Answer> }).__switchboardPm[t](caller, input),
      [name, from, args] as const
    );
  const must = async (name: string, from: string, args: Record<string, unknown>): Promise<void> => {
    const r = await tool(name, from, args);
    expect(r.ok, `${name}: ${r.reason}`).toBe(true);
  };

  test('two PMs run a job each at the same time, neither gets what the other has, and a restart in the middle keeps both', async () => {
    test.setTimeout(240_000);
    const { repo } = makeRepo('shop', ['x']);
    const tree = (name: string): string => {
      const dir = path.join(path.dirname(repo), `shop-wt-${name}`);
      execFileSync('git', ['worktree', 'add', '-q', '-b', `feat/${name}`, dir], { cwd: repo, stdio: 'ignore', windowsHide: true });
      return dir;
    };
    const alpha = tree('alpha');
    const beta = tree('beta');
    tree('office');
    let w = await launch();
    await openProject(a!, repo);

    // ── a second PM, in a worktree: each has a row, and neither has started ───
    await addPm(w, 'shop', { name: 'Billing', worktree: 'feat/office' });
    await expect(project(w, 'shop').locator('[data-project-pms]')).toHaveAttribute('data-project-pms', '2', { timeout: 15_000 });
    await expect(row(w, 'PM: shop')).toBeVisible();
    await expect(row(w, 'Billing')).toBeVisible();
    expect((await cards(w)).map((c) => [c.title, c.liveId ?? 'none']).sort()).toEqual([
      ['Billing', 'none'],
      ['PM: shop', 'none'],
    ]);

    // ── both started, with a job and a worker session each, at the same time ──
    const shop = await begin(w, 'PM: shop', 'Do ticket 12');
    const billing = await begin(w, 'Billing', 'Do the invoices');
    await startJob(a!, shop, { words: 'Do ticket 12' });
    await startJob(a!, billing, { words: 'Do the invoices' });
    const link = 'https://example.com/shop/issues/12';
    await must('addItems', shop.liveId, { items: [{ id: '12', title: 'Fix the till', link }] });
    await must('addItems', billing.liveId, {
      items: [{ id: '20', title: 'Print invoices' }, { id: 'till', title: 'The till again', link }, { id: '21', title: 'Send invoices' }],
    });
    const one = await start(shop.liveId, { folder: alpha, prompt: 'Do 12', name: 'W-till', item: '12' });
    expect(one.ok, one.reason).toBe(true);
    const two = await start(billing.liveId, { folder: beta, prompt: 'Do 20', name: 'W-print', item: '20' });
    expect(two.ok, two.reason).toBe(true);
    const till = await live(w, 'W-till');
    await live(w, 'W-print');
    expect((await live(w, 'PM: shop')).cardId).toBe(shop.cardId);
    // each one's work under its own row
    const under = (pm: Live, worker: string): Locator =>
      w.locator(`[data-pm-block="${pm.cardId}"] [data-rail-open][aria-label*="${worker}"]`);
    await expect(under(shop, 'W-till')).toBeVisible();
    await expect(under(shop, 'W-print')).toHaveCount(0);
    await expect(under(billing, 'W-print')).toBeVisible();
    await expect(under(billing, 'W-till')).toHaveCount(0);

    // ── what one has at work, the other does not get, and is told whose it is ──
    const ticket = await start(billing.liveId, { prompt: 'Do the till', name: 'W-again', item: 'till', branch: 'feat/again' });
    expect(ticket.ok).toBe(false);
    expect(ticket.reason).toContain('the PM "PM: shop" of this project is at work on that ticket already, as its item "12" (Fix the till)');
    const folder = await start(billing.liveId, { folder: alpha, prompt: 'Do 21', name: 'W-send', item: '21' });
    expect(folder.ok).toBe(false);
    expect(folder.reason).toContain('the PM "PM: shop" of this project has');
    expect(await named(w, 'W-again')).toBeUndefined();
    expect(await named(w, 'W-send')).toBeUndefined();

    // ── a PM with a job open stays one ───────────────────────────────────────
    await expect(await menuOf(w, 'Billing', 'pm-unmake')).toBeDisabled();
    await w.keyboard.press('Escape');

    // ── the app is closed in the middle, and opened again ────────────────────
    await must('setItemStage', till.liveId, { stage: 'QA' });
    const { home } = a!;
    await expectSaved(home, (ws) => JSON.stringify(ws).includes('"stage":"QA"'), 'the item at QA');
    await a!.close();
    w = await launch(home);
    await expect(project(w, 'shop').locator('[data-project-pms]')).toHaveAttribute('data-project-pms', '2', { timeout: 25_000 });
    await expect(row(w, 'PM: shop')).toBeVisible();
    await expect(row(w, 'Billing')).toBeVisible();
    expect((await w.evaluate(() => window.switchboard.projects.list())).map((p) => p.pms)).toEqual([[shop.cardId, billing.cardId]]);
    const back = await records(w);
    const board = (cardId: string) => {
      const job = back.find((r) => r.cardId === cardId)?.job;
      return [job?.text, job?.state, job?.items.map((i) => [i.id, i.stage, i.sessions.map((s) => s.name)])];
    };
    expect(back).toHaveLength(2);
    expect(board(shop.cardId)).toEqual(['Do ticket 12', 'running', [['12', 'QA', ['W-till']]]]);
    expect(board(billing.cardId)).toEqual([
      'Do the invoices',
      'running',
      [['20', 'Working', ['W-print']], ['till', 'Queued', []], ['21', 'Queued', []]],
    ]);

    // ── ...and both go on: a worker session of each moves its own item ───────
    for (const [name, stage] of [['W-till', 'PR'], ['W-print', 'QA']] as const) {
      await sessionRow(w, name).locator('[data-rail-title]').click();
      await must('setItemStage', (await live(w, name)).liveId, { stage });
    }
    const stages = (await records(w)).flatMap((r) => r.job!.items.map((i) => `${i.id} ${i.stage}`)).sort();
    expect(stages).toEqual(['12 PR', '20 QA', '21 Queued', 'till Queued']);
    // the clash is still known, from the saved file
    await show(w, 'Billing');
    const still = await start((await live(w, 'Billing')).liveId, { prompt: 'Do the till', name: 'W-again', item: 'till', branch: 'feat/again' });
    expect(still.reason).toContain('the PM "PM: shop" of this project is at work on that ticket already');
    expect(alerts).toEqual([]);
  });

  test('a project without a PM stays without one; a session made a PM, and a plain one again, keeps its conversation and its board', async () => {
    test.setTimeout(240_000);
    const { repo, dirs } = makeRepo('mill', ['wheel']);
    let w = await launch();
    await openProject(a!, repo);
    await addSession(a!, dirs[0]);
    await w.evaluate(([id, t]) => window.switchboard.sessions.submitPrompt(id, t), [(await live(w, 'wheel')).liveId, 'Oil the wheel'] as const);
    await expect(says(w, 'wheel')).toContainText('Oil the wheel', { timeout: 25_000 });

    // ── its PM is taken away: none, and none after a relaunch ────────────────
    await pmMenu(w, 'mill', 'pm-remove');
    await expect(project(w, 'mill').locator('[data-project-no-pm]')).toBeVisible({ timeout: 15_000 });
    expect(await named(w, 'PM: mill')).toBeUndefined();
    const { home } = a!;
    await expectSaved(home, (ws) => ws.projects?.[0]?.pms?.length === 0, 'a project with no PM');
    await a!.close();
    w = await launch(home);
    await expect(row(w, 'wheel')).toBeVisible({ timeout: 25_000 });
    const wheel = await live(w, 'wheel');
    await expect(project(w, 'mill').locator('[data-project-no-pm]')).toBeVisible();
    expect((await cards(w)).map((c) => c.title)).toEqual(['wheel']);
    // nobody to hand it to, and nobody to name
    await expect(await menuOf(w, 'wheel', 'pm-hand')).toHaveCount(0);
    await w.keyboard.press('Escape');
    const ask = { folder: dirs[0], prompt: 'Do it', name: 'W-x' };
    expect((await start(wheel.liveId, ask)).reason).toContain('only a PM starts worker sessions, and this session is not a PM');

    // ── the session is made a PM: the same conversation, and a board ─────────
    await (await menuOf(w, 'wheel', 'pm-make')).click();
    await expect(project(w, 'mill').locator('[data-project-header]')).toHaveAttribute('data-pm', wheel.cardId, { timeout: 15_000 });
    expect((await live(w, 'wheel')).liveId).toBe(wheel.liveId);
    await openPm(w, 'mill');
    await expect(says(w, 'wheel')).toContainText('Oil the wheel');
    await startJob(a!, wheel, { words: 'Grease the axle' });
    await must('addItems', wheel.liveId, { items: [{ id: '5', title: 'The axle' }] });
    await pmMenu(w, 'mill');
    await expect(w.locator('[data-group-menu-item="pm:pm-unmake"]')).toBeDisabled();
    await w.keyboard.press('Escape');
    await must('endItem', wheel.liveId, { item: '5', ending: 'done' });
    await writeReport(a!, wheel);

    // ── a plain session again: the conversation stays, the board is put away ──
    await pmMenu(w, 'mill', 'pm-unmake');
    await expect(project(w, 'mill').locator('[data-project-no-pm]')).toBeVisible({ timeout: 15_000 });
    expect((await live(w, 'wheel')).liveId).toBe(wheel.liveId);
    await show(w, 'wheel');
    await expect(says(w, 'wheel')).toContainText('Oil the wheel');
    await expect(w.locator('[data-vtab="pm-board"]')).toHaveCount(0);
    expect((await start(wheel.liveId, ask)).reason).toContain('only a PM starts worker sessions');

    // ── a PM once more, after a relaunch too: its finished job is there ──────
    await (await menuOf(w, 'wheel', 'pm-make')).click();
    await expect(project(w, 'mill').locator('[data-project-header]')).toHaveAttribute('data-pm', wheel.cardId, { timeout: 15_000 });
    expect((await records(w)).map((r) => [r.cardId, r.past.map((j) => j.text)])).toEqual([[wheel.cardId, ['Grease the axle']]]);
    await openPm(w, 'mill');
    await expect(w.locator('[data-vtab="pm-board"]')).toBeVisible();
    await expect(says(w, 'wheel')).toContainText('Oil the wheel');
    await expectSaved(home, (ws) => ws.projects?.[0]?.pms?.[0] === wheel.cardId, 'the PM of the project');
    await a!.close();
    w = await launch(home);
    await expect(project(w, 'mill').locator('[data-project-header]')).toHaveAttribute('data-pm', wheel.cardId, { timeout: 25_000 });
    expect((await records(w)).map((r) => r.past.map((j) => j.text))).toEqual([['Grease the axle']]);
    expect(alerts).toEqual([]);
  });

  test('Hand to the PM asks which one, and one that is closed gets it for later', async () => {
    test.setTimeout(180_000);
    const { repo, dirs } = makeRepo('forge', ['bell']);
    const w = await launch();
    await openProject(a!, repo);
    await addSession(a!, dirs[0]);
    await w.evaluate(([id, t]) => window.switchboard.sessions.submitPrompt(id, t), [(await live(w, 'bell')).liveId, 'Cast the bell'] as const);
    await expect(says(w, 'bell')).toContainText('Cast the bell', { timeout: 25_000 });
    await expect.poll(async () => (await named(w, 'bell'))?.status, { timeout: 25_000 }).toMatch(/^(idle|done)$/);
    await addPm(w, 'forge', { name: 'Casting' });
    const casting = await begin(w, 'Casting', 'hello there');
    await (await menuOf(w, 'Casting', 'close')).click();
    await expect.poll(async () => (await named(w, 'Casting'))?.liveId, { timeout: 15_000 }).toBeUndefined();
    // closed, it is still one of the project's PMs
    await expect(row(w, 'Casting')).toBeVisible();
    await expect(project(w, 'forge').locator('[data-project-pms]')).toHaveAttribute('data-project-pms', '2');

    // ── asked, and called off: nothing went anywhere ─────────────────────────
    const picker = w.getByTestId('pm-picker');
    await (await menuOf(w, 'bell', 'pm-hand')).click();
    await expect(picker.locator('[data-pick-pm]')).toHaveCount(2);
    await expect(picker).toContainText('PM: forge');
    await expect(picker).toContainText('Casting');
    await w.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);

    // ── the closed one: it is shown closed, with the briefing kept ───────────
    await (await menuOf(w, 'bell', 'pm-hand')).click();
    await picker.locator(`[data-pick-pm="${casting.cardId}"]`).click();
    await expect(w.getByTestId('card-overlay').getByTestId('pm-unsent')).toBeVisible({ timeout: 15_000 });
    expect((await named(w, 'Casting'))?.liveId).toBeUndefined();

    // ── the one that never started: in its first message, not sent ───────────
    await (await menuOf(w, 'bell', 'pm-hand')).click();
    await picker.locator('[data-pick-pm]').filter({ hasText: 'PM: forge' }).click();
    await expect(first(w)).toHaveValue(/^This is new work from me\.[\s\S]*Cast the bell/, { timeout: 15_000 });
    expect((await named(w, 'PM: forge'))?.liveId).toBeUndefined();
    expect(alerts).toEqual([]);
  });
});

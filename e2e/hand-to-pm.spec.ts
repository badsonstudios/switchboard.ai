// "Hand to the PM…" (issue 2259), in the real app: a plain session's
// conversation goes into its project's PM's message box, and nothing is sent
// and nothing starts.
//
// The units hold the text (`hand-over.test.ts`), who is offered it and what is
// refused (`hand-to-pm.test.ts`). What only the real app can show: a real
// transcript read by main, the menus, and which card comes up, in which state,
// for a PM that never ran, one that is closed (after a relaunch too), one that
// is at work behind another project, and one in a window of its own.
//
// The fake AI, no real turns.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, type LaunchedApp, pollAsync, uiValue, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';
import { startJob } from './fixtures/pm-job';
import { teardown } from './fixtures/stream-session';
import { answerClosePm, addSession, makeRepo, MOD, openPm, openProject, pmMenu, row, sessionRow, tabsOn } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };
const OPENS = 'This is new work from me.';

const cards = (w: Page) => w.evaluate(() => window.switchboard.sessions.cards());
const liveOf = async (w: Page, title: string): Promise<string | undefined> =>
  (await cards(w)).find((c) => c.title === title)?.liveId;
const live = (w: Page, title: string): Promise<{ cardId: string; liveId: string }> =>
  pollAsync(async () => {
    const c = (await cards(w)).find((x) => x.title === title);
    return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
  }, `no live session for "${title}"`);
const first = (w: Page): Locator => w.locator('[data-pm-first] textarea');
const boxOf = (w: Page, title: string): Locator => w.getByPlaceholder(new RegExp(`^Message ${title}`));
const says = (w: Page, title: string): Locator => w.getByRole('region', { name: `Conversation — ${title}` });
const open = (w: Page, title: string): Promise<void> =>
  title.startsWith('PM: ') ? openPm(w, title.slice(4)) : row(w, title).locator('[data-rail-title]').click();

/** Say something in a session, and wait for the turn to be over. */
async function say(w: Page, title: string, text: string): Promise<void> {
  const { liveId } = await live(w, title);
  await w.evaluate(([id, words]) => window.switchboard.sessions.submitPrompt(id, words), [liveId, text] as const);
  await expect(says(w, title)).toContainText(text, { timeout: 25_000 });
  await expect.poll(async () => (await cards(w)).find((c) => c.title === title)?.status, { timeout: 25_000 }).toMatch(/^(idle|done)$/);
}

/** The items of a session's menu in the list. */
async function listMenu(w: Page, title: string): Promise<Locator> {
  await row(w, title).click({ button: 'right' });
  await expect(w.locator('[data-rail-menu-item="rename"]')).toBeVisible();
  return w.locator('[data-rail-menu-item="pm-hand"]');
}

/** What the ⋯ menu of the card in front, and the palette, offer of the two ways to hand work on. */
async function offered(w: Page): Promise<{ hand: boolean; dispatch: boolean; palette: boolean }> {
  await w.getByTitle('Session menu').click();
  const menu = w.getByTestId('card-menu');
  await expect(menu).toBeVisible();
  const hand = (await menu.getByTestId('card-hand-to-pm').count()) === 1;
  const dispatch = (await menu.getByTestId('card-dispatch').count()) === 1;
  await w.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await w.keyboard.press(`${MOD}+Shift+P`);
  const ask = w.getByPlaceholder('Type a command or a session name…');
  await expect(w.locator('[role="option"]').first()).toBeVisible();
  const palette = (await w.locator('[role="option"]').filter({ hasText: 'Code Reviewer' }).count()) > 0;
  await ask.press('Escape');
  await expect(ask).toBeHidden();
  return { hand, dispatch, palette };
}

test.describe('Hand to the PM… (issue 2259)', () => {
  let a: LaunchedApp | undefined;
  const refusals: string[] = [];
  test.beforeEach(() => void (refusals.length = 0));
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });
  const launch = async (seedFolder?: string, home?: string): Promise<Page> => {
    a = await launchApp({ ...(seedFolder ? { seedFolder } : {}), ...(home ? { home } : {}), env: ENV });
    a.window.on('dialog', (d) => {
      if (d.type() === 'alert') refusals.push(d.message());
      void d.accept();
    });
    return a.window;
  };

  test('a PM that never ran: the briefing waits in its box behind what was typed, and sending it is a job', async () => {
    test.setTimeout(180_000);
    const { repo, dirs } = makeRepo('shop', ['lamp']);
    const tree = path.join(path.dirname(repo), 'blink');
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'blink', tree], { cwd: repo, stdio: 'ignore', windowsHide: true });
    const loose = path.join(fs.realpathSync.native(tempProjectFolder()), 'loose');
    fs.mkdirSync(loose);
    const w = await launch(loose);
    await live(w, 'loose');

    // ── a folder that is no project: not offered, and Dispatch is ────────────
    await say(w, 'loose', 'hello there');
    expect(await offered(w)).toEqual({ hand: false, dispatch: true, palette: true });
    await expect(await listMenu(w, 'loose')).toHaveCount(0);
    await w.keyboard.press('Escape');

    // ── an empty session: said in words, and the box stays as it was ─────────
    await openProject(a!, repo);
    await addSession(a!, dirs[0]);
    await live(w, 'lamp');
    await (await listMenu(w, 'lamp')).click();
    await expect.poll(() => refusals).toEqual([expect.stringContaining('Nothing has been asked in this session yet')]);
    await open(w, 'PM: shop');
    await expect(first(w)).toHaveValue('', { timeout: 15_000 });

    // ── handed over, behind what the user had begun to type ──────────────────
    await first(w).fill('Look at ticket 12 too');
    await open(w, 'lamp');
    await say(w, 'lamp', 'Make the lamp blink at night');
    expect(await offered(w)).toEqual({ hand: true, dispatch: true, palette: true });
    await w.getByTitle('Session menu').click();
    await w.getByTestId('card-hand-to-pm').click();
    await expect(first(w)).toHaveValue(/^Look at ticket 12 too\n\nThis is new work from me\./, { timeout: 15_000 });
    const text = await first(w).inputValue();
    expect(text).toContain('Make the lamp blink at night');
    expect(await tabsOn(w)).toEqual([expect.stringContaining('PM: shop*')]);
    // nothing was sent, and nothing runs
    expect(await liveOf(w, 'PM: shop')).toBeUndefined();

    // ── sent: a message like any other, and a job can start from it ──────────
    await first(w).press('Enter');
    const pm = await live(w, 'PM: shop');
    await expect(says(w, 'PM: shop')).toContainText('Make the lamp blink at night', { timeout: 25_000 });
    await startJob(a!, pm, { words: 'Make the lamp blink at night' });
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(w.locator('[data-pm-job]')).toContainText('Make the lamp blink at night', { timeout: 15_000 });

    // ── a PM is handed work, it hands none on; a worker session dispatches ───
    expect(await offered(w)).toEqual({ hand: false, dispatch: false, palette: false });
    await pmMenu(w, 'shop');
    await expect(w.locator('[data-rail-menu-item="pm-hand"]')).toHaveCount(0);
    await w.keyboard.press('Escape');
    const started = await a!.app.evaluate(
      async (_e, [caller, folder]) => {
        type Tool = (c: string, i: Record<string, unknown>) => Promise<{ ok: boolean; reason?: string }>;
        const g = globalThis as unknown as { __switchboardPm: { addItems: Tool }; __switchboardStartSession: Tool };
        const added = await g.__switchboardPm.addItems(caller, { items: [{ id: '12', title: 'The lamp' }] });
        return added.ok ? g.__switchboardStartSession(caller, { folder, name: 'helper', prompt: 'Blink it', item: '12' }) : added;
      },
      [pm.liveId, tree] as const
    );
    expect(started.ok, started.reason).toBe(true);
    await live(w, 'helper');
    // its row is its item's line, by the item's title
    await sessionRow(w, 'helper').click();
    await expect(says(w, 'helper')).toContainText('Blink it', { timeout: 25_000 });
    expect(await offered(w)).toEqual({ hand: false, dispatch: true, palette: true });
  });

  test('a PM behind another project: closed, it is shown closed with the briefing kept; running, it gets it and sends nothing', async () => {
    test.setTimeout(180_000);
    const mill = makeRepo('mill', ['wheel']);
    const barn = makeRepo('barn', ['door']);
    const w = await launch();
    await openProject(a!, mill.repo);
    await addSession(a!, mill.dirs[0]);
    await say(w, 'wheel', 'Oil the wheel');
    await open(w, 'PM: mill');
    await first(w).fill('hello there');
    await first(w).press('Enter');
    await live(w, 'PM: mill');
    await expect(says(w, 'PM: mill')).toContainText('hello there', { timeout: 25_000 });
    await pmMenu(w, 'mill', 'close');
    await answerClosePm(w, 'keep');
    await expect.poll(() => liveOf(w, 'PM: mill'), { timeout: 15_000 }).toBeUndefined();
    await openProject(a!, barn.repo);
    await addSession(a!, barn.dirs[0]);
    await expect.poll(async () => (await tabsOn(w)).join()).toContain('door*');

    // ── closed and folded away, its project not on screen ────────────────────
    await (await listMenu(w, 'wheel')).click();
    const closed = w.getByTestId('card-overlay');
    await expect(closed.getByTestId('pm-unsent')).toBeVisible({ timeout: 15_000 });
    expect((await tabsOn(w)).join()).toContain('PM: mill*');
    expect(await liveOf(w, 'PM: mill')).toBeUndefined();
    // looked at again it is still closed: it is the user who opens it
    await open(w, 'wheel');
    await open(w, 'PM: mill');
    await expect(closed).toBeVisible();
    expect(await liveOf(w, 'PM: mill')).toBeUndefined();
    await closed.getByRole('button', { name: 'Open this PM again' }).click();
    await expect(boxOf(w, 'PM: mill')).toHaveValue(new RegExp(`^${OPENS}`), { timeout: 25_000 });
    await expect(says(w, 'PM: mill')).not.toContainText('Oil the wheel');

    // ── at work, with a draft, its project not on screen ─────────────────────
    await boxOf(w, 'PM: mill').fill('Mind the cat');
    await open(w, 'door');
    await (await listMenu(w, 'wheel')).click();
    await expect(boxOf(w, 'PM: mill')).toHaveValue(new RegExp(`^Mind the cat\\n\\n${OPENS}`), { timeout: 15_000 });
    await expect(boxOf(w, 'PM: mill')).toHaveValue(/Oil the wheel/);
    await expect(says(w, 'PM: mill')).not.toContainText('Oil the wheel');
    expect(refusals).toEqual([]);
  });

  test('handed over twice there is one briefing, and a closed PM is still closed after a relaunch', async () => {
    test.setTimeout(180_000);
    const { repo, dirs } = makeRepo('forge', ['bell']);
    let w = await launch();
    await openProject(a!, repo);
    await addSession(a!, dirs[0]);
    await say(w, 'bell', 'Cast the bell');
    await open(w, 'PM: forge');
    await first(w).fill('hello there');
    await first(w).press('Enter');
    await live(w, 'PM: forge');
    await expect(says(w, 'PM: forge')).toContainText('hello there', { timeout: 25_000 });
    await pmMenu(w, 'forge', 'close');
    await answerClosePm(w, 'keep');
    await expect.poll(() => liveOf(w, 'PM: forge'), { timeout: 15_000 }).toBeUndefined();

    // ── more was said after the first time: that is what counts now ──────────
    await (await listMenu(w, 'bell')).click();
    await expect(w.getByTestId('card-overlay').getByTestId('pm-unsent')).toBeVisible({ timeout: 15_000 });
    await open(w, 'bell');
    await say(w, 'bell', 'Now hang the bell');
    await (await listMenu(w, 'bell')).click();
    const { cardId } = (await cards(w)).find((c) => c.title === 'PM: forge')!;
    const { home } = a!;
    await expectSaved(home, (ws) => String(uiValue(ws, `composerDraft.${cardId}`)).includes('Now hang the bell'), 'the second briefing');
    await a!.close();

    // ── the next launch does not open what the user had closed ───────────────
    w = await launch(undefined, home);
    const closed = w.getByTestId('card-overlay');
    await expect(closed.getByTestId('pm-unsent')).toBeVisible({ timeout: 25_000 });
    // it was the card in front, so it had the first turn to start: by the time
    // the one behind it runs, it would have
    await open(w, 'bell');
    await live(w, 'bell');
    await open(w, 'PM: forge');
    await expect(closed).toBeVisible();
    expect(await liveOf(w, 'PM: forge')).toBeUndefined();
    await closed.getByRole('button', { name: 'Open this PM again' }).click();
    const box = boxOf(w, 'PM: forge');
    await expect(box).toHaveValue(/## What I asked for last\n[^]*Now hang the bell[^]*## How it began\n[^]*Cast the bell/, { timeout: 25_000 });
    expect((await box.inputValue()).split(OPENS)).toHaveLength(2);
    await expect(says(w, 'PM: forge')).not.toContainText('Cast the bell');
    expect(refusals).toEqual([]);
  });

  test('a PM in a window of its own is filled there', async () => {
    skipPopoutOnLinux();
    test.setTimeout(120_000);
    const { repo, dirs } = makeRepo('kiln', ['pot']);
    const w = await launch();
    await openProject(a!, repo);
    await addSession(a!, dirs[0]);
    await say(w, 'pot', 'Glaze the pot');
    await open(w, 'PM: kiln');
    await expect(first(w)).toBeVisible({ timeout: 15_000 });
    await w.locator('.dv-tab .identity-tab').filter({ hasText: 'PM: kiln' }).click({ button: 'right' });
    await w.getByTestId('tab-menu').getByRole('menuitem', { name: 'Pop out to a new window', exact: true }).click();
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(2);
    const popout = a!.app.windows().find((p) => p !== w)!;
    await expect(first(popout)).toBeVisible({ timeout: 15_000 });
    await w.locator('.dv-tab .identity-tab').filter({ hasText: 'pot' }).click({ button: 'right' });
    await w.getByTestId('tab-menu').getByRole('menuitem', { name: 'Hand to the PM…', exact: true }).click();
    await expect(first(popout)).toHaveValue(new RegExp(`^${OPENS}[^]*Glaze the pot`), { timeout: 15_000 });
    expect(await liveOf(w, 'PM: kiln')).toBeUndefined();
    expect(a!.app.windows()).toHaveLength(2);
  });
});

// One board per project (issue 2255), in the real app.
//
// The units hold the order, the columns of jobs with different stages, the
// filter and each way a card can be without its session (`pm-board.test`,
// `PmBoard.test`, `SessionGrid.pm-away.test`), and when a job is over
// (`job-ends.test`). What only the real app can show: two jobs that the PM's own
// tools fill on one board; that the wrap-up command runs once for the job that
// ended, that its items then go to Finished jobs and the other job's stay; that
// it all fits in a narrow card, and in a low one with ten jobs; and that the board
// of a PM that never started, that was closed, that ended by itself, or whose
// project is not on screen, comes up without starting it, now and after a relaunch.
//
// The fake AI, no real turns: what a PM makes of a message is played through the
// production handlers, as `fixtures/pm-job.ts` says.
import { test, expect, type Locator, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, type LaunchedApp, pollAsync, uiValue } from './fixtures/app';
import { startJob } from './fixtures/pm-job';
import { teardown } from './fixtures/stream-session';
import { answerClosePm, addSession, makeRepo, openPm, openProject, palette, pmMenu, row } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };

test.describe('one board per project (issue 2255)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const card = async (w: Page, title: string): Promise<{ cardId: string; liveId?: string } | undefined> =>
    (await w.evaluate(() => window.switchboard.sessions.cards())).find((c) => c.title === title);
  const tool = async (name: string, from: string, args: Record<string, unknown>): Promise<void> => {
    const r = await a!.app.evaluate(
      (_e, [t, caller, input]) => {
        type Fn = (c: string, i: unknown) => { ok: boolean; reason?: string };
        return (globalThis as unknown as { __switchboardPm: Record<string, Fn> }).__switchboardPm[t](caller, input);
      },
      [name, from, args] as const
    );
    expect(r.ok, `${name}: ${r.reason}`).toBe(true);
  };

  test('two jobs on it, one is finished, and it is there before the PM starts and after it was closed', async () => {
    test.setTimeout(180_000);
    const { repo } = makeRepo('yard', ['x']);
    fs.mkdirSync(path.join(repo, '.claude', 'commands'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'commands', 'wrap-up.md'), 'Wrap it up.\n');
    fs.mkdirSync(path.join(repo, '.switchboard'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.switchboard', 'pm-rules.md'), '- Wrap-up command: /wrap-up\n');
    a = await launchApp({ env: ENV });
    const w = a.window;
    w.on('dialog', (d) => void d.accept());
    await openProject(a, repo);
    const board = w.locator('[data-pm-board]');
    const tab = (id: 'feed' | 'pm-board'): Locator => w.locator(`[data-vtab="${id}"]`);
    const rows = (): Promise<string[]> =>
      board.locator('[data-pm-row]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-pm-row')} ${e.querySelector('[data-pm-item-job]')?.textContent ?? '-'}`));

    // ── before the PM has started: the board, and nothing runs ───────────────
    await openPm(w, 'yard');
    await expect(w.locator('[data-pm-first]')).toBeVisible({ timeout: 15_000 });
    await tab('pm-board').click();
    await expect(board.locator('[data-pm-away="not-started"]')).toBeVisible();
    await expect(board.locator('[data-pm-empty="no-job"]')).toContainText('There is no job yet');
    expect((await card(w, 'PM: yard'))?.liveId).toBeUndefined();
    await board.locator('[data-pm-away-go]').click();
    await w.locator('[data-pm-first] textarea').fill('Do tickets 12 and 13');
    await w.locator('[data-pm-first] textarea').press('Enter');
    const pm = await pollAsync(async () => {
      const c = await card(w, 'PM: yard');
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, 'the PM did not start');
    const said = w.getByRole('region', { name: 'Conversation — PM: yard' });
    await expect(said).toContainText('Do tickets 12 and 13', { timeout: 25_000 });

    // ── two jobs, one board, each item says whose it is ──────────────────────
    await startJob(a, pm, { words: 'Do tickets 12 and 13' });
    await tool('addItems', pm.liveId, { items: [{ id: '12', title: 'Twelve' }, { id: '13', title: 'Thirteen' }] });
    await startJob(a, pm, { words: 'And the import tickets', instruction: 'wait for me before merging', typed: true });
    await tool('addItems', pm.liveId, { job: 2, items: [{ id: '40', title: 'Forty' }] });
    await tab('pm-board').click();
    await expect.poll(rows, { timeout: 15_000 }).toEqual(['12 Job 1', '13 Job 1', '40 Job 2']);
    await expect(board.locator('[data-pm-away]')).toHaveCount(0);
    const jobs = board.locator('[data-pm-job]');
    await expect(jobs).toHaveCount(2);
    await expect(jobs.nth(0)).toContainText('Do tickets 12 and 13');
    await expect(jobs.nth(0)).toContainText('asked by you');
    await expect(jobs.nth(0)).toContainText('2 of 2 left');
    await expect(jobs.nth(1)).toContainText('1 of 1 left');
    await expect(jobs.nth(1)).toContainText('wait for me before merging');

    // ── one job alone, a word about what is hidden, and the way back ─────────
    await jobs.nth(1).locator('[data-pm-job-pick]').click();
    await expect.poll(rows).toEqual(['40 Job 2']);
    await expect(board.locator('[data-pm-filter]')).toContainText('Showing only Job 2.');
    await tool('updateItem', pm.liveId, { item: '12', needs_you: 'Which printer?' });
    await expect(board.locator('[data-pm-filter-move="waiting"]')).toHaveText('1 item of another job is waiting for you.');

    // ── all of it in a card of about 400 px: nothing sticks out to the side ──
    const sticksOut = (width: string): Promise<string[]> =>
      board.evaluate((el, inlineSize) => {
        (el as HTMLElement).style.inlineSize = inlineSize;
        const { left, right } = el.getBoundingClientRect();
        const out = [...el.querySelectorAll('*')].filter((x) => {
          if (x.closest('.pmb-heads, .pmb-cols')) return false;
          const r = x.getBoundingClientRect();
          return r.width > 0 && (r.right > right + 0.5 || r.left < left - 0.5);
        });
        return out.map((x) => `${x.className}: ${x.textContent}`);
      }, width);
    expect(await sticksOut('400px')).toEqual([]);
    await board.locator('[data-pm-filter-all]').click();
    await expect.poll(rows).toEqual(['12 Job 1', '13 Job 1', '40 Job 2']);
    expect(await sticksOut('400px')).toEqual([]);

    // ── the second job ends: its wrap-up command once, its report, and it goes ──
    await tool('endItem', pm.liveId, { item: '40', ending: 'cancelled', reason: 'not now' });
    const past = board.locator('[data-pm-past-job]');
    // (the app asks for the report itself, after that command)
    await expect(past).toHaveCount(1, { timeout: 25_000 });
    await expect(past).toContainText('And the import tickets');
    await expect.poll(rows).toEqual(['12 Job 1', '13 Job 1']);
    await expect(jobs).toHaveCount(1);
    await past.locator('button').first().click();
    await expect(past.locator('[data-pm-row="40"]')).toBeVisible();
    await expect(past.locator('[data-pm-instruction]')).toContainText('wait for me before merging');
    expect(await sticksOut('400px')).toEqual([]);
    await sticksOut('');
    await tab('feed').click();
    await expect(said.getByText('LOCAL-OUTPUT for /wrap-up', { exact: true })).toHaveCount(1);
    await expect(said.getByText(/Write its final report for the user now/).first()).toBeAttached();

    // ── the PM closed: its board from the menu, and it stays closed ──────────
    await pmMenu(w, 'yard', 'close');
    await answerClosePm(w, 'keep');
    await expect.poll(async () => (await card(w, 'PM: yard'))?.liveId, { timeout: 15_000 }).toBeUndefined();
    await expect(board).toHaveCount(0);
    await pmMenu(w, 'yard', 'board');
    await expect(board.locator('[data-pm-away="not-running"]')).toBeVisible({ timeout: 15_000 });
    await expect.poll(rows).toEqual(['12 Job 1', '13 Job 1']);
    await expect(past).toHaveCount(1);
    expect((await card(w, 'PM: yard'))?.liveId).toBeUndefined();

    // ── and one press there starts it again, on its board ────────────────────
    await board.locator('[data-pm-away-go]').click();
    await expect.poll(async () => (await card(w, 'PM: yard'))?.liveId, { timeout: 25_000 }).toBeTruthy();
    await expect(board.locator('[data-pm-away]')).toHaveCount(0);
    await expect.poll(rows, { timeout: 15_000 }).toEqual(['12 Job 1', '13 Job 1']);
  });

  /** The first message to a project's PM, which starts it. */
  const begin = async (w: Page, title: string): Promise<{ cardId: string; liveId: string }> => {
    await openPm(w, title.slice('PM: '.length));
    await w.locator('[data-pm-first] textarea').fill('hello there');
    await w.locator('[data-pm-first] textarea').press('Enter');
    const pm = await pollAsync(async () => {
      const c = await card(w, title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `${title} did not start`);
    await expect(w.getByRole('region', { name: `Conversation — ${title}` })).toContainText('hello there', { timeout: 25_000 });
    return pm;
  };
  const showBoard = async (w: Page, title: string): Promise<void> => {
    await pmMenu(w, title.slice('PM: '.length), 'board');
  };

  test('ten jobs in a low board: the strip scrolls by itself, items stay in view, and a click on a job shows', async () => {
    test.setTimeout(180_000);
    const { repo } = makeRepo('quarry', ['x']);
    a = await launchApp({ env: ENV });
    const w = a.window;
    await openProject(a, repo);
    const pm = await begin(w, 'PM: quarry');
    await w.locator('[data-vtab="pm-board"]').click();
    const board = w.locator('[data-pm-board]');
    const strip = board.locator('.pmb-jobs > ul');
    /** what of it is inside the strip's box or the board's, in pixels from the board's top */
    const look = (width: string) =>
      board.evaluate((el, inlineSize) => {
        Object.assign((el as HTMLElement).style, { flex: 'none', inlineSize, blockSize: '540px' });
        el.scrollTop = 0;
        const top = el.getBoundingClientRect().top;
        const end = (q: string): number => Math.round((el.querySelector(q)?.getBoundingClientRect().bottom ?? Infinity) - top);
        const list = el.querySelector('.pmb-jobs > ul')!;
        return { strip: list.clientHeight, all: list.scrollHeight, bar: end('[data-pm-filter]'), item: end('[data-pm-row]') };
      }, width);
    const words = 'Go through the tickets of the import, one by one, and tell me which of them need a decision before you begin on it. ';
    for (let n = 1; n <= 10; n++) {
      await startJob(a, pm, { words: `${words}Part ${n}` });
      await tool('addItems', pm.liveId, { job: n, items: [{ id: `${n}`, title: `Ticket ${n}` }] });
      if (n > 2) continue;
      // one and two are all there, without a scroll
      await expect(board.locator('[data-pm-row]')).toHaveCount(n, { timeout: 15_000 });
      const few = await look('910px');
      expect(few.all).toBeLessThanOrEqual(few.strip);
    }
    await expect(board.locator('[data-pm-row]')).toHaveCount(10, { timeout: 15_000 });
    for (const width of ['910px', '400px']) {
      const ten = await look(width);
      expect(ten.all, width).toBeGreaterThan(ten.strip);
      expect(ten.strip, width).toBeLessThanOrEqual(540 / 3);
      expect(ten.item, width).toBeLessThan(540);
      // the last job, which the strip has to be scrolled for
      await strip.locator('[data-pm-job-pick]').last().click();
      await expect(board.locator('[data-pm-row]')).toHaveCount(1);
      const one = await look(width);
      expect(one.bar, width).toBeLessThan(540);
      expect(one.item, width).toBeLessThan(540);
      await board.locator('[data-pm-filter-all]').click();
      await expect(board.locator('[data-pm-row]')).toHaveCount(10);
      await expect(strip.locator('[data-pm-job-pick]').last()).toBeFocused();
    }
  });

  test('Show the board starts no PM: not one whose project is not on screen, and not a closed one after a relaunch', async () => {
    test.setTimeout(180_000);
    const mill = makeRepo('mill', ['wheel']);
    const barn = makeRepo('barn', ['x']);
    const first = (a = await launchApp({ env: ENV }));
    await openProject(first, mill.repo);
    await begin(first.window, 'PM: mill');
    // in front of its PM: a relaunch starts what is in view in each project, and the PM is not
    await addSession(first, mill.dirs[0], true);
    await openProject(first, barn.repo);
    await begin(first.window, 'PM: barn');
    await first.close();

    a = await launchApp({ home: first.home, env: ENV });
    const w = a.window;
    const liveOf = async (title: string): Promise<string | undefined> => (await card(a!.window, title))?.liveId;
    await expect.poll(() => liveOf('PM: barn'), { timeout: 25_000 }).toBeTruthy();
    await expect.poll(() => liveOf('wheel'), { timeout: 25_000 }).toBeTruthy();
    expect(await liveOf('PM: mill')).toBeUndefined();
    await showBoard(w, 'PM: mill');
    const board = w.locator('[data-pm-board]:visible');
    await expect(board.locator('[data-pm-away="not-running"]')).toBeVisible({ timeout: 15_000 });
    // away and back again: it is still the user who starts it
    await openPm(w, 'barn');
    await expect(w.getByRole('region', { name: 'Conversation — PM: barn' })).toBeVisible({ timeout: 15_000 });
    await showBoard(w, 'PM: mill');
    await expect(board.locator('[data-pm-away="not-running"]')).toBeVisible({ timeout: 15_000 });
    expect(await liveOf('PM: mill')).toBeUndefined();
    await expect(board.locator('[data-pm-away-go]')).toHaveText('Open this PM again');
    await board.locator('[data-pm-away-go]').click();
    await expect.poll(() => liveOf('PM: mill'), { timeout: 25_000 }).toBeTruthy();

    // ── closed by the user, shown for its board, and the app closed on that ──
    const { cardId } = (await card(w, 'PM: mill'))!;
    await pmMenu(w, 'mill', 'close');
    await answerClosePm(w, 'keep');
    await expect.poll(() => liveOf('PM: mill'), { timeout: 15_000 }).toBeUndefined();
    await showBoard(w, 'PM: mill');
    await expect(board.locator('[data-pm-away="not-running"]')).toBeVisible({ timeout: 15_000 });
    await expectSaved(
      first.home,
      (ws) => (uiValue(ws, 'presentation') as Record<string, { view?: string }> | undefined)?.[cardId]?.view === 'pm-board',
      'the board in front'
    );
    await a.close();
    a = await launchApp({ home: first.home, env: ENV });
    const again = a.window;
    const back = again.locator('[data-pm-board]:visible').locator('[data-pm-away="not-running"]');
    await expect(back).toBeVisible({ timeout: 25_000 });
    // it was the card in front, so it had the first turn to start: by the time
    // the one behind it runs, it would have
    await row(again, 'wheel').locator('[data-rail-title]').click();
    await expect.poll(() => liveOf('wheel'), { timeout: 25_000 }).toBeTruthy();
    expect(await liveOf('PM: mill')).toBeUndefined();
    await openPm(again, 'mill');
    await expect(back).toBeVisible({ timeout: 15_000 });
    expect(await liveOf('PM: mill')).toBeUndefined();
  });

  // issue 2256: a click on the project's row starts no PM that was closed. This
  // one was not: it was open when the app quit, behind another session.
  test('after a restart, a click on its row brings back a PM that was open', async () => {
    test.setTimeout(120_000);
    const { repo, dirs } = makeRepo('mill', ['wheel']);
    const first = (a = await launchApp({ env: ENV }));
    await openProject(first, repo);
    const pm = await begin(first.window, 'PM: mill');
    await addSession(first, dirs[0], true);
    await first.close();

    a = await launchApp({ home: first.home, env: ENV });
    const w = a.window;
    await expect.poll(async () => (await card(w, 'wheel'))?.liveId, { timeout: 25_000 }).toBeTruthy();
    expect((await card(w, 'PM: mill'))?.liveId).toBeUndefined();
    await openPm(w, 'mill');
    await expect.poll(async () => (await card(w, 'PM: mill'))?.liveId, { timeout: 25_000 }).toBeTruthy();
    expect((await card(w, 'PM: mill'))?.cardId).toBe(pm.cardId);

    // closed by the user, the same click leaves it closed
    await pmMenu(w, 'mill', 'close');
    await answerClosePm(w, 'keep');
    await expect.poll(async () => (await card(w, 'PM: mill'))?.liveId, { timeout: 15_000 }).toBeUndefined();
    await row(w, 'wheel').locator('[data-rail-title]').click();
    await openPm(w, 'mill');
    const openAgain = (p: Page): Locator => p.getByRole('button', { name: 'Open this PM again' }).first();
    await expect(openAgain(w)).toBeVisible({ timeout: 15_000 });
    expect((await card(w, 'PM: mill'))?.liveId).toBeUndefined();

    // ...and after one more restart too: that the user closed it is saved
    await expectSaved(first.home, (ws) => (uiValue(ws, 'presentation') as Record<string, { keptClosed?: boolean }> | undefined)?.[pm.cardId]?.keptClosed === true, 'that it was closed');
    await a.close();
    a = await launchApp({ home: first.home, env: ENV });
    await expect(row(a.window, 'wheel')).toBeVisible({ timeout: 25_000 });
    await openPm(a.window, 'mill');
    await expect(openAgain(a.window)).toBeVisible({ timeout: 15_000 });
    expect((await card(a.window, 'PM: mill'))?.liveId).toBeUndefined();
    await openAgain(a.window).click();
    await expect.poll(async () => (await card(a!.window, 'PM: mill'))?.liveId, { timeout: 25_000 }).toBeTruthy();
  });

  // running, and its card put away: it has no card in the saved layout, so only
  // what is saved about the card can tell it from one the user closed
  for (const [how, rung] of [['Hide session (keeps it running)', 'hidden'], ['Collapse session', 'collapsed']] as const) {
    test(`after a restart, a click on its row brings back a PM whose card was ${rung}, and the board alone does not`, async () => {
      test.setTimeout(150_000);
      const { repo, dirs } = makeRepo('mill', ['wheel']);
      const first = (a = await launchApp({ env: ENV }));
      await openProject(first, repo);
      const pm = await begin(first.window, 'PM: mill');
      await addSession(first, dirs[0], true);
      await openPm(first.window, 'mill');
      await palette(first.window, how);
      await expect(first.window.locator(`nav .rail-row[data-pm="true"][data-folded="true"]:has([data-rail-open="${pm.cardId}"])`)).toBeVisible({ timeout: 15_000 });
      expect((await card(first.window, 'PM: mill'))?.liveId).toBe(pm.liveId);
      await expectSaved(first.home, (ws) => (uiValue(ws, 'presentation') as Record<string, { ladder?: string }> | undefined)?.[pm.cardId]?.ladder === rung, `the card is ${rung}`);
      await first.close();

      a = await launchApp({ home: first.home, env: ENV });
      const w = a.window;
      const live = async (): Promise<string | undefined> => (await card(w, 'PM: mill'))?.liveId;
      await expect.poll(async () => (await card(w, 'wheel'))?.liveId, { timeout: 25_000 }).toBeTruthy();
      expect(await live()).toBeUndefined();
      // the board starts nothing, and closes nothing for good either
      await showBoard(w, 'PM: mill');
      await expect(w.locator('[data-pm-board]:visible')).toBeVisible({ timeout: 15_000 });
      expect(await live()).toBeUndefined();
      await row(w, 'wheel').locator('[data-rail-title]').click();
      await openPm(w, 'mill');
      await expect.poll(live, { timeout: 25_000 }).toBeTruthy();
      expect((await card(w, 'PM: mill'))?.cardId).toBe(pm.cardId);
    });
  }

  for (const code of [0, 3]) {
    test(`Show the board starts no PM that ended by itself before anybody looked at it (exit ${code})`, async () => {
      test.setTimeout(180_000);
      const { repo, dirs } = makeRepo('forge', ['bell']);
      const first = (a = await launchApp({ env: ENV }));
      await openProject(first, repo);
      const pm = await begin(first.window, 'PM: forge');
      await startJob(first, pm, { words: 'Cast the bell' });
      await tool('addItems', pm.liveId, { items: [{ id: '1', title: 'One' }] });
      expect(await first.window.evaluate((id) => window.switchboard.pm.control(id, 'pause'), pm.cardId)).toMatchObject({ ok: true });
      await addSession(first, dirs[0], true);
      await expectSaved(first.home, (ws) => JSON.stringify(ws).includes('"state":"paused"'), 'the pause');
      await first.close();

      a = await launchApp({ home: first.home, env: ENV });
      const w = a.window;
      const live = async (title = 'PM: forge'): Promise<string | undefined> => (await card(w, title))?.liveId;
      await expect.poll(() => live('bell'), { timeout: 25_000 }).toBeTruthy();
      expect(await live()).toBeUndefined();
      // it opens by itself, behind the other tab, and its process ends there
      await pmMenu(w, 'forge', 'pm-resume');
      await expect.poll(live, { timeout: 25_000 }).toBeTruthy();
      const id = (await live())!;
      await w.evaluate(([to, text]) => window.switchboard.sessions.submitPrompt(to, text), [id, `!exit ${code}`] as const);
      const running = async (): Promise<boolean> =>
        (await w.evaluate(() => window.switchboard.sessions.summaries())).some((x) => x.name === 'PM: forge' && !x.exited);
      await expect.poll(running, { timeout: 25_000 }).toBe(false);
      await showBoard(w, 'PM: forge');
      const board = w.locator('[data-pm-board]:visible');
      await expect(board.locator('[data-pm-away="not-running"]')).toBeVisible({ timeout: 15_000 });
      await expect(board.locator('[data-pm-away-go]')).toHaveText('Open this PM again');
      expect(await running()).toBe(false);
      await board.locator('[data-pm-away-go]').click();
      await expect(board.locator('[data-pm-away]')).toHaveCount(0, { timeout: 25_000 });
      expect(await live()).not.toBe(id);
    });
  }
});

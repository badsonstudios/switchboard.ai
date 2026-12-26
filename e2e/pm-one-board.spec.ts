// One board per project (issue 2255), in the real app.
//
// The units hold the order, the columns of jobs with different stages, the
// filter and each way a card can be without its session (`pm-board.test`,
// `PmBoard.test`, `SessionGrid.pm-away.test`), and when a job is over
// (`job-ends.test`). What only the real app can show: two jobs that the PM's own
// tools fill on one board; that the wrap-up command runs once for the job that
// ended, that its items then go to Finished jobs and the other job's stay; that
// it all fits in a narrow card; and that the board of a PM that never started,
// or that was closed, comes up without starting it.
//
// The fake AI, no real turns: what a PM makes of a message is played through the
// production handlers, as `fixtures/pm-job.ts` says.
import { test, expect, type Locator, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, type LaunchedApp, pollAsync } from './fixtures/app';
import { startJob } from './fixtures/pm-job';
import { teardown } from './fixtures/stream-session';
import { makeRepo, openProject, row } from './fixtures/two-projects';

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
    await row(w, 'PM: yard').locator('[data-rail-title]').click();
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
    await expect(board.locator('[data-pm-filter-needs]')).toHaveText('1 item of another job needs you.');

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
    await row(w, 'PM: yard').hover();
    await row(w, 'PM: yard').getByTitle('Close session').click();
    await expect.poll(async () => (await card(w, 'PM: yard'))?.liveId, { timeout: 15_000 }).toBeUndefined();
    await expect(board).toHaveCount(0);
    await row(w, 'PM: yard').click({ button: 'right' });
    await w.locator('[data-rail-menu-item="board"]').click();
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
});

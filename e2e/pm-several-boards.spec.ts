// Several PMs in a project, each with a board, a Pause and a Stop of its own
// (issue 2353), in the real app.
//
// The units hold what each button does to which PM, over a restart of main and
// over the weekly pause (`pause-all.test`), and how the counts add up
// (`pm-board.test`, `pm-stands.test`). What only the real app can show: that the
// board on screen is the one of the PM whose row was clicked, and shows nothing of
// the other's; that the row of the project, the boards and the foot of the list say
// the same; that a pause of one is still there, and still of one, when the app is
// opened again; and Pause all, Resume all and Stop all in the project's menu.
//
// The fake AI, no real turns: what a PM makes of a message is played through the
// production handlers, as `fixtures/pm-job.ts` says.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import path from 'path';
import { expectSaved, launchApp, type LaunchedApp, pollAsync } from './fixtures/app';
import { startJob } from './fixtures/pm-job';
import { teardown } from './fixtures/stream-session';
import { makeRepo, openPm, openProject, project, row } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };

interface Live {
  cardId: string;
  liveId: string;
}
interface Answer {
  ok: boolean;
  reason?: string;
}

test.describe('a board, Pause and Stop for each PM (issue 2353)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const live = (title: string): Promise<Live> =>
    pollAsync(async () => {
      const c = (await a!.window.evaluate(() => window.switchboard.sessions.cards())).find((x) => x.title === title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `no live session for "${title}"`);
  /** One call of a tool by this PM, through the production handler. */
  const call = (name: 'start' | 'addItems' | 'updateItem', pm: Live, args: Record<string, unknown>): Promise<Answer> =>
    a!.app.evaluate(
      (_e, [t, caller, input]) => {
        const g = globalThis as unknown as Record<string, unknown>;
        type Fn = (c: string, i: unknown) => Answer | Promise<Answer>;
        return t === 'start' ? (g.__switchboardStartSession as Fn)(caller, input) : (g.__switchboardPm as Record<string, Fn>)[t](caller, input);
      },
      [name, pm.liveId, args] as const
    );
  const must = async (...of: Parameters<typeof call>): Promise<void> => {
    const r = await call(...of);
    expect(r.ok, r.reason).toBe(true);
  };
  const firstMessage = async (w: Page, title: string): Promise<Live> => {
    await w.locator('[data-pm-first] textarea').fill('hello there');
    await w.locator('[data-pm-first] textarea').press('Enter');
    const pm = await live(title);
    await expect(w.getByRole('region', { name: `Conversation — ${title}` })).toContainText('hello there', { timeout: 25_000 });
    return pm;
  };
  const board = (w: Page): Locator => w.locator('[data-pm-board]:visible');
  /** The board of this PM, from the menu on its row, which names it. */
  const showBoard = async (w: Page, pm: Live, title: string): Promise<void> => {
    await row(w, title).click({ button: 'right' });
    await w.getByRole('menuitem', { name: `Show the board of ${title}`, exact: true }).click();
    await expect(board(w)).toHaveAttribute('data-pm-board', pm.cardId, { timeout: 15_000 });
  };
  const itemsOn = (w: Page): Promise<(string | null)[]> =>
    board(w).locator('[data-pm-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pm-row')));
  const all = async (w: Page, what: 'pause' | 'resume' | 'stop'): Promise<void> => {
    await project(w, 'shop').locator('[data-project-menu]').click();
    await w.locator(`[data-group-menu-item="all-${what}"]`).click();
  };
  /** what holds each PM's work: "user", "stop", or nothing */
  const held = (w: Page, pms: Live[]): Promise<string[]> =>
    w.evaluate(async (ids) => {
      const records = await window.switchboard.pm.all();
      return ids.map((id) => records.find((r) => r.cardId === id)?.job?.paused?.why ?? '-');
    }, pms.map((p) => p.cardId));

  test('two at work: own boards, one count, a pause of one over a restart, and all of them at once', async () => {
    test.setTimeout(240_000);
    const { repo } = makeRepo('shop', ['x']);
    const tree = (n: string): string => {
      const dir = path.join(path.dirname(repo), `shop-wt-${n}`);
      execFileSync('git', ['worktree', 'add', '-q', '-b', `feat/${n}`, dir], { cwd: repo, stdio: 'ignore', windowsHide: true });
      return dir;
    };
    const trees = { a1: tree('a1'), b1: tree('b1'), b2: tree('b2') };
    const first = (a = await launchApp({ env: ENV }));
    let w = first.window;
    await openProject(first, repo);
    await openPm(w, 'shop');
    let one = await firstMessage(w, 'PM: shop');

    // with one PM there is nothing "all" could mean, and its board needs no name
    await row(w, 'PM: shop').locator('[data-rail-title]').click({ button: 'right' });
    await expect(w.locator('[data-rail-menu-item="board"]')).toHaveText('Show the board');
    await w.keyboard.press('Escape');
    await project(w, 'shop').locator('[data-project-menu]').click();
    await expect(w.locator('[data-group-menu-item="add-pm"]')).toBeVisible();
    await expect(w.locator('[data-group-menu-item^="all-"]')).toHaveCount(0);
    await w.locator('[data-group-menu-item="add-pm"]').click();
    await w.locator('[data-new-pm-name]').fill('PM: till');
    await w.locator('[data-new-pm-add]').click();
    await row(w, 'PM: till').locator('[data-rail-title]').click();
    let two = await firstMessage(w, 'PM: till');

    // ── each has its own board ───────────────────────────────────────────────
    await startJob(a, one, { words: 'The front of the shop', atOnce: 1 });
    await must('addItems', one, { items: [{ id: 'a1', title: 'Window' }, { id: 'a2', title: 'Door' }] });
    await startJob(a, two, { words: 'The till' });
    await must('addItems', two, { items: [{ id: 'b1', title: 'Drawer' }, { id: 'b2', title: 'Receipt' }] });
    const start = (pm: Live, item: 'a1' | 'b1' | 'b2'): Promise<Answer> =>
      call('start', pm, { folder: trees[item], prompt: 'Do it', name: `W-${item}`, item });
    const begin = async (pm: Live, item: 'a1' | 'b1' | 'b2'): Promise<void> => {
      const r = await start(pm, item);
      expect(r.ok, r.reason).toBe(true);
      await live(`W-${item}`);
      await must('updateItem', pm, { item, stage: 'Working' });
    };
    await begin(one, 'a1');
    await begin(two, 'b1');
    await showBoard(w, one, 'PM: shop');
    await expect.poll(() => itemsOn(w), { timeout: 15_000 }).toEqual(['a1', 'a2']);
    await expect(board(w).locator('[data-pm-job]')).toHaveCount(1);
    await expect(board(w).locator('[data-pm-at-once]')).toHaveValue('1');
    await expect(board(w).locator('[data-pm-running]')).toHaveText('1 of');
    await showBoard(w, two, 'PM: till');
    await expect.poll(() => itemsOn(w), { timeout: 15_000 }).toEqual(['b1', 'b2']);
    await expect(board(w).locator('[data-pm-at-once]')).not.toHaveValue('1');

    // ── the project's row, the boards and the foot of the list count the same ──
    const summary = project(w, 'shop').locator('[data-project-summary]');
    const foot = w.locator('nav [data-rail-need]');
    await expect(summary).toHaveText('2 working', { timeout: 15_000 });
    await expect(foot).toHaveCount(0);
    const worker = await live('W-b1');
    await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!ask1'), worker.liveId);
    await expect(summary).toHaveText('1 needs you · 1 working', { timeout: 25_000 });
    await expect(foot).toHaveAttribute('data-rail-need', '1');
    await expect(board(w).locator('[data-pm-job]')).toContainText('1 needs you');
    await showBoard(w, one, 'PM: shop');
    await expect(board(w).locator('[data-pm-job]')).not.toContainText('needs you');

    // ── pause the one: the other goes on ─────────────────────────────────────
    await board(w).locator('[data-pm-control="pause"]').click();
    await expect(board(w).locator('[data-pm-paused="user"]')).toBeVisible();
    expect(await held(w, [one, two])).toEqual(['user', '-']);
    await expect(summary).toHaveText('1 needs you · 1 PM paused · 1 working');
    await showBoard(w, two, 'PM: till');
    await expect(board(w).locator('[data-pm-paused]')).toHaveCount(0);
    await begin(two, 'b2');

    // ── ...and so it is when the app is opened again ─────────────────────────
    await expectSaved(first.home, (ws) => JSON.stringify(ws).split('"state":"paused"').length === 2, 'the pause of one');
    await first.close();
    a = await launchApp({ home: first.home, env: ENV });
    w = a.window;
    await expect(row(w, 'PM: till')).toBeVisible({ timeout: 25_000 });
    for (const title of ['PM: shop', 'PM: till']) await row(w, title).locator('[data-rail-title]').click();
    one = await live('PM: shop');
    two = await live('PM: till');
    expect(await held(w, [one, two])).toEqual(['user', '-']);
    expect((await call('start', one, { folder: trees.a1, prompt: 'x', name: 'W-a2', item: 'a2' })).reason).toContain('PAUSED');
    await expect(project(w, 'shop').locator('[data-project-summary]')).toContainText('1 PM paused');

    // ── all of them at once: what the user had paused by itself stays so ─────
    // said in a box on screen, and to a screen reader
    const said = w.getByRole('status');
    const boxes: string[] = [];
    w.on('dialog', (d) => {
      boxes.push(d.message());
      void d.accept();
    });
    await all(w, 'pause');
    await expect.poll(() => held(w, [one, two])).toEqual(['user', 'user']);
    await expect(project(w, 'shop').locator('[data-project-summary]')).toContainText('paused');
    await expect(project(w, 'shop').locator('[data-project-summary]')).not.toContainText('PM paused');
    await project(w, 'shop').locator('[data-project-menu]').click();
    await expect(w.locator('[data-group-menu-item="all-pause"]')).toHaveCount(0);
    await w.locator('[data-group-menu-item="all-resume"]').click();
    await expect.poll(() => held(w, [one, two])).toEqual(['user', '-']);
    await expect(said.filter({ hasText: 'PM: shop stays paused, because you paused it by itself.' })).toHaveCount(1);
    expect(boxes).toEqual(['The work of 1 PM goes on. PM: shop stays paused, because you paused it by itself.']);
    // the PM that goes on is told, and the other hears nothing
    const heard = (title: string): Locator => w.getByRole('region', { name: `Conversation — ${title}` }).getByText('the user has resumed your work on this project');
    await row(w, 'PM: till').locator('[data-rail-title]').click();
    await w.locator('[data-vtab="feed"]:visible').click();
    await expect(heard('PM: till').first()).toBeAttached({ timeout: 25_000 });

    await all(w, 'stop');
    await expect.poll(() => held(w, [one, two])).toEqual(['stop', 'stop']);
    // its own button is what lets it go on
    await showBoard(w, one, 'PM: shop');
    await expect(board(w).locator('[data-pm-paused="stop"]')).toBeVisible();
    await board(w).locator('[data-pm-control="resume"]').click();
    await expect.poll(() => held(w, [one, two])).toEqual(['-', 'stop']);
  });
});

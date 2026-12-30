// A PM session picks its job back up after a relaunch (issue 2148), in the real
// app: the sessions that were at work come back without anybody looking at
// them, go on, and the PM session hears where everything stands. What each
// single case comes to is a unit test (`resume-plan.test`, `job-resume.test`).
//
// The fake AI and no real turns: the PM session's tool calls are played through
// the production handlers, as `pm-endings.spec.ts` does. `!hang` holds a session
// in the middle of a turn, which is where the app is closed.
import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, pollAsync } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob } from './fixtures/pm-job';
import { addSession, answerClosePm, openProject, pmOpener, sessionRow } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();

interface Answer {
  ok: boolean;
  reason?: string;
  value?: Record<string, unknown>;
}
interface Live {
  cardId: string;
  liveId: string;
}
interface CardRow {
  cardId: string;
  title: string;
  liveId?: string;
}

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };

test.describe('a job after a relaunch (issue 2148)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const cards = async (): Promise<CardRow[]> => (await a!.window.evaluate(() => window.switchboard.sessions.cards()));
  const cardOf = (title: string): Promise<Live> =>
    pollAsync(async () => {
      const c = (await cards()).find((x) => x.title === title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `no live session for "${title}"`);

  const call = (name: string, from: string, args: Record<string, unknown>): Promise<Answer> =>
    a!.app.evaluate(
      (_e, [t, caller, input]) => {
        const g = globalThis as unknown as Record<string, unknown>;
        type Fn = (c: string, i: unknown, s?: unknown) => Answer | Promise<Answer>;
        if (t === 'start') return (g.__switchboardStartSession as Fn)(caller, input);
        if (t === 'report') return (g.__switchboardWorkerReport as Fn)(caller, input.outcome, input.summary);
        return (g.__switchboardPm as Record<string, Fn>)[t](caller, input);
      },
      [name, from, args] as const
    );
  const must = async (name: string, from: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const r = await call(name, from, args);
    expect(r.ok, r.reason).toBe(true);
    return r.value ?? {};
  };
  /** A prompt from switchboard itself: one from the window would make the session the user's. */
  const say = async (cardId: string, text: string): Promise<void> => {
    const sent = await a!.app.evaluate(
      (_e, [to, t]) => {
        const pm = (globalThis as unknown as { __switchboardPm: { deps: { tell(c: string, t: string): boolean } } }).__switchboardPm;
        return pm.deps.tell(to, t);
      },
      [cardId, text] as const
    );
    expect(sent).toBe(true);
  };
  const saved = (needle: string, what: string): Promise<void> => expectSaved(a!.home, (ws) => JSON.stringify(ws).includes(needle), what);
  /** In the middle of a turn, and written down as that. */
  const hang = async (title: string): Promise<Live> => {
    const s = await cardOf(title);
    await say(s.cardId, '!hang');
    await expect
      .poll(async () => (await a!.window.evaluate(() => window.switchboard.sessions.summaries())).find((x) => x.id === s.liveId)?.status)
      .toBe('working');
    return s;
  };

  const repository = (trees: string[]): { repo: string; at: (n: string) => string } => {
    const base = fs.realpathSync.native(tempProjectFolder());
    const repo = path.join(base, 'job-repo');
    const at = (n: string): string => path.join(base, `job-wt-${n}`);
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    for (const n of trees) git(repo, 'worktree', 'add', '-q', '-b', `feat/${n}`, at(n));
    return { repo, at };
  };

  const openPm = (w: Page): Promise<void> => pmOpener(w).click();
  /** The window comes back on the tab it was closed on, which can be the board. */
  const openChat = async (w: Page): Promise<void> => {
    await openPm(w);
    await w.locator('[data-vtab="feed"]').click();
  };
  const openBoard = async (w: Page): Promise<void> => {
    await openPm(w);
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(w.locator('[data-pm-board]')).toBeVisible();
  };

  /** A job with items 1, 2 and 3; worker sessions W-1 and W-2 on the first two. */
  const jobOfThree = async (repo: string, at: (n: string) => string): Promise<Live> => {
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    await expect(w.getByText('job-repo').first()).toBeVisible({ timeout: 25_000 });
    const pm = await cardOf('job-repo');
    await makePm(a, pm.cardId);
    await startJob(a, pm, { words: 'Three tickets', typed: true });
    await must('addItems', pm.liveId, { items: ['1', '2', '3'].map((id) => ({ id, title: `Ticket ${id}` })) });
    for (const id of ['1', '2']) {
      await must('start', pm.liveId, { folder: at(id), prompt: `Do ${id}`, name: `W-${id}`, item: id });
      await cardOf(`W-${id}`);
    }
    await must('updateItem', pm.liveId, { item: '2', stage: 'QA' });
    return pm;
  };
  const row = (w: Page, id: string) => w.locator(`[data-pm-row="${id}"]`);
  const relaunch = async (home: string): Promise<Page> => {
    a = await launchApp({ home, env: ENV });
    return a.window;
  };

  test('closed in mid-job: the board is the same, the cut-off session goes on, and the dead one can be replaced where it worked', async () => {
    test.setTimeout(180_000);
    const { repo, at } = repository(['1', '2']);
    await jobOfThree(repo, at);
    const home = a!.home;
    await openBoard(a!.window);
    await expect(row(a!.window, '2')).toContainText('QA');
    // one is in the middle of its work; the other's process ends with work that is not committed
    fs.writeFileSync(path.join(at('2'), 'half.txt'), 'half done\n');
    await hang('W-1');
    const two = await cardOf('W-2');
    await say(two.cardId, '!exit 3');
    await saved('"failed":"died"', 'the dead worker session');
    await hang('job-repo');
    await saved('"turn":true', 'the turn of the PM session');
    await saved('"working":true', 'the turn of W-1');
    await a!.close();

    const w = await relaunch(home);
    // nobody clicks it: it is a row in the list, and it comes back
    const one = await cardOf('W-1');
    const pm = await cardOf('job-repo');
    expect((await cards()).find((c) => c.title === 'W-2')?.liveId).toBeUndefined();
    await openChat(w);
    await expect(w.getByText('Pick it up where it stands').first()).toBeVisible({ timeout: 40_000 });
    await expect(w.getByText('"W-2" ended by itself without a report. REPLACE IT').first()).toBeVisible();
    await expect(w.getByText('1 file not committed').first()).toBeVisible();
    await openBoard(w);
    await expect(row(w, '1')).toContainText('Working');
    await expect(row(w, '2')).toContainText('QA');
    await expect(row(w, '3')).toContainText('Queued');

    // the one retry goes where the first one worked, and nowhere else
    const again = { prompt: 'Go on', name: 'W-2b', item: '2' };
    expect((await call('start', pm.liveId, { ...again, folder: repo })).reason).toContain('that same folder');
    await must('start', pm.liveId, { ...again, folder: at('2') });
    await cardOf('W-2b');
    expect(fs.readFileSync(path.join(at('2'), 'half.txt'), 'utf8')).toBe('half done\n');

    // ...and the one that went on is the same session: it still owes its report, and gives it
    await sessionRow(w, 'W-1').locator('[data-rail-title]').click();
    await expect(w.getByText('the app was closed while you were working').first()).toBeVisible({ timeout: 25_000 });
    await must('report', one.liveId, { outcome: 'done', summary: 'Finished after the restart' });
    await openChat(w);
    await expect(w.getByText('Finished after the restart').first()).toBeVisible({ timeout: 25_000 });
  });

  test('closed with another project on screen: the job is picked up all the same, and its project is not shown (issue 2252)', async () => {
    test.setTimeout(180_000);
    const { repo, at } = repository(['1', '2']);
    await jobOfThree(repo, at);
    const home = a!.home;
    const w1 = a!.window;
    const pick = (dir: string): Promise<void> =>
      a!.app.evaluate(({ dialog }, d) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
      }, dir);
    await pick(repo);
    await w1.locator('[data-rail-open-project]').click();
    const dlg = w1.getByTestId('open-project-dialog');
    await dlg.locator('[data-open-project-browse]').click();
    await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
    await dlg.locator('[data-open-project-ok]').click();
    const card = (w: Page) => w.locator('[data-project-card]').filter({ hasText: 'job-repo' });
    await expect(card(w1)).toBeVisible({ timeout: 15_000 });
    await hang('W-1');
    await hang('job-repo');
    // the user goes to a session that is in no project, and that is what they close the app on
    const loose = path.join(fs.realpathSync.native(tempProjectFolder()), 'loose');
    fs.mkdirSync(loose);
    await pick(loose);
    await w1.getByRole('button', { name: '+ session' }).click();
    const mark = (w: Page) => w.locator('nav .rail-row').filter({ hasText: 'loose' }).locator('[data-showing-mark]');
    await expect(mark(w1)).toHaveCount(1, { timeout: 25_000 });
    await saved('"turn":true', 'the turn of the PM session');
    await saved('"working":true', 'the turn of W-1');
    await saved('"kept":{"', 'the workspace of the project');
    await a!.close();

    const w = await relaunch(home);
    const pm = await cardOf('job-repo');
    await cardOf('W-1');
    // with the project never on screen
    await expect(mark(w)).toHaveCount(1);
    await expect(card(w).locator('[data-showing-mark]')).toHaveCount(0);
    await expect(w.locator('.dv-tab').filter({ hasText: 'job-repo' })).toHaveCount(0);
    // ...and there it is, told, in the session that was opened by itself
    await openChat(w);
    await expect(w.getByText('Pick it up where it stands').first()).toBeVisible({ timeout: 40_000 });
    expect(await cardOf('job-repo')).toEqual(pm);
  });

  test('two PMs in a project, one closed for now: the other comes back with its work, and that one stays closed (issue 2432)', async () => {
    test.setTimeout(240_000);
    const { repo, at } = repository(['1', '2', 'desk', '9']);
    const shut = await jobOfThree(repo, at);
    const w1 = a!.window;
    await addSession(a!, at('desk'));
    const other = await cardOf('job-wt-desk');
    await makePm(a!, other.cardId);
    await openProject(a!, repo);
    await startJob(a!, other, { words: 'Another ticket', typed: true });
    await must('addItems', other.liveId, { items: [{ id: '9', title: 'Ticket 9' }] });
    await must('start', other.liveId, { folder: at('9'), prompt: 'Do 9', name: 'W-9', item: '9' });
    await cardOf('W-9');
    for (const title of ['W-1', 'W-9', 'job-wt-desk']) await hang(title);
    const home = a!.home;
    await saved('"turn":true', 'the turn of the PM that stays open');
    await expectSaved(home, (ws) => (JSON.stringify(ws).match(/"working":true/g) ?? []).length === 2, 'the turns of W-1 and W-9');
    const rowOf = (w: Page, id: string) => w.locator(`nav .rail-row:has([data-rail-open="${id}"])`);
    await rowOf(w1, shut.cardId).click({ button: 'right' });
    await w1.locator('[data-rail-menu-item="close"]').click();
    await answerClosePm(w1, 'keep');
    await saved('"keptClosed":true', 'that the user closed one');
    await a!.close();

    const w = await relaunch(home);
    await cardOf('job-wt-desk');
    await cardOf('W-9');
    // a turn of the closed one's worker session was cut off, and is ended
    await cardOf('W-1');
    await rowOf(w, other.cardId).locator('[data-rail-title]').click();
    await w.locator('[data-vtab="feed"]:visible').click();
    await expect(w.getByText('Pick it up where it stands').first()).toBeVisible({ timeout: 40_000 });
    await w.waitForTimeout(3_000);
    expect((await cards()).find((c) => c.cardId === shut.cardId)?.liveId).toBeUndefined();
    await expect(rowOf(w, shut.cardId).locator('[data-rail-state]')).toHaveText('closed');
  });

  test('a paused job stays paused: nothing is opened, and nobody is told anything until Resume', async () => {
    test.setTimeout(180_000);
    const { repo, at } = repository(['1', '2']);
    await jobOfThree(repo, at);
    const home = a!.home;
    await hang('W-1');
    await openBoard(a!.window);
    await a!.window.locator('[data-pm-control="pause"]').click();
    await saved('"state":"paused"', 'the paused job');
    await saved('"working":true', 'the turn of W-1');
    await a!.close();

    const w = await relaunch(home);
    await openBoard(w);
    await expect(w.locator('[data-pm-paused="user"]')).toBeVisible();
    // the PM session is on screen, so its own card has started it: from here on there was time for more
    await cardOf('job-repo');
    await expect.poll(async () => (await cards()).filter((c) => c.liveId).map((c) => c.title)).toEqual(['job-repo']);
    await openChat(w);
    await expect(w.getByText('Three tickets').first()).toBeVisible();
    await expect(w.getByText('The app was closed since you last worked on it')).toHaveCount(0);

    await openBoard(w);
    await w.locator('[data-pm-control="resume"]').click();
    await expect(w.locator('[data-pm-paused]')).toHaveCount(0);
    await cardOf('W-1');
    await cardOf('W-2');
    await openChat(w);
    await expect(w.getByText('The app was closed since you last worked on it').first()).toBeVisible({ timeout: 40_000 });
  });

  test('Resume in the PM session’s menu, with that session closed: it opens, the job goes on, and it is told once (issue 2172)', async () => {
    test.setTimeout(180_000);
    const { repo, at } = repository(['1', '2']);
    const before = await jobOfThree(repo, at);
    const home = a!.home;
    const pmRow = (w: Page) => pmOpener(w);
    const resume = (w: Page) => w.locator('[data-rail-menu-item="pm-resume"]');
    await hang('W-1');
    // running: nothing to resume
    await pmRow(a!.window).click({ button: 'right' });
    await expect(a!.window.locator('[data-rail-menu-item]').first()).toBeVisible();
    await expect(resume(a!.window)).toHaveCount(0);
    await a!.window.keyboard.press('Escape');
    // another session is the one on screen, so a relaunch does not open the PM session
    await sessionRow(a!.window, 'W-2').locator('[data-rail-title]').click();
    expect(await a!.window.evaluate((id) => window.switchboard.pm.control(id, 'pause'), before.cardId)).toEqual({ ok: true });
    await saved('"state":"paused"', 'the paused job');
    await saved('"working":true', 'the turn of W-1');
    await a!.close();

    const w = await relaunch(home);
    await cardOf('W-2');
    await expect(pmRow(w)).toBeVisible({ timeout: 25_000 });
    expect((await cards()).filter((c) => c.liveId).map((c) => c.title)).toEqual(['W-2']);

    // every message the job's side sends from here on, and to whom. One that is worded when it
    // goes in (issue 2194) is written down then, with those words
    await a!.app.evaluate(() => {
      const g = globalThis as unknown as {
        __told: { to: string; text: string }[];
        __switchboardPm: { deps: { tell(to: string, text: string | (() => string | undefined), ...rest: unknown[]): boolean } };
      };
      g.__told = [];
      const { deps } = g.__switchboardPm;
      const tell = deps.tell.bind(deps);
      deps.tell = (to, text, ...rest) => {
        if (typeof text === 'string') {
          g.__told.push({ to, text });
          return tell(to, text, ...rest);
        }
        const words = (): string | undefined => {
          const now = text();
          if (now !== undefined) g.__told.push({ to, text: now });
          return now;
        };
        return tell(to, words, ...rest);
      };
    });
    const told = () => a!.app.evaluate(() => (globalThis as unknown as { __told: { to: string; text: string }[] }).__told);

    await pmRow(w).click({ button: 'right' });
    await expect(resume(w)).toHaveText('Resume the work');
    await resume(w).click();
    // the PM session and the one that was cut off open by themselves
    await cardOf('job-repo');
    await cardOf('W-1');
    const state = () => w.evaluate(async () => (await window.switchboard.pm.all())[0].job?.state);
    await expect.poll(state).toBe('running');
    await pmRow(w).click({ button: 'right' });
    await expect(w.locator('[data-rail-menu-item]').first()).toBeVisible();
    await expect(resume(w)).toHaveCount(0);
    await w.keyboard.press('Escape');

    // one message to each: the PM session hears everything, the other to go on
    const pm = await cardOf('job-repo');
    const one = await cardOf('W-1');
    await expect.poll(async () => (await told()).length, { timeout: 40_000 }).toBe(2);
    await openChat(w);
    await expect(w.getByText('The app was closed since you last worked on it').first()).toBeVisible({ timeout: 25_000 });
    // the job goes on: the next item can be started, which a paused job refuses
    await must('start', pm.liveId, { folder: at('2'), prompt: 'Do 3', name: 'W-3', item: '3' });
    await cardOf('W-3');
    const all = await told();
    expect(all.map((m) => m.to).sort()).toEqual([pm.cardId, one.cardId].sort());
    expect(all.find((m) => m.to === pm.cardId)?.text).toContain('the user has resumed your work on this project');
  });

  test('Resume with the PM session on screen and its process ended: its card takes the new session over (issue 2172)', async () => {
    test.setTimeout(180_000);
    const { repo, at } = repository(['1', '2']);
    const before = await jobOfThree(repo, at);
    const w = a!.window;
    await openChat(w);
    await w.locator('[data-vtab="pm-board"]').click();
    await w.locator('[data-pm-control="pause"]').click();
    await expect(w.locator('[data-pm-paused="user"]')).toBeVisible();
    await w.locator('[data-vtab="feed"]').click();
    await say(before.cardId, '!exit 3');
    // not by the words alone: the playbook in the conversation has them too
    const over = w.getByTestId('card-overlay').getByText('Session ended');
    await expect(over).toBeVisible({ timeout: 25_000 });

    await pmOpener(w).click({ button: 'right' });
    await w.locator('[data-rail-menu-item="pm-resume"]').click();
    // an ended session keeps its id until the next one is there
    await expect.poll(async () => (await cardOf('job-repo')).liveId).not.toBe(before.liveId);
    const now = await cardOf('job-repo');
    expect(now.cardId).toBe(before.cardId);
    // the card on screen shows that session: its message is there, and nothing offers to restart it
    await expect(over).toHaveCount(0);
    await expect(w.getByText('the user has resumed your work on this project').first()).toBeVisible({ timeout: 40_000 });
    await expect(w.getByRole('button', { name: 'Restart', exact: true })).toHaveCount(0);
    // it is the one main started, and stays so: no third one
    await must('start', now.liveId, { folder: at('2'), prompt: 'Do 3', name: 'W-3', item: '3' });
    await cardOf('W-3');
    expect(await cardOf('job-repo')).toEqual(now);
    await w.locator('textarea:visible').last().fill('still there?');
    await w.locator('textarea:visible').last().press('Enter');
    await expect(w.getByText('still there?').first()).toBeVisible({ timeout: 25_000 });
    expect(await cardOf('job-repo')).toEqual(now);
  });

  test('closed again right after it opened: nothing is started twice, and the job is still picked up', async () => {
    test.setTimeout(180_000);
    const { repo, at } = repository(['1', '2']);
    await jobOfThree(repo, at);
    const home = a!.home;
    for (const s of ['W-1', 'W-2', 'job-repo']) await hang(s);
    await expectSaved(home, (ws) => (JSON.stringify(ws).match(/"working":true/g) ?? []).length === 2, 'both turns');
    await saved('"turn":true', 'the turn of the PM session');
    await a!.close();

    await relaunch(home);
    await a!.close();

    const w = await relaunch(home);
    for (const s of ['W-1', 'W-2']) await cardOf(s);
    await openChat(w);
    await expect(w.getByText('Pick it up where it stands').first()).toBeVisible({ timeout: 40_000 });
    const now = await cards();
    expect(now.map((c) => c.title).sort()).toEqual(['W-1', 'W-2', 'job-repo']);
    const live = now.map((c) => c.liveId);
    expect(new Set(live).size).toBe(3);
    // every item still has the one session it had
    const job = await w.evaluate(async () => (await window.switchboard.pm.all())[0].job);
    expect(job?.items.map((i) => [i.id, i.stage, i.sessions.length])).toEqual([
      ['1', 'Working', 1],
      ['2', 'QA', 1],
      ['3', 'Queued', 0],
    ]);
  });
});

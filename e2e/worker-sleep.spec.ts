// A finished worker session goes to sleep while its item waits (issue 2377), in
// the real app: its process ends, its card and conversation stay, and it wakes
// with the first message. Every rule of when it may sleep is a unit test
// (`worker-sleep.test`).
//
// The fake AI and no real turns: the PM's tool calls are played through the
// production handlers, as `pm-resume.spec.ts` does. The quarter of an hour is
// `SWITCHBOARD_E2E_SLEEP_AFTER_MS`.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  closeSettings,
  expectSaved,
  launchApp,
  LaunchedApp,
  openSettingsTab,
  pollAsync,
  readWorkspaceFile,
  writeWorkspaceFile,
} from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob } from './fixtures/pm-job';
import { answerClosePm, openProject, pmOpener, sessionRow } from './fixtures/two-projects';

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

const AFTER_MS = 2_000;
const ENV = {
  SWITCHBOARD_FAKE_PROVIDER: 'stream',
  SWITCHBOARD_E2E_SIBLING_SEND: '1',
  SWITCHBOARD_E2E_PM: '1',
  SWITCHBOARD_E2E_SLEEP_AFTER_MS: String(AFTER_MS),
};

test.describe('a finished worker session that sleeps (issue 2377)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const cards = () => a!.window.evaluate(() => window.switchboard.sessions.cards());
  const cardOf = (title: string): Promise<Live> =>
    pollAsync(async () => {
      const c = (await cards()).find((x) => x.title === title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `no live session for "${title}"`);
  const isAsleep = async (title: string): Promise<boolean> => !!(await cards()).find((c) => c.title === title)?.asleep;
  const asleep = (title: string): Promise<void> => expect.poll(() => isAsleep(title), { timeout: 30_000 }).toBe(true);

  const call = (name: 'start' | 'report' | 'send' | 'addItems' | 'endItem', from: string, args: Record<string, unknown>): Promise<Answer> =>
    a!.app.evaluate(
      (_e, [t, caller, input]) => {
        const g = globalThis as unknown as Record<string, unknown>;
        type Fn = (c: string, i: unknown, s?: unknown) => Answer | Promise<Answer>;
        if (t === 'start') return (g.__switchboardStartSession as Fn)(caller, input);
        if (t === 'report') return (g.__switchboardWorkerReport as Fn)(caller, input.outcome, input.summary);
        if (t === 'send') return (g.__switchboardSendToSession as Fn)(caller, input.to, input.message);
        return (g.__switchboardPm as Record<string, Fn>)[t](caller, input);
      },
      [name, from, args] as const
    );
  const must = async (...c: Parameters<typeof call>): Promise<Record<string, unknown>> => {
    const r = await call(...c);
    expect(r.ok, r.reason).toBe(true);
    return r.value ?? {};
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

  /**
   * A job with a worker session on items 1 and 2; the first one has reported.
   * `built`: Switchboard makes the first one's worktree, so that it is Switchboard's to remove.
   */
  const jobWithOneDone = async (
    repo: string,
    at: (n: string) => string,
    built = false,
    opts: { env?: Record<string, string>; before?: () => Promise<void> } = {}
  ): Promise<{ pm: Live; one: Live; tree: string }> => {
    a = await launchApp({ seedFolder: repo, env: { ...ENV, ...opts.env } });
    await expect(a.window.getByText('job-repo').first()).toBeVisible({ timeout: 25_000 });
    const pm = await cardOf('job-repo');
    await makePm(a, pm.cardId);
    if (built) await openProject(a, repo);
    await startJob(a, pm, { words: 'Two tickets', typed: true });
    await must('addItems', pm.liveId, { items: ['1', '2'].map((id) => ({ id, title: `Ticket ${id}` })) });
    const begin = (id: string, where: Record<string, unknown>) => must('start', pm.liveId, { ...where, prompt: `Do ${id}`, name: `W-${id}`, item: id });
    const { folder } = await begin('1', built ? { branch: 'feat/built' } : { folder: at('1') });
    const tree = typeof folder === 'string' ? folder : at('1');
    await begin('2', { folder: at('2') });
    let one = await cardOf('W-1');
    await cardOf('W-2');
    // with a worktree to build first, `start` does not wait until it is tied to its PM
    await expect
      .poll(async () => (await a!.window.evaluate(() => window.switchboard.sessions.startedAll())).map((x) => x.cardId), { timeout: 25_000 })
      .toContain(one.cardId);
    if (opts.before) {
      await opts.before();
      one = await cardOf('W-1');
    }
    await must('report', one.liveId, { outcome: 'done', summary: 'The first is done' });
    return { pm, one, tree };
  };

  const word = (w: Page, name: string): Locator => sessionRow(w, name).locator('[data-rail-state]');
  const open = (w: Page, name: string): Promise<void> => sessionRow(w, name).locator('[data-rail-title]').click();
  const sleepingCard = (w: Page): Locator => w.locator('[data-sleeping-card]:visible');
  const toPm = (w: Page): Promise<void> => pmOpener(w).click();

  test('it sleeps, says so, and wakes with its PM\'s message, then with the user\'s; nobody else sleeps', async () => {
    test.setTimeout(180_000);
    const { repo, at } = repository(['1', '2']);
    const { pm, one } = await jobWithOneDone(repo, at);
    const w = a!.window;
    await asleep('W-1');
    await expect(word(w, 'W-1')).toHaveText('sleeping');
    // no process is left of it, and nothing asks for the user
    expect((await w.evaluate(() => window.switchboard.sessions.summaries())).some((s) => s.id === one.liveId)).toBe(false);
    // `@` still offers it, and has its conversation to hand on
    expect((await w.evaluate(() => window.switchboard.sessions.summaries())).filter((s) => s.name === 'W-1')).toMatchObject([{ id: one.cardId, asleep: true }]);
    const named = await w.evaluate((id) => window.switchboard.sessions.resolveMentions(id, 'What did @W-1 do?'), pm.liveId);
    expect(named?.ok && named.prompt).toContain('Do 1');
    // the PM, and the one that has not reported, stay awake for longer than it took
    await w.waitForTimeout(2 * AFTER_MS);
    expect(await isAsleep('W-2')).toBe(false);
    expect(await isAsleep('job-repo')).toBe(false);

    // looking at it wakes nothing
    await open(w, 'W-1');
    await expect(sleepingCard(w)).toBeVisible();
    await w.waitForTimeout(1_500);
    expect(await isAsleep('W-1')).toBe(true);
    await toPm(w);

    // two at once, to the id the PM was given when it started it
    const sent = await Promise.all(['And the docs', 'And the tests'].map((message) => must('send', pm.liveId, { to: one.liveId, message })));
    for (const r of sent) expect(['submitted', 'waking']).toContain(r.outcome);
    const again = await cardOf('W-1');
    expect(again.cardId).toBe(one.cardId);
    expect(again.liveId).not.toBe(one.liveId);
    await open(w, 'W-1');
    for (const text of ['And the docs', 'And the tests']) {
      await expect(w.getByText(`FAKE-REPLY`).filter({ hasText: text }).last()).toBeVisible({ timeout: 25_000 });
      await expect(w.locator('[data-feed-block="user"]:visible').filter({ hasText: text })).toHaveCount(1);
    }
    // the conversation it had is still there
    await expect(w.getByText('Do 1').first()).toBeVisible();

    // its next report reaches the PM, and it sleeps again
    await must('report', again.liveId, { outcome: 'done', summary: 'With docs and tests' });
    await toPm(w);
    await w.locator('[data-vtab="feed"]:visible').click();
    await expect(w.getByText('With docs and tests').first()).toBeVisible({ timeout: 25_000 });
    await asleep('W-1');

    // the user writes to it on its card
    await open(w, 'W-1');
    await sleepingCard(w).locator('[data-sleeping-text]').fill('One from me');
    await sleepingCard(w).locator('[data-sleeping-text]').press('Enter');
    await cardOf('W-1');
    await expect(sleepingCard(w)).toHaveCount(0, { timeout: 25_000 });
    await expect(w.getByText('FAKE-REPLY').filter({ hasText: 'One from me' }).last()).toBeVisible({ timeout: 25_000 });
    // it is the user's now: it stays awake, off the screen too
    await toPm(w);
    await w.waitForTimeout(3 * AFTER_MS);
    expect(await isAsleep('W-1')).toBe(false);
  });

  test('one that was moved to an AI that keeps no conversation file: asleep it says so, awake it is read again (issue 2347)', async () => {
    test.setTimeout(180_000);
    const { repo, at } = repository(['1', '2']);
    const { pm, one } = await jobWithOneDone(repo, at, false, {
      env: { SWITCHBOARD_FAKE_PROVIDER: 'both' },
      before: async () => {
        const w = a!.window;
        await open(w, 'W-1');
        const chip = w.locator('[data-testid="composer-ai"]:visible');
        await expect(chip).toBeVisible({ timeout: 25_000 });
        await chip.click();
        await w.locator('[data-testid="ai-switch-menu"]').locator('[data-ai-row="fake-acp"]').click();
        await expect(chip).toHaveAttribute('data-provider', 'fake-acp', { timeout: 25_000 });
        // it is briefed as it is opened, and that is its first turn
        await expect(w.getByText('ACP reply to: # Briefed continuation').first()).toBeVisible({ timeout: 25_000 });
        await toPm(w);
      },
    });
    const w = a!.window;
    const asked = async (): Promise<string> => {
      const r = await w.evaluate((id) => window.switchboard.sessions.resolveMentions(id, 'What did @W-1 do?'), pm.liveId);
      return r?.ok ? r.prompt : '';
    };
    expect(await asked()).toContain('ACP reply to:');
    await asleep('W-1');
    const text = await asked();
    expect(text).toContain('It can be read once it is awake');
    expect(text).not.toMatch(/Nothing has been said|the whole conversation|ACP reply to:/);
    await must('send', pm.liveId, { to: one.liveId, message: 'And the docs' });
    await cardOf('W-1');
    // awake: the message, and what was said before it slept
    await expect.poll(asked, { timeout: 25_000 }).toContain('And the docs');
    const awake = await asked();
    expect(awake).toContain('Fake ACP: ACP reply to: # Briefed continuation');
    expect(awake).not.toContain('asleep');
  });

  /** Its folder is away for a moment, so what the PM sends waits on the card. */
  const leaveWaiting = async (pm: Live, folder: string, message: string): Promise<void> => {
    // Windows lets go of the folder a moment after the process that worked in it is gone
    await expect(() => fs.renameSync(folder, `${folder}-elsewhere`)).toPass({ timeout: 15_000 });
    expect((await must('send', pm.liveId, { to: 'W-1', message })).failed).toContain('folder');
    await expect(word(a!.window, 'W-1')).toHaveText('cannot wake');
  };

  test('one with a schedule of its own stays awake until that is deleted; stopped work does not start by itself, not after a restart either', async () => {
    test.setTimeout(180_000);
    const { repo, at } = repository(['1', '2']);
    const { pm } = await jobWithOneDone(repo, at);
    let w = a!.window;
    const two = await cardOf('W-2');
    const tell = (message: string) => must('send', pm.liveId, { to: two.liveId, message });
    const report = () => must('report', two.liveId, { outcome: 'done', summary: 'The second is done' });
    await tell('!cron');
    await report();
    await toPm(w);
    await asleep('W-1');
    await w.waitForTimeout(3 * AFTER_MS);
    expect(await isAsleep('W-2')).toBe(false);
    await tell('!cron off');
    await report();
    await asleep('W-2');

    await leaveWaiting(pm, at('1'), 'Work that was stopped');
    await w.evaluate((id) => window.switchboard.pm.control(id, 'stop'), pm.cardId);
    const home = a!.home;
    await expectSaved(home, (ws) => JSON.stringify(ws).includes('"why":"stop"'), 'the stop');
    await a!.close();
    fs.renameSync(`${at('1')}-elsewhere`, at('1'));

    a = await launchApp({ home, env: ENV });
    w = a.window;
    await cardOf('job-repo');
    await w.waitForTimeout(5_000);
    expect(await isAsleep('W-1')).toBe(true);
    await open(w, 'W-1');
    await expect(sleepingCard(w)).toContainText('goes in when you resume the work');
    await toPm(w);
    // resumed: it goes in by itself, once
    await w.evaluate((id) => window.switchboard.pm.control(id, 'resume'), pm.cardId);
    await cardOf('W-1');
    await open(w, 'W-1');
    await expect(w.getByText('FAKE-REPLY').filter({ hasText: 'Work that was stopped' }).last()).toBeVisible({ timeout: 25_000 });
    await expect(w.locator('[data-feed-block="user"]:visible').filter({ hasText: 'Work that was stopped' })).toHaveCount(1);
  });

  test('its card says what it has to tell the user, however much that is, and its box can still be used (issue 2334)', async () => {
    test.setTimeout(180_000);
    const { repo, at } = repository(['1', '2']);
    const { one } = await jobWithOneDone(repo, at);
    await toPm(a!.window);
    await asleep('W-1');
    const home = a!.home;
    await expectSaved(home, (ws) => JSON.stringify(ws).includes('"sleep":{"at"'), 'the sleep of W-1');
    await a!.close();
    const ws = readWorkspaceFile(home) as Record<string, unknown>;
    ws.historyRepairs = Array.from({ length: 8 }, (_, i) => ({
      id: `adopted:${one.cardId}:n${i}`,
      kind: 'adopted',
      cardId: one.cardId,
      cardTitle: 'W-1',
      nativeSessionId: `n${i}`,
    }));
    writeWorkspaceFile(home, ws);

    a = await launchApp({ home, env: ENV });
    const w = a.window;
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1008, 700);
    });
    await cardOf('job-repo');
    await open(w, 'W-1');
    await expect(sleepingCard(w)).toBeVisible();
    const notices = w.getByTestId('card-notices');
    await expect(notices.locator('[data-notice-place="1"]')).toContainText('1 of 8');
    const [shown, all, card] = await notices.evaluate((el) => [el.clientHeight, el.scrollHeight, el.parentElement!.clientHeight]);
    expect(all).toBeGreaterThan(shown);
    expect(shown).toBeLessThanOrEqual(Math.ceil(card / 3));
    // the box and its button are in the window as they are, with nothing scrolled
    await expect(sleepingCard(w).locator('[data-sleeping-text]')).toBeInViewport({ ratio: 1 });
    await expect(sleepingCard(w).locator('[data-sleeping-wake]')).toBeInViewport({ ratio: 1 });
    expect(await sleepingCard(w).evaluate((el) => el.parentElement!.scrollTop)).toBe(0);
    await sleepingCard(w).locator('[data-sleeping-text]').fill('Fix the blocker please');
    await w.keyboard.press('Enter');
    await expect(w.getByText('FAKE-REPLY').filter({ hasText: 'Fix the blocker please' }).last()).toBeVisible({ timeout: 25_000 });
    // awake, and still told
    await expect(notices.locator('[data-card-notice]')).toHaveCount(8);
  });

  test('a review marked as seen keeps it awake, with "Inject findings" working; Inject and "Got it" let it sleep (issue 2334)', async () => {
    test.setTimeout(240_000);
    const { repo, at } = repository(['1', '2']);
    // by its card: "Code Reviewer of W-1" is a row as well
    const rowOf = (s: Live): Locator => a!.window.locator('nav .rail-row', { has: a!.window.locator(`[data-rail-open="${s.cardId}"]`) });
    const reviewed = async (s: Live): Promise<void> => {
      const w = a!.window;
      await rowOf(s).locator('[data-rail-title]').click();
      await w.locator('[data-testid="card-menu-button"]:visible').click();
      await w.getByTestId('card-menu').getByTestId('card-dispatch').click();
      await w.getByTestId('dispatch-task').fill('Read the change');
      await w.getByTestId('dispatch-go').click();
      await expect(w.getByTestId('dispatch-dialog')).toBeHidden({ timeout: 20_000 });
    };
    /** the review that came back to this session, as main has it */
    const back = async (s: Live): Promise<{ seen?: boolean } | undefined> =>
      ((await a!.window.evaluate(() => window.switchboard.events.list())) as { sessionId: string; kind: string; seen?: boolean }[]).find(
        (e) => e.sessionId === s.liveId && e.kind === 'dispatch-result'
      );
    for (const n of ['1', '2']) fs.appendFileSync(path.join(at(n), 'README.md'), 'changed\n');
    let two!: Live;
    const { one } = await jobWithOneDone(repo, at, false, {
      before: async () => {
        two = await cardOf('W-2');
        for (const s of [await cardOf('W-1'), two]) {
          await reviewed(s);
          await expect.poll(async () => !!(await back(s)), { timeout: 60_000 }).toBe(true);
        }
        // a review goes straight in here: one that waits in the message box is unsent text
        await a!.window.evaluate((id) => window.switchboard.sessions.setAcceptFromSiblings(id, true), (await cardOf('W-1')).cardId);
      },
    });
    const w = a!.window;
    await must('report', two.liveId, { outcome: 'done', summary: 'The second is done' });
    await toPm(w);
    for (const s of [one, two]) {
      await rowOf(s).click({ button: 'right' });
      await w.getByRole('menuitem', { name: 'Mark as seen', exact: true }).click();
    }
    for (const s of [one, two]) await expect.poll(async () => (await back(s))?.seen).toBe(true);
    // longer than it takes one with nothing to wait for
    await w.waitForTimeout(4 * AFTER_MS);
    expect([await isAsleep('W-1'), await isAsleep('W-2')]).toEqual([false, false]);

    const notice = w.locator('[data-card-notice="review"]:visible');
    await rowOf(one).locator('[data-rail-title]').click();
    await notice.locator('[data-inject-findings]').click();
    await expect(notice).toContainText('sent straight', { timeout: 25_000 });
    await rowOf(two).locator('[data-rail-title]').click();
    await expect(notice.locator('[data-inject-findings]')).toBeVisible();
    await notice.locator('[data-notice-got-it="review"]').click();
    await expect(notice).toHaveCount(0);
    await toPm(w);
    await asleep('W-2');
    await asleep('W-1');
  });

  test('a message that waits is not closed away: "Close finished" leaves it, the question names it, and its PM is told', async () => {
    test.setTimeout(120_000);
    const { repo, at } = repository(['1', '2']);
    const { pm } = await jobWithOneDone(repo, at);
    const w = a!.window;
    await must('report', (await cardOf('W-2')).liveId, { outcome: 'done', summary: 'The second is done' });
    await asleep('W-1');
    await leaveWaiting(pm, at('1'), 'Fix the blocker please');
    await toPm(w);
    const said: string[] = [];
    w.on('dialog', (d) => {
      said.push(d.message());
      void d.accept().catch(() => undefined);
    });
    await pmOpener(w).click({ button: 'right' });
    await w.locator('[data-rail-menu-item]').filter({ hasText: 'Close finished worker sessions' }).click();
    await expect.poll(async () => (await cards()).some((c) => c.title === 'W-2'), { timeout: 20_000 }).toBe(false);
    expect((await cards()).some((c) => c.title === 'W-1')).toBe(true);
    expect(said).toHaveLength(1);
    expect(said[0]).not.toContain('not been read');
    await w.keyboard.press('Escape');

    // by itself, after the user has read what goes with it
    said.length = 0;
    await open(w, 'W-1');
    await sleepingCard(w).locator('[data-sleeping-close]').click();
    await expect.poll(async () => (await cards()).some((c) => c.title === 'W-1'), { timeout: 20_000 }).toBe(false);
    expect(said.join()).toContain('has not been read by its session');
    await toPm(w);
    await w.locator('[data-vtab="feed"]:visible').click();
    await expect(w.getByText('NOT delivered').first()).toBeVisible({ timeout: 25_000 });
  });

  test('a PM closed for now stays closed over two restarts: its cut-off session finishes, what waits is counted on its row, and goes in once when it is opened (issue 2432)', async () => {
    test.setTimeout(240_000);
    const { repo, at } = repository(['2']);
    const { pm, tree } = await jobWithOneDone(repo, at, true);
    let w = a!.window;
    await asleep('W-1');
    await leaveWaiting(pm, tree, 'Kept for later');
    fs.renameSync(`${tree}-elsewhere`, tree);
    // the other one is in the middle of a turn
    const two = await cardOf('W-2');
    await a!.app.evaluate((_e, to) => {
      (globalThis as unknown as { __switchboardPm: { deps: { tell(c: string, t: string): boolean } } }).__switchboardPm.deps.tell(to, '!hang');
    }, two.cardId);
    const home = a!.home;
    await expectSaved(home, (ws) => JSON.stringify(ws).includes('"working":true'), 'the turn of W-2');
    await pmOpener(w).click({ button: 'right' });
    await w.locator('[data-rail-menu-item="close"]').click();
    await answerClosePm(w, 'keep');
    await expectSaved(home, (ws) => JSON.stringify(ws).includes('"keptClosed":true'), 'that the user closed the PM');
    await a!.close();

    const isShut = async (): Promise<void> => {
      expect((await cards()).find((c) => c.cardId === pm.cardId)?.liveId).toBeUndefined();
      expect(await isAsleep('W-1')).toBe(true);
    };
    const waits = (): Locator => w.locator(`[data-rail-waiting="${pm.cardId}"]`);
    const said = (text: string): Locator => w.locator('[data-feed-block="user"]:visible').filter({ hasText: text });

    a = await launchApp({ home, env: ENV });
    w = a.window;
    const back = await cardOf('W-2');
    await open(w, 'W-2');
    await expect(said('the app was closed while you were working')).toHaveCount(1, { timeout: 25_000 });
    await isShut();
    await expect(waits()).toHaveCount(0);
    await must('report', back.liveId, { outcome: 'done', summary: 'Finished with the PM closed' });
    await expect(waits()).toHaveText('1', { timeout: 15_000 });
    // in words: in each look on the row itself, for in one the number goes from under the pointer, and on its page
    const words = '1 message waits for this PM. The PM gets it by itself when you open it again.';
    for (const look of ['tree', 'column', 'boxed']) {
      const dialog = await openSettingsTab(w, 'appearance');
      await dialog.locator(`[data-list-look-option="${look}"]`).check();
      await closeSettings(w);
      await expect(w.locator('nav')).toHaveAttribute('data-list-look', look);
      await expect(waits()).toBeVisible();
      await expect(waits()).toHaveAttribute('title', words);
      await sessionRow(w, 'job-repo').hover();
      expect((await sessionRow(w, 'job-repo').getAttribute('title'))?.split('\n')).toContain(words);
    }
    await toPm(w);
    await expect(w.locator('[data-testid="pm-owed"]:visible')).toHaveText(words);
    await expectSaved(home, (ws) => JSON.stringify(ws).includes('Finished with the PM closed'), 'the report that is kept');
    await w.waitForTimeout(3_000);
    await isShut();
    await open(w, 'W-1');
    await expect(sleepingCard(w)).toContainText('goes in when you open its PM again');
    await a.close();

    a = await launchApp({ home, env: ENV });
    w = a.window;
    await expect(waits()).toHaveText('1', { timeout: 25_000 });
    await w.waitForTimeout(5_000);
    await isShut();

    // the user opens it, and it is given everything once
    await toPm(w);
    await w.getByRole('button', { name: 'Open this PM again' }).first().click();
    await cardOf('job-repo');
    await w.locator('[data-vtab="feed"]:visible').click();
    // a long message is folded on the page, so what it says is read in the answer
    await expect(w.getByText('Finished with the PM closed').first()).toBeVisible({ timeout: 45_000 });
    await expect(said('Pick it up where it stands')).toHaveCount(1);
    await expect(waits()).toHaveCount(0);
    await cardOf('W-1');
    await open(w, 'W-1');
    await expect(w.getByText('FAKE-REPLY').filter({ hasText: 'Kept for later' }).last()).toBeVisible({ timeout: 25_000 });
    await expect(said('Kept for later')).toHaveCount(1);
  });

  test('one the user woke in paused work, with a message held back, is not started by a restart (issue 2432)', async () => {
    test.setTimeout(150_000);
    const { repo, at } = repository(['2']);
    const { pm, tree } = await jobWithOneDone(repo, at, true);
    let w = a!.window;
    await asleep('W-1');
    await leaveWaiting(pm, tree, 'Work that is held');
    fs.renameSync(`${tree}-elsewhere`, tree);
    await w.evaluate((id) => window.switchboard.pm.control(id, 'pause'), pm.cardId);
    await open(w, 'W-1');
    await sleepingCard(w).locator('[data-sleeping-wake]').click();
    await cardOf('W-1');
    await toPm(w);
    const home = a!.home;
    await expectSaved(home, (ws) => JSON.stringify(ws).includes('Work that is held') && !JSON.stringify(ws).includes('"sleep":{"at"'), 'that W-1 is awake');
    await a!.close();

    // it would be asleep again at once, and that is not what this looks at
    a = await launchApp({ home, env: { ...ENV, SWITCHBOARD_E2E_SLEEP_AFTER_MS: '600000' } });
    w = a.window;
    await expect(sessionRow(w, 'W-1')).toBeVisible({ timeout: 25_000 });
    await w.waitForTimeout(8_000);
    const one = (await cards()).find((c) => c.title === 'W-1');
    expect([one?.liveId, one?.unread]).toEqual([undefined, expect.objectContaining({ count: 1 })]);
  });

  test('it still sleeps after a relaunch, says when it cannot be woken, keeps the message, and is closed with its item', async () => {
    test.setTimeout(180_000);
    const { repo, at } = repository(['2']);
    const { tree } = await jobWithOneDone(repo, at, true);
    await asleep('W-1');
    const home = a!.home;
    await expectSaved(home, (ws) => JSON.stringify(ws).includes('"sleep":{"at"'), 'the sleep of W-1');
    await a!.close();

    a = await launchApp({ home, env: ENV });
    const w = a.window;
    const pm = await cardOf('job-repo');
    await expect(word(w, 'W-1')).toHaveText('sleeping', { timeout: 25_000 });
    await w.waitForTimeout(1_500);
    expect(await isAsleep('W-1')).toBe(true);

    const gone = `${tree}-elsewhere`;
    fs.renameSync(tree, gone);
    const r = await must('send', pm.liveId, { to: 'W-1', message: 'After the restart' });
    expect(r.outcome).toBe('waking');
    expect(r.failed).toContain('folder');
    await expect(word(w, 'W-1')).toHaveText('cannot wake');
    await open(w, 'W-1');
    await expect(sleepingCard(w).locator('[data-sleep-failed="folder"]')).toBeVisible();
    await expect(sleepingCard(w).locator('[data-sleep-waiting="1"]')).toBeVisible();
    fs.renameSync(gone, tree);
    await sleepingCard(w).locator('[data-sleeping-wake]').click();
    const back = await cardOf('W-1');
    await expect(w.getByText('FAKE-REPLY').filter({ hasText: 'After the restart' }).last()).toBeVisible({ timeout: 25_000 });

    // off: it stays awake, however long it waits
    await w.evaluate(() => window.switchboard.pm.setSettings({ sleepFinished: false }));
    await must('report', back.liveId, { outcome: 'done', summary: 'Done after the restart' });
    await toPm(w);
    await w.waitForTimeout(3 * AFTER_MS);
    expect(await isAsleep('W-1')).toBe(false);
    await w.evaluate(() => window.switchboard.pm.setSettings({ sleepFinished: true }));
    await asleep('W-1');

    // its item ends: it is closed, and its folder goes with it
    await must('endItem', pm.liveId, { item: '1', ending: 'done', reason: 'Merged' });
    await expect.poll(async () => (await cards()).some((c) => c.title === 'W-1'), { timeout: 30_000 }).toBe(false);
    await expect.poll(() => fs.existsSync(tree), { timeout: 30_000 }).toBe(false);
  });
});

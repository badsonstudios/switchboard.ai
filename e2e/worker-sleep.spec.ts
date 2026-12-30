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
import { expectSaved, launchApp, LaunchedApp, pollAsync } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob } from './fixtures/pm-job';
import { openProject, pmOpener, sessionRow } from './fixtures/two-projects';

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
    fs.renameSync(folder, `${folder}-elsewhere`);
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

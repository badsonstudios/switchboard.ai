// A session starting a real session, and its one report back (#1800), in the
// real app.
//
// A temp repo with one linked worktree. The seeded session is a PLAIN one,
// which version 0.8.167 still let start others: what it started goes on after
// the update, so all of this stays true for it. Who may start one now (issue
// 2258), and a PM's worker sessions, are pm-sessions.spec.ts and the pm-* specs.
// The fake CLI has no bus, so the spec plays the two tool calls
// through the production handlers (`StartedSessions.start` / `.report`, the
// seam `send-to-session.spec.ts` uses for its own tool): everything from the
// worktree check in main, through the window adding a card, to the task going
// in as the new session's first prompt is the production path.
//
// What only the real app can show: the new session starts with a row and NO
// VIEW (issue 1892), and still starts; its row says who started it; the report
// arrives in the starter's conversation with nobody pressing Enter.
import { test, expect, Page, Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, pollAsync, uiValue } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
};

const row = (w: Page, title: string): Locator =>
  w.locator('.rail-row:not([data-pm])').filter({ has: w.locator('[data-rail-title]', { hasText: title }) });

/** a session's tab in the workspace: a started one has none until opened (issue 1892) */
const tab = (w: Page, title: string): Locator => w.locator('.dv-tab').filter({ hasText: title });

interface Answer {
  ok: boolean;
  reason?: string;
  value?: Record<string, unknown>;
}

test.describe('sessions started by sessions (#1800)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const cardOf = (title: string): Promise<{ cardId: string; liveId: string }> =>
    pollAsync(async () => {
      const cards = (await a!.window.evaluate(() => window.switchboard.sessions.cards())) as Array<{
        cardId: string;
        title: string;
        liveId?: string;
      }>;
      const c = cards.find((x) => x.title === title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `no live session for "${title}"`);

  const start = (from: string, args: Record<string, unknown>): Promise<Answer> =>
    a!.app.evaluate(
      (_e, [caller, input]) =>
        (
          globalThis as unknown as {
            __switchboardStartAsBefore: (c: string, i: Record<string, unknown>) => Promise<Answer>;
          }
        ).__switchboardStartAsBefore(caller, input),
      [from, args] as const
    );

  const report = (from: string, outcome: string, summary: string): Promise<Answer> =>
    a!.app.evaluate(
      (_e, [caller, o, s]) =>
        (
          globalThis as unknown as {
            __switchboardWorkerReport: (c: string, o: string, s: string) => Answer;
          }
        ).__switchboardWorkerReport(caller, o, s),
      [from, outcome, summary] as const
    );

  const close = (from: string, ref: string, args: Record<string, unknown> = {}): Promise<Answer> =>
    a!.app.evaluate(
      (_e, [caller, target, input]) =>
        (
          globalThis as unknown as {
            __switchboardCloseSession: (c: string, r: string, i: Record<string, unknown>) => Promise<Answer>;
          }
        ).__switchboardCloseSession(caller, target, input),
      [from, ref, args] as const
    );

  test('a session starts another in a worktree, with no view, and gets its report', async () => {
    test.setTimeout(150_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'boss-repo');
    const alpha = path.join(base, 'boss-wt-alpha');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/alpha', alpha);

    a = await launchApp({
      seedFolder: repo,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' },
    });
    const w = a.window;
    await expect(row(w, 'boss-repo')).toBeVisible({ timeout: 25_000 });
    const boss = await cardOf('boss-repo');

    // ── refused: a folder that is not a worktree of the caller's repository ──
    const outside = await start(boss.liveId, { folder: base, prompt: 'nope' });
    expect(outside.ok).toBe(false);
    expect(outside.reason).toContain('not a worktree of this repository');

    // ── started: the task goes in as the new session's own first prompt ──
    const TASK = `task-${Date.now()}: fix the regulator`;
    const started = await start(boss.liveId, { folder: alpha, prompt: TASK, name: 'T-12' });
    expect(started.ok, started.reason).toBe(true);
    expect(['started', 'starting']).toContain(started.value?.state);

    const workerRow = row(w, 'T-12');
    await expect(workerRow).toBeVisible({ timeout: 25_000 });
    const worker = await cardOf('T-12');
    // its row says who started it
    await expect(workerRow.locator('[data-started-by]')).toContainText('started by boss-repo', { timeout: 15_000 });
    // the starter counts it
    const rollup = row(w, 'boss-repo').locator('[data-rail-started]');
    await expect(rollup).toContainText('1 session started:');
    // it opened NO VIEW (issue 1892): the starter is still the one shown, and
    // the worker has no tab
    await expect(row(w, 'boss-repo')).toHaveAttribute('data-selected', 'true');
    await expect(tab(w, 'T-12')).toHaveCount(0);
    await expect(tab(w, 'boss-repo')).toHaveCount(1);

    // ...and it has its task, with the contract after it, though nobody has
    // looked at it. The task leads the message, so it shows in the folded turn;
    // the fake CLI repeats the whole prompt in its reply, contract included.
    await workerRow.locator('[data-rail-title]').click();
    await expect(workerRow).toHaveAttribute('data-selected', 'true');
    // the click is what opens its view
    await expect(tab(w, 'T-12')).toHaveCount(1);
    await expect(w.locator('[data-feed-block="user"]', { hasText: TASK }).first()).toBeVisible({ timeout: 20_000 });
    await expect(w.getByText('report_to_pm EXACTLY ONCE').first()).toBeVisible({ timeout: 20_000 });

    // ── the click on "started by" goes to the starter ──
    await workerRow.locator('[data-started-by]').click();
    await expect(row(w, 'boss-repo')).toHaveAttribute('data-selected', 'true');

    // ── ...and so does the row's menu, which the keyboard can reach (issue 1821) ──
    await workerRow.locator('[data-rail-title]').click();
    await expect(workerRow).toHaveAttribute('data-selected', 'true');
    await workerRow.click({ button: 'right' });
    const toStarter = w.getByRole('menuitem', { name: /Go to the session that started this/ });
    await expect(toStarter).toBeVisible();
    await expect(toStarter).toContainText('boss-repo');
    await toStarter.focus();
    await w.keyboard.press('Enter');
    await expect(row(w, 'boss-repo')).toHaveAttribute('data-selected', 'true');
    // a session a person started has no such item
    await row(w, 'boss-repo').click({ button: 'right' });
    await expect(w.getByRole('menuitem', { name: 'Close session' })).toBeVisible();
    await expect(w.getByRole('menuitem', { name: /Go to the session that started this/ })).toHaveCount(0);
    await w.keyboard.press('Escape');

    // ── a second session in a folder that already has one: started, and the starter is told who is there (issue 1821) ──
    expect(started.value?.sharing).toBeUndefined();
    const second = await start(boss.liveId, { folder: alpha, prompt: 'share it', name: 'T-13 second' });
    expect(second.ok, second.reason).toBe(true);
    expect(second.value?.sharing).toEqual(['"T-12"']);
    await expect(row(w, 'T-13 second')).toBeVisible({ timeout: 25_000 });

    // ── the one report: it reaches the starter with nobody pressing Enter ──
    const SUMMARY = `report-${Date.now()}: merged, nothing left`;
    const sent = await report(worker.liveId, 'done', SUMMARY);
    expect(sent).toMatchObject({ ok: true, value: { outcome: 'done', told: true } });
    await expect(w.getByText(SUMMARY).first()).toBeVisible({ timeout: 20_000 });
    await expect(workerRow.locator('[data-started-by]')).toHaveAttribute('data-started-reported', 'done');
    await expect(rollup.locator('[data-started-count="done"]')).toHaveText('1 done');

    // ...and only once
    const again = await report(worker.liveId, 'failed', 'changed my mind');
    expect(again.ok).toBe(false);
    expect(again.reason).toContain('already reported');

    // a session nobody started has nobody to report to
    const stranger = await report(boss.liveId, 'done', 'x');
    expect(stranger.ok).toBe(false);
  });

  // ── issue 1809: the model and effort a started session runs on ──
  test('a start with a model and effort: an unknown name is refused with the known ones, a known one is what the session runs on', async () => {
    test.setTimeout(150_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'pick-repo');
    const alpha = path.join(base, 'pick-wt-alpha');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/pick', alpha);

    a = await launchApp({
      seedFolder: repo,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' },
    });
    const w = a.window;
    await expect(row(w, 'pick-repo')).toBeVisible({ timeout: 25_000 });
    const boss = await cardOf('pick-repo');

    // ── refused, naming what the install offers; nothing is started ──
    const noModel = await start(boss.liveId, { folder: alpha, prompt: 'x', model: 'gpt-9' });
    expect(noModel.ok).toBe(false);
    expect(noModel.reason).toContain('"gpt-9" is not a model this install offers');
    expect(noModel.reason).toContain('sonnet');
    expect(noModel.reason).toContain('haiku');
    // the fake's Sonnet stops at high, as the real 4.6 models do
    const noEffort = await start(boss.liveId, { folder: alpha, prompt: 'x', model: 'sonnet', effort: 'max' });
    expect(noEffort.ok).toBe(false);
    expect(noEffort.reason).toContain('"max" is not an effort level the model sonnet takes');
    expect(noEffort.reason).toContain('low, medium, high');
    await expect(w.locator('nav .rail-row')).toHaveCount(1);

    // ── started on both, and the receipt says so ──
    const TASK = `task-${Date.now()}: on sonnet, thinking hard`;
    const started = await start(boss.liveId, { folder: alpha, prompt: TASK, name: 'T-sonnet', model: 'sonnet', effort: 'high' });
    expect(started.ok, started.reason).toBe(true);
    expect(started.value?.settings).toEqual({ model: 'sonnet', effort: 'high' });
    expect(started.value?.settingsProblems).toBeUndefined();

    const workerRow = row(w, 'T-sonnet');
    await expect(workerRow).toBeVisible({ timeout: 25_000 });
    const worker = await cardOf('T-sonnet');

    // BY EFFECT, from the session itself: what it is really running on
    await expect
      .poll(
        async () => {
          const v = (await w.evaluate((id) => window.switchboard.sessions.effort(id), worker.liveId)) as {
            ok: boolean;
            response?: { effort?: string; model?: string };
          };
          return v.ok ? `${v.response?.model} / ${v.response?.effort}` : 'not answered';
        },
        { timeout: 20_000 }
      )
      .toBe('sonnet / high');

    // ...it still got its task, after the settings went in
    await workerRow.locator('[data-rail-title]').click();
    await expect(workerRow).toHaveAttribute('data-selected', 'true');
    await expect(w.locator('[data-feed-block="user"]', { hasText: TASK }).first()).toBeVisible({ timeout: 20_000 });
    // ...and its own card shows the same thing a person would have picked
    await expect(w.getByTestId('composer-effort')).toHaveValue('high', { timeout: 15_000 });
    await expect(w.getByTestId('composer-model')).toContainText('sonnet');
  });

  // ── issue 1824: the permission mode a started session begins in ──
  test('a started session begins in its starter’s mode: a looser one is refused, a stricter one is taken, and allow-all comes along', async () => {
    test.setTimeout(150_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'mode-repo');
    const alpha = path.join(base, 'mode-wt-alpha');
    const beta = path.join(base, 'mode-wt-beta');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/mode-a', alpha);
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/mode-b', beta);

    a = await launchApp({
      seedFolder: repo,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' },
    });
    const w = a.window;
    await expect(row(w, 'mode-repo')).toBeVisible({ timeout: 25_000 });
    const boss = await cardOf('mode-repo');
    const grants = (liveId: string): Promise<{ allowAll: boolean }> =>
      w.evaluate((id) => window.switchboard.sessions.standingGrants(id), liveId);

    // the seeded session is in ask: a looser mode is refused, saying what it may ask for
    const looser = await start(boss.liveId, { folder: alpha, prompt: 'x', mode: 'full-auto' });
    expect(looser.ok).toBe(false);
    expect(looser.reason).toContain('you are in ask mode');
    expect(looser.reason).toContain('It can start in: plan, ask');
    const unknown = await start(boss.liveId, { folder: alpha, prompt: 'x', mode: 'yolo' });
    expect(unknown.ok).toBe(false);
    expect(unknown.reason).toContain('is not a permission mode');
    await expect(w.locator('nav .rail-row')).toHaveCount(1);

    // ── a stricter one is taken, and its own card shows it ──
    const strict = await start(boss.liveId, { folder: alpha, prompt: 'plan the thing', name: 'T-plan', mode: 'plan' });
    expect(strict.ok, strict.reason).toBe(true);
    expect(strict.value?.mode).toBe('plan');
    expect(strict.value?.allowAll).toBeUndefined();
    const planRow = row(w, 'T-plan');
    await expect(planRow).toBeVisible({ timeout: 25_000 });
    const planned = await cardOf('T-plan');
    await planRow.locator('[data-rail-title]').click();
    await expect(planRow).toHaveAttribute('data-selected', 'true');
    await expect(w.getByTestId('composer-autonomy')).toContainText('plan', { timeout: 20_000 });
    expect((await grants(planned.liveId)).allowAll).toBe(false);

    // ── the user's allow-all on the starter goes to a session it starts with no mode ──
    await w.evaluate((id) => window.switchboard.sessions.allowAllSession(id), boss.liveId);
    await expect.poll(async () => (await grants(boss.liveId)).allowAll).toBe(true);
    const same = await start(boss.liveId, { folder: beta, prompt: 'do the thing', name: 'T-same' });
    expect(same.ok, same.reason).toBe(true);
    expect(same.value?.mode).toBe('ask');
    expect(same.value?.allowAll).toBe(true);
    await expect(row(w, 'T-same')).toBeVisible({ timeout: 25_000 });
    const inherited = await cardOf('T-same');
    await expect.poll(async () => (await grants(inherited.liveId)).allowAll, { timeout: 20_000 }).toBe(true);
  });

  test('asked for a branch, switchboard builds the worktree and the session starts in it with its task', async () => {
    test.setTimeout(150_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'chief-repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');

    a = await launchApp({
      seedFolder: repo,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' },
    });
    const w = a.window;
    await expect(row(w, 'chief-repo')).toBeVisible({ timeout: 25_000 });
    const chief = await cardOf('chief-repo');

    // not a project yet: there is nowhere to build a worktree, and it says what to do
    const early = await start(chief.liveId, { branch: 'feat/t-13', prompt: 'x' });
    expect(early.ok).toBe(false);
    expect(early.reason).toContain('not open as a project');

    // open the repo as a project
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await w.locator('[data-rail-open-project]').click();
    const dlg = w.getByTestId('open-project-dialog');
    await dlg.locator('[data-open-project-browse]').click();
    await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', {
      timeout: 15_000,
    });
    await dlg.locator('[data-open-project-ok]').click();
    await expect(dlg).toBeHidden();
    const card = w.locator('[data-project-card]');
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.locator('[data-project-worktree]')).toHaveCount(1);

    const TASK = `task-${Date.now()}: ticket thirteen`;
    const asked = await start(chief.liveId, { branch: 'feat/t-13', prompt: TASK, name: 'T-13' });
    expect(asked.ok, asked.reason).toBe(true);
    expect(asked.value).toMatchObject({ state: 'building', branch: 'feat/t-13', running: 1 });

    // the worktree is built, and its session starts in it by itself
    const section = card
      .locator('[data-project-worktree]')
      .filter({ has: w.locator('[data-worktree-branch]', { hasText: 'feat/t-13' }) });
    await expect(section).toBeVisible({ timeout: 30_000 });
    // issue 1893: the worker's box, under the chief's, arrives folded with
    // the worker's name on its first line; one click opens it
    await expect(section.locator('[data-worktree-session-name]')).toHaveText('T-13', { timeout: 30_000 });
    await expect(section).toHaveAttribute('data-collapsed', 'true');
    await section.locator('[data-worktree-toggle]').click();
    await expect(section).not.toHaveAttribute('data-collapsed', 'true');
    const workerRow = row(w, 'T-13');
    await expect(workerRow).toBeVisible({ timeout: 30_000 });
    await cardOf('T-13');
    await expect(workerRow.locator('[data-started-by]')).toContainText('started by chief-repo', { timeout: 15_000 });
    await expect(row(w, 'chief-repo').locator('[data-rail-started]')).toContainText('1 session started:');

    await workerRow.locator('[data-rail-title]').click();
    await expect(w.locator('[data-feed-block="user"]', { hasText: TASK }).first()).toBeVisible({ timeout: 20_000 });
  });

  // ── issue 1875: a worker's kept effort, put back by main with no effort chip on screen ──
  //
  // The chip lives in the Session view. A card that comes back on screen
  // showing another view (here its Diff) has its session started, and nothing
  // of the chip mounted, so before issue 1875 a prompt sent to it ran on the
  // usual effort. The fake's `!effort` turn answers with the level THAT TURN
  // ran on and how many effort sets its process was sent, so the turn itself
  // is the evidence, read after the fact once the Session view is opened.
  test('a restarted worker runs on its kept effort with no effort chip on screen: the level it was started on, then one picked by hand (issue 1875)', async () => {
    test.setTimeout(240_000);
    const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' };
    const base = tempProjectFolder();
    const repo = path.join(base, 'eff-repo');
    const alpha = path.join(base, 'eff-wt-alpha');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/eff', alpha);

    a = await launchApp({ seedFolder: repo, env: ENV });
    let w = a.window;
    await expect(row(w, 'eff-repo')).toBeVisible({ timeout: 25_000 });
    const boss = await cardOf('eff-repo');
    const started = await start(boss.liveId, { folder: alpha, prompt: 'first task', name: 'T-eff', effort: 'xhigh' });
    expect(started.ok, started.reason).toBe(true);
    let worker = await cardOf('T-eff');
    const home = a.home;
    // confirmed, so the card keeps it (issue 1860)
    await expectSaved(home, (ws) => uiValue(ws, `effort.${worker.cardId}`) === 'xhigh', 'the started level');

    const said = (text: string) => w.locator('[data-feed-block="assistant"]', { hasText: text });
    const chip = () => w.getByTestId('composer-effort');
    const view = (id: string) => w.locator(`[data-vtab="${id}"]`);
    /** the worker on screen, on its Diff: its session runs, its effort chip does not exist */
    const showWorkerDiff = async (): Promise<void> => {
      await row(w, 'T-eff').locator('[data-rail-title]').click();
      await expect(row(w, 'T-eff')).toHaveAttribute('data-selected', 'true');
      await view('diff').click();
      await expect(view('diff')).toHaveAttribute('aria-selected', 'true');
      await expect(chip()).toHaveCount(0);
    };
    /** restart the app, and hand the worker `!effort` the moment it is live */
    const restartAndPrompt = async (): Promise<void> => {
      await expectSaved(
        home,
        (ws) => JSON.stringify(uiValue(ws, 'presentation') ?? {}).includes('"view":"diff"'),
        'the Diff view'
      );
      await a!.close();
      a = await launchApp({ home, env: ENV });
      w = a.window;
      worker = await cardOf('T-eff');
      const sent = await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!effort'), worker.liveId);
      expect(sent).toBe(true);
      // it came back on its Diff: no effort chip was ever mounted for this session
      await expect(row(w, 'T-eff')).toHaveAttribute('data-selected', 'true');
      await expect(view('diff')).toHaveAttribute('aria-selected', 'true');
      await expect(chip()).toHaveCount(0);
    };

    // ── the level it was started on ──
    await showWorkerDiff();
    await restartAndPrompt();
    await view('feed').click();
    await expect(said('EFFORT-IN-FORCE: xhigh (sets: 1)')).toHaveCount(1, { timeout: 20_000 });
    // the chip shows it, and showing the chip sent no second set
    await expect(chip()).toHaveValue('xhigh', { timeout: 15_000 });
    await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!effort'), worker.liveId);
    await expect(said('EFFORT-IN-FORCE: xhigh (sets: 1)')).toHaveCount(2, { timeout: 20_000 });

    // ── a level picked by hand ──
    await chip().selectOption('low');
    await expectSaved(home, (ws) => uiValue(ws, `effort.${worker.cardId}`) === 'low', 'the hand-picked level');
    await showWorkerDiff();
    await restartAndPrompt();
    await view('feed').click();
    await expect(said('EFFORT-IN-FORCE: low (sets: 1)')).toHaveCount(1, { timeout: 20_000 });
    await expect(chip()).toHaveValue('low', { timeout: 15_000 });
    await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!effort'), worker.liveId);
    await expect(said('EFFORT-IN-FORCE: low (sets: 1)')).toHaveCount(2, { timeout: 20_000 });
  });

  // ── issue 1892: a started session opens no view, and still reaches you ──
  test('a worker with no view: its approval reaches you without opening it, a click opens it on the whole conversation, a relaunch does not', async () => {
    test.setTimeout(240_000);
    const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' };
    const base = tempProjectFolder();
    const repo = path.join(base, 'quiet-repo');
    const alpha = path.join(base, 'quiet-wt-alpha');
    const beta = path.join(base, 'quiet-wt-beta');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/ask', alpha);
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/quiet', beta);

    a = await launchApp({ seedFolder: repo, env: ENV });
    let w = a.window;
    const home = a.home;
    await expect(row(w, 'quiet-repo')).toBeVisible({ timeout: 25_000 });
    const boss = await cardOf('quiet-repo');
    await expect(tab(w, 'quiet-repo')).toHaveCount(1);

    // ── two workers start; neither opens a view, and the starter stays in front ──
    const TASK = `task-${Date.now()}: look around`;
    const asks = await start(boss.liveId, { folder: alpha, prompt: TASK, name: 'T-ask' });
    expect(asks.ok, asks.reason).toBe(true);
    const quiet = await start(boss.liveId, { folder: beta, prompt: 'stay quiet', name: 'T-quiet' });
    expect(quiet.ok, quiet.reason).toBe(true);
    const worker = await cardOf('T-ask');
    await cardOf('T-quiet');
    await expect(row(w, 'T-ask')).toBeVisible();
    await expect(row(w, 'T-quiet')).toBeVisible();
    await expect(row(w, 'quiet-repo')).toHaveAttribute('data-selected', 'true');
    await expect(w.locator('.dv-tab')).toHaveCount(1);

    // ── it waits on an approval with no view open: the row says so, main holds it ──
    const sent = await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!perm note.txt'), worker.liveId);
    expect(sent).toBe(true);
    await expect(row(w, 'T-ask')).toHaveAttribute('data-session-status', 'needs-permission', { timeout: 30_000 });
    const held = await w.evaluate(() => window.switchboard.sessions.pendingPermissions());
    expect(JSON.stringify(held)).toContain('note.txt');
    // ...and the attention it raised did not put its view up. One more round
    // trip to main first, so a reveal (which asks main for the card) has landed
    await w.evaluate(() => window.switchboard.sessions.cards());
    await expect(tab(w, 'T-ask')).toHaveCount(0);
    await expect(row(w, 'quiet-repo')).toHaveAttribute('data-selected', 'true');

    // ── a click opens it: the conversation so far, and the approval it holds ──
    await row(w, 'T-ask').locator('[data-rail-title]').click();
    await expect(tab(w, 'T-ask')).toHaveCount(1);
    await expect(row(w, 'T-ask')).toHaveAttribute('data-selected', 'true');
    await expect(w.locator('[data-feed-block="user"]', { hasText: TASK }).first()).toBeVisible({ timeout: 20_000 });
    await expect(w.locator('[data-approval-bar]')).toBeVisible({ timeout: 20_000 });
    await w.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(row(w, 'T-ask')).not.toHaveAttribute('data-session-status', 'needs-permission', { timeout: 20_000 });
    // T-quiet still has no view
    await expect(tab(w, 'T-quiet')).toHaveCount(0);

    // ── a relaunch: the opened worker comes back as it was, the other still has no view ──
    await expectSaved(
      home,
      (ws) => JSON.stringify(uiValue(ws, 'presentation') ?? {}).includes('"unopened":true'),
      'the unopened worker'
    );
    await a.close();
    a = await launchApp({ home, env: ENV });
    w = a.window;
    await expect(row(w, 'T-quiet')).toBeVisible({ timeout: 25_000 });
    await expect(row(w, 'T-ask')).toBeVisible();
    await expect(tab(w, 'T-ask')).toHaveCount(1);
    await expect(tab(w, 'T-quiet')).toHaveCount(0);
    // and a click still opens it
    await row(w, 'T-quiet').locator('[data-rail-title]').click();
    await expect(tab(w, 'T-quiet')).toHaveCount(1);
    await expect(row(w, 'T-quiet')).toHaveAttribute('data-selected', 'true');
  });

  // ── issue 1844: tidying up after the sessions a session started ──
  test('finished workers are closed from the starter’s row and by close_session, with their emptied worktrees', async () => {
    test.setTimeout(240_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'lead-repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');

    a = await launchApp({
      seedFolder: repo,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' },
    });
    const w = a.window;
    await expect(row(w, 'lead-repo')).toBeVisible({ timeout: 25_000 });
    const lead = await cardOf('lead-repo');
    const native: string[] = [];
    w.on('dialog', (d) => {
      native.push(d.message());
      void d.accept();
    });

    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await w.locator('[data-rail-open-project]').click();
    const open = w.getByTestId('open-project-dialog');
    await open.locator('[data-open-project-browse]').click();
    await expect(open.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', {
      timeout: 15_000,
    });
    await open.locator('[data-open-project-ok]').click();
    await expect(open).toBeHidden();
    const card = w.locator('[data-project-card]');
    await expect(card).toBeVisible({ timeout: 15_000 });

    // two workers, each in a worktree switchboard builds for it
    const section = (branch: string): Locator =>
      card.locator('[data-project-worktree]').filter({ has: w.locator('[data-worktree-branch]', { hasText: branch }) });
    const folders: Record<string, string> = {};
    for (const [name, branch] of [
      ['T-21', 'feat/t-21'],
      ['T-22', 'feat/t-22'],
    ] as const) {
      const asked = await start(lead.liveId, { branch, prompt: `do ${name}`, name });
      expect(asked.ok, asked.reason).toBe(true);
      folders[name] = String(asked.value?.folder);
      await expect(section(branch)).toBeVisible({ timeout: 30_000 });
      // a worker's box arrives folded (issue 1893): open it to see the row
      await expect(section(branch).locator('[data-worktree-session-name]')).toHaveText(name, { timeout: 30_000 });
      await section(branch).locator('[data-worktree-toggle]').click();
      await expect(row(w, name)).toBeVisible({ timeout: 30_000 });
    }
    const one = await cardOf('T-21');
    const two = await cardOf('T-22');
    const rollup = row(w, 'lead-repo').locator('[data-rail-started]');
    await expect(rollup).toContainText('2 sessions started:');
    const item = w.getByRole('menuitem', { name: /Close finished worker sessions/ });

    // ── nothing has reported: the tool refuses, and the row does not offer it ──
    const early = await close(lead.liveId, one.liveId);
    expect(early.ok).toBe(false);
    expect(early.reason).toContain('still running and has not reported');
    await row(w, 'lead-repo').click({ button: 'right' });
    await expect(w.getByRole('menuitem', { name: 'Close session' })).toBeVisible();
    await expect(item).toHaveCount(0);
    await w.keyboard.press('Escape');

    // ── both report; a report closes nothing by itself ──
    expect((await report(one.liveId, 'done', 'twenty-one merged')).ok).toBe(true);
    expect((await report(two.liveId, 'done', 'twenty-two merged')).ok).toBe(true);
    await expect(rollup.locator('[data-started-count="done"]')).toHaveText('2 done');
    await expect(row(w, 'T-21')).toBeVisible();
    await expect(row(w, 'T-22')).toBeVisible();

    // ── close_session: only the starter, and the worktree goes when asked ──
    const notMine = await close(two.liveId, one.liveId);
    expect(notMine.ok).toBe(false);
    expect(notMine.reason).toContain('you did not start that session');
    const closed = await close(lead.liveId, one.liveId, { remove_worktree: true });
    expect(closed.ok, closed.reason).toBe(true);
    expect(closed.value).toMatchObject({ name: 'T-21', left: 1 });
    await expect(row(w, 'T-21')).toHaveCount(0, { timeout: 15_000 });
    await expect(section('feat/t-21')).toHaveCount(0, { timeout: 30_000 });
    await expect.poll(() => fs.existsSync(folders['T-21']), { timeout: 30_000 }).toBe(false);
    await expect(rollup).toContainText('1 session started:');
    // closing a card asks nothing of the user when its starter does it
    expect(native).toEqual([]);

    // ── the row: Close finished worker sessions, with the emptied worktree offered, unticked ──
    await row(w, 'lead-repo').click({ button: 'right' });
    await expect(item).toHaveText('Close finished worker sessions (1)');
    await item.click();
    const dlg = w.getByTestId('bulk-close-dialog');
    await expect(dlg.locator('[data-bulk-close-question]')).toContainText('Close the 1 session this one started');
    await expect(dlg.locator('[data-bulk-close-worktree]')).toHaveCount(1);
    const box = dlg.locator('[data-bulk-close-remove]');
    await expect(box).toBeEnabled({ timeout: 15_000 });
    await expect(box).not.toBeChecked();
    await box.check();
    await dlg.locator('[data-bulk-close-confirm]').click();
    await expect(dlg).toBeHidden();
    await expect(row(w, 'T-22')).toHaveCount(0, { timeout: 15_000 });
    await expect(section('feat/t-22')).toHaveCount(0, { timeout: 30_000 });
    await expect.poll(() => fs.existsSync(folders['T-22']), { timeout: 30_000 }).toBe(false);

    // ── the starter's line is gone with the cards, and the starter is still there ──
    await expect(rollup).toHaveCount(0);
    await expect(row(w, 'lead-repo')).toBeVisible();
    expect(native).toEqual([]);
  });
});

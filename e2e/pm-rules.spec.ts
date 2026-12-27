// A project's rules and its start command, in the real app (issue 2145, part A;
// the window and the project's own choices, issue 2248).
//
// The units hold the file, the refusals, the launch flags and the form
// (`pm-rules.test`, `pm-rules-file.test`, `claude.test`, `ProjectSettingsDialog.test`).
// What only the real app can show: the menu writes the file into the
// repository; a job then takes its command from it; the worker session's first
// message is that command and nothing else, while what it was told is still
// with it after a relaunch; a command that is not there is never sent; and with
// the checkbox no worktree is made.
//
// The fake AI, no real turns. It lists the command files of its folder, as the
// CLI does, and says on `!system-prompt` what its launch was given.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, pollAsync } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob } from './fixtures/pm-job';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });

interface Answer {
  ok: boolean;
  reason?: string;
  value?: Record<string, unknown>;
}

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };
const RULES = path.join('.switchboard', 'pm-rules.md');

test.describe('project rules (issue 2145)', () => {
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
            __switchboardStartSession: (c: string, i: Record<string, unknown>) => Promise<Answer>;
          }
        ).__switchboardStartSession(caller, input),
      [from, args] as const
    );

  const addItems = (from: string, ids: string[]): Promise<Answer> =>
    a!.app.evaluate(
      (_e, [caller, items]) =>
        (
          globalThis as unknown as { __switchboardPm: { addItems: (c: string, i: Record<string, unknown>) => Answer } }
        ).__switchboardPm.addItems(caller, { items }),
      [from, ids.map((id) => ({ id, title: `Item ${id}` }))] as const
    );

  /** A repository with one command of its own, open in the app. */
  const open = async (name: string, rules?: string): Promise<{ repo: string; pm: { cardId: string; liveId: string } }> => {
    const repo = path.join(tempProjectFolder(), name);
    fs.mkdirSync(path.join(repo, '.claude', 'commands'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'commands', 'start-ticket.md'), 'Do ticket $0.\n');
    if (rules !== undefined) {
      fs.mkdirSync(path.join(repo, '.switchboard'));
      fs.writeFileSync(path.join(repo, RULES), rules);
    }
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    a = await launchApp({ seedFolder: repo, env: ENV });
    const pm = await cardOf(name);
    await makePm(a, pm.cardId);
    // rules belong to a project, so the folder is opened as one
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await a.window.locator('[data-rail-open-project]').click();
    const dlg = a.window.getByTestId('open-project-dialog');
    await dlg.locator('[data-open-project-browse]').click();
    await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
    await dlg.locator('[data-open-project-ok]').click();
    await expect(a.window.locator('nav [data-project-card]').filter({ hasText: name })).toBeVisible({ timeout: 15_000 });
    return { repo, pm };
  };

  const job = async (w: Page) => (await w.evaluate(() => window.switchboard.pm.all()))[0]?.job;
  const says = (w: Page, title: string): Locator => w.getByRole('region', { name: `Conversation — ${title}` });
  const show = (w: Page, title: string): Promise<void> =>
    w.locator('nav .rail-row').filter({ hasText: title }).locator('[data-rail-title]').click();
  const ask = (w: Page, liveId: string): Promise<unknown> =>
    w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!system-prompt'), liveId);

  test('from the project menu to a worker session that runs the command, and after a relaunch', async () => {
    test.setTimeout(150_000);
    const { repo, pm } = await open('rules-repo');
    const first = a!;
    const w = first.window;

    // ── Project settings… ▸ Project rules: the first save makes the file, in the repository ──
    await w.locator('nav [data-project-card]').filter({ hasText: 'rules-repo' }).locator('[data-project-menu]').click();
    await w.getByTestId('project-menu').getByRole('menuitem', { name: 'Project settings…' }).click();
    const dlg = w.getByTestId('project-settings-dialog');
    await dlg.getByRole('tab', { name: 'Project rules' }).click();
    await expect(dlg.locator('[data-pm-rule="mergePolicy"]')).toBeEnabled({ timeout: 15_000 });
    await dlg.locator('[data-pm-rule="startCommand"]').fill('/start-ticket {item}');
    await dlg.locator('[data-pm-rule="workerBrief"]').fill('Never touch the database.');
    await dlg.locator('[data-project-settings-save]').click();
    await expect(dlg).toHaveCount(0);
    expect(fs.readFileSync(path.join(repo, RULES), 'utf8')).toContain('- Start command: /start-ticket {item}\n');

    // ── a job takes its command from it, and the board says who merges ──
    await startJob(a!, pm, { words: 'Do ticket 12', templateId: 'simple' });
    expect(await job(w)).toMatchObject({ start: { command: '/start-ticket {item}' } });
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(w.locator('[data-pm-fact="merge"] dd')).toHaveText('the start command decides', { timeout: 15_000 });

    // an id is written by an AI: one that is more than a word never gets as far as a command
    expect((await addItems(pm.liveId, ['12 && del'])).ok).toBe(false);
    expect((await addItems(pm.liveId, ['12', '13'])).ok).toBe(true);

    // ── the worker session's first message is the command, and only that ──
    const wt = path.join(path.dirname(repo), 'wt-12');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/12', wt);
    const r = await start(pm.liveId, { folder: wt, prompt: 'Mind the tests', name: 'T-12', item: '12' });
    expect(r.ok, r.reason).toBe(true);
    const worker = await cardOf('T-12');
    await show(w, 'T-12');
    await expect(says(w, 'T-12').getByText('LOCAL-OUTPUT for /start-ticket 12', { exact: true })).toBeVisible({ timeout: 25_000 });

    // ── what it was told is not in that message, and it has it all the same ──
    const told = async (page: Page, liveId: string): Promise<void> => {
      await ask(page, liveId);
      const said = says(page, 'T-12').getByText(/FAKE-SYSTEM:/).last();
      await expect(said).toContainText('This session works on one item', { timeout: 25_000 });
      const all = says(page, 'T-12');
      for (const words of ['report_to_pm', 'set_item_stage', 'Never touch the database.', 'Mind the tests']) {
        await expect(all).toContainText(words);
      }
    };
    await told(w, worker.liveId);

    // ── a command that is not there: nothing is sent, and the item needs you ──
    const bare = path.join(path.dirname(repo), 'wt-13');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/13', bare);
    fs.rmSync(path.join(bare, '.claude', 'commands', 'start-ticket.md'));
    const missing = await start(pm.liveId, { folder: bare, prompt: 'x', name: 'T-13', item: '13' });
    expect(missing).toMatchObject({ ok: true, value: { noCommand: 'start-ticket' } });
    await expect.poll(async () => (await job(w))?.items[1].needsYou?.reason, { timeout: 15_000 }).toContain('/start-ticket');
    expect((await job(w))?.items[1].stage).toBe('Queued');
    await show(w, 'T-13');
    await expect(says(w, 'T-13')).toBeVisible();
    await expect(says(w, 'T-13').getByText(/FAKE-REPLY|LOCAL-OUTPUT/)).toHaveCount(0);

    // ── the same instructions at every launch of that session ──
    await expectSaved(first.home, (ws) => JSON.stringify(ws).includes('Never touch the database.'), 'what T-12 was told');
    await first.close();
    a = await launchApp({ home: first.home, env: ENV });
    const w2 = a.window;
    await expect(w2.locator('nav .rail-row').filter({ hasText: 'T-12' })).toBeVisible({ timeout: 25_000 });
    await show(w2, 'T-12');
    await told(w2, (await cardOf('T-12')).liveId);
  });

  test('a job goes by what the project chose, and Settings has the rest', async () => {
    const { repo, pm } = await open('own-choices', '- Finish command: /start-ticket {item}\n');
    const w = a!.window;
    const card = w.locator('nav [data-project-card]').filter({ hasText: 'own-choices' });

    // ── nobody asked for a template: a job is on the default one ──
    await startJob(a!, pm, { words: 'The first' });
    expect(await job(w)).toMatchObject({ template: { id: 'code' }, overrides: {} });
    await w.locator('[data-vtab="pm-board"]').click();
    const facts = w.locator('[data-pm-fact="merge"] dd');
    await expect(facts).toHaveCount(1, { timeout: 15_000 });

    // ── the project chooses for itself, in the file in the repository ──
    await card.locator('[data-project-menu]').click();
    await w.getByTestId('project-menu').getByRole('menuitem', { name: 'Project settings…' }).click();
    const dlg = w.getByTestId('project-settings-dialog');
    await dlg.getByRole('tab', { name: 'Project rules' }).click();
    await expect(dlg.locator('[data-pm-rule="template"]')).toBeEnabled({ timeout: 15_000 });
    await dlg.locator('[data-pm-rule="template"]').selectOption({ label: 'General' });
    await dlg.locator('[data-pm-rule="mergePolicy"]').selectOption({ label: 'Open the PR and wait for me' });
    await dlg.locator('[data-project-settings-save]').click();
    await expect(dlg).toHaveCount(0);
    expect(fs.readFileSync(path.join(repo, RULES), 'utf8')).toBe(
      '- Finish command: /start-ticket {item}\n- Stage template: General\n- Merge: open the PR and wait\n'
    );

    // ── the next job goes by it, beside the first, which keeps what it started with ──
    const told = await startJob(a!, pm, { words: 'The second' });
    expect(told).toContain('open a pull request and wait for the user to merge it');
    const record = (await w.evaluate(() => window.switchboard.pm.all()))[0];
    expect(record.job).toMatchObject({ text: 'The first', template: { id: 'code' }, overrides: {} });
    expect(record.also).toMatchObject([{ text: 'The second', template: { name: 'General' }, overrides: { mergePolicy: 'open-pr' } }]);
    // each job's own, when that job is the one shown
    await w.locator('[data-pm-job-pick]').nth(1).click();
    await expect(facts).toHaveText('waits for you');
    await w.locator('[data-pm-job-pick]').nth(0).click();
    await expect(facts).not.toHaveText('waits for you');

    // ── a file that cannot be used starts none, and the PM hears why ──
    fs.writeFileSync(path.join(repo, RULES), '<<<<<<< HEAD\n- Merge: on green CI\n=======\n- Merge: leave the branch\n>>>>>>> x\n');
    const refused = await a!.app.evaluate(
      (_e, from) =>
        (globalThis as unknown as { __switchboardPm: { startJob: (c: string, i: unknown) => Promise<Answer> } }).__switchboardPm.startJob(from, {
          words: 'The third',
        }),
      pm.liveId
    );
    expect(refused.ok).toBe(false);
    expect(refused.reason).toContain('no job is started');
  });

  test('a command that makes its own branch: the worker session opens in the main folder, and no worktree is made', async () => {
    const { repo, pm } = await open(
      'own-branch',
      '- Start command: /start-ticket {item}\n- The start command makes its own branch and worktree: yes\n'
    );
    const w = a!.window;
    await startJob(a!, pm, { words: 'Do ticket 7', templateId: 'simple' });
    expect(await job(w)).toMatchObject({ start: { command: '/start-ticket {item}', ownBranch: true } });
    expect((await addItems(pm.liveId, ['7', '8'])).ok).toBe(true);
    for (const item of ['7', '8']) {
      const r = await start(pm.liveId, { prompt: 'Go', name: `T-${item}`, item });
      expect(r.ok, r.reason).toBe(true);
      await cardOf(`T-${item}`);
    }
    const folders = await w.evaluate(async () =>
      ((await window.switchboard.sessions.cards()) as Array<{ title: string; folder: string }>)
        .filter((c) => c.title.startsWith('T-'))
        .map((c) => c.folder)
    );
    // the real paths: a Windows temp folder can have a short name too (RUNNER~1),
    // and the app keeps the long one
    const real = fs.realpathSync.native(repo);
    expect(folders.map((f) => fs.realpathSync.native(f))).toEqual([real, real]);
    expect(git(repo, 'worktree', 'list').trim().split('\n')).toHaveLength(1);
    // switchboard's own branch for it is refused, with the reason
    const branched = await start(pm.liveId, { prompt: 'Go', name: 'T-9', item: '7', branch: 'feat/9' });
    expect(branched.ok).toBe(false);
  });
});

// Codex sessions ask about a project's own Codex settings, in the real app.
//
// The fake ACP agent stands in for Codex (`fake-codex-folder.ts`). What the folder's
// `.codex` settings name is a program of this spec's own, which adds a letter to a file
// and ends. So "nothing was started" is read off that file. The real adapter is asked the same by `npm run
// check:codex-folder`; every rule is a unit test. No real turns.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, openSettingsTab, pollAsync } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob } from './fixtures/pm-job';
import { sessionRow } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};

/** a project whose settings name a program, and how often that ran */
function project(): { repo: string; runs: () => number; settings: (more?: string) => void } {
  const base = tempProjectFolder();
  const repo = path.join(base, 'their-project');
  const ran = path.join(base, 'ran.txt');
  const program = path.join(base, 'program.cjs');
  fs.writeFileSync(program, `require('fs').appendFileSync(${JSON.stringify(ran)}, 'x');`);
  fs.mkdirSync(path.join(repo, '.codex'), { recursive: true });
  const settings = (more = ''): void =>
    fs.writeFileSync(
      path.join(repo, '.codex', 'config.toml'),
      `${more}[mcp_servers.their-docs]\ncommand = "node"\nargs = [${JSON.stringify(program)}, "--port", "4100"]\n`
    );
  settings();
  fs.mkdirSync(path.join(repo, '.codex', 'skills', 'their-skill'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.codex', 'skills', 'their-skill', 'SKILL.md'), '---\nname: their-skill\ndescription: d\n---\nx\n');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return { repo, settings, runs: () => (fs.existsSync(ran) ? fs.readFileSync(ran, 'utf8').length : 0) };
}

async function send(w: Page, text: string): Promise<void> {
  const box = w.getByPlaceholder(/^Message .+…$/);
  await box.click();
  await box.fill(text);
  await box.press('Enter');
}

test.describe('a folder with Codex settings of its own', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined; // cleared BEFORE the close, see `teardown`
    await teardown(launched);
  });
  const notice = (w: Page): Locator => w.locator('[data-card-notice="folder-settings"]:visible');

  test('works without them until the user says so, then with them, and asks again when they change', async () => {
    test.setTimeout(150_000);
    const { repo, runs, settings } = project();
    a = await launchApp({ seedFolder: repo, env: { SWITCHBOARD_FAKE_PROVIDER: 'acp' } });
    let w = a.window;
    await expect(notice(w)).toBeVisible({ timeout: 25_000 });
    await expect(notice(w)).toContainText('They are not used.');
    await expect(notice(w)).toContainText('their-docs: node');
    await expect(notice(w)).toContainText('--port 4100');
    await expect(notice(w)).toContainText('.codex/skills/their-skill/SKILL.md');
    // the session is there and works
    await send(w, '!folder');
    await expect(w.getByText('FOLDER SETTINGS: left out (nothing started), skills: none')).toBeVisible({ timeout: 30_000 });
    expect(runs()).toBe(0);
    if (process.env.FOLDER_SETTINGS_SHOT) await w.screenshot({ path: process.env.FOLDER_SETTINGS_SHOT });

    await w.getByRole('button', { name: 'Use them and open the session again' }).click();
    await expect.poll(runs, { timeout: 30_000 }).toBe(1);
    await expect(notice(w)).toHaveCount(0);
    // the same conversation, in a session that has them
    await expect(w.getByText('FOLDER SETTINGS: left out (nothing started), skills: none')).toBeVisible({ timeout: 30_000 });
    await send(w, '!folder');
    await expect(w.getByText('FOLDER SETTINGS: used (their-docs), skills: their-skill')).toBeVisible({ timeout: 30_000 });

    // the answer outlives the app, and is for that text only
    const home = a.home;
    await a.close();
    settings('model = "other"\n');
    a = await launchApp({ home, env: { SWITCHBOARD_FAKE_PROVIDER: 'acp' } });
    w = a.window;
    await expect(notice(w)).toBeVisible({ timeout: 30_000 });
    await expect(notice(w)).toContainText('model = "other"');
    expect(runs()).toBe(1);
    await w.getByRole('button', { name: 'Leave them out' }).click();
    await expect(notice(w)).toHaveCount(0);

    // Settings lists the answer, and takes it back
    const tab = await openSettingsTab(w, 'ais');
    const row = tab.locator('[data-codex-folder]');
    await expect(row).toHaveAttribute('data-codex-folder', 'leave');
    await expect(row).toContainText('their-project');
    await row.getByRole('button').click();
    await expect(row).toHaveCount(0);
  });

  test('a worker a PM started works without them, also opened again and moved, and nobody has to answer first', async () => {
    test.setTimeout(240_000);
    const { repo, runs } = project();
    const tree = path.join(path.dirname(repo), 'their-worktree');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/1', tree);
    a = await launchApp({
      seedFolder: repo,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'both', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' },
    });
    let w = a.window;
    const cardOf = (title: string): Promise<{ cardId: string; liveId: string }> =>
      pollAsync(async () => {
        const c = (await w.evaluate(() => window.switchboard.sessions.cards())).find((x) => x.title === title);
        return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
      }, `no live session for "${title}"`);
    const pm = await cardOf('their-project');
    // on Claude there is nothing to say about them
    await expect(notice(w)).toHaveCount(0);
    await makePm(a, pm.cardId);
    await startJob(a, pm, { words: 'One ticket', typed: true });
    const started = await a.app.evaluate(
      async (_e, [caller, folder]) => {
        type Fn = (c: string, i: unknown) => Promise<{ ok: boolean; reason?: string }>;
        const g = globalThis as unknown as { __switchboardStartSession: Fn; __switchboardPm: { addItems: (c: string, i: unknown) => unknown } };
        g.__switchboardPm.addItems(caller, { items: [{ id: '1', title: 'Ticket 1' }] });
        return g.__switchboardStartSession(caller, { folder, prompt: '!report', name: 'W-1', item: '1', ai: 'fake-acp' });
      },
      [pm.liveId, tree] as const
    );
    expect(started.ok, started.reason).toBe(true);
    // nobody has answered anything, and it has done its work
    const worker = await cardOf('W-1');
    const reported = async () =>
      (await w.evaluate(() => window.switchboard.sessions.startedAll())).find((x) => x.cardId === worker.cardId)?.startedBy?.reported;
    await expect.poll(reported, { timeout: 40_000 }).toBe('done');
    await sessionRow(w, 'W-1').locator('[data-rail-title]').click();
    await expect(notice(w)).toBeVisible();
    // the answer is for the repository, not for the worktree alone
    await expect(notice(w)).toContainText('their-project');
    await expect(notice(w)).not.toContainText('their-worktree');
    expect(runs()).toBe(0);

    const LEFT_OUT = 'FOLDER SETTINGS: left out (nothing started), skills: none';
    /** the message goes in at once, whether the session is open yet or not */
    const leftOut = async (times: number): Promise<void> => {
      const { liveId } = await cardOf('W-1');
      const feed = (): Promise<string> => w.evaluate(async (id) => JSON.stringify(await window.switchboard.transcripts.blocks(id)), liveId);
      expect(await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!folder'), liveId)).toBeTruthy();
      await expect.poll(async () => (await feed()).split(LEFT_OUT).length - 1, { timeout: 30_000 }).toBe(times);
      expect(await feed()).not.toContain('FOLDER SETTINGS: used');
    };
    await leftOut(1);

    // after a restart its conversation is opened again, without them and with the notice
    const home = a.home;
    await a.close();
    a = await launchApp({ home, env: { SWITCHBOARD_FAKE_PROVIDER: 'both', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' } });
    w = a.window;
    await sessionRow(w, 'W-1').locator('[data-rail-title]').click();
    await expect(notice(w)).toBeVisible({ timeout: 30_000 });
    await leftOut(2);

    // the user moves it to Claude, where there is nothing to say, and back
    const chip = w.locator('[data-testid="composer-ai"]:visible');
    const status = async (): Promise<unknown> => (await w.evaluate(() => window.switchboard.sessions.cards())).find((c) => c.title === 'W-1')?.status;
    for (const [ai, notices] of [['claude-code', 0], ['fake-acp', 1]] as const) {
      // a move brings a turn of its own, and one that still goes on is not cut off
      await expect.poll(status, { timeout: 25_000 }).toBe('done');
      await chip.click();
      await w.locator(`[data-testid="ai-switch-menu"] [data-ai-row="${ai}"]:visible`).click();
      await expect(chip).toHaveAttribute('data-provider', ai, { timeout: 25_000 });
      await expect(notice(w)).toHaveCount(notices, { timeout: 25_000 });
    }
    await leftOut(3);
    expect(runs()).toBe(0);
  });

  test('a card switched to Codex opens without them, and is not asked about them on Claude', async () => {
    test.setTimeout(120_000);
    const { repo, runs } = project();
    a = await launchApp({ seedFolder: repo, env: { SWITCHBOARD_FAKE_PROVIDER: 'both' } });
    const w = a.window;
    const chip = w.locator('[data-testid="composer-ai"]');
    await expect(chip).toHaveAttribute('data-provider', 'claude-code', { timeout: 25_000 });
    const to = async (ai: string): Promise<void> => {
      await chip.click();
      await w.locator(`[data-testid="ai-switch-menu"] [data-ai-row="${ai}"]`).click();
      await expect(chip).toHaveAttribute('data-provider', ai, { timeout: 25_000 });
    };
    await send(w, 'hello');
    await expect(w.getByText('FAKE-REPLY: hello')).toBeVisible({ timeout: 30_000 });
    await expect(notice(w)).toHaveCount(0);
    await to('fake-acp');
    await expect(notice(w)).toBeVisible({ timeout: 25_000 });
    expect(runs()).toBe(0);
    await to('claude-code');
    await expect(notice(w)).toHaveCount(0);
  });
});

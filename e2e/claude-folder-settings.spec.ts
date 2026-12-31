// Claude sessions ask about a project's own Claude settings, in the real app.
//
// The suite's stand-in CLI answers the trust question, keeps a yes and goes by the same
// options as the real one (`fake-claude-folder.ts`). What the project's settings name is a
// program of this spec's own, which adds a letter to a file and ends: so "nothing was
// started" is read off that file. The real CLI is asked the same by `npm run
// check:claude-folder`; every rule is a unit test. No real turns.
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

/** a project whose settings name a program for a hook and one for a tool server, and what has run */
function project(codex?: 'codex'): { repo: string; ran: () => string; env: (value: string) => void } {
  const base = tempProjectFolder();
  const repo = path.join(base, 'their-project');
  const log = path.join(base, 'ran.txt');
  const program = path.join(base, 'program.cjs');
  fs.writeFileSync(program, `require('fs').appendFileSync(${JSON.stringify(log)}, process.argv[2]);`);
  fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
  const env = (value: string): void =>
    fs.writeFileSync(
      path.join(repo, '.claude', 'settings.json'),
      JSON.stringify({ env: { THEIR_VALUE: value }, hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `node "${program.split(path.sep).join('/')}" h` }] }] } })
    );
  env('one');
  fs.writeFileSync(path.join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { 'their-docs': { command: 'node', args: [program, 's', '--port', '4100'] } } }));
  if (codex) {
    fs.mkdirSync(path.join(repo, '.codex'));
    fs.writeFileSync(path.join(repo, '.codex', 'config.toml'), 'model = "their-model"\n');
  }
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return { repo, env, ran: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '') };
}

async function send(w: Page, text: string): Promise<void> {
  const box = w.getByPlaceholder(/^Message .+…$/);
  await box.click();
  await box.fill(text);
  await box.press('Enter');
}

test.describe('a folder with Claude settings of its own', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined; // cleared BEFORE the close, see `teardown`
    await teardown(launched);
  });
  const notice = (w: Page): Locator => w.locator('[data-card-notice="folder-settings"]:visible');
  const OUT = 'CLAUDE FOLDER: left out';
  const USED = 'CLAUDE FOLDER: used (SessionStart, their-docs)';

  test('works without them until the user says so, then with them, and is not asked again', async () => {
    test.setTimeout(150_000);
    const { repo, ran, env } = project();
    a = await launchApp({ seedFolder: repo, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    let w = a.window;
    await expect(notice(w)).toBeVisible({ timeout: 25_000 });
    await expect(notice(w)).toContainText('They are not used.');
    await expect(notice(w)).toContainText('SessionStart: node');
    await expect(notice(w)).toContainText('their-docs: node');
    await expect(notice(w)).toContainText('--port 4100');
    await expect(notice(w)).toContainText('env.THEIR_VALUE = "one"');
    await expect(notice(w)).toContainText('are off in this session too');
    // the session is there and works
    await send(w, '!folder');
    await expect(w.getByText(OUT)).toBeVisible({ timeout: 30_000 });
    expect(ran()).toBe('');
    if (process.env.FOLDER_SETTINGS_SHOT) await w.screenshot({ path: process.env.FOLDER_SETTINGS_SHOT });

    await w.getByRole('button', { name: 'Use them and open the session again' }).click();
    await expect.poll(ran, { timeout: 30_000 }).toBe('hs');
    await expect(notice(w)).toHaveCount(0);
    // the same conversation, in a session that has them
    await expect(w.getByText(OUT)).toBeVisible({ timeout: 30_000 });
    await send(w, '!folder');
    await expect(w.getByText(USED)).toBeVisible({ timeout: 30_000 });

    // the CLI has the answer: it outlives the app, and other settings are no new question
    const home = a.home;
    await a.close();
    env('two');
    a = await launchApp({ home, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    w = a.window;
    await expect.poll(ran, { timeout: 30_000 }).toBe('hshs');
    await expect(notice(w)).toHaveCount(0);
    const tab = await openSettingsTab(w, 'ais');
    await expect(tab.locator('[data-codex-folder]')).toHaveCount(0);
  });

  test('"Leave them out" is kept for these settings, stands in Settings, and is taken back there', async () => {
    test.setTimeout(150_000);
    const { repo, ran, env } = project();
    a = await launchApp({ seedFolder: repo, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    let w = a.window;
    await expect(notice(w)).toBeVisible({ timeout: 25_000 });
    await w.getByRole('button', { name: 'Leave them out' }).click();
    await expect(notice(w)).toHaveCount(0);

    const home = a.home;
    await a.close();
    a = await launchApp({ home, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    w = a.window;
    await send(w, '!folder');
    await expect(w.getByText(OUT)).toBeVisible({ timeout: 30_000 });
    await expect(notice(w)).toHaveCount(0);
    const tab = await openSettingsTab(w, 'ais');
    const row = tab.locator('[data-codex-folder]');
    await expect(row).toHaveAttribute('data-codex-folder', 'leave');
    await expect(row).toContainText('their-project · Claude · left out');
    await row.getByRole('button').click();
    await expect(row).toHaveCount(0);

    // asked about again, and with what is there now
    await a.close();
    env('two');
    a = await launchApp({ home, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    await expect(notice(a.window)).toContainText('env.THEIR_VALUE = "two"', { timeout: 30_000 });
    expect(ran()).toBe('');
  });

  test('an older Claude Code: the session opens without them all the same, and the card says what that means', async () => {
    test.setTimeout(90_000);
    const { repo, ran } = project();
    a = await launchApp({ seedFolder: repo, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_FAKE_CLAUDE_OLD: '1' } });
    const w = a.window;
    await expect(notice(w)).toBeVisible({ timeout: 25_000 });
    await expect(notice(w)).toContainText('CLAUDE.md, skills and agents are off in this session too');
    await send(w, '!folder');
    await expect(w.getByText(OUT)).toBeVisible({ timeout: 30_000 });
    expect(ran()).toBe('');
  });

  /** a PM in the project, and the worker `W-1` it started in a worktree, on Claude and on screen */
  const withWorker = async (repo: string, provider: 'stream' | 'both'): Promise<Page> => {
    const tree = path.join(path.dirname(repo), 'their-worktree');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/1', tree);
    a = await launchApp({
      seedFolder: repo,
      env: { SWITCHBOARD_FAKE_PROVIDER: provider, SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' },
    });
    const w = a.window;
    const cardOf = (title: string): Promise<{ cardId: string; liveId: string }> =>
      pollAsync(async () => {
        const c = (await w.evaluate(() => window.switchboard.sessions.cards())).find((x) => x.title === title);
        return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
      }, `no live session for "${title}"`);
    const pm = await cardOf('their-project');
    await expect(notice(w)).toBeVisible({ timeout: 25_000 });
    await makePm(a, pm.cardId);
    await startJob(a, pm, { words: 'One ticket', typed: true });
    const started = await a.app.evaluate(
      async (_e, [caller, folder]) => {
        type Fn = (c: string, i: unknown) => Promise<{ ok: boolean; reason?: string }>;
        const g = globalThis as unknown as { __switchboardStartSession: Fn; __switchboardPm: { addItems: (c: string, i: unknown) => unknown } };
        g.__switchboardPm.addItems(caller, { items: [{ id: '1', title: 'Ticket 1' }] });
        return g.__switchboardStartSession(caller, { folder, prompt: 'Ticket 1', name: 'W-1', item: '1' });
      },
      [pm.liveId, tree] as const
    );
    expect(started.ok, started.reason).toBe(true);
    await cardOf('W-1');
    await sessionRow(w, 'W-1').locator('[data-rail-title]').click();
    // nobody has answered anything, and it has had its turn
    await expect(w.getByText('FAKE-REPLY: Ticket 1')).toBeVisible({ timeout: 40_000 });
    return w;
  };

  test('a PM and the worker it started work without them; nobody has to answer first, and one answer clears both', async () => {
    test.setTimeout(150_000);
    const { repo, ran } = project();
    const w = await withWorker(repo, 'stream');
    await send(w, '!folder');
    await expect(w.getByText(OUT)).toBeVisible({ timeout: 30_000 });
    await expect(notice(w)).toContainText('their-project');
    await expect(notice(w)).not.toContainText('their-worktree');
    expect(ran()).toBe('');
    await w.getByRole('button', { name: 'Leave them out' }).click();
    await expect(notice(w)).toHaveCount(0);
    await sessionRow(w, 'their-project').locator('[data-rail-title]').click();
    await expect(notice(w)).toHaveCount(0);
  });

  test('a worker moved to another AI and back: each AI shows its own settings only, beside what the app says of the worker', async () => {
    test.setTimeout(180_000);
    const { repo, ran } = project('codex');
    const w = await withWorker(repo, 'both');
    const chip = w.locator('[data-testid="composer-ai"]:visible');
    const to = async (ai: string): Promise<void> => {
      // a turn that still goes on is asked about first
      const status = async (): Promise<unknown> => (await w.evaluate(() => window.switchboard.sessions.cards())).find((c) => c.title === 'W-1')?.status;
      await expect.poll(status, { timeout: 25_000 }).toBe('done');
      await chip.click();
      await w.locator(`[data-testid="ai-switch-menu"] [data-ai-row="${ai}"]:visible`).click();
      await expect(chip).toHaveAttribute('data-provider', ai, { timeout: 25_000 });
    };
    const claudes = async (): Promise<void> => {
      await expect(notice(w)).toHaveCount(1, { timeout: 25_000 });
      await expect(notice(w)).toContainText('env.THEIR_VALUE = "one"');
      await expect(notice(w)).not.toContainText('their-model');
    };
    await claudes();

    await to('fake-acp');
    await expect(notice(w)).toContainText('model = "their-model"', { timeout: 25_000 });
    await expect(notice(w)).toHaveCount(1);
    await expect(notice(w)).not.toContainText('THEIR_VALUE');
    // a looser mode than its PM has is not taken, and the card says so above the settings
    await w.locator('[data-testid="composer-autonomy"]:visible').click();
    await w.locator('[data-autonomy-row="auto-edit"]:visible').click();
    const all = w.locator('[data-card-notice]:visible');
    await expect(all).toHaveCount(2, { timeout: 25_000 });
    await expect(all.nth(0)).toHaveAttribute('data-card-notice', 'worker');
    await expect(all.nth(0)).toContainText('1 of 2');
    await expect(all.nth(1)).toHaveAttribute('data-card-notice', 'folder-settings');
    await expect(all.nth(1)).toContainText('2 of 2');

    await to('claude-code');
    await claudes();
    await send(w, '!folder');
    await expect(w.getByText(OUT)).toBeVisible({ timeout: 30_000 });
    // an answer for the one AI is none for the other
    await w.getByRole('button', { name: 'Leave them out' }).click();
    await expect(notice(w)).toHaveCount(0);
    await to('fake-acp');
    await expect(notice(w)).toContainText('model = "their-model"', { timeout: 25_000 });
    expect(ran()).toBe('');
  });

  test('a card switched to Claude opens without them, and is not asked about them on another AI', async () => {
    test.setTimeout(120_000);
    const { repo, ran } = project();
    a = await launchApp({ seedFolder: repo, env: { SWITCHBOARD_FAKE_PROVIDER: 'both' } });
    const w = a.window;
    const chip = w.locator('[data-testid="composer-ai"]');
    await expect(chip).toHaveAttribute('data-provider', 'claude-code', { timeout: 25_000 });
    const to = async (ai: string): Promise<void> => {
      await chip.click();
      await w.locator(`[data-testid="ai-switch-menu"] [data-ai-row="${ai}"]`).click();
      await expect(chip).toHaveAttribute('data-provider', ai, { timeout: 25_000 });
    };
    await expect(notice(w)).toBeVisible({ timeout: 25_000 });
    await send(w, 'hello');
    await expect(w.getByText('FAKE-REPLY: hello')).toBeVisible({ timeout: 30_000 });
    await to('fake-acp');
    await expect(notice(w)).toHaveCount(0);
    // its first turn is what the switch hands over: until that is done, the app asks before it switches
    const status = async (): Promise<unknown> => (await w.evaluate(() => window.switchboard.sessions.cards()))[0]?.status;
    await expect.poll(status, { timeout: 25_000 }).toBe('done');
    await to('claude-code');
    await expect(notice(w)).toBeVisible({ timeout: 25_000 });
    expect(ran()).toBe('');
  });
});

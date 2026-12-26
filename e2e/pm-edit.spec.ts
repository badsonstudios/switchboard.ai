// A job that runs, and the project's rules change (issues 2194, 2254), in the real
// app: a start command that is another one while a worker session runs.
//
// The units hold what a job goes by and when (`job-edit.test`,
// `pm-sessions.test`). What only the real app can show: the command a worker
// session is really SENT before and after, with a real rules file; that nothing
// changes under a running job until the user says so; and that the one that runs
// is left alone. A change version 0.8.167 left unsaid is `pm-old-state.spec.ts`.
//
// The fake AI, no real turns: the PM's tool calls are played through the
// production handlers, as `pm-commands.spec.ts` does.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, pollAsync } from './fixtures/app';
import { makePm, startJob } from './fixtures/pm-job';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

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

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };

test.describe('a running job and changed rules (issue 2194)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const cardOf = (title: string): Promise<Live> =>
    pollAsync(async () => {
      const c = (await a!.window.evaluate(() => window.switchboard.sessions.cards())).find((x) => x.title === title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `no live session for "${title}"`);

  const must = async (name: string, from: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const r = await a!.app.evaluate(
      (_e, [t, caller, input]) => {
        const g = globalThis as unknown as Record<string, unknown>;
        type Fn = (c: string, i: unknown, s?: unknown) => Answer | Promise<Answer>;
        if (t === 'start') return (g.__switchboardStartSession as Fn)(caller, input);
        return (g.__switchboardPm as Record<string, Fn>)[t](caller, input);
      },
      [name, from, args] as const
    );
    expect(r.ok, `${name}: ${r.reason}`).toBe(true);
    return r.value ?? {};
  };

  const says = (w: Page, title: string): Locator => w.getByRole('region', { name: `Conversation — ${title}` });
  const show = (w: Page, title: string): Promise<void> =>
    w.locator('nav .rail-row').filter({ hasText: title }).locator('[data-rail-title]').first().click();
  const tab = async (w: Page, id: 'feed' | 'pm-board'): Promise<void> => {
    await show(w, 'edit-repo');
    await w.locator(`[data-vtab="${id}"]`).click();
  };
  const command = (w: Page): Locator => w.locator('[data-pm-fact="command"] dd');

  /** A job with items 12 and 13, started with /start-ticket; 12 has its worker session. */
  const begin = async (): Promise<{ repo: string; pm: Live }> => {
    const repo = path.join(fs.realpathSync.native(tempProjectFolder()), 'edit-repo');
    fs.mkdirSync(path.join(repo, '.claude', 'commands'), { recursive: true });
    for (const name of ['start-ticket', 'begin-ticket']) {
      fs.writeFileSync(path.join(repo, '.claude', 'commands', `${name}.md`), 'Do it for $0.\n');
    }
    fs.mkdirSync(path.join(repo, '.switchboard'));
    fs.writeFileSync(path.join(repo, '.switchboard', 'pm-rules.md'), '- Start command: /start-ticket {item}\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    const pm = await cardOf('edit-repo');
    await makePm(a, pm.cardId);
    // worktrees and rules belong to a project, so the folder is opened as one
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await w.locator('[data-rail-open-project]').click();
    const open = w.getByTestId('open-project-dialog');
    await open.locator('[data-open-project-browse]').click();
    await expect(open.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
    await open.locator('[data-open-project-ok]').click();
    await expect(w.locator('nav [data-project-card]')).toBeVisible({ timeout: 20_000 });
    await startJob(a, pm, { words: 'Do tickets 12 and 13', templateId: 'simple' });
    await must('addItems', pm.liveId, { items: ['12', '13'].map((id) => ({ id, title: `Ticket ${id}` })) });
    await worker(w, pm, '12', '/start-ticket 12');
    return { repo, pm };
  };
  /** Start one, and see what it is sent. */
  const worker = async (w: Page, pm: Live, id: string, runs: string): Promise<void> => {
    await must('start', pm.liveId, { branch: `feat/${id}`, prompt: 'Go', name: `T-${id}`, item: id });
    await cardOf(`T-${id}`);
    await show(w, `T-${id}`);
    await expect(says(w, `T-${id}`).getByText(`LOCAL-OUTPUT for ${runs}`, { exact: true })).toBeVisible({ timeout: 25_000 });
  };

  test('nothing changes until the user says so; then the next worker session is sent the new command, and the running one nothing', async () => {
    test.setTimeout(180_000);
    const { repo, pm } = await begin();
    const w = a!.window;
    fs.writeFileSync(path.join(repo, '.switchboard', 'pm-rules.md'), '- Start command: /begin-ticket {item}\n');
    await tab(w, 'pm-board');
    await expect(command(w)).toHaveText('/start-ticket {item}');
    await must('addItems', pm.liveId, { items: [{ id: '14', title: 'Ticket 14' }] });
    await worker(w, pm, '14', '/start-ticket 14');

    // "use the new command for this job": the PM asks for it, and hears what counts now
    const now = await must('updateJob', pm.liveId, { follow_settings: true });
    expect(String(now.text)).toContain('/begin-ticket {item}');
    await tab(w, 'pm-board');
    await expect(command(w)).toHaveText('/begin-ticket {item}');
    await worker(w, pm, '13', '/begin-ticket 13');
    // the running one was left alone
    await show(w, 'T-12');
    await expect(says(w, 'T-12').getByText('LOCAL-OUTPUT for /start-ticket 12', { exact: true })).toBeVisible();
    await expect(says(w, 'T-12').getByText(/begin-ticket/)).toHaveCount(0);
  });
});

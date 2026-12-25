// "Edit the job…" (issue 2194) in the real app: a start command that is changed
// while a worker session runs, and the same after a relaunch.
//
// The units hold what a change may be, when the PM session hears of it and what
// the form shows (`job-edit.test`, `job-resume.test`, `PmJobEdit.test`). What
// only the real app can show: the command a worker session is really SENT
// before and after, from one Save in the real form, with a real rules file
// beside it; the one message in the PM session's own conversation; and a change
// that nobody had heard of yet when the app went away.
//
// The fake AI, no real turns: the PM session's tool calls are played through the
// production handlers, as `pm-commands.spec.ts` does.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, pollAsync } from './fixtures/app';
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

test.describe('editing a job that runs (issue 2194)', () => {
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
  const form = (w: Page): Locator => w.getByTestId('pm-job-dialog');
  const command = (w: Page): Locator => w.locator('[data-pm-fact="command"] dd');
  const told = (w: Page): Locator => says(w, 'edit-repo').getByText(/NOW: \/begin-ticket \{item\}/);

  /** A job with items 12 and 13, started with /start-ticket; 12 has its worker session. */
  const begin = async (): Promise<{ repo: string; pm: Live }> => {
    const repo = path.join(fs.realpathSync.native(tempProjectFolder()), 'edit-repo');
    fs.mkdirSync(path.join(repo, '.claude', 'commands'), { recursive: true });
    for (const name of ['start-ticket', 'begin-ticket']) {
      fs.writeFileSync(path.join(repo, '.claude', 'commands', `${name}.md`), 'Do it for $0.\n');
    }
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    const pm = await cardOf('edit-repo');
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
    const begun = await w.evaluate(
      (id) => window.switchboard.pm.startJob(id, { text: 'Do tickets 12 and 13', templateId: 'simple', startCommand: '/start-ticket {item}' }),
      pm.cardId
    );
    expect(begun).toMatchObject({ ok: true });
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

  test('the next worker session is sent the new command, the running one nothing, and the PM session hears it once', async () => {
    test.setTimeout(180_000);
    const { repo, pm } = await begin();
    const w = a!.window;
    // the project's rules get another command than the job has
    fs.mkdirSync(path.join(repo, '.switchboard'));
    fs.writeFileSync(path.join(repo, '.switchboard', 'pm-rules.md'), '- Start command: /begin-ticket {item}\n');

    await tab(w, 'pm-board');
    await expect(command(w)).toHaveText('/start-ticket {item}');
    await w.locator('[data-pm-edit-job]').click();
    const box = form(w).locator('[data-pm-job-command]');
    await expect(box).toBeFocused();
    await expect(box).toHaveValue('/start-ticket {item}');
    await expect(form(w).locator('[data-pm-job-differs="startCommand"]')).toContainText('/begin-ticket {item}');

    // the same refusal as at Start, and Escape leaves everything
    await box.fill('begin-ticket');
    await expect(form(w).locator('[data-pm-job-status]')).toContainText('begins with “/”');
    await expect(form(w).locator('[data-pm-job-save]')).toBeDisabled();
    await box.press('Escape');
    await expect(form(w)).toHaveCount(0);
    await expect(w.locator('[data-pm-edit-job]')).toBeFocused();
    await expect(command(w)).toHaveText('/start-ticket {item}');

    // the smallest window the app allows: the button that matters is in it
    await w.locator('[data-pm-edit-job]').press('Enter');
    await a!.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setSize(...(win.getMinimumSize() as [number, number]));
    });
    await expect(form(w).locator('[data-pm-job-save]')).toBeInViewport({ ratio: 1 });
    await form(w).locator('[data-pm-job-use-rule="startCommand"]').click();
    await expect(box).toHaveValue('/begin-ticket {item}');
    await expect(form(w).locator('[data-pm-job-differs]')).toHaveCount(0);
    await form(w).locator('[data-pm-job-save]').click();
    await expect(form(w)).toHaveCount(0);
    await a!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
    await expect(command(w)).toHaveText('/begin-ticket {item}');

    await tab(w, 'feed');
    await expect(told(w).first()).toBeVisible({ timeout: 25_000 });
    await worker(w, pm, '13', '/begin-ticket 13');
    // the running one was left alone, and the PM session was told once
    await show(w, 'T-12');
    await expect(says(w, 'T-12').getByText('LOCAL-OUTPUT for /start-ticket 12', { exact: true })).toBeVisible();
    await expect(says(w, 'T-12').getByText(/begin-ticket/)).toHaveCount(0);
    await tab(w, 'feed');
    await expect(told(w)).toHaveCount(1);
  });

  test('changed while the PM session is on a question, and the app is closed: after the relaunch it counts, and is told once', async () => {
    test.setTimeout(180_000);
    const { pm } = await begin();
    const home = a!.home;
    let w = a!.window;
    await show(w, 'edit-repo');
    await a!.app.evaluate(
      (_e, to) => (globalThis as unknown as { __switchboardPm: { deps: { tell(c: string, t: string): boolean } } }).__switchboardPm.deps.tell(to, '!ask'),
      pm.cardId
    );
    await expect
      .poll(async () => (await w.evaluate(() => window.switchboard.sessions.summaries())).find((x) => x.id === pm.liveId)?.status)
      .toBe('needs-permission'); // how a question that is held is reported

    // from the session's own menu this time
    await w.locator('nav .rail-row').filter({ hasText: 'edit-repo' }).first().click({ button: 'right' });
    await w.locator('[data-rail-menu-item="pm-edit"]').click();
    await form(w).locator('[data-pm-job-command]').fill('/begin-ticket {item}');
    await form(w).locator('[data-pm-job-command]').press('Control+Enter');
    await expect(form(w)).toHaveCount(0);
    await expect(told(w)).toHaveCount(0);
    await expectSaved(home, (ws) => JSON.stringify(ws).includes('"editedFrom"'), 'the change nobody was told of');
    await a!.close();

    a = await launchApp({ home, env: ENV });
    w = a.window;
    const again = await cardOf('edit-repo');
    await tab(w, 'pm-board');
    await expect(command(w)).toHaveText('/begin-ticket {item}');
    await tab(w, 'feed');
    await expect(told(w).first()).toBeVisible({ timeout: 40_000 });
    await expectSaved(home, (ws) => !JSON.stringify(ws).includes('"editedFrom"'), 'that it was told');
    await worker(w, again, '13', '/begin-ticket 13');
    await tab(w, 'feed');
    await expect(told(w)).toHaveCount(1);
  });
});

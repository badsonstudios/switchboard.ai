// A project's three commands, from its rules file to the closed session, in the
// real app (issue 2145, part B).
//
// The units hold each way a finish command can go wrong and what follows it
// (`project-commands.test`, `job-ends.test`). What only the real app can show:
// the three commands reach the right sessions in the right order; an item that
// is Done keeps its session and its worktree on the disk for as long as its
// finish command is not known to have worked, and the board says why; text the
// user has not sent keeps the command out of that session, which only the
// window can know; and the wrap-up command comes once, before the report.
//
// The fake AI, no real turns. It names whose turn ended, as the CLI does, and
// holds the turn in which it is asked how the command went until the spec has
// played the answer.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, pollAsync } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob } from './fixtures/pm-job';
import { opener } from './fixtures/two-projects';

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

test.describe('a project’s start, finish and wrap-up commands (issue 2145)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const titles = (): Promise<Array<{ cardId: string; title: string; liveId?: string }>> =>
    a!.window.evaluate(() => window.switchboard.sessions.cards());
  const cardOf = (title: string): Promise<Live> =>
    pollAsync(async () => {
      const c = (await titles()).find((x) => x.title === title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `no live session for "${title}"`);

  /** One call of a tool, by the session `from`, through the production handler. */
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
    expect(r.ok, `${name}: ${r.reason}`).toBe(true);
    return r.value ?? {};
  };

  const says = (w: Page, title: string): Locator => w.getByRole('region', { name: `Conversation — ${title}` });
  const show = (w: Page, title: string): Promise<void> =>
    opener(w, title).click();
  const row = (w: Page, id: string): Locator => w.locator(`[data-pm-row="${id}"]`);

  test('from the rules file to the closed session', async () => {
    test.setTimeout(180_000);
    const repo = path.join(tempProjectFolder(), 'cmd-repo');
    fs.mkdirSync(path.join(repo, '.claude', 'commands'), { recursive: true });
    for (const name of ['start-ticket', 'finish-ticket', 'wrap-up']) {
      fs.writeFileSync(path.join(repo, '.claude', 'commands', `${name}.md`), 'Do it for $0.\n');
    }
    fs.mkdirSync(path.join(repo, '.switchboard'));
    fs.writeFileSync(
      path.join(repo, '.switchboard', 'pm-rules.md'),
      '- Start command: /start-ticket {item}\n- Finish command: /finish-ticket {item}\n- Wrap-up command: /wrap-up\n'
    );
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    const pm = await cardOf('cmd-repo');
    await makePm(a, pm.cardId);
    // rules belong to a project, so the folder is opened as one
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
    const workers: Record<string, Live & { folder: string }> = {};
    for (const id of ['12', '13']) {
      const s = await must('start', pm.liveId, { branch: `feat/${id}`, prompt: 'Go', name: `T-${id}`, item: id });
      workers[id] = { ...(await cardOf(`T-${id}`)), folder: String(s.folder) };
      await show(w, `T-${id}`);
      await expect(says(w, `T-${id}`).getByText(`LOCAL-OUTPUT for /start-ticket ${id}`, { exact: true })).toBeVisible({ timeout: 25_000 });
      await must('report', workers[id].liveId, { outcome: 'done', summary: 'did it' });
    }

    // ── 13: something typed there and not sent keeps the command out ─────────
    await w.locator('textarea:visible').last().fill('wait, one more thing');
    await must('endItem', pm.liveId, { item: '13', ending: 'done' });
    await show(w, 'cmd-repo');
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(row(w, '13')).toContainText('something is in its message box and was not sent', { timeout: 20_000 });

    // ── 12: Done, and nothing goes before its finish command has worked ──────
    await must('endItem', pm.liveId, { item: '12', ending: 'done' });
    await expect(row(w, '12')).toContainText('The finish command is running', { timeout: 20_000 });
    await expect(w.locator('[data-pm-board]')).toContainText('Nothing is closed before it is over');
    await show(w, 'T-12');
    const twelve = says(w, 'T-12');
    await expect(twelve.getByText('LOCAL-OUTPUT for /finish-ticket 12', { exact: true })).toBeVisible({ timeout: 25_000 });
    // its turn is over and went well, and that is not enough: it is asked
    await expect(twelve.getByText('FAKE-ASKED').last()).toBeVisible({ timeout: 25_000 });
    expect((await titles()).map((c) => c.title)).toContain('T-12');
    expect(fs.existsSync(workers['12'].folder)).toBe(true);
    await must('commandResult', workers['12'].liveId, { outcome: 'done' });
    fs.writeFileSync(`${workers['12'].folder}.answered`, '');
    await expect.poll(async () => (await titles()).map((c) => c.title), { timeout: 40_000 }).not.toContain('T-12');
    await expect.poll(() => fs.existsSync(workers['12'].folder), { timeout: 60_000 }).toBe(false);

    // ── the job is not wrapped up while 13 needs the user ────────────────────
    await show(w, 'cmd-repo');
    await w.locator('[data-vtab="feed"]').click();
    const runner = says(w, 'cmd-repo');
    await expect(runner.getByText(/LOCAL-OUTPUT for \/wrap-up/)).toHaveCount(0);
    expect((await titles()).map((c) => c.title)).toContain('T-13');
    // only the user can say that it is put right, so the PM session cannot clear it before they wrote (issue 2172)
    const early = await call('updateItem', pm.liveId, { item: '13', needs_you: '' });
    expect(early.ok).toBe(false);
    expect(early.reason).toContain('has not written to you since');
    expect((await titles()).map((c) => c.title)).toContain('T-13');
    await w.locator('textarea:visible').last().fill('13 is put right');
    await w.locator('textarea:visible').last().press('Enter');
    await expect(runner.getByText('13 is put right').first()).toBeVisible({ timeout: 25_000 });
    // 13 was put right by hand, so the command does not run again
    await must('updateItem', pm.liveId, { item: '13', needs_you: '' });

    // ── the wrap-up command, once, and the report is asked for after it ──────
    const wrapped = runner.getByText('LOCAL-OUTPUT for /wrap-up', { exact: true });
    await expect(wrapped).toBeVisible({ timeout: 25_000 });
    const asked = runner.getByText(/Write its final report for the user now/).last();
    await expect(asked).toBeVisible({ timeout: 25_000 });
    await expect(wrapped).toHaveCount(1);
    const [first, then] = [await wrapped.boundingBox(), await asked.boundingBox()];
    expect(first!.y).toBeLessThan(then!.y);
    // over: off the list (issue 2256), and opened from the board
    await expect(opener(w, 'T-13')).toHaveCount(0);
    await w.locator('[data-vtab="pm-board"]').click();
    // the report is written, so the job is under Finished jobs, folded
    await w.locator('[data-pm-past-job] button').first().click();
    await w.locator('[data-pm-past-job] [data-pm-open="13"]').click();
    await expect(says(w, 'T-13')).toBeVisible({ timeout: 15_000 });
    await expect(says(w, 'T-13').getByText(/LOCAL-OUTPUT for \/finish-ticket/)).toHaveCount(0);
    expect(fs.existsSync(workers['13'].folder)).toBe(true);
  });
});

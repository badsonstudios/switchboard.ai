// How a job's items end, and how the user holds a job up (issue 2147), in the
// real app.
//
// What only the real app can show: ending an item really closes its worker
// session through the window and really takes the worktree off the disk, and
// what may not go really stays, with its file in it; a paused job is still
// paused when the app is opened again, and Resume lets it go on. The rules one
// by one are unit tests (`job-ends.test`, `job-pause.test`,
// `started-sessions-pm.test`, `started-close.test`).
//
// The fake AI and no real turns: the PM session's tool calls are played through
// the production handlers, as `pm-sessions.spec.ts` does.
import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, pollAsync } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob, writeReport } from './fixtures/pm-job';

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

test.describe('how a job’s items end (issue 2147)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const cardOf = (title: string): Promise<Live> =>
    pollAsync(async () => {
      const cards = (await a!.window.evaluate(() => window.switchboard.sessions.cards())) as Array<{
        cardId: string;
        title: string;
        liveId?: string;
      }>;
      const c = cards.find((x) => x.title === title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `no live session for "${title}"`);

  /** A worker session once it is tied to its PM session: with a worktree to build first, `start` does not wait for that. */
  const workerOf = async (title: string): Promise<Live> => {
    const s = await cardOf(title);
    await expect
      .poll(async () => (await a!.window.evaluate(() => window.switchboard.sessions.startedAll())).map((x) => x.cardId), { timeout: 25_000 })
      .toContain(s.cardId);
    return s;
  };

  /** One call of a tool, by the session on `from`, through the production handler. */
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

  const repository = (trees: string[]): { repo: string; at: (n: string) => string } => {
    const base = tempProjectFolder();
    const repo = path.join(base, 'end-repo');
    const at = (n: string): string => path.join(base, `end-wt-${n}`);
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

  const openBoard = async (w: Page): Promise<void> => {
    await w.locator('nav [data-pm="true"] [data-rail-title]').click();
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(w.locator('[data-pm-board]')).toBeVisible();
  };

  /** A worktree is removed through its project, so the repository is opened as one. */
  const openProject = async (w: Page, repo: string): Promise<void> => {
    await a!.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await w.locator('[data-rail-open-project]').click();
    const open = w.getByTestId('open-project-dialog');
    await open.locator('[data-open-project-browse]').click();
    await expect(open.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
    await open.locator('[data-open-project-ok]').click();
    await expect(w.locator('[data-project-card]')).toBeVisible({ timeout: 20_000 });
  };

  const job = async (pm: Live, words: string): Promise<void> => {
    await makePm(a!, pm.cardId);
    await startJob(a!, pm, { words });
  };

  test('an ended item’s session is closed and its worktree removed by the setting, and nothing that would lose work is', async () => {
    test.setTimeout(180_000);
    // worktrees of the user's own; the other two are built by switchboard
    const { repo, at: own } = repository(['mine', 'typed', 'failed']);
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    await expect(w.getByText('end-repo').first()).toBeVisible({ timeout: 25_000 });

    const pm = await cardOf('end-repo');

    await makePm(a, pm.cardId);

    await openProject(w, repo);
    await job(pm, 'Close the five tickets');
    const names = ['clean', 'dirty', 'mine', 'typed', 'failed'];
    const built = new Map<string, string>();
    const at = (n: string): string => built.get(n) ?? own(n);
    await must('addItems', pm.liveId, { items: names.map((id) => ({ id, title: `Ticket ${id}` })) });
    for (const id of names) {
      const where = id === 'clean' || id === 'dirty' ? { branch: `feat/${id}` } : { folder: own(id) };
      const begun = await must('start', pm.liveId, { ...where, prompt: `Do ${id}`, name: `W-${id}`, item: id });
      if ('branch' in where) built.set(id, String(begun.folder));
      const worker = await workerOf(`W-${id}`);
      await must('report', worker.liveId, { outcome: 'done', summary: 'did it' });
    }
    // the item is checked by a second session, in the same worktree: the usual way
    await must('start', pm.liveId, { folder: at('clean'), prompt: 'Review it', name: 'R-clean', item: 'clean', purpose: 'review' });
    await must('report', (await workerOf('R-clean')).liveId, { outcome: 'done', summary: 'fine' });
    // the user's own worktree has nothing to commit, and a file that git does not mention
    fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.env.local\n');
    fs.writeFileSync(path.join(at('mine'), '.env.local'), 'KEY=mine\n');
    git(at('clean'), 'commit', '-q', '--allow-empty', '-m', 'the work');
    fs.writeFileSync(path.join(at('dirty'), 'notes.txt'), 'not committed\n');
    // something typed there and not sent
    await w.locator('.rail-row').filter({ hasText: 'W-typed' }).locator('[data-rail-title]').click();
    const box = w.locator('textarea:visible').last();
    await box.fill('wait, one more thing');
    await openBoard(w);

    // ── one retry comes before Failed, whatever the PM session wants ─────────
    const soon = await call('endItem', pm.liveId, { item: 'failed', ending: 'failed', reason: 'gave up' });
    expect(soon.reason).toContain('gets one retry');

    // ── Done: closed, and the worktree goes when nothing would be lost ───────
    for (const id of ['clean', 'dirty', 'mine', 'typed']) await must('endItem', pm.liveId, { item: id, ending: 'done' });
    const cards = (): Promise<string[]> =>
      w.evaluate(async () => ((await window.switchboard.sessions.cards()) as Array<{ title: string }>).map((c) => c.title));
    await expect.poll(cards, { timeout: 40_000 }).not.toContain('W-clean');
    await expect.poll(cards, { timeout: 40_000 }).not.toContain('R-clean');
    // what the board says about it, so a failure names its reason
    const line = async (): Promise<string> => (await w.locator('[data-pm-left-item="clean"]').allInnerTexts()).join('; ');
    await expect.poll(async () => (fs.existsSync(at('clean')) ? `still there: ${await line()}` : 'gone'), { timeout: 60_000 }).toBe('gone');
    // the branch, and the commit on it, stay
    expect(git(repo, 'log', '-1', '--format=%s', 'feat/clean')).toBe('the work');

    await expect(w.locator('[data-pm-left-item="dirty"]')).toHaveAttribute('data-why', 'dirty', { timeout: 60_000 });
    expect(await cards()).not.toContain('W-dirty');
    expect(fs.readFileSync(path.join(at('dirty'), 'notes.txt'), 'utf8')).toBe('not committed\n');

    // switchboard did not make this one, so it does not take it away
    await expect(w.locator('[data-pm-left-item="mine"]')).toHaveAttribute('data-why', 'not-made', { timeout: 60_000 });
    expect(await cards()).not.toContain('W-mine');
    expect(fs.readFileSync(path.join(at('mine'), '.env.local'), 'utf8')).toBe('KEY=mine\n');

    await expect(w.locator('[data-pm-left-item="typed"]')).toHaveAttribute('data-why', 'draft', { timeout: 60_000 });
    expect(await cards()).toContain('W-typed');
    expect(fs.existsSync(at('typed'))).toBe(true);

    // ── Cancelled goes by the Fails setting, which keeps both ────────────────
    await must('endItem', pm.liveId, { item: 'failed', ending: 'cancelled', reason: 'not wanted' });
    await expect(w.locator('[data-pm-job-state="reporting"]')).toBeVisible();
    expect(await cards()).toContain('W-failed');
    expect(fs.existsSync(at('failed'))).toBe(true);
    await expect(w.locator('[data-pm-control]')).toHaveCount(0);

    // ── reported: it goes to Finished jobs, items and all; a new one is beside it ──
    await writeReport(a, pm);
    const past = w.locator('[data-pm-past-job]');
    await expect(past).toHaveCount(1);
    await expect(w.locator('[data-pm-job]')).toHaveCount(0);
    await expect(w.locator('[data-pm-empty="no-job"]')).toContainText('No job is running');
    await startJob(a, pm, { words: 'The next job', typed: true });
    await expect(w.locator('[data-pm-job]')).toHaveCount(1);
    await expect(past).toHaveCount(1);
    await expect(past).toContainText('Close the five tickets');
    await past.locator('button').first().click();
    await expect(past.locator('[data-pm-row]')).toHaveCount(5);
    await expect(past.locator('[data-pm-left-item="dirty"]')).toBeVisible();
  });

  // issue 2145: with a start command that makes its own worktree, every worker
  // session begins in the project's main folder
  test('sessions that share the main folder: ending one item leaves the folder, the other session and the command’s worktrees', async () => {
    test.setTimeout(120_000);
    const { repo, at } = repository(['seven']);
    fs.mkdirSync(path.join(repo, '.claude', 'commands'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'commands', 'start-ticket.md'), 'Do ticket $ARGUMENTS\n');
    fs.mkdirSync(path.join(repo, '.switchboard'));
    fs.writeFileSync(
      path.join(repo, '.switchboard', 'pm-rules.md'),
      '- Start command: /start-ticket {item}\n- The start command makes its own branch and worktree: yes\n'
    );
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    await expect(w.getByText('end-repo').first()).toBeVisible({ timeout: 25_000 });
    const pm = await cardOf('end-repo');
    await makePm(a, pm.cardId);
    await openProject(w, repo);
    await job(pm, 'Two tickets');
    await must('addItems', pm.liveId, { items: [{ id: '7', title: 'Seven' }, { id: '8', title: 'Eight' }] });
    for (const id of ['7', '8']) {
      await must('start', pm.liveId, { prompt: 'Go', name: `W-${id}`, item: id });
      const worker = await cardOf(`W-${id}`);
      await must('report', worker.liveId, { outcome: 'done', summary: 'did it' });
    }
    await openBoard(w);
    // the setting for Done is the default: close, and remove the worktree
    await must('endItem', pm.liveId, { item: '7', ending: 'done' });
    const cards = (): Promise<string[]> =>
      w.evaluate(async () => ((await window.switchboard.sessions.cards()) as Array<{ title: string }>).map((c) => c.title));
    await expect.poll(cards, { timeout: 40_000 }).not.toContain('W-7');
    await expect(w.locator('[data-pm-left-own]')).toContainText('own worktrees for 7, so Switchboard removes none of those');
    // nothing was refused: nothing was asked
    await expect(w.locator('[data-pm-left-item]')).toHaveCount(0);
    expect(await cards()).toEqual(expect.arrayContaining(['end-repo', 'W-8']));
    expect(fs.readFileSync(path.join(repo, 'README.md'), 'utf8')).toBe('# repo\n');
    expect(fs.existsSync(at('seven'))).toBe(true);
    expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(2);
  });

  // issue 2194: which worktree goes is a question of who made it, not of the command the job has by then
  test('the job gets a command that makes its own worktree, and loses it again: the worktree Switchboard made goes, the other is named', async () => {
    test.setTimeout(120_000);
    const { repo } = repository([]);
    fs.mkdirSync(path.join(repo, '.claude', 'commands'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'commands', 'start-ticket.md'), 'Do ticket $ARGUMENTS\n');
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    await expect(w.getByText('end-repo').first()).toBeVisible({ timeout: 25_000 });
    const pm = await cardOf('end-repo');
    await makePm(a, pm.cardId);
    await openProject(w, repo);
    await job(pm, 'Two tickets');
    await must('addItems', pm.liveId, { items: [{ id: '7', title: 'Seven' }, { id: '8', title: 'Eight' }] });
    // the user changes the project's rules and tells the PM that this job goes by them
    const change = async (rules: string): Promise<void> => {
      fs.mkdirSync(path.join(repo, '.switchboard'), { recursive: true });
      fs.writeFileSync(path.join(repo, '.switchboard', 'pm-rules.md'), rules);
      await must('updateJob', pm.liveId, { follow_settings: true });
    };

    const seven = String((await must('start', pm.liveId, { branch: 'feat/7', prompt: 'Go', name: 'W-7', item: '7' })).folder);
    await must('report', (await workerOf('W-7')).liveId, { outcome: 'done', summary: 'did it' });
    expect(fs.existsSync(seven)).toBe(true);
    await change('- Start command: /start-ticket {item}\n- The start command makes its own branch and worktree: yes\n');
    await must('start', pm.liveId, { prompt: 'Go', name: 'W-8', item: '8' });
    await must('report', (await workerOf('W-8')).liveId, { outcome: 'done', summary: 'did it' });

    await openBoard(w);
    await must('endItem', pm.liveId, { item: '7', ending: 'done' });
    const why = async (): Promise<string> => (await w.locator('[data-pm-left]').allInnerTexts()).join('; ');
    await expect.poll(async () => (fs.existsSync(seven) ? `still there: ${await why()}` : 'gone'), { timeout: 60_000 }).toBe('gone');
    expect(git(repo, 'branch', '--list', 'feat/7')).toContain('feat/7');
    await expect(w.locator('[data-pm-left]')).toHaveCount(0);

    await change('- Merge: open the PR and wait\n');
    await must('endItem', pm.liveId, { item: '8', ending: 'done' });
    await expect(w.locator('[data-pm-left-own]')).toContainText('own worktrees for 8, so', { timeout: 40_000 });
    expect(fs.existsSync(path.join(repo, 'README.md'))).toBe(true);
  });

  // issue 2223: whose doing it was that the session went decides what becomes of the item
  test('the user closes a worker session: its item ends as Cancelled and its worktree stays; one they restart goes on', async () => {
    test.setTimeout(120_000);
    const { repo, at } = repository(['shut', 'again']);
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    await expect(w.getByText('end-repo').first()).toBeVisible({ timeout: 25_000 });
    const pm = await cardOf('end-repo');
    await job(pm, 'Two tickets');
    await must('addItems', pm.liveId, { items: [{ id: 'shut', title: 'Shut' }, { id: 'again', title: 'Again' }] });
    for (const id of ['shut', 'again']) {
      await must('start', pm.liveId, { folder: at(id), prompt: 'Do it', name: `W-${id}`, item: id });
      await workerOf(`W-${id}`);
    }
    fs.writeFileSync(path.join(at('shut'), 'half.txt'), 'half done\n');
    const again = await cardOf('W-again');
    await openBoard(w);
    const row = (id: string): ReturnType<Page['locator']> => w.locator(`[data-pm-row="${id}"]`);

    // ── restarted: the item goes on ──────────────────────────────────────────
    await w.evaluate((id) => window.switchboard.sessions.dropLive(id, true), again.cardId);
    await expect(row('again')).toBeVisible();

    // ── closed by the user, from its row ─────────────────────────────────────
    w.once('dialog', (d) => void d.accept());
    await w.locator('.rail-row').filter({ hasText: 'W-shut' }).getByTitle('Close session').click();
    await expect(row('shut')).toContainText('you closed its session', { timeout: 20_000 });
    await expect(row('shut')).toContainText('Cancelled');
    await expect(row('again')).not.toContainText('Cancelled');
    // the job goes on: a finished one has nothing to pause
    await expect(w.locator('[data-pm-control="pause"]')).toBeVisible();
    // nothing on disk goes with it, whatever was half done there
    expect(fs.readFileSync(path.join(at('shut'), 'half.txt'), 'utf8')).toBe('half done\n');
    expect(git(repo, 'branch', '--list', 'feat/shut')).toContain('feat/shut');

    // ── and the app holds the PM session to it ───────────────────────────────
    const more = await call('start', pm.liveId, { folder: at('shut'), prompt: 'Do it', name: 'W-shut-2', item: 'shut' });
    expect(more.ok).toBe(false);
    expect(more.reason).toContain('cancelled');

    // the fake AI repeats what it is told, so the PM session's own feed shows both messages
    await w.locator('nav [data-pm="true"] [data-rail-title]').click();
    await w.locator('[data-vtab="feed"]').click();
    await expect(w.getByText('The user closed this worker session.').first()).toBeVisible({ timeout: 25_000 });
    await expect(w.getByText('who restarted it').first()).toBeVisible({ timeout: 25_000 });
  });

  test('Pause holds across a relaunch and Resume lets the job go on; Stop asks the worker sessions to wrap up', async () => {
    test.setTimeout(180_000);
    const { repo, at } = repository(['one', 'two']);
    const first = (a = await launchApp({ seedFolder: repo, env: ENV }));
    let w = first.window;
    await expect(w.getByText('end-repo').first()).toBeVisible({ timeout: 25_000 });
    let pm = await cardOf('end-repo');
    await job(pm, 'Two tickets');
    await must('addItems', pm.liveId, { items: [{ id: '1', title: 'One' }, { id: '2', title: 'Two' }] });
    await openBoard(w);
    await w.locator('[data-pm-control="pause"]').click();
    await expect(w.locator('[data-pm-paused="user"]')).toContainText('until you press Resume');
    const work = { folder: at('one'), prompt: 'Do it', name: 'W-one', item: '1' };
    expect((await call('start', pm.liveId, work)).reason).toContain('PAUSED');
    await expectSaved(first.home, (ws) => JSON.stringify(ws).includes('"state":"paused"'), 'the paused job');
    await first.close();

    a = await launchApp({ home: first.home, env: ENV });
    w = a.window;
    pm = await cardOf('end-repo');
    await openBoard(w);
    await expect(w.locator('[data-pm-paused="user"]')).toBeVisible();
    expect((await call('start', pm.liveId, work)).reason).toContain('PAUSED');
    await w.locator('[data-pm-control="resume"]').click();
    await expect(w.locator('[data-pm-paused]')).toHaveCount(0);
    await must('start', pm.liveId, work);
    await cardOf('W-one');

    // ── the week is nearly used up: the app pauses the job by itself ─────────
    await w.evaluate(
      (id) => window.switchboard.sessions.submitPrompt(id, '!rate-limit allowed_warning 200000 seven_day 0.93', undefined, true),
      pm.liveId
    );
    await expect(w.locator('[data-pm-paused="week"]')).toContainText('93% of your weekly limit', { timeout: 15_000 });
    expect((await call('start', pm.liveId, { ...work, folder: at('two'), item: '2', name: 'W-two' })).reason).toContain('PAUSED');
    await w.locator('[data-pm-control="resume"]').click();
    await expect(w.locator('[data-pm-paused]')).toHaveCount(0);

    // ── Stop ─────────────────────────────────────────────────────────────────
    await openBoard(w);
    await w.locator('[data-pm-control="stop"]').click();
    await expect(w.locator('[data-pm-said]')).toContainText('1 worker session was asked');
    await expect(w.locator('[data-pm-paused="stop"]')).toBeVisible();
    await expect(w.locator('[data-pm-control]')).toHaveCount(1);
    expect((await call('start', pm.liveId, { ...work, folder: at('two'), item: '2', name: 'W-two' })).reason).toContain('STOPPED');
    // it really went in: the fake AI repeats what it is told
    await w.locator('.rail-row').filter({ hasText: 'W-one' }).locator('[data-rail-title]').click();
    await expect(w.getByText('the user has stopped the work on this project').first()).toBeVisible({ timeout: 25_000 });
  });
});

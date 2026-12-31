// A PM at work in the real app (issue 2143, part A): the spec asks through the
// window's own API and plays the tool calls through the production handlers, as
// `start-session.spec.ts` does. How a project gets its PM is `pm-first.spec.ts`.
//
// What only the real app can show: the channels are really there and allowed;
// a worker session a PM starts really gets the brief and moves its own
// item; the cap holds; and a relaunch reads the role, the job, the settings and
// the edited text back.
import { test, expect } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, pollAsync, workspaceJsonPath } from './fixtures/app';
import { makePm, startJob } from './fixtures/pm-job';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { sessionRow } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
};

interface Answer {
  ok: boolean;
  reason?: string;
  value?: Record<string, unknown>;
}
type Tool = 'addItems' | 'endItem' | 'readJob' | 'setItemStage';

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };

const makeRepo = (name: string): { repo: string; alpha: string } => {
  const base = fs.realpathSync.native(tempProjectFolder());
  const repo = path.join(base, name);
  const alpha = path.join(base, `${name}-wt-alpha`);
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/alpha', alpha);
  return { repo, alpha };
};

test.describe('PM sessions (issue 2143)', () => {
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

  const tool = (name: Tool, from: string, args: Record<string, unknown>): Promise<Answer> =>
    a!.app.evaluate(
      (_e, [t, caller, input]) =>
        (globalThis as unknown as { __switchboardPm: Record<Tool, (c: string, i: Record<string, unknown>) => Answer> })
          .__switchboardPm[t](caller, input),
      [name, from, args] as const
    );

  // What the units cannot see: that main really finds the project and its PM's
  // name for a refusal (issue 2258).
  test('a plain session and a worker session are refused, told who the project’s PM is; a PM from 0.8.167 is not', async () => {
    test.setTimeout(150_000);
    const { repo, alpha } = makeRepo('who-repo');
    const { app, window: w } = (a = await launchApp({ seedFolder: repo, env: ENV }));
    await expect(w.getByText('who-repo').first()).toBeVisible({ timeout: 25_000 });
    const plain = await cardOf('who-repo');
    const ask = { folder: alpha, prompt: 'Do it', name: 'W-who' };

    // ── in no project: there is nobody to name ───────────────────────────────
    const alone = await start(plain.liveId, ask);
    expect(alone.ok).toBe(false);
    expect(alone.reason).toContain("only a PM starts worker sessions, and this session is not a PM. It is in no project");

    // ── its folder's repository becomes a project, which has its PM ──────────
    await app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await w.locator('[data-rail-open-project]').click();
    const dlg = w.getByTestId('open-project-dialog');
    await dlg.locator('[data-open-project-browse]').click();
    await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
    await dlg.locator('[data-open-project-ok]').click();
    await expect(dlg).toBeHidden();
    await expect(w.locator('[data-project-rows] .rail-row[data-pm="true"]')).toHaveCount(1, { timeout: 25_000 });
    const named = await start(plain.liveId, ask);
    expect(named.ok).toBe(false);
    expect(named.reason).toContain('This project\'s PM is "PM: who-repo". Do the work here, or tell the user');
    // ...and what its own menu has for that (issue 2259)
    expect(named.reason).toContain('"Hand to the PM…" in this session\'s menu');
    expect(alone.reason).not.toContain('Hand to the PM');
    // nothing was opened for either
    const titles = async (): Promise<string[]> =>
      ((await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{ title: string }>).map((c) => c.title).sort();
    expect(await titles()).toEqual(['PM: who-repo', 'who-repo']);

    // ── a second PM in the project, as 0.8.167 could have: it starts one still ──
    await makePm(a, plain.cardId);
    const started = await start(plain.liveId, ask);
    expect(started.ok, started.reason).toBe(true);
    const worker = await cardOf('W-who');

    // ── ...and what it started may not start another ─────────────────────────
    const deeper = await start(worker.liveId, { ...ask, name: 'W-deeper' });
    expect(deeper.ok).toBe(false);
    expect(deeper.reason).toContain('this session was started by another one itself. This project\'s PM is "PM: who-repo".');
    expect(await titles()).toEqual(['PM: who-repo', 'W-who', 'who-repo']);
  });

  test('a job runs through a worker session, and a relaunch reads all of it back', async () => {
    test.setTimeout(150_000);
    const { repo, alpha } = makeRepo('pm-repo');

    const first = (a = await launchApp({ seedFolder: repo, env: ENV }));
    const w = first.window;
    await expect(w.getByText('pm-repo').first()).toBeVisible({ timeout: 25_000 });
    const pm = await cardOf('pm-repo');

    // ── the settings and the two files, through the window's own API ─────────
    const set = await w.evaluate(() => window.switchboard.pm.setSettings({ mergePolicy: 'open-pr', atOnce: 7 }));
    expect(set).toMatchObject({ refused: [], settings: { mergePolicy: 'open-pr', atOnce: 7 } });
    const pmDir = path.join(path.dirname(workspaceJsonPath(first.home)), 'pm-sessions');
    const brief = path.join(pmDir, 'worker-brief.md');
    await expect.poll(() => fs.existsSync(brief), { timeout: 10_000 }).toBe(true);
    fs.writeFileSync(brief, '# My own brief\n'); // edited outside the app

    // ── a PM, and a job on its board ─────────────────────────────────────────
    const JOB = `job-${Date.now()}: do tickets 12 and 13`;
    await makePm(first, pm.cardId);
    await startJob(first, pm, { words: JOB, atOnce: 1, typed: true });
    await expect(w.getByText(JOB).first()).toBeVisible({ timeout: 20_000 });
    expect(await tool('addItems', pm.liveId, { items: [{ id: '12', title: 'First' }, { id: '13', title: 'Second' }] })).toMatchObject({ ok: true });

    // ── its worker sessions start, one at a time ─────────────────────────────
    const started = await start(pm.liveId, { folder: alpha, prompt: 'Do the first', name: 'T-12', item: '12' });
    expect(started.ok, started.reason).toBe(true);
    const second = await start(pm.liveId, { folder: alpha, prompt: 'Do the second', name: 'T-13', item: '13' });
    expect(second.ok).toBe(false);
    expect(second.reason).toContain('may have 1 at once');

    const worker = await cardOf('T-12');
    // the edited brief went in with the task: the fake CLI repeats its prompt
    await sessionRow(w, 'T-12').locator('[data-rail-title]').click();
    await expect(w.getByText('My own brief').first()).toBeVisible({ timeout: 25_000 });

    // ── the worker session moves its own item, by a name the job has ─────────
    const wrong = await tool('setItemStage', worker.liveId, { stage: 'Testing' });
    expect(wrong.reason).toContain('Queued, Working, QA, PR, Done');
    expect(await tool('setItemStage', worker.liveId, { stage: 'qa' })).toMatchObject({ value: { id: '12', stage: 'QA' } });
    expect((await tool('addItems', worker.liveId, { items: [{ title: 'x' }] })).reason).toContain('only a PM can use add_items');

    // ── the board as a file, for reading outside the app ─────────────────────
    const jobs = path.join(pmDir, 'jobs');
    await expect
      .poll(() => (fs.existsSync(jobs) ? fs.readdirSync(jobs).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(jobs, f), 'utf8')).join() : ''))
      .toContain('| 12 | First | QA | T-12 |');

    await expectSaved(first.home, (ws) => JSON.stringify(ws).includes('"stage":"QA"'), 'the item at QA');
    await first.close();

    // ── a relaunch ───────────────────────────────────────────────────────────
    a = await launchApp({ home: first.home, env: ENV });
    const w2 = a.window;
    await expect(w2.getByText('pm-repo').first()).toBeVisible({ timeout: 25_000 });
    const back = await w2.evaluate(() => window.switchboard.pm.all());
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ cardId: pm.cardId, atOnce: 1, job: { text: JOB, state: 'running', no: 1 } });
    expect(back[0].job?.items).toMatchObject([
      { id: '12', stage: 'QA', sessions: [{ cardId: worker.cardId, name: 'T-12' }] },
      { id: '13', stage: 'Queued', sessions: [] },
    ]);
    expect(back[0].job?.items[0].history.map((h) => h.stage)).toEqual(['Queued', 'Working', 'QA']);
    expect(await w2.evaluate(() => window.switchboard.pm.getSettings())).toMatchObject({ mergePolicy: 'open-pr', atOnce: 7 });
    const texts = await w2.evaluate(() => window.switchboard.pm.getTexts());
    expect(texts.map((t) => [t.key, t.builtIn])).toEqual([['playbook', true], ['workerBrief', false]]);
    // ...and back to the defaults
    expect(await w2.evaluate(() => window.switchboard.pm.resetSettings())).toMatchObject({ mergePolicy: 'merge-on-green', atOnce: 5 });
    expect(await w2.evaluate(() => window.switchboard.pm.resetText('workerBrief'))).toMatchObject({ saved: true, text: { builtIn: true } });
  });
});

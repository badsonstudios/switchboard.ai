// PM sessions in the real app (issue 2143, part A): the main-process core has
// no buttons yet, so the spec asks through the window's own API and plays the
// tool calls through the production handlers, as `start-session.spec.ts` does.
//
// What only the real app can show: the channels are really there and allowed;
// a worker session a PM session starts really gets the brief and moves its own
// item; the cap holds; and a relaunch reads the role, the job, the settings and
// the edited text back.
import { test, expect } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, pollAsync, workspaceJsonPath } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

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

  test('a job runs through a worker session, and a relaunch reads all of it back', async () => {
    test.setTimeout(150_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'pm-repo');
    const alpha = path.join(base, 'pm-wt-alpha');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/alpha', alpha);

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

    // ── the switch that lets ordinary sessions start others is OFF ───────────
    await w.evaluate(() => window.switchboard.settings.setStartedSessionsOn(false));
    expect((await start(pm.liveId, { folder: alpha, prompt: 'nope' })).ok).toBe(false);

    // ── a job makes the session a PM session ─────────────────────────────────
    const JOB = `job-${Date.now()}: do tickets 12 and 13`;
    const began = await w.evaluate(
      ([cardId, text]) => window.switchboard.pm.startJob(cardId, { text, templateId: 'code', atOnce: 1 }),
      [pm.cardId, JOB] as const
    );
    expect(began).toMatchObject({ ok: true });
    await expect(w.getByText(JOB).first()).toBeVisible({ timeout: 20_000 });
    expect(await tool('addItems', pm.liveId, { items: [{ id: '12', title: 'First' }, { id: '13', title: 'Second' }] })).toMatchObject({ ok: true });

    // ── its worker session starts though the switch is off, one at a time ────
    const started = await start(pm.liveId, { folder: alpha, prompt: 'Do the first', name: 'T-12', item: '12' });
    expect(started.ok, started.reason).toBe(true);
    const second = await start(pm.liveId, { folder: alpha, prompt: 'Do the second', name: 'T-13', item: '13' });
    expect(second.ok).toBe(false);
    expect(second.reason).toContain('may have 1 at once');

    const worker = await cardOf('T-12');
    // the edited brief went in with the task: the fake CLI repeats its prompt
    await w.locator('.rail-row').filter({ hasText: 'T-12' }).locator('[data-rail-title]').click();
    await expect(w.getByText('My own brief').first()).toBeVisible({ timeout: 25_000 });

    // ── the worker session moves its own item, by a name the job has ─────────
    const wrong = await tool('setItemStage', worker.liveId, { stage: 'Testing' });
    expect(wrong.reason).toContain('Queued, Working, QA, PR, Done');
    expect(await tool('setItemStage', worker.liveId, { stage: 'qa' })).toMatchObject({ value: { id: '12', stage: 'QA' } });
    expect((await tool('addItems', worker.liveId, { items: [{ title: 'x' }] })).reason).toContain('not a PM session');

    // ── the role stays while the job runs ────────────────────────────────────
    expect(await w.evaluate((id) => window.switchboard.pm.setRole(id, false), pm.cardId)).toMatchObject({
      ok: false,
      reason: 'job-running',
    });
    const jobs = path.join(pmDir, 'jobs');
    await expect
      .poll(() => (fs.existsSync(jobs) ? fs.readdirSync(jobs).map((f) => fs.readFileSync(path.join(jobs, f), 'utf8')).join() : ''))
      .toContain('| 12 | First | QA | T-12 |');

    await expectSaved(first.home, (ws) => JSON.stringify(ws).includes('"stage":"QA"'), 'the item at QA');
    await first.close();

    // ── a relaunch ───────────────────────────────────────────────────────────
    a = await launchApp({ home: first.home, env: ENV });
    const w2 = a.window;
    await expect(w2.getByText('pm-repo').first()).toBeVisible({ timeout: 25_000 });
    const back = await w2.evaluate(() => window.switchboard.pm.all());
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ cardId: pm.cardId, job: { text: JOB, atOnce: 1, state: 'running' } });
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

  test('a new PM session: main holds the job, and the card that takes it is one', async () => {
    const repo = tempProjectFolder();
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    await cardOf(path.basename(repo));
    const JOB = `new-${Date.now()}: a job for a new session`;
    const made = await w.evaluate(
      ([folder, text]) => window.switchboard.pm.create({ folder, text, templateId: 'simple', title: 'My run' }),
      [repo, JOB] as const
    );
    expect(made).toMatchObject({ ok: true, title: 'My run' });
    // the card itself is part B's; this is the call its card will make
    await w.evaluate(
      ([folder, startId]) =>
        window.switchboard.sessions.create({ cardId: 'pm-new-card', folder, title: 'My run', startId }),
      [repo, made.ok ? made.startId : ''] as const
    );
    await expect
      .poll(async () => (await w.evaluate(() => window.switchboard.pm.all())).find((r) => r.cardId === 'pm-new-card')?.job?.text, {
        timeout: 25_000,
      })
      .toBe(JOB);
  });
});

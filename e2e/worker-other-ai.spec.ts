// A worker session on another AI than Claude (issue 2430), in the real app.
//
// It is started through the test hook of `start_session`, with the AI named as a PM
// names it (issue 2344; more of that is in `worker-ai-choice.spec.ts`). Everything
// after that is real: the brief goes in with the
// conversation, the fake agent calls the app's own tool server as a child process,
// under a private name, and a command it is refused ends its turn as Codex ends one. Every rule is a unit test (`worker-refusals`, `started-modes`,
// `acp-engine`); this shows that they meet.
//
// `SWITCHBOARD_FAKE_PROVIDER=both`: the PM is on the Claude fake, the worker on the
// fake ACP agent. No real turns.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, pollAsync } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob } from './fixtures/pm-job';
import { pmOpener, sessionRow } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};

interface Live {
  cardId: string;
  liveId: string;
}

const REFUSED = 'Set-Content probe.txt hello';
const PRIVATE = /switchboard_[0-9a-f]{16}/;

/** the servers of the fake agent's conversations, by the names it knows them by */
const privateNames = (home: string): string[] => {
  const dir = path.join(home, '.fake-acp');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap((f) => (JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { mcpServers: string[] }).mcpServers);
};

test.describe('a worker session on another AI (issue 2430)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const cards = () => a!.window.evaluate(() => window.switchboard.sessions.cards());
  const cardOf = (title: string): Promise<Live> =>
    pollAsync(async () => {
      const c = (await cards()).find((x) => x.title === title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `no live session for "${title}"`);
  /** everything a session's Feed holds */
  const feed = (s: Live): Promise<string> =>
    a!.window.evaluate(async (id) => JSON.stringify(await window.switchboard.transcripts.blocks(id)), s.liveId);
  const link = async (s: Live) =>
    (await a!.window.evaluate(() => window.switchboard.sessions.startedAll())).find((x) => x.cardId === s.cardId)?.startedBy;

  /** A PM with one item, and the worker `W-1` on it, on the fake ACP agent. */
  const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'both', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };
  const withWorker = async (task: string): Promise<{ w: Page; pm: Live; worker: Live }> => {
    const base = tempProjectFolder();
    const repo = path.join(base, 'other-repo');
    const tree = path.join(base, 'other-wt-1');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/1', tree);
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    await expect(w.getByText('other-repo').first()).toBeVisible({ timeout: 25_000 });
    const pm = await cardOf('other-repo');
    await makePm(a, pm.cardId);
    await startJob(a, pm, { words: 'One ticket', typed: true });
    const started = await a.app.evaluate(
      async (_e, [caller, folder, prompt]) => {
        type Fn = (c: string, i: unknown) => Promise<{ ok: boolean; reason?: string }>;
        const g = globalThis as unknown as { __switchboardStartSession: Fn; __switchboardPm: { addItems: (c: string, i: unknown) => unknown } };
        g.__switchboardPm.addItems(caller, { items: [{ id: '1', title: 'Ticket 1' }] });
        return g.__switchboardStartSession(caller, { folder, prompt, name: 'W-1', item: '1', ai: 'fake-acp' });
      },
      [pm.liveId, tree, task] as const
    );
    expect(started.ok, started.reason).toBe(true);
    return { w, pm, worker: await cardOf('W-1') };
  };

  const toWorker = async (w: Page): Promise<Locator> => {
    await sessionRow(w, 'W-1').locator('[data-rail-title]').click();
    return w.locator('[data-approval-bar]:visible');
  };
  const deny = (w: Page): Promise<void> => w.getByRole('button', { name: 'Deny', exact: true }).click();

  test('is briefed, reports once with the real tool, and nobody is asked or shown the private name', async () => {
    const { w, pm, worker } = await withWorker('!report');
    // the report went through the app's own tool server, and the PM has it
    await expect.poll(() => link(worker).then((l) => l?.reported), { timeout: 40_000 }).toBe('done');
    await expect.poll(() => feed(pm), { timeout: 25_000 }).toContain('FAKE REPORT: all done');
    // approved in advance: no question was there to answer
    expect(await w.evaluate(async () => (await window.switchboard.sessions.pendingPermissions()).length)).toBe(0);

    // the agent knows the server by a private name, and the user is shown "switchboard"
    await expect.poll(() => privateNames(a!.home), { timeout: 15_000 }).toEqual([expect.stringMatching(/^switchboard_[0-9a-f]{16}$/)]);
    const said = await feed(worker);
    expect(said).toContain('report_to_pm');
    expect(said).not.toMatch(PRIVATE);
    // the task alone is its first message
    const bar = await toWorker(w);
    await expect(w.locator('[data-feed-block="user"]:visible').first()).toHaveText(/!report\s*$/);

    // starting a session of its own is no such tool: that one asks, in switchboard's name
    await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!start'), worker.liveId);
    await expect(bar).toBeVisible({ timeout: 30_000 });
    await expect(bar).toContainText('start_session');
    await expect(bar).not.toContainText(PRIVATE);
    // and it knows what it was told, though none of that is in a message
    await deny(w);
    await expect(bar).toHaveCount(0);
    await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!brief'), worker.liveId);
    await expect.poll(() => feed(worker), { timeout: 25_000 }).toContain('While you run on Fake ACP');
  });

  test('a denied command is followed by the app’s message and then by a report; the mode stays within the PM’s', async () => {
    const { w, pm, worker } = await withWorker('!ask');
    const bar = await toWorker(w);
    await expect(bar).toBeVisible({ timeout: 40_000 });

    // the PM is in ask, so that is the most its worker gets, whoever asks for more
    expect(await w.evaluate((id) => window.switchboard.sessions.setAutonomy(id, 'full-auto'), worker.cardId)).toBe('ask');

    await deny(w);
    await expect.poll(() => feed(worker), { timeout: 25_000 }).toContain('the user said no to');
    const said = await feed(worker);
    expect(said).toContain(REFUSED);
    expect(said).toContain('Go on without it, or report');
    await expect.poll(() => link(worker).then((l) => l?.reported), { timeout: 40_000 }).toBe('blocked');
    await expect.poll(() => feed(pm), { timeout: 25_000 }).toContain('FAKE REPORT: the user refused, so I stopped');
    // told once
    expect((await feed(worker)).split('Go on without it, or report').length).toBe(2);
  });

  test('a denied tool does not end the turn: the session goes on by itself and is sent nothing', async () => {
    const { w, worker } = await withWorker('!start');
    const bar = await toWorker(w);
    await expect(bar).toBeVisible({ timeout: 40_000 });
    await deny(w);
    await expect.poll(() => feed(worker), { timeout: 25_000 }).toContain('REFUSED start_session, SO I WENT ON');
    // its next turn is the one it is given, with nothing of the app's before it
    await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, 'and now this'), worker.liveId);
    await expect.poll(() => feed(worker), { timeout: 25_000 }).toContain('ACP reply to: and now this');
    expect(await feed(worker)).not.toContain('Go on without it, or report');
    expect((await link(worker))?.refused).toBeUndefined();
  });

  test('a second no in a row: the PM is told what was refused, and the session is sent nothing more', async () => {
    const { w, pm, worker } = await withWorker('!stubborn !ask');
    const bar = await toWorker(w);
    await expect(bar).toBeVisible({ timeout: 40_000 });
    await deny(w);
    await expect.poll(() => feed(worker), { timeout: 25_000 }).toContain('Go on without it, or report');
    await expect(bar).toBeVisible({ timeout: 25_000 });
    await deny(w);
    await expect.poll(() => feed(pm), { timeout: 25_000 }).toContain('was refused something twice in a row');
    expect(await feed(pm)).toContain(REFUSED);
    await expect(bar).toHaveCount(0);
    expect((await feed(worker)).split('Go on without it, or report').length).toBe(2);
    expect(await link(worker)).toMatchObject({ refused: { n: 2 } });
    expect((await link(worker))?.reported).toBeUndefined();
  });

  test('denied while the work is paused: nothing is sent, over a restart too, until it goes on, and then once', async () => {
    test.setTimeout(180_000);
    const { w, pm, worker } = await withWorker('!ask');
    const bar = await toWorker(w);
    await expect(bar).toBeVisible({ timeout: 40_000 });
    const control = (page: Page, what: 'pause' | 'resume') =>
      page.evaluate(([id, c]) => window.switchboard.pm.control(id, c), [pm.cardId, what] as const);
    expect(await control(w, 'pause')).toMatchObject({ ok: true });
    await deny(w);
    await expect.poll(() => link(worker).then((l) => l?.refused?.owed), { timeout: 15_000 }).toBe('worker');
    expect(await feed(worker)).not.toContain('Go on without it, or report');
    const home = a!.home;
    await expect.poll(() => privateNames(home).length, { timeout: 15_000 }).toBe(1);
    const before = privateNames(home);
    await expectSaved(home, (ws) => JSON.stringify(ws).includes('"owed":"worker"'), 'what is still owed');
    await a!.close();

    a = await launchApp({ home, env: ENV });
    // the worker was on screen at the end, so the PM starts when it is looked at
    await pmOpener(a.window).click();
    await cardOf('other-repo');
    expect((await link(worker))?.refused?.owed).toBe('worker');
    expect(await control(a.window, 'resume')).toMatchObject({ ok: true });
    await expect.poll(() => link(worker).then((l) => l?.reported), { timeout: 90_000 }).toBe('blocked');
    const now = await cardOf('W-1');
    expect((await feed(now)).split('Go on without it, or report').length).toBe(2);
    // the same conversation, and our server has another name in it since the restart
    await expect.poll(() => privateNames(home), { timeout: 15_000 }).not.toEqual(before);
    const after = privateNames(home);
    expect([before.length, after.length]).toEqual([1, 1]);
    expect(after[0]).toMatch(PRIVATE);
    expect(after).not.toEqual(before);
    expect(await feed(now)).not.toMatch(PRIVATE);
  });

  test('a second no while the work is paused: the PM hears of it when the work goes on, and once', async () => {
    test.setTimeout(120_000);
    const { w, pm, worker } = await withWorker('!stubborn !ask');
    const bar = await toWorker(w);
    await expect(bar).toBeVisible({ timeout: 40_000 });
    await deny(w);
    await expect.poll(() => feed(worker), { timeout: 25_000 }).toContain('Go on without it, or report');
    await expect(bar).toBeVisible({ timeout: 25_000 });
    const control = (what: 'pause' | 'resume') =>
      w.evaluate(([id, c]) => window.switchboard.pm.control(id, c), [pm.cardId, what] as const);
    expect(await control('pause')).toMatchObject({ ok: true });
    await deny(w);
    await expect.poll(() => link(worker).then((l) => l?.refused?.owed), { timeout: 15_000 }).toBe('pm');
    // longer than the app takes between two looks at what it owes
    await w.waitForTimeout(17_000);
    expect(await feed(pm)).not.toContain('was refused something twice in a row');
    expect(await control('resume')).toMatchObject({ ok: true });
    await expect.poll(() => feed(pm), { timeout: 40_000 }).toContain('was refused something twice in a row');
    await expect.poll(() => link(worker).then((l) => l?.refused?.owed), { timeout: 15_000 }).toBeUndefined();
    // messages that went in: the fake AI repeats each in its reply
    const told = (JSON.parse(await feed(pm)) as { kind: string; text?: string }[]).filter(
      (b) => b.kind === 'user' && b.text?.includes('was refused something twice in a row')
    );
    expect(told).toHaveLength(1);
  });
});

// A PM's worker sessions on an AI that somebody chose (issue 2344), in the real app:
// a job with one item on each AI and each reviewed on the other, the AI in Settings,
// a worker session its user moves, and an AI that nobody can hold to a mode.
//
// Every refusal is a unit test (`worker-ais`, `started-sessions`); what a session on
// another AI does after a no is `worker-other-ai.spec.ts`.
//
// `SWITCHBOARD_FAKE_PROVIDER=both`: "Claude Code" is the Claude fake, and the other AI
// the fake ACP agent, which calls the app's own tool server by itself. The Claude fake
// calls no tools, so its reports go in through the same handler. No real turns.
import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, openSettingsTab, pollAsync } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob, writeReport } from './fixtures/pm-job';
import { pmOpener, sessionRow } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};

interface Live {
  cardId: string;
  liveId: string;
}
interface Answer {
  ok: boolean;
  reason?: string;
  value?: Record<string, unknown>;
}

test.describe('worker sessions on an AI that was chosen (issue 2344)', () => {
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
  const feed = (s: Live): Promise<string> =>
    a!.window.evaluate(async (id) => JSON.stringify(await window.switchboard.transcripts.blocks(id)), s.liveId);
  const reported = (s: Live) =>
    a!.window.evaluate(async (id) => (await window.switchboard.sessions.startedAll()).find((x) => x.cardId === id)?.startedBy?.reported, s.cardId);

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

  const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'both', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };
  const again = async (): Promise<void> => {
    const home = a!.home;
    await a!.close();
    a = await launchApp({ home, env: ENV });
  };

  /** The PM's session after a restart, when its card has been opened. */
  const pmAgain = async (cardId: string): Promise<Live> => {
    await pmOpener(a!.window).click({ timeout: 25_000 });
    return pollAsync(async () => {
      const c = (await a!.window.evaluate(() => window.switchboard.sessions.cards())).find((x) => x.cardId === cardId);
      return c?.liveId ? { cardId, liveId: c.liveId } : null;
    }, 'the PM did not start again');
  };

  /** A PM with a job of two items, and a worktree for each. A mode that is given is the PM's. */
  const withJob = async (mode?: 'full-auto'): Promise<{ w: Page; pm: Live; at: (n: string) => string }> => {
    const base = tempProjectFolder();
    const repo = path.join(base, 'choice-repo');
    const at = (n: string): string => path.join(base, `choice-wt-${n}`);
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    for (const n of ['1', '2']) git(repo, 'worktree', 'add', '-q', '-b', `feat/${n}`, at(n));
    a = await launchApp({ seedFolder: repo, env: ENV });
    await expect(a.window.getByText('choice-repo').first()).toBeVisible({ timeout: 25_000 });
    let pm = await cardOf('choice-repo');
    await makePm(a, pm.cardId);
    if (mode) {
      // Claude takes another mode when it starts; and a conversation is what comes back
      await a.window.evaluate((id) => window.switchboard.sessions.submitPrompt(id, 'Good morning'), pm.liveId);
      await expect.poll(() => feed(pm), { timeout: 25_000 }).toContain('FAKE');
      await a.window.evaluate(([id, m]) => window.switchboard.sessions.setAutonomy(id, m), [pm.cardId, mode] as const);
      await again();
      pm = await pmAgain(pm.cardId);
    }
    const w = a.window;
    await startJob(a, pm, { words: 'Two tickets', typed: true });
    await must('addItems', pm.liveId, { items: [{ id: '1', title: 'First' }, { id: '2', title: 'Second' }] });
    return { w, pm, at };
  };
  const board = async (w: Page): Promise<void> => {
    await pmOpener(w).click();
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(w.locator('[data-pm-board]')).toBeVisible();
  };
  const read = async (pm: Live): Promise<string> => String((await must('readJob', pm.liveId, {})).text);

  test('a job with an item on each AI, each reviewed on the other, runs to its end', async () => {
    test.setTimeout(150_000);
    const { w, pm, at } = await withJob();
    const claude = await must('start', pm.liveId, { folder: at('1'), prompt: 'Do the first', name: 'W-1', item: '1' });
    expect(claude).not.toHaveProperty('ai');
    const other = await must('start', pm.liveId, { folder: at('2'), prompt: '!report', name: 'W-2', item: '2', ai: 'fake acp' });
    expect(other).toMatchObject({ ai: 'Fake ACP', asksFirst: true });

    const w1 = await cardOf('W-1');
    const w2 = await cardOf('W-2');
    // the other AI reports through the app's own tool server
    await expect.poll(() => reported(w2), { timeout: 40_000 }).toBe('done');
    await must('report', w1.liveId, { outcome: 'done', summary: 'did it' });

    // the board, the row and the PM's own reading say which AI is at work
    await board(w);
    const onAi = (item: string) => w.locator(`[data-pm-row="${item}"] [data-pm-ai]`);
    await expect(onAi('1')).toHaveAttribute('data-pm-ai', 'claude-code');
    await expect(onAi('2')).toHaveAttribute('aria-label', 'On Fake ACP');
    await expect(sessionRow(w, 'W-2').locator('[data-ai-badge]')).toHaveAttribute('data-ai-name', 'Fake ACP');
    expect(await read(pm)).toMatch(/W-2.*on Fake ACP/);

    // each is checked on the other one
    await must('start', pm.liveId, { folder: at('1'), prompt: '!report', name: 'R-1', item: '1', purpose: 'review', ai: 'Fake ACP' });
    await must('start', pm.liveId, { folder: at('2'), prompt: 'Check it', name: 'R-2', item: '2', purpose: 'review', ai: 'Claude Code' });
    const r1 = await cardOf('R-1');
    const r2 = await cardOf('R-2');
    await expect.poll(() => reported(r1), { timeout: 40_000 }).toBe('done');
    await must('report', r2.liveId, { outcome: 'done', summary: 'fine' });
    await expect(onAi('1')).toHaveAttribute('data-pm-ai', 'fake-acp');
    await expect(onAi('2')).toHaveAttribute('data-pm-ai', 'claude-code');
    await expect.poll(() => feed(pm), { timeout: 25_000 }).toContain('FAKE REPORT: all done');

    for (const id of ['1', '2']) await must('endItem', pm.liveId, { item: id, ending: 'done' });
    await writeReport(a!, pm);
  });

  test('refused: an AI that is not here, and a slash command on one that has none', async () => {
    const { w, pm, at } = await withJob();
    const start = (more: Record<string, unknown>): Promise<Answer> =>
      call('start', pm.liveId, { folder: at('1'), prompt: 'Do it', name: 'W-1', item: '1', ...more });
    const gone = await start({ ai: 'Codex' });
    expect(gone).toMatchObject({ ok: false });
    expect(gone.reason).toContain('Codex');
    expect(gone.reason).toContain('The AIs that can be used now: Claude Code, Fake ACP.');
    const slash = await start({ ai: 'Fake ACP', prompt: '/start-ticket 1' });
    expect(slash.reason).toContain('The command /start-ticket only works on Claude Code.');
    const model = await start({ ai: 'Fake ACP', model: 'opus' });
    expect(model.reason).toContain('fake-large');
    // and nothing was started in place of any of them
    expect(await w.evaluate(async () => (await window.switchboard.sessions.cards()).length)).toBe(1);
  });

  test('the AI and model in Settings are the worker default, and the start names that AI', async () => {
    const { w, pm, at } = await withJob();
    const d = await openSettingsTab(w, 'pm');
    const field = (name: string) => d.locator(`[data-settings-field="${name}"]`);
    await expect(field('worker.ai')).toHaveValue('claude-code');
    await expect(d.locator('[data-pm-ai-note]').first()).toContainText('Fake ACP asks you before each commit, each push');
    await field('worker.ai').selectOption({ label: 'Fake ACP' });
    await expect(field('worker.model').locator('option')).toHaveText(["Fake ACP's own default", 'fake-large', 'fake-small'], { timeout: 15_000 });
    await field('worker.model').selectOption('fake-small');
    await field('worker.effort').selectOption('low');
    const body = d.locator('[data-settings-body]');
    expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await w.keyboard.press('Escape');

    // not named: the user would not see in the question which AI it is for
    const silent = await call('start', pm.liveId, { folder: at('1'), prompt: '!state', name: 'W-1', item: '1' });
    expect(silent.ok).toBe(false);
    expect(silent.reason).toContain('with "ai" set to "Fake ACP"');
    await must('start', pm.liveId, { folder: at('1'), prompt: '!state', name: 'W-1', item: '1', ai: 'Fake ACP' });
    // the light option was not chosen for it, and is Claude's
    await must('start', pm.liveId, { folder: at('2'), prompt: 'An easy one', name: 'W-2', item: '2', ai: 'Claude Code', model: 'sonnet', effort: 'medium' });
    await expect.poll(async () => feed(await cardOf('W-1')), { timeout: 40_000 }).toContain('STATE: model=fake-small effort=low mode=read-only');
    await expect(sessionRow(w, 'W-2').locator('[data-ai-badge]')).toHaveAttribute('data-ai-badge', 'claude-code');
  });

  test('a worker its user moves is told the same; its mode chip says why it went back; an AI without limits says so', async () => {
    test.setTimeout(120_000);
    const { w, pm, at } = await withJob();
    await must('start', pm.liveId, { folder: at('1'), prompt: 'Do the first', name: 'W-1', item: '1' });
    await expect.poll(async () => feed(await cardOf('W-1')), { timeout: 25_000 }).toContain('Do the first');
    await sessionRow(w, 'W-1').locator('[data-rail-title]').click();
    const move = async (key: string): Promise<void> => {
      await w.locator('[data-testid="composer-ai"]:visible').click();
      await w.locator(`[data-ai-row="${key}"]:visible`).click();
    };
    const notice = w.locator('[data-card-notice="worker"]:visible');

    await move('fake-acp');
    await expect(w.locator('[data-ai-switch-divider][data-to="fake-acp"]:visible')).toBeVisible({ timeout: 30_000 });
    const moved = await cardOf('W-1');
    await expect(notice).toHaveCount(0);
    await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!brief'), moved.liveId);
    await expect.poll(() => feed(moved), { timeout: 25_000 }).toContain('While you run on Fake ACP');
    // the PM is in ask, and so is this one, whatever its chip is set to
    await w.locator('[data-testid="composer-autonomy"]:visible').click();
    await w.locator('[data-autonomy-row="full-auto"]').click();
    await expect(notice).toContainText('never gets more than its PM has now', { timeout: 15_000 });
    await expect(w.locator('[data-testid="composer-autonomy"]:visible')).toContainText('ask');

    // one the user added by hand: nobody knows what its modes let through
    const added = await w.evaluate(() =>
      window.switchboard.ais.custom.add({ name: 'My own', command: 'node', args: ['-e', '0'] })
    );
    expect(added.ok).toBe(true);
    const refused = await call('start', pm.liveId, { folder: at('2'), prompt: 'Do it', name: 'W-2', item: '2', ai: 'My own' });
    expect(refused.reason).toContain('Switchboard cannot limit what My own does without asking, so only a PM in full-auto can start it');
    await move('custom:my-own');
    await expect(notice).toContainText('its limit no longer holds: Switchboard cannot limit what My own does without asking', { timeout: 15_000 });
    await notice.locator('[data-notice-got-it]').click();
    await expect(notice).toHaveCount(0);
  });

  test('a worker nobody can limit is held while its PM is not in full-auto; one whose AI is gone says so; both after a restart too', async () => {
    test.setTimeout(180_000);
    const { w, pm, at } = await withJob('full-auto');
    const agent = path.join(__dirname, '..', 'out', 'main', 'fake-acp-cli.js');
    for (const name of ['My own', 'My other']) {
      const added = await w.evaluate((d) => window.switchboard.ais.custom.add(d), { name, command: 'node', args: [agent] });
      expect(added, JSON.stringify(added)).toMatchObject({ ok: true });
    }

    await must('start', pm.liveId, { folder: at('1'), prompt: 'the first', name: 'W-1', item: '1', ai: 'My own' });
    await must('start', pm.liveId, { folder: at('2'), prompt: 'the second', name: 'W-2', item: '2', ai: 'My other' });
    const [w1, w2] = [await cardOf('W-1'), await cardOf('W-2')];
    for (const s of [w1, w2]) await expect.poll(() => feed(s), { timeout: 40_000 }).toContain('ACP reply to: the ');
    const send = (text: string): Promise<{ ok: boolean; reason?: string }> =>
      a!.app.evaluate(
        (_e, [from, to, words]) =>
          (globalThis as unknown as { __switchboardSendToSession: (...x: string[]) => Promise<{ ok: boolean; reason?: string }> })
            .__switchboardSendToSession(from, to, words),
        [pm.liveId, w1.liveId, text] as const
      );
    expect(await send('one more thing')).toMatchObject({ ok: true });
    await expect.poll(() => feed(w1), { timeout: 25_000 }).toContain('one more thing');

    // the PM is made stricter: the session runs on, and only its user writes to it.
    // (A plan the user approves puts a running Claude in ask; the choice on its card
    // counts from the next start.)
    await w.evaluate((id) => window.switchboard.sessions.setAutonomy(id, 'ask'), pm.cardId);
    await pmOpener(w).click();
    await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!permplan go on'), pm.liveId);
    await w.getByRole('button', { name: 'Allow', exact: true }).click({ timeout: 25_000 });
    await expect.poll(() => feed(pm), { timeout: 25_000 }).toContain('left plan mode');
    const refused = await send('and this');
    expect(refused).toMatchObject({ ok: false });
    expect(refused.reason).toContain('runs on My own, and switchboard cannot limit what that AI does without asking');
    await sessionRow(w, 'W-1').locator('[data-rail-title]').click();
    await expect(w.locator('[data-card-notice="held"]:visible')).toContainText('Only you can write to this session now');
    await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, 'from me'), w1.liveId);
    await expect.poll(() => feed(w1), { timeout: 25_000 }).toContain('ACP reply to: from me');
    expect(await feed(w1)).not.toContain('and this');
    const toldOf = async (s: Live): Promise<number> => (await feed(s)).split('sessions you started there are held').length - 1;
    await expect.poll(() => toldOf(pm), { timeout: 25_000 }).toBeGreaterThan(0);
    const told = await toldOf(pm);

    // Stop cannot ask them to save their work, and says so instead of counting them
    const stop = (what: 'stop' | 'resume') => w.evaluate(([id, x]) => window.switchboard.pm.control(id, x), [pm.cardId, what] as const);
    expect(await stop('stop')).toEqual({ ok: true, asked: 0, held: ['W-1', 'W-2'] });
    await expect.poll(() => feed(pm), { timeout: 25_000 }).toContain('were NOT asked');
    expect(await stop('resume')).toMatchObject({ ok: true });

    // a restart, and one of the two AIs is no longer in Settings
    expect(await w.evaluate(() => window.switchboard.ais.custom.remove('custom:my-other'))).toBe(true);
    await again();
    const w3 = a!.window;
    const overlay = w3.locator('[data-testid="card-overlay"]:visible');
    const live = async (title: string): Promise<string | undefined> =>
      (await w3.evaluate(() => window.switchboard.sessions.cards())).find((c) => c.title === title)?.liveId ?? undefined;
    for (const [row, words] of [
      ['W-1', 'goes on only while its PM is in full-auto'],
      ['W-2', 'started this session on My other, which is no longer set up here'],
    ] as const) {
      await expect(sessionRow(w3, row)).toBeVisible({ timeout: 25_000 });
      await sessionRow(w3, row).locator('[data-rail-title]').click();
      await expect(overlay).toContainText(words, { timeout: 25_000 });
      expect(await live(row)).toBeUndefined();
      // the way out: another AI, and there it has no more than its PM
      await overlay.locator('[data-testid="card-other-ai"]').click();
      await w3.locator('[data-ai-row="claude-code"]:visible').click();
      await expect.poll(() => live(row), { timeout: 30_000 }).toBeTruthy();
      await expect(overlay).toHaveCount(0);
      await expect(w3.locator('[data-testid="composer-ai"]:visible')).toHaveAttribute('data-provider', 'claude-code');
      await expect(w3.locator('[data-testid="composer-autonomy"]:visible')).toContainText('ask');
    }
    // and the PM has not been told of it again
    const pm3 = await pmAgain(pm.cardId);
    expect(await toldOf(pm3)).toBeLessThanOrEqual(told);

    // moved back there, and its PM removed: no mode of the PM's can help it any more, and its card stops saying so
    await sessionRow(w3, 'W-1').locator('[data-rail-title]').click();
    await w3.locator('[data-testid="composer-ai"]:visible').click();
    await w3.locator('[data-ai-row="custom:my-own"]:visible').click();
    const line = w3.locator('[data-card-notice="held"]:visible');
    await expect(line).toContainText('A PM on Claude takes a new mode only when it starts, so quit Switchboard and open it again after that', { timeout: 30_000 });
    for (const id of ['1', '2']) await must('endItem', pm3.liveId, { item: id, ending: 'cancelled', reason: 'not wanted' });
    await writeReport(a!, pm3);
    // (this one is no project's PM: closing it is the plain question, and it is gone)
    w3.once('dialog', (d) => void d.accept());
    const pmRow = w3.locator(`nav .rail-row:has([data-rail-open="${pm.cardId}"])`);
    await pmRow.locator('[data-rail-title]').hover();
    await pmRow.locator('[data-row-actions] .rail-x').click();
    await expect(line).toContainText('the PM that started it is gone', { timeout: 15_000 });
    await expect(line).not.toContainText('set the PM to full-auto');
  });
});

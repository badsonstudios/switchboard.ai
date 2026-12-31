// A PM on another AI than Claude (issue 2345), in the real app.
//
// The PM is the fake ACP agent, which is not Claude in any way the app can see: its
// brief goes in with the conversation, and it calls the PM's tools as Codex does, on
// the app's own tool server (`!use <tool> <arguments>`). So here, unlike in the other
// specs about a PM, nothing is played through a test hook: a job, a worker session, a
// report, a merge and its question all come from the PM itself.
//
// What each rule comes to is a unit test (`pm-ai`, `pm-ais`, `job-resume`, `ipc`,
// `PmAiPick`, `AiSwitchChip`); this shows that they meet. No real turns.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, type LaunchedApp, pollAsync, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';
import { teardown } from './fixtures/stream-session';
import { focused, openByName, openPm, openProject, row } from './fixtures/two-projects';
import { currentJobs } from '../src/shared/pm';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'both' };
const CLAUDE = 'claude-code';
const OTHER = 'fake-acp';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
const commit = (cwd: string, name: string): void => {
  fs.writeFileSync(path.join(cwd, `${name}.txt`), `${name}\n`);
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', name);
};

/** a repository with no remote, so what is finished is merged on this computer */
function shop(): string {
  const repo = path.join(fs.realpathSync.native(tempProjectFolder()), 'shop');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'user.email', 't@t');
  commit(repo, 'main');
  return repo;
}

interface Live {
  cardId: string;
  liveId: string;
}

test.describe('a PM on another AI (issue 2345)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const cards = () => a!.window.evaluate(() => window.switchboard.sessions.cards());
  const live = (title: string): Promise<Live> =>
    pollAsync(async () => {
      const c = (await cards()).find((x) => x.title === title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `no live session for "${title}"`);
  /** everything a session's Feed holds */
  const feed = (s: Live): Promise<string> =>
    a!.window.evaluate(async (id) => JSON.stringify(await window.switchboard.transcripts.blocks(id)), s.liveId);
  /** the messages it was given, whoever sent them */
  const given = async (s: Live): Promise<string[]> =>
    (JSON.parse(await feed(s)) as { kind: string; text?: string }[]).filter((b) => b.kind === 'user').map((b) => b.text ?? '');
  const board = () => a!.window.evaluate(() => window.switchboard.pm.all());
  const jobs = async (pm: { cardId: string }) => currentJobs((await board()).find((r) => r.cardId === pm.cardId));
  const send = (s: Live, text: string): Promise<unknown> =>
    a!.window.evaluate(([id, t]) => window.switchboard.sessions.submitPrompt(id, t), [s.liveId, text] as const);
  const control = (pm: { cardId: string }, what: 'pause' | 'resume') =>
    a!.window.evaluate(([id, c]) => window.switchboard.pm.control(id, c), [pm.cardId, what] as const);

  const first = (w: Page): Locator => w.locator('[data-pm-first]:visible');
  const chip = (w: Page): Locator => w.locator('[data-testid="composer-ai"]:visible');
  const menu = (w: Page): Locator => w.locator('[data-testid="ai-switch-menu"]');
  const bar = (w: Page): Locator => w.locator('[data-approval-bar]:visible');
  const allow = (w: Page): Promise<void> => w.getByRole('button', { name: 'Allow', exact: true }).click();

  /** The PM calls a tool of its own, for real; what its turn says of it. */
  let calls = 0;
  const use = async (pm: Live, tool: string, args: Record<string, unknown>, asks = false): Promise<void> => {
    const n = ((await feed(pm)).match(/CALLED \w+|TOOL FAILED/g) ?? []).length;
    await send(pm, `call ${++calls}\n!use ${tool} ${JSON.stringify(args)}`);
    if (asks) {
      await expect(bar(a!.window)).toContainText(tool, { timeout: 30_000 });
      await allow(a!.window);
    }
    await expect
      .poll(async () => ((await feed(pm)).match(/CALLED \w+|TOOL FAILED/g) ?? []).length, { timeout: 40_000, message: `${tool} did not answer` })
      .toBeGreaterThan(n);
  };

  const pmOn = async (repo: string, ai: string, words: string): Promise<Live> => {
    const w = a!.window;
    await expect(w.locator('nav .rail-row')).toHaveCount(1, { timeout: 25_000 });
    await openProject(a!, repo);
    await openPm(w, 'shop');
    await expect(first(w)).toBeVisible({ timeout: 15_000 });
    const pick = first(w).locator('[data-pm-first-ai]');
    await expect(pick).toHaveValue(CLAUDE, { timeout: 15_000 });
    if (ai !== CLAUDE) await pick.selectOption(ai);
    await expect(pick).toHaveValue(ai);
    await expect(pick).toBeEnabled();
    await first(w).locator('textarea').fill(words);
    await first(w).locator('[data-pm-first-send]').click();
    const pm = await live('PM: shop');
    await expect(chip(w)).toHaveAttribute('data-provider', ai, { timeout: 25_000 });
    return pm;
  };

  /** Moves the PM with the chip on its card. */
  const move = async (w: Page, to: string, stop = false): Promise<Live> => {
    // in the middle of a turn the menu asks first, and nobody here would answer
    const status = async () => (await cards()).find((c) => c.title === 'PM: shop')?.status;
    if (!stop) await expect.poll(status, { timeout: 25_000 }).not.toBe('working');
    await chip(w).click();
    await menu(w).locator(`[data-ai-row="${to}"]`).click();
    if (stop) {
      const ok = w.locator('[data-ai-switch-confirm-ok]');
      await expect(ok).toBeEnabled({ timeout: 15_000 });
      await ok.click();
    }
    await expect(chip(w)).toHaveAttribute('data-provider', to, { timeout: 25_000 });
    return live('PM: shop');
  };

  test('is picked before the first message, runs a job from the message to the merge, and goes on after a restart', async () => {
    test.setTimeout(240_000);
    const repo = shop();
    a = await launchApp({ seedFolder: tempProjectFolder(), env: ENV });
    const pm = await pmOn(repo, OTHER, '!brief');

    // it is told it is this project's PM, and none of that is in a message
    await expect.poll(() => feed(pm), { timeout: 25_000 }).toContain('BRIEF: ');
    expect(await feed(pm)).toContain('start_job');
    expect(await given(pm)).toEqual(['!brief']);

    // ── a message becomes a job, with an item and a worker session on it ──────
    await use(pm, 'start_job', { words: 'Add a price list' });
    await use(pm, 'add_items', { items: [{ id: '#1', title: 'The price list' }] });
    expect(await jobs(pm)).toMatchObject([{ items: [{ id: '#1' }] }]);
    // the tools a PM keeps its board with ask nothing; starting a session does
    await use(pm, 'start_session', { branch: 'feat/prices', prompt: '!report', name: 'W-1', item: '#1', ai: OTHER }, true);
    const worker = await live('W-1');
    await expect.poll(() => given(pm).then((g) => g.join('\n')), { timeout: 40_000 }).toContain('FAKE REPORT: all done');

    // ── its work is merged here, by the app, when the user says so ────────────
    const tree = (await cards()).find((c) => c.cardId === worker.cardId)!.folder;
    commit(tree, 'prices');
    await use(pm, 'merge_item', { item: '#1' }, true);
    expect(git(repo, 'log', '--format=%s', '-1')).toBe("Merge branch 'feat/prices'");
    expect(fs.existsSync(path.join(repo, 'prices.txt'))).toBe(true);
    await expectSaved(a.home, (ws) => JSON.stringify(ws).includes('The price list'), 'the board');
    const home = a.home;
    await a.close();

    // ── the app opens again: the same conversation, on the same AI ────────────
    a = await launchApp({ home, env: ENV });
    await openPm(a.window, 'shop');
    const again = await live('PM: shop');
    await expect(chip(a.window)).toHaveAttribute('data-provider', OTHER, { timeout: 25_000 });
    await use(again, 'end_item', { item: '#1', ending: 'done' }, true);
    // the last item, so the job is over with it and the turn it ended in is its report
    await expect.poll(async () => (await board()).find((r) => r.cardId === again.cardId)?.past.map((j) => j.text), { timeout: 25_000 }).toEqual(['Add a price list']);
    expect(await feed(again)).toContain('FAKE REPORT: all done');
  });

  test('one added by hand: a mode picked on its card counts at once, both ways; and Claude’s week holds up only work on Claude', async () => {
    test.setTimeout(240_000);
    const repo = shop();
    a = await launchApp({ seedFolder: tempProjectFolder(), env: ENV });
    const w = a.window;
    const agent = path.join(__dirname, '..', 'out', 'main', 'fake-acp-cli.js');
    const added = await w.evaluate((d) => window.switchboard.ais.custom.add(d), { name: 'My own', command: 'node', args: [agent] });
    expect(added, JSON.stringify(added)).toMatchObject({ ok: true });
    const pm = await pmOn(repo, 'custom:my-own', 'Add a price list');
    const mode = w.locator('[data-testid="composer-autonomy"]:visible');
    const pick = async (to: string): Promise<void> => {
      await mode.click();
      await w.locator(`[data-autonomy-row="${to}"]:visible`).click();
      await expect(mode).toContainText(to);
      await expect(mode).not.toContainText('next start');
    };
    // nobody has approved our tools there, so also the ones that only keep the board ask
    await use(pm, 'start_job', { words: 'Add a price list' }, true);
    await use(pm, 'add_items', { items: [{ id: '#1', title: 'The price list' }, { id: '#2', title: 'The footer' }] }, true);

    // ── stricter: nothing starts; looser: it does; stricter again: what runs is held ──
    const start = (item: string, name: string, ai: string): Promise<void> =>
      use(pm, 'start_session', { branch: `feat/${name}`, prompt: 'do it', name, item, ai }, true);
    await pick('ask');
    await start('#1', 'W-0', 'My own');
    await expect.poll(() => feed(pm)).toContain('so only a PM in full-auto can start it');
    await pick('full-auto');
    await start('#1', 'W-1', 'My own');
    const worker = await live('W-1');
    const held = async (): Promise<boolean> => (await feed(pm)).includes('sessions you started there are held');
    expect(await held()).toBe(false);
    await pick('ask');
    await expect.poll(held, { timeout: 25_000 }).toBe(true);
    await pick('full-auto');

    // ── Claude's week: a session of the user's own says it is nearly used up ──
    const claude = (await cards()).find((c) => c.cardId !== pm.cardId && c.cardId !== worker.cardId && c.liveId)!;
    await send({ cardId: claude.cardId, liveId: claude.liveId! }, '!rate-limit allowed_warning 200000 seven_day 0.93');
    await expect.poll(() => feed({ cardId: claude.cardId, liveId: claude.liveId! }), { timeout: 25_000 }).toContain('!rate-limit');
    await start('#2', 'W-2', 'Claude');
    await expect.poll(() => feed(pm), { timeout: 25_000 }).toContain('no new work goes to Claude Code now: 93% of the user');
    expect((await jobs(pm)).map((j) => j.state)).toEqual(['running']);
    expect((await cards()).filter((c) => c.title.startsWith('W-')).map((c) => c.title)).toEqual(['W-1']);
  });

  // The card of a worker session keeps the mode it was started with on its screen, so one
  // that was looked at before has to hear of the one the app puts on it.
  const mode = (on: Page): Locator => on.locator('[data-testid="composer-autonomy"]:visible');
  /** Claude takes a stricter mode at its next start only, and the card says both */
  const saysBoth = async (on: Page): Promise<void> => {
    await expect(mode(on)).toContainText('full-auto now', { timeout: 15_000 });
    await expect(mode(on)).toContainText('plan at next start');
  };
  /** Two worker sessions in full-auto whose cards have been looked at; gives back what puts their PM in plan. */
  const lookedAt = async (): Promise<() => Promise<void>> => {
    a = await launchApp({ seedFolder: tempProjectFolder(), env: ENV });
    const w = a.window;
    const pm = await pmOn(shop(), OTHER, 'Add a price list');
    const pick = async (to: string): Promise<void> => {
      await mode(w).click();
      await w.locator(`[data-autonomy-row="${to}"]:visible`).click();
      await expect(mode(w)).toContainText(to);
      await expect(mode(w)).not.toContainText('next start');
    };
    await use(pm, 'start_job', { words: 'Add a price list' });
    await use(pm, 'add_items', { items: [{ id: '#1', title: 'The price list' }, { id: '#2', title: 'The footer' }] });
    await pick('full-auto');
    for (const [item, name, ai] of [['#2', 'W-2', OTHER], ['#1', 'W-1', 'Claude']]) {
      await use(pm, 'start_session', { branch: `feat/${name}`, prompt: 'the work', name, item, ai });
      await live(name);
      await openByName(w, name);
      await expect(chip(w)).toHaveAttribute('data-provider', ai === OTHER ? OTHER : CLAUDE, { timeout: 25_000 });
      await expect(mode(w)).toContainText('full-auto', { timeout: 25_000 });
    }
    return async () => {
      await openPm(w, 'shop');
      await expect(focused(w)).toContainText('PM: shop');
      await pick('plan');
    };
  };

  test('its mode made stricter: the card of a worker session that was looked at before says so', async () => {
    test.setTimeout(240_000);
    const stricter = await lookedAt();
    const w = a!.window;
    await stricter();
    await openByName(w, 'W-1');
    await saysBoth(w);
    // the other AI has it at once
    await openByName(w, 'W-2');
    await expect(chip(w)).toHaveAttribute('data-provider', OTHER);
    await expect(mode(w)).not.toContainText('full-auto', { timeout: 15_000 });
    await expect(mode(w)).toContainText('plan');
  });

  test('...and so does one that is in a window of its own', async () => {
    skipPopoutOnLinux();
    test.setTimeout(240_000);
    const stricter = await lookedAt();
    await a!.window.locator('[title="Pop out into its own window"]:visible').click();
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(2);
    const popout = a!.app.windows().find((p) => p !== a!.window)!;
    await expect(mode(popout)).toContainText('full-auto', { timeout: 15_000 });
    await stricter();
    await saysBoth(popout);
  });

  test('moved in the middle of a job: the board and what came in meanwhile reach the new AI, there and back', async () => {
    test.setTimeout(240_000);
    const repo = shop();
    a = await launchApp({ seedFolder: tempProjectFolder(), env: { ...ENV, SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' } });
    const w = a.window;
    const pm = await pmOn(repo, OTHER, 'Add a price list');
    await use(pm, 'start_job', { words: 'Add a price list' });
    await use(pm, 'add_items', { items: [{ id: '#1', title: 'The price list' }, { id: '#2', title: 'The footer' }] });
    await use(pm, 'start_session', { branch: 'feat/prices', prompt: 'the work', name: 'W-1', item: '#1', ai: OTHER }, true);
    const worker = await live('W-1');
    await expect.poll(() => feed(worker), { timeout: 40_000 }).toContain('ACP reply to: the work');

    // ── moved while its turn runs, and a report comes in while it is on its way ──
    await send(pm, '!cancel-slow');
    await expect.poll(() => feed(pm), { timeout: 25_000 }).toContain('tick 3');
    const report = (summary: string): Promise<unknown> =>
      a!.app.evaluate(
        (_e, [id, words]) =>
          (globalThis as unknown as { __switchboardWorkerReport: (c: string, o: string, s: string) => unknown }).__switchboardWorkerReport(id, 'done', words),
        [worker.liveId, summary] as const
      );
    const moving = move(w, CLAUDE, true);
    await w.locator('[data-ai-switch-confirm-ok]').waitFor({ state: 'hidden' });
    await report('the price list is in');
    const onClaude = await moving;
    expect(onClaude.cardId).toBe(pm.cardId);
    const told = (s: Live): Promise<string> => given(s).then((g) => g.join('\n'));
    await expect.poll(() => told(onClaude), { timeout: 40_000 }).toContain('the price list is in');
    expect(await told(onClaude)).toContain('the user has moved you from Fake ACP to');
    expect(await told(onClaude)).toContain('The footer');
    // the report once, the board once
    expect((await told(onClaude)).split('the user has moved you from').length).toBe(2);
    // it is the PM as before: the same board, its worker session still its own
    expect(await jobs(pm)).toMatchObject([{ state: 'running', items: [{ id: '#1' }, { id: '#2' }] }]);
    expect((await w.evaluate(() => window.switchboard.sessions.startedAll())).find((x) => x.cardId === worker.cardId)?.startedBy).toMatchObject({
      cardId: pm.cardId,
    });
    await expect(row(w, 'PM: shop')).toHaveAttribute('data-pm', 'true');

    // ── back to the first one: the conversation it had, and what it missed ────
    const back = await move(w, OTHER);
    await expect.poll(() => told(back), { timeout: 40_000 }).toContain('the user has moved you from');
    expect(await feed(back)).toContain('ACP reply to: Add a price list');
    await use(back, 'read_job', {});
    await use(back, 'set_item_stage', { item: '#2', stage: 'Working' });

    // ── two moves right after each other, then a restart before anything settles ──
    const pushed = (): Promise<unknown> =>
      w.evaluate(
        async ([id, one, two]) => [
          await window.switchboard.sessions.switchAi(id, one, { stopFirst: true }),
          await window.switchboard.sessions.switchAi(id, two, { stopFirst: true }),
        ],
        [pm.cardId, CLAUDE, OTHER] as const
      );
    expect(await pushed()).toMatchObject([
      { ok: true, changed: true },
      { ok: true, changed: true },
    ]);
    await expectSaved(a.home, (ws) => ws.sessions?.find((s) => s.id === pm.cardId)?.identity?.providerId === OTHER, 'the AI it is on');
    const home = a.home;
    await a.close();
    a = await launchApp({ home, env: ENV });
    await openPm(a.window, 'shop');
    const after = await live('PM: shop');
    await expect(chip(a.window)).toHaveAttribute('data-provider', OTHER, { timeout: 25_000 });
    await expect.poll(() => jobs(after), { timeout: 15_000 }).toMatchObject([{ items: [{ id: '#1' }, { id: '#2' }] }]);
    await use(after, 'read_job', {});
    expect(await feed(after)).not.toContain('TOOL FAILED');
  });

  test('moved while its work is paused: it is told when the work goes on, and not before', async () => {
    test.setTimeout(200_000);
    const repo = shop();
    a = await launchApp({ seedFolder: tempProjectFolder(), env: ENV });
    const w = a.window;
    const pm = await pmOn(repo, CLAUDE, 'Add a price list');
    // (the fake Claude calls no tools: the job is put there by the other one)
    const other = await move(w, OTHER);
    await use(other, 'start_job', { words: 'Add a price list' });
    await use(other, 'add_items', { items: [{ id: '#1', title: 'The price list' }] });
    expect(await control(pm, 'pause')).toMatchObject({ ok: true });
    const paused = await move(w, CLAUDE);
    // longer than a message to a session that has just started takes
    await w.waitForTimeout(4_000);
    expect((await given(paused)).join('\n')).not.toContain('the user has moved you from');
    expect(await jobs(pm)).toMatchObject([{ state: 'paused' }]);
    expect(await control(pm, 'resume')).toMatchObject({ ok: true });
    await expect.poll(() => given(paused).then((g) => g.join('\n')), { timeout: 40_000 }).toContain('the user has resumed your work');
    expect(await jobs(pm)).toMatchObject([{ state: 'running' }]);
  });

  test('one that cannot be a PM is greyed with the reason; one that does not start leaves the PM, its board and the way back', async () => {
    test.setTimeout(200_000);
    const repo = shop();
    // it says it is not signed in
    a = await launchApp({ seedFolder: tempProjectFolder(), env: { ...ENV, FAKE_ACP_REQUIRE_AUTH: '1' } });
    let w = a.window;
    await expect(w.locator('nav .rail-row')).toHaveCount(1, { timeout: 25_000 });
    // and one that ends at once, added by hand
    const added = await w.evaluate(() => window.switchboard.ais.custom.add({ name: 'My own', command: 'node', args: ['-e', '0'] }));
    expect(added.ok).toBe(true);
    await openProject(a, repo);
    await openPm(w, 'shop');
    const option = (name: string): Locator => first(w).locator('[data-pm-first-ai] option').filter({ hasText: name });
    await expect(option('Fake ACP')).toHaveAttribute('disabled', '', { timeout: 25_000 });
    await expect(first(w)).toContainText('Dimmed in the list: Sign in to Fake ACP first.');
    await expect(option('My own')).not.toHaveAttribute('disabled');
    await first(w).locator('[data-pm-first-ai]').selectOption({ label: 'My own' });
    await expect(first(w)).toContainText('Switchboard cannot limit what My own does without asking, in any mode.');
    await first(w).locator('[data-pm-first-ai]').selectOption(CLAUDE);
    await first(w).locator('textarea').fill('Add a price list');
    await first(w).locator('[data-pm-first-send]').click();
    const pm = await live('PM: shop');
    await expect(chip(w)).toHaveAttribute('data-provider', CLAUDE, { timeout: 25_000 });
    await expect.poll(() => feed(pm), { timeout: 25_000 }).toContain('FAKE-REPLY');

    // the chip on its card says the same, and main holds to it
    await chip(w).click();
    await expect(menu(w).locator(`[data-ai-row="${OTHER}"]`)).toHaveAttribute('data-no-pm', 'signed-out');
    await expect(menu(w)).toContainText('Sign in to Fake ACP first.');
    await w.keyboard.press('Escape');
    expect(await w.evaluate(([id, ai]) => window.switchboard.sessions.switchAi(id, ai, {}), [pm.cardId, OTHER] as const)).toMatchObject({
      ok: false,
      reason: 'not-for-pm',
      no: 'signed-out',
    });

    // ── the one that ends at once ─────────────────────────────────────────────
    await chip(w).click();
    await menu(w).locator('[data-ai-row="custom:my-own"]').click();
    const overlay = w.locator('[data-testid="card-overlay"]:visible');
    await expect(overlay).toBeVisible({ timeout: 40_000 });
    await expect(row(w, 'PM: shop')).toHaveAttribute('data-pm', 'true');
    await expect(overlay.locator('[data-testid="card-other-ai"]')).toBeVisible();
    await expect(overlay.locator('[data-testid="card-switch-back"]')).toBeVisible();
    // and after a restart, from the same place
    const home = a.home;
    await a.close();
    a = await launchApp({ home, env: ENV });
    w = a.window;
    await openPm(w, 'shop');
    await expect(row(w, 'PM: shop')).toHaveAttribute('data-pm', 'true');
    await w.locator('[data-testid="card-overlay"]:visible [data-testid="card-other-ai"]').click({ timeout: 40_000 });
    await menu(w).locator(`[data-ai-row="${CLAUDE}"]`).click();
    const again = await live('PM: shop');
    await expect(chip(w)).toHaveAttribute('data-provider', CLAUDE, { timeout: 25_000 });
    // its own conversation
    await expect.poll(() => feed(again), { timeout: 25_000 }).toContain('Add a price list');
  });
});

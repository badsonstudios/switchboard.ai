// A worker session's questions and approvals, answered from its PM session
// (issue 2195), in the real app.
//
// What only the real app can show: the answer goes out through main to the
// session that asked, and that session goes on (the fake AI says what it was
// answered; an allowed `!perm` writes its file in ITS folder); the strip and
// the worker's own card are two views of one request; what is being typed in
// the PM session's box stays put when a request arrives; and it works in a
// popped-out window, a second document. The rest of the rules (what may be
// answered when, what is announced, what a late click does) are unit tests:
// `WorkerAsks.test.tsx`.
//
// The fake AI and no real turns, as in `pm-board.spec.ts`.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, pollAsync, skipPopoutOnLinux, streamPrompter } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};

interface Answer {
  ok: boolean;
  reason?: string;
}

test.describe("worker sessions' requests in the PM session (issue 2195)", () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const cardOf = (title: string): Promise<{ cardId: string; liveId: string }> =>
    pollAsync(async () => {
      const cards = await a!.window.evaluate(() => window.switchboard.sessions.cards());
      const c = cards.find((x) => x.title === title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `no live session for "${title}"`);

  const start = async (from: string, args: Record<string, unknown>): Promise<void> => {
    const r = await a!.app.evaluate(
      (_e, [caller, input]) =>
        (
          globalThis as unknown as {
            __switchboardStartSession: (c: string, i: Record<string, unknown>) => Promise<Answer>;
          }
        ).__switchboardStartSession(caller, input),
      [from, args] as const
    );
    expect(r.ok, r.reason).toBe(true);
  };

  /** A PM session: item 2164 with a worker session, item 2166 with a worker session and a reviewer. */
  const running = async (): Promise<{ w: Page; trees: Record<'one' | 'two' | 'check', string> }> => {
    const base = tempProjectFolder();
    const repo = path.join(base, 'asks-repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    const tree = (n: string): string => {
      const dir = path.join(base, `asks-wt-${n}`);
      git(repo, 'worktree', 'add', '-q', '-b', `feat/${n}`, dir);
      return dir;
    };
    const trees = { one: tree('one'), two: tree('two'), check: tree('check') };
    a = await launchApp({
      seedFolder: repo,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' },
    });
    const w = a.window;
    await expect(w.getByText('asks-repo').first()).toBeVisible({ timeout: 25_000 });
    const pm = await cardOf('asks-repo');
    const began = await w.evaluate(
      (cardId) => window.switchboard.pm.startJob(cardId, { text: 'Do the tickets', templateId: 'code' }),
      pm.cardId
    );
    expect(began).toMatchObject({ ok: true });
    const added = await a.app.evaluate(
      (_e, caller) =>
        (
          globalThis as unknown as { __switchboardPm: { addItems: (c: string, i: Record<string, unknown>) => Answer } }
        ).__switchboardPm.addItems(caller, {
          items: [
            { id: '2164', title: 'The save button' },
            { id: '2166', title: 'The export' },
          ],
        }),
      pm.liveId
    );
    expect(added.ok, added.reason).toBe(true);
    await start(pm.liveId, { folder: trees.one, prompt: 'Do the first', name: 'W-one', item: '2164' });
    await start(pm.liveId, { folder: trees.two, prompt: 'Do the second', name: 'W-two', item: '2166' });
    await start(pm.liveId, { folder: trees.check, prompt: 'Check it', name: 'R-two', item: '2166', purpose: 'review' });
    for (const name of ['W-one', 'W-two', 'R-two']) await cardOf(name);
    await toPm(w);
    return { w, trees };
  };

  const toPm = async (w: Page): Promise<void> => {
    await w.locator('nav [data-pm="true"] [data-rail-title]').click();
    await expect(box(w)).toBeVisible();
  };
  const toSession = async (w: Page, name: string): Promise<void> => {
    await w.locator('nav [data-under-pm]').filter({ hasText: name }).locator('[data-rail-title]').click();
    await expect(w.getByPlaceholder(new RegExp(`^Message ${name}`))).toBeVisible();
  };
  const box = (w: Page): Locator => w.getByPlaceholder(/^Message asks-repo/);
  /** the strip above the PM session's message box */
  const strip = (w: Page | Locator): Locator => w.locator('[data-worker-asks="session"]:visible');
  const who = (s: Locator): Locator => s.locator('[data-worker-asks-who]');
  const count = (s: Locator): Locator => s.locator('[data-worker-asks-count]');
  /** it takes an answer: the moment a request has to be on screen first is over */
  const armed = (s: Locator): Promise<void> =>
    expect(s.locator('[data-worker-asks-request]')).toHaveAttribute('data-armed', 'true');
  /** what a session's AI said last */
  const saidIn = (w: Page, name: string): Promise<string> =>
    w.evaluate(async (title) => {
      const cards = await window.switchboard.sessions.cards();
      const live = cards.find((c) => c.title === title)?.liveId;
      return live ? JSON.stringify(await window.switchboard.transcripts.blocks(live)) : '';
    }, name);
  const held = (w: Page): Promise<number> =>
    w.evaluate(async () => (await window.switchboard.sessions.pendingPermissions()).length);

  test('a question and an approval at the same time, both answered from the PM session, each in its own session', async () => {
    test.setTimeout(150_000);
    const { w, trees } = await running();
    const prompt = streamPrompter(a!);
    await expect(strip(w).locator('[data-worker-asks-request]')).toHaveCount(0);

    // ── what is being typed stays as it is while they arrive ─────────────────
    await box(w).click();
    await w.keyboard.type('Tell the first one to hurry');
    await w.keyboard.press('Home');
    for (let i = 0; i < 4; i += 1) await w.keyboard.press('ArrowRight');
    const place = (): Promise<{ text: string; at: number; bottom: number }> =>
      box(w).evaluate((el) => {
        const t = el as HTMLTextAreaElement;
        return { text: t.value, at: t.selectionStart, bottom: Math.round(t.getBoundingClientRect().bottom) };
      });
    const before = await place();
    expect(before).toMatchObject({ text: 'Tell the first one to hurry', at: 4 });
    await prompt('W-one', '!ask1');
    await expect(who(strip(w))).toHaveText('2164 asks', { timeout: 15_000 });
    await prompt('W-two', '!perm from-two.sh');
    await expect(count(strip(w))).toHaveText('1 of 2', { timeout: 15_000 });
    // the first one is still the one that is open
    await expect(who(strip(w))).toHaveText('2164 asks');
    await expect(box(w)).toBeFocused();
    expect(await place()).toEqual(before);
    await w.keyboard.type(' and');
    await expect(box(w)).toHaveValue('Tell and the first one to hurry');

    // ── the question, by mouse ───────────────────────────────────────────────
    await armed(strip(w));
    await strip(w).locator('[data-question-option="Green"]').click();
    await strip(w).getByTestId('question-submit').click();
    await expect.poll(() => saidIn(w, 'W-one'), { timeout: 15_000 }).toContain('ANSWERS: Which colour do you prefer?=Green');

    // ── the approval comes up, and is allowed ────────────────────────────────
    await expect(who(strip(w))).toHaveText('2166 needs your approval');
    await expect(count(strip(w))).toHaveCount(0);
    await expect(strip(w)).toContainText('from-two.sh');
    expect(fs.existsSync(path.join(trees.two, 'from-two.sh'))).toBe(false);
    await armed(strip(w));
    await strip(w).getByRole('button', { name: 'Allow', exact: true }).click();
    await expect.poll(() => fs.existsSync(path.join(trees.two, 'from-two.sh')), { timeout: 15_000 }).toBe(true);
    await expect(strip(w).locator('[data-worker-asks-request]')).toHaveCount(0);
    expect(await held(w)).toBe(0);
    // each answer went to one session
    expect(await saidIn(w, 'W-two')).not.toContain('ANSWERS');
    expect(await saidIn(w, 'W-one')).not.toContain('from-two.sh');
    // nothing of it is in the PM session's own conversation: its AI is told nothing
    const pmSaid = await saidIn(w, 'asks-repo');
    expect(pmSaid).not.toContain('Which colour');
    expect(pmSaid).not.toContain('from-two.sh');
    await expect(box(w)).toHaveValue('Tell and the first one to hurry');

    // ── the worker's own view shows the answered question as usual ───────────
    await toSession(w, 'W-one');
    await expect(w.getByText('ANSWERS: Which colour do you prefer?=Green').first()).toBeVisible();
    await expect(w.getByTestId('question-panel').locator('visible=true')).toHaveCount(0);
  });

  test("answered in the worker session, it leaves the strip; a reviewer's is denied by keyboard alone", async () => {
    test.setTimeout(150_000);
    const { w, trees } = await running();
    const prompt = streamPrompter(a!);
    await prompt('W-one', '!perm from-one.sh');
    await expect(who(strip(w))).toHaveText('2164 needs your approval', { timeout: 15_000 });
    await prompt('R-two', '!perm from-check.sh');
    await expect(count(strip(w))).toHaveText('1 of 2', { timeout: 15_000 });

    // ── "Open the session" goes there, and there it is answered ──────────────
    await strip(w).locator('[data-worker-asks-open]').click();
    await expect(w.getByPlaceholder(/^Message W-one/)).toBeVisible();
    await w.locator('[data-approval-bar="Write"]:visible').getByRole('button', { name: 'Allow', exact: true }).click();
    await expect.poll(() => fs.existsSync(path.join(trees.one, 'from-one.sh')), { timeout: 15_000 }).toBe(true);
    await toPm(w);
    await expect(who(strip(w))).toHaveText('2166 review needs your approval');
    await expect(count(strip(w))).toHaveCount(0);
    await armed(strip(w));

    // ── from the message box: Enter answers nothing; Shift+Tab leads in ──────
    await box(w).click();
    await w.keyboard.press('Enter');
    expect(await held(w)).toBe(1);
    const deny = strip(w).getByRole('button', { name: 'Deny', exact: true });
    for (let i = 0; i < 12 && !(await deny.evaluate((el) => el === document.activeElement)); i += 1) {
      await w.keyboard.press('Shift+Tab');
    }
    await expect(deny).toBeFocused();
    await w.keyboard.press('Enter');
    await expect.poll(() => saidIn(w, 'R-two'), { timeout: 15_000 }).toContain('denied write to');
    expect(fs.existsSync(path.join(trees.check, 'from-check.sh'))).toBe(false);
    await expect(strip(w).locator('[data-worker-asks-request]')).toHaveCount(0);

    // ── answered elsewhere while the strip shows it: gone at once ────────────
    await prompt('W-two', '!ask1');
    await expect(who(strip(w))).toHaveText('2166 asks', { timeout: 15_000 });
    await w.evaluate(async () => {
      const [one] = await window.switchboard.sessions.pendingPermissions();
      await window.switchboard.sessions.decidePermission(one.requestId, 'deny');
    });
    await expect(strip(w).locator('[data-worker-asks-request]')).toHaveCount(0);
  });

  test("on the board: in the item's row, and once above the columns", async () => {
    test.setTimeout(150_000);
    const { w, trees } = await running();
    const prompt = streamPrompter(a!);
    await w.locator('[data-vtab="pm-board"]').click();
    const board = w.locator('[data-pm-board]');
    await expect(board).toBeVisible();
    await prompt('W-one', '!perm from-one.sh');
    await prompt('W-two', '!ask1');
    const row = (id: string): Locator => board.locator(`[data-pm-row="${id}"]`);
    await expect(who(row('2164'))).toHaveText('2164 needs your approval', { timeout: 15_000 });
    await expect(who(row('2166'))).toHaveText('2166 asks', { timeout: 15_000 });

    // ── in the row of its item; a click in it does not open the session ──────
    await armed(row('2164'));
    await row('2164').getByRole('button', { name: 'Allow', exact: true }).click();
    await expect.poll(() => fs.existsSync(path.join(trees.one, 'from-one.sh')), { timeout: 15_000 }).toBe(true);
    await expect(row('2164').locator('[data-worker-asks-request]')).toHaveCount(0);
    await expect(board).toBeVisible();

    // ── the columns are too narrow to read one in, so it is above them ───────
    await board.locator('[data-board-layout="columns"]').click();
    const above = board.locator('[data-worker-asks="columns"]');
    await expect(who(above)).toHaveText('2166 asks');
    await armed(above);
    await above.locator('[data-question-option="Blue"]').click();
    await above.getByTestId('question-submit').click();
    await expect.poll(() => saidIn(w, 'W-two'), { timeout: 15_000 }).toContain('=Blue');
    await expect(above.locator('[data-worker-asks-request]')).toHaveCount(0);
  });

  test('a PM session in a window of its own has the strip there', async () => {
    skipPopoutOnLinux();
    test.setTimeout(150_000);
    const { w, trees } = await running();
    await w.getByTitle('Pop out into its own window').first().click();
    await expect
      .poll(() => a!.app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 20_000 })
      .toBe(1);
    const popout = a!.app.windows().find((p) => p.url().includes('popout.html'))!;
    await expect(box(popout)).toBeVisible({ timeout: 15_000 });
    await streamPrompter(a!)('W-two', '!perm from-two.sh');
    await expect(who(strip(popout))).toHaveText('2166 needs your approval', { timeout: 15_000 });
    // its own stylesheet came along
    await expect
      .poll(() => strip(popout).locator('.wa-head').evaluate((e) => getComputedStyle(e).borderInlineStartWidth))
      .toBe('4px');
    await armed(strip(popout));
    await strip(popout).getByRole('button', { name: 'Allow', exact: true }).click();
    await expect.poll(() => fs.existsSync(path.join(trees.two, 'from-two.sh')), { timeout: 15_000 }).toBe(true);
    await expect(strip(popout).locator('[data-worker-asks-request]')).toHaveCount(0);
  });
});

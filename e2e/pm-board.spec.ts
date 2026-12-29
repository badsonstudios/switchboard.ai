// The board and the PM session's row in the real app (issue 2144).
//
// What only the real app can show: the job's record reaches the window as it
// moves; "Now" is read off a real stream; a click brings the worker session
// forward, and the board works in a popped-out window, a second document; and
// the pick of List or Columns is still there after a relaunch. Who stands
// where, what is counted and what every state looks like are unit tests
// (`pm-board.test`, `PmBoard.test`, `SessionsRail.pm.test`).
//
// The fake AI and no real turns: the PM session's tool calls are played through
// the production handlers, as `pm-sessions.spec.ts` does.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, pollAsync, skipPopoutOnLinux, streamPrompter, uiValue } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob } from './fixtures/pm-job';
import { pmOpener, sessionRow } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};

interface Answer {
  ok: boolean;
  reason?: string;
}
type Tool = 'addItems' | 'updateItem' | 'endItem' | 'setItemStage';

const TESTS = 'Run the tests now';

test.describe('the PM board (issue 2144)', () => {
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

  const tool = async (name: Tool, from: string, args: Record<string, unknown>): Promise<void> => {
    const r = await a!.app.evaluate(
      (_e, [t, caller, input]) =>
        (globalThis as unknown as { __switchboardPm: Record<Tool, (c: string, i: Record<string, unknown>) => Answer> })
          .__switchboardPm[t](caller, input),
      [name, from, args] as const
    );
    expect(r.ok, r.reason).toBe(true);
  };

  /** A PM session with a job of four items, two of them handed to worker sessions; `stages` = a template of its own. */
  const running = async (stages?: string[]): Promise<{ w: Page; env: Record<string, string>; pm: { cardId: string; liveId: string } }> => {
    const base = tempProjectFolder();
    const repo = path.join(base, 'board-repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    const tree = (n: string): string => {
      const dir = path.join(base, `board-wt-${n}`);
      git(repo, 'worktree', 'add', '-q', '-b', `feat/${n}`, dir);
      return dir;
    };
    const trees = [tree('one'), tree('two')];
    const scriptFile = path.join(base, 'script.json');
    fs.writeFileSync(
      scriptFile,
      JSON.stringify({
        [TESTS]: {
          say: 'On it.',
          open: true,
          tools: [{ id: 'toolu_board_1', name: 'Bash', input: { command: 'npx vitest run src/board.test.ts' } }],
        },
      })
    );
    const env = {
      SWITCHBOARD_FAKE_PROVIDER: 'stream',
      SWITCHBOARD_FAKE_SCRIPT: scriptFile,
      SWITCHBOARD_E2E_SIBLING_SEND: '1',
      SWITCHBOARD_E2E_PM: '1',
    };
    a = await launchApp({ seedFolder: repo, env });
    const w = a.window;
    await expect(w.getByText('board-repo').first()).toBeVisible({ timeout: 25_000 });
    const pm = await cardOf('board-repo');
    // an ordinary session has no Board
    await expect(w.locator('[data-vtab="pm-board"]')).toHaveCount(0);
    if (stages) {
      await w.evaluate(async (own) => {
        const { stageTemplates } = await window.switchboard.pm.getSettings();
        await window.switchboard.pm.setSettings({ stageTemplates: [...stageTemplates, { id: 'own', name: 'Own', stages: own }] });
      }, stages);
    }
    await makePm(a, pm.cardId);
    await startJob(a, pm, { words: 'Close the board tickets', ...(stages ? { templateId: 'own' } : {}) });
    await tool('addItems', pm.liveId, {
      items: [
        { id: '#1', title: 'First ticket', link: 'https://example.com/1' },
        { id: '#2', title: 'Second ticket' },
        { id: '#3', title: 'Third ticket' },
        { id: '#4', title: 'Fourth ticket' },
      ],
    });
    await start(pm.liveId, { folder: trees[0], prompt: 'Do the first', name: 'W-one', item: '#1' });
    await start(pm.liveId, { folder: trees[1], prompt: 'Do the second', name: 'W-two', item: '#2' });
    await cardOf('W-one');
    await cardOf('W-two');
    await tool('updateItem', pm.liveId, { item: '#3', stage: 'PR', needs_you: 'Merge pull request 3' });
    await tool('endItem', pm.liveId, { item: '#4', ending: 'cancelled', reason: 'Not wanted' });
    return { w, env, pm };
  };

  const row = (w: Page, id: string): Locator => w.locator(`[data-pm-row="${id}"]`);
  const now = (w: Page, id: string): Locator => row(w, id).locator('[data-pm-now]');
  const railTitles = (w: Page): Promise<string[]> =>
    w.locator('nav [data-rail-title]').evaluateAll((els) => els.map((e) => e.textContent?.trim() ?? ''));
  const openBoard = async (w: Page): Promise<void> => {
    await pmOpener(w).click();
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(w.locator('[data-pm-board]')).toBeVisible();
  };

  test('the row and both layouts follow the job, a click opens the worker session, and the layout is kept', async () => {
    test.setTimeout(150_000);
    const { w, env, pm } = await running();
    const home = a!.home;

    // ── the row: first, its worker sessions under it, the job on hover ───────
    const pmRow = (page: Page): Locator => page.locator('nav .rail-row[data-pm="true"]');
    await expect(pmRow(w)).toHaveAttribute('title', /2 working · 1 waiting for you · 1 cancelled · 0 done of 4/, { timeout: 15_000 });
    await expect.poll(() => railTitles(w)).toEqual(['board-repo', 'First ticket', 'Second ticket', 'Third ticket']);
    await tool('setItemStage', (await cardOf('W-two')).liveId, { stage: 'QA' });
    await expect(pmRow(w)).toHaveAttribute('title', /1 working · 1 QA · 1 waiting for you · 1 cancelled · 0 done of 4/);
    await expect(sessionRow(w, 'W-two').locator('[data-rail-state]')).toHaveText('QA');

    // ── the list ─────────────────────────────────────────────────────────────
    await openBoard(w);
    const ids = (): Promise<(string | null)[]> => w.locator('[data-pm-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pm-row')));
    expect(await ids()).toEqual(['#3', '#1', '#2', '#4']);
    await expect(row(w, '#3')).toContainText('Merge pull request 3');
    await expect(row(w, '#4')).toContainText('Cancelled: Not wanted');

    // ── Now is what the worker session's own stream says; and the user is in it
    await expect(row(w, '#1').locator('[data-pm-yours]')).toHaveCount(0);
    await streamPrompter(a!)('W-one', TESTS);
    await expect(now(w, '#1')).toHaveText('Running tests: npx vitest run src/board.test.ts', { timeout: 15_000 });
    await expect(row(w, '#1').locator('[data-pm-yours]')).toBeVisible();

    // ── a worker session that asks lifts its item, though the job said nothing
    await streamPrompter(a!)('W-two', '!ask');
    await expect(now(w, '#2')).toHaveAttribute('data-pm-now', 'question', { timeout: 15_000 });
    expect((await ids()).slice(0, 2)).toEqual(['#2', '#3']);
    await expect(pmRow(w)).toHaveAttribute('title', /1 needs you · 1 waiting for you/);
    await expect(row(w, '#2').locator('[data-pm-chip]')).toHaveText('Needs you');
    await expect(row(w, '#3').locator('[data-pm-chip]')).toHaveText('Waiting for you');

    // ── a click opens the worker session; an item nobody has says so ─────────
    await w.locator('[data-pm-open="#3"]').click();
    await expect(w.locator('[data-pm-said]')).toContainText('No worker session has started on #3');
    await w.locator('[data-pm-open="#1"]').click();
    await expect(sessionRow(w, 'W-one').locator('[aria-current="true"]')).toHaveCount(1);
    await expect(w.getByPlaceholder(/^Message W-one/)).toBeVisible();

    // ── folded: the sessions go, and its row says what they come to ──────────
    await w.locator('nav [data-pm-fold]').click();
    await expect.poll(() => railTitles(w)).toEqual(['board-repo']);
    // the one that asks, and the one it said so of
    await expect(pmRow(w).locator('[data-pm-words]')).toHaveText('1 needs you · 1 waiting for you · 1 working');
    await tool('endItem', pm.liveId, { item: '#3', ending: 'done' });
    await expect(pmRow(w).locator('[data-pm-words]')).toHaveText('1 needs you · 1 working');
    await expect(pmRow(w)).toHaveAttribute('title', /1 done of 4/);

    // ── the columns, of this job's own stages ────────────────────────────────
    await openBoard(w);
    await w.locator('[data-board-layout="columns"]').click();
    const columns = await w.locator('[data-pm-column]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pm-column')));
    expect(columns).toEqual(['Queued', 'Working', 'QA', 'PR', 'Done']);
    await expect(w.locator('[data-pm-column="QA"] [data-pm-row="#2"]')).toBeVisible();
    await expectSaved(home, (ws) => uiValue(ws, `pmBoardLayout.${pm.cardId}`) === 'columns', 'the layout');
    await expectSaved(home, (ws) => JSON.stringify(ws).includes(`pm:${pm.cardId}`), 'the fold');
    await a!.close();

    // ── a relaunch: the pick and the fold are this PM session's, and are kept
    a = await launchApp({ home, env });
    const w2 = a.window;
    await expect(pmRow(w2)).toHaveAttribute('title', /1 done of 4/, { timeout: 25_000 });
    await expect.poll(() => railTitles(w2)).toEqual(['board-repo']);
    await cardOf('board-repo');
    await openBoard(w2);
    await expect(w2.locator('[data-pm-board]')).toHaveAttribute('data-layout', 'columns');
  });

  test('an item that goes back is in round 2 in both layouts, and its chip has every stage with its time (issue 2146)', async () => {
    test.setTimeout(120_000);
    const { w } = await running(['Ingest', 'Plan', 'Implement', 'QA', 'Code review', 'PR', 'Done']);
    const worker = (await cardOf('W-one')).liveId;
    const chip = row(w, '#1').locator('[data-pm-chip]');
    const trail = w.locator('[data-pm-trail]');
    await openBoard(w);
    // nothing reported yet: it stands where the job's stages begin
    await expect(chip).toHaveText('Ingest');
    for (const stage of ['Plan', 'Implement', 'QA', 'Implement']) await tool('setItemStage', worker, { stage });
    await expect(chip).toHaveText('Implement · round 2');

    // ── the trail, for the mouse ─────────────────────────────────────────────
    await chip.hover();
    await expect(trail.locator('li > span')).toHaveText(['Ingest', 'Plan', 'Implement', 'QA', 'Implement · round 2']);
    await expect(trail.locator('time')).toHaveCount(5);
    await expect(trail.locator('time').last()).toHaveText(/\d/);
    // whole, in front of the board, and inside the window
    const seen = await trail.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { onTop: el.contains(top), inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight };
    });
    expect(seen).toEqual({ onTop: true, inside: true });
    await w.mouse.move(2, 2);
    await expect(trail).toHaveCount(0);

    // ── and for the keyboard: from the item's title, past its Details (issue 2257) ──
    await w.locator('[data-pm-open="#2"]').focus();
    await w.keyboard.press('Tab');
    await expect(row(w, '#2').locator('[data-pm-details]')).toBeFocused();
    await w.keyboard.press('Tab');
    await expect(trail.locator('li > span')).toHaveText(['Ingest']);
    await w.keyboard.press('Escape');
    await expect(trail).toHaveCount(0);

    // ── the columns: back where it was, with the same words ──────────────────
    await w.locator('[data-board-layout="columns"]').click();
    const card = (stage: string): Locator => w.locator(`[data-pm-column="${stage}"] [data-pm-row="#1"]`);
    await expect(card('Implement').locator('[data-pm-chip]')).toHaveText('Implement · round 2');
    await tool('setItemStage', worker, { stage: 'QA' });
    await expect(card('QA').locator('[data-pm-chip]')).toHaveText('QA · round 2');
    await expect(card('Implement')).toHaveCount(0);

    // ── another session comes forward under a still pointer: the trail goes with its board
    await card('QA').locator('[data-pm-chip]').hover();
    await expect(trail).toBeVisible();
    await w.keyboard.press('Control+2');
    await expect(w.getByPlaceholder(/^Message W-one/)).toBeVisible();
    await expect(trail).toHaveCount(0);
  });

  test('the board works in a window of its own', async () => {
    skipPopoutOnLinux();
    test.setTimeout(120_000);
    const { w } = await running();
    await openBoard(w);
    await w.getByTitle('Pop out into its own window').first().click();
    await expect.poll(() => a!.app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 20_000 }).toBe(1);
    const popout = a!.app.windows().find((p) => p.url().includes('popout.html'))!;
    const asks = popout.locator('[data-pm-row="#3"]');
    await expect(asks).toBeVisible({ timeout: 15_000 });
    // its own stylesheet came along: the row that needs the user has its edge
    await expect.poll(() => asks.evaluate((e) => getComputedStyle(e).boxShadow)).toContain('inset');
    // the stages of an item are shown in this window, not in the main one
    await popout.locator('[data-pm-row="#1"] [data-pm-chip]').hover();
    await expect(popout.locator('[data-pm-trail] li > span')).toHaveText(['Queued', 'Working']);
    await expect(w.locator('[data-pm-trail]')).toHaveCount(0);
    // a click in here brings the worker session forward in the main window
    await popout.locator('[data-pm-open="#1"]').click();
    await expect(w.getByPlaceholder(/^Message W-one/)).toBeVisible({ timeout: 15_000 });
    // what cannot be opened is said in the window the click was made in
    await popout.locator('[data-pm-open="#3"]').click();
    await expect(popout.locator('[data-pm-said]')).toContainText('No worker session has started on #3');
  });
});

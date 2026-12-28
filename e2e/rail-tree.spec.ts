// The Sessions list as a tree, in the real app (issue 2183).
//
// What only the real app can show: a review started through the real PM job
// lands under the worker session it reviews; closing that worker session moves
// the review up; the tree and its folds are there after a relaunch, when every
// row is a saved session; and a session stands under the one that started it,
// whichever of a real repository's worktrees it is in. The rule itself, the order and the spoken words are unit tests
// (`session-tree.test`, `groups-tree.test`, `SessionsRail.tree.test`).
//
// The fake AI and no real turns.
//
// The second test writes one link into the saved file by hand: only a PM starts
// worker sessions (issue 2258), so no session can make a third level by itself
// today. The list draws
// one all the same, and this is how it is shown one.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  expectSaved,
  launchApp,
  LaunchedApp,
  type PersistedWorkspaceFile,
  pollAsync,
  readWorkspaceFile,
  writeWorkspaceFile,
} from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob } from './fixtures/pm-job';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};

interface Answer {
  ok: boolean;
  reason?: string;
}
interface Seams {
  __switchboardStartAsBefore: (caller: string, input: Record<string, unknown>) => Promise<Answer>;
  __switchboardPm: { addItems: (caller: string, input: Record<string, unknown>) => Answer };
}
interface Live {
  cardId: string;
  liveId: string;
}
const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };

test.describe('the Sessions list is a tree (issue 2183)', () => {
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

  const start = async (from: string, args: Record<string, unknown>): Promise<void> => {
    const r = await a!.app.evaluate(
      (_e, [caller, input]) => (globalThis as unknown as Seams).__switchboardStartAsBefore(caller, { prompt: 'go', ...input }),
      [from, args] as const
    );
    expect(r.ok, r.reason).toBe(true);
    await cardOf(String(args.name));
  };

  /** a repository with a worktree per name, open as a project, and a session in its main folder */
  const openProject = async (name: string, trees: string[], pm = false): Promise<{ w: Page; boss: Live; at: (n: string) => string }> => {
    const base = fs.realpathSync.native(tempProjectFolder());
    const repo = path.join(base, name);
    const at = (n: string): string => path.join(base, `${name}-wt-${n}`);
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    for (const n of trees) git(repo, 'worktree', 'add', '-q', '-b', `feat/${n}`, at(n));
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    await expect(w.getByText(name).first()).toBeVisible({ timeout: 25_000 });
    const boss = await cardOf(name);
    if (pm) await makePm(a, boss.cardId);
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await w.locator('[data-rail-open-project]').click();
    const dlg = w.getByTestId('open-project-dialog');
    await dlg.locator('[data-open-project-browse]').click();
    await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
    await dlg.locator('[data-open-project-ok]').click();
    await expect(dlg).toBeHidden();
    await expect(w.locator('[data-project-card]')).toBeVisible({ timeout: 15_000 });
    return { w, boss, at };
  };

  /** the rows on screen, top to bottom, each with how deep it is drawn */
  const rows = (w: Page): Promise<string[]> =>
    w.locator('nav .rail-row').evaluateAll((els) =>
      els.map((e) => `${e.getAttribute('data-rail-depth') ?? '0'} ${e.querySelector('[data-rail-title]')?.textContent?.trim() ?? ''}`)
    );
  const row = (w: Page, title: string): Locator =>
    w.locator('nav .rail-row').filter({ has: w.locator('[data-rail-title]').getByText(title, { exact: true }) });
  const fold = (w: Page, title: string): Locator => row(w, title).locator('[data-row-fold]');
  /** the ✕ on a row, and yes to whichever question it asks */
  const cardOpen = async (w: Page, title: string): Promise<boolean> =>
    (await w.evaluate(() => window.switchboard.sessions.cards())).some((c) => c.title === title);
  const closeRow = async (w: Page, title: string): Promise<void> => {
    w.once('dialog', (d) => void d.accept());
    await row(w, title).hover();
    await row(w, title).getByTitle('Close session').click();
    const dlg = w.getByTestId('close-session-dialog');
    await expect
      .poll(async () => (await row(w, title).count()) === 0 || (await dlg.isVisible()))
      .toBe(true);
    if (await dlg.isVisible()) await dlg.locator('[data-close-session-confirm]').click();
    await expect(row(w, title)).toHaveCount(0, { timeout: 15_000 });
  };

  test('a PM with two worker sessions and two reviews: a line for each item, a review under each', async () => {
    test.setTimeout(180_000);
    const { w, boss, at } = await openProject('tree-pm', ['one', 'two'], true);
    const home = a!.home;
    await startJob(a!, boss, { words: 'Two tickets', atOnce: 4 });
    const added = await a!.app.evaluate(
      (_e, caller) =>
        (globalThis as unknown as Seams).__switchboardPm.addItems(caller, {
          items: [
            { id: '1', title: 'One' },
            { id: '2', title: 'Two' },
          ],
        }),
      boss.liveId
    );
    expect(added.ok, added.reason).toBe(true);
    await start(boss.liveId, { folder: at('one'), name: 'W-1', item: '1' });
    await start(boss.liveId, { folder: at('two'), name: 'W-2', item: '2' });
    const counts = w.locator('nav [data-project-summary]');
    await expect(counts).toHaveText('2 working', { timeout: 15_000 });

    // the second item's review first: the order they were started in must not matter
    await start(boss.liveId, { folder: at('two'), name: 'W-2 review', item: '2', purpose: 'review' });
    await start(boss.liveId, { folder: at('one'), name: 'W-1 review', item: '1', purpose: 'review' });
    const TREE = ['0 tree-pm', '1 One', '2 W-1 review', '1 Two', '2 W-2 review'];
    await expect.poll(() => rows(w), { timeout: 15_000 }).toEqual(TREE);
    // two rows straight under it, and the line still counts items
    await expect(w.locator('nav [data-pm-workers] > [data-tree-block]')).toHaveCount(2);
    await expect(counts).toHaveText('2 working');
    // drawn indented: a review starts 12px further in than the item it is under
    const x = async (t: string): Promise<number> => (await row(w, t).locator('[data-rail-title]').boundingBox())!.x;
    const number = async (t: string): Promise<number> => (await row(w, t).locator('[data-pm-item]').boundingBox())!.x;
    expect((await number('W-1 review')) - (await number('One'))).toBeCloseTo(12, 0);
    expect(await x('One')).toBeCloseTo(await x('Two'), 0);

    // ── folded by keyboard, and the fold is this row's alone ─────────────────
    await fold(w, 'One').focus();
    await w.keyboard.press('Enter');
    await expect.poll(() => rows(w)).toEqual(['0 tree-pm', '1 One', '1 Two', '2 W-2 review']);
    await expect(fold(w, 'One')).toHaveAttribute('aria-expanded', 'false');
    await expect(fold(w, 'One')).toBeFocused();
    const one = await cardOf('W-1');
    await expectSaved(home, (ws) => JSON.stringify(ws).includes(`tree:${one.cardId}`), 'the fold');

    // ── a relaunch: saved sessions stand where they stood ────────────────────
    await a!.close();
    a = await launchApp({ home, env: ENV });
    const w2 = a.window;
    await expect.poll(() => rows(w2), { timeout: 40_000 }).toEqual(['0 tree-pm', '1 One', '1 Two', '2 W-2 review']);
    await fold(w2, 'One').click();
    await expect.poll(() => rows(w2)).toEqual(TREE);

    // ── the user closes the worker session: that cancels its item (issue 2223), so its line goes,
    //    and its review, which is not busy, goes along. It is open still, on the board ──
    await closeRow(w2, 'One');
    await expect.poll(() => rows(w2)).toEqual(['0 tree-pm', '1 Two', '2 W-2 review']);
    expect(await cardOpen(w2, 'W-1')).toBe(false);
    expect(await cardOpen(w2, 'W-1 review')).toBe(true);
  });

  test('what a started session started, in the same worktree and in another, is one level deeper', async () => {
    test.setTimeout(180_000);
    const { boss, at } = await openProject('tree-plain', ['one', 'two', 'zed']);
    const home = a!.home;
    await start(boss.liveId, { folder: at('one'), name: 'T-1' });
    await start(boss.liveId, { folder: at('one'), name: 'T-1 same' });
    await start(boss.liveId, { folder: at('two'), name: 'T-1 other' });
    await start(boss.liveId, { folder: at('zed'), name: 'T-2' });
    const ids: Record<string, string> = {};
    for (const n of ['T-1', 'T-1 same', 'T-1 other']) ids[n] = (await cardOf(n)).cardId;
    type Linked = { id?: string; startedBy?: { cardId: string } };
    const linked = (ws: PersistedWorkspaceFile): Linked[] => (ws.sessions ?? []);
    await expectSaved(home, (ws) => linked(ws).filter((s) => s.startedBy?.cardId === boss.cardId).length === 4, 'the four links');
    await a!.close();

    // two of them started by T-1 instead (see the head of this file)
    const ws = readWorkspaceFile(home);
    for (const s of linked(ws)) if (s.id === ids['T-1 same'] || s.id === ids['T-1 other']) s.startedBy!.cardId = ids['T-1'];
    writeWorkspaceFile(home, ws);
    a = await launchApp({ home, env: ENV });
    const w2 = a.window;
    const TREE = ['0 PM: tree-plain', '0 tree-plain', '1 T-1', '2 T-1 same', '2 T-1 other', '1 T-2'];
    await expect.poll(() => rows(w2), { timeout: 40_000 }).toEqual(TREE);
    // the first is the project's PM; none of these is its work, and all of them are in its project
    await expect(w2.locator('nav [data-pm-block] .rail-row')).toHaveCount(1);
    await expect(w2.locator('nav [data-project-own] .rail-row')).toHaveCount(5);
    // 12px a level
    const x = async (t: string): Promise<number> => (await row(w2, t).locator('[data-rail-title]').boundingBox())!.x;
    expect((await x('T-1 same')) - (await x('T-1'))).toBeCloseTo(12, 0);
    expect(await x('T-1 other')).toBeCloseTo(await x('T-1 same'), 0);

    await fold(w2, 'T-1').click();
    await expect(row(w2, 'T-1 same')).toHaveCount(0);
    await fold(w2, 'T-1').click();
    await expect(row(w2, 'T-1 same')).toBeVisible();

    // ── T-1 closes: what was under it goes up to the session above it ──
    await closeRow(w2, 'T-1');
    await expect.poll(() => rows(w2)).toEqual(['0 PM: tree-plain', '0 tree-plain', '1 T-1 same', '1 T-1 other', '1 T-2']);
  });
});

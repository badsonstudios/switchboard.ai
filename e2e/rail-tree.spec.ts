// The Sessions list as a tree, in the real app (issue 2183).
//
// What only the real app can show: a review started through the real PM job
// lands under the worker session it reviews; closing that worker session moves
// the review up; the tree and its folds are there after a relaunch, when every
// row is a saved session; and boxes and rows nest in a real repository's
// worktrees. The rule itself, the order and the spoken words are unit tests
// (`session-tree.test`, `groups-tree.test`, `SessionsRail.tree.test`).
//
// The fake AI and no real turns.
//
// The second test writes one link into the saved file by hand: switchboard
// refuses to let a session that was started start more (`start_session`, issue
// 1800), so no session can make a third level by itself today. The list draws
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

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};

interface Answer {
  ok: boolean;
  reason?: string;
}
interface Seams {
  __switchboardStartSession: (caller: string, input: Record<string, unknown>) => Promise<Answer>;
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
      (_e, [caller, input]) => (globalThis as unknown as Seams).__switchboardStartSession(caller, { prompt: 'go', ...input }),
      [from, args] as const
    );
    expect(r.ok, r.reason).toBe(true);
    await cardOf(String(args.name));
  };

  /** a repository with a worktree per name, open as a project, and a session in its main folder */
  const openProject = async (name: string, trees: string[]): Promise<{ w: Page; boss: Live; at: (n: string) => string }> => {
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
  const closeRow = async (w: Page, title: string): Promise<void> => {
    w.once('dialog', (d) => void d.accept());
    await row(w, title).hover();
    await row(w, title).getByTitle('Close session').click();
    const dlg = w.getByTestId('close-session-dialog');
    await expect.poll(async () => (await row(w, title).count()) === 0 || (await dlg.isVisible())).toBe(true);
    if (await dlg.isVisible()) await dlg.locator('[data-close-session-confirm]').click();
    await expect(row(w, title)).toHaveCount(0, { timeout: 15_000 });
  };

  test('a PM session with two worker sessions and two reviews: two rows of its own, a review under each', async () => {
    test.setTimeout(180_000);
    const { w, boss, at } = await openProject('tree-pm', ['one', 'two']);
    const home = a!.home;
    const began = await w.evaluate(
      (id) => window.switchboard.pm.startJob(id, { text: 'Two tickets', templateId: 'code', atOnce: 4 }),
      boss.cardId
    );
    expect(began).toMatchObject({ ok: true });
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
    const counts = w.locator('nav .pm-counts');
    await expect(counts).toHaveText('2 working · 0 done of 2', { timeout: 15_000 });

    // the second item's review first: the order they were started in must not matter
    await start(boss.liveId, { folder: at('two'), name: 'W-2 review', item: '2', purpose: 'review' });
    await start(boss.liveId, { folder: at('one'), name: 'W-1 review', item: '1', purpose: 'review' });
    const TREE = ['0 tree-pm', '1 W-1', '2 W-1 review', '1 W-2', '2 W-2 review'];
    await expect.poll(() => rows(w), { timeout: 15_000 }).toEqual(TREE);
    // two rows straight under it, and the line still counts items
    await expect(w.locator('nav [data-pm-workers] > [data-tree-block]')).toHaveCount(2);
    await expect(counts).toHaveText('2 working · 0 done of 2');
    // drawn indented: each level starts 12px further in than the one above it
    // (by the arrows where both have one: a worker session's item number stands
    // between its arrow and its name)
    const x = async (t: string): Promise<number> => (await row(w, t).locator('[data-rail-title]').boundingBox())!.x;
    const arrow = async (t: string): Promise<number> => (await fold(w, t).boundingBox())!.x;
    expect((await arrow('W-1')) - (await arrow('tree-pm'))).toBeCloseTo(12, 0);
    expect((await x('W-1 review')) - (await x('W-1'))).toBeCloseTo(12, 0);

    // ── folded by keyboard, and the fold is this row's alone ─────────────────
    await fold(w, 'W-1').focus();
    await w.keyboard.press('Enter');
    await expect.poll(() => rows(w)).toEqual(['0 tree-pm', '1 W-1', '1 W-2', '2 W-2 review']);
    await expect(fold(w, 'W-1')).toHaveAttribute('aria-expanded', 'false');
    await expect(fold(w, 'W-1')).toBeFocused();
    const one = await cardOf('W-1');
    await expectSaved(home, (ws) => JSON.stringify(ws).includes(`tree:${one.cardId}`), 'the fold');

    // ── a relaunch: saved sessions stand where they stood ────────────────────
    await a!.close();
    a = await launchApp({ home, env: ENV });
    const w2 = a.window;
    await expect.poll(() => rows(w2), { timeout: 40_000 }).toEqual(['0 tree-pm', '1 W-1', '1 W-2', '2 W-2 review']);
    await fold(w2, 'W-1').click();
    await expect.poll(() => rows(w2)).toEqual(TREE);

    // ── the worker session closes: its review moves up to the PM session ─────
    await closeRow(w2, 'W-1');
    await expect.poll(() => rows(w2)).toEqual(['0 tree-pm', '1 W-2', '2 W-2 review', '1 W-1 review']);
    await expect(w2.locator('nav .pm-counts')).toContainText('0 done of 2');
  });

  test('a session under a worker session, in the same worktree and in another: a row and a box, one level deeper', async () => {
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
    const card = w2.locator('[data-project-card]');
    const box = (branch: string): Locator =>
      card.locator('[data-project-worktree]').filter({ has: w2.locator('[data-worktree-branch]', { hasText: branch }) });
    const order = (): Promise<string[]> =>
      card.locator('[data-project-worktree]').evaluateAll((els) =>
        els.map((e) => `${e.getAttribute('data-worktree-under-depth') ?? '0'} ${e.getAttribute('data-project-worktree')!.replace(/^.*[\\/]/, '')}`)
      );
    const BOXES = ['0 tree-plain', '1 tree-plain-wt-one', '2 tree-plain-wt-two', '1 tree-plain-wt-zed'];
    await expect.poll(order, { timeout: 40_000 }).toEqual(BOXES);
    const left = async (branch: string): Promise<number> => (await box(branch).boundingBox())!.x;
    // the same 12px a level as the rows under a PM session
    expect((await left('feat/one')) - (await left('main'))).toBeCloseTo(12, 0);
    expect((await left('feat/two')) - (await left('feat/one'))).toBeCloseTo(12, 0);
    expect(await left('feat/zed')).toBe(await left('feat/one'));
    // the line down to zed goes past two, in one piece: where zed's own line is
    const line = (await box('feat/two').locator('[data-worktree-guide]').boundingBox())!.x;
    const zeds = await box('feat/zed').evaluate(
      (el) => el.getBoundingClientRect().left + el.clientLeft + Number.parseFloat(getComputedStyle(el, '::before').insetInlineStart)
    );
    // (borders are rounded to the screen's own pixels, a third of one here)
    expect(line).toBeCloseTo(zeds, 0);

    // in T-1's own worktree: a row under its row
    const toggle = box('feat/one').locator('[data-worktree-toggle]');
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    await expect.poll(async () => (await rows(w2)).filter((r) => /T-1( same)?$/.test(r))).toEqual(['0 T-1', '1 T-1 same']);
    await fold(w2, 'T-1').click();
    await expect(row(w2, 'T-1 same')).toHaveCount(0);
    await fold(w2, 'T-1').click();
    await expect(row(w2, 'T-1 same')).toBeVisible();

    // ── T-1 closes: its box stays for the session still in it, and what was
    //    under T-1 goes up to the session above it (boxes in git's order there)
    await closeRow(w2, 'T-1');
    await expect.poll(order).toEqual(['0 tree-plain', '1 tree-plain-wt-one', '1 tree-plain-wt-two', '1 tree-plain-wt-zed']);
    // a worker's box is open for the sessions that were in it (issue 1893), so
    // this one is folded again, under the name of the session still there
    await expect(box('feat/one').locator('[data-worktree-session-name]')).toHaveText('T-1 same');
    await toggle.click();
    await expect.poll(async () => (await rows(w2)).filter((r) => r.includes('T-1 same'))).toEqual(['0 T-1 same']);
    await expect(row(w2, 'T-1 same')).toBeVisible();
  });
});

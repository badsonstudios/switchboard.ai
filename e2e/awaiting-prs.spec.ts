// The Awaiting PRs block under Needs you (issue 2250, DESIGN 5.40 part E), in
// the real app.
//
// Which pull requests have a line is unit tests (`AwaitingPrs.test.tsx`). What
// only the app can show: a worker session's item gets its line from the answer
// the worktree labels use, and loses it when GitHub says merged or closed; a
// click goes out the label's way; the two blocks share a narrow list in all
// three looks, Needs you first; and folded it is one line, after a restart too
// (issue 2323).
//
// `gh` is the stand-in (`SWITCHBOARD_FAKE_GH_PRS`): nothing here reaches GitHub.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  closeSettings,
  expectSaved,
  launchApp,
  type LaunchedApp,
  type LaunchOptions,
  openSettingsTab,
  permissionHolder,
  pollAsync,
  tempProjectFolder,
  uiValue,
} from './fixtures/app';
import { closeWorktrees, openWorktrees } from './fixtures/two-projects';
import { makePm, startJob } from './fixtures/pm-job';

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};
const block = (w: Page): Locator => w.locator('nav [data-awaiting-prs]');
const heading = (w: Page): Locator => block(w).locator('h2 > [data-awaiting-prs-toggle]');
const line = (w: Page, number: number): Locator => block(w).locator(`[data-awaiting-pr="${number}"]`);

interface Answer {
  ok: boolean;
  reason?: string;
}
type Pr = { branch: string; number: number; state: 'OPEN' | 'MERGED' | 'CLOSED'; draft?: boolean };

test.describe('the Awaiting PRs block (issue 2250)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  test('an item and a plain session: a line each, opened by a click, gone when merged or closed, beside Needs you in a narrow list, and folded for good', async () => {
    test.setTimeout(180_000);
    const base = fs.realpathSync.native(tempProjectFolder());
    const remote = path.join(base, 'remote.git');
    const repo = path.join(base, 'pr-repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(base, 'init', '-q', '--bare', '-b', 'main', remote);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'remote', 'add', 'origin', remote);
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    const tree = (n: string): string => {
      const dir = path.join(base, `wt-${n}`);
      git(repo, 'worktree', 'add', '-q', '-b', `feat/${n}`, dir);
      return dir;
    };
    const trees = { item: tree('item'), plain: tree('plain'), nobody: tree('nobody') };

    const file = path.join(base, 'gh.json');
    const gitHubSays = (...prs: Pr[]): void =>
      fs.writeFileSync(
        file,
        JSON.stringify(
          prs.map((p) => ({
            number: p.number,
            url: `https://github.com/o/r/pull/${p.number}`,
            state: p.state,
            isDraft: p.draft === true,
            headRefName: p.branch,
            isCrossRepository: false,
          }))
        )
      );
    gitHubSays();

    const options: LaunchOptions = {
      env: {
        SWITCHBOARD_FAKE_PROVIDER: 'stream',
        SWITCHBOARD_FAKE_GH_PRS: file,
        SWITCHBOARD_E2E_SIBLING_SEND: '1',
        SWITCHBOARD_E2E_PM: '1',
      },
    };
    a = await launchApp({ ...options, seedFolder: repo });
    let w = a.window;
    const cardOf = (title: string): Promise<{ cardId: string; liveId: string }> =>
      pollAsync(async () => {
        const c = (await w.evaluate(() => window.switchboard.sessions.cards())).find((x) => x.title === title);
        return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
      }, `no live session for "${title}"`);
    const pm = await cardOf('pr-repo');
    await makePm(a, pm.cardId);

    // ── a project, a PM session with one item in a worktree, a plain session ──
    const pick = (dir: string): Promise<void> =>
      a!.app.evaluate(({ dialog }, d) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
      }, dir);
    await pick(trees.plain);
    await w.getByRole('button', { name: '+ session' }).click();
    await cardOf('wt-plain');
    await pick(repo);
    await w.locator('[data-rail-open-project]').click();
    const dlg = w.getByTestId('open-project-dialog');
    await dlg.locator('[data-open-project-browse]').click();
    await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
    await dlg.locator('[data-open-project-ok]').click();
    await expect(w.locator('[data-project-card]')).toHaveCount(1, { timeout: 15_000 });

    await startJob(a, pm, { words: 'Do the ticket' });
    const added = await a.app.evaluate(
      (_e, from) =>
        (globalThis as unknown as { __switchboardPm: { addItems: (c: string, i: unknown) => Answer } }).__switchboardPm.addItems(from, {
          items: [{ id: '#1', title: 'The first ticket' }],
        }),
      pm.liveId
    );
    expect(added.ok, added.reason).toBe(true);
    const started = await a.app.evaluate(
      (_e, [from, folder]) =>
        (
          globalThis as unknown as { __switchboardStartSession: (c: string, i: Record<string, unknown>) => Promise<Answer> }
        ).__switchboardStartSession(from, { folder, prompt: 'Do it', name: 'W-item', item: '#1' }),
      [pm.liveId, trees.item] as const
    );
    expect(started.ok, started.reason).toBe(true);
    await cardOf('W-item');

    /** The user comes back to the window, more than a minute after the last answer (which is kept for that long). */
    let minutes = 0;
    const comeBack = async (): Promise<void> => {
      minutes += 2;
      await a!.app.evaluate((_e, ahead) => {
        const g = globalThis as unknown as { __realNow?: () => number };
        const real = (g.__realNow ??= Date.now.bind(Date));
        Date.now = () => real() + ahead;
      }, minutes * 60_000);
      await w.evaluate(() => void window.dispatchEvent(new Event('focus')));
    };

    // ── nothing is open: no block, and no room taken ─────────────────────────
    await comeBack();
    await expect((await openWorktrees(w)).locator('[data-worktree-pr="none"]').first()).toBeVisible({ timeout: 20_000 });
    await closeWorktrees(w);
    await expect(block(w)).toHaveCount(0);
    expect((await w.locator('nav .rail-waits').boundingBox())!.height).toBe(0);

    // ── three open, one of them nobody's ─────────────────────────────────────
    gitHubSays(
      { branch: 'feat/item', number: 41, state: 'OPEN' },
      { branch: 'feat/plain', number: 42, state: 'OPEN', draft: true },
      { branch: 'feat/nobody', number: 43, state: 'OPEN' }
    );
    await comeBack();
    await expect(block(w).locator('[data-awaiting-pr]')).toHaveCount(2, { timeout: 20_000 });
    await expect(line(w, 41).locator('[data-needs-project]')).toHaveText('pr-repo');
    await expect(line(w, 41).locator('[data-needs-session]')).toHaveText('The first ticket');
    await expect(line(w, 42).locator('[data-needs-session]')).toHaveText('wt-plain');
    await expect(line(w, 42).locator('[data-awaiting-pr-number]')).toHaveText('#42 draft');

    // ── a click goes out the way the label's does ────────────────────────────
    await a.app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __opened: string[] };
      g.__opened = [];
      Object.defineProperty(shell, 'openExternal', {
        configurable: true,
        value: (url: string): Promise<void> => {
          g.__opened.push(url);
          return Promise.resolve();
        },
      });
    });
    await line(w, 41).click();
    await expect
      .poll(() => a!.app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened))
      .toEqual(['https://github.com/o/r/pull/41']);

    // ── ten more items with one: more than the block has room for ─────────────
    const more = Array.from({ length: 10 }, (_, i) => 101 + i);
    const wrote = await a.app.evaluate(
      (_e, [from, numbers]) => {
        const api = (globalThis as unknown as { __switchboardPm: Record<'addItems' | 'updateItem', (c: string, i: unknown) => Answer> })
          .__switchboardPm;
        return [
          api.addItems(from, { items: numbers.map((n) => ({ id: `#${n}`, title: `Ticket number ${n}` })) }),
          ...numbers.map((n) => api.updateItem(from, { item: `#${n}`, pr: `https://github.com/o/r/pull/${n}` })),
        ];
      },
      [pm.liveId, more] as const
    );
    for (const r of wrote) expect(r.ok, r.reason).toBe(true);
    const others = more.map((number): Pr => ({ branch: `gone/${number}`, number, state: 'OPEN' }));
    gitHubSays({ branch: 'feat/item', number: 41, state: 'OPEN' }, { branch: 'feat/plain', number: 42, state: 'OPEN', draft: true }, ...others);
    await comeBack();
    await expect(block(w).locator('[data-awaiting-pr]')).toHaveCount(12, { timeout: 20_000 });

    // ── the narrowest list, with a request open beside it, in all three looks ─
    await permissionHolder(a)('wt-plain', 'from-plain.sh');
    const asks = w.locator('nav [data-needs-line]');
    await expect(asks).toHaveCount(1, { timeout: 15_000 });
    const nav = (await w.locator('nav').boundingBox())!;
    const grip = (await w.getByTitle('Drag to resize the rail').boundingBox())!;
    await w.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await w.mouse.down();
    await w.mouse.move(nav.x + 200, grip.y + grip.height / 2, { steps: 8 });
    await w.mouse.up();
    await expect.poll(async () => Math.round((await w.locator('nav').boundingBox())!.width)).toBe(200);
    // a pinned session sorts first and is drawn as one: its row is measured below too
    const pinned = w.locator('nav .rail-row').filter({ has: w.locator('[data-rail-title]').getByText('wt-plain', { exact: true }) });
    await pinned.click({ button: 'right' });
    await w.getByRole('menu').getByRole('menuitem', { name: 'Pin session', exact: true }).click();
    await expect(pinned).toHaveAttribute('data-pinned', 'true');
    let tall = 0;
    for (const height of [700, 560]) {
      await a.app.evaluate(({ BrowserWindow }, h) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.unmaximize();
        win.setContentSize(1008, h);
      }, height);
      // the screen and the app's own minimum decide what it gets (573 for 560 on
      // Linux): the second time it is a lower window than the first, and that is all
      if (tall > 0) await expect.poll(() => w.evaluate(() => window.innerHeight)).toBeLessThan(tall);
      tall = await w.evaluate(() => window.innerHeight);
      for (const look of ['tree', 'column', 'boxed']) {
        const dialog = await openSettingsTab(w, 'appearance');
        await dialog.locator(`[data-list-look-option="${look}"]`).check();
        await expect(w.locator('nav')).toHaveAttribute('data-list-look', look);
        await closeSettings(w);
        for (const open of [true, false]) {
          await asks.locator('[data-needs-toggle]').click();
          await expect(asks.locator('[data-needs-request]')).toHaveCount(open ? 1 : 0);
          const room = await block(w).evaluate((el) => {
            const own = el.getBoundingClientRect();
            const needs = document.querySelector('[data-needs-you-block]')!.getBoundingClientRect();
            const cut = (list: Element): boolean => list.scrollHeight > list.clientHeight + 1;
            const first = el.querySelector('[data-awaiting-pr]')!.getBoundingClientRect();
            const number = el.querySelector('[data-awaiting-pr-number]')!.getBoundingClientRect();
            return {
              under: own.top - needs.bottom,
              height: own.height,
              scrolls: cut(el.querySelector('ul')!),
              needsScrolls: cut(document.querySelector('[data-needs-you-list]')!),
              window: window.innerHeight,
              // the heading and one whole line are left of it, whatever Needs you takes
              lineCut: first.bottom - own.bottom,
              numberCut: number.right - own.right,
              over: el.querySelector('ul')!.scrollWidth - el.querySelector('ul')!.clientWidth,
              rest: document.querySelector('.rail-scroll')!.clientHeight,
            };
          });
          const at = `${look}, ${room.window} px, request ${open ? 'open' : 'closed'}: ${JSON.stringify(room)}`;
          expect(room.scrolls, at).toBe(true);
          // Needs you has its room first: it is cut only when this gave all it can
          if (open || room.needsScrolls) expect(room.height, at).toBeLessThanOrEqual(50);
          test.info().annotations.push({ type: 'room', description: at });
          expect(room.under, at).toBeGreaterThanOrEqual(-0.5);
          expect(room.lineCut, at).toBeLessThanOrEqual(0.5);
          expect(room.numberCut, at).toBeLessThanOrEqual(0);
          expect(room.over, at).toBeLessThanOrEqual(0);
          // a low window with a request open is the request's
          if (!open || room.window > 600) expect(room.rest, at).toBeGreaterThan(40);
        }
        // ── folded: the heading alone, whole, and the list has the room ───────
        await heading(w).click();
        await expect(heading(w)).toHaveAttribute('aria-expanded', 'false');
        await expect(block(w).locator('[data-awaiting-pr]').first()).toBeHidden();
        const one = await block(w).evaluate((el) => {
          const own = el.getBoundingClientRect();
          const button = el.querySelector('[data-awaiting-prs-toggle]')!;
          const words = el.querySelector('[data-awaiting-prs-heading]')!.getBoundingClientRect();
          return {
            height: own.height,
            // one line of its own letters, and nothing of it outside the block
            lines: Math.round(words.height / parseFloat(getComputedStyle(button).fontSize)),
            wordsCut: Math.max(words.right - own.right, words.bottom - own.bottom),
            // the whole line is the button
            button: own.width - button.getBoundingClientRect().width,
          };
        });
        expect(one.height, `${look}: ${JSON.stringify(one)}`).toBeLessThan(32);
        expect(one.lines, look).toBe(1);
        expect(one.wordsCut, look).toBeLessThanOrEqual(0);
        expect(one.button, look).toBeLessThanOrEqual(4);
        await heading(w).click();
        await expect(line(w, 41)).toBeVisible();

        // ── the blocks take height from the list, and never width from its rows:
        //    these are as wide with a scrollbar as without one
        const rows = await w.locator('nav .rail-scroll').evaluate((el) => {
          const at = (height: string): { widths: number[]; scrolls: boolean } => {
            el.style.flex = 'none';
            el.style.height = height;
            return {
              widths: ['[data-project-card]', '[data-pinned="true"]'].map((sel) => el.querySelector(sel)!.getBoundingClientRect().width),
              scrolls: el.scrollHeight > el.clientHeight,
            };
          };
          const seen = { short: at('60px'), long: at('5000px') };
          el.style.flex = '1';
          el.style.height = '';
          return seen;
        });
        expect([rows.short.scrolls, rows.long.scrolls], look).toEqual([true, false]);
        expect(rows.short.widths, look).toEqual(rows.long.widths);
      }
    }

    // ── folded, with the keyboard: one more only counts, and so it is after a restart ─
    const words = heading(w).locator('[data-awaiting-prs-heading]');
    await expect(words).toHaveText('Awaiting PRs · 12');
    await heading(w).press('Enter');
    await expect(heading(w)).toHaveAttribute('aria-expanded', 'false');
    await expect(heading(w)).toBeFocused();
    // the item it belongs to is there; now GitHub knows of it
    const late = await a.app.evaluate((_e, from) => {
      const api = (globalThis as unknown as { __switchboardPm: Record<'addItems' | 'updateItem', (c: string, i: unknown) => Answer> })
        .__switchboardPm;
      return [
        api.addItems(from, { items: [{ id: '#111', title: 'Ticket number 111' }] }),
        api.updateItem(from, { item: '#111', pr: 'https://github.com/o/r/pull/111' }),
      ];
    }, pm.liveId);
    for (const r of late) expect(r.ok, r.reason).toBe(true);
    gitHubSays(
      { branch: 'feat/item', number: 41, state: 'OPEN' },
      { branch: 'feat/plain', number: 42, state: 'OPEN', draft: true },
      ...others,
      { branch: 'gone/111', number: 111, state: 'OPEN' }
    );
    await comeBack();
    await expect(words).toHaveText('Awaiting PRs · 13', { timeout: 20_000 });
    await expect(line(w, 111)).toBeHidden();
    await expectSaved(a.home, (ws) => (uiValue(ws, 'railCollapsed') as string[] | undefined)?.includes('awaiting-prs') === true, 'the fold');
    const { home } = a;
    await a.close();
    a = await launchApp({ ...options, home });
    w = a.window;
    await expect(heading(w).locator('[data-awaiting-prs-heading]')).toHaveText('Awaiting PRs · 13', { timeout: 30_000 });
    await expect(heading(w)).toHaveAttribute('aria-expanded', 'false');
    await expect(line(w, 41)).toBeHidden();
    await heading(w).press('Space');
    await expect(heading(w)).toHaveAttribute('aria-expanded', 'true');
    await expect(line(w, 41)).toBeVisible();

    // ── one merged, one closed: both lines go, and the room with them ────────
    gitHubSays(
      { branch: 'feat/item', number: 41, state: 'MERGED' },
      { branch: 'feat/plain', number: 42, state: 'OPEN', draft: true }
    );
    await comeBack();
    await expect(line(w, 41)).toHaveCount(0, { timeout: 20_000 });
    await expect(line(w, 42)).toHaveCount(1);
    gitHubSays(
      { branch: 'feat/item', number: 41, state: 'MERGED' },
      { branch: 'feat/plain', number: 42, state: 'CLOSED' }
    );
    await comeBack();
    await expect(block(w)).toHaveCount(0, { timeout: 20_000 });
  });
});

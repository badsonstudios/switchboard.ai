// The Sessions list look, in the real app (issue 2198): Boxed, Tree lines and
// Status column.
//
// What each look says about each state is unit-tested (`SessionRow.looks`,
// `SessionsRail.looks`, `list-look.test`). What only the real app can show is
// that the choice redraws the list behind the dialog and is there after a
// restart, that the list still WORKS in the two looks with no boxes (a click, a
// rename, a real drag, a fold), that no "working" look paints a box back, and
// that nothing runs over the edge of a project's card, however narrow.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  closeSettings,
  expectSaved,
  hookPoster,
  launchApp,
  LaunchedApp,
  openSettingsTab,
  tempProjectFolder,
  uiValue,
} from './fixtures/app';

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};

const rail = (w: Page): Locator => w.locator('nav');
const row = (w: Page, title: string): Locator =>
  w.locator('nav .rail-row').filter({ has: w.locator('[data-rail-title]').getByText(title, { exact: true }) });
const titles = (w: Page): Promise<string[]> => w.locator('nav .rail-row [data-rail-title]').allTextContents();

async function choose(w: Page, look: string): Promise<void> {
  const dialog = await openSettingsTab(w, 'appearance');
  await dialog.locator(`[data-list-look-option="${look}"]`).check();
  // at once, behind the open dialog
  await expect(rail(w)).toHaveAttribute('data-list-look', look);
  await closeSettings(w);
}

async function addSession(a: LaunchedApp): Promise<string> {
  const dir = tempProjectFolder();
  await a.app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
  }, dir);
  await a.window.getByRole('button', { name: '+ session' }).click();
  await expect(row(a.window, path.basename(dir))).toBeVisible({ timeout: 25_000 });
  return path.basename(dir);
}

/** a repository with one more worktree, open as a project, its session in the main folder */
async function openProject(a: LaunchedApp, repo: string): Promise<void> {
  const w = a.window;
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
}
function makeRepo(): { repo: string; tree: string } {
  const base = fs.realpathSync.native(tempProjectFolder());
  const repo = path.join(base, 'looks');
  const tree = path.join(base, 'looks-wt-one');
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/one-with-a-name-longer-than-the-list-is-wide', tree);
  return { repo, tree };
}

/** the list as wide as this, by its own handle */
async function widen(w: Page, to: number): Promise<void> {
  const nav = (await rail(w).boundingBox())!;
  const handle = (await w.getByTitle('Drag to resize the rail').boundingBox())!;
  const y = handle.y + handle.height / 2;
  await w.mouse.move(handle.x + handle.width / 2, y);
  await w.mouse.down();
  await w.mouse.move(nav.x + to, y, { steps: 8 });
  await w.mouse.up();
  await expect.poll(async () => Math.round((await rail(w).boundingBox())!.width)).toBe(to);
}

/** what runs past the right edge of the project's card, or of the list */
const over = (w: Page): Promise<string[]> =>
  w.evaluate(() => {
    const out: string[] = [];
    const list = document.querySelector('nav')!;
    const edge = list.getBoundingClientRect().right;
    for (const el of list.querySelectorAll<HTMLElement>('[data-project-card] *, [data-group-card] *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || getComputedStyle(el).position === 'fixed') continue;
      const limit = el.closest('[data-project-card]')?.getBoundingClientRect().right ?? edge;
      // the end of a name that is cut with "…" is not on screen
      const cut = (el.parentElement?.closest<HTMLElement>('[data-worktree-branch], [data-rail-title], [data-project-name]') ?? null) !== null;
      if (r.right > limit + 0.5 && !cut) out.push(`${el.tagName} "${(el.textContent ?? '').slice(0, 24)}" by ${(r.right - limit).toFixed(1)}`);
    }
    return out;
  });

test.describe('the look of the Sessions list (issue 2198)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('Boxed until you pick; a pick redraws the list at once and is there after a restart', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const first = a;
    const w = first.window;
    const title = path.basename(folder);
    await expect(row(w, title)).toBeVisible({ timeout: 25_000 });
    await expect(rail(w)).toHaveAttribute('data-list-look', 'boxed');
    await expect(rail(w)).toHaveAttribute('data-group-style', /.+/);
    const radius = (): Promise<string> => row(w, title).evaluate((e) => getComputedStyle(e).borderTopLeftRadius);
    expect(await radius()).toBe('7px');

    await choose(w, 'tree');
    expect(await radius()).toBe('0px');
    await expect(rail(w)).not.toHaveAttribute('data-group-style', /.*/);
    await choose(w, 'boxed');
    expect(await radius()).toBe('7px');
    await choose(w, 'column');
    await expectSaved(first.home, (ws) => uiValue(ws, 'sessionsListLook') === 'column', 'the Status column look');

    await first.close();
    a = await launchApp({ home: first.home });
    await expect(row(a.window, title)).toBeVisible({ timeout: 25_000 });
    await expect(rail(a.window)).toHaveAttribute('data-list-look', 'column');
    expect(await a.window.locator('nav .rail-row').first().evaluate((e) => getComputedStyle(e).borderTopLeftRadius)).toBe('0px');
  });

  for (const look of ['tree', 'column'] as const) {
    test(`${look}: select, rename, drag, fold, and a project's rows`, async () => {
      test.setTimeout(240_000);
      const { repo } = makeRepo();
      a = await launchApp({ seedFolder: repo });
      const w = a.window;
      await expect(row(w, 'looks')).toBeVisible({ timeout: 25_000 });
      await openProject(a, repo);
      const one = await addSession(a);
      const two = await addSession(a);
      await choose(w, look);

      // ── a group, filled by the row's own menu ──────────────────────────────
      await w.getByTitle('Create a persistent group').click();
      await expect(w.getByText('New group')).toBeVisible();
      for (const t of [one, two]) {
        await row(w, t).click({ button: 'right' });
        await w.locator('[data-move-item]:not([data-move-item="ungrouped"])').first().click();
      }
      const group = w.locator('nav [data-group-card][data-group-kind="group"]');
      await expect(group.locator('.rail-row')).toHaveCount(2);

      // ── select ─────────────────────────────────────────────────────────────
      await row(w, one).click();
      await expect(row(w, one)).toHaveAttribute('data-selected', 'true');
      await expect(row(w, two)).not.toHaveAttribute('data-selected', 'true');
      await expect(w.locator('.dv-active-tab')).toContainText(one);
      // Status column's arrow towards the workspace is on that row alone
      await expect(w.locator('nav [data-row-notch]')).toHaveCount(look === 'column' ? 1 : 0);

      // ── rename ─────────────────────────────────────────────────────────────
      await row(w, two).locator('[data-rail-title]').dblclick();
      await w.locator('nav input:focus').fill('renamed');
      await w.locator('nav input:focus').press('Enter');
      await expect(row(w, 'renamed')).toBeVisible();

      // ── a real drag: the line says where, and that is where it lands ────────
      const names = async (): Promise<string[]> => group.locator('[data-rail-title]').allTextContents();
      expect(await names()).toEqual([one, 'renamed']);
      await group.scrollIntoViewIfNeeded();
      const from = (await row(w, 'renamed').boundingBox())!;
      await w.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await w.mouse.down();
      await w.mouse.move(from.x + from.width / 2 + 4, from.y + from.height / 2 - 8, { steps: 4 });
      const to = (await row(w, one).boundingBox())!;
      await w.mouse.move(to.x + to.width / 2, to.y + 4, { steps: 12 });
      await w.mouse.move(to.x + to.width / 2 + 1, to.y + 4);
      const line = w.locator('nav [data-drop-line="before"]');
      await expect(line).toHaveCount(1);
      const drawn = (await line.boundingBox())!;
      expect(drawn.height).toBe(2);
      expect(Math.abs(drawn.y - to.y)).toBeLessThan(3);
      await w.mouse.up();
      await expect.poll(names).toEqual(['renamed', one]);
      await expect(w.locator('nav [data-drop-line]')).toHaveCount(0);

      // ── the row's buttons are out of sight, and there for pointer and key ───
      const actions = row(w, 'looks').locator('[data-row-actions]');
      await w.mouse.move(700, 400);
      await expect(actions).toHaveCSS('opacity', '0');
      await row(w, 'looks').hover();
      await expect(actions).toHaveCSS('opacity', '1');
      await w.mouse.move(700, 400);
      await expect(actions).toHaveCSS('opacity', '0');
      await row(w, 'looks').getByTitle('Close session').focus();
      await w.keyboard.press('Shift+Tab');
      await w.keyboard.press('Tab');
      await expect(actions).toHaveCSS('opacity', '1');

      // ── fold a worktree and a group, and open them again ────────────────────
      const main = w.locator('nav [data-project-worktree]').first();
      await main.locator('[data-worktree-toggle]').click();
      await expect(main.locator('[data-worktree-rows]')).toBeHidden();
      await expect(main.locator('[data-worktree-line] [data-worktree-branch]')).toContainText('main');
      await expect(main.locator('[data-worktree-folded-line]')).toContainText('looks');
      await main.locator('[data-worktree-toggle]').click();
      await expect(row(w, 'looks')).toBeVisible();
      await group.locator('[data-rail-group-chevron]').click();
      await expect(row(w, one)).toBeHidden();
      await group.locator('[data-rail-group-chevron]').click();
      await expect(row(w, one)).toBeVisible();
      expect(await titles(w)).toEqual(['looks', 'renamed', one]);

      // ── nothing runs over an edge, at any width, with wider text too ────────
      const wider = await w.addStyleTag({ content: 'nav * { letter-spacing: 0.55px !important }' });
      for (const px of [286, 240, 200]) {
        await widen(w, px);
        expect(await over(w), `${px} px, wider text`).toEqual([]);
      }
      await wider.evaluate((el) => (el as Element).remove());
      expect(await over(w), '200 px').toEqual([]);
    });

    // The Boxed list has the whole gesture (`rail-drag-autoscroll`); this is that
    // the edges of the list still scroll it, and the line still says where.
    test(`${look}: a drag that rests at the bottom edge scrolls the list, and lands on a group that was off screen`, async () => {
      test.setTimeout(240_000);
      a = await launchApp({ seedFolder: tempProjectFolder() });
      const w = a.window;
      await expect(w.locator('nav .rail-row').first()).toBeVisible({ timeout: 25_000 });
      await choose(w, look);
      await a.app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setContentSize(win.getContentSize()[0], 520);
      });
      const list = w.locator('nav .rail-scroll');
      const left = (): Promise<number> => list.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
      const heads = w.locator('nav [data-group-card][data-group-kind="group"] [data-group-head]');
      const order = (): Promise<string[]> => heads.evaluateAll((els) => els.map((el) => el.getAttribute('data-group-head') ?? ''));
      for (let made = 1; made <= 40; made++) {
        await w.getByTitle('Create a persistent group').click();
        await expect(heads).toHaveCount(made);
        await list.evaluate((el) => (el.scrollTop = 0));
        if ((await left()) >= 220) break;
      }
      expect(await left()).toBeGreaterThanOrEqual(220);

      const ids = await order();
      const last = w.locator('nav [data-group-card][data-group-kind="group"]').last();
      const box = (await list.boundingBox())!;
      const x = box.x + box.width / 2;
      const grip = (await w.locator(`nav [data-group-head="${ids[0]}"] [data-rail-group-toggle]`).boundingBox())!;
      await w.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await w.mouse.down();
      await w.mouse.move(grip.x + grip.width / 2 + 4, grip.y + grip.height / 2 + 8, { steps: 4 });
      await w.mouse.move(x, box.y + box.height - 3, { steps: 10 });
      // the pointer rests, and the list runs to its end
      await expect.poll(left, { timeout: 15_000 }).toBeLessThanOrEqual(1);
      const to = (await last.boundingBox())!;
      const y = to.y + to.height - Math.min(6, to.height / 4);
      await w.mouse.move(x, y, { steps: 6 });
      await w.mouse.move(x + 1, y);
      await expect(last.locator('[data-group-drop-line="after"]')).toHaveCount(1);
      await w.mouse.up();
      await expect.poll(order).toEqual([...ids.slice(1), ids[0]]);
      await expect(w.locator('nav [data-group-drop-line]')).toHaveCount(0);
    });

    test(`${look}: a busy row has its ring and no box, whichever "working" look is set; one that needs you has a mark`, async () => {
      test.setTimeout(180_000);
      const folder = tempProjectFolder();
      a = await launchApp({ seedFolder: folder });
      const w = a.window;
      const title = path.basename(folder);
      await expect(row(w, title)).toBeVisible({ timeout: 25_000 });
      const other = await addSession(a); // in front, so the row under test is not the open one
      await choose(w, look);
      const post = await hookPoster(a, 2);
      await post(title, { hook_event_name: 'UserPromptSubmit' });
      const r = row(w, title);
      await expect(r).toHaveAttribute('data-session-status', 'working', { timeout: 15_000 });
      await expect(row(w, other)).toBeVisible();

      const paint = () =>
        r.evaluate((el) => {
          const cs = getComputedStyle(el);
          const after = getComputedStyle(el, '::after');
          const ring = el.querySelector<HTMLElement>('.ai-badge .status-ring')!;
          return {
            background: cs.backgroundColor,
            image: cs.backgroundImage,
            outline: cs.outlineStyle,
            shadow: cs.boxShadow,
            after: [after.backgroundImage, after.boxShadow, after.animationName],
            ring: getComputedStyle(ring).display !== 'none' && ring.getBoundingClientRect().width > 0,
          };
        });
      for (const working of ['glow', 'marquee', 'fill', 'shimmer', 'strip', 'bars']) {
        const dialog = await openSettingsTab(w, 'appearance');
        await dialog.locator(`[data-working-look-choice="${working}"]`).check();
        await closeSettings(w);
        await w.mouse.move(700, 400);
        await expect
          .poll(paint, { message: working })
          .toEqual({ background: 'rgba(0, 0, 0, 0)', image: 'none', outline: 'none', shadow: 'none', after: ['none', 'none', 'none'], ring: true });
      }
      // the state is said: in the row, or in its tooltip and to a screen reader
      const word = r.locator('[data-rail-state]');
      await expect(word).toHaveText('working');
      expect((await word.boundingBox())!.width > 5).toBe(look === 'tree');
      if (look === 'column') await expect(r).toHaveAttribute('title', /working/);
      await expect(r.locator('.rail-row-open')).toHaveAttribute('aria-label', /working/);

      // asked something: a mark, a bold name, and the ask on a line of its own
      await post(title, { hook_event_name: 'Notification', message: 'Claude needs input to continue' });
      await expect(r).toHaveAttribute('data-needs-you', 'true', { timeout: 15_000 });
      const mark = r.locator('[data-need-mark="question"]');
      await expect(mark).toBeVisible();
      await expect(r.locator('[data-rail-title]')).toHaveCSS('font-weight', '700');
      const name = (await r.locator('[data-rail-title]').boundingBox())!;
      expect((await word.boundingBox())!.y).toBeGreaterThan(name.y + 8);
      const at = (await mark.boundingBox())!;
      const box = (await r.boundingBox())!;
      if (look === 'column') expect(at.x - box.x).toBeLessThan(1);
      else expect(at.x).toBeGreaterThan(name.x + name.width);
    });
  }
});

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
  pollAsync,
  tempProjectFolder,
  uiValue,
} from './fixtures/app';
import { makePm, startJob } from './fixtures/pm-job';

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

/**
 * The text this much wider. A letter is about 0.55em wide in these fonts, and
 * buttons do not inherit it. Linux's own fonts are some 5% wider than Windows',
 * and this comes on top of that there.
 */
const WIDTHS = [0, 5, 10, 16, 20];
const wider = (percent: number): string => `nav, nav * { letter-spacing: ${(percent * 0.0055).toFixed(4)}em !important }`;

interface Answer {
  ok: boolean;
  reason?: string;
}
interface Seams {
  __switchboardStartAsBefore: (caller: string, input: Record<string, unknown>) => Promise<Answer>;
  __switchboardPm: { addItems: (caller: string, input: Record<string, unknown>) => Answer };
}
/** the production path of a session starting another, without an AI */
async function start(a: LaunchedApp, from: string, args: Record<string, unknown>): Promise<void> {
  const r = await a.app.evaluate((_e, [id, input]) => (globalThis as unknown as Seams).__switchboardStartAsBefore(id, input), [from, args] as const);
  expect(r.ok, r.reason).toBe(true);
}
const liveOf = (a: LaunchedApp, title: string): Promise<{ cardId: string; liveId: string }> =>
  pollAsync(async () => {
    const cards = (await a.window.evaluate(() => window.switchboard.sessions.cards())) as Array<{ cardId: string; title: string; liveId?: string }>;
    const c = cards.find((x) => x.title === title);
    return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
  }, `no live session for "${title}"`);

/** is it drawn, all of it, with nothing over it and no part of it cut off? */
const seen = (l: Locator): Promise<boolean> =>
  l.evaluate((el) => {
    el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    const at = (x: number): boolean => {
      const hit = el.ownerDocument.elementFromPoint(x, r.top + r.height / 2);
      return !!hit && (el.contains(hit) || hit.contains(el));
    };
    const clear = [el, ...ancestors(el)].every((e) => getComputedStyle(e).opacity !== '0');
    return r.width > 4 && r.height > 4 && clear && at(r.left + 2) && at(r.right - 2);
    function ancestors(e: Element): Element[] {
      return e.parentElement ? [e.parentElement, ...ancestors(e.parentElement)] : [];
    }
  });
/** a name is whole, or is cut with an ellipsis and has all the room its line has left, and enough to know it by */
const nameRoom = (r: Locator): Promise<string[]> =>
  r.evaluate((rowEl) => {
    const el = rowEl.querySelector<HTMLElement>('[data-rail-title]')!;
    if (el.scrollWidth <= el.clientWidth) return [];
    const out: string[] = [];
    const style = getComputedStyle(el);
    if (style.textOverflow !== 'ellipsis' || style.overflowX !== 'hidden') out.push('cut with no ellipsis');
    const me = el.getBoundingClientRect();
    if (me.width < 48) out.push(`only ${me.width.toFixed(1)} px of it`);
    const line = rowEl.querySelector('[data-row-line]')!;
    let end = line.getBoundingClientRect().right;
    for (const part of line.querySelectorAll('[data-rail-state], [data-row-tail] > *, [data-pm-tag], .pm-item-id')) {
      const b = part.getBoundingClientRect();
      if (b.width > 1 && b.left >= me.right - 1 && b.top < me.bottom - 4 && b.bottom > me.top + 4) end = Math.min(end, b.left);
    }
    if (end - me.right > 7) out.push(`${(end - me.right).toFixed(1)} px beside it is empty`);
    return out;
  });
/** where its words begin, whatever padding is in front of them */
const textStart = (l: Locator): Promise<number> =>
  l.evaluate((el) => {
    const range = el.ownerDocument.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().left;
  });

/** with the pointer on it: what in it can be clicked, and has any part under its buttons */
async function underButtons(w: Page, scope: Locator, strip: string): Promise<string[]> {
  await w.mouse.move(700, 400);
  await scope.scrollIntoViewIfNeeded();
  await scope.hover({ position: { x: 60, y: 8 } });
  await expect(scope.locator(strip)).toHaveCSS('opacity', '1');
  await expect(scope.locator(strip)).toHaveCSS('pointer-events', 'auto');
  return scope.evaluate((el, buttons) => {
    const out: string[] = [];
    const own = el.querySelector(buttons)!;
    for (const b of own.querySelectorAll('button')) {
      const r = b.getBoundingClientRect();
      const hit = el.ownerDocument.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      if (!b.contains(hit)) out.push(`the button "${b.getAttribute('aria-label')}" itself is covered`);
    }
    const parts = '[data-dismiss-waiting], [data-started-by], [data-worktree-notes], button[data-worktree-pr]';
    for (const part of el.querySelectorAll<HTMLElement>(parts)) {
      const r = part.getBoundingClientRect();
      if (r.width === 0) continue;
      for (const fx of [0.02, 0.25, 0.5, 0.75, 0.98])
        for (const fy of [0.15, 0.5, 0.85]) {
          const hit = el.ownerDocument.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
          if (!part.contains(hit)) out.push(`"${part.textContent}" at ${fx}, ${fy}`);
        }
    }
    return out;
  }, strip);
}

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
      // the session, and the project's PM
      await expect(main.locator('[data-worktree-folded-line]')).toContainText('2 sessions');
      await main.locator('[data-worktree-toggle]').click();
      await expect(row(w, 'looks')).toBeVisible();
      await group.locator('[data-rail-group-chevron]').click();
      await expect(row(w, one)).toBeHidden();
      await group.locator('[data-rail-group-chevron]').click();
      await expect(row(w, one)).toBeVisible();
      expect(await titles(w)).toEqual(['PM: looks', 'looks', 'renamed', one]);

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

    test(`${look}: "waiting for you" can be clicked to its last letter, with the buttons up and Remote Control on`, async () => {
      test.setTimeout(240_000);
      const folder = tempProjectFolder();
      a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
      const w = a.window;
      const title = path.basename(folder);
      await expect(row(w, title)).toBeVisible({ timeout: 25_000 });
      const asked: string[] = [];
      w.on('dialog', (d) => {
        asked.push(d.message());
        void d.dismiss();
      });
      const other = await addSession(a); // in front, so the row under test is not the open one
      await choose(w, look);
      const { cardId, liveId } = await liveOf(a, title);
      const send = (text: string): Promise<unknown> =>
        w.evaluate(([id, t]) => window.switchboard.sessions.submitPrompt(id, t, undefined, true), [liveId, text] as const);
      await send('hello');
      const r = row(w, title);
      const word = r.locator('[data-dismiss-waiting="row"]');
      await expect(word).toHaveText('waiting for you', { timeout: 30_000 });
      await w.evaluate(([id, name]) => window.switchboard.sessions.setRemoteControl(id, true, name), [liveId, title] as const);
      // the phone is a promise: there without a pointer on the row
      const phone = r.getByTestId('remote-control-badge');
      await expect(phone).toHaveAttribute('data-remote-state', 'on', { timeout: 15_000 });
      await w.mouse.move(700, 400);
      await expect(r.locator('[data-row-actions]')).toHaveCSS('opacity', '0');
      expect(await seen(phone)).toBe(true);

      for (const wide of WIDTHS) {
        const style = wide ? await w.addStyleTag({ content: wider(wide) }) : null;
        for (const px of [286, 240, 200]) {
          await widen(w, px);
          const at = `${px} px${wide ? `, text ${wide}% wider` : ''}`;
          expect(await underButtons(w, r, '[data-row-actions]'), at).toEqual([]);
          expect(await over(w), at).toEqual([]);
        }
        await style?.evaluate((el) => (el as Element).remove());
      }

      // the last letters, twice: the word goes, and no button has come to where it was
      await widen(w, 286);
      await r.hover({ position: { x: 60, y: 8 } });
      await expect(r.locator('[data-row-actions]')).toHaveCSS('opacity', '1');
      const at = (await word.boundingBox())!;
      const [x, y] = [at.x + at.width - 3, at.y + at.height / 2];
      await w.mouse.move(x, y, { steps: 4 });
      await w.waitForTimeout(300); // the buttons take a moment to be there for a click
      await w.mouse.click(x, y);
      await expect(r).not.toHaveAttribute('data-wait-state', /./);
      await expect(r.locator('[data-rail-state]')).toHaveText('calm');
      await expect(w.locator('.dv-active-tab')).toContainText(other);
      await w.waitForTimeout(300);
      await w.mouse.click(x, y);
      await expect(row(w, title)).toBeVisible();
      expect(asked).toEqual([]);
      expect((await liveOf(a, title)).cardId).toBe(cardId);

      // ── working: one hint on hover, with the state and the last prompt in it ──
      await row(w, other).locator('[data-rail-title]').click();
      await send('!hang');
      await expect(r).toHaveAttribute('data-session-status', 'working', { timeout: 15_000 });
      await w.mouse.move(700, 400);
      // ...while the text of the session in front scrolls all the time
      await w.evaluate(() => {
        const feed = document.body.appendChild(document.createElement('div'));
        feed.id = 'scrolling';
        feed.style.cssText = 'position: fixed; inset: auto 0 0 auto; width: 40px; height: 40px; overflow: auto';
        feed.appendChild(document.createElement('div')).style.height = '90000px';
        feed.addEventListener('scroll', () => (feed.dataset.scrolls = String(Number(feed.dataset.scrolls ?? 0) + 1)));
        setInterval(() => (feed.scrollTop += 5), 40);
      });
      await r.locator('[data-rail-title]').hover();
      const hint = w.getByTestId('last-prompt-hover');
      await expect(hint).toContainText('!hang', { timeout: 5_000 });
      const scrolls = (): Promise<number> => w.locator('#scrolling').evaluate((el) => Number(el.dataset.scrolls));
      const before = await scrolls();
      await expect.poll(scrolls).toBeGreaterThan(before + 5);
      await expect(hint).toBeVisible();
      if (look === 'column') await expect(hint.locator('[data-last-prompt-says]')).toHaveText('working');
      expect(await r.getAttribute('title')).toBeNull();
      await expect(r.locator('.rail-row-open')).toHaveAttribute('aria-label', /working/);
    });

    test(`${look}: a tap at the end of a row does not hit a button nobody can see`, async () => {
      test.setTimeout(120_000);
      const folder = tempProjectFolder();
      a = await launchApp({ seedFolder: folder });
      const w = a.window;
      const title = path.basename(folder);
      await expect(row(w, title)).toBeVisible({ timeout: 25_000 });
      const other = await addSession(a);
      await choose(w, look);
      const asked: string[] = [];
      w.on('dialog', (d) => {
        asked.push(d.message());
        void d.dismiss();
      });
      await w.mouse.move(700, 400);
      const r = row(w, title);
      const close = (await r.getByTitle('Close session').boundingBox())!;
      const point = { x: close.x + close.width / 2, y: close.y + close.height / 2 };
      const cdp = await w.context().newCDPSession(w);
      const tap = async (on: { x: number; y: number }): Promise<void> => {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [on] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      };
      await tap(point);
      // it opened the session, as a tap anywhere else on the row does
      await expect(r).toHaveAttribute('data-selected', 'true');
      expect(asked).toEqual([]);
      await expect(r).toBeVisible();

      // a tap on "waiting for you" takes the word away, and the row is as any other after it
      await row(w, other).locator('[data-rail-title]').click();
      await (await hookPoster(a))(title, { hook_event_name: 'Stop' });
      const word = r.locator('[data-dismiss-waiting="row"]');
      await expect(word).toHaveText('waiting for you', { timeout: 15_000 });
      const at = (await word.boundingBox())!;
      await tap({ x: at.x + at.width / 2, y: at.y + at.height / 2 });
      await expect(r).not.toHaveAttribute('data-wait-state', /./);
      expect(await r.getAttribute('data-actions-held')).toBeNull();
      await expect(row(w, other)).toHaveAttribute('data-selected', 'true');
      expect(asked).toEqual([]);
    });

    test(`${look}: what a started session reported is on its row and on its starter's`, async () => {
      test.setTimeout(150_000);
      const { repo, tree } = makeRepo();
      a = await launchApp({ seedFolder: repo, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' } });
      const w = a.window;
      await expect(row(w, 'looks')).toBeVisible({ timeout: 25_000 });
      await choose(w, look);
      const boss = await liveOf(a, 'looks');
      const outcomes = ['done', 'failed', 'blocked'] as const;
      for (const outcome of outcomes) {
        await start(a, boss.liveId, { folder: tree, prompt: 'go', name: `it ${outcome}` });
        await expect(row(w, `it ${outcome}`)).toBeVisible({ timeout: 25_000 });
      }
      await expect(w.locator('nav [data-started-reported]:not([data-started-reported=""])')).toHaveCount(0);
      for (const outcome of outcomes) {
        const { liveId } = await liveOf(a, `it ${outcome}`);
        await a.app.evaluate(
          (_e, [id, o]) => (globalThis as unknown as { __switchboardWorkerReport: (c: string, o: string, s: string) => unknown }).__switchboardWorkerReport(id, o, 'x'),
          [liveId, outcome] as const
        );
      }
      for (const outcome of outcomes) {
        const said = row(w, `it ${outcome}`).locator(`[data-started-state="${outcome}"]`);
        await expect(said).toHaveText(`reported ${outcome}`, { timeout: 15_000 });
        expect(await seen(said), outcome).toBe(true);
        const count = row(w, 'looks').locator(`[data-started-count="${outcome}"]`);
        await expect(count).toHaveText(`1 ${outcome}`);
        expect(await seen(count), outcome).toBe(true);
      }
      // and the word goes to the starter, as the whole line does in Boxed
      await row(w, 'it done').locator('[data-rail-title]').click();
      await expect(row(w, 'it done')).toHaveAttribute('data-selected', 'true');
      await row(w, 'it done').locator('[data-started-state="done"]').click();
      await expect(row(w, 'looks')).toHaveAttribute('data-selected', 'true');
    });

    test(`${look}: a PM session's workers: the notes button, the item, the stage and the name, down to 200 px`, async () => {
      test.setTimeout(180_000);
      const { repo } = makeRepo();
      a = await launchApp({
        seedFolder: repo,
        env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' },
      });
      const w = a.window;
      await expect(row(w, 'looks')).toBeVisible({ timeout: 25_000 });
      await makePm(a, (await liveOf(a, 'looks')).cardId);
      await openProject(a, repo);
      await w.evaluate(async () => {
        const [p] = await window.switchboard.projects.list();
        await window.switchboard.projects.configure(p.id, { copyFiles: ['.claude/.env'] });
      });
      await choose(w, look);
      const boss = await liveOf(a, 'looks');
      await startJob(a, boss, { words: 'Two tickets', atOnce: 3 });
      const items = [{ id: '#2198', title: 'One' }, { id: '#2199', title: 'Two' }];
      const added = await a.app.evaluate(
        (_e, [id, list]) => (globalThis as unknown as Seams).__switchboardPm.addItems(id, { items: list }),
        [boss.liveId, items] as const
      );
      expect(added.ok, added.reason).toBe(true);
      await start(a, boss.liveId, { branch: 'feature/one', prompt: 'go', name: 'Ticket one', item: '#2198' });
      const one = row(w, 'Ticket one');
      await expect(one.locator('[data-worktree-notes]')).toBeVisible({ timeout: 30_000 });
      const folder = await w.evaluate(async () => (await window.switchboard.projects.jobs())[0].path);
      await start(a, boss.liveId, { folder, prompt: 'go', name: 'Working one', item: '#2199' });
      const busy = row(w, 'Working one');
      await expect(busy).toHaveAttribute('data-session-status', 'waiting', { timeout: 30_000 });
      const worker = await liveOf(a, 'Working one');
      await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!hang', undefined, true), worker.liveId);
      await expect(busy).toHaveAttribute('data-session-status', 'working', { timeout: 30_000 });
      await expect(one).toHaveAttribute('data-session-status', 'waiting', { timeout: 30_000 });

      // both items stand at the same stage, and only one of the sessions works
      const word = (r: Locator): Locator => r.locator('[data-rail-state]');
      if (look === 'column') {
        const stage = await word(one).textContent();
        expect(stage).toMatch(/^stage: /);
        await expect(word(busy)).toHaveText(stage!);
        await w.mouse.move(700, 400);
        await one.locator('[data-rail-title]').hover();
        await expect(w.locator('[data-last-prompt-says]')).toHaveText(/waiting for you/, { timeout: 5_000 });
        await w.mouse.move(700, 400);
        await busy.locator('[data-rail-title]').hover();
        await expect(w.locator('[data-last-prompt-says]')).toHaveText(/working/, { timeout: 5_000 });
      }

      for (const wide of WIDTHS) {
        const style = wide ? await w.addStyleTag({ content: wider(wide) }) : null;
        for (const px of [286, 240, 200]) {
          const at = `${px} px${wide ? `, text ${wide}% wider` : ''}`;
          await widen(w, px);
          expect(await over(w), at).toEqual([]);
          expect(await underButtons(w, one, '[data-row-actions]'), at).toEqual([]);
          for (const r of [one, busy]) {
            expect(await nameRoom(r), `${at}: the name`).toEqual([]);
            // the number shares its line: with the name, or under it with the word
            const id = (await r.locator('[data-pm-item]').boundingBox())!;
            const beside = [];
            for (const part of ['[data-rail-title]', '[data-rail-state]']) {
              const b = (await r.locator(part).boundingBox())!;
              if (id.y + id.height / 2 > b.y && id.y + id.height / 2 < b.y + b.height) beside.push(part);
            }
            expect(beside, `${at}: what the number stands beside`).not.toEqual([]);
          }
          const badge = (await one.locator('[data-worktree-notes]').boundingBox())!;
          for (const part of ['[data-rail-title]', '[data-rail-state]', '.ai-badge']) {
            const b = (await one.locator(part).first().boundingBox())!;
            expect(badge.y, `${at}: notes under ${part}`).toBeGreaterThanOrEqual(b.y + b.height - 1);
          }
        }
        await style?.evaluate((el) => (el as Element).remove());
      }
    });

    test(`${look}: a stage with a long name of the user's own ends in an ellipsis, and the box on hover has all of it`, async () => {
      test.setTimeout(150_000);
      const { repo, tree } = makeRepo();
      a = await launchApp({
        seedFolder: repo,
        env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' },
      });
      const w = a.window;
      await expect(row(w, 'looks')).toBeVisible({ timeout: 25_000 });
      await makePm(a, (await liveOf(a, 'looks')).cardId);
      await openProject(a, repo);
      await choose(w, look);
      const boss = await liveOf(a, 'looks');
      const stage = 'Waiting for review by two';
      await w.evaluate(async (long) => {
        const { stageTemplates } = await window.switchboard.pm.getSettings();
        await window.switchboard.pm.setSettings({ stageTemplates: [...stageTemplates, { id: 'long', name: 'Long', stages: ['Queued', long, 'Done'] }] });
      }, stage);
      await startJob(a, boss, { words: 'One ticket', templateId: 'long', atOnce: 1 });
      const added = await a.app.evaluate(
        (_e, id) => (globalThis as unknown as Seams).__switchboardPm.addItems(id, { items: [{ id: '#2198', title: 'One' }] }),
        boss.liveId
      );
      expect(added.ok, added.reason).toBe(true);
      await start(a, boss.liveId, { folder: tree, prompt: 'go', name: 'Ticket one', item: '#2198' });
      const one = row(w, 'Ticket one');
      const says = `${look === 'column' ? 'stage: ' : ''}${stage.toLowerCase()}`;
      const word = one.locator('[data-rail-state]');
      await expect(word).toHaveText(new RegExp(`^${says}$`, 'i'), { timeout: 30_000 });

      const cut: string[] = [];
      for (const wide of WIDTHS) {
        const style = wide ? await w.addStyleTag({ content: wider(wide) }) : null;
        for (const px of [286, 240, 200]) {
          const at = `${px} px${wide ? `, text ${wide}% wider` : ''}`;
          await widen(w, px);
          await w.mouse.move(700, 400);
          expect(await over(w), at).toEqual([]);
          const seenIt = await word.evaluate((el) => {
            const line = el.closest('[data-row-line]')!.getBoundingClientRect();
            const style = getComputedStyle(el);
            return {
              inside: el.getBoundingClientRect().right <= line.right + 0.5,
              lines: Math.round(el.getBoundingClientRect().height / parseFloat(style.lineHeight)),
              ends: el.scrollWidth <= el.clientWidth || style.textOverflow === 'ellipsis',
              cut: el.scrollWidth > el.clientWidth,
              px: el.clientWidth,
            };
          });
          expect(seenIt, at).toMatchObject({ inside: true, lines: 1, ends: true });
          expect(seenIt.px, at).toBeGreaterThan(48);
          if (seenIt.cut) cut.push(at);
        }
        await style?.evaluate((el) => (el as Element).remove());
      }
      // somewhere it was too long, or this has shown nothing
      expect(cut.length).toBeGreaterThan(0);
      await one.locator('[data-rail-title]').hover();
      await expect(w.locator('[data-last-prompt-says]')).toContainText(new RegExp(`stage: ${stage}`, 'i'), { timeout: 5_000 });
    });

    test(`${look}: the notes of a worktree are clear of the heading's buttons, open and folded, down to 200 px`, async () => {
      test.setTimeout(150_000);
      const { repo } = makeRepo();
      a = await launchApp({ seedFolder: repo, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' } });
      const w = a.window;
      await expect(row(w, 'looks')).toBeVisible({ timeout: 25_000 });
      await openProject(a, repo);
      await w.evaluate(async () => {
        const [p] = await window.switchboard.projects.list();
        await window.switchboard.projects.configure(p.id, { copyFiles: ['.claude/.env'] });
      });
      await choose(w, look);
      const boss = await liveOf(a, 'looks');
      await start(a, boss.liveId, { branch: 'feature/one', prompt: 'go', name: 'Ticket one' });
      const box = w.locator('nav [data-project-worktree]').filter({ has: w.locator('[data-worktree-notes]') });
      await expect(box).toHaveCount(1, { timeout: 30_000 });
      const folder = (await box.getAttribute('data-project-worktree'))!;
      await a.app.evaluate(
        ({ ipcMain }, at) => {
          const numbers = { path: at, base: 'main', ahead: 128, behind: 36, added: 13400, removed: 3380, unpushed: null };
          const pr = { number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', draft: true };
          ipcMain.removeHandler('projects:worktreeStats');
          ipcMain.handle('projects:worktreeStats', (_e, projectId: string) => ({ projectId, hasRemote: true, base: 'main', worktrees: [numbers] }));
          ipcMain.removeHandler('projects:worktreePrs');
          ipcMain.handle('projects:worktreePrs', (_e, projectId: string) => ({ projectId, branches: { 'feature/one': pr } }));
        },
        folder
      );
      await w.evaluate(() => void window.dispatchEvent(new Event('focus')));
      await expect(box.locator('button[data-worktree-pr]')).toBeVisible({ timeout: 15_000 });
      const head = box.locator('[data-worktree-head]');
      for (const wide of WIDTHS) {
        const style = wide ? await w.addStyleTag({ content: wider(wide) }) : null;
        for (const px of [286, 240, 200]) {
          await widen(w, px);
          for (const turn of [0, 1]) {
            const open = await box.locator('[data-worktree-toggle]').getAttribute('aria-expanded');
            const at = `${px} px${wide ? `, text ${wide}% wider` : ''}, open: ${open}, ${turn}`;
            expect(await underButtons(w, head, '[data-worktree-buttons]'), at).toEqual([]);
            expect(await over(w), at).toEqual([]);
            expect(await seen(box.locator('[data-worktree-notes]')), at).toBe(true);
            await box.locator('[data-worktree-toggle]').click();
          }
        }
        await style?.evaluate((el) => (el as Element).remove());
      }
    });

    test(`${look}: a pull request's link is clear of the heading's buttons, and a removal says how it stands`, async () => {
      test.setTimeout(180_000);
      const { repo, tree } = makeRepo();
      const half = path.join(path.dirname(repo), 'looks-wt-half');
      git(repo, 'worktree', 'add', '-q', '-b', 'feat/half', half);
      fs.unlinkSync(path.join(half, '.git'));
      a = await launchApp({ seedFolder: repo });
      const w = a.window;
      await expect(row(w, 'looks')).toBeVisible({ timeout: 25_000 });
      const draft = { number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', draft: true };
      await a.app.evaluate(
        ({ ipcMain }, [at, pr]) => {
          const numbers = { path: at, base: 'main', ahead: 12, behind: 3, added: 5, removed: 1, unpushed: 1 };
          ipcMain.removeHandler('projects:worktreeStats');
          ipcMain.handle('projects:worktreeStats', (_e, projectId: string) => ({ projectId, hasRemote: true, base: 'main', worktrees: [numbers] }));
          ipcMain.removeHandler('projects:worktreePrs');
          ipcMain.handle('projects:worktreePrs', (_e, projectId: string) => ({ projectId, branches: { 'feat/one-with-a-name-longer-than-the-list-is-wide': pr } }));
        },
        [tree, draft] as const
      );
      await openProject(a, repo);
      await choose(w, look);
      await w.evaluate(() => void window.dispatchEvent(new Event('focus')));
      const box = w.locator('nav [data-project-worktree]').filter({ has: w.locator('button[data-worktree-pr]') });
      await expect(box).toHaveCount(1, { timeout: 15_000 });
      const says = w.locator('nav [data-worktree-half]');
      await expect(says).toBeVisible({ timeout: 15_000 });

      const name = w.locator('nav [data-project-worktree]').filter({ has: w.locator('[data-worktree-half]') }).locator('[data-worktree-branch]');
      for (const found of [true, false]) {
        if (!found) {
          // a worktree the app made has nothing after the link
          await box.locator('[data-worktree-found]').evaluate((el) => {
            (el as HTMLElement).style.display = 'none';
            el.removeAttribute('data-worktree-found');
          });
        }
        for (const wide of WIDTHS) {
          const style = wide ? await w.addStyleTag({ content: wider(wide) }) : null;
          for (const px of [286, 240, 200]) {
            const at = `${px} px${wide ? `, text ${wide}% wider` : ''}${found ? ', found' : ''}`;
            await widen(w, px);
            expect(await underButtons(w, box.locator('[data-worktree-head]'), '[data-worktree-buttons]'), at).toEqual([]);
            expect(await over(w), at).toEqual([]);
            // under its branch, not at the edge of the card
            expect(Math.abs((await textStart(says)) - (await textStart(name))), at).toBeLessThan(look === 'tree' ? 22 : 3);
          }
          await style?.evaluate((el) => (el as Element).remove());
        }
      }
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

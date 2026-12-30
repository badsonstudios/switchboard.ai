// The Plain sessions section folds at a click on its heading (issue 2374), in the
// real app. What it counts, and how it does without projects, is
// `SessionsRail.plain-fold.test.tsx`'s. What only the real app can show: that it
// is folded after a restart, that folding stops nothing and moves no number key,
// that Tab and Enter reach it, that Needs you still has a session that asks, and
// that the folded line fits in the three looks, down to the narrowest list.
import fs from 'fs';
import path from 'path';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { closeSettings, expectSaved, launchApp, type LaunchedApp, openSettingsTab, streamPrompter, uiValue } from './fixtures/app';
import { FULL_ENV, type FullList, LONG, PLAIN, savedFullList, STORE } from './fixtures/full-list';
import { teardown, tempProjectFolder } from './fixtures/stream-session';
import { MOD, pick, project, rail } from './fixtures/two-projects';

test.afterAll(async () => teardown());

test.describe('folding the plain sessions (issue 2374)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  /** the sessions in no project, in the order of the list */
  const NAMES = PLAIN.filter((p) => !p.at && !p.under).map((p) => p.name);
  const open = async (full: FullList): Promise<Page> => {
    a = await launchApp({ home: full.home, env: FULL_ENV });
    await expect(project(a.window, STORE)).toBeVisible({ timeout: 25_000 });
    return a.window;
  };
  const heading = (w: Page): Locator => rail(w).locator('[data-plain-heading]');
  const toggle = (w: Page): Locator => heading(w).getByRole('heading', { level: 2 }).getByRole('button', { name: /^Plain sessions · \d+$/ });
  const says = (w: Page): Locator => heading(w).locator('[data-plain-summary]');
  /** the rows under the heading that are in sight */
  const rows = (w: Page): Promise<(string | null)[]> =>
    rail(w)
      .locator('[data-rail-body] [data-rail-title]')
      .evaluateAll((els) => els.filter((e) => e.checkVisibility()).map((e) => e.textContent));
  const inFront = (w: Page, id: string): Locator => rail(w).locator(`[data-rail-open="${id}"][aria-current="true"]`);
  const liveIds = (w: Page): Promise<string[]> =>
    w.evaluate(async () => (await window.switchboard.sessions.cards()).flatMap((c) => (c.liveId ? [c.liveId] : [])));

  test('a click folds it to one line and stops nothing; it is so after a restart; the keys, the numbers, a new session and one that asks', async () => {
    test.setTimeout(180_000);
    const full = await savedFullList();
    let w = await open(full);
    await expect.poll(() => rows(w), { timeout: 15_000 }).toEqual(NAMES);
    // one of them runs, and is on screen
    const photos = full.id('Old photos');
    await rail(w).locator(`[data-rail-open="${photos}"]`).click();
    await expect(inFront(w, photos)).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => (await liveIds(w)).length, { timeout: 20_000 }).toBeGreaterThan(0);
    const before = await liveIds(w);
    // which session a number goes to now: one in no project can stand under one of a
    // project, so the first of these need not be number 1
    const front = w.locator('.dv-active-group .dv-active-tab');
    const goesTo = new Map<number, string>();
    for (const n of [3, 6]) {
      await w.keyboard.press(`${MOD}+${n}`);
      await expect(front).not.toContainText(goesTo.get(3) ?? 'Old photos', { timeout: 15_000 });
      const name = await rail(w).locator('[data-rail-open][aria-current="true"] [data-rail-title]').textContent();
      expect(NAMES).toContain(name);
      goesTo.set(n, name!);
    }

    // ── the mouse, at the far end of the line ────────────────────────────────
    const box = (await heading(w).boundingBox())!;
    await w.mouse.click(box.x + box.width - 6, box.y + box.height / 2);
    await expect.poll(() => rows(w)).toEqual([]);
    await expect(toggle(w)).toHaveText(new RegExp(`Plain sessions · ${NAMES.length}$`));
    await expect(toggle(w)).toHaveAttribute('aria-expanded', 'false');
    await expect(rail(w).locator('[data-project-toggle][aria-expanded="true"]')).toHaveCount(4);
    expect(await liveIds(w)).toEqual(expect.arrayContaining(before));

    // ── a number goes where it went ──────────────────────────────────────────
    for (const [n, name] of goesTo) {
      await w.keyboard.press(`${MOD}+${n}`);
      await expect(front).toContainText(name, { timeout: 15_000 });
    }
    expect(await rows(w)).toEqual([]);

    // ── a new one: the number goes up, and it stays folded ───────────────────
    const dir = path.join(fs.realpathSync.native(tempProjectFolder()), 'garden');
    fs.mkdirSync(dir);
    await pick(a!, dir);
    await w.getByRole('button', { name: '+ session' }).click();
    await expect(toggle(w)).toHaveText(new RegExp(`Plain sessions · ${NAMES.length + 1}$`), { timeout: 25_000 });
    await expect(toggle(w)).toHaveAttribute('aria-expanded', 'false');

    // ── after a restart ──────────────────────────────────────────────────────
    await expectSaved(full.home, (ws) => (uiValue(ws, 'railCollapsed') as string[] | undefined)?.includes('plain-sessions') === true, 'the fold');
    await a!.close();
    w = await open(full);
    await expect(toggle(w)).toHaveText(new RegExp(`Plain sessions · ${NAMES.length + 1}$`));
    await expect(toggle(w)).toHaveAttribute('aria-expanded', 'false');
    expect(await rows(w)).toEqual([]);

    // ── Tab goes to it from what is before it in the list, and Enter opens and folds ──
    await project(w, 'mobile-app').locator('[data-project-toggle]').focus();
    for (let i = 0; i < 25 && !(await toggle(w).evaluate((e) => e === document.activeElement)); i++) await w.keyboard.press('Tab');
    await expect(toggle(w)).toBeFocused();
    await w.keyboard.press('Enter');
    await expect.poll(() => rows(w)).toEqual([...NAMES, 'garden']);
    await expect(toggle(w)).toBeFocused();

    // ── one that asks: the heading and Needs you both say it ─────────────────
    await rail(w).locator(`[data-rail-open="${photos}"]`).click();
    await expect(inFront(w, photos)).toBeVisible({ timeout: 15_000 });
    await streamPrompter(a!)('Old photos', '!ask1');
    await rail(w).locator(`[data-rail-open="${full.id('Recipe site')}"]`).click();
    await toggle(w).focus();
    await w.keyboard.press('Enter');
    await expect.poll(() => rows(w)).toEqual([]);
    await expect(says(w)).toHaveText('1 needs you', { timeout: 15_000 });
    await expect(rail(w).locator('[data-needs-you-block], [data-testid="needs-you"]').first()).toContainText('Old photos');
    // the words: to that session, and its row is in sight. By a double click: the first
    // click takes the words away, and the second must not fold the section again
    await says(w).getByText('1 needs you').dblclick();
    await expect(inFront(w, photos)).toBeVisible({ timeout: 15_000 });
    await expect(toggle(w)).toHaveAttribute('aria-expanded', 'true');
    await expect(says(w)).toHaveCount(0);

    // ── the list's menu ──────────────────────────────────────────────────────
    const menu = async (item: string): Promise<void> => {
      await rail(w).locator('[data-rail-list-menu]').click();
      await w.getByTestId('rail-list-menu').getByText(item, { exact: true }).click();
    };
    await menu('Collapse everything');
    await expect(toggle(w)).toHaveAttribute('aria-expanded', 'false');
    await expect(rail(w).locator('[data-project-toggle][aria-expanded="true"]')).toHaveCount(0);
    await menu('Expand everything');
    await expect(toggle(w)).toHaveAttribute('aria-expanded', 'true');
  });

  test('the folded line fits in every look, at the narrowest and as it opens, with letters wider than these', async () => {
    test.setTimeout(180_000);
    const full = await savedFullList();
    const w = await open(full);
    const say = streamPrompter(a!);
    for (const [name, words] of [
      ['Old photos', '!perm x.sh'],
      ['Router settings', '!ask1'],
      ['Tidy the downloads', '!exit 3'],
    ]) {
      await rail(w).locator(`[data-rail-open="${full.id(name)}"]`).click();
      await expect(inFront(w, full.id(name))).toBeVisible({ timeout: 15_000 });
      await say(name, words);
    }
    await expect(rail(w).locator('.rail-row[data-session-status="crashed"]')).toHaveCount(1, { timeout: 20_000 });
    // the rest of the list out of the way
    await rail(w).locator('[data-projects-toggle]').click();
    await toggle(w).click();
    await expect(says(w)).toHaveText('2 need you · 1 crashed', { timeout: 15_000 });

    /** what of the heading sticks out of the list, is in two pieces, or lies over something else in it */
    const wrong = (whole: boolean): Promise<string[]> =>
      rail(w).evaluate((list, inOnePiece) => {
        const out: string[] = [];
        const edge = list.getBoundingClientRect();
        const head = list.querySelector<HTMLElement>('[data-plain-heading]')!;
        const box = head.getBoundingClientRect();
        for (const el of head.querySelectorAll<HTMLElement>('*')) {
          if (el.closest('.calls-peek, svg') || !el.checkVisibility()) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0) continue;
          if (r.left < edge.left - 0.5 || r.right > edge.right + 0.5) out.push(`"${el.textContent}" sticks out`);
          if (r.top < box.top - 2 || r.bottom > box.bottom + 2) out.push(`"${el.textContent}" is outside its line`);
        }
        const parts = [...head.querySelectorAll<HTMLElement>('[data-plain-toggle], [data-call-count], .need-mark, [data-rail-waiting]')].map((e) => ({ e, r: e.getBoundingClientRect() }));
        for (const { e, r } of parts) if (inOnePiece && r.height > 22) out.push(`"${e.textContent}" is in two lines`);
        parts.forEach((p, i) =>
          parts.slice(i + 1).forEach((q) => {
            if (p.r.left < q.r.right - 0.5 && q.r.left < p.r.right - 0.5 && p.r.top < q.r.bottom - 2 && q.r.top < p.r.bottom - 2) out.push(`"${p.e.textContent}" is over "${q.e.textContent}"`);
          })
        );
        const scroll = list.querySelector<HTMLElement>('.rail-scroll')!;
        if (scroll.scrollWidth > scroll.clientWidth) out.push('the list scrolls sideways');
        return out;
      }, whole);
    const wide = await w.addStyleTag({ content: 'nav {}' });
    const letters = (percent: number): Promise<void> =>
      wide.evaluate((el, em) => {
        el.textContent = em === 0 ? 'nav {}' : `[data-plain-says] * { letter-spacing: ${em}em !important } [data-plain-toggle] { letter-spacing: ${1.4 + em * 9}px !important }`;
      }, percent * 0.0055);
    const widen = async (to: number): Promise<void> => {
      const nav = (await rail(w).boundingBox())!;
      const handle = (await w.getByTitle('Drag to resize the rail').boundingBox())!;
      const y = handle.y + handle.height / 2;
      await w.mouse.move(handle.x + handle.width / 2, y);
      await w.mouse.down();
      await w.mouse.move(nav.x + to, y, { steps: 5 });
      await w.mouse.up();
      await expect.poll(async () => Math.round((await rail(w).boundingBox())!.width)).toBe(to);
    };
    for (const look of ['boxed', 'tree', 'column']) {
      const dialog = await openSettingsTab(w, 'appearance');
      await dialog.locator(`[data-list-look-option="${look}"]`).check();
      await closeSettings(w);
      await expect(rail(w)).toHaveAttribute('data-list-look', look);
      // the approval's clock: a mark in the looks that have one, the ring round the line in all
      await expect(heading(w)).toHaveAttribute('data-needs-approval', 'true');
      await expect(heading(w).locator('[data-need-mark]')).toHaveCount(look === 'boxed' ? 0 : 1);
      expect(await heading(w).evaluate((e) => getComputedStyle(e, '::after').animationName)).toBe('sb-approval-pulse');
      for (const px of [200, 286]) {
        await widen(px);
        for (const percent of [0, 5, 10]) {
          await letters(percent);
          expect(await wrong(percent < 10), `${look}, ${px} px, letters ${percent}% wider`).toEqual([]);
        }
        await letters(0);
      }
    }

    // ── what a count counts, with the keyboard: at the foot of the list, and in sight all the same ──
    await widen(200);
    await rail(w).locator('[data-projects-toggle]').click();
    await expect(project(w, LONG).locator('[data-project-toggle]')).toHaveAttribute('aria-expanded', 'true');
    await toggle(w).focus();
    await w.keyboard.press('Tab');
    const peek = heading(w).locator('[data-calls-peek="needs"]');
    await expect(peek).toBeFocused();
    await expect(peek).toContainText('Old photos: asks for your approval');
    await expect(peek).toBeInViewport({ ratio: 0.95 });
    const seen = await peek.evaluate((e) => {
      const r = e.getBoundingClientRect();
      return [r.top + 4, r.bottom - 4].map((y) => e.contains(document.elementFromPoint(r.left + r.width / 2, y)));
    });
    expect(seen).toEqual([true, true]);
    await w.keyboard.press('Enter');
    await expect(inFront(w, full.id('Old photos'))).toBeVisible({ timeout: 15_000 });
    await expect(toggle(w)).toHaveAttribute('aria-expanded', 'true');
  });
});

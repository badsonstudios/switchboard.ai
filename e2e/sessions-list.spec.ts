// The Sessions list (issues 2256 and 2354), in the real app: Needs you, then the
// projects, each a heading with its PM's row, that one's running work and the
// user's own sessions there, then the plain sessions. Several PMs in one project:
// several-pms-list.spec.ts.
//
// Who stands where, what is counted and what every line says are the units'
// (`groups*.test`, `session-tree.test`, `pm-board.test`, `ProjectCard.*`,
// `SessionsRail.blocks.test`). What only the real app can show: that a click on
// a line opens that worker session and a click on a PM that is not running
// starts nothing; that an item which ends goes and is on the board; that the
// order and the folds are there after a restart; that the arrow keys, a drag
// and Ctrl and a number go by what is on screen; and that a list as full as one
// gets fits, in every look, at its narrowest, and with wider letters.
import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  closeSettings,
  expectSaved,
  launchApp,
  type LaunchedApp,
  openSettingsTab,
  pollAsync,
  streamPrompter,
  uiValue,
} from './fixtures/app';
import { FULL_ENV, type FullList, ITEMS, LONG, PLAIN, PROJECTS, savedFullList, STORE } from './fixtures/full-list';
import { teardown } from './fixtures/stream-session';
import { MOD, openPm, project, rail } from './fixtures/two-projects';

test.afterAll(async () => teardown());

test.describe('the Sessions list (issue 2256)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const open = async (full: FullList): Promise<Page> => {
    a = await launchApp({ home: full.home, env: FULL_ENV });
    await expect(project(a.window, STORE)).toBeVisible({ timeout: 25_000 });
    return a.window;
  };
  const line = (w: Page, item: string): Locator =>
    rail(w).locator(`.rail-row:is([data-item-line="${item}"], :has([data-pm-item="${item}"]))`).first();
  const rowOf = (w: Page, id: string): Locator => rail(w).locator(`.rail-row:has([data-rail-open="${id}"])`);
  const inFront = (w: Page, id: string): Locator => rail(w).locator(`[data-rail-open="${id}"][aria-current="true"]`);
  const liveOf = async (id: string): Promise<string | undefined> =>
    (await a!.window.evaluate(() => window.switchboard.sessions.cards())).find((c) => c.cardId === id)?.liveId;
  /** its worker sessions, plain sessions and items, top to bottom, each with how far in it is */
  const rows = (w: Page): Promise<string[]> =>
    rail(w)
      .locator('[data-project-header], [data-plain-heading], .rail-row')
      .evaluateAll((els) =>
        els
          .filter((e) => (e as HTMLElement).checkVisibility())
          .map((e) =>
            e.hasAttribute('data-plain-heading')
              ? '--'
              : e.hasAttribute('data-project-header')
                ? `[${e.querySelector('[data-project-name]')!.textContent}]`
                : `${e.getAttribute('data-rail-depth') ?? '0'} ${e.querySelector('[data-rail-title]')!.textContent}`
          )
      );
  const WORK = ITEMS.filter((i) => !i.over).flatMap((i) => [`1 ${i.title}`, ...(i.review ? [`2 ${i.review}`] : [])]);
  /** the user's own sessions in this project, or in none; one started for another is where that one is */
  const own = (at?: string): string[] =>
    PLAIN.filter((p) => (p.under ? PLAIN.find((q) => q.name === p.under)! : p).at === at).map((p) => `${p.under ? 1 : 0} ${p.name}`);
  const block = (name: string): string[] => [`[${name}]`, `0 PM: ${name}`, ...(name === STORE ? WORK : []), ...own(name)];

  test('each block in its place; a line opens its session, a PM that is not running stays so, and an item that ends goes', async () => {
    test.setTimeout(180_000);
    const full = await savedFullList();
    const w = await open(full);
    await expect.poll(() => rows(w), { timeout: 15_000 }).toEqual([...PROJECTS.flatMap(block), '--', ...own()]);

    // ── a PM's row: its conversation and its board, and nothing starts ──
    const billing = full.id('PM: billing-api');
    await openPm(w, 'billing-api');
    await expect(inFront(w, billing)).toBeVisible({ timeout: 15_000 });
    await expect(w.locator('[data-vtab="feed"]')).toBeVisible();
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(w.locator('[data-pm-board]')).toBeVisible();
    expect(await liveOf(billing)).toBeUndefined();

    // ── a line with a session opens it, one with none shows the board ──
    await line(w, '430').click();
    await expect(inFront(w, full.id(`PM: ${STORE}`))).toBeVisible({ timeout: 15_000 });
    await expect(w.locator('[data-pm-board] [data-pm-row="430"]')).toBeVisible({ timeout: 15_000 });
    await line(w, '412').click();
    await expect(inFront(w, full.id('T-412 gift cards'))).toBeVisible({ timeout: 15_000 });

    // ── Needs you is above it all, and counts what the project's row counts ──
    const say = streamPrompter(a!);
    await say('T-412 gift cards', '!perm gift.sh');
    const needs = rail(w).locator('[data-needs-you-block], [data-testid="needs-you"]').first();
    await expect(needs).toContainText('T-412 gift cards', { timeout: 15_000 });
    await expect(project(w, STORE).locator('[data-project-need]')).toHaveText('1 needs you');
    const top = async (l: Locator): Promise<number> => (await l.boundingBox())!.y;
    expect(await top(needs)).toBeLessThan(await top(rail(w).locator('[data-project-card]').first()));

    // ── helpers: how many, and a line for each ──
    const slow = full.id('Why is the test suite so slow on the build machine');
    await rowOf(w, slow).click();
    await expect(inFront(w, slow)).toBeVisible({ timeout: 15_000 });
    await say('Why is the test suite so slow on the build machine', '!workers 120 - - -');
    const helpers = rail(w).locator(`[data-helpers-toggle="${slow}"]`);
    await expect(helpers).toContainText('3 helpers', { timeout: 15_000 });
    await expect(helpers).toContainText('3 working');
    await expect(rail(w).locator('[data-worker-row]')).toHaveCount(0);
    await helpers.click();
    await expect(rail(w).locator(`[data-worker-of="${slow}"]`)).toHaveCount(3);

    // ── an item that ends: off the list, on the board ──
    const pm = full.id(`PM: ${STORE}`);
    await openPm(w, STORE);
    await w.locator('[data-vtab="feed"]').click();
    const live =
      (await liveOf(pm)) ??
      (await (async () => {
        await w.locator('[data-suspended-resume], [data-card-resume]').first().click();
        return pollAsync(async () => (await liveOf(pm)) ?? null, 'the PM did not start');
      })());
    const ended = await a!.app.evaluate(
      (_e, caller) =>
        (globalThis as unknown as { __switchboardPm: { endItem: (c: string, i: unknown) => { ok: boolean; reason?: string } } }).__switchboardPm.endItem(
          caller,
          { item: '426', ending: 'done' }
        ),
      live
    );
    expect(ended.ok, ended.reason).toBe(true);
    await expect(line(w, '426')).toHaveCount(0, { timeout: 15_000 });
    // the totals are of what is listed, at the top, at the foot and in the status bar
    const total = `${await rail(w).locator('.rail-row[data-last-prompt-for]').count()} sessions`;
    await expect(rail(w).getByText(total, { exact: true })).toBeVisible();
    await expect(w.locator('footer').getByText(total, { exact: true })).toBeVisible();
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(w.locator('[data-pm-board] [data-pm-row="426"]')).toBeVisible();
  });

  test('a project moves up and down with its work, by its menu and by a drag, and folds; and it is all so after a restart', async () => {
    test.setTimeout(180_000);
    const full = await savedFullList();
    let w = await open(full);
    const names = (p: Page): Promise<string[]> => rail(p).locator('[data-project-name]').allTextContents();
    await expect.poll(() => names(w)).toEqual(PROJECTS);

    // the menu
    await project(w, 'mobile-app').locator('[data-project-menu]').click();
    await w.getByRole('menuitem', { name: 'Move project up' }).click();
    await expect.poll(() => names(w)).toEqual([STORE, 'billing-api', 'mobile-app', LONG]);
    // folded: the work goes, the words stay
    const says = project(w, STORE).locator('[data-project-summary]');
    await expect(says).toHaveText('5 working');
    await project(w, STORE).locator('[data-project-toggle]').click();
    await expect.poll(async () => (await rows(w)).slice(0, 5)).toEqual([`[${STORE}]`, ...block('billing-api')]);
    // ...and one more: its PM's turn is over. Waited for, because it takes a second
    // line, and what is under it moves down
    await expect(says).toHaveText('5 working · PM replied', { timeout: 20_000 });
    // the pointer, by the name, onto the top half of the first one: with that
    // one folded, so that both are on screen in a short window
    const from = (await project(w, 'mobile-app').locator('[data-project-name]').boundingBox())!;
    const to = (await project(w, STORE).locator('[data-project-header]').boundingBox())!;
    await w.mouse.move(from.x + 10, from.y + from.height / 2);
    await w.mouse.down();
    await w.mouse.move(from.x + 14, from.y + from.height / 2 - 12, { steps: 4 });
    await w.mouse.move(to.x + 60, to.y + 4, { steps: 12 });
    await w.mouse.move(to.x + 61, to.y + 4);
    await w.mouse.up();
    await expect.poll(() => names(w)).toEqual(['mobile-app', STORE, 'billing-api', LONG]);

    // Ctrl and a number counts what is on screen: from the user's own session in a
    // project, 1 is that project's PM, and it is not started
    await rowOf(w, full.id('Learn Rust')).click();
    await expect(inFront(w, full.id('Learn Rust'))).toBeVisible({ timeout: 15_000 });
    await w.keyboard.press(`${MOD}+1`);
    await expect(inFront(w, full.id('PM: mobile-app'))).toBeVisible({ timeout: 15_000 });
    expect(await liveOf(full.id('PM: mobile-app'))).toBeUndefined();

    await expectSaved(full.home, (ws) => (uiValue(ws, 'railCollapsed') as string[] | undefined)?.some((k) => k.startsWith('project:')) === true, 'the fold');
    await a!.close();

    w = await open(full);
    await expect.poll(() => names(w)).toEqual(['mobile-app', STORE, 'billing-api', LONG]);
    await expect.poll(async () => (await rows(w)).slice(0, 3)).toEqual(block('mobile-app'));
    await expect.poll(async () => (await rows(w)).slice(3, 5)).toEqual([`[${STORE}]`, '[billing-api]']);
    await project(w, STORE).locator('[data-project-toggle]').click();
    await expect.poll(async () => (await rows(w)).slice(3, 3 + block(STORE).length)).toEqual(block(STORE));
  });

  test('a full list fits in every look, at its narrowest and as it opens, with letters wider than these', async () => {
    test.setTimeout(240_000);
    const full = await savedFullList();
    const w = await open(full);
    const say = streamPrompter(a!);
    for (const [name, words] of [
      ['T-418 accents', '!workers 200 - - -'],
      ['T-421 sold-out sizes', '!perm x.sh'],
      ['Review of T-415', '!hang'],
      ['Why is the test suite so slow on the build machine', '!workers 200 - - -'],
    ]) {
      await rail(w).locator(`[data-rail-open="${full.id(name)}"]`).click();
      await expect(inFront(w, full.id(name))).toBeVisible({ timeout: 15_000 });
      await say(name, words);
    }
    await expect(rail(w).locator('[data-helpers-toggle]')).toHaveCount(2, { timeout: 15_000 });
    await expect(project(w, STORE).locator('[data-project-need]')).toBeVisible({ timeout: 15_000 });
    await rail(w).locator('[data-helpers-toggle]').first().click();

    /** what sticks out of the list or its card, names cut too short to know, and rows over one another */
    const wrong = (): Promise<string[]> =>
      rail(w).evaluate((list) => {
        const out: string[] = [];
        const edge = list.getBoundingClientRect();
        for (const el of list.querySelectorAll<HTMLElement>('[data-project-card] *, .rail-row *, [data-plain-heading]')) {
          const r = el.getBoundingClientRect();
          if (r.width <= 1 || !el.checkVisibility()) continue;
          // what is cut with "…" is not on screen
          let cut = false;
          for (let p = el.parentElement; p && p !== list; p = p.parentElement) if (getComputedStyle(p).overflowX === 'hidden') cut = true;
          if (cut) continue;
          const card = el.closest('[data-project-card]')?.getBoundingClientRect() ?? edge;
          if (r.right > card.right + 0.5 || r.left < card.left - 0.5)
            out.push(`${el.tagName}.${el.className} "${(el.textContent ?? '').slice(0, 24)}" sticks out`);
        }
        for (const name of list.querySelectorAll<HTMLElement>('.rail-row [data-rail-title], [data-project-name]')) {
          if (name.scrollWidth > name.clientWidth && name.clientWidth < 48) out.push(`only ${name.clientWidth} px of "${name.textContent}"`);
        }
        const rects = [...list.querySelectorAll<HTMLElement>('.rail-row, [data-project-header], [data-worker-row], [data-plain-heading]')]
          .filter((e) => e.checkVisibility())
          .map((e) => ({ e, r: e.getBoundingClientRect() }));
        for (let i = 1; i < rects.length; i++) {
          if (rects[i].r.top < rects[i - 1].r.bottom - 1 && !rects[i - 1].e.contains(rects[i].e))
            out.push(`"${rects[i].e.textContent.slice(0, 24)}" is over "${rects[i - 1].e.textContent.slice(0, 24)}"`);
        }
        // the line's number, title and stage are all three there
        for (const l of list.querySelectorAll<HTMLElement>('[data-pm-workers] .rail-row')) {
          for (const part of ['[data-pm-item]', '[data-rail-title]', '[data-rail-state]']) {
            if (!((l.querySelector(part)?.getBoundingClientRect().width ?? 0) > 4)) out.push(`${part} is missing in "${l.textContent.slice(0, 30)}"`);
          }
        }
        return out;
      });

    const wide = await w.addStyleTag({ content: 'nav {}' });
    const letters = (percent: number): Promise<void> =>
      wide.evaluate((el, em) => {
        el.textContent = `nav, nav * { letter-spacing: ${em}em !important }`;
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
      for (const px of [200, 286]) {
        await widen(px);
        for (const percent of [0, 5, 10]) {
          await letters(percent);
          expect(await wrong(), `${look}, ${px} px, letters ${percent}% wider`).toEqual([]);
        }
      }
      await letters(0);
    }
  });
});

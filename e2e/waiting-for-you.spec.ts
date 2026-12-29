// "Needs you" is only for an approval and a question; what a PM left for the
// user says "waiting for you", and what broke says "stuck" (issues 2341 and
// 2298), in the real app and over a workspace that 0.9.1 saved.
//
// What each thing is called and that the counts agree are the units'
// (`pm-board`, `queue`, `SessionsRail.one-count`, `CallCounts`). What only the
// real app can show: that the words are nowhere in the window, that a count
// opens the right PM's board at the right item and starts nobody, by mouse and
// by keyboard, and that none of it sticks out of a narrow list.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { closeSettings, launchApp, type LaunchedApp, openEventsDrawer, openSettingsTab, streamPrompter } from './fixtures/app';
import { teardown } from './fixtures/stream-session';
import { CALLED, HOLD, PMS, RED, savedSeveralPms, SEVERAL_ENV, SHOP, WORKERS } from './fixtures/several-pms';
import { pmRow, project, rail } from './fixtures/two-projects';

test.afterAll(async () => teardown());

test.describe('waiting for you, stuck, and needs you (issue 2341)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const launch = async (home: string): Promise<Page> => {
    a = await launchApp({ home, env: SEVERAL_ENV });
    await expect(project(a.window, SHOP)).toBeVisible({ timeout: 25_000 });
    return a.window;
  };
  const look = async (w: Page, value: string): Promise<void> => {
    const dialog = await openSettingsTab(w, 'appearance');
    await dialog.locator(`[data-list-look-option="${value}"]`).check();
    await closeSettings(w);
    await expect(rail(w)).toHaveAttribute('data-list-look', value);
  };
  const widen = async (w: Page, to: number): Promise<void> => {
    const nav = (await rail(w).boundingBox())!;
    const handle = (await w.getByTitle('Drag to resize the rail').boundingBox())!;
    const y = handle.y + handle.height / 2;
    await w.mouse.move(handle.x + handle.width / 2, y);
    await w.mouse.down();
    await w.mouse.move(nav.x + to, y, { steps: 6 });
    await w.mouse.up();
    await expect.poll(async () => Math.round((await rail(w).boundingBox())!.width)).toBe(to);
  };
  const line = (w: Page, item: string): Locator => rail(w).locator(`[data-item-line="${item}"]`);
  const summary = (w: Page): Locator => project(w, SHOP).locator('[data-project-summary]');
  const foot = (w: Page): Locator => rail(w).locator('[data-other-calls]');
  const boardRow = (w: Page, item: string): Locator => w.locator(`[data-pm-board] [data-pm-row="${item}"]`);
  const running = async (w: Page): Promise<string[]> =>
    (await w.evaluate(() => window.switchboard.sessions.cards())).filter((c) => c.liveId).map((c) => c.title);
  /** everything the window says: what is drawn, in a hover, and to a screen reader */
  const says = (w: Page): Promise<string> =>
    w.evaluate(() =>
      [
        document.body.innerText,
        ...[...document.querySelectorAll('[title], [aria-label]')].flatMap((e) => [e.getAttribute('title'), e.getAttribute('aria-label')]),
      ].join('\n')
    );

  test('with nothing to approve or answer, "needs you" is nowhere; the list and the board say what waits and what is stuck, and why', async () => {
    test.setTimeout(240_000);
    const saved = await savedSeveralPms({ calls: true });
    let w = await launch(saved.home);
    for (const again of [false, true]) {
      // the PM whose card is in front comes back by itself, as after every start
      const front = again ? PMS.release : PMS.builds;
      await expect.poll(() => running(w), { timeout: 25_000 }).toEqual([front]);
      for (const value of ['boxed', 'tree', 'column']) {
        await look(w, value);
        await expect(line(w, CALLED.hold.id).locator('[data-rail-state]')).toHaveText('waiting for you');
        await expect(line(w, CALLED.hold.id)).toHaveAttribute('title', new RegExp(HOLD));
        await expect(line(w, CALLED.stuck.id).locator('[data-rail-state]')).toHaveText('stuck');
        await expect(line(w, CALLED.stuck.id)).toHaveAttribute('title', new RegExp(`The finish command stopped: ${RED}`));
        await expect(summary(w)).toHaveText('1 stuck · 1 waiting for you · 2 working');
        await expect(foot(w)).toHaveText('1 stuck · 1 waiting for you');
        await expect(rail(w).locator('[data-rail-need]')).toHaveCount(0);
        expect(await says(w)).not.toMatch(/needs? you\b/i);
      }
      // nor in the Events window, with the PM's finished turn in it and then empty
      await openEventsDrawer(w);
      expect(await says(w)).not.toMatch(/needs? you\b/i);
      const entries = w.getByTestId('events-drawer').locator('[data-event-kind]');
      while ((await entries.count()) > 0) {
        const left = await entries.count();
        await entries.first().locator('.event-dismiss').click();
        await expect(entries).toHaveCount(left - 1);
      }
      await expect(w.getByTestId('events-drawer')).toContainText('Nothing to deal with right now');
      expect(await says(w)).not.toMatch(/needs? you\b/i);
      await w.keyboard.press('Escape');
      await expect(w.getByTestId('events-drawer')).toHaveCount(0);
      // across the top, the line and the project's own box say the same two
      await w.locator('[data-placement="top"]').click();
      const box = w.locator('[data-strip-project]', { has: w.locator('[data-strip-project-name]', { hasText: SHOP }) });
      await expect(w.locator('[data-strip-line] [data-other-calls]')).toHaveText('1 stuck \u00b7 1 waiting for you');
      await expect(box.locator('[data-strip-project-summary]')).toHaveText('1 stuck \u00b7 1 waiting');
      await expect(box.locator('[data-strip-project-open]')).toHaveAttribute('aria-label', /1 stuck \u00b7 1 waiting/);
      expect(await says(w)).not.toMatch(/needs? you\b/i);
      await w.locator('[data-placement="left"]').click();
      // ── the count opens that PM's board at the first one, and starts nobody ──
      const waits = summary(w).locator('[data-call-count="waiting"]');
      await expect(waits).toHaveAttribute('title', `${CALLED.hold.id} ${CALLED.hold.title}: ${HOLD}\nClick for the first one on its board.`);
      await waits.click();
      for (const layout of ['list', 'columns']) {
        await w.locator(`[data-board-layout="${layout}"]:visible`).click();
        await expect(boardRow(w, CALLED.hold.id).locator('[data-pm-chip]')).toHaveText('Waiting for you', { timeout: 15_000 });
        await expect(boardRow(w, CALLED.hold.id)).toContainText(HOLD);
        await expect(boardRow(w, CALLED.hold.id)).toHaveAttribute('data-call', 'waiting');
      }
      await expect(rail(w).locator(`[data-rail-open="${saved.id(PMS.builds)}"][aria-current="true"]`)).toBeVisible();
      await summary(w).locator('[data-call-count="stuck"]').click();
      await expect(boardRow(w, CALLED.stuck.id)).toBeInViewport({ timeout: 15_000 });
      await expect(boardRow(w, CALLED.stuck.id).locator('[data-pm-chip]')).toHaveText('Stuck');
      await expect(boardRow(w, CALLED.stuck.id)).toContainText(`The finish command stopped: ${RED}`);
      await expect(boardRow(w, CALLED.stuck.id).locator('[data-pm-open]')).toBeFocused();
      expect(await says(w)).not.toMatch(/needs? you\b/i);
      // both PMs' boards were opened, and the other one was not started for that
      expect(await running(w)).toEqual([front]);
      if (again) break;
      await a!.close();
      w = await launch(saved.home);
    }
  });

  test('a folded PM counts its own, a session that asks is the only "needs you", and all of it stays inside the narrowest list', async () => {
    test.setTimeout(240_000);
    const saved = await savedSeveralPms({ calls: true });
    const w = await launch(saved.home);
    const id = saved.id(WORKERS.date);
    await rail(w).locator(`[data-rail-title="${id}"]`).click();
    await expect(rail(w).locator(`[data-rail-open="${id}"][aria-current="true"]`)).toBeVisible({ timeout: 15_000 });
    await streamPrompter(a!)(WORKERS.date, '!perm x.sh');
    await expect(summary(w)).toHaveText('1 needs you · 1 stuck · 1 waiting for you · 1 working', { timeout: 25_000 });
    await expect(rail(w).locator('[data-rail-need]')).toHaveAttribute('data-rail-need', '1');
    await expect(foot(w)).toHaveText('1 stuck · 1 waiting for you');

    await look(w, 'tree');
    await pmRow(w, SHOP).locator('[data-pm-fold]').click();
    const words = pmRow(w, SHOP).locator('[data-pm-words]');
    await expect(words).toHaveText('1 needs you · 1 waiting for you · 1 working');

    /** what sticks out of the list, is cut, or lies over what is beside it; and, but for very wide letters, a count in two lines */
    const wrong = (whole = true): Promise<string[]> =>
      rail(w).evaluate((list, inOnePiece) => {
        const edge = list.getBoundingClientRect();
        const out: string[] = [];
        // what is in the part that scrolls can be below the edge: that is out of sight, not sticking out
        const scrolls = (el: HTMLElement): boolean => {
          for (let p = el.parentElement; p && p !== list; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return true;
          return false;
        };
        for (const sel of ['[data-project-summary]', '[data-pm-words]', '[data-other-calls]', '[data-rail-need]', '.calls-peek']) {
          for (const el of list.querySelectorAll<HTMLElement>(sel)) {
            const r = el.getBoundingClientRect();
            if (r.right > edge.right + 0.5 || r.left < edge.left - 0.5 || (r.bottom > edge.bottom + 0.5 && !scrolls(el))) out.push(`${sel} ${JSON.stringify(r)}`);
            if (sel !== '.calls-peek' && r.width < 8) out.push(`${sel} is not drawn`);
          }
        }
        // every count is all there: in one piece, and beside the icon, never under it
        for (const el of list.querySelectorAll<HTMLElement>('[data-call-count]')) {
          const r = el.getBoundingClientRect();
          const icon = el.closest('.rail-row')?.querySelector('.ai-badge')?.getBoundingClientRect();
          const mark = el.closest('.rail-row')?.querySelector('.need-mark')?.getBoundingClientRect();
          if (r.width < 20 || (inOnePiece && r.height > 20)) out.push(`"${el.textContent}" is not in one piece: ${JSON.stringify(r)}`);
          for (const over of [icon, mark]) if (over && r.right > over.left) out.push(`"${el.textContent}" runs under what is beside it`);
          for (let p = el.parentElement; p && p !== list; p = p.parentElement) {
            const box = p.getBoundingClientRect();
            if (getComputedStyle(p).overflow !== 'visible' && (r.right > box.right + 0.5 || r.bottom > box.bottom + 0.5)) out.push(`"${el.textContent}" is cut`);
          }
        }
        if (list.scrollWidth > list.clientWidth) out.push(`the list scrolls sideways by ${list.scrollWidth - list.clientWidth}`);
        return out;
      }, whole);
    /** each letter this much wider, in percent of the count: another font, on top of Linux's, which is wide */
    const wider = (by: number): Promise<void> =>
      rail(w).evaluate((list, percent) => {
        for (const el of list.querySelectorAll<HTMLElement>('[data-call-count]')) {
          el.style.letterSpacing = '';
          el.style.letterSpacing = `${(el.getBoundingClientRect().width * percent) / 100 / el.textContent.length}px`;
        }
      }, by);
    for (const value of ['boxed', 'tree']) {
      await look(w, value);
      await expect(words).toBeVisible();
      for (const px of [200, 215, 216, 240, 241, 286, 420]) {
        await widen(w, px);
        for (const by of [0, 12, 45]) {
          await wider(by);
          expect(await wrong(by === 0), `${value}, ${px} px, letters ${by}% wider`).toEqual([]);
        }
        await wider(0);
      }
    }

    // ── with the keyboard: Tab from the PM's row, read it, Enter ─────────────
    await widen(w, 200);
    const peek = pmRow(w, SHOP).locator('[data-calls-peek="waiting"]');
    await pmRow(w, SHOP).locator('[data-rail-open]').focus();
    for (let i = 0; i < 6 && !(await peek.evaluate((e) => e === document.activeElement)); i++) await w.keyboard.press('Tab');
    await expect(peek).toBeFocused();
    await expect(peek).toContainText(HOLD);
    const box = (await peek.boundingBox())!;
    expect(box.height).toBeGreaterThan(30);
    // in sight, not under the rows after it nor cut by its own
    const seen = await peek.evaluate((e) => {
      const r = e.getBoundingClientRect();
      return [r.top + 4, r.bottom - 4].map((y) => e.contains(document.elementFromPoint(r.left + r.width / 2, y)));
    });
    expect(seen).toEqual([true, true]);
    expect(await wrong()).toEqual([]);
    await w.keyboard.press('Enter');
    await expect(boardRow(w, CALLED.hold.id)).toBeInViewport({ timeout: 15_000 });
    // nothing was started for it
    expect((await running(w)).sort()).toEqual([PMS.builds, WORKERS.date].sort());
  });
});

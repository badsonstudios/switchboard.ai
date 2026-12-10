// A drag held near the top or bottom edge of the Sessions list scrolls it
// (issue 1727), so a drop target that is off screen can be reached in one drag.
//
// With a REAL pointer, as `group-drag-real-pointer.spec.ts` does it: Playwright's
// mouse in Chromium is a native HTML5 drag. That matters twice here. The
// scroll has to come from the app, not from the browser's own drag
// auto-scroll; and Playwright sends `dragover` only when its mouse MOVES, so a
// list that keeps scrolling, and a drop line that keeps up with it, while the
// pointer rests is the app doing it, not the browser's repeat.
//
// The speed curve and every way the scroll stops are unit-tested
// (`lib/drag-edge-scroll.test.ts`); this is the gesture end to end.
import { test, expect, Page, Locator } from '@playwright/test';
import { launchApp, LaunchedApp, tempProjectFolder } from './fixtures/app';

/** the groups you made, top to bottom, by id: every one is called "New group" */
const order = (w: Page): Promise<string[]> =>
  w
    .locator('nav [data-group-card][data-group-kind="group"] [data-group-head]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-group-head') ?? ''));
const card = (w: Page, id: string): Locator =>
  w.locator(`nav [data-group-card][data-group-kind="group"]:has([data-group-head="${id}"])`);
const grab = (w: Page, id: string): Locator => w.locator(`nav [data-group-head="${id}"] [data-rail-group-toggle]`);

/** the list's scroll position, and how far it can go */
const scrollOf = (list: Locator): Promise<{ top: number; max: number }> =>
  list.evaluate((el) => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));

/**
 * What is under the pointer, and where the group drop line is. They must
 * agree: the line is in the group card under the pointer, or nowhere when
 * what is under it is not a group you made (the dragged group itself, or the
 * Ungrouped card).
 */
async function lineAgreesWithPointer(w: Page, x: number, y: number, dragged: string): Promise<boolean> {
  return w.evaluate(
    ({ x, y, dragged }) => {
      const under = document.elementFromPoint(x, y)?.closest('[data-group-card]');
      const head = under?.querySelector('[data-group-head]')?.getAttribute('data-group-head') ?? null;
      const target = under?.getAttribute('data-group-kind') === 'group' && head !== dragged ? under : null;
      const lineIn = document.querySelector('nav [data-group-drop-line]')?.closest('[data-group-card]') ?? null;
      return lineIn === target;
    },
    { x, y, dragged }
  );
}

/** press on a group's name and start a real drag; the pointer ends where it was pressed */
async function pickUp(w: Page, handle: Locator): Promise<void> {
  const b = (await handle.boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await w.mouse.move(x, y);
  await w.mouse.down();
  // the browser only starts a drag once the pointer has really travelled
  await w.mouse.move(x + 4, y + 8, { steps: 4 });
}

test.describe('the Sessions list scrolls while a drag rests near its edge (issue 1727)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('down to a group off screen, and back up to the top, with a still pointer', async () => {
    test.setTimeout(240_000);
    a = await launchApp({ seedFolder: tempProjectFolder() });
    const w = a.window;
    await expect(w.locator('nav .rail-row').first()).toBeVisible({ timeout: 25_000 });
    // a short window, so a dozen groups are more than the list can show
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setContentSize(win.getContentSize()[0], 520);
    });
    const list = w.locator('nav .rail-scroll');
    // groups until the list has a good stretch to scroll through, whatever the
    // runner's fonts and window make of each one
    for (let made = 0; made < 30; made++) {
      const { max } = await scrollOf(list);
      if (max >= 220) break;
      const before = (await order(w)).length;
      await w.getByTitle('Create a persistent group').click();
      await expect.poll(async () => (await order(w)).length).toBe(before + 1);
    }
    expect((await scrollOf(list)).max).toBeGreaterThanOrEqual(220);
    await list.evaluate((el) => {
      el.scrollTop = 0;
    });

    const ids = await order(w);
    const [top] = ids;
    const last = ids[ids.length - 1];
    const box = (await list.boundingBox())!;
    const x = box.x + box.width / 2;

    // ── DOWN ──────────────────────────────────────────────────────────────
    await pickUp(w, grab(w, top));
    // 2px into the bottom zone: the slow end of the curve
    const slowY = box.y + box.height - 38;
    await w.mouse.move(x, slowY, { steps: 10 });
    await expect.poll(async () => (await scrollOf(list)).top, { message: 'a still pointer keeps it going' }).toBeGreaterThan(8);
    // out of the zone: it stops at once, and stays stopped
    await w.mouse.move(x, box.y + box.height / 2, { steps: 2 });
    const held = (await scrollOf(list)).top;
    await w.waitForTimeout(400);
    expect((await scrollOf(list)).top).toBe(held);

    // to the very edge, and rest there: it runs to the end of the list
    const edgeY = box.y + box.height - 3;
    await w.mouse.move(x, edgeY, { steps: 4 });
    await expect
      .poll(async () => {
        const s = await scrollOf(list);
        return s.max - s.top;
      })
      .toBeLessThanOrEqual(1);
    // the drop line kept up with the content moving under the resting pointer
    await expect.poll(() => lineAgreesWithPointer(w, x, edgeY, top)).toBe(true);

    // the last group is on screen now: drop on its bottom half, and it lands last
    const lastBox = (await card(w, last).boundingBox())!;
    await w.mouse.move(x, lastBox.y + lastBox.height - Math.min(6, lastBox.height / 4), { steps: 6 });
    await w.mouse.move(x + 1, lastBox.y + lastBox.height - Math.min(6, lastBox.height / 4));
    await expect(card(w, last).locator('[data-group-drop-line="after"]')).toHaveCount(1);
    await w.mouse.up();
    const down = [...ids.slice(1), top];
    await expect.poll(() => order(w)).toEqual(down);
    await expect(w.locator('nav [data-group-drop-line]')).toHaveCount(0);
    // nothing runs on after the drop: put the list mid-way, where a loop
    // still running would have room to move it, and it stays put
    await list.evaluate((el) => {
      el.scrollTop = Math.floor((el.scrollHeight - el.clientHeight) / 2);
    });
    const settled = (await scrollOf(list)).top;
    expect(settled).toBeGreaterThan(0);
    await w.waitForTimeout(400);
    expect((await scrollOf(list)).top).toBe(settled);

    // ── UP ────────────────────────────────────────────────────────────────
    await list.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await pickUp(w, grab(w, top));
    // inside the top zone, below the list's own padding, over the cards
    const topY = box.y + 14;
    await w.mouse.move(x, topY, { steps: 10 });
    await expect.poll(async () => (await scrollOf(list)).top).toBe(0);
    // at the top it stops: nothing is left running
    await w.waitForTimeout(300);
    expect((await scrollOf(list)).top).toBe(0);
    // under the resting pointer is the first group's card, and the line is in it
    await expect.poll(() => lineAgreesWithPointer(w, x, topY, top)).toBe(true);
    await expect(card(w, down[0]).locator('[data-group-drop-line="before"]')).toHaveCount(1);
    await w.mouse.move(x + 1, topY);
    await w.mouse.up();
    await expect.poll(() => order(w)).toEqual(ids);
  });
});

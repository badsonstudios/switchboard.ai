// The Sessions list scrolls while a drag rests near its top or bottom edge
// (issue 1727), with a real pointer.
//
// Only the real app can show it: the browser sends no events while the pointer
// is still, jsdom does no layout, and the drop line has to keep up with rows
// that move under a pointer that does not. The two other looks have the short
// form of it in `list-look.spec`.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { launchApp, LaunchedApp } from './fixtures/app';
import { FULL_ENV, savedPlainList } from './fixtures/full-list';
import { row } from './fixtures/two-projects';

const order = (w: Page): Promise<string[]> => w.locator('nav .rail-row [data-rail-title]').allTextContents();
/** the list's scroll position, and how far it can go */
const scrollOf = (list: Locator): Promise<{ top: number; max: number }> =>
  list.evaluate((el) => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));

/** The drop line is at an edge of the row that is under the pointer, or there is none over the dragged row itself. */
async function lineAgreesWithPointer(w: Page, x: number, y: number, dragged: string): Promise<boolean> {
  return w.evaluate(
    ({ x, y, dragged }) => {
      const under = document.elementFromPoint(x, y)?.closest('.rail-row');
      const line = document.querySelector('nav [data-drop-line]')?.getBoundingClientRect();
      if (!under || under.querySelector('[data-rail-title]')?.textContent === dragged) return !line;
      const r = under.getBoundingClientRect();
      const at = line ? line.top + line.height / 2 : NaN;
      return Math.min(Math.abs(at - r.top), Math.abs(at - r.bottom)) < 7;
    },
    { x, y, dragged }
  );
}

/** press on a session's row and start a real drag; the pointer ends where it was pressed */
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
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  test('down to a session off screen, and back up to the top, with a still pointer', async () => {
    test.setTimeout(240_000);
    const { home, titles } = await savedPlainList(30);
    a = await launchApp({ home, env: FULL_ENV });
    const w = a.window;
    await expect.poll(() => order(w), { timeout: 25_000 }).toEqual(titles);
    // a short window, so the list cannot show them all
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setContentSize(win.getContentSize()[0], 520);
    });
    const list = w.locator('nav .rail-scroll');
    await expect.poll(async () => (await scrollOf(list)).max).toBeGreaterThanOrEqual(220);
    await list.evaluate((el) => {
      el.scrollTop = 0;
    });

    const top = titles[0];
    const last = titles[titles.length - 1];
    const box = (await list.boundingBox())!;
    const x = box.x + box.width / 2;

    // ── DOWN ──────────────────────────────────────────────────────────────
    await pickUp(w, row(w, top));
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

    // the last session is on screen now: drop on its bottom half, and it lands last
    const lastBox = (await row(w, last).boundingBox())!;
    await w.mouse.move(x, lastBox.y + lastBox.height - Math.min(6, lastBox.height / 4), { steps: 6 });
    await w.mouse.move(x + 1, lastBox.y + lastBox.height - Math.min(6, lastBox.height / 4));
    await expect(w.locator('nav [data-drop-line]')).toHaveCount(1);
    await w.mouse.up();
    const down = [...titles.slice(1), top];
    await expect.poll(() => order(w)).toEqual(down);
    await expect(w.locator('nav [data-drop-line]')).toHaveCount(0);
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
    await pickUp(w, row(w, top));
    // inside the top zone, below the list's own padding, over the rows
    const topY = box.y + 14;
    await w.mouse.move(x, topY, { steps: 10 });
    await expect.poll(async () => (await scrollOf(list)).top).toBe(0);
    // at the top it stops: nothing is left running
    await w.waitForTimeout(300);
    expect((await scrollOf(list)).top).toBe(0);
    // under the resting pointer is one of the first rows, and the line is at its edge
    await expect.poll(() => lineAgreesWithPointer(w, x, topY, top)).toBe(true);
    const first = (await row(w, down[0]).boundingBox())!;
    await w.mouse.move(x, first.y + 4, { steps: 4 });
    await w.mouse.move(x + 1, first.y + 4);
    await expect(w.locator('nav [data-drop-line]')).toHaveCount(1);
    await w.mouse.up();
    await expect.poll(() => order(w)).toEqual(titles);
  });
});

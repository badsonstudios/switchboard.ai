// The all-changes toolbar in a narrow panel (issue 1958) — end to end.
//
// Before this the toolbar had no fit at all: it is end-aligned and does not
// wrap, so in a narrow panel it overflowed off its START edge, and the "All
// changes" title and the +/- totals were drawn under the neighbouring panel
// (measured at CI's 1008 x 700 window: the title about 190 px outside a 340 px
// panel), or outside a popped-out window.
//
// The fold arithmetic is `lib/diff-toolbar-fit.test.ts`'s and which groups fold
// in which order is `AllChangesView.test.tsx`'s. What only the real app can say
// is the LAYOUT: real fonts (Linux CI's are about 5% wider), real dock panels,
// and a popout that is a second document.
//
// ⚠️ NO WIDTH IS ASSUMED. The window is taken to the app's own floor (800 px,
// `minWidth` in main) — a shrink every runner can do — and every assertion is
// made against the boxes the panel actually got. Windows CI's screen is about
// 1024 wide, so nothing here waits for a size to grow.
import { test, expect, Locator, Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, LaunchedApp, registerTempDir, skipPopoutOnLinux } from './fixtures/app';

const SOURCE = 'greeting.ts';
const OTHER = 'farewell.ts';

function tempGitProject(): string {
  const dir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-allbar-')));
  const git = (args: string[]): void => {
    execFileSync('git', args, { cwd: dir, stdio: 'ignore', windowsHide: true });
  };
  git(['init', '-b', 'main']);
  git(['config', 'user.email', 'e2e@switchboard.test']);
  git(['config', 'user.name', 'switchboard e2e']);
  fs.writeFileSync(path.join(dir, SOURCE), "export const A = 'a';\n");
  fs.writeFileSync(path.join(dir, OTHER), "export const B = 'b';\n");
  git(['add', '.']);
  git(['commit', '-m', 'fixture']);
  fs.writeFileSync(path.join(dir, SOURCE), "export const A = 'changed';\nexport const C = 'c';\n");
  fs.writeFileSync(path.join(dir, OTHER), "export const B = 'also changed';\n");
  return dir;
}

interface ToolbarBoxes {
  panelLeft: number;
  panelRight: number;
  viewport: number;
  /** each toolbar child's class / test id and its horizontal extent */
  parts: Array<{ name: string; left: number; right: number }>;
  oneLine: boolean;
  barWidth: number;
  barHeight: number;
  barBottom: number;
}

/**
 * Every toolbar child's box against the PANEL's, and whether they share one
 * line. Read from the children themselves, not the row's `scrollWidth`, which
 * hides what a flex row's children wanted (#885 / #903).
 */
async function toolbarBoxes(panel: Locator): Promise<ToolbarBoxes> {
  return panel.evaluate((node) => {
    const view = (node as HTMLElement).getBoundingClientRect();
    const bar = node.querySelector('.all-changes-toolbar') as HTMLElement;
    const box = bar.getBoundingClientRect();
    const kids = Array.from(bar.children) as HTMLElement[];
    const rects = kids.map((k) => k.getBoundingClientRect());
    return {
      panelLeft: view.left,
      panelRight: view.right,
      viewport: node.ownerDocument.documentElement.clientWidth,
      parts: kids.map((k, i) => ({
        name: k.dataset.testid ?? k.className,
        left: rects[i].left,
        right: rects[i].right,
      })),
      // ONE LINE = every child overlaps every other vertically. Not "same top":
      // the row is `align-items: center`, so text and a button differ.
      oneLine: Math.max(...rects.map((r) => r.top)) < Math.min(...rects.map((r) => r.bottom)),
      barWidth: Math.round(box.width),
      barHeight: Math.round(box.height),
      barBottom: box.bottom,
    };
  });
}

/** Nothing in the toolbar is drawn outside the panel, or outside its window. */
function expectInside(m: ToolbarBoxes): void {
  for (const p of m.parts) {
    expect(p.left, `${p.name} starts left of the ${m.barWidth}px panel`).toBeGreaterThanOrEqual(m.panelLeft - 1);
    expect(p.right, `${p.name} ends right of the ${m.barWidth}px panel`).toBeLessThanOrEqual(m.panelRight + 1);
    expect(p.left, `${p.name} is outside the window`).toBeGreaterThanOrEqual(-1);
    expect(p.right, `${p.name} is outside the window`).toBeLessThanOrEqual(m.viewport + 1);
  }
  expect(m.oneLine, `the ${m.barWidth}px toolbar wrapped onto a second line`).toBe(true);
  // one row of 11px buttons, not two — the find bar is placed under ONE row
  expect(m.barHeight).toBeLessThan(40);
}

/**
 * Every control is reachable: on the row, or in "…". Which one depends on the
 * panel's width, and that is the toolbar's business, not the test's.
 */
async function expectReachable(win: Page, panel: Locator): Promise<void> {
  const onRow = async (id: string): Promise<boolean> => (await panel.locator(`[data-testid="${id}"]`).count()) > 0;
  const toggleOnRow = await onRow('all-changes-toggle-hideCommentOnly');
  const layoutOnRow = await onRow('all-changes-layout-inline');
  if (toggleOnRow && layoutOnRow) {
    await expect(panel.locator('[data-testid="all-changes-more"]')).toHaveCount(0);
    return;
  }
  await panel.locator('[data-testid="all-changes-more"]').click();
  const menu = panel.locator('[data-testid="all-changes-menu"]');
  await expect(menu).toBeVisible();
  if (!toggleOnRow) await expect(menu.locator('[data-group-menu-item="hideCommentOnly"]')).toBeVisible();
  if (!layoutOnRow) {
    await expect(menu.locator('[data-group-menu-item="layout-side-by-side"]')).toBeVisible();
    await expect(menu.locator('[data-group-menu-item="layout-inline"]')).toBeVisible();
  }
  // the menu is inside the window, not hanging off its edge
  const mb = (await menu.boundingBox())!;
  const vw = await win.evaluate(() => document.documentElement.clientWidth);
  expect(mb.x).toBeGreaterThanOrEqual(-1);
  expect(mb.x + mb.width).toBeLessThanOrEqual(vw + 1);
  await win.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
}

test.describe('the all-changes toolbar in a narrow panel (issue 1958)', () => {
  let a: LaunchedApp | undefined;

  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  /** Boot on the repo at the app's narrowest window and open the stack. */
  async function openNarrowStack(): Promise<Page> {
    a = await launchApp({ seedFolder: tempGitProject() });
    const w = a.window;
    await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
    // the app's own floor, so every runner lands at the same pressure or worse
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(800, win.getContentSize()[1]);
    });
    await expect.poll(() => w.evaluate(() => window.innerWidth), { timeout: 10_000 }).toBeLessThanOrEqual(800);
    await w.locator('[data-testid="view-tabs"] [data-vtab="diff"]').first().click();
    await w.locator('[data-testid="scm-all-changes"]').first().click();
    const panel = w.locator('.all-changes-view');
    await expect(panel).toBeVisible({ timeout: 20_000 });
    // the totals are drawn once the status is in: the widest the row gets
    await expect(panel.locator('.all-changes-totals')).toBeVisible({ timeout: 20_000 });
    await expect(panel.locator(`.all-changes-file[data-path="${SOURCE}"] .monaco-diff-editor`)).toHaveCount(1, {
      timeout: 25_000,
    });
    return w;
  }

  test('nothing is drawn outside a narrow panel; the controls fold into "…" and still work', async () => {
    const w = await openNarrowStack();
    const panel = w.locator('.all-changes-view');
    const totals = panel.locator('.all-changes-totals');
    await expect(totals).toContainText('2 files');

    // the row settles after a measure-and-fold pass; poll the WHOLE invariant
    await expect.poll(async () => {
      const m = await toolbarBoxes(panel);
      return m.parts.every((p) => p.left >= m.panelLeft - 1 && p.right <= m.panelRight + 1) && m.oneLine;
    }, { timeout: 10_000 }).toBe(true);
    const m = await toolbarBoxes(panel);
    expectInside(m);
    // the title and the totals — the two the issue saw under the neighbour —
    // are inside the window (in a VERY narrow panel they may be shortened,
    // which is the tight state's job; they are never pushed out)
    await expect(panel.locator('.all-changes-title')).toHaveText('All changes');
    await expect(panel.locator('.all-changes-title')).toBeInViewport({ ratio: 1 });
    await expect(totals).toBeInViewport({ ratio: 1 });

    // At 800 px the panel is a few hundred px (Windows CI's 1008 window gave
    // 340): far less than the ~550 the unfolded row wants, so something folded.
    expect(m.barWidth, 'the panel is wider than this test assumes').toBeLessThan(500);
    await expect(panel.locator('[data-testid="all-changes-more"]')).toBeVisible();
    await expectReachable(w, panel);

    // a layout choice from "…" works like the button did — read from wherever
    // the control lives at this width
    const inlineOnRow = panel.locator('[data-testid="all-changes-layout-inline"]');
    const menu = panel.locator('[data-testid="all-changes-menu"]');
    if ((await inlineOnRow.count()) > 0) {
      await inlineOnRow.click();
      await expect(inlineOnRow).toHaveAttribute('aria-pressed', 'true');
    } else {
      await panel.locator('[data-testid="all-changes-more"]').click();
      await menu.locator('[data-group-menu-item="layout-inline"]').click();
      await expect(menu).toHaveCount(0);
      await panel.locator('[data-testid="all-changes-more"]').click();
      await expect(menu.locator('[data-group-menu-item="layout-inline"]')).toHaveAttribute('aria-checked', 'true');
      await w.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    }

    // The find bar (issue 1656) is still reachable, and sits UNDER the one-row
    // toolbar rather than over its controls.
    await panel.locator(`.all-changes-file[data-path="${SOURCE}"] .all-changes-stat`).click();
    await w.keyboard.press('Control+f');
    const bar = w.locator('[data-testid="find-bar"]');
    await expect(bar).toBeVisible({ timeout: 10_000 });
    const fb = (await bar.boundingBox())!;
    expect(fb.y).toBeGreaterThanOrEqual((await toolbarBoxes(panel)).barBottom - 1);
    await w.keyboard.press('Escape');
    await expect(bar).toHaveCount(0);
  });

  test('a POPPED-OUT narrow stack keeps its toolbar inside its own window', async () => {
    skipPopoutOnLinux();
    const w = await openNarrowStack();
    const app = a!.app;
    await w.locator('[data-testid="all-changes-popout"]').click();
    await expect
      .poll(() => app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 20_000 })
      .toBe(1);
    const win = app.windows().find((p) => p.url().includes('popout.html'))!;
    await win.waitForLoadState('domcontentloaded');
    const panel = win.locator('.all-changes-view');
    await expect(panel.locator('.all-changes-totals')).toBeVisible({ timeout: 25_000 });
    await expect(panel.locator(`.all-changes-file[data-path="${SOURCE}"] .monaco-diff-editor`)).toHaveCount(1, {
      timeout: 25_000,
    });

    // whatever width the popout opened at: nothing outside it
    await expect.poll(async () => {
      const m = await toolbarBoxes(panel);
      return m.parts.every((p) => p.left >= -1 && p.right <= m.viewport + 1) && m.oneLine;
    }, { timeout: 10_000 }).toBe(true);
    expectInside(await toolbarBoxes(panel));
    await expect(panel.locator('.all-changes-title')).toBeInViewport({ ratio: 1 });
    await expectReachable(win, panel);

    await win.evaluate(() => window.close());
    await expect(w.locator('.all-changes-view')).toBeVisible({ timeout: 15_000 });
  });
});

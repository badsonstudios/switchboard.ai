// Find across every file in the all-changes panel (issue 1656) — end to end.
//
// The search, the grouping and open-on-match are unit-tested
// (`lib/allchanges-find.test.ts`, `AllChangesView.test.tsx`, `FindBar.test.tsx`);
// the keystroke routing in a popout is unit-tested in `standalone-panels.test.ts`.
// What only the real app can say:
//
//   1. Ctrl+F over the stack reaches OUR bar at all — before this item the
//      command was disabled over an `allchanges-` panel and the key did nothing;
//   2. git's real two sides are what gets searched, folded lockfile included;
//   3. a step into the folded file OPENS it, and the real Monaco editor draws
//      the match with its own find marks;
//   4. Ctrl+F typed INSIDE one of the stacked editors opens the panel's bar,
//      not Monaco's per-file widget.
import { test, expect, Locator, Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, LaunchedApp, registerTempDir, skipPopoutOnLinux } from './fixtures/app';

/**
 * Three matches in the source file — one on an unchanged line, one on a
 * removed line, one on an added line — and one in a lockfile, which the panel
 * folds by name. Four matches in two files.
 */
const SOURCE = 'greeting.ts';
const SOURCE_HEAD = [
  '// switchboard e2e fixture',
  "const KEEP = 'zebra kept';",
  "const GONE = 'zebra gone';",
  'export const X = 1;',
  '',
].join('\n');
const SOURCE_WORK = [
  '// switchboard e2e fixture',
  "const KEEP = 'zebra kept';",
  "const NEW = 'giraffe';",
  'export const X = 1;',
  "export const ADDED = 'zebra added';",
  '',
].join('\n');
const LOCK = 'package-lock.json';
const LOCK_HEAD = '{\n  "lockfileVersion": 3\n}\n';
const LOCK_WORK = '{\n  "lockfileVersion": 3,\n  "zebra": {}\n}\n';

function tempGitProject(): string {
  const dir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-allfind-')));
  const git = (args: string[]): void => {
    execFileSync('git', args, { cwd: dir, stdio: 'ignore', windowsHide: true });
  };
  git(['init', '-b', 'main']);
  git(['config', 'user.email', 'e2e@switchboard.test']);
  git(['config', 'user.name', 'switchboard e2e']);
  fs.writeFileSync(path.join(dir, SOURCE), SOURCE_HEAD);
  fs.writeFileSync(path.join(dir, LOCK), LOCK_HEAD);
  git(['add', '.']);
  git(['commit', '-m', 'fixture']);
  fs.writeFileSync(path.join(dir, SOURCE), SOURCE_WORK);
  fs.writeFileSync(path.join(dir, LOCK), LOCK_WORK);
  return dir;
}

/**
 * Give the panel the user's attention without giving Monaco the keyboard: a
 * click on the source file's `+N −M`, inside the STACK.
 *
 * NOT the toolbar's "All changes" title. At CI's window size (about 1024 wide)
 * the panel is about 350 px, and the toolbar is end-aligned with no wrap, so
 * what does not fit overflows off its START edge: the title sits under the
 * session card beside it (Linux: the card's ⋯ takes the click) or outside the
 * popped-out window altogether (Windows). The stack's own headings always fit.
 */
async function activate(panel: Locator): Promise<void> {
  await panel.locator(`.all-changes-file[data-path="${SOURCE}"] .all-changes-stat`).click();
}

test.describe('find in the all-changes panel (issue 1656)', () => {
  let a: LaunchedApp | undefined;

  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  /** Boot on the repo, open the stack, and wait until the lockfile is folded. */
  async function openStack(): Promise<Page> {
    a = await launchApp({ seedFolder: tempGitProject() });
    const w = a.window;
    await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
    await w.locator('[data-testid="view-tabs"] [data-vtab="diff"]').first().click();
    await w.locator('[data-testid="scm-all-changes"]').first().click();
    const panel = w.locator('.all-changes-view');
    await expect(panel).toBeVisible({ timeout: 20_000 });
    await expect(panel.locator(`.all-changes-file[data-path="${LOCK}"] .all-changes-folded`)).toHaveText(
      'Lockfile, folded — click to read it',
      { timeout: 20_000 }
    );
    await expect(panel.locator(`.all-changes-file[data-path="${SOURCE}"] .monaco-diff-editor`)).toHaveCount(1, {
      timeout: 25_000,
    });
    return w;
  }

  test('Ctrl+F searches every file, opens the folded one on a match, and Escape clears', async () => {
    const w = await openStack();
    const panel = w.locator('.all-changes-view');
    const source = panel.locator(`.all-changes-file[data-path="${SOURCE}"]`);
    const lock = panel.locator(`.all-changes-file[data-path="${LOCK}"]`);

    // A file's line counts, not an editor: not a control, so the panel becomes
    // the active one and focus stays outside Monaco — the route that was dead.
    await activate(panel);
    await w.keyboard.press('Control+f');
    const bar = w.locator('[data-testid="find-bar"]');
    await expect(bar).toBeVisible({ timeout: 10_000 });
    // ONE bar for the whole panel, and no Monaco widget beside it
    await expect(panel.locator('.find-widget.visible')).toHaveCount(0);

    await w.locator('[data-testid="find-input"]').fill('zebra');
    const count = w.locator('[data-testid="find-count"]');
    // unchanged + removed + added in the source, one more in the folded lockfile
    await expect(count).toHaveText('1 of 4, in 2 files', { timeout: 15_000 });
    // the real editor draws the match with Monaco's own find marks
    await expect(source.locator('.currentFindMatch')).toHaveCount(1, { timeout: 10_000 });
    await expect(lock.locator('.monaco-diff-editor')).toHaveCount(0);

    // Enter walks down the stack, into the folded file
    const input = w.locator('[data-testid="find-input"]');
    for (let i = 0; i < 3; i += 1) await input.press('Enter');
    await expect(count).toHaveText('4 of 4, in 2 files');
    // ⭐ the match in the folded lockfile OPENED it, with a real editor and the mark
    await expect(lock.locator('.all-changes-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(lock.locator('.monaco-diff-editor')).toHaveCount(1, { timeout: 20_000 });
    await expect(lock.locator('.currentFindMatch')).toHaveCount(1, { timeout: 15_000 });
    // …and its sticky heading is in view
    await expect(lock.locator('.all-changes-head')).toBeInViewport();

    // Shift+Enter goes back, across the file boundary
    await input.press('Shift+Enter');
    await expect(count).toHaveText('3 of 4, in 2 files');
    await expect(source.locator('.currentFindMatch')).toHaveCount(1, { timeout: 10_000 });

    // Escape closes the bar and takes every mark with it
    await input.press('Escape');
    await expect(bar).toHaveCount(0);
    await expect(panel.locator('.currentFindMatch, .findMatch')).toHaveCount(0, { timeout: 10_000 });
  });

  test('Ctrl+F typed INSIDE a stacked editor opens the panel’s bar, not Monaco’s widget', async () => {
    const w = await openStack();
    const panel = w.locator('.all-changes-view');
    // into the modified side's text, so Monaco has the keyboard
    await panel
      .locator(`.all-changes-file[data-path="${SOURCE}"] .editor.modified .view-lines`)
      .click();
    await w.keyboard.press('Control+f');
    await expect(w.locator('[data-testid="find-bar"]')).toBeVisible({ timeout: 10_000 });
    await expect(panel.locator('.find-widget.visible')).toHaveCount(0);
  });

  test('a POPPED-OUT stack finds in its own window', async () => {
    skipPopoutOnLinux();
    const w = await openStack();
    const app = a!.app;
    await w.locator('[data-testid="all-changes-popout"]').click();
    await expect
      .poll(() => app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 20_000 })
      .toBe(1);
    const win = app.windows().find((p) => p.url().includes('popout.html'))!;
    await win.waitForLoadState('domcontentloaded');
    const panel = win.locator('.all-changes-view');
    await expect(panel.locator(`.all-changes-file[data-path="${SOURCE}"] .monaco-diff-editor`)).toHaveCount(1, {
      timeout: 25_000,
    });

    // a popout Page that has never been interacted with receives no key
    // presses (`document-find.spec`'s note), so click inside the stack first
    await activate(panel);
    await win.keyboard.press('Control+f');
    await expect(win.locator('[data-testid="find-bar"]')).toBeVisible({ timeout: 10_000 });
    // nothing opened back in the main window
    await expect(w.locator('[data-testid="find-bar"]')).toHaveCount(0);
    await win.locator('[data-testid="find-input"]').fill('zebra');
    await expect(win.locator('[data-testid="find-count"]')).toHaveText('1 of 4, in 2 files', {
      timeout: 15_000,
    });

    await win.evaluate(() => window.close());
    await expect(w.locator('.all-changes-view')).toBeVisible({ timeout: 15_000 });
  });
});

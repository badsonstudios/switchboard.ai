// The activity bar and the Explorer, in the real app (E43 step 1, §5.37, §5.35).
//
// This was `files-tab.spec.ts`: the tree moved from a tab on the session card to
// a column that follows the focused session, and every claim that file made about
// the REAL bridge, placement policy and refusal is still made here. The rules
// (`lib/activity-bar`, `lib/explorer-target`), the row model and the component
// have their own unit tests. What only an e2e can say:
//
//   1. the icons switch one real column, and the choice is there after a restart;
//   2. focusing a real card re-roots the tree, and opening a file (which makes
//      the document the active panel) does NOT empty it;
//   3. `fs:listDir` survives the real preload and the real capability gate;
//   4. a click opens a viewer through §5.30's real placement policy; and
//   5. the REAL main process refuses a real escape.
//
// Rows are located by TEST ID, not by role: a control hidden by CSS is *not
// found* by `getByRole` rather than *not visible*, which turns a layout problem
// into a mysterious absence.
import { test, expect, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, registerTempDir, setTheme, uiValue } from './fixtures/app';

/**
 * A project folder with something worth browsing in it.
 *
 * A nested folder (so expansion is testable), a file at each level (so opening
 * is), a `.git` (so the omission is), and a DIRECTORY OUTSIDE the project with a
 * recognisable secret in it — the escape target. That sibling lives inside the
 * same registered temp dir and is never anything real on the machine.
 */
function seededProject(name = 'project'): { folder: string; outside: string } {
  const base = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-files-')));
  const folder = path.join(base, name);
  const outside = path.join(base, 'not-the-project');
  fs.mkdirSync(path.join(folder, 'src'), { recursive: true });
  fs.mkdirSync(path.join(folder, '.git'), { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(folder, 'PROGRESS.md'), '# Progress\n\nA heading and a line.\n');
  fs.writeFileSync(path.join(folder, 'src', 'deep-file.md'), '# Deep\n\nInside src.\n');
  fs.writeFileSync(path.join(folder, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(outside, 'SECRET.md'), '# do-not-read-me\n');
  return { folder, outside };
}

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const tree = (w: Page) => w.locator('[data-testid="file-tree"]');
const treeRow = (w: Page, name: string) =>
  w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name });
const icon = (w: Page, id: string) => w.locator(`[data-activity-view="${id}"]`);
const column = (w: Page) => w.locator('[data-activity-column="explorer"]');
const rail = (w: Page) => w.locator('nav');
const railRow = (w: Page, name: string) => rail(w).locator('.rail-row').filter({ hasText: name });

test.describe('the activity bar and the Explorer (E43)', () => {
  let a: LaunchedApp | undefined;

  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  /** Boot on a seeded project at the size the Windows CI screen really gives. */
  async function boot(name?: string): Promise<{ w: Page; folder: string; outside: string }> {
    const { folder, outside } = seededProject(name);
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMaximized()) win.unmaximize();
      win.setContentSize(1008, 700);
    });
    await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
    return { w, folder, outside };
  }

  async function openExplorer(): Promise<{ w: Page; folder: string; outside: string }> {
    const booted = await boot();
    await icon(booted.w, 'explorer').click();
    await expect(tree(booted.w)).toHaveAttribute('data-root', booted.folder, { timeout: 15_000 });
    return booted;
  }

  test('the icons switch the left column, collapse it, and the choice survives a relaunch', async () => {
    const { w, folder } = await boot();
    // as it always was, with the bar beside it, and no Files tab on the card
    await expect(rail(w)).toBeVisible();
    await expect(icon(w, 'sessions')).toHaveAttribute('aria-pressed', 'true');
    const order = await w.evaluate(() =>
      [...document.querySelectorAll('[data-testid="view-tabs"] [role="tab"]')].map(
        (el) => (el as HTMLElement).dataset.vtab
      )
    );
    expect(order).toEqual(['feed', 'diff', 'history', 'review-map']);

    const railWidth = (await rail(w).boundingBox())!.width;
    await icon(w, 'explorer').click();
    await expect(column(w)).toBeVisible();
    await expect(rail(w)).toHaveCount(0);
    await expect(icon(w, 'explorer')).toHaveAttribute('aria-pressed', 'true');
    // one width for the column, so the workspace beside it does not move
    expect((await column(w).boundingBox())!.width).toBe(railWidth);

    // Search takes the same column, and gives it back (search-view.spec.ts has the rest)
    await expect(icon(w, 'search')).not.toHaveAttribute('aria-disabled');
    await icon(w, 'search').click();
    await expect(w.getByTestId('search-input')).toBeVisible();
    await expect(column(w)).toHaveCount(0);
    await icon(w, 'explorer').click();
    await expect(column(w)).toBeVisible();

    // the lit icon collapses the column, and brings it back
    await icon(w, 'explorer').click();
    await expect(column(w)).toHaveCount(0);
    await expect(rail(w)).toHaveCount(0);
    await icon(w, 'explorer').click();
    await expect(column(w)).toBeVisible();

    // the same toggles from the keyboard
    await w.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await w.keyboard.press(`${MOD}+Shift+E`);
    await expect(column(w)).toHaveCount(0);
    await w.keyboard.press(`${MOD}+Shift+E`);
    await expect(column(w)).toBeVisible();
    await w.keyboard.press(`${MOD}+B`);
    await expect(rail(w)).toBeVisible();
    await expect(column(w)).toHaveCount(0);
    await icon(w, 'explorer').click();

    const { home } = a!;
    await expectSaved(home, (ws) => uiValue(ws, 'activityView') === 'explorer', 'the Explorer');
    await a!.close();
    a = await launchApp({ home });
    await expect(column(a.window)).toBeVisible({ timeout: 25_000 });
    await expect(rail(a.window)).toHaveCount(0);
    // ...on the restored session's folder
    await expect(tree(a.window)).toHaveAttribute('data-root', folder, { timeout: 25_000 });
  });

  test('it follows the focused session, and remembers what was open in each folder', async () => {
    const { w, folder: first } = await boot('first-project');
    const second = seededProject('second-project').folder;
    fs.writeFileSync(path.join(second, 'ONLY-IN-SECOND.md'), '# two\n');
    await a!.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, second);
    await rail(w).locator('[data-rail-add-session]').click();
    await expect(railRow(w, 'second-project')).toHaveCount(1, { timeout: 25_000 });

    // the new session is the focused one
    await icon(w, 'explorer').click();
    await expect(tree(w)).toHaveAttribute('data-root', second, { timeout: 15_000 });
    await expect(treeRow(w, 'ONLY-IN-SECOND.md')).toBeVisible({ timeout: 15_000 });

    // Focus the first one, on its own tab in the grid: the tree swaps to it.
    const cardTab = (name: string) => w.locator('.dv-tab').filter({ hasText: name }).first();
    await cardTab('first-project').click();
    await expect(tree(w)).toHaveAttribute('data-root', first, { timeout: 15_000 });
    await expect(w.getByTestId('explorer-session-title')).toHaveText('first-project');
    await expect(treeRow(w, 'ONLY-IN-SECOND.md')).toHaveCount(0);
    await treeRow(w, 'src').click();
    await expect(treeRow(w, 'deep-file.md')).toBeVisible({ timeout: 15_000 });

    await cardTab('second-project').click();
    await expect(tree(w)).toHaveAttribute('data-root', second, { timeout: 15_000 });
    // `src` was opened in the OTHER folder
    await expect(treeRow(w, 'src')).toBeVisible({ timeout: 15_000 });
    await expect(treeRow(w, 'deep-file.md')).toHaveCount(0);
    await cardTab('first-project').click();
    await expect(treeRow(w, 'deep-file.md')).toBeVisible({ timeout: 15_000 });

    // the picker browses the other folder, and focus does not move
    await w.getByTestId('explorer-session').click();
    await w.getByTestId('explorer-session-menu').getByRole('menuitemradio', { name: /second-project/ }).click();
    await expect(tree(w)).toHaveAttribute('data-root', second, { timeout: 15_000 });
    await expect(w.locator('.dv-active-tab').first()).toContainText('first-project');
    await w.getByTestId('explorer-follow').click();
    await expect(tree(w)).toHaveAttribute('data-root', first, { timeout: 15_000 });
  });

  test('it lists the session folder through the real bridge, and fits its column', async () => {
    const { w } = await openExplorer();
    // a wrong capability string would have had the broker refuse the channel and
    // left an error row in place of these
    await expect(treeRow(w, 'PROGRESS.md')).toBeVisible({ timeout: 15_000 });
    await expect(treeRow(w, 'src')).toBeVisible();
    // `.git` is not offered as a road
    await expect(treeRow(w, '.git')).toHaveCount(0);
    await expect(w.locator('[data-testid="file-tree-notice-error"]')).toHaveCount(0);

    // Nothing in the column runs past its edge, measured child by child.
    const over = await column(w).evaluate((el) => {
      const edge = el.getBoundingClientRect().right;
      return [...el.querySelectorAll('button, input, [role="treeitem"]')]
        .filter((c) => c.getBoundingClientRect().right > edge + 0.5)
        .map((c) => c.getAttribute('data-testid') ?? c.textContent);
    });
    expect(over).toEqual([]);
  });

  test('a folder expands lazily, and a file opens in the viewer with the tree still there', async () => {
    const { w, folder } = await openExplorer();

    // Nothing from inside `src` is on screen until it is asked for — the tree
    // expands one level at a time and main never walks ahead of it.
    await expect(treeRow(w, 'src')).toBeVisible({ timeout: 15_000 });
    await expect(treeRow(w, 'deep-file.md')).toHaveCount(0);
    await treeRow(w, 'src').click();
    await expect(treeRow(w, 'deep-file.md')).toBeVisible({ timeout: 15_000 });

    // THE PLACEMENT POLICY, FOR REAL: §5.30's own `document-open` route, proved
    // by the heading main read back through `fs:read`.
    await treeRow(w, 'deep-file.md').click();
    await expect(w.locator('[data-testid="document-viewer"]').first()).toBeVisible({ timeout: 15_000 });
    await expect(w.locator('[data-testid="doc-rendered"] h1').first()).toHaveText('Deep', {
      timeout: 15_000,
    });

    // The document is the ACTIVE PANEL now, and no session is. The Explorer
    // follows the last session, so it must still be on this folder.
    await expect(tree(w)).toHaveAttribute('data-root', folder);
    await expect(treeRow(w, 'deep-file.md')).toBeVisible();

    // §5.24 attribution, by CARD id (#1055: the live id drew nothing at all)
    const chip = w.locator('[data-testid="doc-attribution"]').first();
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute('aria-label', `Opened from the session ${path.basename(folder)}`);
  });

  test('Refresh picks up a new file, and so does coming back to the Explorer', async () => {
    const { w, folder } = await openExplorer();
    await expect(treeRow(w, 'PROGRESS.md')).toBeVisible({ timeout: 15_000 });

    // The honest half of the refresh story, stated as a test: a new file does
    // NOT appear on its own. `FileWatchService` watches files by signature and
    // cannot see an entry arrive, so there is no directory watch — and this is
    // the assertion that would fail first if someone later claimed there was.
    fs.writeFileSync(path.join(folder, 'ARRIVED-LATE.md'), '# late\n');
    await expect(treeRow(w, 'ARRIVED-LATE.md')).toHaveCount(0);
    await w.getByTestId('explorer-refresh').click();
    await expect(treeRow(w, 'ARRIVED-LATE.md')).toBeVisible({ timeout: 15_000 });

    fs.writeFileSync(path.join(folder, 'WHILE-AWAY.md'), '# away\n');
    await icon(w, 'sessions').click();
    await expect(tree(w)).toHaveCount(0);
    await icon(w, 'explorer').click();
    await expect(treeRow(w, 'WHILE-AWAY.md')).toBeVisible({ timeout: 15_000 });
  });

  test('the icons: a symbol per file type, and a folder that follows the theme live', async () => {
    const { folder } = seededProject('icons');
    const symbols: Record<string, string> = {
      'a.cs': 'C#',
      'b.py': 'py',
      'c.ps1': '>_',
      'd.html': '<>',
      'e.css': '#',
      'f.json': '{}',
      'g.md': 'M',
      'h.pdf': 'PDF',
      'i.csv': 'csv',
      'j.png': 'img',
      '.gitignore': 'git',
      LICENSE: '•',
    };
    for (const name of Object.keys(symbols)) fs.writeFileSync(path.join(folder, name), 'x\n');
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMaximized()) win.unmaximize();
      win.setContentSize(1008, 700);
    });
    await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
    await setTheme(w, 'nordic');
    await icon(w, 'explorer').click();
    await expect(treeRow(w, 'LICENSE')).toBeVisible({ timeout: 15_000 });

    for (const [name, symbol] of Object.entries(symbols)) {
      const mark = treeRow(w, name).locator('[data-file-symbol]');
      await expect(mark, name).toHaveText(symbol);
      // drawn inside its own slot: three letters must not run into the name
      const fits = await mark.evaluate((el) => el.scrollWidth <= el.clientWidth);
      expect(fits, `${name}: "${symbol}" fits its slot`).toBe(true);
    }

    // shut, then open
    const src = treeRow(w, 'src');
    await expect(src.locator('[data-tree-icon="folder-closed"]')).toBeVisible();
    await src.click();
    await expect(src.locator('[data-tree-icon="folder-open"]')).toBeVisible();
    await expect(src.locator('[data-tree-icon="arrow-open"]')).toBeVisible();

    /** what the window really painted: the folder's fill and edge, one symbol */
    const paint = (): Promise<{ fill: string; edge: string; json: string }> =>
      w.evaluate(() => {
        const at = (sel: string): CSSStyleDeclaration => getComputedStyle(document.querySelector(sel)!);
        const folder = at('[data-tree-icon="folder-open"] path');
        return { fill: folder.fill, edge: folder.stroke, json: at('[data-file-symbol="json"]').color };
      });
    const dark = await paint();
    expect(dark.fill, 'an outlined folder on nordic').toBe('rgba(0, 0, 0, 0)');

    // the same tree, repainted: nothing is closed, re-read or re-opened
    await setTheme(w, 'daylight');
    await expect.poll(async () => (await paint()).fill, { message: 'a yellow folder on daylight' }).toBe(
      'rgb(242, 201, 76)'
    );
    const light = await paint();
    expect(light.edge).not.toBe(dark.edge);
    expect(light.json).not.toBe(dark.json);
    await expect(src.locator('[data-tree-icon="folder-open"]')).toBeVisible();

    // the file's own tab wears the same symbol, in the same ink
    await treeRow(w, 'f.json').click();
    const tabMark = w.locator('.dv-tab [data-file-symbol="json"]');
    await expect(tabMark).toHaveText('{}', { timeout: 15_000 });
    expect(await tabMark.evaluate((el) => getComputedStyle(el).color)).toBe(light.json);
  });

  test('THE REAL MAIN PROCESS refuses a real escape, and says nothing about it', async () => {
    // `list-dir.test.ts` proves the guard. This proves the guard is the one
    // actually wired to the channel the renderer can reach — the gap a unit test
    // cannot close, and the reason a correct guard in an unwired module would
    // still be a hole.
    const { w, folder, outside } = await openExplorer();
    await expect(treeRow(w, 'PROGRESS.md')).toBeVisible({ timeout: 15_000 });

    const answers = await w.evaluate(
      async ([root, out]) => {
        const api = window.switchboard.files;
        return {
          // a `..` walk out of the session folder
          climb: await api.listDir(root, `${root}/../not-the-project`),
          // the sibling, named outright
          named: await api.listDir(root, out),
          // the parent itself
          parent: await api.listDir(root, `${root}/..`),
          // and the sharpest renderer-side lie available: claim the off-limits
          // folder IS your root. Declaring a root grants nothing.
          lying: await api.listDir(out, out),
          // …while the folder it was actually given still works, which is what
          // proves the four above are refusals and not a broken channel.
          real: await api.listDir(root),
        };
      },
      [folder.split(path.sep).join('/'), outside.split(path.sep).join('/')]
    );

    expect(answers.climb).toEqual({ ok: false, reason: 'out-of-scope' });
    expect(answers.named).toEqual({ ok: false, reason: 'out-of-scope' });
    expect(answers.parent).toEqual({ ok: false, reason: 'out-of-scope' });
    expect(answers.lying).toEqual({ ok: false, reason: 'out-of-scope' });
    expect(answers.real.ok).toBe(true);
    // AND NOT ONE NAME LEAKED. A refusal that still carried the entry list
    // would pass every assertion above.
    expect(JSON.stringify(answers)).not.toContain('SECRET.md');
    expect(JSON.stringify(answers)).not.toContain('do-not-read-me');
  });
});

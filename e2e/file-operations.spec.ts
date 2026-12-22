// Making, renaming and deleting files in the Explorer, and dragging one into a
// prompt (E43 step 8, issue 2095, §5.37).
//
// What main refuses is `main/fs/file-ops.test.ts` and `ipc.test.ts`; the rows, the
// keys and the texts are `ExplorerFiles.test.tsx`. What only the real app can show:
//
//   1. the tree, the real bridge and the real disk agree, without a Refresh;
//   2. a real Monaco keeps its text and its undo through a rename, and follows the
//      file under its new name, in the main window and in a popped-out one;
//   3. a deleted file is in the system's bin (`fixtures/recycle-bin.ts` says what
//      that means on each system), and unsaved text can be put back;
//   4. a real drag ends in the composer as an attachment, and is not sent.
//
// Everything deleted here was made here, and is taken out of the bin again.
import { test, expect, type Locator, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, type LaunchedApp, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';
import { testBin, type TestBin } from './fixtures/recycle-bin';

const treeRow = (w: Page, name: string): Locator =>
  w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name });
const field = (w: Page): Locator => w.getByTestId('file-tree-name');
const menu = (w: Page): Locator => w.getByTestId('file-tree-menu');
const item = (w: Page, id: string): Locator => menu(w).locator(`[data-group-menu-item="${id}"]`);
const dialog = (w: Page): Locator => w.getByTestId('delete-files-dialog');
const tab = (w: Page, name: string): Locator => w.locator('.dv-tab').filter({ hasText: name });
const editor = (w: Page, name: string): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: name }) });
const lines = (pane: Locator): Locator => pane.locator('[data-testid="doc-source"] .view-lines');
const chips = (w: Page): Locator => w.locator('[data-composer-attachment]');

test.describe('files in the Explorer (issue 2095)', () => {
  let a: LaunchedApp | undefined;
  let bin: TestBin;
  let folder: string;
  let real: string;

  test.beforeEach(() => {
    bin = testBin();
    folder = tempProjectFolder();
    real = fs.realpathSync.native(folder);
    fs.mkdirSync(path.join(folder, 'src'));
    fs.writeFileSync(path.join(folder, 'src', 'deep.txt'), 'deep\n');
    fs.writeFileSync(path.join(folder, 'alpha.txt'), 'one\ntwo\n');
    fs.writeFileSync(path.join(folder, 'beta.txt'), 'beta\n');
    fs.writeFileSync(path.join(folder, 'notes.md'), '# Notes\n');
  });
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    try {
      await launched?.cleanup();
    } finally {
      bin.removeFrom(real);
    }
  });

  async function boot(height = 700): Promise<Page> {
    a = await launchApp({ seedFolder: folder, env: { ...bin.env, SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    await a.app.evaluate(({ BrowserWindow }, h) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMaximized()) win.unmaximize();
      win.setContentSize(1008, h);
    }, height);
    await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
    await w.locator('[data-activity-view="explorer"]').click();
    await expect(treeRow(w, 'alpha.txt')).toBeVisible({ timeout: 15_000 });
    return w;
  }

  async function open(w: Page, name: string): Promise<Locator> {
    await treeRow(w, name).click();
    const pane = editor(w, name);
    await expect(lines(pane)).toBeVisible({ timeout: 15_000 });
    return pane;
  }
  async function typeFirst(page: Page, pane: Locator, typed: string): Promise<void> {
    await pane.locator('.view-line').first().click();
    await page.keyboard.press('Home');
    await page.keyboard.type(typed);
    await expect(lines(pane)).toContainText(typed);
  }
  const onDisk = (...name: string[]): string => fs.readFileSync(path.join(folder, ...name), 'utf8');
  const names = (...dir: string[]): string[] => fs.readdirSync(path.join(folder, ...dir)).sort();

  for (const height of [700, 560]) {
    test(`a new file and a new folder, named in the tree, at 1008x${height}`, async () => {
      const w = await boot(height);
      await w.getByTestId('explorer-new-file').click();
      await expect(field(w)).toBeFocused();
      // a name that is in use keeps the field, and the file that has it
      await field(w).fill('alpha.txt');
      await field(w).press('Enter');
      await expect(w.getByTestId('file-tree-name-problem')).toContainText('already used');
      expect(onDisk('alpha.txt')).toBe('one\ntwo\n');
      await field(w).fill('made.txt');
      await field(w).press('Enter');
      await expect(field(w)).toHaveCount(0);
      await expect(treeRow(w, 'made.txt')).toBeFocused();
      await expect(editor(w, 'made.txt')).toBeVisible({ timeout: 15_000 });
      expect(onDisk('made.txt')).toBe('');

      // the folder's own menu: the new one goes in it, though it was closed
      await treeRow(w, 'src').click({ button: 'right' });
      await expect(item(w, 'delete')).toBeInViewport({ ratio: 1 });
      await item(w, 'newFolder').click();
      await field(w).fill('inner');
      await field(w).press('Enter');
      await expect(treeRow(w, 'inner')).toBeVisible();
      await expect(treeRow(w, 'deep.txt')).toBeVisible();
      expect(names('src')).toEqual(['deep.txt', 'inner']);
      // and nothing was left behind by the making
      expect(names().filter((n) => n.includes('.tmp'))).toEqual([]);
    });
  }

  test('a rename: the open editor goes along with its unsaved text and its undo', async () => {
    const w = await boot();
    const pane = await open(w, 'alpha.txt');
    await typeFirst(w, pane, 'mine ');
    await treeRow(w, 'alpha.txt').focus();
    await treeRow(w, 'alpha.txt').press('F2');
    await field(w).pressSequentially('renamed');
    await field(w).press('Enter');
    await expect(treeRow(w, 'renamed.txt')).toBeFocused();
    await expect(treeRow(w, 'alpha.txt')).toHaveCount(0);
    expect(names()).toEqual(expect.arrayContaining(['renamed.txt']));
    expect(names()).not.toContain('alpha.txt');
    expect(onDisk('renamed.txt')).toBe('one\ntwo\n');

    await expect(tab(w, 'renamed.txt')).toHaveCount(1);
    const now = editor(w, 'renamed.txt');
    await expect(lines(now)).toContainText('mine one');
    await expect(tab(w, 'renamed.txt').getByTestId('editor-tab-dirty')).toBeVisible();
    // the same undo (the word and its space are a step each), and then the redo
    await now.locator('.view-line').first().click();
    await w.keyboard.press('Control+z');
    await w.keyboard.press('Control+z');
    await expect(lines(now)).not.toContainText('mine');
    await w.keyboard.press('Control+y');
    await w.keyboard.press('Control+y');
    await expect(lines(now)).toContainText('mine one');
    await w.keyboard.press('Control+s');
    await expect.poll(() => onDisk('renamed.txt')).toBe('mine one\ntwo\n');
    expect(names()).not.toContain('alpha.txt');

    // followed under the new name: what another program writes arrives
    fs.writeFileSync(path.join(folder, 'renamed.txt'), 'from outside\n');
    await expect(lines(now)).toContainText('from outside', { timeout: 15_000 });

    // the finder has the new name and not the old one
    await w.getByTestId('explorer-go-to-file').click();
    await w.getByTestId('quick-open-input').fill('txt');
    await expect(w.getByTestId('quick-open-row').filter({ hasText: 'renamed.txt' })).toBeVisible();
    await expect(w.getByTestId('quick-open-row').filter({ hasText: 'alpha.txt' })).toHaveCount(0);
    await w.keyboard.press('Escape');

    // opened again by its new name, it is the tab that is there
    await treeRow(w, 'renamed.txt').click();
    await expect(tab(w, 'renamed.txt')).toHaveCount(1);
  });

  // Only a real click shows this: the browser moves the keyboard while the field goes.
  test('clicking away from a name gives it up, and what is typed next is typed there', async () => {
    const w = await boot();
    const box = w.locator('[data-composer-dropzone] textarea').first();
    await treeRow(w, 'alpha.txt').focus();
    await treeRow(w, 'alpha.txt').press('F2');
    await field(w).fill('other.txt');
    await box.click();
    await expect(field(w)).toHaveCount(0);
    await w.keyboard.type('fix it now');
    await expect(box).toHaveValue('fix it now');
    await w.keyboard.press('Delete');
    await expect(dialog(w)).toHaveCount(0);
    expect(names()).toContain('alpha.txt');
    expect(names()).not.toContain('other.txt');
  });

  test('a renamed folder takes its open files along; only the case can change too', async () => {
    const w = await boot();
    await treeRow(w, 'src').click();
    const pane = await open(w, 'deep.txt');
    await typeFirst(w, pane, 'mine ');
    await treeRow(w, 'src').click({ button: 'right' });
    await item(w, 'rename').click();
    await field(w).fill('SRC');
    await field(w).press('Enter');
    await expect(treeRow(w, 'SRC')).toBeFocused();
    expect(names()).toContain('SRC');
    await expect(treeRow(w, 'deep.txt')).toBeVisible();
    await editor(w, 'deep.txt').locator('.view-line').first().click();
    await w.keyboard.press('Control+s');
    await expect.poll(() => onDisk('SRC', 'deep.txt')).toBe('mine deep\n');
    await expect(w.getByTestId('doc-gone')).toHaveCount(0);
  });

  test('a popped-out editor follows a rename too, and can put its deleted file back', async () => {
    skipPopoutOnLinux();
    const w = await boot();
    const pane = await open(w, 'alpha.txt');
    const button = pane.getByTestId('doc-popout');
    if (await button.isVisible()) await button.click();
    else {
      await pane.getByTestId('doc-more').click();
      await w.getByRole('menu', { name: 'More document options' }).getByText(/own window/i).click();
    }
    const popouts = (): Page[] => a!.app.windows().filter((p) => p.url().includes('popout.html'));
    await expect.poll(() => popouts().length, { timeout: 15_000 }).toBe(1);
    const page = popouts()[0];
    await expect(lines(editor(page, 'alpha.txt'))).toBeVisible({ timeout: 15_000 });
    await typeFirst(page, editor(page, 'alpha.txt'), 'mine ');

    await w.bringToFront();
    await treeRow(w, 'alpha.txt').focus();
    await treeRow(w, 'alpha.txt').press('F2');
    await field(w).fill('out.txt');
    await field(w).press('Enter');
    const out = editor(page, 'out.txt');
    await expect(lines(out)).toContainText('mine one', { timeout: 15_000 });

    await treeRow(w, 'out.txt').press('Delete');
    await expect(w.getByTestId('delete-files-unsaved')).toContainText('out.txt');
    await w.getByTestId('delete-files-go').click();
    await expect(treeRow(w, 'out.txt')).toHaveCount(0);
    await expect(out.getByTestId('doc-gone')).toContainText('unsaved text is still here', { timeout: 15_000 });
    await out.getByTestId('doc-save-back').click();
    await expect.poll(() => names().includes('out.txt') && onDisk('out.txt')).toBe('mine one\ntwo\n');
    await expect(out.getByTestId('doc-gone')).toHaveCount(0);
    await expect(treeRow(w, 'out.txt')).toHaveCount(1);
  });

  test('delete asks, takes several at once, and they are in the bin', async () => {
    const w = await boot(560);
    await treeRow(w, 'alpha.txt').click();
    await treeRow(w, 'src').click({ modifiers: ['ControlOrMeta'] });
    await treeRow(w, 'src').press('Delete');
    await expect(dialog(w)).toContainText('Delete 2 items?');
    await expect(w.getByTestId('delete-files-folders')).toBeVisible();
    await expect(w.getByTestId('delete-files-go')).toBeInViewport({ ratio: 1 });
    await w.keyboard.press('Escape');
    await expect(dialog(w)).toHaveCount(0);
    expect(names()).toEqual(expect.arrayContaining(['alpha.txt', 'src']));

    await treeRow(w, 'src').press('Delete');
    await w.getByTestId('delete-files-go').click();
    await expect(dialog(w)).toHaveCount(0, { timeout: 20_000 });
    await expect(treeRow(w, 'alpha.txt')).toHaveCount(0);
    await expect(treeRow(w, 'src')).toHaveCount(0);
    await expect(treeRow(w, 'beta.txt')).toBeFocused();
    expect(names()).not.toContain('alpha.txt');
    expect(names()).not.toContain('src');
    expect(bin.has(path.join(folder, 'alpha.txt'))).toBe(true);
    expect(bin.has(path.join(folder, 'src'))).toBe(true);
    // what is left in the editor is the last version, and it says so
    await expect(editor(w, 'alpha.txt').getByTestId('doc-gone')).toBeVisible({ timeout: 15_000 });
  });

  test('the real bridge refuses what is not in the session’s folder', async () => {
    const outside = tempProjectFolder();
    fs.writeFileSync(path.join(outside, 'theirs.txt'), 'theirs');
    const before = fs.readdirSync(outside);
    const w = await boot();
    const answers = await w.evaluate(
      async ({ root, other }) => {
        const { files } = (window as unknown as {
          switchboard: { files: Record<'create' | 'rename' | 'trash', (r: unknown) => Promise<unknown>> };
        }).switchboard;
        return [
          await files.create({ root, dir: other, name: 'x.txt', kind: 'file' }),
          await files.rename({ root: other, path: `${other}/theirs.txt`, name: 'x.txt' }),
          await files.rename({ root, path: `${root}/alpha.txt`, name: '../x.txt' }),
          await files.trash({ root, paths: [root] }),
          await files.trash({ root, paths: [`${other}/theirs.txt`] }),
        ];
      },
      { root: folder, other: outside }
    );
    expect(answers).toEqual([
      expect.objectContaining({ ok: false, reason: 'out-of-scope' }),
      expect.objectContaining({ ok: false, reason: 'out-of-scope' }),
      expect.objectContaining({ ok: false, reason: 'name-slash' }),
      { ok: true, results: [expect.objectContaining({ ok: false, reason: 'root' })] },
      { ok: true, results: [expect.objectContaining({ ok: false, reason: 'out-of-scope' })] },
    ]);
    expect(fs.readdirSync(outside)).toEqual(before);
  });

  test('a file dragged onto the prompt is attached, one dropped with Shift is its path, and neither is sent', async () => {
    const w = await boot();
    const zone = w.locator('[data-composer-dropzone]').first();
    await expect(zone).toBeVisible();
    await treeRow(w, 'notes.md').dragTo(zone);
    await expect(chips(w)).toHaveCount(1);
    await expect(chips(w)).toHaveAttribute('data-composer-attachment', 'notes.md');

    const box = zone.locator('textarea');
    await expect(box).toHaveValue('');
    await w.keyboard.down('Shift');
    await treeRow(w, 'beta.txt').dragTo(zone);
    await w.keyboard.up('Shift');
    await expect(box).toHaveValue(/^".*beta\.txt" $/);
    await expect(chips(w)).toHaveCount(1);

    // the same from the menu, for whoever does not drag
    await treeRow(w, 'alpha.txt').click({ button: 'right' });
    await item(w, 'addToPrompt').click();
    await expect(chips(w)).toHaveCount(2);
    await expect(box).toBeFocused();
    // nothing went: sending would have emptied the box and taken the files
    await expect(box).toHaveValue(/^".*beta\.txt" $/);
  });
});

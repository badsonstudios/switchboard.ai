// Files open as editor panels beside the sessions (E43 step 2, issue 2086, §5.37).
//
// The rules have unit tests: which language a file is (`editor-language`), which
// view shows it (`editor-views`), what the breadcrumb and the status bar say. What
// only the real app can show:
//
//   1. the lazy grammar chunks load from the packaged renderer and really colour
//      the text, in the main window and in a popped-out one;
//   2. a tab can be DRAGGED onto a session card's edge and both stay usable;
//   3. the stripe on each tab is its own session's colour, side by side;
//   4. everything on the rows fits the smallest window CI has.
//
// Every test runs at 1008x700, the size the Windows CI screen really gives.
import { test, expect, Page, Locator } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';

const CS = `using System;

namespace Shop
{
    public class Basket
    {
        // how many
        public int Count { get; set; }

        public string Describe(string who)
        {
            return who + " has " + Count;
        }
    }
}
`;
const PY = `# totals
def total(items):
    """Add them up."""
    return sum(i.price for i in items if i.price > 0)
`;
const PS1 = `param([string]$Name = "world")

function Get-Greeting {
    # say it
    if ($Name -eq "") { return 0 }
    return "Hello $Name"
}
`;

function project(): string {
  const folder = tempProjectFolder();
  fs.mkdirSync(path.join(folder, 'src', 'shop'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'src', 'shop', 'Basket.cs'), CS.split('\n').join('\r\n'));
  fs.writeFileSync(path.join(folder, 'totals.py'), PY);
  fs.writeFileSync(path.join(folder, 'greet.ps1'), PS1);
  fs.writeFileSync(path.join(folder, 'NOTES.md'), '# Notes\n\nSome text.\n');
  return folder;
}

const treeRow = (w: Page, name: string): Locator =>
  w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name });
const tab = (w: Page, name: string): Locator => w.locator('.dv-tab').filter({ hasText: name });
/** the viewer whose breadcrumb names this file */
const editor = (w: Page, name: string): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: name }) });
const language = (w: Page, name: string): Locator => editor(w, name).getByTestId('doc-language');
const composer = (w: Page): Locator => w.locator('textarea.composer-box:visible').first();

/**
 * Whether the LANGUAGE coloured the text: a keyword, a comment and a string are
 * in three inks. Counting inks is not enough, because Monaco colours brackets by
 * depth before (and without) any grammar.
 */
const coloured = (view: Locator, words: { keyword: string; comment: string; text: string }): Promise<boolean> =>
  view.locator('[data-testid="doc-source"] .view-lines').evaluate((lines, want) => {
    const win = lines.ownerDocument.defaultView!;
    const leaves = [...lines.querySelectorAll('.view-line span span')];
    const ink = (word: string): string | undefined => {
      // Monaco draws a space as a no-break space
      const hit = leaves.find((el) => el.textContent?.replaceAll(String.fromCharCode(160), ' ').includes(word));
      return hit && win.getComputedStyle(hit).color;
    };
    const all = [ink(want.keyword), ink(want.comment), ink(want.text)];
    return all.every(Boolean) && new Set(all).size === 3;
  }, words);
const IN_CS = { keyword: 'namespace', comment: 'how many', text: ' has ' };
const IN_PY = { keyword: 'def', comment: '# totals', text: 'Add them up' };
const IN_PS1 = { keyword: 'function', comment: 'say it', text: 'world' };

/** a view control, on the header or in the menu a narrow pane folds it into */
async function pickView(w: Page, pane: Locator, name: 'Rendered' | 'Source' | 'Split'): Promise<void> {
  const button = pane.getByRole('button', { name, exact: true });
  if (await button.isVisible()) {
    await button.click();
    return;
  }
  await pane.getByTestId('doc-more').click();
  await w.getByRole('menu', { name: 'More document options' }).getByText(name, { exact: true }).click();
}

/** the colour of a tab's top stripe, as painted */
const stripe = (t: Locator): Promise<string> =>
  t.locator('[data-editor-stripe]').evaluate((el) => {
    const shadow = getComputedStyle(el).boxShadow;
    return /(?:rgba?|color|oklch|oklab)\([^)]*\)/.exec(shadow)?.[0] ?? shadow;
  });

test.describe('files as editor panels beside the sessions (issue 2086)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  async function boot(folder: string): Promise<Page> {
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMaximized()) win.unmaximize();
      win.setContentSize(1008, 700);
    });
    await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
    await w.locator('[data-activity-view="explorer"]').click();
    await expect(w.locator('[data-testid="file-tree"]')).toHaveAttribute('data-root', folder, { timeout: 15_000 });
    return w;
  }

  async function open(w: Page, name: string): Promise<void> {
    await treeRow(w, name).click();
    await expect(editor(w, name)).toBeVisible({ timeout: 15_000 });
  }

  test('C#, Python and PowerShell open coloured, with the language under the text; a file already open is focused', async () => {
    const w = await boot(project());
    await treeRow(w, 'src').click();
    await treeRow(w, 'shop').click();

    await open(w, 'Basket.cs');
    await expect(language(w, 'Basket.cs')).toHaveText('C#');
    await expect.poll(() => coloured(editor(w, 'Basket.cs'), IN_CS), { timeout: 15_000 }).toBe(true);
    // the rest of the bar, from the file as it is on disk
    const bar = editor(w, 'Basket.cs').getByTestId('doc-status');
    await expect(bar.getByTestId('doc-position')).toHaveText('Ln 1, Col 1');
    await expect(bar.getByTestId('doc-encoding')).toHaveText('UTF-8');
    await expect(bar.getByTestId('doc-line-endings')).toHaveText('CRLF');
    // folder > folder > file, and the symbol once the cursor is in one
    await expect(editor(w, 'Basket.cs').getByTestId('doc-dir')).toHaveText(/src.*shop/);
    await editor(w, 'Basket.cs').locator('.view-line', { hasText: 'return who' }).click();
    await expect(bar.getByTestId('doc-position')).toHaveText(/^Ln 12, /);
    await expect(editor(w, 'Basket.cs').getByTestId('doc-symbol')).toContainText('Describe');
    // read-only: typing changes nothing
    await w.keyboard.type('zzz');
    await expect(editor(w, 'Basket.cs').locator('.view-lines')).not.toContainText('zzz');

    await open(w, 'totals.py');
    await expect(language(w, 'totals.py')).toHaveText('Python');
    await expect.poll(() => coloured(editor(w, 'totals.py'), IN_PY), { timeout: 15_000 }).toBe(true);
    await expect(editor(w, 'totals.py').getByTestId('doc-line-endings')).toHaveText('LF');

    await open(w, 'greet.ps1');
    await expect(language(w, 'greet.ps1')).toHaveText('PowerShell');
    await expect.poll(() => coloured(editor(w, 'greet.ps1'), IN_PS1), { timeout: 15_000 }).toBe(true);

    // three files, three tabs in one group; asking for one again shows its tab
    await expect(w.locator('[data-editor-stripe]')).toHaveCount(3);
    await treeRow(w, 'Basket.cs').click();
    await expect(editor(w, 'Basket.cs')).toBeVisible();
    await expect(w.locator('[data-editor-stripe]')).toHaveCount(3);
    await expect(w.locator('.dv-tab.dv-active-tab', { hasText: 'Basket.cs' })).toHaveCount(1);

    // the middle button closes a tab, and only that one
    await tab(w, 'totals.py').click({ button: 'middle' });
    await expect(tab(w, 'totals.py')).toHaveCount(0);
    await expect(w.locator('[data-editor-stripe]')).toHaveCount(2);
    await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible();
  });

  test('a line is gone to by number, and Source keeps its place across a look at Rendered', async () => {
    const folder = project();
    const lines = Array.from({ length: 300 }, (_, i) => `line number ${i + 1}`).join('\n');
    fs.writeFileSync(path.join(folder, 'LONG.md'), `# Long\n\n${lines}\n`);
    const w = await boot(folder);
    await open(w, 'LONG.md');
    const pane = editor(w, 'LONG.md');
    const wanted = pane.locator('.view-line', { hasText: /^line.number.200$/ });

    await pickView(w, pane, 'Source');
    await pane.getByTestId('doc-position').click();
    await w.keyboard.type('202');
    await w.keyboard.press('Enter');
    await expect(pane.getByTestId('doc-position')).toHaveText('Ln 202, Col 1');
    await expect(wanted).toBeInViewport();

    await pickView(w, pane, 'Rendered');
    await expect(pane.getByTestId('doc-source')).toHaveCount(0);
    await pickView(w, pane, 'Source');
    await expect(wanted).toBeInViewport();
  });

  test('its tab is dragged under a live session card, and both are usable', async () => {
    const folder = project();
    const w = await boot(folder);
    await open(w, 'totals.py');

    // Dragged by a real pointer onto the bottom edge of the card's own group.
    const card = w.locator('.dv-groupview').filter({ has: w.locator('[data-testid="view-tabs"]') }).first();
    const before = (await card.boundingBox())!;
    const from = (await tab(w, 'totals.py').boundingBox())!;
    const sx = from.x + from.width / 3;
    const sy = from.y + from.height / 2;
    await w.mouse.move(sx, sy);
    await w.mouse.down();
    await w.mouse.move(sx - 6, sy + 6, { steps: 4 });
    const drop = { x: before.x + before.width / 2, y: before.y + before.height - 24 };
    await w.mouse.move(drop.x, drop.y, { steps: 12 });
    await w.mouse.move(drop.x + 1, drop.y);
    await expect(w.locator('.dv-drop-target-selection, .dv-drop-target-anchor').first()).toBeVisible();
    await w.mouse.up();

    await expect
      .poll(async () => {
        const doc = await editor(w, 'totals.py').boundingBox();
        const top = await card.boundingBox();
        return !!doc && !!top && doc.y >= top.y + top.height - 2 && Math.abs(doc.x - top.x) < 12;
      })
      .toBe(true);

    // the session under it takes a prompt...
    await composer(w).click();
    await composer(w).fill('still here');
    await expect(composer(w)).toHaveValue('still here');
    // ...and the file beside it still answers the keyboard and the mouse
    await editor(w, 'totals.py').locator('.view-line', { hasText: 'return' }).click();
    await expect(editor(w, 'totals.py').getByTestId('doc-position')).toHaveText(/^Ln 4, /);
    await expect(composer(w)).toHaveValue('still here');
  });

  test("two sessions' files in one group carry two colours, and a closed session's file stays open and says so", async () => {
    const one = project();
    const two = project();
    fs.writeFileSync(path.join(two, 'other.py'), PY);
    const w = await boot(one);
    await open(w, 'totals.py');

    await a!.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, two);
    await w.locator('[data-activity-view="sessions"]').click();
    await w.locator('nav [data-rail-add-session]').click();
    await expect(w.locator('nav .rail-row')).toHaveCount(2, { timeout: 25_000 });
    await w.locator('[data-activity-view="explorer"]').click();
    await expect(w.locator('[data-testid="file-tree"]')).toHaveAttribute('data-root', two, { timeout: 15_000 });
    await open(w, 'other.py');

    // one group holds both
    const group = w.locator('.dv-groupview').filter({ has: w.locator('[data-editor-stripe]') });
    await expect(group).toHaveCount(1);
    await expect(group.locator('[data-editor-stripe]')).toHaveCount(2);
    const first = await stripe(tab(w, 'totals.py'));
    const second = await stripe(tab(w, 'other.py'));
    expect(first).toMatch(/\(/);
    expect(second).toMatch(/\(/);
    expect(second).not.toBe(first);
    await expect(editor(w, 'other.py').getByTestId('doc-attribution')).toContainText(path.basename(two));

    // the second session ends; its file does not
    w.once('dialog', (d) => void d.accept());
    await tab(w, path.basename(two)).getByTitle('Close (ends the session)').click();
    await expect(tab(w, path.basename(two))).toHaveCount(0, { timeout: 15_000 });
    await tab(w, 'other.py').click();
    const chip = editor(w, 'other.py').getByTestId('doc-attribution');
    await expect(chip).toContainText(path.basename(two));
    await expect(chip).toContainText('session closed');
    await expect(editor(w, 'other.py').locator('.view-lines')).toContainText('def total');
    // the first session is still there, and its file still wears its colour
    expect(await stripe(tab(w, 'totals.py'))).toBe(first);
  });

  test('Markdown splits, a large file says it is cut off, and long names fit the pane', async () => {
    const folder = project();
    const long = `${'a-very-long-file-name-'.repeat(6)}end.py`;
    fs.writeFileSync(path.join(folder, long), PY);
    // past the 2 MiB a read is capped at (§5.30)
    fs.writeFileSync(path.join(folder, 'huge.py'), 'x = 1\n'.repeat(450_000));
    const w = await boot(folder);

    await open(w, 'NOTES.md');
    const notes = editor(w, 'NOTES.md');
    await expect(notes.locator('[data-testid="doc-rendered"] h1')).toHaveText('Notes');
    await pickView(w, notes, 'Split');
    await expect(notes.locator('[data-testid="doc-source"] .view-lines')).toContainText('# Notes');
    await expect(notes.locator('[data-testid="doc-rendered"] h1')).toBeVisible();
    await expect(notes.getByTestId('doc-language')).toHaveText('Markdown');

    await open(w, 'huge.py');
    await expect(editor(w, 'huge.py').getByTestId('doc-truncated')).toBeVisible();
    await expect(language(w, 'huge.py')).toHaveText('Python');

    await open(w, long);
    const pane = editor(w, long);
    await pane.locator('.view-line', { hasText: 'return' }).click();
    const over = await pane.evaluate((el) => {
      const edge = el.getBoundingClientRect().right;
      return [...el.querySelectorAll('.doc-header button, .doc-crumbs > *, .doc-status-item')]
        .filter((c) => c.getBoundingClientRect().width > 0 && c.getBoundingClientRect().right > edge + 0.5)
        .map((c) => c.getAttribute('data-testid') ?? c.textContent);
    });
    expect(over).toEqual([]);
    // the name gave way inside its own row, and still starts with its start
    expect(await pane.getByTestId('doc-name').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  });

  test('a popped-out file is coloured in its own window, and its status bar works there', async () => {
    skipPopoutOnLinux();
    const w = await boot(project());
    await open(w, 'greet.ps1');
    await expect.poll(() => coloured(editor(w, 'greet.ps1'), IN_PS1), { timeout: 15_000 }).toBe(true);

    const popOut = editor(w, 'greet.ps1').getByTestId('doc-popout');
    if (await popOut.isVisible()) await popOut.click();
    else {
      await editor(w, 'greet.ps1').getByTestId('doc-more').click();
      await w.getByRole('menu', { name: 'More document options' }).getByText(/pop out/i).click();
    }
    await expect
      .poll(() => a!.app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 15_000 })
      .toBe(1);
    const popout = a!.app.windows().find((p) => p.url().includes('popout.html'))!;
    await popout.waitForLoadState('domcontentloaded');
    await expect(language(popout, 'greet.ps1')).toHaveText('PowerShell', { timeout: 15_000 });
    await expect.poll(() => coloured(editor(popout, 'greet.ps1'), IN_PS1), { timeout: 15_000 }).toBe(true);
    await editor(popout, 'greet.ps1').locator('.view-line', { hasText: 'say it' }).click();
    await expect(editor(popout, 'greet.ps1').getByTestId('doc-position')).toHaveText(/^Ln 4, /);
    await expect(editor(popout, 'greet.ps1').getByTestId('doc-symbol')).toContainText('Get-Greeting');
    // go-to-line asks in the window it was pressed in
    await editor(popout, 'greet.ps1').getByTestId('doc-position').click();
    await popout.keyboard.type('6');
    await popout.keyboard.press('Enter');
    await expect(editor(popout, 'greet.ps1').getByTestId('doc-position')).toHaveText(/^Ln 6, /);

    // hand the window back through its own close (the popout teardown rule)
    await popout.evaluate(() => window.close());
    await expect(editor(w, 'greet.ps1')).toBeVisible({ timeout: 15_000 });
  });
});

// Editing and saving a file in the editor panel (E43 step 5, issue 2091, §5.37).
//
// The rules have unit tests (`write-file`, `encode-text`, `edit-buffer`,
// `line-breaks`, `unsaved-files`), on a stand-in for Monaco's text model. What
// only the real app can show:
//
//   1. the REAL model's text, joined and encoded, is the file on disk to the
//      byte apart from what was typed, for every kind of file a user might have;
//   2. the keys, the dot, the close question and the quit question are joined up,
//      in the main window and in a popped-out one;
//   3. with the switch off, which is how it ships, a file is read-only as before.
//
// Every test runs at 1008x700, the size the Windows CI screen really gives.
import { test, expect, Page, Locator } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { clickClosingItsWindow, launchApp, LaunchedApp, LaunchOptions, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';

/** the one switch: `src/shared/edit-files.ts` */
const EDITING = { SWITCHBOARD_EDIT_FILES: '1' };

const E_ACUTE = 0xe9;
/** "cafe" with an accent and two curly quotes, in Windows-1252, on two lines */
const CP1252 = Buffer.concat([
  Buffer.from('caf'),
  Buffer.from([E_ACUTE, 0x20, 0x93]),
  Buffer.from('d'),
  Buffer.from([E_ACUTE]),
  Buffer.from('j'),
  Buffer.from([0xe0]),
  Buffer.from(' vu'),
  Buffer.from([0x94]),
  Buffer.from('\r\nsecond line\r\n'),
]);
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

const FILES: Record<string, Buffer> = {
  'crlf.txt': Buffer.from('one\r\ntwo\r\nthree\r\n'),
  'bom.txt': Buffer.concat([BOM, Buffer.from('one\ntwo')]),
  'old.txt': CP1252,
  'mixed.txt': Buffer.from('one\r\ntwo\nthree\r\nfour'),
  'NOTES.md': Buffer.from('# Notes\n\nSome text.\n\n[other](./other.md)\n'),
  'other.md': Buffer.from('# Other\n'),
};

function project(): string {
  const folder = tempProjectFolder();
  for (const [name, bytes] of Object.entries(FILES)) fs.writeFileSync(path.join(folder, name), bytes);
  return folder;
}

const treeRow = (w: Page, name: string): Locator =>
  w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name });
const tab = (w: Page, name: string): Locator => w.locator('.dv-tab').filter({ hasText: name });
const dot = (w: Page, name: string): Locator => tab(w, name).getByTestId('editor-tab-dirty');
const editor = (w: Page, name: string): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: name }) });
const lines = (pane: Locator): Locator => pane.locator('[data-testid="doc-source"] .view-lines');
const dialog = (w: Page): Locator => w.getByTestId('unsaved-dialog');

type Stash = typeof globalThis & { __sbAsked?: string[]; __sbLetSavesLand?: () => void };

test.describe('editing and saving files (issue 2091)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  async function boot(folder: string, opts: LaunchOptions = {}): Promise<Page> {
    a = await launchApp({ seedFolder: folder, ...opts, env: { ...EDITING, ...opts.env } });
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

  async function open(w: Page, name: string): Promise<Locator> {
    await treeRow(w, name).click();
    const pane = editor(w, name);
    await expect(pane).toBeVisible({ timeout: 15_000 });
    return pane;
  }

  /** Put the cursor at the start of the line with `text` in it, and type. */
  async function typeAt(page: Page, pane: Locator, text: string, typed: string): Promise<void> {
    await pane.locator('.view-line', { hasText: text }).click();
    await page.keyboard.press('Home');
    await page.keyboard.type(typed);
    await expect(lines(pane)).toContainText(typed);
  }

  const save = (page: Page): Promise<void> => page.keyboard.press('Control+s');

  async function popOut(w: Page, name: string): Promise<Page> {
    const button = editor(w, name).getByTestId('doc-popout');
    if (await button.isVisible()) await button.click();
    else {
      await editor(w, name).getByTestId('doc-more').click();
      await w.getByRole('menu', { name: 'More document options' }).getByText(/own window/i).click();
    }
    const popouts = (): Page[] => a!.app.windows().filter((p) => p.url().includes('popout.html'));
    await expect.poll(() => popouts().length, { timeout: 15_000 }).toBe(1);
    const page = popouts()[0];
    await page.waitForLoadState('domcontentloaded');
    await expect(lines(editor(page, name))).toBeVisible({ timeout: 15_000 });
    return page;
  }

  /** answer the native box, and write down what it asked */
  const answerNative = (choice: number): Promise<void> =>
    a!.app.evaluate(({ dialog: d }, answer) => {
      const g = globalThis as Stash;
      g.__sbAsked = [];
      d.showMessageBoxSync = (...args: unknown[]) => {
        const o = (args.length > 1 ? args[1] : args[0]) as { message?: string; detail?: string };
        g.__sbAsked!.push(`${o?.message ?? ''}\n${o?.detail ?? ''}`);
        return answer;
      };
    }, choice);
  const nativeAsked = (): Promise<string[]> => a!.app.evaluate(() => (globalThis as Stash).__sbAsked ?? []);

  test('each kind of file saves back to the byte, apart from the edit, and the dot says when', async () => {
    const folder = project();
    const w = await boot(folder);
    const cases: Array<[file: string, at: string, want: Buffer]> = [
      ['crlf.txt', 'two', Buffer.from('one\r\nXtwo\r\nthree\r\n')],
      ['bom.txt', 'one', Buffer.concat([BOM, Buffer.from('Xone\ntwo')])],
      ['old.txt', 'second', Buffer.from(CP1252.toString('latin1').replace('second', 'Xsecond'), 'latin1')],
      ['mixed.txt', 'three', Buffer.from('one\r\ntwo\nXthree\r\nfour')],
    ];
    for (const [name, at, want] of cases) {
      const pane = await open(w, name);
      await expect(pane.getByTestId('doc-read-only')).toHaveCount(0);
      await expect(dot(w, name)).toHaveCount(0);
      await typeAt(w, pane, at, 'X');
      await expect(dot(w, name)).toBeVisible();
      expect(fs.readFileSync(path.join(folder, name)), `${name} is untouched until it is saved`).toEqual(FILES[name]);
      await save(w);
      await expect(dot(w, name)).toHaveCount(0);
      expect(fs.readFileSync(path.join(folder, name)), name).toEqual(want);
    }
    // nothing was left behind, and undoing after a save is unsaved again
    expect(fs.readdirSync(folder).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    const mixed = editor(w, 'mixed.txt');
    await w.keyboard.press('Control+z');
    await expect(dot(w, 'mixed.txt')).toBeVisible();
    await save(w);
    await expect(dot(w, 'mixed.txt')).toHaveCount(0);
    expect(fs.readFileSync(path.join(folder, 'mixed.txt'))).toEqual(FILES['mixed.txt']);
    // closed and opened again: the same text, and no question on the way
    await tab(w, 'mixed.txt').click({ button: 'middle' });
    await expect(tab(w, 'mixed.txt')).toHaveCount(0);
    await open(w, 'mixed.txt');
    await expect(lines(mixed)).toContainText('three');
  });

  test('closing a tab with unsaved text asks; each answer does what it says', async () => {
    const folder = project();
    const file = path.join(folder, 'crlf.txt');
    const w = await boot(folder);
    const pane = await open(w, 'crlf.txt');
    await typeAt(w, pane, 'one', 'A');

    // Cancel, and Escape, keep the tab and the text
    await tab(w, 'crlf.txt').click({ button: 'middle' });
    await expect(dialog(w)).toContainText('crlf.txt');
    await w.getByTestId('unsaved-cancel').click();
    await expect(dialog(w)).toHaveCount(0);
    await tab(w, 'crlf.txt').getByTitle('Close document', { exact: true }).click();
    await expect(dialog(w)).toBeVisible();
    await w.keyboard.press('Escape');
    await expect(dialog(w)).toHaveCount(0);
    await expect(dot(w, 'crlf.txt')).toBeVisible();
    await expect(lines(pane)).toContainText('Aone');

    // Save closes it, saved
    await tab(w, 'crlf.txt').click({ button: 'middle' });
    await w.getByTestId('unsaved-save').click();
    await expect(tab(w, 'crlf.txt')).toHaveCount(0);
    expect(fs.readFileSync(file, 'utf8')).toBe('Aone\r\ntwo\r\nthree\r\n');

    // Don't save closes it, as it was
    await typeAt(w, await open(w, 'crlf.txt'), 'two', 'B');
    await tab(w, 'crlf.txt').click({ button: 'middle' });
    await w.getByTestId('unsaved-discard').click();
    await expect(tab(w, 'crlf.txt')).toHaveCount(0);
    expect(fs.readFileSync(file, 'utf8')).toBe('Aone\r\ntwo\r\nthree\r\n');
    // and the thrown-away text does not come back with the file
    const again = await open(w, 'crlf.txt');
    await expect(lines(again)).toContainText('Aone');
    await expect(lines(again)).not.toContainText('Btwo');

    // "Close all documents" asks once, about the unsaved one only
    await typeAt(w, again, 'three', 'C');
    await open(w, 'bom.txt');
    const closeAll = async (): Promise<void> => {
      await w.keyboard.press('Control+Shift+P');
      await w.getByPlaceholder('Type a command or a session name…').fill('Close all documents');
      await w.keyboard.press('Enter');
    };
    await closeAll();
    await expect(dialog(w)).toContainText('crlf.txt');
    await expect(dialog(w)).not.toContainText('bom.txt');
    await w.getByTestId('unsaved-cancel').click();
    await expect(tab(w, 'crlf.txt')).toHaveCount(1);
    await expect(tab(w, 'bom.txt')).toHaveCount(1);
    await closeAll();
    await w.getByTestId('unsaved-discard').click();
    await expect(tab(w, 'crlf.txt')).toHaveCount(0);
    await expect(tab(w, 'bom.txt')).toHaveCount(0);
  });

  test('a change on disk is never written over, and unsaved text is never replaced', async () => {
    const folder = project();
    const file = path.join(folder, 'crlf.txt');
    const w = await boot(folder);
    const pane = await open(w, 'crlf.txt');

    // nothing unsaved: the panel follows the file
    fs.writeFileSync(file, 'from outside\r\n');
    await expect(lines(pane)).toContainText('from outside', { timeout: 15_000 });
    await expect(dot(w, 'crlf.txt')).toHaveCount(0);

    await typeAt(w, pane, 'from', 'MINE ');
    fs.writeFileSync(file, 'the AI wrote this\r\n');
    await expect(pane.getByTestId('doc-clash')).toBeVisible({ timeout: 15_000 });
    await expect(lines(pane)).toContainText('MINE');
    await save(w);
    // the bar already says why, and asks which to keep (`clash-guard.spec.ts`)
    await expect(pane.getByTestId('doc-clash')).toBeVisible();
    await expect(pane.getByTestId('doc-save-problem')).toHaveCount(0);
    expect(fs.readFileSync(file, 'utf8')).toBe('the AI wrote this\r\n');
    await expect(dot(w, 'crlf.txt')).toBeVisible();

    // Save in the close question cannot close it either; it says why
    await tab(w, 'crlf.txt').click({ button: 'middle' });
    await w.getByTestId('unsaved-save').click();
    await expect(w.getByTestId('unsaved-problem')).toContainText('changed on disk');
    await expect(tab(w, 'crlf.txt')).toHaveCount(1);
    await w.getByTestId('unsaved-cancel').click();

    // undone, there is nothing to lose, and the panel follows the file again
    await lines(pane).click();
    for (let i = 0; i < 8; i += 1) await w.keyboard.press('Control+z');
    await expect(lines(pane)).toContainText('the AI wrote this', { timeout: 15_000 });
    await expect(dot(w, 'crlf.txt')).toHaveCount(0);
    await expect(pane.getByTestId('doc-clash')).toHaveCount(0);
  });

  test('an SVG is edited in Source: the text outlives a look at the Image, which shows what was saved', async () => {
    const folder = project();
    const file = path.join(folder, 'plan.svg');
    const svg = (width: number): string =>
      `<svg xmlns="http://www.w3.org/2000/svg" height="60"\nwidth="${width}"\n><rect height="9"/></svg>\n`;
    fs.writeFileSync(file, svg(120));
    const w = await boot(folder);
    const pane = await open(w, 'plan.svg');
    const img = pane.locator('.image-stage img');
    const width = (): Promise<number> => img.evaluate((i) => (i as HTMLImageElement).naturalWidth);
    const view = async (label: 'Image' | 'Source'): Promise<void> => {
      const button = pane.getByRole('button', { name: label, exact: true });
      if (await button.isVisible()) await button.click();
      else {
        await pane.getByTestId('doc-more').click();
        await w.getByRole('menu', { name: 'More document options' }).getByText(label, { exact: true }).click();
      }
    };
    await expect.poll(width, { timeout: 15_000 }).toBe(120);

    await view('Source');
    await pane.locator('.view-line', { hasText: 'width="120"' }).click();
    await w.keyboard.press('End');
    await w.keyboard.press('ArrowLeft');
    for (let i = 0; i < 3; i += 1) await w.keyboard.press('Backspace');
    await w.keyboard.type('240');
    await expect(lines(pane)).toContainText('width="240"');
    await expect(dot(w, 'plan.svg')).toBeVisible();

    // the picture is the file, and the file is not saved yet
    await view('Image');
    await expect.poll(width, { timeout: 15_000 }).toBe(120);
    await expect(dot(w, 'plan.svg')).toBeVisible();
    await view('Source');
    await expect(lines(pane)).toContainText('width="240"');
    expect(fs.readFileSync(file, 'utf8')).toBe(svg(120));

    // saved with the picture on screen, which then shows it
    await view('Image');
    await save(w);
    await expect(dot(w, 'plan.svg')).toHaveCount(0);
    expect(fs.readFileSync(file, 'utf8')).toBe(svg(240));
    await expect.poll(width, { timeout: 15_000 }).toBe(240);
    await view('Source');
    await expect(lines(pane)).toContainText('width="240"');
  });

  test('a picture, a PDF and a card are never edited, not even one whose bytes are all text', async () => {
    const folder = project();
    const only = { 'text.png': 'not a picture\n', 'text.pdf': '%PDF-1.4\nnothing here\n', 'text.zip': 'not a zip\n' };
    for (const [name, body] of Object.entries(only)) fs.writeFileSync(path.join(folder, name), body);
    const w = await boot(folder);
    for (const [name, body] of Object.entries(only)) {
      const pane = await open(w, name);
      await expect(pane.getByTestId('doc-card')).toBeVisible({ timeout: 15_000 });
      await pane.getByTestId('doc-card').click();
      await w.keyboard.type('zzz');
      await save(w);
      await expect(pane.getByTestId('doc-source')).toHaveCount(0);
      await expect(pane.getByTestId('doc-save-problem')).toHaveCount(0);
      expect(fs.readFileSync(path.join(folder, name), 'utf8')).toBe(body);
    }
    await expect(w.getByTestId('editor-tab-dirty')).toHaveCount(0);
    // and closing one asks nothing
    await tab(w, 'text.pdf').click({ button: 'middle' });
    await expect(tab(w, 'text.pdf')).toHaveCount(0);
    await expect(dialog(w)).toHaveCount(0);
  });

  test('a file that stops being text keeps the unsaved text on screen, until it is undone', async () => {
    const folder = project();
    const file = path.join(folder, 'crlf.txt');
    const w = await boot(folder);
    const pane = await open(w, 'crlf.txt');
    await typeAt(w, pane, 'one', 'MINE ');
    const binary = Buffer.from([0, 1, 2, 0, 255, 0]);
    fs.writeFileSync(file, binary);
    const bar = pane.getByTestId('doc-clash');
    await expect(bar).toContainText('changed on disk', { timeout: 15_000 });
    // there is no text of theirs to take, and nothing here to write over it with
    await expect(bar.getByRole('button')).toHaveCount(0);
    await expect(lines(pane)).toContainText('MINE');
    await expect(dot(w, 'crlf.txt')).toBeVisible();
    await save(w);
    await expect(bar).toContainText('not saved');
    expect(fs.readFileSync(file)).toEqual(binary);
    await expect(lines(pane)).toContainText('MINE');

    // nothing left to lose: now it is the card
    await lines(pane).click();
    for (let i = 0; i < 8; i += 1) await w.keyboard.press('Control+z');
    await expect(pane.getByTestId('doc-card')).toBeVisible({ timeout: 15_000 });
    await expect(dot(w, 'crlf.txt')).toHaveCount(0);
  });

  test('a character the encoding lacks is refused by name, and UTF-8 is offered; line endings change on request', async () => {
    const folder = project();
    const file = path.join(folder, 'old.txt');
    const w = await boot(folder);
    const pane = await open(w, 'old.txt');
    await expect(pane.getByTestId('doc-encoding')).toContainText('Windows-1252');
    const smile = String.fromCodePoint(0x1f600);
    await pane.locator('.view-line', { hasText: 'second' }).click();
    await w.keyboard.press('Home');
    await w.keyboard.insertText(smile);
    await save(w);
    await expect(pane.getByTestId('doc-save-problem')).toContainText(`${smile}” on line 2`);
    expect(fs.readFileSync(file)).toEqual(CP1252);

    await pane.getByTestId('doc-save-utf8').click();
    await expect(dot(w, 'old.txt')).toHaveCount(0);
    // Node reads the two quotes' bytes as control characters; Windows-1252 does not
    const text = CP1252.toString('latin1')
      .replace(String.fromCharCode(0x93), String.fromCharCode(0x201c))
      .replace(String.fromCharCode(0x94), String.fromCharCode(0x201d))
      .replace('second', `${smile}second`);
    expect(fs.readFileSync(file)).toEqual(Buffer.from(text));
    await expect(pane.getByTestId('doc-encoding')).toContainText('UTF-8');

    // the status bar's two menus change how it is written, from the next save
    await pane.getByTestId('doc-line-endings').click();
    await w.getByTestId('doc-line-endings-menu').getByRole('menuitemradio', { name: /^LF/ }).click();
    await expect(dot(w, 'old.txt')).toBeVisible();
    await pane.getByTestId('doc-encoding').click();
    await w.getByTestId('doc-encoding-menu').getByText(/^Save as UTF-8 with BOM/).click();
    await lines(pane).click();
    await save(w);
    await expect(dot(w, 'old.txt')).toHaveCount(0);
    expect(fs.readFileSync(file)).toEqual(Buffer.concat([BOM, Buffer.from(text.replaceAll('\r\n', '\n'))]));
    // everything on the bar still fits the pane
    const over = await pane.evaluate((el) => {
      const edge = el.getBoundingClientRect().right;
      return [...el.querySelectorAll('.doc-status-item')].filter((c) => c.getBoundingClientRect().right > edge + 0.5).length;
    });
    expect(over).toBe(0);
  });

  test('Markdown in Split renders as it is typed; replace works; a link away asks first', async () => {
    const folder = project();
    const w = await boot(folder);
    const pane = await open(w, 'NOTES.md');
    const split = pane.getByRole('button', { name: 'Split', exact: true });
    if (await split.isVisible()) await split.click();
    else {
      await pane.getByTestId('doc-more').click();
      await w.getByRole('menu', { name: 'More document options' }).getByText('Split', { exact: true }).click();
    }
    await pane.locator('.view-line', { hasText: '# Notes' }).click();
    await w.keyboard.press('End');
    await w.keyboard.type(' for today');
    await expect(pane.locator('[data-testid="doc-rendered"] h1')).toHaveText('Notes for today');

    // Monaco's own replace, now that there is something to replace in
    await w.keyboard.press('Control+h');
    const widget = pane.locator('.find-widget');
    await expect(widget).toBeVisible();
    await widget.locator('.find-part textarea').fill('Some');
    await widget.locator('.replace-part textarea').fill('Any');
    await w.keyboard.press('Control+Alt+Enter');
    await expect(pane.locator('[data-testid="doc-rendered"]')).toContainText('Any text.');
    await w.keyboard.press('Escape');

    await pane.locator('[data-testid="doc-rendered"] [data-doc-link]', { hasText: 'other' }).click();
    await expect(dialog(w)).toBeVisible();
    await w.getByTestId('unsaved-cancel').click();
    await expect(pane.locator('[data-testid="doc-rendered"] h1')).toHaveText('Notes for today');
    await pane.locator('[data-testid="doc-rendered"] [data-doc-link]', { hasText: 'other' }).click();
    await w.getByTestId('unsaved-save').click();
    await expect(editor(w, 'other.md')).toBeVisible();
    await expect(w.getByTestId('editor-tab-dirty')).toHaveCount(0);
    expect(fs.readFileSync(path.join(folder, 'NOTES.md'), 'utf8')).toBe(
      '# Notes for today\n\nAny text.\n\n[other](./other.md)\n'
    );
  });

  test('Go to file on a file with unsaved text keeps it: opened again, at a line, and moved to the side', async () => {
    const folder = project();
    const file = path.join(folder, 'long.txt');
    const all = Array.from({ length: 200 }, (_, i) => `row ${i + 1}`);
    fs.writeFileSync(file, all.join('\r\n'));
    const w = await boot(folder);
    const goTo = async (typed: string, keys = 'Enter'): Promise<void> => {
      await w.keyboard.press('Control+P');
      await expect(w.getByTestId('quick-open')).toBeVisible();
      await w.keyboard.type(typed);
      await expect(w.getByTestId('quick-open-row').first()).toBeVisible({ timeout: 15_000 });
      await w.keyboard.press(keys);
      await expect(w.getByTestId('quick-open')).toHaveCount(0);
    };
    /** the keyboard is in that file's text, without a click */
    const inFile = (name: string): Promise<void> =>
      expect
        .poll(() => editor(w, name).evaluate((el) => el.contains(document.activeElement)), { timeout: 15_000 })
        .toBe(true);
    const long = editor(w, 'long.txt');
    const at = (text: string): Locator => long.locator('.view-line', { hasText: text });

    // the Enter that opened it is not typed into it, and Ctrl+S finds it
    await goTo('long');
    await inFile('long.txt');
    await expect(dot(w, 'long.txt')).toHaveCount(0);
    await w.keyboard.type('X');
    await expect(at('Xrow 1')).toBeVisible();
    await save(w);
    await expect(dot(w, 'long.txt')).toHaveCount(0);
    all[0] = 'Xrow 1';
    expect(fs.readFileSync(file, 'utf8')).toBe(all.join('\r\n'));

    // unsaved, behind another tab, and asked for again
    await w.keyboard.type('Y');
    await expect(dot(w, 'long.txt')).toBeVisible();
    await goTo('crlf');
    await inFile('crlf.txt');
    await goTo('long');
    await inFile('long.txt');
    await expect(at('XYrow 1')).toBeVisible();
    await expect(dot(w, 'long.txt')).toBeVisible();

    // at a line, typing there
    await goTo('long:120');
    await expect(long.getByTestId('doc-position')).toHaveText('Ln 120, Col 1');
    await inFile('long.txt');
    await w.keyboard.type('Z');
    await expect(at('Zrow 120')).toBeVisible();

    // to the side: the same tab, moved
    await goTo('long', 'Control+Enter');
    await expect(editor(w, 'crlf.txt')).toBeVisible();
    await expect(tab(w, 'long.txt')).toHaveCount(1);
    const x = async (name: string): Promise<number> => (await editor(w, name).boundingBox())!.x;
    expect(await x('long.txt')).toBeGreaterThan(await x('crlf.txt'));
    await expect(at('Zrow 120')).toBeVisible();
    await expect(dot(w, 'long.txt')).toBeVisible();
    expect(fs.readFileSync(file, 'utf8')).toBe(all.join('\r\n'));

    // closing it still asks, it still undoes, and it still saves
    await tab(w, 'long.txt').click({ button: 'middle' });
    await expect(dialog(w)).toContainText('long.txt');
    await w.getByTestId('unsaved-cancel').click();
    await goTo('long:120');
    await inFile('long.txt');
    await w.keyboard.press('Control+z');
    await expect(at('Zrow 120')).toHaveCount(0);
    await w.keyboard.press('Control+y');
    await expect(at('Zrow 120')).toBeVisible();
    await save(w);
    await expect(dot(w, 'long.txt')).toHaveCount(0);
    all[0] = 'XYrow 1';
    all[119] = 'Zrow 120';
    expect(fs.readFileSync(file, 'utf8')).toBe(all.join('\r\n'));
  });

  test('Go to file on a rendered Markdown file: the page has the keyboard, and Ctrl+S saves', async () => {
    const folder = project();
    const w = await boot(folder);
    const goTo = async (typed: string): Promise<void> => {
      await w.keyboard.press('Control+P');
      await w.keyboard.type(typed);
      await expect(w.getByTestId('quick-open-row').first()).toBeVisible({ timeout: 15_000 });
      await w.keyboard.press('Enter');
      await expect(w.getByTestId('quick-open')).toHaveCount(0);
    };
    const pane = editor(w, 'NOTES.md');
    const mode = async (name: string): Promise<void> => {
      const button = pane.getByRole('button', { name, exact: true });
      if (await button.isVisible()) return button.click();
      await pane.getByTestId('doc-more').click();
      await w.getByRole('menu', { name: 'More document options' }).getByText(name, { exact: true }).click();
    };
    await goTo('notes');
    await expect(pane).toBeVisible({ timeout: 15_000 });
    await mode('Source');
    await typeAt(w, pane, 'Some text', 'More. ');
    await mode('Rendered');
    await expect(pane.locator('[data-testid="doc-rendered"]')).toContainText('More. Some text.');

    await goTo('crlf');
    await expect(editor(w, 'crlf.txt')).toBeVisible({ timeout: 15_000 });
    await goTo('notes');
    await expect(pane.getByTestId('doc-scroll')).toBeFocused();
    await expect(pane.locator('[data-testid="doc-rendered"]')).toContainText('More. Some text.');
    await expect(dot(w, 'NOTES.md')).toBeVisible();
    await save(w);
    await expect(dot(w, 'NOTES.md')).toHaveCount(0);
    expect(fs.readFileSync(path.join(folder, 'NOTES.md'), 'utf8')).toBe(
      FILES['NOTES.md'].toString().replace('Some text', 'More. Some text')
    );
  });

  test('a popped-out editor types, saves and asks in its own window, and docks back with its unsaved text', async () => {
    skipPopoutOnLinux();
    const folder = project();
    const file = path.join(folder, 'crlf.txt');
    const w = await boot(folder);
    await typeAt(w, await open(w, 'crlf.txt'), 'one', 'A');

    const page = await popOut(w, 'crlf.txt');
    const out = editor(page, 'crlf.txt');
    // the unsaved text went with it, and its undo history too
    await expect(lines(out)).toContainText('Aone');
    await typeAt(page, out, 'two', 'B');
    // the keys that are commands, not text, and undo, find this editor too
    await page.keyboard.press('Enter');
    await page.keyboard.type('zz');
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('Backspace');
    await page.keyboard.type('q');
    await expect(lines(out)).toContainText('Bqtwo');
    await page.keyboard.press('Control+z');
    await expect(lines(out)).toContainText('Btwo');
    await expect(dot(page, 'crlf.txt')).toBeVisible();
    await save(page);
    await expect(dot(page, 'crlf.txt')).toHaveCount(0);
    expect(fs.readFileSync(file, 'utf8')).toBe('Aone\r\nBtwo\r\nthree\r\n');

    // the question is asked over there, and Cancel leaves everything
    await typeAt(page, out, 'three', 'C');
    await tab(page, 'crlf.txt').getByTitle('Close document', { exact: true }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(w)).toHaveCount(0);
    await page.getByTestId('unsaved-cancel').click();

    // closing the WINDOW puts the panel back, unsaved text and all
    await clickClosingItsWindow(out.getByTestId('doc-popout'));
    const back = editor(w, 'crlf.txt');
    await expect(lines(back)).toContainText('Cthree', { timeout: 15_000 });
    await expect(dot(w, 'crlf.txt')).toBeVisible();
    await typeAt(w, back, 'one', 'D');
    await save(w);
    await expect(dot(w, 'crlf.txt')).toHaveCount(0);
    expect(fs.readFileSync(file, 'utf8')).toBe('DAone\r\nBtwo\r\nCthree\r\n');
  });

  test('quitting with several unsaved files asks once, naming them; Cancel stays, Save saves them all', async () => {
    const folder = project();
    const w = await boot(folder, { env: { SWITCHBOARD_NO_QUIT_CONFIRM: '' } });
    await typeAt(w, await open(w, 'crlf.txt'), 'one', 'A');
    await typeAt(w, await open(w, 'mixed.txt'), 'two', 'B');

    const quit = (): Promise<void> =>
      a!.app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows()[0]?.close());
    await answerNative(2);
    await quit();
    await expect.poll(nativeAsked, { timeout: 15_000 }).toHaveLength(1);
    const [asked] = await nativeAsked();
    expect(asked).toContain('crlf.txt');
    expect(asked).toContain('mixed.txt');
    await expect(dot(w, 'crlf.txt')).toBeVisible();
    expect(fs.readFileSync(path.join(folder, 'crlf.txt'))).toEqual(FILES['crlf.txt']);

    await answerNative(0);
    const gone = a!.app.waitForEvent('close', { timeout: 30_000 });
    await quit().catch(() => undefined);
    await gone;
    expect(fs.readFileSync(path.join(folder, 'crlf.txt'), 'utf8')).toBe('Aone\r\ntwo\r\nthree\r\n');
    expect(fs.readFileSync(path.join(folder, 'mixed.txt'), 'utf8')).toBe('one\r\nBtwo\nthree\r\nfour');
  });

  test('quitting from a popped-out editor waits for a slow save, and Cancel loses nothing', async () => {
    skipPopoutOnLinux();
    const folder = project();
    const file = path.join(folder, 'crlf.txt');
    const w = await boot(folder, { env: { SWITCHBOARD_NO_QUIT_CONFIRM: '' } });
    await open(w, 'crlf.txt');
    const page = await popOut(w, 'crlf.txt');
    await typeAt(page, editor(page, 'crlf.txt'), 'one', 'A');
    const quit = (): Promise<void> => a!.app.evaluate(({ app }) => app.quit()).catch(() => undefined);

    // the quit closed the popout before it was refused: its panel comes back to
    // the main window with the text still in it, and still unsaved
    await answerNative(2);
    await quit();
    await expect.poll(nativeAsked, { timeout: 15_000 }).toHaveLength(1);
    await expect(lines(editor(w, 'crlf.txt'))).toContainText('Aone', { timeout: 15_000 });
    await expect(dot(w, 'crlf.txt')).toBeVisible();
    expect(fs.readFileSync(file)).toEqual(FILES['crlf.txt']);

    // hold the save at its last step
    await a!.app.evaluate(() => {
      const fsp = (process.getBuiltinModule('fs')).promises;
      const rename = fsp.rename.bind(fsp);
      const letGo = new Promise<void>((r) => ((globalThis as Stash).__sbLetSavesLand = r));
      fsp.rename = async (from, to) => {
        await letGo;
        await rename(from, to);
      };
    });
    let closed = false;
    const gone = a!.app.waitForEvent('close', { timeout: 30_000 }).then(() => (closed = true));
    await answerNative(0);
    await quit();
    await expect.poll(() => fs.readdirSync(folder).some((n) => n.endsWith('.tmp')), { timeout: 15_000 }).toBe(true);
    // the app answers, so it is still there, and so is the old file
    expect(await nativeAsked()).toHaveLength(1);
    expect(closed).toBe(false);
    expect(fs.readFileSync(file)).toEqual(FILES['crlf.txt']);
    await a!.app.evaluate(() => (globalThis as Stash).__sbLetSavesLand!());
    await gone;
    expect(fs.readFileSync(file, 'utf8')).toBe('Aone\r\ntwo\r\nthree\r\n');
    expect(fs.readdirSync(folder).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  test('Windows shutting down is held up by unsaved text; Exit with Don’t save goes, and writes nothing', async () => {
    const folder = project();
    const w = await boot(folder, { env: { SWITCHBOARD_NO_QUIT_CONFIRM: '' } });
    const heldUp = (): Promise<boolean> =>
      a!.app.evaluate(({ BrowserWindow }) => {
        let held = false;
        const e = { preventDefault: () => (held = true), reasons: ['shutdown'] };
        (BrowserWindow.getAllWindows()[0] as unknown as NodeJS.EventEmitter).emit('query-session-end', e);
        return held;
      });
    const pane = await open(w, 'crlf.txt');
    expect(await heldUp()).toBe(false);
    await typeAt(w, pane, 'one', 'A');
    await expect.poll(heldUp).toBe(true);

    await answerNative(1);
    const gone = a!.app.waitForEvent('close', { timeout: 30_000 });
    // what File > Exit does
    await a!.app.evaluate(({ app }) => app.quit()).catch(() => undefined);
    await gone;
    expect(fs.readFileSync(path.join(folder, 'crlf.txt'))).toEqual(FILES['crlf.txt']);
  });

  test('with the switch off, which is how it ships, a file is read-only and main refuses a save', async () => {
    const folder = project();
    const file = path.join(folder, 'crlf.txt');
    const w = await boot(folder, { env: { SWITCHBOARD_EDIT_FILES: '' } });
    const pane = await open(w, 'crlf.txt');
    await expect(pane.getByTestId('doc-read-only')).toHaveText('Read-only');
    await pane.locator('.view-line', { hasText: 'two' }).click();
    await w.keyboard.type('zzz');
    await save(w);
    await expect(lines(pane)).not.toContainText('zzz');
    await expect(w.getByTestId('editor-tab-dirty')).toHaveCount(0);
    // asked directly, as a page that ignored the switch would
    const answer = await w.evaluate(
      ([root, target]) =>
        window.switchboard.files.write({ root, path: target, text: 'x', encoding: 'utf-8', bom: false, base: '' }),
      [folder, file]
    );
    expect(answer).toEqual({ ok: false, reason: 'off' });
    expect(fs.readFileSync(file)).toEqual(FILES['crlf.txt']);

    // an SVG's Source is text like any other
    fs.writeFileSync(path.join(folder, 'plan.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>\n');
    await w.getByRole('button', { name: 'Refresh' }).first().click();
    const svg = await open(w, 'plan.svg');
    const source = svg.getByRole('button', { name: 'Source', exact: true });
    if (await source.isVisible()) await source.click();
    else {
      await svg.getByTestId('doc-more').click();
      await w.getByRole('menu', { name: 'More document options' }).getByText('Source', { exact: true }).click();
    }
    await svg.locator('.view-line', { hasText: '<svg' }).click();
    await w.keyboard.type('zzz');
    await expect(lines(svg)).not.toContainText('zzz');
    await expect(svg.getByTestId('doc-read-only')).toHaveText('Read-only');
    await expect(w.getByTestId('editor-tab-dirty')).toHaveCount(0);
  });
});

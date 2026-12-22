// Compare and merge: the two versions of a file, difference by difference (E43
// step 6b, issue 2107, §5.37).
//
// The rules have unit tests (`merge-hunks`, `edit-buffer`). What only the real app
// can show: Monaco's diff editor on the file's own text, the buttons over each
// difference, the keyboard, a narrow panel, a popped-out one, and the bytes that
// reach the disk.
//
// Every test runs at 1008x700, about what the Windows CI screen gives, and has to pass
// in a shorter window too: Monaco draws only the lines in view. So text is read by
// scrolling through it, and a difference is gone to before its buttons are pressed.
import { test, expect, Page, Locator } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import {
  launchApp,
  LaunchedApp,
  LaunchOptions,
  skipPopoutOnLinux,
  streamPrompter,
  tempProjectFolder,
} from './fixtures/app';

const HEIGHT = 700;
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', ''];
const THEIRS = NUMBERS.map((l) => (l === 'nine' ? 'nine by the AI' : l)).join('\n');

const tab = (w: Page, name: string): Locator => w.locator('.dv-tab').filter({ hasText: name });
const dot = (w: Page, name: string): Locator => tab(w, name).getByTestId('editor-tab-dirty');
const editor = (w: Page, name: string): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: name }) });
const lines = (pane: Locator): Locator => pane.locator('[data-testid="doc-source"] .view-lines');
const bar = (pane: Locator): Locator => pane.getByTestId('doc-clash');
const compare = (pane: Locator): Locator => pane.getByTestId('doc-compare');
/** the side being edited, in the compare; theirs is drawn into it too, in one column */
const mine = (pane: Locator): Locator => compare(pane).locator('.editor.modified .view-lines:not(.line-delete)');
const rows = (pane: Locator): Locator => compare(pane).getByTestId('compare-row');
const counter = (pane: Locator): Locator => compare(pane).getByTestId('compare-counter');
const onDisk = (file: string): string => fs.readFileSync(file, 'utf8');

/** Go to difference `n`, from 1, with the arrow, as its buttons may be out of view. */
async function goTo(pane: Locator, n: number): Promise<Locator> {
  const start = new RegExp(`^${n} of `);
  await expect(counter(pane)).toHaveText(/^\d+ of /);
  for (let i = 0; i < n + 2 && !start.test((await counter(pane).textContent())!); i += 1) {
    await pane.getByTestId('compare-next').click();
  }
  await expect(counter(pane)).toHaveText(start);
  return compare(pane).locator('[data-testid="compare-row"][data-current="true"]');
}

/**
 * All the text of an editor, the lines out of view too: the wheel turned over it, up to
 * the top and then down. A turn is one notch to Monaco, about 50 px, whatever number is
 * asked for: one of -10000 left a short panel's first lines out of view (issue 2134).
 */
async function read(view: Locator): Promise<string> {
  const page = view.page();
  const box = (await view.locator('xpath=ancestor::*[contains(@class, "monaco-scrollable-element")][1]').boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 20);
  let found = new Map<number, string>();
  for (const turn of [-60, 60]) {
    found = new Map();
    // the end: turned five times, and nothing new came
    for (let still = 0; still < 5; ) {
      const now = await view.evaluate(async (el) => {
        // Monaco draws on a frame: let the one after the turn go by
        for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame);
        return [...el.querySelectorAll<HTMLElement>('.view-line')].map(
          (l) => [parseFloat(l.style.top), l.textContent ?? ''] as const
        );
      });
      const before = found.size;
      for (const [top, text] of now) found.set(top, text.replace(/\s/g, ' '));
      still = found.size === before ? still + 1 : 0;
      await page.mouse.wheel(0, turn);
    }
  }
  return [...found].sort(([x], [y]) => x - y).map(([, text]) => text).join('\n');
}
/** `text` is, or is not, somewhere in the editor. */
const holds = (view: Locator, text: string, there = true): Promise<void> =>
  expect.poll(async () => (await read(view)).includes(text), { message: text, timeout: 15_000 }).toBe(there);

test.describe('compare and merge (issue 2107)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  interface Booted {
    w: Page;
    file: string;
    name: string;
    /** the card's name, which is the folder's */
    session: string;
    /** have the session's AI write the file */
    write: (text: string) => Promise<void>;
  }

  async function boot(
    text: string | Buffer,
    name = 'ledger.txt',
    opts: LaunchOptions = {},
    height = HEIGHT
  ): Promise<Booted> {
    const folder = tempProjectFolder();
    const file = path.join(folder, name);
    fs.writeFileSync(file, text);
    a = await launchApp({
      seedFolder: folder,
      ...opts,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', ...opts.env },
    });
    const w = a.window;
    await a.app.evaluate(({ BrowserWindow }, high) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMaximized()) win.unmaximize();
      win.setContentSize(1008, high);
    }, height);
    await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
    await w.locator('[data-activity-view="explorer"]').click();
    await expect(w.locator('[data-testid="file-tree"]')).toHaveAttribute('data-root', folder, { timeout: 15_000 });
    const session = path.basename(folder);
    const send = streamPrompter(a);
    return { w, file, name, session, write: (t) => send(session, `!write ${name} ${t}`) };
  }

  async function open(w: Page, name: string): Promise<Locator> {
    await w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name }).click();
    return editor(w, name);
  }

  async function typeAt(page: Page, pane: Locator, text: string, typed: string): Promise<void> {
    await pane.locator('[data-testid="doc-source"] .view-line', { hasText: text }).first().click();
    await page.keyboard.press('Home');
    await page.keyboard.type(typed);
    await expect(lines(pane)).toContainText(typed);
  }

  /** `two` changed here, `nine` by the session, and the compare up */
  async function clashed(
    text: string | Buffer = NUMBERS.join('\r\n'),
    height = HEIGHT
  ): Promise<Booted & { pane: Locator }> {
    const booted = await boot(text, undefined, {}, height);
    const pane = await open(booted.w, booted.name);
    await typeAt(booted.w, pane, 'two', 'MINE ');
    await booted.write(THEIRS);
    await expect(bar(pane)).toContainText(booted.session, { timeout: 15_000 });
    await pane.getByTestId('doc-compare-open').click();
    await expect(rows(pane)).toHaveCount(2, { timeout: 15_000 });
    return { ...booted, pane };
  }

  test('one difference from each side, and the file holds the merge, written as it was', async () => {
    const { w, file, session, pane } = await clashed(Buffer.concat([BOM, Buffer.from(NUMBERS.join('\r\n'))]));
    // whose is whose, and what only words can say
    await expect(pane.getByTestId('compare-side-theirs')).toContainText(`${session}'s version`);
    await expect(pane.getByTestId('compare-side-mine')).toContainText('Yours');
    await expect(pane.getByTestId('compare-notes')).toContainText('yours CRLF, disk LF');
    await expect(pane.getByTestId('compare-notes')).toContainText('yours UTF-8 with BOM, disk UTF-8');
    await expect(rows(pane).nth(0)).toContainText('Only you changed this');
    await expect(rows(pane).nth(1)).toContainText(`Only ${session} changed this`);
    await expect(counter(pane)).toHaveText('1 of 2, 2 to choose');

    // not saved while something is open, whichever way it is asked for
    await w.keyboard.press('Control+s');
    await expect(pane.getByTestId('compare-asked')).toBeVisible();
    await pane.getByTestId('compare-save').click({ force: true });
    expect(onDisk(file)).toBe(THEIRS);

    await (await goTo(pane, 1)).getByTestId('compare-row-mine').click();
    await expect(counter(pane)).toHaveText('2 of 2, 1 to choose');
    await (await goTo(pane, 2)).getByTestId('compare-row-theirs').click();
    await expect(rows(pane)).toHaveCount(1);
    await expect(counter(pane)).toHaveText('1 of 1, 0 to choose');
    await holds(mine(pane), 'MINE two');
    await holds(mine(pane), 'nine by the AI');
    expect(onDisk(file)).toBe(THEIRS);

    await pane.getByTestId('compare-save').click();
    await expect(compare(pane)).toHaveCount(0);
    await expect(bar(pane)).toHaveCount(0);
    await expect(dot(w, 'ledger.txt')).toHaveCount(0);
    const merged = NUMBERS.map((l) => (l === 'two' ? 'MINE two' : l === 'nine' ? 'nine by the AI' : l)).join('\r\n');
    expect(fs.readFileSync(file)).toEqual(Buffer.concat([BOM, Buffer.from(merged)]));

    // the keyboard is in the text again, and Undo still knows the taken piece
    await holds(lines(pane), 'nine by the AI');
    await w.keyboard.press('Control+z');
    await holds(lines(pane), 'nine by the AI', false);
    await expect(dot(w, 'ledger.txt')).toBeVisible();
  });

  // 560: about what is left of a small laptop's screen, and less than CI gives
  for (const height of [HEIGHT, 560]) {
    test(`the file changes again in the middle: the merge stays, against the newest version (${height} high)`, async () => {
      const { w, file, pane, write } = await clashed(undefined, height);
      await (await goTo(pane, 2)).getByTestId('compare-row-theirs').click();
      await (await goTo(pane, 1)).getByTestId('compare-row-mine').click();
      await expect(counter(pane)).toHaveText('1 of 1, 0 to choose');

      const newer = THEIRS.replace('five', 'five, later');
      await write(newer);
      await expect(pane.getByTestId('compare-again')).toBeVisible({ timeout: 15_000 });
      // the reader is taken to what is new, wherever it was
      const fresh = pane.locator('[data-testid="compare-row"][data-current="true"]');
      await expect(fresh).toContainText('changed this');
      await expect(mine(pane)).toContainText('five');
      await fresh.getByTestId('compare-row-mine').click({ trial: true });
      await holds(mine(pane), 'MINE two');
      await holds(mine(pane), 'nine by the AI');
      // the last look ended at the bottom: this one has to get back to the very top
      await holds(mine(pane), 'one');
      // the answer about `two` still holds; the new one is open
      await expect(counter(pane)).toHaveText('2 of 2, 1 to choose');
      await w.keyboard.press('Control+s');
      await expect(pane.getByTestId('compare-asked')).toBeVisible();
      expect(onDisk(file)).toBe(newer);

      // left half done: the text as it stands, unsaved, with the question still there
      await pane.getByTestId('compare-close').click();
      await expect(compare(pane)).toHaveCount(0);
      await holds(lines(pane), 'nine by the AI');
      await expect(bar(pane)).toBeVisible();
      await expect(dot(w, 'ledger.txt')).toBeVisible();
      expect(onDisk(file)).toBe(newer);

      // and taken up again where it was left
      await pane.getByTestId('doc-compare-open').click();
      await expect(counter(pane)).toHaveText(/^\d of 2, 1 to choose$/, { timeout: 15_000 });
      await pane.getByTestId('compare-rest-theirs').click();
      await expect(counter(pane)).toHaveText('1 of 1, 0 to choose');
      // Undo works over a taken piece, in the compare
      await mine(pane).click();
      await w.keyboard.press('Control+z');
      await holds(mine(pane), 'five, later', false);
      await expect(counter(pane)).toHaveText(/1 to choose$/);
      await w.keyboard.press('Control+y');
      await holds(mine(pane), 'five, later');
      await expect(counter(pane)).toHaveText('1 of 1, 0 to choose');
      await w.keyboard.press('Control+s');
      await expect(compare(pane)).toHaveCount(0);
      const merged = newer.replace('two', 'MINE two').split('\n').join('\r\n');
      await expect.poll(() => onDisk(file)).toBe(merged);

      await expect(dot(w, 'ledger.txt')).toHaveCount(0);
    });
  }

  test('from a Markdown file’s rendered view, by keyboard alone', async () => {
    const before = '# Title\n\nfirst\n\nmiddle\n\nlast\n';
    const { w, file, write } = await boot(before, 'notes.md');
    const pane = await open(w, 'notes.md');
    await expect(pane.getByTestId('doc-rendered')).toContainText('first', { timeout: 15_000 });
    await pane.getByRole('button', { name: 'Source', exact: true }).click();
    await typeAt(w, pane, 'first', 'MINE ');
    await pane.getByRole('button', { name: 'Rendered', exact: true }).click();
    await expect(pane.getByTestId('doc-rendered')).toContainText('MINE first');
    await write(before.replace('last', 'last, theirs'));
    await expect(bar(pane)).toBeVisible({ timeout: 15_000 });

    await pane.getByTestId('doc-compare-open').focus();
    await w.keyboard.press('Enter');
    await expect(rows(pane)).toHaveCount(2, { timeout: 15_000 });
    await expect(compare(pane)).toBeFocused();
    // the arrows first, then the two answers
    await w.keyboard.press('Tab');
    await w.keyboard.press('Tab');
    await expect(pane.getByTestId('compare-next')).toBeFocused();
    await w.keyboard.press('Enter');
    await expect(counter(pane)).toHaveText('2 of 2, 2 to choose');
    await w.keyboard.press('Tab');
    await expect(pane.getByTestId('compare-theirs')).toBeFocused();
    await w.keyboard.press('Enter');
    await expect(counter(pane)).toHaveText('1 of 1, 1 to choose');
    await holds(mine(pane), 'last, theirs');
    // and without leaving the text: Alt+F5 moves, Alt+F6 and Alt+F7 answer
    await mine(pane).click();
    await w.keyboard.press('Control+z');
    await expect(counter(pane)).toHaveText(/2 to choose$/);
    const [from, to] = (await counter(pane).textContent())!.startsWith('1') ? ['1', '2'] : ['2', '1'];
    await w.keyboard.press('Alt+F5');
    await expect(counter(pane)).toHaveText(`${to} of 2, 2 to choose`);
    await w.keyboard.press('Shift+Alt+F5');
    await expect(counter(pane)).toHaveText(`${from} of 2, 2 to choose`);
    if (from === '1') await w.keyboard.press('Alt+F5');
    await expect(counter(pane)).toHaveText('2 of 2, 2 to choose');
    await w.keyboard.press('Alt+F6');
    await expect(counter(pane)).toHaveText('1 of 1, 1 to choose');
    await w.keyboard.press('Alt+F7');
    await expect(counter(pane)).toHaveText('1 of 1, 0 to choose');
    await w.keyboard.press('Control+s');
    await expect(compare(pane)).toHaveCount(0);
    // the rendered view is back, with the merge in it
    await expect(pane.getByTestId('doc-rendered')).toContainText('MINE first');
    await expect(pane.getByTestId('doc-rendered')).toContainText('last, theirs');
    expect(onDisk(file)).toBe('# Title\n\nMINE first\n\nmiddle\n\nlast, theirs\n');
  });

  for (const c of [
    {
      name: 'paid.csv',
      view: 'Table',
      shown: 'csv-grid',
      text: 'name,paid\nann,1\nbob,2\ncid,3\n',
      at: 'ann',
      typed: 'my ',
      theirs: ['cid,3', 'cid,30'],
      merged: 'name,paid\nmy ann,1\nbob,2\ncid,30\n',
      sees: 'my ann',
    },
    {
      name: 'data.json',
      view: 'Tree',
      shown: 'json-tree',
      text: '{\n  "a": 1,\n  "b": 2,\n  "c": 3\n}\n',
      at: '"a"',
      typed: '"mine": 0, ',
      theirs: ['"c": 3', '"c": 30'],
      merged: '{\n  "mine": 0, "a": 1,\n  "b": 2,\n  "c": 30\n}\n',
      sees: '"mine"',
    },
  ]) {
    test(`from the ${c.view.toLowerCase()} view of ${c.name}, and back to it with the merge`, async () => {
      const { w, file, write } = await boot(c.text, c.name);
      const pane = await open(w, c.name);
      await expect(pane.getByTestId(c.shown)).toBeVisible({ timeout: 15_000 });
      await pane.getByRole('button', { name: 'Source', exact: true }).click();
      await typeAt(w, pane, c.at, c.typed);
      await pane.getByRole('button', { name: c.view, exact: true }).click();
      await expect(pane.getByTestId(c.shown)).toContainText(c.sees);
      await write(c.text.replace(c.theirs[0], c.theirs[1]));
      await pane.getByTestId('doc-compare-open').click({ timeout: 15_000 });
      await expect(rows(pane)).toHaveCount(2, { timeout: 15_000 });
      await expect(pane.getByTestId(c.shown)).toHaveCount(0);
      await (await goTo(pane, 2)).getByTestId('compare-row-theirs').click();
      await (await goTo(pane, 1)).getByTestId('compare-row-mine').click();
      await w.keyboard.press('Control+s');
      await expect(compare(pane)).toHaveCount(0);
      await expect(pane.getByTestId(c.shown)).toContainText(c.sees);
      expect(onDisk(file)).toBe(c.merged);
    });
  }

  test('two columns where there is room, one where there is not, and nothing pushed out', async () => {
    const { w, pane } = await clashed();
    const inside = async (): Promise<void> => {
      const box = (await pane.boundingBox())!;
      const parts = [
        ...['compare-prev', 'compare-theirs', 'compare-mine', 'compare-rest-theirs', 'compare-rest-mine'],
        ...['compare-save', 'compare-close'],
        // away where they would change nothing
        ...((await width()) < 560 ? [] : ['compare-layout-side-by-side', 'compare-layout-inline']),
      ];
      for (const id of parts) {
        const b = (await pane.getByTestId(id).boundingBox())!;
        expect(b.x, id).toBeGreaterThanOrEqual(box.x - 1);
        expect(b.x + b.width, id).toBeLessThanOrEqual(box.x + box.width + 1);
      }
      // the text keeps a useful part of the panel under all that
      expect((await compare(pane).locator('.compare-editor').boundingBox())!.height).toBeGreaterThan(200);
    };
    const width = async (): Promise<number> => (await compare(pane).boundingBox())!.width;
    const diff = compare(pane).locator('.monaco-diff-editor');

    // beside its session at this size there is no room for two columns
    expect(await width()).toBeLessThan(560);
    await expect(diff).not.toHaveClass(/side-by-side/);
    await expect(pane.getByTestId('compare-layout-inline')).toHaveCount(0);
    await inside();
    // both versions of a line are on screen, and the buttons over them work
    await goTo(pane, 2);
    await expect(compare(pane)).toContainText('nine by the AI');
    await (await goTo(pane, 2)).getByTestId('compare-row-theirs').click();
    await expect(rows(pane)).toHaveCount(1);

    // the Explorer put away, and the divider pulled over its session
    const beside = await width();
    await w.locator('[data-activity-view="explorer"]').click();
    await expect(w.locator('[data-testid="file-tree"]')).toHaveCount(0);
    // the panels have moved into its place: measured before that, the drag misses
    await expect.poll(width).toBeGreaterThan(beside + 20);
    // the divider between the two panels: the one nearest this panel's edge
    const at = (await pane.boundingBox())!;
    const dividers = await w.locator('.dv-sash.dv-enabled').all();
    const boxes = (await Promise.all(dividers.map((d) => d.boundingBox()))).flatMap((b) => (b && b.height > 100 ? [b] : []));
    const divider = boxes.sort((a_, b_) => Math.abs(a_.x - at.x) - Math.abs(b_.x - at.x))[0];
    await w.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
    await w.mouse.down();
    await w.mouse.move(at.x - 60, divider.y + divider.height / 2, { steps: 4 });
    await w.mouse.move(at.x + at.width - 680, divider.y + divider.height / 2, { steps: 6 });
    await w.mouse.up();
    await expect.poll(width).toBeGreaterThanOrEqual(560);
    await expect(diff).toHaveClass(/side-by-side/);
    await expect(pane.getByTestId('compare-layout-side-by-side')).toBeVisible();
    await inside();
    // the difference left is level in both columns, under its two buttons
    const top = async (side: string, text: string): Promise<number> =>
      (await diff.locator(`.editor.${side} .view-line`, { hasText: text }).boundingBox())!.y;
    await expect.poll(async () => Math.abs((await top('original', 'two')) - (await top('modified', 'two')))).toBeLessThan(2);
    const row = (await rows(pane).boundingBox())!;
    expect(row.y + row.height).toBeLessThanOrEqual((await top('modified', 'two')) + 1);
    await pane.getByTestId('compare-layout-inline').click();
    await expect(diff).not.toHaveClass(/side-by-side/);
    await expect(pane.getByTestId('compare-layout-side-by-side')).toBeVisible();
  });

  test('deleted while comparing: the text stays, and the compare is there again with the file', async () => {
    const { w, file, pane } = await clashed();
    await (await goTo(pane, 2)).getByTestId('compare-row-theirs').click();
    fs.rmSync(file);
    await expect(pane.getByTestId('doc-gone')).toContainText('unsaved', { timeout: 15_000 });
    await expect(compare(pane)).toHaveCount(0);
    await holds(lines(pane), 'MINE two');
    await holds(lines(pane), 'nine by the AI');
    await expect(dot(w, 'ledger.txt')).toBeVisible();
    // no longer text: nothing to compare either
    fs.writeFileSync(file, Buffer.from([0, 1, 2, 3, 0, 255]));
    await expect(bar(pane)).toContainText('can\'t be edited here', { timeout: 15_000 });
    await expect(pane.getByTestId('doc-compare-open')).toHaveCount(0);
    await holds(lines(pane), 'MINE two');
    fs.writeFileSync(file, THEIRS);
    await expect(counter(pane)).toHaveText('1 of 1, 1 to choose', { timeout: 15_000 });
    expect(onDisk(file)).toBe(THEIRS);
  });

  test('undone past a change the panel had followed: asked about, and never saved over by itself', async () => {
    const { w, file, name, session, write } = await boot(NUMBERS.join('\n'));
    const pane = await open(w, name);
    await typeAt(w, pane, 'two', 'MINE ');
    await w.keyboard.press('Control+s');
    await expect(dot(w, name)).toHaveCount(0);
    const newer = THEIRS.replace('two', 'MINE two');
    await write(newer);
    await holds(lines(pane), 'nine by the AI');
    await expect(bar(pane)).toHaveCount(0);

    await lines(pane).click();
    await w.keyboard.press('Control+z');
    await holds(lines(pane), 'nine by the AI', false);
    await expect(bar(pane)).toContainText(`Undo went back to before ${session} changed this file.`);
    await w.keyboard.press('Control+s');
    await expect(dot(w, name)).toBeVisible();
    await expect(bar(pane)).toBeVisible();
    expect(onDisk(file)).toBe(newer);

    await pane.getByTestId('doc-compare-open').click();
    await expect(rows(pane)).toHaveCount(1, { timeout: 15_000 });
    expect(onDisk(file)).toBe(newer); // whatever that Ctrl+S did, it is done by now
    await pane.getByTestId('compare-theirs').click();
    await expect(counter(pane)).toHaveText('No differences left');
    await pane.getByTestId('compare-save').click();
    await expect(dot(w, name)).toHaveCount(0);
    expect(onDisk(file)).toBe(newer);
  });

  test('in a popped-out panel: begun in one window, finished in the other', async () => {
    skipPopoutOnLinux();
    const { w, file, name, pane } = await clashed();
    await (await goTo(pane, 1)).getByTestId('compare-row-mine').click();
    const button = pane.getByTestId('doc-popout');
    if (await button.isVisible()) await button.click();
    else {
      await pane.getByTestId('doc-more').click();
      await w.getByRole('menu', { name: 'More document options' }).getByText(/own window/i).click();
    }
    const popouts = (): Page[] => a!.app.windows().filter((p) => p.url().includes('popout.html'));
    await expect.poll(() => popouts().length, { timeout: 15_000 }).toBe(1);
    const page = popouts()[0];
    const out = editor(page, name);
    // the answer given in the main window came along
    await expect(counter(out)).toHaveText(/^\d of 2, 1 to choose$/, { timeout: 15_000 });
    await (await goTo(out, 2)).getByTestId('compare-row-theirs').click();
    await expect(counter(out)).toHaveText('1 of 1, 0 to choose');
    // typed in there, by the keys and once
    await mine(out).click();
    await page.keyboard.press('Control+Home');
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowDown');
    await page.keyboard.type('typed ');
    await holds(mine(out), 'typed five');
    await expect(counter(out)).toHaveText(/^\d of 2, 1 to choose$/);
    await page.keyboard.press('Alt+F7');
    await expect(counter(out)).toHaveText(/^\d of 2, 0 to choose$/);
    await page.keyboard.press('Control+s');
    await expect(compare(out)).toHaveCount(0, { timeout: 15_000 });
    const merged = NUMBERS.map((l) =>
      l === 'two' ? 'MINE two' : l === 'nine' ? 'nine by the AI' : l === 'five' ? 'typed five' : l
    ).join('\r\n');
    await expect.poll(() => onDisk(file)).toBe(merged);
  });
});

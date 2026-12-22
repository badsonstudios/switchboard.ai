// Pictures, PDFs and files that are neither, in an editor panel (issue 2088,
// DESIGN §5.37).
//
// The rules have unit tests (`ImageView`, `PdfView`, `read-pdf`, `pdf-find`).
// What only the real app can show is that everything ARRIVES: the picture through
// the scoped address and the content policy, pdf.js's worker, fonts and decoders
// from our own origin with that policy unchanged. And that a hostile file stays
// inert, which is the policy's work and the browser's as much as ours.
//
// Every test runs at 1008x700, the size the Windows CI screen really gives.
import { test, expect, Page, Locator } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';

/** A host that can never resolve; nothing may ever ask for it. */
const TRACKER = 'tracker.invalid';

// each 8x6, but for the icon
const PICTURES: Record<string, string> = {
  'a.png': 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAFElEQVR4nGM8oaHBgA0wYRWlkwQAppoBJCiW4EgAAAAASUVORK5CYII=',
  'b.jpg':
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAGAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDLoooriPpj/9k=',
  'c.gif': 'R0lGODdhCAAGAIEAAMgoKAAAAAAAAAAAACwAAAAACAAGAAAIDgABCBxIsKDBgwgTDgwIADs=',
  'd.webp': 'UklGRiIAAABXRUJQVlA4TBYAAAAvB0ABAAdQlCIXpf8BgCD8b5uI6H8I',
  'e.bmp':
    'Qk3GAAAAAAAAADYAAAAoAAAACAAAAAYAAAABABgAAAAAAJAAAADEDgAAxA4AAAAAAAAAAAAA' + 'KCjI'.repeat(48),
  'f.ico':
    'AAABAAEAEBAAAAAAIABcAAAAFgAAAIlQTkcNChoKAAAADUlIRFIAAAAQAAAAEAgCAAAAkJFoNgAAACNJREFUeJxjPKGhwUAKYCJJNcOoBuIAE5Hq4GBUAzGA5FACAIwtATivfiGYAAAAAElFTkSuQmCC',
};

/** It would run script and fetch a picture, if it were ever more than an `<img>`. */
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" onload="window.__pwned = 1">' +
  `<script>window.__pwned = 1</script><image href="https://${TRACKER}/x.png" width="10" height="10"/>` +
  '<rect width="120" height="60" fill="#888"/></svg>';

/** A 16x16 red JPEG 2000: the one common picture kind a browser cannot decode for pdf.js. */
const JP2 =
  'AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAEAAAABAAAwcHAAAAAAAPY29scgEAAAAAABAAAACtanAyY/9P/1EALwAAAAAAEAAAABAAAAAAAAAAAAAAABAAAAAQAAAAAAAAAAAAAwcBAQcBAQcBAf9SAAwAAAABAAQEBAAB/1wAEEBASEhQSEhQSEhQSEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAAAKQAB/5PPtAgET8+0CAXJz7QIBcmAgICAgICAgICAgID/2Q==';

/**
 * A PDF with a line of Helvetica on each page and a JPEG 2000 picture on the
 * first. Helvetica is not in the file, so a reader has to bring its own.
 *
 * HOSTILE TOO: it runs JavaScript on opening and on every page, and opens an
 * address, by each of the ways a PDF can ask for that.
 */
function pdf(lines: string[]): Buffer {
  const chunks: Buffer[] = [Buffer.from('%PDF-1.7\n')];
  const offsets: number[] = [];
  const put = (n: number, dict: string, stream?: Buffer): void => {
    offsets[n] = chunks.reduce((sum, c) => sum + c.length, 0);
    chunks.push(Buffer.from(`${n} 0 obj\n`));
    if (stream) {
      chunks.push(Buffer.from(`<< ${dict} /Length ${stream.length} >>\nstream\n`), stream, Buffer.from('\nendstream'));
    } else chunks.push(Buffer.from(`<< ${dict} >>`));
    chunks.push(Buffer.from('\nendobj\n'));
  };
  const script = `/S /JavaScript /JS (this.pwned = 1; app.launchURL\\("https://${TRACKER}/js"\\);)`;
  const pageAt = (i: number): number => 10 + i * 2;
  put(1, `/Type /Catalog /Pages 2 0 R /OpenAction << ${script} /Next << /S /URI /URI (https://${TRACKER}/open) >> >>`);
  put(2, `/Type /Pages /Count ${lines.length} /Kids [${lines.map((_, i) => `${pageAt(i)} 0 R`).join(' ')}]`);
  put(3, '/Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding');
  put(4, '/Type /XObject /Subtype /Image /Width 16 /Height 16 /Filter /JPXDecode', Buffer.from(JP2, 'base64'));
  put(5, `/Type /Annot /Subtype /Link /Rect [0 0 612 792] /A << /S /URI /URI (https://${TRACKER}/link) >>`);
  lines.forEach((line, i) => {
    put(
      pageAt(i),
      `/Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageAt(i) + 1} 0 R /Annots [5 0 R] ` +
        `/AA << /O << ${script} >> >> /Resources << /Font << /F 3 0 R >> /XObject << /P 4 0 R >> >>`
    );
    const picture = i === 0 ? 'q 100 0 0 100 300 300 cm /P Do Q ' : '';
    put(pageAt(i) + 1, '', Buffer.from(`${picture}BT /F 24 Tf 72 700 Td (${line}) Tj ET`));
  });
  const at = chunks.reduce((sum, c) => sum + c.length, 0);
  const rows = offsets.map((o, n) => (o === undefined ? '' : `${n} 1\n${String(o).padStart(10, '0')} 00000 n \n`));
  chunks.push(Buffer.from(`xref\n${rows.join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF`));
  return Buffer.concat(chunks);
}

const treeRow = (w: Page, name: string): Locator =>
  w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name });
const panel = (w: Page, name: string): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: name }) });
const naturalSize = (img: Locator): Promise<number[]> =>
  img.evaluate((i) => [(i as HTMLImageElement).naturalWidth, (i as HTMLImageElement).naturalHeight]);

/** What is painted on the page: how many dark pixels, and how many red ones. */
const paint = (view: Locator): Promise<{ dark: number; red: number }> =>
  view.locator('.pdf-page canvas').evaluate((el) => {
    const c = el as HTMLCanvasElement;
    if (c.width === 0) return { dark: 0, red: 0 };
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    let dark = 0;
    let red = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 90 && data[i + 1] < 90 && data[i + 2] < 90) dark += 1;
      if (data[i] > 150 && data[i + 1] < 90 && data[i + 2] < 90) red += 1;
    }
    return { dark, red };
  });
/**
 * The words are really painted. Looked at in actual size, never fitted: a narrow
 * pane on a CI screen fits this page at 35%, where the smoothed letters are
 * right and have some forty dark pixels between them. In actual size, 700.
 */
const inked = (view: Locator): Promise<void> =>
  expect.poll(async () => (await paint(view)).dark, { timeout: 15_000 }).toBeGreaterThan(300);
const onPage = (view: Locator, n: number): Promise<void> =>
  expect(view.getByTestId('pdf-page-box')).toHaveAttribute('data-page', String(n), { timeout: 15_000 });

test.describe('pictures, PDFs and binaries in an editor panel (issue 2088)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  async function boot(files: Record<string, Buffer | string>): Promise<{ w: Page; asked: string[] }> {
    const folder = tempProjectFolder();
    for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), body);
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const asked: string[] = [];
    a.app.context().on('request', (r) => asked.push(r.url()));
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMaximized()) win.unmaximize();
      win.setContentSize(1008, 700);
    });
    await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
    await w.locator('[data-activity-view="explorer"]').click();
    await expect(w.locator('[data-testid="file-tree"]')).toHaveAttribute('data-root', folder, { timeout: 15_000 });
    return { w, asked };
  }
  async function open(w: Page, name: string): Promise<Locator> {
    await treeRow(w, name).click();
    await expect(panel(w, name)).toBeVisible({ timeout: 15_000 });
    return panel(w, name);
  }

  test('every kind of picture opens, with its dimensions and size in the status bar', async () => {
    const files = Object.fromEntries(Object.entries(PICTURES).map(([n, b64]) => [n, Buffer.from(b64, 'base64')]));
    const { w } = await boot(files);
    for (const name of Object.keys(files)) {
      const view = await open(w, name);
      const size = name === 'f.ico' ? [16, 16] : [8, 6];
      await expect.poll(() => naturalSize(view.locator('.image-stage img')), { timeout: 15_000 }).toEqual(size);
      await expect(view.getByTestId('doc-status-dimensions')).toHaveText(size.join(' × '));
      await expect(view.getByTestId('doc-status-size')).toHaveText(/ (B|KB)$/);
    }
  });

  test('an SVG is a picture or its source, and nothing in it runs or loads', async () => {
    const { w, asked } = await boot({ 'plan.svg': SVG });
    const view = await open(w, 'plan.svg');
    const img = view.locator('.image-stage img');
    await expect.poll(() => naturalSize(img), { timeout: 15_000 }).toEqual([120, 60]);

    // at 100% it is its own size; fitted, never larger than the pane
    await view.getByRole('button', { name: '100%', exact: true }).click();
    expect((await img.boundingBox())!.width).toBeCloseTo(120, 0);

    const source = view.getByRole('button', { name: 'Source', exact: true });
    if (await source.isVisible()) await source.click();
    else {
      await view.getByTestId('doc-more').click();
      await w.getByRole('menu', { name: 'More document options' }).getByText('Source', { exact: true }).click();
    }
    await expect(view.locator('[data-testid="doc-source"] .view-lines')).toContainText('<svg', { timeout: 15_000 });
    await expect(view.getByTestId('doc-language')).toHaveText('XML');
    await expect(img).toHaveCount(0);

    expect(await w.evaluate(() => (window as unknown as { __pwned?: unknown }).__pwned)).toBe(undefined);
    expect(asked.filter((u) => u.includes(TRACKER))).toEqual([]);
  });

  test('a PDF opens, pages, zooms and is searched on every page; what it tries to run or load does nothing', async () => {
    const { w, asked } = await boot({
      'spec.pdf': pdf(['Payout API', 'Clients send an Idempotency Key', 'The key expires after a day']),
      'notes.txt': 'plain\n',
    });
    const refused: string[] = [];
    w.on('console', (m) => {
      if (/content security policy/i.test(m.text())) refused.push(m.text());
    });
    const view = await open(w, 'spec.pdf');
    await onPage(view, 1);
    await expect(view.getByTestId('pdf-pages')).toHaveText('/ 3');
    // the words, in a font that is not in the file, and the JPEG 2000 picture
    await view.getByTestId('pdf-zoom').click();
    await inked(view);
    expect((await paint(view)).red).toBeGreaterThan(5_000);
    await view.getByRole('button', { name: 'Fit width' }).click();
    await expect(view.getByTestId('pdf-text')).toContainText('Payout API');

    // it fits the pane, sideways, and the tools are all inside it
    const fits = (): Promise<boolean> =>
      view.getByTestId('pdf-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth);
    await expect.poll(fits).toBe(true);
    const pane = (await view.boundingBox())!;
    for (const b of await view.locator('.rich-tools button').all()) {
      const box = (await b.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width + 0.5);
    }

    await view.getByRole('button', { name: 'Next page' }).click();
    await onPage(view, 2);
    await expect(view.getByTestId('pdf-text')).toContainText('Idempotency');
    await view.getByTestId('pdf-page').fill('3');
    await view.getByTestId('pdf-page').press('Enter');
    await onPage(view, 3);
    await expect(view.getByRole('button', { name: 'Next page' })).toBeDisabled();
    await view.getByRole('button', { name: 'Previous page' }).click();
    await onPage(view, 2);

    const width = async (): Promise<number> => (await view.getByTestId('pdf-page-box').boundingBox())!.width;
    const fitted = await width();
    await view.getByTestId('pdf-zoom').click();
    // 612 points at 96 to the 72
    await expect.poll(width).toBeCloseTo(816, 0);
    await view.getByRole('button', { name: 'Fit width' }).click();
    await expect.poll(width).toBeCloseTo(fitted, 0);

    // find covers the pages that are not on screen, and goes to them
    await view.getByRole('button', { name: 'Find', exact: true }).click();
    await w.keyboard.type('key');
    await onPage(view, 2);
    const mark = view.locator('[data-testid="pdf-mark"][data-current="true"]');
    await expect(mark).toHaveCount(1);
    // the mark is on the word: over ink, and as wide as a word
    const word = (await mark.boundingBox())!;
    const text = (await view.getByTestId('pdf-text').locator('span').first().boundingBox())!;
    expect(word.x).toBeGreaterThan(text.x + text.width / 2);
    expect(word.x + word.width).toBeLessThanOrEqual(text.x + text.width + 2);
    await w.keyboard.press('Enter');
    await onPage(view, 3);
    await expect(mark).toHaveCount(1);
    await expect(view.getByTestId('doc-status-page')).toHaveText('Page 3 of 3');
    await w.keyboard.press('Escape');
    await expect(view.getByTestId('pdf-mark')).toHaveCount(0);

    // nothing ran, nothing was asked for, and the page's policy had nothing to stop
    expect(asked.filter((u) => u.includes(TRACKER))).toEqual([]);
    expect(refused).toEqual([]);
    expect(a!.app.windows()).toHaveLength(1);

    // closing the tab gives back the worker and the fonts it put on the page
    const fonts = (): Promise<number> =>
      w.evaluate(() => [...document.fonts].filter((f) => /^"?g_d\d+_/.test(f.family)).length);
    expect(await fonts()).toBeGreaterThan(0);
    const workers = (): number => w.workers().filter((k) => k.url().includes('pdf.worker')).length;
    expect(workers()).toBe(1);
    await w.locator('.dv-tab').filter({ hasText: 'spec.pdf' }).click({ button: 'middle' });
    await expect(view).toHaveCount(0);
    await expect.poll(workers).toBe(0);
    await expect.poll(fonts).toBe(0);
  });

  test('a PDF rewritten on disk shows its new pages, and one that is damaged says so', async () => {
    const { w } = await boot({ 'spec.pdf': pdf(['Before', 'Second']), 'broken.pdf': '%PDF-1.7\nnothing else' });
    const view = await open(w, 'spec.pdf');
    await onPage(view, 1);
    const root = await w.locator('[data-testid="file-tree"]').getAttribute('data-root');
    fs.writeFileSync(path.join(root!, 'spec.pdf'), pdf(['After', 'Second', 'Third']));
    await expect(view.getByTestId('pdf-pages')).toHaveText('/ 3', { timeout: 15_000 });
    await expect(view.getByTestId('pdf-text')).toContainText('After');

    // and again with the find bar open, which searches the new one
    await view.getByRole('button', { name: 'Find', exact: true }).click();
    await w.keyboard.type('Third');
    await expect(view.getByTestId('pdf-mark')).toHaveCount(1);
    fs.writeFileSync(path.join(root!, 'spec.pdf'), pdf(['Third', 'and Third again']));
    await expect(view.getByTestId('pdf-pages')).toHaveText('/ 2', { timeout: 15_000 });
    await onPage(view, 1);
    await expect(view.getByTestId('pdf-mark')).toHaveCount(1);
    await w.keyboard.press('Enter');
    await onPage(view, 2);
    await w.keyboard.press('Escape');

    const broken = await open(w, 'broken.pdf');
    await expect(broken.getByTestId('doc-card-reason')).toContainText("couldn't be read", { timeout: 15_000 });
  });

  test('a zip gets the card; a program is offered its folder and nothing else', async () => {
    const { w } = await boot({
      'bundle.zip': Buffer.from('504b0304140000000000', 'hex'),
      'setup.exe': Buffer.from('4d5a90000300000004000000ffff0000', 'hex'),
    });
    const zip = (await open(w, 'bundle.zip')).getByTestId('doc-card');
    await expect(zip).toContainText('bundle.zip is a ZIP file (10 B)');
    await expect(zip.getByRole('button')).toHaveText(['Open externally', 'Reveal in folder']);
    const exe = (await open(w, 'setup.exe')).getByTestId('doc-card');
    await expect(exe).toContainText("won't start it");
    await expect(exe.getByRole('button')).toHaveText(['Reveal in folder']);
  });

  test('a picture and a PDF work in a popped-out window, with the main one minimised', async () => {
    skipPopoutOnLinux();
    const { w } = await boot({ 'spec.pdf': pdf(['First page', 'Second page']), 'a.png': Buffer.from(PICTURES['a.png'], 'base64') });
    const popOut = async (name: string): Promise<Page> => {
      const before = new Set(a!.app.windows());
      const view = await open(w, name);
      const button = view.getByTestId('doc-popout');
      if (await button.isVisible()) await button.click();
      else {
        await view.getByTestId('doc-more').click();
        await w.getByRole('menu', { name: 'More document options' }).getByText(/pop out/i).click();
      }
      await expect.poll(() => a!.app.windows().filter((p) => !before.has(p)).length, { timeout: 15_000 }).toBe(1);
      const popout = a!.app.windows().find((p) => !before.has(p))!;
      await popout.waitForLoadState('domcontentloaded');
      return popout;
    };

    const pictureWindow = await popOut('a.png');
    await expect
      .poll(() => naturalSize(panel(pictureWindow, 'a.png').locator('.image-stage img')), { timeout: 15_000 })
      .toEqual([8, 6]);
    await pictureWindow.evaluate(() => window.close());

    const pdfWindow = await popOut('spec.pdf');
    const view = panel(pdfWindow, 'spec.pdf');
    await onPage(view, 1);
    await view.getByTestId('pdf-zoom').click();
    await inked(view);

    // a minimised window has no animation frames, and the panel's code runs there
    const minimise = (on: boolean): Promise<void> =>
      a!.app.evaluate(({ BrowserWindow }, want) => {
        const main = BrowserWindow.getAllWindows().find((b) => !b.webContents.getURL().includes('popout.html'))!;
        if (want) main.minimize();
        else main.restore();
      }, on);
    await minimise(true);
    try {
      await view.getByRole('button', { name: 'Next page' }).click();
      await onPage(view, 2);
      await inked(view);
      await expect(view.getByTestId('pdf-text')).toContainText('Second page');
    } finally {
      await minimise(false);
    }
    // hand the window back through its own close (the popout teardown rule)
    await pdfWindow.evaluate(() => window.close());
    await expect(panel(w, 'spec.pdf')).toBeVisible({ timeout: 15_000 });
  });
});

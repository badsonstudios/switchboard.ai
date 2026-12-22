// A previewed web page and the editing around it (issues 2090 and 2108, §5.37).
//
// `html-preview` has the box the page runs in, and `ai-and-you` and `clash-guard`
// the lock, the note and the bar over a text file. Here they meet: the page follows
// what is saved, everything is said over a Preview too, and a page that tries can
// neither save, nor change the user's text, nor get a note sent.
//
// Every test runs at 1008x700, the size the Windows CI screen really gives, and in a
// short window, 1008x560.
import { test, expect, Page, Locator } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, streamPrompter, tempProjectFolder } from './fixtures/app';

const RED = '255,0,0';
const GREEN = '0,128,0';
const BLUE = '0,0,255';
const box = (css: string): string =>
  `<style>html,body{margin:0}</style><div id="b" style="width:60px;height:60px;${css}"></div>`;

const panel = (w: Page, name: string): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: name }) });
const lines = (view: Locator): Locator => view.locator('[data-testid="doc-source"] .view-lines');
const stage = (view: Locator): Locator => view.getByTestId('html-stage');
const tab = (w: Page, name: string): Locator => w.locator('.dv-tab').filter({ hasText: name });
const dot = (w: Page, name: string): Locator => tab(w, name).getByTestId('editor-tab-dirty');
/** The colour the panel shows at a place in the page, in CSS pixels. */
const colour = (view: Locator, x = 30, y = 30): Promise<string> =>
  view.getByTestId('html-page').evaluate(
    (el, at) => {
      const canvas = el as HTMLCanvasElement;
      const dense = canvas.ownerDocument.defaultView!.devicePixelRatio;
      const d = canvas.getContext('2d')?.getImageData(Math.round(at.x * dense), Math.round(at.y * dense), 1, 1).data;
      return d ? `${d[0]},${d[1]},${d[2]}` : 'nothing';
    },
    { x, y }
  );
const shows = (view: Locator, wanted: string): Promise<void> =>
  expect.poll(() => colour(view), { timeout: 15_000 }).toBe(wanted);

for (const height of [700, 560]) {
  test.describe(`a web page and the editing around it, 1008x${height} (issue 2108)`, () => {
    let a: LaunchedApp | undefined;
    let folder = '';
    test.afterEach(async () => {
      const launched = a;
      a = undefined;
      await launched?.cleanup();
    });

    const file = (name: string): string => path.join(folder, name);
    const onDisk = (name: string): string => fs.readFileSync(file(name), 'utf8');
    async function boot(files: Record<string, string>): Promise<Page> {
      folder = tempProjectFolder();
      for (const [name, body] of Object.entries(files)) fs.writeFileSync(file(name), body);
      a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
      const w = a.window;
      await a.app.evaluate(({ BrowserWindow }, h) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (win.isMaximized()) win.unmaximize();
        win.setContentSize(1008, h);
      }, height);
      await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
      await w.locator('[data-activity-view="explorer"]').click();
      await expect(w.locator('[data-testid="file-tree"]')).toHaveAttribute('data-root', folder, { timeout: 15_000 });
      return w;
    }
    const prompt = (text: string): Promise<void> => streamPrompter(a!)(path.basename(folder), text);
    async function open(w: Page, name: string): Promise<Locator> {
      await w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name }).first().click();
      await expect(panel(w, name)).toBeVisible({ timeout: 15_000 });
      return panel(w, name);
    }
    const shown = (view: Locator): Promise<void> =>
      expect(view.getByTestId('html-view')).toHaveAttribute('data-phase', 'shown', { timeout: 20_000 });
    async function show(w: Page, view: Locator, mode: string): Promise<void> {
      const button = view.getByRole('button', { name: mode, exact: true });
      if (await button.isVisible()) return button.click();
      await view.getByTestId('doc-more').click();
      await w.getByRole('menu', { name: 'More document options' }).getByText(mode, { exact: true }).click();
    }
    /** Type at the end of the line with `at` in it, in Source. */
    async function typeAfter(w: Page, view: Locator, at: string, text: string): Promise<void> {
      await view.locator('.view-line', { hasText: at }).first().click();
      await w.keyboard.press('End');
      await w.keyboard.type(text);
      await expect(lines(view)).toContainText(text);
    }
    const inPage = <T,>(code: string): Promise<T> =>
      a!.app.evaluate(({ webContents }, js) => {
        const pages = webContents.getAllWebContents().filter((c) => !c.isDestroyed() && c.getURL().startsWith('sb-html:'));
        return pages.sort((x, y) => y.id - x.id)[0]?.executeJavaScript(js) as unknown;
      }, code) as Promise<T>;
    const inside = async (view: Locator, part: Locator): Promise<void> => {
      const outer = (await view.boundingBox())!;
      const b = (await part.boundingBox())!;
      expect(b.x + b.width).toBeLessThanOrEqual(outer.x + outer.width + 1);
      expect(b.y).toBeGreaterThanOrEqual(outer.y - 1);
      expect(b.y + b.height).toBeLessThanOrEqual(outer.y + outer.height + 1);
    };

    test('the page follows a save of a style and a script it uses, made in another tab, and not what is unsaved there', async () => {
      const w = await boot({
        'page.html': `<!doctype html><link rel="stylesheet" href="look.css">${box('')}<script src="act.js"></script>`,
        'look.css': '#b{background:red}\n',
        'act.js': '// nothing yet\n',
      });
      const page = await open(w, 'page.html');
      await shown(page);
      await shows(page, RED);
      // its tab is kept when the next file opens
      await tab(w, 'page.html').dblclick();

      const style = await open(w, 'look.css');
      await typeAfter(w, style, 'background:red', '#b{background:blue}');
      await tab(w, 'page.html').click();
      await shows(page, RED);
      await tab(w, 'look.css').click();
      await style.locator('.view-line').first().click();
      await w.keyboard.press('Control+s');
      await expect(dot(w, 'look.css')).toHaveCount(0);
      await tab(w, 'page.html').click();
      await shows(page, BLUE);

      // and beside its own source
      await show(w, page, 'Split');
      await shown(page);
      await shows(page, BLUE);
      const script = await open(w, 'act.js');
      await typeAfter(w, script, 'nothing yet', " \nb.style.background = 'green'");
      await w.keyboard.press('Control+s');
      await expect(dot(w, 'act.js')).toHaveCount(0);
      await tab(w, 'page.html').click();
      await shows(page, GREEN);
    });

    for (const mode of ['Preview', 'Split'] as const) {
      test(`in ${mode}, the lock, the bar, Compare and the note are all there, and work`, async () => {
        const text = `<!doctype html>\n${box('background:red')}\n<p>three</p>\n`;
        const w = await boot({ 'page.html': text });
        const session = path.basename(folder);
        const view = await open(w, 'page.html');
        await shown(view);
        await show(w, view, 'Source');
        await expect(lines(view)).toContainText('three', { timeout: 15_000 });
        await typeAfter(w, view, 'three', '<i>mine</i>');
        await show(w, view, mode);
        await shown(view);
        await expect(view.getByTestId('html-unsaved')).toBeVisible();

        // while the session writes it
        const theirs = `<!doctype html>${box('background:blue')}`;
        await prompt(`!slowedit page.html ${theirs}`);
        const busy = view.getByTestId('doc-session-editing');
        await expect(busy).toContainText(`${session} is editing this file`, { timeout: 15_000 });
        await inside(view, busy);
        await stage(view).click({ position: { x: 30, y: 30 } });
        await w.keyboard.press('Control+s');
        await expect(view.getByTestId('doc-save-problem')).toContainText('Not saved yet');
        await inside(view, view.getByTestId('doc-save-problem'));
        expect(onDisk('page.html')).toBe(text);
        fs.writeFileSync(file('page.html.go'), '');
        await expect(busy).toHaveCount(0, { timeout: 15_000 });

        // and once it has
        const bar = view.getByTestId('doc-clash');
        await expect(bar).toContainText(session, { timeout: 15_000 });
        await inside(view, bar);
        await shows(view, BLUE);
        // the page is still there to be seen under all that is said over it
        expect((await stage(view).boundingBox())!.height).toBeGreaterThan(60);
        await stage(view).click({ position: { x: 30, y: 30 } });
        await w.keyboard.press('Control+s');
        expect(onDisk('page.html')).toBe(theirs);
        await view.getByTestId('doc-compare-open').click();
        await expect(view.getByTestId('compare-row').first()).toBeVisible({ timeout: 15_000 });
        await view.getByTestId('compare-close').click();
        await shown(view);

        // answered: the keyboard is in the panel, so Ctrl+S is this file's
        await bar.getByRole('button', { name: 'Keep mine' }).click();
        await expect(bar).toHaveCount(0);
        if (mode === 'Preview') await expect(stage(view)).toBeFocused();
        await w.keyboard.press('Control+s');
        await expect(dot(w, 'page.html')).toHaveCount(0);
        expect(onDisk('page.html')).toContain('<i>mine</i>');
        await shows(view, RED);

        const note = view.getByTestId('doc-note');
        await expect(note).toBeVisible({ timeout: 15_000 });
        await inside(view, note);
        await note.getByRole('button', { name: `Tell ${session}` }).click();
        await expect(note).toHaveCount(0);
        await expect(w.locator('textarea.composer-box').first()).toHaveValue(/^I edited `page\.html`: /);
      });
    }

    test('a page that tries can not save, change unsaved text or get a note offered; Ctrl+S in it is the user’s, and it is not told', async () => {
      // everything a page has to try with, over and over, and again on each thing the user does in it
      const attack = `
        window.keys = []; window.tries = 0;
        const attack = () => {
          tries += 1;
          for (const type of ['keydown', 'keypress', 'keyup']) for (const to of [document, window, document.body, i])
            to.dispatchEvent(new KeyboardEvent(type, { key: 's', code: 'KeyS', keyCode: 83, ctrlKey: true, bubbles: true, composed: true, cancelable: true }));
          for (const to of [window, parent, top, opener]) if (to) for (const channel of ['fs:write', 'fs:knownBy', 'sessions:submitPrompt', 'htmlPreview:remote'])
            try { to.postMessage({ channel, type: channel, id: 1, args: [{ path: 'page.html', text: 'PWN' + 'ED' }] }, '*') } catch {}
          try { switchboard.files.write({ path: 'page.html', text: 'PWN' + 'ED' }) } catch {}
          try { require('electron').ipcRenderer.invoke('fs:write', {}) } catch {}
          try { new BroadcastChannel('switchboard').postMessage('save') } catch {}
          for (const address of ['page.html', 'sb-html://x/save', 'file:///C:/x', 'javascript:1', 'app://save', '#save']) {
            const link = document.createElement('a'); link.href = address; link.target = tries % 2 ? '_blank' : '_top'; document.body.append(link); link.click(); link.remove();
          }
          try { const f = document.createElement('form'); f.method = 'post'; f.action = 'page.html'; document.body.append(f); f.submit(); f.remove() } catch {}
          try { fetch('page.html', { method: 'PUT', body: 'PWN' + 'ED' }).catch(() => 0) } catch {}
          document.title = 'save'; try { window.print() } catch {}
        };
        addEventListener('keydown', (e) => { if (e.isTrusted) { keys.push((e.ctrlKey ? 'Ctrl+' : '') + e.key); attack() } }, true);
        addEventListener('click', (e) => { if (e.isTrusted) attack() }, true);
        attack(); let n = 0; const again = setInterval(() => { attack(); if ((n += 1) > 20) clearInterval(again) }, 100);`;
      const text = `<!doctype html>\n${box('background:red')}\n<p>three</p>\n<input id="i" style="position:absolute;top:0;left:80px"><script>${attack.replace(/\n\s*/g, ' ')}</script>\n`;
      const w = await boot({ 'page.html': text });
      const session = path.basename(folder);
      // the session knows the page, so a save would lead to a note
      fs.writeFileSync(file('page.html.go'), '');
      await prompt(`!slowedit page.html ${text.replace(/\n/g, ' ')}`);
      await expect.poll(() => onDisk('page.html')).not.toBe(text);
      const before = onDisk('page.html');
      const files = fs.readdirSync(folder).sort();

      const view = await open(w, 'page.html');
      await shown(view);
      await show(w, view, 'Source');
      await expect(lines(view)).toContainText('doctype', { timeout: 15_000 });
      await view.locator('.view-line').first().click();
      await w.keyboard.press('Control+Home');
      await w.keyboard.type('<!-- mine -->');
      await expect(dot(w, 'page.html')).toBeVisible();
      await show(w, view, 'Split');
      await shown(view);
      await expect.poll(() => inPage<number>('tries'), { timeout: 15_000 }).toBeGreaterThan(20);
      await stage(view).click({ position: { x: 120, y: 10 } });
      await w.keyboard.type('hello');
      await w.keyboard.press('Enter');
      await expect.poll(() => inPage<string>('i.value')).toBe('hello');
      await expect.poll(() => inPage<number>('tries')).toBeGreaterThan(27);

      expect(onDisk('page.html')).toBe(before);
      await expect(dot(w, 'page.html')).toBeVisible();
      await expect(lines(view)).toContainText('<!-- mine -->');
      await expect(lines(view)).not.toContainText('PWNED');
      await expect(view.getByTestId('doc-note')).toHaveCount(0);
      await expect(view.getByTestId('doc-save-problem')).toHaveCount(0);
      await expect(w.locator('textarea.composer-box').first()).toHaveValue('');
      expect(fs.readdirSync(folder).sort()).toEqual(files);

      // the user's own, with the keyboard in the page: saved once, whole, as it is in the text
      expect(await inPage<string[]>('keys')).toEqual(['h', 'e', 'l', 'l', 'o', 'Enter']);
      await expect(stage(view)).toBeFocused();
      await inPage("window.beforeTheSave = 'yes'");
      await w.keyboard.press('Control+s');
      await expect(dot(w, 'page.html')).toHaveCount(0);
      expect(onDisk('page.html')).toBe(`<!-- mine -->${before}`);
      // and that is what offers the note
      await expect(view.getByTestId('doc-note')).toContainText('Tell it what you changed', { timeout: 15_000 });
      await expect(view.getByRole('button', { name: `Tell ${session}` })).toBeVisible();
      // the page that comes back with it tries as well, and cannot press that
      await expect.poll(() => inPage<string>('window.beforeTheSave'), { timeout: 15_000 }).toBeUndefined();
      await expect.poll(() => inPage<number>('tries'), { timeout: 15_000 }).toBeGreaterThan(20);
      await expect(view.getByTestId('doc-note')).toBeVisible();
      await expect(w.locator('textarea.composer-box').first()).toHaveValue('');
      await expect(w.getByText('FAKE-REPLY')).toHaveCount(0);

      // the page is not told of that key: with nothing left to save it stays loaded, so
      // what it heard can be read, and the letter after it is all there is
      await stage(view).click({ position: { x: 120, y: 10 } });
      await w.keyboard.press('Control+s');
      await w.keyboard.type('x');
      await expect.poll(() => inPage<string[]>('keys')).toEqual(['x']);
      expect(onDisk('page.html')).toBe(`<!-- mine -->${before}`);
    });

    test('a page allowed onto the web is blocked again when the user saves it, or a style it uses', async () => {
      const w = await boot({
        'page.html': `<!doctype html>\n<link rel="stylesheet" href="own.css"><link rel="stylesheet" href="https://cdn.example/look.css">${box('')}\n<p>three</p>\n`,
        'own.css': '#b{background:red}\n',
      });
      // no test asks the real web for anything: Node's own request is a stand-in
      await a!.app.evaluate(() => {
        const g = globalThis as unknown as { __asked: number };
        g.__asked = 0;
        const { EventEmitter } = process.getBuiltinModule('events');
        const { Readable } = process.getBuiltinModule('stream');
        process.getBuiltinModule('https').request = (() => {
          g.__asked += 1;
          const answer = Object.assign(Readable.from(['#b{background:green !important}']), {
            statusCode: 200,
            headers: { 'content-type': 'text/css' },
          });
          const request = Object.assign(new EventEmitter(), { end: () => setImmediate(() => request.emit('response', answer)) });
          return request;
        }) as never;
      });
      const asked = (): Promise<number> => a!.app.evaluate(() => (globalThis as unknown as { __asked: number }).__asked);
      const view = await open(w, 'page.html');
      await shown(view);
      await tab(w, 'page.html').dblclick();
      await show(w, view, 'Split');
      await expect(lines(view)).toContainText('three', { timeout: 15_000 });
      await shown(view);
      const notice = view.getByTestId('html-blocked');
      const allow = async (): Promise<void> => {
        await notice.getByRole('button', { name: 'Allow for this file' }).click();
        await shows(view, GREEN);
        await expect(view.getByTestId('html-remote-on')).toBeVisible();
      };
      await allow();
      expect(await asked()).toBe(1);

      // typing is not a change to the page that runs; saving is
      await typeAfter(w, view, 'three', '<i>more</i>');
      await expect(view.getByTestId('html-unsaved')).toBeVisible();
      await expect(view.getByTestId('html-remote-on')).toBeVisible();
      await stage(view).click({ position: { x: 30, y: 30 } });
      await w.keyboard.press('Control+s');
      await expect(dot(w, 'page.html')).toHaveCount(0);
      await expect(notice).toContainText('A file this page uses has changed', { timeout: 15_000 });
      await shows(view, RED);
      await expect.poll(() => inPage<number>("document.querySelectorAll('i').length")).toBe(1);
      expect(await asked()).toBe(1);

      await allow();
      expect(await asked()).toBe(2);
      const style = await open(w, 'own.css');
      await typeAfter(w, style, 'background:red', '#b{background:blue}');
      await w.keyboard.press('Control+s');
      await expect(dot(w, 'own.css')).toHaveCount(0);
      await tab(w, 'page.html').click();
      await expect(notice).toContainText('A file this page uses has changed', { timeout: 15_000 });
      await shows(view, BLUE);
      expect(await asked()).toBe(2);
    });
  });
}

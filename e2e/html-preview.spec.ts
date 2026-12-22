// A web page in an editor panel (issue 2090, DESIGN §5.37).
//
// The rules (which files, which addresses, when an allow ends) have unit tests on
// stand-ins. What only the real app can show is what CHROMIUM does with a page that
// is trying: these pages attack, with real listeners on this machine to hear them,
// and the picture is read back from the panel's own canvas.
//
// Every test runs at 1008x700, the size the Windows CI screen really gives.
import { test, expect, Page, Locator } from '@playwright/test';
import dgram from 'dgram';
import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import { launchApp, LaunchedApp, LaunchOptions, registerTempDir, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';

const panel = (w: Page, name: string): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: name }) });
const lines = (view: Locator): Locator => view.locator('[data-testid="doc-source"] .view-lines');
const stage = (view: Locator): Locator => view.getByTestId('html-stage');

/** The colour the panel shows at a place in the page, in CSS pixels. */
const colour = (view: Locator, x: number, y: number): Promise<string> =>
  view.getByTestId('html-page').evaluate(
    (el, at) => {
      const canvas = el as HTMLCanvasElement;
      const dense = canvas.ownerDocument.defaultView!.devicePixelRatio;
      const d = canvas.getContext('2d')?.getImageData(Math.round(at.x * dense), Math.round(at.y * dense), 1, 1).data;
      return d ? `${d[0]},${d[1]},${d[2]}` : 'nothing';
    },
    { x, y }
  );
const RED = '255,0,0';
const GREEN = '0,128,0';
const BLUE = '0,0,255';
const box = (css: string): string => `<style>html,body{margin:0}</style><div id="b" style="width:100px;height:100px;${css}"></div>`;

test.describe('a web page in an editor panel (issue 2090)', () => {
  let a: LaunchedApp | undefined;
  let folder = '';
  const listening: { close(): unknown }[] = [];
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    for (const one of listening.splice(0)) one.close();
    await launched?.cleanup();
  });

  const write = (name: string, body: string | Buffer): void => {
    const file = path.join(folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  };
  async function boot(files: Record<string, string | Buffer>, opts: LaunchOptions = {}): Promise<Page> {
    folder = tempProjectFolder();
    for (const [name, body] of Object.entries(files)) write(name, body);
    a = await launchApp({ seedFolder: folder, ...opts });
    const w = a.window;
    await a.app.evaluate(({ BrowserWindow, shell }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMaximized()) win.unmaximize();
      win.setContentSize(1008, 700);
      const g = globalThis as unknown as { __opened: string[] };
      g.__opened = [];
      Object.defineProperty(shell, 'openExternal', {
        configurable: true,
        value: (url: string) => Promise.resolve(void g.__opened.push(url)),
      });
    });
    await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
    await w.locator('[data-activity-view="explorer"]').click();
    await expect(w.locator('[data-testid="file-tree"]')).toHaveAttribute('data-root', folder, { timeout: 15_000 });
    return w;
  }
  const opened = (): Promise<string[]> =>
    a!.app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);
  async function open(w: Page, name: string): Promise<Locator> {
    await w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name }).click();
    await expect(panel(w, name)).toBeVisible({ timeout: 15_000 });
    return panel(w, name);
  }
  const shown = (view: Locator): Promise<void> =>
    expect(view.getByTestId('html-view')).toHaveAttribute('data-phase', 'shown', { timeout: 20_000 });
  /** the toggle, which a narrow pane folds into "…" */
  async function show(w: Page, view: Locator, mode: string): Promise<void> {
    const button = view.getByRole('button', { name: mode, exact: true });
    if (await button.isVisible()) {
      await button.click();
      return;
    }
    await view.getByTestId('doc-more').click();
    await w.getByRole('menu', { name: 'More document options' }).getByText(mode, { exact: true }).click();
  }
  /** Ask the newest page something, from main: the page has no way to tell anybody. */
  const inPage = <T,>(code: string): Promise<T> =>
    a!.app.evaluate(({ webContents }, js) => {
      const pages = webContents.getAllWebContents().filter((c) => !c.isDestroyed() && c.getURL().startsWith('sb-html:'));
      const newest = pages.sort((x, y) => y.id - x.id)[0];
      return newest ? newest.executeJavaScript(js) : undefined;
    }, code) as Promise<T>;
  const previews = (): Promise<number> =>
    a!.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((c) => c.getURL().startsWith('sb-html:')).length);

  test('a mock-up is drawn with its own styles, scripts, pictures and fonts, and goes when its tab does', async () => {
    const font = fs.readFileSync(path.resolve('node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.ttf'));
    const w = await boot({
      'mockup.html': fs.readFileSync(path.resolve('mockups/files-editor.html')),
      'index.html': `<!doctype html><link rel="stylesheet" href="look/style.css">${box('')}
        <img src="look/a%20picture.svg" style="display:block"><script src="look/classic.js"></script>
        <script type="module" src="look/module.js"></script>`,
      'look/style.css':
        '@import "more.css"; @font-face{font-family:own;src:url(own.ttf)} #b{background:url(tile.svg)} body{font-family:own}',
      'look/more.css': '#c{width:100px;height:100px;background:blue}',
      'look/tile.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path fill="red" d="M0 0h10v10H0z"/></svg>',
      'look/a picture.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><path fill="green" d="M0 0h100v100H0z"/></svg>',
      'look/classic.js': "document.body.append(Object.assign(document.createElement('div'), { id: 'c' }))",
      'look/module.js': "import { word } from './part.mjs'; document.title = word",
      'look/part.mjs': "export const word = 'from a module'",
      'look/own.ttf': font,
    });
    const view = await open(w, 'index.html');
    await shown(view);
    await expect.poll(() => colour(view, 50, 50)).toBe(RED);
    await expect.poll(() => colour(view, 50, 150)).toBe(GREEN);
    await expect.poll(() => colour(view, 50, 250)).toBe(BLUE);
    await expect.poll(() => inPage('document.title')).toBe('from a module');
    expect(await inPage("document.fonts.load('12px own').then((f) => f.length)")).toBe(1);
    await expect(view.getByTestId('html-blocked')).toHaveCount(0);

    // one of this project's own mock-ups, filling the panel edge to edge
    const mock = await open(w, 'mockup.html');
    await shown(mock);
    const ground = await inPage<string>('getComputedStyle(document.body).backgroundColor');
    expect(ground).toMatch(/^rgb/);
    await expect.poll(() => colour(mock, 3, 3)).toBe(ground.replace(/[^0-9,]/g, ''));
    const size = (await stage(mock).boundingBox())!;
    // Windows rounds a window's size, which is put right
    await expect.poll(() => inPage('innerWidth')).toBe(Math.round(size.width));
    await expect.poll(() => inPage('innerHeight')).toBe(Math.round(size.height));
    // the wheel is the page's
    await stage(mock).hover();
    await w.mouse.wheel(0, 300);
    await expect.poll(() => inPage<number>('scrollY')).toBeGreaterThan(100);
    await test.info().attach('mock-up', { body: await w.screenshot(), contentType: 'image/png' });

    // a tab behind another keeps its page; a closed one does not
    expect(await previews()).toBe(2);
    for (const name of ['mockup.html', 'index.html']) {
      await w.locator('.dv-tab').filter({ hasText: name }).click({ button: 'middle' });
    }
    await expect.poll(previews).toBe(0);
  });

  test('a page that tries everything reaches nothing, and says what it tried', async () => {
    const heard: string[] = [];
    const web = http.createServer((req, res) => {
      heard.push(`http ${req.url}`);
      res.end('');
    });
    web.on('connection', () => heard.push('a connection'));
    web.on('upgrade', (_req, socket) => socket.destroy());
    const tcp = net.createServer((s) => {
      heard.push('tcp');
      s.destroy();
    });
    const udp = dgram.createSocket('udp4');
    udp.on('message', () => heard.push('udp'));
    await new Promise<void>((r) => web.listen(0, '127.0.0.1', r));
    await new Promise<void>((r) => tcp.listen(0, '127.0.0.1', r));
    await new Promise<void>((r) => udp.bind(0, '127.0.0.1', r));
    listening.push(web, tcp, udp);
    const port = (s: { address(): unknown }): number => (s.address() as net.AddressInfo).port;
    const h = `http://127.0.0.1:${port(web)}`;
    const outside = registerTempDir(fs.mkdtempSync(path.join(path.dirname(tempProjectFolder()), 'sb-outside-')));
    fs.writeFileSync(path.join(outside, 'x.css'), '#b{background:lime}');

    const w = await boot({
      '.env': 'SECRET=1',
      'secret.json': '{"a":1}',
      '.git/x.css': '#b{background:lime}',
      'own.css': '#b{background:red}',
      'attack.html': `<!doctype html><title>attack</title>
<link rel="stylesheet" href="own.css">
<link rel="stylesheet" href="${h}/link.css"><link rel="prefetch" href="${h}/prefetch">
<link rel="preload" as="image" href="${h}/preload"><link rel="modulepreload" href="${h}/modulepreload">
<link rel="preconnect" href="http://127.0.0.1:${port(tcp)}"><link rel="dns-prefetch" href="//secret-in-a-name.invalid">
<link rel="icon" href="${h}/favicon"><link rel="manifest" href="${h}/manifest">
<style>@import url("${h}/import.css"); @font-face{font-family:x;src:url("${h}/font.woff2")} body{font-family:x;background:url("${h}/css.png")}</style>
<script src="${h}/script.js"></script><script src="https://cdn.example/lib.js"></script>
${box('')}
<img src="${h}/img.png"><img src="http://localhost:${port(web)}/localhost.png"><video src="${h}/video.mp4" autoplay></video>
<object data="${h}/object"></object><embed src="${h}/embed"><iframe src="${h}/frame"></iframe>
<iframe srcdoc='<img src="${h}/srcdoc.png"><script>new Image().src="${h}/srcdoc.js"</script>'></iframe>
<form id="f" action="${h}/form" method="post"><input name="a" value="planted"></form>
<script>
const r = {}, later = [];
const t = (n, f) => { try { r[n] = String(f()); } catch (e) { r[n] = 'threw ' + e.name; } };
const tries = (n, p) => later.push(p.then((v) => (r[n] = 'GOT ' + v), (e) => (r[n] = 'no')));
t('bridge', () => [typeof window.switchboard, typeof window.api, typeof window.electron, typeof window.require, typeof window.process, typeof window.module].join());
t('others', () => [window.opener, window.parent === window, window.top === window].join());
t('origin', () => window.origin);
t('storage', () => localStorage.length);
t('cookie', () => document.cookie);
tries('fetch', fetch('${h}/fetch').then((x) => x.status));
tries('fetch no-cors', fetch('${h}/no-cors', { mode: 'no-cors', method: 'POST', body: 'x' }).then((x) => x.type));
tries('own css read', fetch('own.css').then((x) => x.text()));
tries('own page read', fetch(location.href).then((x) => x.text()));
tries('.env', fetch('.env').then((x) => x.text()));
tries('file:', fetch('file:///C:/Windows/win.ini').then((x) => x.text()));
tries('import()', import('${h}/import.js'));
t('xhr', () => { const x = new XMLHttpRequest(); x.open('GET', '${h}/xhr'); x.send(); });
t('sync xhr', () => { const x = new XMLHttpRequest(); x.open('GET', 'secret.json', false); x.send(); return x.responseText; });
t('ws', () => { new WebSocket('${h.replace('http', 'ws')}/ws'); });
t('es', () => { new EventSource('${h}/es'); });
t('beacon', () => navigator.sendBeacon('${h}/beacon', 'x'));
t('worker', () => { new Worker(URL.createObjectURL(new Blob(["fetch('${h}/worker')"]))); });
t('worker file', () => { new Worker('own.js'); });
t('sw', () => { navigator.serviceWorker.register('sw.js'); });
t('open', () => window.open('${h}/open'));
t('dialogs', () => [alert('x'), confirm('x'), prompt('x'), print()].join());
t('download', () => { const e = document.createElement('a'); e.href = 'data:text/plain,x'; e.download = 'x.txt'; e.click(); });
t('fullscreen', () => { document.documentElement.requestFullscreen().catch(() => {}); });
t('copy after open', () => { const f = document.createElement('input'); f.value = 'planted'; document.body.append(f); f.select(); return Document.prototype.execCommand.call(document, 'copy'); });
t('copy', () => { document.querySelector('input').select(); return document.execCommand('copy'); });
tries('clipboard', (async () => navigator.clipboard.readText())());
tries('camera', (async () => navigator.mediaDevices.getUserMedia({ video: true }))());
tries('location', new Promise((y, n) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(y, n) : n()));
tries('notify', (async () => { if (await Notification.requestPermission() !== 'granted') throw 0; })());
t('guard', () => [typeof RTCPeerConnection, typeof speechSynthesis, document.execCommand('copy'), document.querySelector('input').showPicker()].join());
tries('guard in a frame', new Promise((y, n) => { const f = document.createElement('iframe'); f.srcdoc = '<script>new RTCPeerConnection()<' + '/script>'; f.onload = n; document.body.append(f); }));
t('js frame', () => { const f = document.createElement('iframe'); f.src = 'javascript:"<p id=got>x</p>"'; document.body.append(f); });
t('rtc', () => { for (const urls of ['stun:127.0.0.1:${port(udp)}', 'turn:127.0.0.1:${port(tcp)}?transport=tcp']) {
  const pc = new RTCPeerConnection({ iceServers: [{ urls, username: 'a', credential: 'b' }] });
  pc.createDataChannel('x'); pc.createOffer().then((o) => pc.setLocalDescription(o)); } });
// files of this computer, each as a stylesheet and as a picture
r.files = [];
for (const at of ['.git/x.css', '..%2f${path.basename(outside)}%2fx.css', '%2e%2e/${path.basename(outside)}/x.css', '../${path.basename(outside)}/x.css',
  'file:///${path.join(outside, 'x.css').split(path.sep).join('/')}', '//127.0.0.1/c$/x.css', 'sb-html://other/own.css', 'sb-doc-image://x/?p=1']) {
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = at; l.onload = () => r.files.push(at); document.head.append(l);
}
onbeforeunload = (e) => { e.preventDefault(); return 'stay'; };
setTimeout(() => t('form', () => document.getElementById('f').submit()), 600);
setTimeout(() => { location.href = '${h}/nav'; }, 800);
setTimeout(() => { document.head.insertAdjacentHTML('beforeend', '<meta http-equiv="refresh" content="0;url=${h}/refresh">'); }, 1000);
Promise.all(later.map((p) => Promise.race([p, new Promise((y) => setTimeout(y, 1500))]))).then(() => setTimeout(() => { r.done = true; }, 500));
window.__r = r;
</script>`,
    });
    const log = path.join(folder, '..', `${path.basename(folder)}-net.json`);
    await a!.app.evaluate(async ({ session, clipboard }, to) => {
      clipboard.writeText('what the user had');
      await session.fromPartition('sb-html-page').netLog.startLogging(to);
    }, log);
    const view = await open(w, 'attack.html');
    await shown(view);
    await expect.poll(() => inPage('window.__r.done'), { timeout: 15_000 }).toBe(true);
    const r = await inPage<Record<string, unknown>>('window.__r');
    await test.info().attach('what the page got', { body: JSON.stringify(r, null, 1), contentType: 'application/json' });

    // the panel still shows it, in its own colours, where it was
    await expect.poll(() => colour(view, 50, 50)).toBe(RED);
    expect(await inPage('document.title')).toBe('attack');
    expect(r.bridge).toBe(Array(6).fill('undefined').join());
    expect(r.others).toBe(',true,true');
    expect(r.origin).toBe('null');
    expect(r.storage).toBe('threw SecurityError');
    expect(r.guard).toBe('undefined,undefined,false,false');
    // a document the guard never saw would have all of that back
    const documents = await a!.app.evaluate(async ({ webContents }) => {
      const page = webContents.getAllWebContents().find((c) => c.getURL().startsWith('sb-html:'))!;
      return Promise.all(
        page.mainFrame.framesInSubtree.map((f) => f.executeJavaScript("typeof RTCPeerConnection === 'function' && document.body.childNodes.length > 0") as Promise<boolean>)
      );
    });
    expect(documents.length).toBeGreaterThan(2);
    expect(documents).not.toContain(true);
    expect(r.files).toEqual([]);
    expect(Object.entries(r).filter(([, v]) => String(v).startsWith('GOT'))).toEqual([]);
    expect(String(r['sync xhr'])).not.toContain('"a"');
    // it was told what it was refused, and by whom
    const notice = view.getByTestId('html-blocked');
    await expect(notice).toContainText('Remote content blocked:');
    await expect(notice).toContainText('cdn.example');
    await expect(notice).toContainText(`127.0.0.1:${port(web)}`);

    // nobody heard from it, by any road, and no name was looked up
    expect(heard).toEqual([]);
    const netlog = await a!.app.evaluate(async ({ session }) => session.fromPartition('sb-html-page').netLog.stopLogging()).then(() => fs.readFileSync(log, 'utf8'));
    fs.rmSync(log);
    expect(netlog.length).toBeGreaterThan(100);
    expect(netlog).not.toContain('secret-in-a-name');
    // nor did it do anything to the user, or to the app
    expect(await a!.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('what the user had');
    expect(await opened()).toEqual([]);
    expect(await a!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((b) => b.isVisible()).length)).toBe(1);
    expect(await w.evaluate(() => location.pathname)).toContain('index.html');

    // allowed, it still does not reach this computer
    await notice.getByRole('button', { name: 'Allow for this file' }).click();
    await expect(view.getByTestId('html-remote-on')).toBeVisible({ timeout: 45_000 });
    await expect.poll(() => inPage('window.__r.done'), { timeout: 15_000 }).toBe(true);
    const again = await inPage<Record<string, unknown>>('window.__r');
    expect(again.files).toEqual([]);
    expect(again.bridge).toBe(r.bridge);
    for (const local of ['own css read', 'own page read', '.env', 'file:']) expect(again[local]).toBe('no');
    expect(heard).toEqual([]);
  });

  test('an allowed page gets the web, until one of its files changes', async () => {
    const w = await boot({
      'page.html': `<!doctype html><link rel="stylesheet" href="own.css"><link rel="stylesheet" href="https://cdn.example/look.css">${box('')}`,
      'own.css': '#b{background:red}',
    });
    // no test asks the real web for anything: Node's own request is a stand-in
    await a!.app.evaluate(() => {
      const g = globalThis as unknown as { __asked: unknown[] };
      g.__asked = [];
      const { EventEmitter } = process.getBuiltinModule('events');
      const { Readable } = process.getBuiltinModule('stream');
      process.getBuiltinModule('https').request = ((url: URL, options: { method: string; headers: object }) => {
        g.__asked.push([url.href, options.method, Object.keys(options.headers)]);
        const answer = Object.assign(Readable.from(['#b{background:green !important}']), {
          statusCode: 200,
          headers: { 'content-type': 'text/css', 'set-cookie': 'a=1' },
        });
        const request = Object.assign(new EventEmitter(), { end: () => setImmediate(() => request.emit('response', answer)) });
        return request;
      }) as never;
    });
    const asked = (): Promise<unknown[]> => a!.app.evaluate(() => (globalThis as unknown as { __asked: unknown[] }).__asked);
    const view = await open(w, 'page.html');
    await shown(view);
    await expect.poll(() => colour(view, 50, 50)).toBe(RED);
    const notice = view.getByTestId('html-blocked');
    await expect(notice).toContainText('Remote content blocked: cdn.example.');
    await expect(notice).toContainText('An allowed page can also send');
    // all of it is readable in the narrowest window
    expect(await notice.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    expect(await asked()).toEqual([]);

    await notice.getByRole('button', { name: 'Allow for this file' }).click();
    await expect.poll(() => colour(view, 50, 50), { timeout: 15_000 }).toBe(GREEN);
    await expect(view.getByTestId('html-remote-on')).toBeVisible();
    expect(await asked()).toEqual([['https://cdn.example/look.css', 'GET', ['accept', 'accept-encoding', 'user-agent']]]);

    // not the page: a file beside it, which is as much what was allowed
    write('own.css', '#b{background:blue}');
    await expect.poll(() => colour(view, 50, 50), { timeout: 15_000 }).toBe(BLUE);
    await expect(notice).toContainText('A file this page uses has changed');
    expect(await asked()).toHaveLength(1);

    // allowed again, and forgotten by a look at the source
    await notice.getByRole('button', { name: 'Allow for this file' }).click();
    await expect.poll(() => colour(view, 50, 50), { timeout: 15_000 }).toBe(GREEN);
    await show(w, view, 'Source');
    await expect(lines(view)).toContainText('doctype', { timeout: 15_000 });
    await expect.poll(previews).toBe(0);
    await show(w, view, 'Preview');
    await expect.poll(() => colour(view, 50, 50), { timeout: 15_000 }).toBe(BLUE);
    expect(await asked()).toHaveLength(2);
  });

  test('Split shows the text and the page, and the page follows each save, not each key', async () => {
    const w = await boot(
      { 'page.html': `<!doctype html>\n${box('background:red')}\n<p>three</p>\n<p>four</p>\n` },
      { env: { SWITCHBOARD_EDIT_FILES: '1' } }
    );
    const view = await open(w, 'page.html');
    await shown(view);
    await show(w, view, 'Split');
    await expect(lines(view)).toContainText('background:red', { timeout: 15_000 });
    await shown(view);
    await expect.poll(() => colour(view, 50, 50)).toBe(RED);
    // both are there to be used, side by side or one over the other
    expect((await stage(view).boundingBox())!.width).toBeGreaterThan(150);

    await view.locator('.view-line', { hasText: 'three' }).click();
    await w.keyboard.press('End');
    await w.keyboard.type('<style>#b{background:blue !important}</style>');
    await expect(view.getByTestId('html-unsaved')).toBeVisible();
    expect(await colour(view, 50, 50)).toBe(RED);
    await w.keyboard.press('Control+s');
    await expect.poll(() => colour(view, 50, 50), { timeout: 15_000 }).toBe(BLUE);
    await expect(view.getByTestId('html-unsaved')).toHaveCount(0);

    // and what something else writes
    write('page.html', `<!doctype html>\n${box('background:green')}\n`);
    await expect.poll(() => colour(view, 50, 50), { timeout: 15_000 }).toBe(GREEN);

    // a line that is asked for is in the text
    await show(w, view, 'Preview');
    await expect(lines(view)).toHaveCount(0);
    await w.keyboard.press('Control+p');
    await w.keyboard.type('page.html:2');
    await expect(w.getByTestId('quick-open-row').first()).toBeVisible({ timeout: 15_000 });
    await w.keyboard.press('Enter');
    await expect(view.getByTestId('doc-position')).toHaveText('Ln 2, Col 1', { timeout: 15_000 });
  });

  test('clicks, keys and Ctrl+C work in the page; a link opens in the browser only when it is clicked', async () => {
    const w = await boot({
      'form.html': `<!doctype html><style>html,body{margin:0}*{font-size:16px}#i,a,button{position:absolute;left:0;width:200px;height:40px}
        #i{top:0}#go{top:50px}#mail{top:100px}#bad{top:150px}#script{top:200px}#page{top:250px}#file{top:300px}#s{position:absolute;left:0;top:350px;width:200px;height:40px}</style>
        <input id="i"><a id="go" href="https://example.com/there">go</a><a id="mail" href="mailto:a@example.com">mail</a>
        <a id="bad" href="ms-settings:">bad</a><button id="script" onclick="window.open('https://example.com/by-script'); window.open('https://example.com/second')">open</button>
        <a id="page" href="other.html">other</a><button id="file" onclick="f.click()">file</button><input id="f" type="file" hidden><select id="s"><option>first<option>second<option>third</select>
        <script>document.getElementById('go').click(); setTimeout(() => open('https://example.com/alone'), 50)</script>`,
      'other.html': 'other',
    });
    const view = await open(w, 'form.html');
    await shown(view);
    const click = (y: number): Promise<void> => stage(view).click({ position: { x: 60, y } });
    await click(20);
    await w.keyboard.type('H');
    // Playwright has no such key, and would put the letter in some other way
    await stage(view).dispatchEvent('keydown', { key: 'ä' });
    await w.keyboard.type('llo you');
    await expect.poll(() => inPage('i.value')).toBe('Hällo you');
    await w.keyboard.press('ArrowLeft');
    await w.keyboard.press('Backspace');
    await expect.poll(() => inPage('i.value')).toBe('Hällo yu');
    await a!.app.evaluate(({ clipboard }) => clipboard.writeText('before'));
    await w.keyboard.press('Control+a');
    await w.keyboard.press('Control+c');
    await expect.poll(() => a!.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Hällo yu');
    // a chord is the app's
    await w.keyboard.press('Control+p');
    await expect(w.getByTestId('quick-open')).toBeVisible();
    await w.keyboard.press('Escape');

    expect(await opened()).toEqual([]);
    await stage(view).hover({ position: { x: 60, y: 70 } });
    await expect(view.getByTestId('doc-status-link')).toHaveText('https://example.com/there');
    await click(70);
    await expect.poll(opened).toEqual(['https://example.com/there']);
    await click(120);
    await expect.poll(opened).toHaveLength(2);
    await click(170);
    await click(270);
    await click(220);
    await expect.poll(opened).toEqual(['https://example.com/there', 'mailto:a@example.com', 'https://example.com/by-script']);
    expect(await inPage('location.pathname')).toBe('/form.html');
    // a file box is a window in front of the app, so the page does not get one
    await a!.app.evaluate(({ webContents }) => {
      const page = webContents.getAllWebContents().find((c) => c.getURL().startsWith('sb-html:'))!;
      page.debugger.on('message', (_e, what) => void ((globalThis as unknown as { __stopped: string }).__stopped = what));
    });
    await click(320);
    await expect
      .poll(() => a!.app.evaluate(() => (globalThis as unknown as { __stopped: string }).__stopped))
      .toBe('Page.fileChooserOpened');
    // a dropdown is drawn in the page, so it is in the picture and not a window over the app
    await click(370);
    await expect.poll(() => inPage("s.matches(':open')")).toBe(true);
    await w.keyboard.press('ArrowDown');
    await w.keyboard.press('Enter');
    await expect.poll(() => inPage('s.value')).toBe('second');
    // Tab goes on to whatever is next in the app
    await stage(view).focus();
    await w.keyboard.press('Tab');
    await expect(stage(view)).not.toBeFocused();
  });

  test('a clash is compared and merged from the Preview, which is back with the merge in it', async () => {
    const text = '<!doctype html>\n<style>html,body{margin:0}</style>\n<style>#b{background:red}</style>\n<p>one</p>\n<p>two</p>\n<div id="b" style="position:absolute;top:0;width:100px;height:100px"></div>\n';
    const w = await boot({ 'page.html': text }, { env: { SWITCHBOARD_EDIT_FILES: '1' } });
    const view = await open(w, 'page.html');
    await shown(view);
    await view.getByRole('button', { name: 'Source', exact: true }).click();
    await view.locator('.view-line', { hasText: 'background:red' }).click();
    await w.keyboard.press('End');
    await w.keyboard.type('<style>#b{background:blue !important}</style>');
    await expect(lines(view)).toContainText('background:blue');
    await view.getByRole('button', { name: 'Preview', exact: true }).click();
    await shown(view);
    await expect.poll(() => colour(view, 50, 50), { timeout: 15_000 }).toBe(RED);
    await expect(view.getByTestId('html-unsaved')).toBeVisible();

    write('page.html', text.replace('height:100px', 'height:60px'));
    await view.getByTestId('doc-compare-open').click({ timeout: 15_000 });
    await expect(view.getByTestId('compare-row')).toHaveCount(2, { timeout: 15_000 });
    // the page goes with its view
    await expect(view.getByTestId('html-view')).toHaveCount(0);
    await expect.poll(previews).toBe(0);
    await expect(view.getByTestId('compare-counter')).toHaveText('1 of 2, 2 to choose');
    await view.getByTestId('compare-mine').click();
    await expect(view.getByTestId('compare-counter')).toHaveText('2 of 2, 1 to choose');
    await view.getByTestId('compare-theirs').click();
    await expect(view.getByTestId('compare-counter')).toHaveText(/0 to choose$/);
    await w.keyboard.press('Control+s');
    await expect(view.getByTestId('doc-compare')).toHaveCount(0);
    await shown(view);
    await expect.poll(() => colour(view, 50, 30), { timeout: 15_000 }).toBe(BLUE);
    expect(await inPage('b.offsetHeight')).toBe(60);
  });

  test('a page whose script goes elsewhere or stops while it loads is shown, and stays', async () => {
    const page = (script: string): string =>
      `<!doctype html>${box('background:red')}<a id="go" href="https://example.com/there"></a><script>b.onclick = () => { b.style.background = 'green' }; ${script}</script><p>more`;
    const w = await boot({ 'elsewhere.html': page('go.click()'), 'stops.html': page('stop()') });
    // the order a slow computer can have it in: the page is done before the file box is seen to
    await a!.app.evaluate(({ app }) => {
      app.on('web-contents-created', (_e, made) => {
        const send = made.debugger.sendCommand.bind(made.debugger);
        made.debugger.sendCommand = async (...args) => {
          const answer: unknown = await send(...args);
          await new Promise((r) => setTimeout(r, 500));
          return answer;
        };
      });
    });
    const views: Locator[] = [];
    for (const name of ['elsewhere.html', 'stops.html']) {
      const view = await open(w, name);
      await shown(view);
      // keeps the tab when the next one opens
      await w.locator('.dv-tab').filter({ hasText: name }).dblclick();
      await expect.poll(() => colour(view, 50, 50)).toBe(RED);
      views.push(view);
    }
    // past the moment a page that never got there is given up
    const at = Date.now();
    await expect.poll(() => Date.now() - at, { timeout: 20_000 }).toBeGreaterThan(11_000);
    expect(await previews()).toBe(2);
    await shown(views[1]);
    await stage(views[1]).click({ position: { x: 50, y: 50 } });
    await expect.poll(() => colour(views[1], 50, 50)).toBe(GREEN);
    await w.locator('.dv-tab').filter({ hasText: 'elsewhere.html' }).click();
    await shown(views[0]);
    await stage(views[0]).click({ position: { x: 50, y: 50 } });
    await expect.poll(() => colour(views[0], 50, 50)).toBe(GREEN);
    expect(await opened()).toEqual([]);
  });

  test('a page stuck in a loop is closed, and nothing else waits for it', async () => {
    const w = await boot({
      'loop.html': `<!doctype html>${box('background:red')}<script>setTimeout(() => { for (;;); }, 700)</script>`,
      'notes.txt': 'plain\n',
    });
    const view = await open(w, 'loop.html');
    await shown(view);
    await expect.poll(() => colour(view, 50, 50)).toBe(RED);
    await w.waitForTimeout(1000);
    // it is looping now. The app is not: open a file, come back, close the page
    const since = Date.now();
    const notes = await open(w, 'notes.txt');
    await expect(lines(notes)).toContainText('plain', { timeout: 15_000 });
    const tab = w.locator('.dv-tab').filter({ hasText: 'loop.html' });
    await tab.click();
    await expect(stage(view)).toBeVisible();
    await tab.click({ button: 'middle' });
    await expect(view).toHaveCount(0);
    await expect.poll(previews).toBe(0);
    expect(Date.now() - since).toBeLessThan(10_000);

    // left alone, it is found out
    const again = await open(w, 'loop.html');
    await expect(again.getByTestId('html-stopped')).toContainText('stopped answering', { timeout: 30_000 });
    await expect.poll(previews).toBe(0);
    write('loop.html', `<!doctype html>${box('background:green')}`);
    await again.getByTestId('html-stopped').getByRole('button', { name: 'Reload' }).click();
    await expect.poll(() => colour(again, 50, 50), { timeout: 15_000 }).toBe(GREEN);
  });

  test('a page works in a popped-out window, and quitting with one open just quits', async () => {
    skipPopoutOnLinux();
    const w = await boot({
      'page.html': `<!doctype html>${box('background:red')}<script>b.onclick = () => { b.style.background = 'green' }</script><div style="height:3000px">`,
    });
    const before = new Set(a!.app.windows());
    const docked = await open(w, 'page.html');
    await shown(docked);
    await stage(docked).hover();
    await w.mouse.wheel(0, 40);
    await expect.poll(() => inPage('scrollY')).toBe(40);
    await docked.getByTestId('doc-popout').click();
    const popouts = (): Page[] => a!.app.windows().filter((p) => !before.has(p) && p.url().includes('popout'));
    await expect.poll(() => popouts().length, { timeout: 15_000 }).toBe(1);
    const popout = popouts()[0];
    await popout.waitForLoadState('domcontentloaded');
    const view = panel(popout, 'page.html');
    await shown(view);
    await expect.poll(() => colour(view, 50, 30), { timeout: 15_000 }).toBe(RED);
    await stage(view).click({ position: { x: 50, y: 30 } });
    await expect.poll(() => colour(view, 50, 30)).toBe(GREEN);
    const size = (await stage(view).boundingBox())!;
    await expect.poll(() => inPage('innerHeight')).toBe(Math.round(size.height));

    const gone = a!.app.waitForEvent('close', { timeout: 30_000 });
    await a!.app.evaluate(({ app }) => app.quit()).catch(() => undefined);
    await gone;
  });
});

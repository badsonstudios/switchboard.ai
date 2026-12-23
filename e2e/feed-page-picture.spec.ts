// A picture of an HTML mock-up in the conversation (#1239), in the real app.
//
// The owner, offered a live frame: "I like the rule for now, so maybe we just
// do pictures of mockups." So a reply that names a local `.html` file gets a
// PICTURE of the page, which main draws in a window nobody sees.
//
// What only the real app can show is the half no unit test reaches: that the
// hidden window really draws, and that it is the box it claims to be. The page
// here is built to tell on it. Its colours are the evidence:
//
//   - the stylesheet NEXT TO the page paints a black box top-left: it loaded;
//   - a script would turn the whole page magenta: it did not run;
//   - a white picture from OUTSIDE the page's folder would sit top-right: it
//     was refused;
//   - and a local web server counts the requests the page makes to it, AND
//     the connections: none. Connections, because a page can ask the browser
//     to look a name up or open a connection early (`dns-prefetch`,
//     `preconnect`), and neither of those is a request anything gets to
//     cancel. The page tries both, and a `<meta refresh>` to the server too;
//   - and the network log says whether a NAME was looked up for the page
//     (#2126), which the server above cannot see. The log is the whole app's,
//     and a page that is stopped leaves nothing in it. So the test also asks
//     for a name itself, before and after, to see that the log hears one, and
//     has main say that the page's frames were there to try.
//
// Every colour is the same read as RGBA or BGRA, so the pixel check does not
// care which the platform hands back.
import { test, expect, Page } from '@playwright/test';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import { launchApp, LaunchedApp, tempProjectFolder } from './fixtures/app';

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const composer = (w: Page) => w.getByPlaceholder(/^Message .+…$/);

const WHITE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#ffffff"/></svg>';

test.describe('a picture of an HTML mock-up (#1239)', () => {
  let a: LaunchedApp;
  let server: http.Server | undefined;
  let outside: string | undefined;
  test.afterEach(async () => {
    await a?.cleanup();
    await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
    if (outside) fs.rmSync(outside, { recursive: true, force: true });
  });

  test('the page is drawn as a picture: its own stylesheet in, script, the web and other folders out', async () => {
    test.setTimeout(120_000);

    // a web server on this machine that counts what it is asked for
    const hits: string[] = [];
    let connections = 0;
    server = http.createServer((req, res) => {
      hits.push(req.url ?? '');
      res.writeHead(200, { 'content-type': 'text/css' });
      res.end('body { background: #ff00ff !important; }');
    });
    server.on('connection', () => (connections += 1));
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', () => done()));
    const port = (server.address() as { port: number }).port;

    outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-page-outside-'));
    fs.writeFileSync(path.join(outside, 'white.svg'), WHITE_SVG);

    const folder = tempProjectFolder();
    fs.writeFileSync(path.join(folder, 'mock.css'), '.box { position: fixed; left: 0; top: 0; width: 300px; height: 300px; background: #000000; }');
    fs.writeFileSync(
      path.join(folder, 'mock.html'),
      [
        '<!doctype html><html><head><title>mock</title>',
        '<link rel="stylesheet" href="mock.css">',
        `<link rel="stylesheet" href="http://127.0.0.1:${port}/remote.css">`,
        `<link rel="preconnect" href="http://127.0.0.1:${port}">`,
        `<link rel="dns-prefetch" href="http://127.0.0.1:${port}">`,
        `<link rel="prefetch" href="http://127.0.0.1:${port}/prefetch">`,
        // names nobody can own: is either looked up?
        '<link rel="dns-prefetch" href="//planted-by-link.invalid">',
        '<link rel="preconnect" href="https://planted-by-preconnect.invalid">',
        `<meta http-equiv="refresh" content="0;url=http://127.0.0.1:${port}/refresh">`,
        '</head><body style="margin:0;background:#00ff00">',
        '<div class="box"></div>',
        `<img src="${pathToFileURL(path.join(outside, 'white.svg')).href}" style="position:fixed;right:0;top:0;width:200px;height:200px">`,
        `<img src="http://127.0.0.1:${port}/pixel.png" style="position:fixed;right:0;bottom:0">`,
        `<iframe hidden srcdoc='<link rel="dns-prefetch" href="//planted-by-frame.invalid">'></iframe>`,
        // a sandboxed frame has a process of its own, which is not told what the window was
        `<iframe hidden sandbox srcdoc='<link rel="dns-prefetch" href="//planted-by-sandbox.invalid">'></iframe>`,
        `<iframe hidden srcdoc='<iframe sandbox srcdoc="<link rel=dns-prefetch href=//planted-by-nested.invalid>"></iframe>'></iframe>`,
        '<script>document.body.style.background = "#ff00ff";</script>',
        '</body></html>',
      ].join('\n')
    );

    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });

    const netlog = path.join(outside, 'net.json');
    await a.app.evaluate(async ({ app, session }, to) => {
      const g = globalThis as unknown as { framesLoaded: string[] };
      g.framesLoaded = [];
      app.on('web-contents-created', (_e, contents) =>
        contents.on('did-frame-finish-load', (_ev, isMainFrame) => {
          if (contents.getURL().endsWith('/mock.html')) g.framesLoaded.push(isMainFrame ? 'page' : 'frame');
        })
      );
      await session.fromPartition('sb-page-shot').netLog.startLogging(to);
    }, netlog);
    const lookUp = (name: string): Promise<void> =>
      a.app.evaluate(async ({ session }, n) => {
        await session.fromPartition('sb-page-shot').resolveHost(n).catch(() => undefined);
      }, name);
    await lookUp('control-before.invalid');

    await composer(w).click();
    await composer(w).fill('PAGE I wrote [the mock-up](mock.html) for you, after [a site](https://planted-by-pointing.invalid/)');
    await composer(w).press('Enter');
    const reply = w.locator('[data-feed-block="assistant"]').filter({ hasText: 'FAKE-REPLY: PAGE' });
    await expect(reply).toBeVisible({ timeout: 60_000 });

    // ── A PICTURE, UNDER THE WORDS, AT THE SIZE THAT WAS PROMISED ───────────
    const picture = reply.locator('img.feed-page-image');
    await expect(picture).toHaveCount(1, { timeout: 30_000 });
    await expect
      .poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), { timeout: 30_000 })
      .toBe(1280);
    expect(await picture.evaluate((img: HTMLImageElement) => img.naturalHeight)).toBe(800);
    // the app's own window: pointing at a link in a reply is not visiting it (#2126)
    await reply.locator('a', { hasText: 'a site' }).hover();
    const src = (await picture.getAttribute('src'))!;
    expect(src).toMatch(/^sb-doc-image:\/\/local\/\?path=/);
    await expect(picture).toHaveAttribute('alt', 'A picture of the page mock.html');
    // capped like every picture, and still the page's shape
    const box = (await picture.boundingBox())!;
    expect(Math.round(box.height)).toBeLessThanOrEqual(420);
    expect(Math.abs(box.width / box.height - 1280 / 800)).toBeLessThan(0.02);

    // ── IT OPENS THE REAL PAGE, AND SAYS WHAT IT IS ─────────────────────────
    const open = reply.locator('.feed-page-shot button.feed-image-open');
    await expect(open).toHaveAttribute('aria-label', 'Open mock.html in your browser');
    expect(await open.getAttribute('data-feed-open-path')).toMatch(/mock[.]html$/);
    await expect(open).toHaveAttribute('tabindex', '-1');
    await expect(reply.locator('.feed-page-note')).toContainText('Scripts did not run');
    // the reply's own link is still there, and still opens the page
    expect(await reply.locator('a', { hasText: 'the mock-up' }).getAttribute('data-feed-open-path')).toMatch(
      /mock[.]html$/
    );
    // NO FRAME: the rule the owner kept
    await expect(w.locator('iframe, webview')).toHaveCount(0);

    // ── WHAT IS IN THE PICTURE ──────────────────────────────────────────────
    // Asked of main for the same address the `<img>` used, and read as pixels.
    const pixels = await a.app.evaluate(async ({ net, nativeImage }, url) => {
      const res = await net.fetch(url);
      const image = nativeImage.createFromBuffer(Buffer.from(await res.arrayBuffer()));
      const { width } = image.getSize();
      const bitmap = image.toBitmap();
      const at = (x: number, y: number): number[] => {
        const i = (y * width + x) * 4;
        return [bitmap[i], bitmap[i + 1], bitmap[i + 2]];
      };
      return { status: res.status, type: res.headers.get('content-type'), box: at(150, 150), corner: at(1180, 100), page: at(640, 600) };
    }, src);
    expect(pixels.status).toBe(200);
    expect(pixels.type).toBe('image/png');
    // the stylesheet beside the page loaded: black
    expect(pixels.box).toEqual([0, 0, 0]);
    // the script did not run and the remote stylesheet did not load: green, not magenta
    expect(pixels.page).toEqual([0, 255, 0]);
    // the picture from another folder was refused: green, not white
    expect(pixels.corner).toEqual([0, 255, 0]);
    // and the web server on this machine was never asked for anything, nor
    // so much as connected to
    expect(hits).toEqual([]);
    expect(connections).toBe(0);

    // ── AND NO NAME WAS LOOKED UP FOR IT (#2126) ────────────────────────────
    // A name is enough to carry a secret out.
    await lookUp('control-after.invalid');
    await a.app.evaluate(({ session }) => session.fromPartition('sb-page-shot').netLog.stopLogging());
    const log = JSON.parse(fs.readFileSync(netlog, 'utf8')) as {
      constants: { logEventTypes: Record<string, number> };
      events: Array<{ type: number; params?: unknown }>;
    };
    const lookups = new Set(
      Object.entries(log.constants.logEventTypes)
        .filter(([name]) => name.startsWith('HOST_RESOLVER'))
        .map(([, type]) => type)
    );
    const lookedUp = log.events
      .filter((e) => lookups.has(e.type))
      .flatMap((e) => JSON.stringify(e.params ?? {}).match(/(planted-by|control)-[a-z]+/g) ?? []);
    // the page and its four frames were there, each with its link
    const loaded = await a.app.evaluate(() => (globalThis as unknown as { framesLoaded: string[] }).framesLoaded);
    expect(loaded.sort()).toEqual(['frame', 'frame', 'frame', 'frame', 'page']);
    // and of all the names, only the test's own were looked up
    expect([...new Set(lookedUp)]).toEqual(['control-before', 'control-after']);
  });

  // THE SHAPE THAT FAILED (#1278). Asked for "an HTML mock-up of a login
  // screen", the real `claude` (2026-10-18, haiku and sonnet alike) WRITES the
  // file and names it in code type, with no link. #1239 drew nothing for that,
  // and what was on screen was the Write step's box: the page's source. The
  // words below are haiku's reply, verbatim but for the path.
  test('a page the session WROTE and named in code type, with no link, is drawn under the reply (#1278)', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    const page = path.join(folder, 'login.html');
    const html =
      '<!doctype html><html><head><title>Login</title></head>' +
      '<body style="margin:0;background:#00ff00"><div style="width:300px;height:300px;background:#000000"></div></body></html>';
    // the fake runs no tools; the file is what the real Write would have left
    fs.writeFileSync(page, html);
    const prompt = 'Make me an HTML mock-up of a login screen.';
    const scriptFile = path.join(folder, 'fake-script.json');
    fs.writeFileSync(
      scriptFile,
      JSON.stringify({
        [prompt]: {
          tools: [
            {
              id: 'toolu_mockup_write',
              name: 'Write',
              input: { file_path: page, content: html },
              result: `File created successfully at: ${page}`,
            },
          ],
          then:
            "Done! I've created a modern login screen with email/password fields, a \"forgot password\" link, social login buttons, and a sign-up link. " +
            `The file is saved at \`${page}\` — open it in a browser to see the full design.`,
        },
      }),
      'utf8'
    );

    a = await launchApp({ seedFolder: folder, env: { ...DIRECT, SWITCHBOARD_FAKE_SCRIPT: scriptFile } });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    await composer(w).click();
    await composer(w).fill(prompt);
    await composer(w).press('Enter');
    const reply = w.locator('[data-feed-block="assistant"]').filter({ hasText: 'The file is saved at' });
    await expect(reply).toBeVisible({ timeout: 60_000 });

    // the Write step is still there, as it was
    await expect(w.locator('[data-feed-block="tool"]').filter({ hasText: 'login.html' }).first()).toBeVisible();

    // and the reply now has the PICTURE, drawn by main, at the promised size
    const picture = reply.locator('img.feed-page-image');
    await expect(picture).toHaveCount(1, { timeout: 30_000 });
    await expect
      .poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), { timeout: 30_000 })
      .toBe(1280);
    await expect(picture).toHaveAttribute('alt', 'A picture of the page login.html');
    const open = reply.locator('.feed-page-shot button.feed-image-open');
    expect(await open.getAttribute('data-feed-open-path')).toBe(page);
    await expect(reply.locator('.feed-page-note')).toContainText('Scripts did not run');
    // the sentence that named it is untouched
    await expect(reply.locator('code', { hasText: 'login.html' })).toHaveText(page);

    // what is IN it is the page: the black box on green
    const pixels = await a.app.evaluate(async ({ net, nativeImage }, url) => {
      const image = nativeImage.createFromBuffer(Buffer.from(await (await net.fetch(url)).arrayBuffer()));
      const { width } = image.getSize();
      const bitmap = image.toBitmap();
      const at = (x: number, y: number): number[] => {
        const i = (y * width + x) * 4;
        return [bitmap[i], bitmap[i + 1], bitmap[i + 2]];
      };
      return { box: at(150, 150), page: at(640, 600) };
    }, (await picture.getAttribute('src'))!);
    expect(pixels.box).toEqual([0, 0, 0]);
    expect(pixels.page).toEqual([0, 255, 0]);
  });
});

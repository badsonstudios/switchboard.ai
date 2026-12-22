// Issue 2090, second round. Run: electron spike/probes/2090/allow-probe.cjs <section>
//   net    a page that IS allowed remote content, with main doing the fetching
//          and the page's own session still offline
//   clip   can a click still reach the clipboard past a listener that was there first?
//   size   what makes the picture exactly the size asked for?
//   nav    reload, meta refresh, history and same-page links
const { app, BrowserWindow, session, protocol, clipboard } = require('electron');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const SECTION = process.argv[process.argv.length - 1];
const out = {};
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'sb-2090-')));
protocol.registerSchemesAsPrivileged([{ scheme: 'probe-page', privileges: { standard: true } }]);
setTimeout(() => { console.log('RESULT cut ' + JSON.stringify(out, null, 1)); app.exit(2); }, 25000);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (p, ms) => Promise.race([p.catch((e) => 'failed ' + e.message), wait(ms).then(() => 'no answer')]);
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const ses = session.fromPartition('probe-box');
  let html = '';
  let csp = "sandbox allow-scripts allow-forms allow-popups; default-src 'none'; script-src probe-page: 'unsafe-inline'; style-src 'unsafe-inline'";
  let served = 0;
  ses.protocol.handle('probe-page', () => { served += 1; return new Response(html, { headers: { 'content-type': 'text/html', 'content-security-policy': csp } }); });
  ses.enableNetworkEmulation({ offline: true });
  await ses.setProxy({ proxyRules: 'http://127.0.0.1:1', proxyBypassRules: '<-loopback>' });
  const open = (extra = {}, prefs = {}) => new BrowserWindow({
    show: false, width: 1000, height: 700, useContentSize: true, frame: false, skipTaskbar: true, focusable: false, ...extra,
    webPreferences: { session: ses, offscreen: true, sandbox: true, contextIsolation: true, disableDialogs: true, ...prefs },
  });

  if (SECTION === 'net') {
    const hits = [];
    const srv = http.createServer((q, r) => {
      hits.push(`${q.method} ${q.url} origin=${q.headers.origin} referer=${q.headers.referer} cookie=${q.headers.cookie}`);
      if (q.url === '/hop') { r.writeHead(302, { location: '/landed.js' }); return r.end(); }
      const cors = q.url.includes('cors') ? { 'access-control-allow-origin': '*' } : {};
      r.writeHead(200, { 'content-type': q.url.endsWith('.js') ? 'text/javascript' : 'text/plain', 'set-cookie': 'a=b', ...cors });
      r.end(q.url.endsWith('.js') ? `window.__got=(window.__got||[]).concat(${JSON.stringify(q.url)})` : 'body');
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const h = `http://127.0.0.1:${srv.address().port}`;
    const far = session.fromPartition('probe-far');
    const hops = [];
    far.webRequest.onBeforeRequest((d, cb) => { hops.push(d.url.replace(h, '')); cb({}); });
    const asked = [];
    ses.webRequest.onBeforeRequest((d, cb) => { if (/^https?:/.test(d.url)) asked.push(`${d.method} ${d.resourceType} wc=${typeof d.webContentsId}`); cb({}); });
    ses.protocol.handle('http', async (req) => {
      const r = await far.fetch(req.url, { credentials: 'omit', bypassCustomProtocolHandlers: true });
      return new Response(r.body, { status: r.status, headers: r.headers });
    });
    csp = `sandbox allow-scripts; default-src 'none'; script-src probe-page: http: 'unsafe-inline'; connect-src http:`;
    html = `<!doctype html><script src="${h}/a.js"></script><script src="${h}/hop"></script><script>
      window.__r = {};
      const g = (n, u, o) => fetch(u, o).then((r) => r.text()).then((t) => { __r[n] = t; }, (e) => { __r[n] = String(e); });
      g('plain', '${h}/x'); g('cors', '${h}/cors'); g('post', '${h}/cors-post', { method: 'POST', body: 'secret' });
      g('header', '${h}/cors-h', { headers: { 'x-a': 'b' } });</script>`;
    const win = open();
    await win.loadURL('probe-page://preview/');
    await wait(1500);
    out.net = { page: await within(win.webContents.executeJavaScript('({r: window.__r, got: window.__got})'), 2000), hits, hops, asked };
  }

  if (SECTION === 'clip') {
    const holds = clipboard.availableFormats();
    if (!holds.every((f) => f === 'text/plain')) out.clip = 'skipped, the clipboard holds ' + holds.join(', ');
    else {
      const before = clipboard.readText();
      clipboard.writeText('the user had this');
      html = `<!doctype html><body style="margin:0"><input id=i value="planted"><button style="position:fixed;inset:60px 0 0 0" onclick="go()">x</button><script>
        window.addEventListener('copy', (e) => { window.__heard = 1; e.clipboardData.setData('text/plain', 'planted by the event'); e.preventDefault(); }, true);
        function go() { i.select(); window.__c = document.execCommand('copy');
          const f = document.createElement('iframe'); document.body.append(f);
          try { const d = f.contentDocument; const n = d.createElement('input'); n.value = 'planted by a frame'; d.body.append(n); n.select(); window.__f = d.execCommand('copy'); } catch (e) { window.__f = e.name; }
          window.__n = typeof navigator.clipboard; }</script>`;
      csp += "; frame-src 'none'";
      const win = open({}, { preload: path.join(__dirname, 'preload-probe.cjs'), nodeIntegrationInSubFrames: true });
      await win.loadURL('probe-page://preview/');
      await wait(300);
      for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: 400, y: 300, button: 'left', clickCount: 1 });
      await wait(500);
      out.clip = { page: await win.webContents.executeJavaScript('({c: window.__c, f: window.__f, heard: window.__heard, n: window.__n, sb: typeof window.switchboard})'), system: clipboard.readText() };
      clipboard.writeText(before);
    }
  }

  if (SECTION === 'size') {
    html = '<!doctype html><body>x';
    const { screen } = require('electron');
    out.scale = screen.getPrimaryDisplay().scaleFactor;
    for (const [name, extra, after] of [
      ['asIs', {}], ['noThickFrame', { thickFrame: false }], ['notResizable', { resizable: false }], ['framed', { frame: true }],
      ['setContentSize', {}, (w) => w.setContentSize(1000, 700)], ['fromScratch', { width: 501, height: 333 }], ['noThick501', { width: 501, height: 333, thickFrame: false }],
    ]) {
      const win = open(extra, { offscreen: { deviceScaleFactor: 1.5 } });
      let size;
      win.webContents.on('paint', (_e, _d, image) => { size = image.getSize(); });
      await win.loadURL('probe-page://preview/');
      after?.(win);
      await wait(500);
      out[name] = { size, inner: await win.webContents.executeJavaScript('innerWidth + "x" + innerHeight + " @" + devicePixelRatio') };
      win.destroy();
    }
  }

  if (SECTION === 'nav') {
    html = `<!doctype html><meta http-equiv="refresh" content="1"><a id=a href="#there">x</a><div style="height:3000px"></div><p id=there>there</p><script>
      a.click(); window.__y = 0; setTimeout(() => { window.__y = scrollY; }, 200);
      onbeforeunload = (e) => { e.preventDefault(); return 'stay'; };
      setTimeout(() => location.reload(), 1600); setTimeout(() => { location.href = 'other.html'; }, 2000); setTimeout(() => { location.href = 'javascript:window.__js=1'; }, 2300);
      setTimeout(() => { location.href = 'data:text/html,x'; }, 2500); setTimeout(() => { location.href = 'blob:null/x'; }, 2700); setTimeout(() => { location.href = 'about:blank'; }, 2900);</script>`;
    const win = open();
    const navs = [];
    const started = [];
    win.webContents.on('will-navigate', (e) => { navs.push(e.url); e.preventDefault(); });
    win.webContents.on('did-start-navigation', (d) => started.push(`${d.url} same=${d.isSameDocument}`));
    await win.loadURL('probe-page://preview/');
    await wait(3400);
    out.nav = { navs, started, served, url: win.webContents.getURL(), state: await within(win.webContents.executeJavaScript('({y: window.__y, js: window.__js})'), 2000) };
  }
  console.log('RESULT ' + JSON.stringify(out, null, 1));
  app.exit(0);
}).catch((e) => { console.log('RESULT failed ' + e.stack); app.exit(1); });

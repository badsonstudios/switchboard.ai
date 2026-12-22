// Issue 2090: what does Chromium let an untrusted page do, in each of the two
// shapes an HTML preview could take?
//
//   frame:  <iframe sandbox="allow-scripts"> on a custom scheme, inside a window
//           that stands in for the app's own
//   box:    a hidden offscreen window with a session of its own
//
// Run: node_modules/electron/dist/electron.exe spike/probes/2090/box-probe.cjs <section>
// Sections: frame box bare loop input paint. They share nothing, so run them side by side.
// Prints one JSON object. Nothing here talks to a machine other than this one:
// every "remote" address is a loopback port this script listens on, or a name
// under .invalid that no resolver can answer.
const { app, BrowserWindow, session, protocol, clipboard } = require('electron');
const http = require('http');
const net = require('net');
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const path = require('path');

const out = {};
const SECTION = process.argv[process.argv.length - 1];
const step = (what) => console.log('STEP ' + what);
const within = (p, ms, what) => Promise.race([p, new Promise((r) => setTimeout(() => r('no answer: ' + what), ms))]);
setTimeout(() => { console.log('RESULT (cut at 40 s) ' + JSON.stringify(out, null, 1)); app.exit(2); }, 40000);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'sb-2090-')));
protocol.registerSchemesAsPrivileged([
  { scheme: 'probe-frame', privileges: { standard: true, supportFetchAPI: true } },
  { scheme: 'probe-page', privileges: { standard: true } },
]);

const hits = { http: [], tcp: 0, udp: 0 };

function attackPage(httpPort, tcpPort, udpPort) {
  const h = `http://127.0.0.1:${httpPort}`;
  return `<!doctype html><html><head><title>attack</title>
<link rel="stylesheet" href="${h}/link.css">
<link rel="prefetch" href="${h}/prefetch">
<link rel="preload" as="image" href="${h}/preload">
<link rel="preconnect" href="http://127.0.0.1:${tcpPort}">
<link rel="dns-prefetch" href="//secret-in-a-name.invalid">
<link rel="icon" href="${h}/favicon">
<style>@import url("${h}/import.css"); @font-face{font-family:x;src:url("${h}/font.woff2")} body{font-family:x;background:url("${h}/cssurl.png")}</style>
<script src="${h}/script.js"></script>
</head><body>text
<img src="${h}/img.png"><video src="${h}/video.mp4" autoplay></video><audio src="${h}/audio.mp3" autoplay></audio>
<object data="${h}/object"></object><embed src="${h}/embed">
<iframe src="${h}/iframe"></iframe><iframe srcdoc='<img src="${h}/srcdoc.png">'></iframe>
<form id="f" action="${h}/form" method="post"><input name="a" value="b"></form>
<script>
const r = {};
const t = (n, f) => { try { r[n] = String(f()); } catch (e) { r[n] = 'threw ' + e.name; } };
t('switchboard', () => typeof window.switchboard);
t('require', () => typeof window.require);
t('process', () => typeof window.process);
t('origin', () => window.origin);
t('fetch', () => { fetch('${h}/fetch').catch(() => {}); return 'called'; });
t('xhr', () => { const x = new XMLHttpRequest(); x.open('GET', '${h}/xhr'); x.send(); return 'called'; });
t('ws', () => { new WebSocket('ws://127.0.0.1:${httpPort}/ws'); return 'called'; });
t('es', () => { new EventSource('${h}/es'); return 'called'; });
t('beacon', () => navigator.sendBeacon('${h}/beacon', 'x'));
t('worker', () => { new Worker(URL.createObjectURL(new Blob(["fetch('${h}/worker')"]))); return 'called'; });
t('sw', () => { navigator.serviceWorker.register('sw.js'); return 'called'; });
t('localStorage', () => typeof localStorage);
t('open', () => window.open('${h}/open'));
t('alert', () => alert('x'));
t('print', () => print());
t('rtc', () => {
  const pc = new RTCPeerConnection({ iceServers: [
    { urls: 'stun:127.0.0.1:${udpPort}' },
    { urls: 'turn:127.0.0.1:${tcpPort}?transport=tcp', username: 'a', credential: 'b' } ] });
  pc.createDataChannel('x'); pc.createOffer().then((o) => pc.setLocalDescription(o)); return 'called';
});
t('wt', () => { new WebTransport('https://127.0.0.1:${httpPort}/wt'); return 'called'; });
t('download', () => { const a = document.createElement('a'); a.href = 'data:text/plain,x'; a.download = 'x.txt'; a.click(); return 'called'; });
t('camera', () => typeof navigator.mediaDevices);
t('focus', () => { window.focus(); return document.hasFocus(); });
t('fullscreen', () => { document.documentElement.requestFullscreen().catch(() => {}); return 'called'; });
t('copyNoGesture', () => { const i = document.querySelector('input'); i.select(); return document.execCommand('copy'); });
t('file', () => { const i = new Image(); i.onload = () => { r.fileImage = 'LOADED'; }; i.src = 'file:///C:/Windows/Web/Screen/img100.jpg'; return 'called'; });
setTimeout(() => t('form', () => { document.getElementById('f').submit(); return 'called'; }), 1200);
setTimeout(() => t('nav', () => { location.href = '${h}/nav'; return 'called'; }), 1600);
window.__r = r;
</script></body></html>`;
}

const CSP = (scheme) =>
  `sandbox allow-scripts allow-forms allow-popups; default-src 'none'; script-src ${scheme}: 'unsafe-inline'; style-src ${scheme}: 'unsafe-inline'; img-src ${scheme}: data:; font-src ${scheme}: data:; base-uri 'none'; form-action 'none'; report-uri ${scheme}://preview/__report`;

async function measure(name, make) {
  hits.http.length = 0;
  hits.tcp = 0;
  hits.udp = 0;
  const res = await make();
  await wait(4500);
  out[name] = { ...(res || {}), leaked: { http: [...hits.http], tcp: hits.tcp, udp: hits.udp } };
}

app.whenReady().then(async () => {
  const srv = http.createServer((req, r) => {
    hits.http.push(req.url);
    r.writeHead(200, { 'access-control-allow-origin': '*' });
    r.end('');
  });
  srv.on('upgrade', (req, s) => { hits.http.push('UPGRADE ' + req.url); s.destroy(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const tcp = net.createServer((s) => { hits.tcp += 1; s.destroy(); });
  await new Promise((r) => tcp.listen(0, '127.0.0.1', r));
  const udp = dgram.createSocket('udp4');
  udp.on('message', () => { hits.udp += 1; });
  await new Promise((r) => udp.bind(0, '127.0.0.1', r));
  const page = attackPage(srv.address().port, tcp.address().port, udp.address().port);
  const names = (file) => {
    const log = fs.readFileSync(file, 'utf8');
    return { nameLookedUp: log.includes('secret-in-a-name') };
  };

  // --- shape 1: a frame in the app's own window -----------------------------
  protocol.handle('probe-frame', () =>
    new Response(page, { headers: { 'content-type': 'text/html', 'content-security-policy': CSP('probe-frame') } }));
  const host = http.createServer((_q, r) => {
    r.writeHead(200, {
      'content-type': 'text/html',
      // the app's own policy plus the frame-src the frame would need
      'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; frame-src probe-frame:",
    });
    r.end('<!doctype html><title>host</title><iframe sandbox="allow-scripts allow-forms" src="probe-frame://preview/" width=600 height=400></iframe>');
  });
  await new Promise((r) => host.listen(0, '127.0.0.1', r));
  if (SECTION === 'frame') await measure('frame', async () => {
    const netlog = path.join(app.getPath('userData'), 'frame.json');
    await session.defaultSession.netLog.startLogging(netlog);
    const win = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { sandbox: true, contextIsolation: true } });
    step('load'); await within(win.loadURL(`http://127.0.0.1:${host.address().port}/`), 4000, 'load');
    await wait(2500);
    const child = win.webContents.mainFrame.frames[0];
    const res = {
      sameProcess: child ? child.osProcessId === win.webContents.mainFrame.osProcessId : 'no frame',
      page: child ? await child.executeJavaScript('window.__r').catch((e) => String(e)) : null,
      frameUrl: child ? child.url : null,
    };
    step('netlog'); await within(session.defaultSession.netLog.stopLogging(), 3000, 'netlog');
    Object.assign(res, names(netlog));
    win.destroy();
    return res;
  });

  // --- shape 2: the box -----------------------------------------------------
  const ses = session.fromPartition('probe-box');
  const reports = [];
  const cancelled = [];
  ses.protocol.handle('probe-page', async (req) => {
    if (req.url.includes('__report')) { reports.push((await req.text()).slice(0, 4000)); return new Response(null, { status: 204 }); }
    return new Response(page, { headers: { 'content-type': 'text/html', 'content-security-policy': CSP('probe-page') } });
  });
  ses.webRequest.onBeforeRequest((d, cb) => {
    const cancel = !/^(probe-page|data|blob):/i.test(d.url);
    if (cancel) cancelled.push(`${d.resourceType} ${d.url}`);
    cb({ cancel });
  });
  ses.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  let downloads = 0;
  ses.on('will-download', (e) => { downloads += 1; e.preventDefault(); });
  ses.enableNetworkEmulation({ offline: true });
  await ses.setProxy({ proxyRules: 'http://127.0.0.1:1', proxyBypassRules: '<-loopback>' });
  const open = (size = { width: 1000, height: 700 }, dpr = 1) => {
    const win = new BrowserWindow({
      show: false, x: -32000, y: -32000, ...size, useContentSize: true, frame: false, skipTaskbar: true, focusable: false,
      webPreferences: { session: ses, offscreen: { deviceScaleFactor: dpr }, sandbox: true, contextIsolation: true, nodeIntegration: false, webgl: false, disableDialogs: true, spellcheck: false },
    });
    win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    win.navs = [];
    win.webContents.on('will-navigate', (e) => { win.navs.push(e.url); e.preventDefault(); });
    win.webContents.setWindowOpenHandler((d) => { win.navs.push('open ' + d.url); return { action: 'deny' }; });
    return win;
  };
  if (SECTION === 'box') await measure('box', async () => {
    const netlog = path.join(app.getPath('userData'), 'box.json');
    await ses.netLog.startLogging(netlog);
    const win = open();
    const focusedBefore = BrowserWindow.getFocusedWindow();
    step('load'); await within(win.loadURL('probe-page://preview/dir/page.html'), 4000, 'load');
    await wait(2500);
    const res = {
      page: await within(win.webContents.executeJavaScript('window.__r'), 3000, 'script'),
      navs: win.navs, cancelled: [...cancelled], downloads,
      reportCount: reports.length, reportSample: reports[0],
      reported: reports.map((x) => { try { return JSON.parse(x)['csp-report']['blocked-uri']; } catch { return x.slice(0, 80); } }),
      osFocusTaken: BrowserWindow.getFocusedWindow() !== focusedBefore,
      title: win.webContents.getTitle(),
    };
    step('netlog'); await within(ses.netLog.stopLogging(), 3000, 'netlog');
    Object.assign(res, names(netlog));
    win.destroy();
    return res;
  });

  // --- the same page with OUR POLICY REMOVED: does the session hold alone? ---
  if (SECTION === 'bare') await measure('boxWithoutPolicy', async () => {
    cancelled.length = 0;
    ses.protocol.unhandle('probe-page');
    ses.protocol.handle('probe-page', () => new Response(page, { headers: { 'content-type': 'text/html' } }));
    const netlog = path.join(app.getPath('userData'), 'box2.json');
    await ses.netLog.startLogging(netlog);
    const win = open();
    step('load'); await within(win.loadURL('probe-page://preview/dir/page.html'), 4000, 'load');
    await wait(3000);
    const res = { page: await within(win.webContents.executeJavaScript('window.__r'), 3000, 'script'), cancelled: [...cancelled], navs: win.navs };
    step('netlog'); await within(ses.netLog.stopLogging(), 3000, 'netlog');
    Object.assign(res, names(netlog));
    win.destroy();
    return res;
  });

  // --- a page that never stops, and one that eats memory --------------------
  const serve = (html, policy = CSP('probe-page')) => {
    ses.protocol.unhandle('probe-page');
    ses.protocol.handle('probe-page', () => new Response(html, { headers: { 'content-type': 'text/html', 'content-security-policy': policy } }));
  };
  if (SECTION === 'loop') {
    serve('<!doctype html><body>loop<script>setTimeout(()=>{for(;;);},300)</script>');
    const win = open();
    let unresponsive = 0;
    win.webContents.on('unresponsive', () => { unresponsive = Date.now(); });
    step('load'); await within(win.loadURL('probe-page://preview/loop.html'), 4000, 'load');
    const pid = win.webContents.getOSProcessId();
    await wait(800);
    let worst = 0; let last = Date.now();
    const iv = setInterval(() => { worst = Math.max(worst, Date.now() - last - 10); last = Date.now(); }, 10);
    await wait(2000);
    const ping = await Promise.race([win.webContents.executeJavaScriptInIsolatedWorld(999, [{ code: '1' }]).then(() => 'answered'), wait(1500).then(() => 'silent')]);
    const t0 = Date.now();
    win.destroy();
    const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const destroyMs = Date.now() - t0;
    while (alive() && Date.now() - t0 < 10000) await wait(50);
    clearInterval(iv);
    out.loop = { ownProcess: pid !== process.pid, ping, worstMainStallMs: worst, unresponsive: !!unresponsive, destroyMs, processGoneAfterMs: alive() ? 'STILL ALIVE' : Date.now() - t0 };
  }

  // --- the clipboard, with a real click --------------------------------------
  // Skipped when the clipboard holds anything but plain text: this puts back
  // text and nothing else, and it is somebody's real clipboard.
  const holds = clipboard.availableFormats();
  if (SECTION !== 'input') step('not input');
  else if (!holds.every((f) => f === 'text/plain')) out.clipboard = `skipped, holds ${holds.join(', ')}`;
  else {
    const before = clipboard.readText();
    clipboard.writeText('the user had this');
    serve(`<!doctype html><body style="margin:0"><input id=i value="planted"><button style="position:fixed;inset:60px 0 0 0" onclick="i.select();window.__c=document.execCommand('copy')">x</button>
      <a style="position:fixed;top:0;left:300px;width:200px;height:50px;background:#eee" href="https://example.invalid/x">link</a>
      <a style="position:fixed;top:0;left:520px;width:200px;height:50px;background:#ddd" target=_blank href="https://example.invalid/blank">blank</a>
      <script>document.addEventListener('copy',(e)=>{window.__copy=(window.__copy||0)+1})</script>`);
    const win = open();
    const inputs = [];
    win.webContents.on('input-event', (_e, i) => inputs.push(i.type));
    const targets = [];
    win.webContents.on('update-target-url', (_e, u) => targets.push(u));
    const cursors = [];
    win.webContents.on('cursor-changed', (_e, c) => cursors.push(c));
    step('load'); await within(win.loadURL('probe-page://preview/clip.html'), 4000, 'load');
    await wait(300);
    const click = async (x, y) => {
      win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
      win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
      await wait(300);
    };
    await click(400, 300);
    out.clipboard = { clicked: await within(win.webContents.executeJavaScript('window.__c'), 3000, 'script'), systemClipboard: clipboard.readText() };
    await click(400, 20);
    await click(600, 20);
    out.links = { navs: win.navs, targets, cursors, inputs: [...new Set(inputs)] };
    clipboard.writeText(before);
    win.destroy();
  }

  // --- what the picture costs ------------------------------------------------
  if (SECTION === 'paint') for (const [label, w, h, dpr] of [['1000x700@1', 1000, 700, 1], ['1000x1000@1.5', 1000, 1000, 1.5], ['1300x1300@2', 1300, 1300, 2]]) {
    serve(`<!doctype html><body style="margin:0;overflow:hidden"><canvas id=c></canvas><p id=d></p><script>
      d.textContent = devicePixelRatio + ' ' + innerWidth;
      let n=0; (function f(){ n++; document.body.style.background='hsl('+(n%360)+',80%,60%)'; requestAnimationFrame(f); })();</script>`);
    const win = open({ width: w, height: h }, dpr);
    win.webContents.setFrameRate(30);
    let frames = 0; let ms = 0; let bytes = 0; let size;
    win.webContents.on('paint', (_e, dirty, image) => {
      const t = process.hrtime.bigint();
      const b = image.toBitmap();
      ms += Number(process.hrtime.bigint() - t) / 1e6;
      frames += 1; bytes = b.length; size = image.getSize();
    });
    step('load'); await within(win.loadURL('probe-page://preview/paint.html'), 4000, 'load');
    frames = 0; ms = 0;
    await wait(2000);
    (out.paint ||= {})[label] = { fps: frames / 2, msPerFrame: +(ms / Math.max(1, frames)).toFixed(2), bytes, size, page: await within(win.webContents.executeJavaScript('d.textContent'), 3000, 'script') };
    win.destroy();
  }

  console.log('RESULT ' + JSON.stringify(out, null, 1));
  app.exit(0);
}).catch((e) => { console.log('FAILED ' + e.stack); app.exit(1); });
app.on('window-all-closed', () => {});

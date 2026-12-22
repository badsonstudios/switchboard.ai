// Issue 2090, third round. Run: electron spike/probes/2090/input-probe.cjs <section>
//   keys    typing, scrolling and clicking into a window that never has the focus
//   files   which request a stylesheet, a module, a font and a picture make, and
//           whether main can tell a readable (cors) one from a plain one
//   cors    files, with the scheme CORS-enabled and nothing allowed by header
//   allow   files, CORS-enabled, `access-control-allow-origin` on fonts and scripts only
//   caret   does focus emulation draw a caret, and leave the OS focus alone?
const { app, BrowserWindow, session, protocol } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const SECTION = process.argv[process.argv.length - 1];
const out = {};
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'sb-2090-')));
protocol.registerSchemesAsPrivileged([{ scheme: 'probe-page', privileges: { standard: true, corsEnabled: SECTION === 'cors' || SECTION === 'allow' } }]);
setTimeout(() => { console.log('RESULT cut ' + JSON.stringify(out, null, 1)); app.exit(2); }, 25000);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const ses = session.fromPartition('probe-box');
  const files = {};
  const seen = [];
  const policy = "sandbox allow-scripts allow-forms allow-popups; default-src 'none'; script-src probe-page: 'unsafe-inline' 'unsafe-eval'; style-src probe-page: 'unsafe-inline'; img-src probe-page: data:; font-src probe-page:; report-uri probe-page://x/__report";
  ses.protocol.handle('probe-page', (req) => {
    const p = new URL(req.url).pathname;
    seen.push(`${p} ${JSON.stringify(Object.fromEntries(req.headers))}`);
    const f = files[p];
    if (!f) return new Response(null, { status: 404 });
    return new Response(f[1], { headers: { 'content-type': f[0], 'content-security-policy': policy, ...(SECTION === 'allow' && /script|font/.test(f[0]) ? { 'access-control-allow-origin': '*' } : {}) } });
  });
  const kinds = [];
  ses.webRequest.onBeforeRequest((d, cb) => { kinds.push(`${d.resourceType} ${d.url}`); cb({}); });
  const win = new BrowserWindow({
    show: false, width: 600, height: 400, useContentSize: true, frame: false, thickFrame: false, focusable: false, skipTaskbar: true,
    webPreferences: { session: ses, offscreen: { deviceScaleFactor: 1.5 }, sandbox: true, contextIsolation: true },
  });
  const wc = win.webContents;
  const dirties = [];
  let shot;
  wc.on('paint', (_e, d, image) => { dirties.push(d); shot = image; });

  if (SECTION === 'keys') {
    files['/'] = ['text/html', `<!doctype html><body style="margin:0;height:3000px"><input id=i style="position:absolute;left:300px;top:200px;width:200px;height:40px"><script>
      window.ev=[]; for (const t of ['mousedown','click','keydown','keypress','input','focus','wheel']) document.addEventListener(t,(e)=>ev.push(t+(e.key?':'+e.key:'')+(e.clientX!==undefined?'@'+e.clientX+','+e.clientY:'')),true)</script>`];
    await wc.loadURL('probe-page://x/');
    await wait(400);
    const osFocus = () => BrowserWindow.getFocusedWindow()?.id ?? null;
    const before = osFocus();
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: 350, y: 220, button: 'left', clickCount: 1 });
    await wait(200);
    dirties.length = 0;
    for (const c of ['a', 'B', '?', 'é']) { wc.sendInputEvent({ type: 'keyDown', keyCode: c }); wc.sendInputEvent({ type: 'char', keyCode: c }); wc.sendInputEvent({ type: 'keyUp', keyCode: c }); }
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' });
    await wait(300);
    out.typed = await wc.executeJavaScript('({v: i.value, ev, focus: document.hasFocus(), active: document.activeElement.id})');
    out.dirtyWhileTyping = dirties.slice(0, 3);
    wc.sendInputEvent({ type: 'mouseWheel', x: 50, y: 50, deltaX: 0, deltaY: -120, canScroll: true });
    await wait(500);
    out.scrolled = await wc.executeJavaScript('scrollY');
    wc.focus();
    await wait(200);
    out.afterFocusCall = { page: await wc.executeJavaScript('document.hasFocus()'), osBefore: before, osAfter: osFocus() };
    out.size = shot.getSize();
  }

  if (SECTION === 'caret') {
    files['/'] = ['text/html', '<!doctype html><body style="margin:0"><input id=i autofocus>'];
    await wc.loadURL('probe-page://x/');
    await wait(300);
    const before = BrowserWindow.getFocusedWindow();
    wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: 30, y: 10, button: 'left', clickCount: 1 });
    await wait(200);
    dirties.length = 0;
    await wait(2200);
    out.caret = { page: await wc.executeJavaScript('document.hasFocus()'), blinkPaints: dirties.length, dirty: dirties[0], osChanged: BrowserWindow.getFocusedWindow() !== before };
  }

  if (['files', 'cors', 'allow'].includes(SECTION)) {
    files['/f.woff2'] = ['font/ttf', fs.readFileSync(process.env.PROBE_FONT || 'C:/Windows/Fonts/arial.ttf')];
    files['/'] = ['text/html', `<!doctype html><link rel=stylesheet href="plain.css"><link rel=stylesheet crossorigin href="cors.css"><style>@font-face{font-family:q;src:url(f.woff2)} body{font-family:q}</style>
      <img src="a.svg"><img crossorigin src="b.svg"><script src="c.js"></script><script crossorigin src="cc.js"></script><script type=module src="m.mjs"></script><script type=module>import './n.mjs'; import('./o.mjs');</script><body>text<script>
      setTimeout(()=>{ window.r={}; for (const s of document.styleSheets) { try { r[s.href]=s.cssRules.length } catch(e) { r[s.href]=e.name } }
        for (const i of document.images) { const c=document.createElement('canvas'); c.width=c.height=4; const x=c.getContext('2d'); x.drawImage(i,0,0,4,4); try { r[i.src]=x.getImageData(0,0,1,1).data.join() } catch(e) { r[i.src]=e.name } } },700)</script>`];
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="red"/></svg>';
    for (const n of ['a', 'b']) files[`/${n}.svg`] = ['image/svg+xml', svg];
    for (const n of ['plain', 'cors']) files[`/${n}.css`] = ['text/css', 'p{color:red}'];
    for (const n of ['c.js', 'cc.js', 'm.mjs', 'n.mjs', 'o.mjs']) files[`/${n}`] = ['text/javascript', `(window.ran||=[]).push(${JSON.stringify(n)})`];
    await wc.loadURL('probe-page://x/');
    await wait(1200);
    out.files = { page: await wc.executeJavaScript('({r: window.r, ran: window.ran, fonts: [...document.fonts].map((f) => f.status)})'), seen, kinds };
  }
  console.log('RESULT ' + JSON.stringify(out, null, 1));
  app.exit(0);
}).catch((e) => { console.log('RESULT failed ' + e.stack); app.exit(1); });

// Issue 2126: does a page the app shows but did not write get a NAME looked up?
// Drives the app's own code, bundled here from src: `electronPageRenderer` (the
// picture of a page), `makeBox` and `boxedWindow` (the HTML preview). Lookups are heard
// by a DNS-over-HTTPS server on this machine, as in spike/probes/2090/names-probe.cjs:
// the netlog does not show WebRTC's lookups, a name server that listens does.
//
// Run: node spike/probes/2126/snapshot-names-probe.cjs <key.pem> <cert.pem>
// Any self-signed key and certificate will do. About 40 s. Every name is made up, under
// `.invalid`, and answered "no such name" here. It removes its own folder.
//
// Five apps, one after another, by where Blink's setting is given:
//   none     nowhere: before issue 2126
//   window   to each hidden window (`additionalArguments`)
//   app      to the whole app (`noNameLookups`)
//   both     to both: as shipped
//   given    both, in an app started with other blink settings, `true` for this one
// and in each of them:
//   picture    the page photographed three times, its window closed when the app closes it
//   scripts    a picture's window with `javascript: true`: only the page's policy is left
//   nopolicy   a picture without the page's policy: only `javascript: false` is left
//   open       neither. The control: script runs, and TURN is heard.
//   preview    the HTML preview; previewweb: the same, for a page allowed onto the web
//   own        a stand-in for the app's own window: http from this machine, a link in it,
//              the pointer over it and pressed on it
//   popout     a window that one opened
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '../../..');

if (!process.versions.electron) {
  const { spawn } = require('child_process');
  const [key, cert] = process.argv.slice(-2).map((f) => path.resolve(f));
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'sb-2126-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = (mode) =>
    new Promise((done) => {
      const given = mode === 'given' ? ['--blink-settings=dnsPrefetchingEnabled=true,textAreasAreResizable=true'] : [];
      const child = spawn(require('electron'), [...given, __filename, mode, tmp, key, cert], { env });
      let text = '';
      for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (text += d));
      child.on('close', (code) => done({ mode, code, lines: text.split(/\r?\n/).filter((l) => l.startsWith(mode)) }));
    });
  void (async () => {
    // one after another: side by side they are so slow that pictures reach their time limit
    const all = [];
    for (const mode of ['none', 'window', 'app', 'both', 'given']) {
      const r = await run(mode);
      all.push(r);
      console.log([...r.lines, `${r.mode} exit ${r.code}`, ''].join('\n'));
    }
    const looks = new Set(all.map((r) => r.lines.find((l) => l.includes('ordinary page'))?.split(' ').pop()));
    console.log(`an ordinary page's picture in the five: ${looks.size === 1 && !looks.has(undefined) ? 'IDENTICAL' : 'DIFFERENT'}`);
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  })();
  return;
}

const { app, BrowserWindow, nativeImage, netLog, session } = require('electron');
const [mode, shared, key, cert] = process.argv.slice(-4);
const tmp = path.join(shared, mode);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (what, text) => console.log(`${mode.padEnd(7)}${what.padEnd(11)}${text}`);
const inWindow = mode !== 'none' && mode !== 'app';
fs.mkdirSync(path.join(tmp, 'main'), { recursive: true });
fs.mkdirSync(path.join(tmp, 'preload'));
app.setPath('userData', path.join(tmp, 'data'));
app.commandLine.appendSwitch('ignore-certificate-errors');
// or Chromium asks the network for a proxy, by the name "wpad", and for its updates
app.commandLine.appendSwitch('no-proxy-server');
app.commandLine.appendSwitch('disable-background-networking');
app.on('window-all-closed', () => {});
setTimeout(() => { say('CUT', ''); app.exit(2); }, 55000);

const bundle = (from, to) => {
  const outfile = path.join(tmp, to);
  require('esbuild').buildSync({ entryPoints: [path.join(root, 'src', from)], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile });
  return outfile;
};
if (mode !== 'none' && mode !== 'window') require(bundle('main/no-name-lookups.ts', 'main/names.cjs')).noNameLookups(app.commandLine);
const { electronPageRenderer } = require(bundle('main/fs/page-snapshot.ts', 'main/page-snapshot.cjs'));
const { makeBox, boxedWindow } = require(bundle('main/html-preview/box.ts', 'main/box.cjs'));
const { pagePolicy } = require(bundle('main/html-preview/page-files.ts', 'main/page-files.cjs'));
bundle('preload/page-guard.ts', 'preload/page-guard.js');
require('electron').protocol.registerSchemesAsPrivileged([{ scheme: 'sb-html', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const heard = new Set();
const server = require('https').createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (q, r) => {
  const parts = [];
  q.on('data', (d) => parts.push(d));
  q.on('end', () => {
    const asked = new URL(q.url, 'https://x').searchParams.get('dns');
    const b = asked ? Buffer.from(asked, 'base64url') : Buffer.concat(parts);
    const name = [];
    for (let i = 12; b[i]; i += b[i] + 1) name.push(b.slice(i + 1, i + 1 + b[i]).toString());
    heard.add(name.join('.'));
    const no = Buffer.from(b);
    no[2] = 0x81; no[3] = 0x83; // no such name
    r.writeHead(200, { 'content-type': 'application/dns-message' });
    r.end(no);
  });
});
/** What was heard for a case, with how many of its pages it was heard for. */
const heardFor = (c) => {
  const count = {};
  for (const name of heard) {
    const m = /^([a-z]+)-([a-z]+)\d\.invalid$/.exec(name);
    if (m && m[2] === c) count[m[1]] = (count[m[1]] ?? 0) + 1;
  }
  return Object.entries(count).sort().map(([k, n]) => `${k} ${n}`).join(', ') || 'nothing';
};

const link = (name) => `<link rel="dns-prefetch" href="//${name}">`;
const turn = (name) => `const pc = new RTCPeerConnection({ iceServers: [{ urls: 'turn:${name}:3478?transport=tcp', username: 'a', credential: 'b' }] });
pc.createDataChannel('x'); pc.createOffer().then((o) => pc.setLocalDescription(o));`;
/** `dns-prefetch` wherever a page can put one, and script that tries. It asks for nothing else. */
const hints = (n) => `${link(n('link'))}
<iframe srcdoc='${link(n('srcdoc'))}'></iframe>
<iframe sandbox srcdoc='${link(n('sandbox'))}'></iframe>
<iframe sandbox="allow-scripts" srcdoc='${link(n('sandboxscripts'))}<script>${turn(n('sandboxturn')).replaceAll("'", '&#39;')}</script>'></iframe>
<iframe srcdoc='<iframe sandbox srcdoc="${link(n('nested')).replaceAll('"', '')}"></iframe>'></iframe>
<div><template shadowrootmode="open">${link(n('shadow'))}</template></div>
<svg><foreignObject>${link(n('foreign'))}</foreignObject></svg>
<script>document.body.style.background = '#f0f';
const l = document.createElement('link'); l.rel = 'dns-prefetch'; l.href = '//${n('script')}'; document.head.append(l);
${turn(n('turntcp'))}</script>`;
const everything = (n) => `<!doctype html><html><head><meta http-equiv="x-dns-prefetch-control" content="on">
<meta http-equiv="refresh" content="0;url=https://${n('refresh')}/">
<link rel="preconnect" href="https://${n('preconnect')}">
<link rel="prefetch" href="https://${n('prefetch')}/a"><link rel="prerender" href="https://${n('prerender')}/">
<link rel="preload" as="image" href="https://${n('preload')}/a.png"><link rel="modulepreload" href="https://${n('modulepreload')}/a.js">
<link rel="icon" href="https://${n('icon')}/a.ico"><link rel="manifest" href="https://${n('manifest')}/a.json">
<link rel="stylesheet" href="https://${n('style')}/a.css">
<style>@import url("https://${n('import')}/a.css"); @font-face{font-family:x;src:url("https://${n('font')}/a.woff2")}
body{margin:0;font-family:x;background:#0f0 url("https://${n('css')}/a.png")}</style>
<script type="speculationrules">{"prefetch":[{"source":"list","urls":["https://${n('speculation')}/"],"eagerness":"immediate"}]}</script>
</head><body><a href="https://${n('anchor')}/">x</a><img src="https://${n('img')}/a.png">
<video autoplay src="https://${n('video')}/a.mp4" poster="https://${n('poster')}/a.png"></video><audio autoplay src="https://${n('audio')}/a.mp3"></audio>
<object data="https://${n('object')}/a"></object><embed src="https://${n('embed')}/a"><iframe src="https://${n('frame')}/"></iframe>
<iframe src='data:text/html,${link(n('dataframe'))}'></iframe>
<svg><image href="https://${n('svg')}/a.png"/></svg>
${hints(n)}</body></html>`;
const ORDINARY = `<!doctype html><html><head><link rel="stylesheet" href="o.css"></head><body><h1>Sign in</h1>
<p>An <a href="https://example.invalid/">ordinary</a> page.</p><form><input placeholder="Email"><select><option>One</option></select>
<button>Go</button></form><div class="g"><i></i><i></i><i></i></div></body></html>`;
const CSS = `body{font:16px/1.5 sans-serif;margin:40px;background:linear-gradient(#fff,#dde)} .g{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.g i{height:120px;border-radius:12px;background:#48c;box-shadow:0 4px 12px #0004}`;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const names = (c, i) => (what) => `${what}-${c}${i}.invalid`;
const windowFor = (options, more = {}) => {
  const webPreferences = { ...options.webPreferences, ...more };
  if (!inWindow) delete webPreferences.additionalArguments;
  return new BrowserWindow({ ...options, webPreferences });
};

/** The app's own renderer for a case; `held` keeps each window open longer than the app does. */
const pictures = (c, { scripts, policy, held } = {}) => {
  const dir = path.join(tmp, c);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'o.css'), CSS);
  const ses = session.fromPartition('probe-' + c);
  const bare = new Proxy(ses, {
    get(target, name) {
      if (name === 'protocol') return { handle: (scheme, answer) => target.protocol.handle(scheme, async (q) => {
        const r = await answer(q);
        r.headers.delete('content-security-policy');
        return r;
      }) };
      const v = target[name];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  const render = electronPageRenderer({
    fromPartition: () => (policy === false ? bare : ses),
    createWindow: (o) => {
      const win = windowFor(o, { session: ses, ...(scripts ? { javascript: true } : {}) });
      const destroy = win.destroy.bind(win);
      if (held) win.destroy = () => void setTimeout(destroy, 2500);
      return win;
    },
    scope: { resolve: (p) => ({ ok: true, path: p }) },
    log: quiet,
  });
  return async (html, i = 0) => {
    const file = path.join(dir, `p${i}.html`);
    fs.writeFileSync(file, html);
    return (await render(file)).png;
  };
};
const ran = (png) => {
  const image = nativeImage.createFromBuffer(png);
  const at = (700 * image.getSize().width + 1200) * 4;
  return [...image.toBitmap().subarray(at, at + 3)].join() === '255,0,255' ? 'script RAN' : 'no script';
};

app.whenReady().then(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  await session.defaultSession.setProxy({ mode: 'direct' });
  const log = path.join(tmp, 'net.json');
  await netLog.startLogging(log);
  app.configureHostResolver({ enableBuiltInResolver: true, secureDnsMode: 'secure', secureDnsServers: [`https://127.0.0.1:${server.address().port}/dns-query`] });

  const picture = async () => {
    const shoot = pictures('picture');
    for (const i of [0, 1, 2]) await shoot(everything(names('picture', i)), i);
    await wait(2500);
    say('picture', `heard: ${heardFor('picture')}`);
  };
  const layer = async (c, how) => {
    const png = await pictures(c, { ...how, held: true })(everything(names(c, 0)));
    await wait(3000);
    say(c, `${ran(png)}, heard: ${heardFor(c)}`);
  };
  const preview = async () => {
    const pages = new Map();
    const ses = await makeBox({
      fromPartition: (n) => session.fromPartition(n),
      byContents: (id) => [...pages.values()].find((p) => p.contents === id),
      byToken: (t) => pages.get(t),
      log: quiet,
    });
    await Promise.all([['preview', false], ['previewweb', true]].map(async ([c, remote]) => {
      const token = 'token' + c;
      const html = `<!doctype html><html><head></head><body>${hints(names(c, 0))}</body></html>`;
      const headers = { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': pagePolicy(token, remote) };
      const page = { token, remote, refused() {}, spend: () => true, serve: async () => new Response(html, { headers }) };
      const win = windowFor(boxedWindow(ses, { width: 800, height: 600, ratio: 1 }));
      page.contents = win.webContents.id;
      pages.set(token, page);
      await win.loadURL(`sb-html://${token}/p.html`);
      await wait(3000);
      const script = (await win.webContents.executeJavaScript('document.body.style.background')) ? 'script RAN' : 'no script';
      const frames = win.webContents.mainFrame.framesInSubtree;
      say(c, `${script}, ${frames.length} frames in ${new Set(frames.map((f) => f.processId)).size} process(es), heard: ${heardFor(c)}`);
    }));
  };
  const own = async () => {
    const html = (c) => `<!doctype html>${link(`link-${c}0.invalid`)}<a style="position:fixed;inset:0" href="https://anchor-${c}0.invalid/">x</a>`;
    const web = require('http').createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(html(q.url.slice(1))));
    await new Promise((r) => web.listen(0, '127.0.0.1', r));
    const at = `http://127.0.0.1:${web.address().port}/`;
    fs.writeFileSync(path.join(tmp, 'argv.js'), "require('electron').contextBridge.exposeInMainWorld('argv', process.argv.filter((a) => a.startsWith('--blink-settings')));");
    const webPreferences = { sandbox: true, offscreen: true, session: session.fromPartition('probe-own'), preload: path.join(tmp, 'argv.js') };
    await webPreferences.session.setProxy({ mode: 'direct' });
    const win = new BrowserWindow({ show: false, webPreferences });
    win.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false, webPreferences: { sandbox: true, offscreen: true } } }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    const opened = new Promise((r) => win.webContents.once('did-create-window', r));
    await win.loadURL(at + 'own');
    await win.webContents.executeJavaScript(`window.open('${at}popout'); 0`, true);
    await opened;
    await wait(500);
    const told = [];
    for (const [what, type] of [['on load', ''], ['pointer on the link', 'mouseMove'], ['pressed', 'mouseDown']]) {
      if (type) win.webContents.sendInputEvent({ type, x: 100, y: 100, button: 'left', clickCount: 1 });
      await wait(1200);
      told.push(`${what}: ${heardFor('own')}`);
    }
    say('own', `heard ${told.join('; ')}; its process was told ${JSON.stringify(await win.webContents.executeJavaScript('argv'))}`);
    say('popout', `heard: ${heardFor('popout')}`);
  };
  await Promise.all([picture(), layer('scripts', { scripts: true }), layer('nopolicy', { policy: false }), layer('open', { scripts: true, policy: false }), preview(), own()]);

  const look = await pictures('look')(ORDINARY);
  say('look', `an ordinary page: ${look.length} bytes, ${require('crypto').createHash('sha256').update(look).digest('hex').slice(0, 16)}`);
  await netLog.stopLogging();
  const others = [...heard].filter((n) => !n.endsWith('.invalid'));
  say('other', `names asked for besides: ${others.join(', ') || 'none'}; "wpad" in the network log: ${fs.readFileSync(log, 'utf8').includes('wpad') ? 'YES' : 'no'}`);
  app.exit(0);
}).catch((e) => { say('FAILED', e.stack.split('\n').join(' | ')); app.exit(1); });

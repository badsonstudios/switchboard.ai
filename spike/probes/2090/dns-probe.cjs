// Issue 2090: does a page in the box get a NAME looked up? A name is enough to
// carry a secret out (`<secret>.example.com`). Reads the network log of the box's
// own session and prints every event that mentions the planted name.
//
// Run: electron spike/probes/2090/dns-probe.cjs <variant>
//   plain     offline, dead proxy, the page's policy
//   header    the same, and the answer carries `x-dns-prefetch-control: off`
//   switch    the same as plain, with Chromium's `--dns-prefetch-disable`
//   blink     the same as plain, with Blink's own setting off for the whole app
//   window    the same, with that setting handed to the page's process alone
//   resolver  the same, and the session's names are sent to a resolver that is not there
const { app, BrowserWindow, session, protocol } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const variant = process.argv[process.argv.length - 1];
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'sb-2090-')));
protocol.registerSchemesAsPrivileged([{ scheme: 'probe-page', privileges: { standard: true } }]);
if (variant === 'switch') app.commandLine.appendSwitch('dns-prefetch-disable');
const BLINK = 'dnsPrefetchingEnabled=false';
if (variant === 'blink') app.commandLine.appendSwitch('blink-settings', BLINK);
setTimeout(() => { console.log('RESULT cut'); app.exit(2); }, 25000);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const ses = session.fromPartition('probe-box');
  ses.protocol.handle('probe-page', () =>
    new Response(
      `<!doctype html><head><link rel="dns-prefetch" href="//planted-by-link.invalid"><link rel="preconnect" href="https://planted-by-preconnect.invalid"></head>
       <body><a href="https://planted-by-anchor.invalid/">x</a><script>
       setTimeout(() => { const l = document.createElement('link'); l.rel = 'dns-prefetch'; l.href = '//planted-by-script.invalid'; document.head.append(l); }, 500);
       const f = document.createElement('iframe'); f.srcdoc = '<link rel="dns-prefetch" href="//planted-by-frame.invalid">'; document.documentElement.append(f);
       const d = document.createElement('iframe'); d.src = 'data:text/html,<link rel="dns-prefetch" href="//planted-by-dataframe.invalid">'; document.documentElement.append(d);
       const sp = document.createElement('script'); sp.type = 'speculationrules'; sp.textContent = '{"prefetch":[{"urls":["https://planted-by-speculation.invalid/"]}],"prerender":[{"urls":["https://planted-by-prerender.invalid/"]}]}'; document.head.append(sp);
       const m = document.createElement('meta'); m.httpEquiv = 'x-dns-prefetch-control'; m.content = 'on'; document.head.append(m);
       try { const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:planted-by-stun.invalid:3478' }] }); pc.createDataChannel('x'); pc.createOffer().then((o) => pc.setLocalDescription(o)); } catch (e) {}
       </script>`,
      { headers: {
        'content-type': 'text/html',
        'content-security-policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'",
        ...(variant === 'header' ? { 'x-dns-prefetch-control': 'off' } : {}),
      } }
    ));
  ses.enableNetworkEmulation({ offline: true });
  await ses.setProxy({ proxyRules: 'http://127.0.0.1:1', proxyBypassRules: '<-loopback>' });
  if (variant === 'resolver') app.configureHostResolver({ enableBuiltInResolver: true, secureDnsMode: 'secure', secureDnsServers: ['https://127.0.0.1:1/dns-query'] });
  const hints = [];
  ses.on('preconnect', (_e, url) => hints.push(url));
  const file = path.join(app.getPath('userData'), 'net.json');
  await ses.netLog.startLogging(file, { captureMode: 'everything' });
  const win = new BrowserWindow({ show: false, webPreferences: { session: ses, offscreen: true, sandbox: true, ...(variant === 'window' ? { additionalArguments: [`--blink-settings=${BLINK}`] } : {}) } });
  win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  await win.loadURL('probe-page://preview/');
  await wait(4000);
  await ses.netLog.stopLogging();
  const log = JSON.parse(fs.readFileSync(file, 'utf8'));
  const names = Object.fromEntries(Object.entries(log.constants.logEventTypes).map(([k, v]) => [v, k]));
  const seen = {};
  for (const e of log.events) {
    const s = JSON.stringify(e.params ?? {});
    for (const m of s.matchAll(/planted-by-[a-z]+/g)) ((seen[m[0]] ||= {})[names[e.type]] ||= s.slice(0, 260));
  }
  console.log('RESULT ' + JSON.stringify({ variant, hints, seen }, null, 1));
  app.exit(0);
}).catch((e) => { console.log('RESULT failed ' + e.stack); app.exit(1); });

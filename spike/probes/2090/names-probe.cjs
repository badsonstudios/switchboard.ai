// Issue 2090: which things a page does make this process look a NAME up? Heard by a
// DNS-over-HTTPS server on this machine: the netlog does not show WebRTC's lookups.
//
// Run: node_modules/electron/dist/electron.exe spike/probes/2090/names-probe.cjs <what> <key.pem> <cert.pem>
//   what: none link stun turnudp turntcp turns iceudp icetcp guarded
//   (guarded: turntcp again, with the constructor taken away before the page runs)
// Any self-signed key and certificate will do. Prints the names that were heard.
//
// Electron 43.1.1, an offline session behind a dead proxy: `link` (without the Blink
// setting), `turntcp`, `turns`, `iceudp` and `icetcp` are heard. `guarded` is not.
const { app, BrowserWindow, session } = require('electron');
const fs = require('fs'), https = require('https'), os = require('os'), path = require('path');
const [what, key, cert] = process.argv.slice(-3);
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'sb-2090-')));
app.commandLine.appendSwitch('ignore-certificate-errors');
setTimeout(() => app.exit(2), 15000);
const turn = (u) => `const pc = new RTCPeerConnection({ iceServers: [{ urls: '${u}', username: 'a', credential: 'b' }] }); pc.createDataChannel('x'); pc.createOffer().then((o) => pc.setLocalDescription(o));`;
const ice = (t) => `(async () => { const a = new RTCPeerConnection(), b = new RTCPeerConnection(); a.createDataChannel('x');
  await a.setLocalDescription(await a.createOffer()); await b.setRemoteDescription(a.localDescription); await b.setLocalDescription(await b.createAnswer()); await a.setRemoteDescription(b.localDescription);
  await a.addIceCandidate({ sdpMid: '0', sdpMLineIndex: 0, candidate: 'candidate:1 1 ${t} 2122260223 secret.invalid 5000 typ host ${t === 'tcp' ? 'tcptype passive ' : ''}generation 0' }); })();`;
const tcp = turn('turn:secret.invalid:3478?transport=tcp');
const js = {
  none: '', stun: turn('stun:secret.invalid:3478'), turnudp: turn('turn:secret.invalid:3478'), turntcp: tcp, turns: turn('turns:secret.invalid:3478?transport=tcp'),
  iceudp: ice('udp'), icetcp: ice('tcp'), guarded: 'delete window.RTCPeerConnection; ' + tcp,
  link: "const l = document.createElement('link'); l.rel = 'dns-prefetch'; l.href = '//secret.invalid'; document.head.append(l);",
}[what];
const heard = new Set();
const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (q, r) => {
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
app.whenReady().then(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  app.configureHostResolver({ enableBuiltInResolver: true, secureDnsMode: 'secure', secureDnsServers: [`https://127.0.0.1:${server.address().port}/dns-query`] });
  const ses = session.fromPartition('p');
  ses.enableNetworkEmulation({ offline: true });
  await ses.setProxy({ proxyRules: 'http://127.0.0.1:1', proxyBypassRules: '<-loopback>' });
  const w = new BrowserWindow({ show: false, webPreferences: { session: ses, offscreen: true, sandbox: true } });
  w.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  await w.loadURL('data:text/html,' + encodeURIComponent(`<!doctype html><head></head><body>x<script>${js}</script>`));
  await new Promise((r) => setTimeout(r, 5000));
  console.log(what, 'heard:', [...heard].join(', ') || 'nothing');
  app.exit(0);
});

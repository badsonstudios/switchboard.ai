// Issue 2090: a previewed page must not put a file box in front of the app. When does
// the debugger's `Page.setInterceptFileChooserDialog` really stop one?
//
// Run: node_modules/electron/dist/electron.exe spike/probes/2090/file-box-probe.cjs <order>[.box]
//   order: before beforeEnable after afterEnable
//
// Electron 43.1.1: only with `Page.enable` as well. Without it the command answers
// as if all were well. Sent before a page loads it is not answered at all until one
// does, so it cannot be waited for first.
const { app, BrowserWindow, protocol, session } = require('electron');
app.setPath('userData', require('fs').mkdtempSync(require('os').tmpdir() + '/sb-dbg-'));
setTimeout(() => { console.log('timeout'); app.exit(2); }, 9000);
const [order, box] = process.argv[process.argv.length - 1].split('.');
protocol.registerSchemesAsPrivileged([{ scheme: 'sb-x', privileges: { standard: true, corsEnabled: true } }]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  const ses = session.fromPartition('x');
  ses.protocol.handle('sb-x', () => new Response('<button style="position:absolute;left:0;top:0;width:200px;height:40px" onclick="n=1;f.click()">x</button><input type=file id=f hidden>', { headers: { 'content-type': 'text/html', ...(box ? { 'content-security-policy': 'sandbox allow-scripts allow-forms allow-popups' } : {}) } }));
  const w = new BrowserWindow({ show: false, width: 700, height: 500, frame: false, focusable: false, webPreferences: { session: ses, offscreen: { deviceScaleFactor: 1 }, sandbox: true } });
  const c = w.webContents; c.debugger.attach('1.3');
  const seen = []; c.debugger.on('message', (_e, m) => seen.push(m));
  const on = () => c.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true });
  const enable = () => c.debugger.sendCommand('Page.enable');
  if (order === 'before') await Promise.all([on(), w.loadURL('sb-x://a/')]);
  if (order === 'beforeEnable') await Promise.all([enable(), on(), w.loadURL('sb-x://a/')]);
  if (order === 'after') { await w.loadURL('sb-x://a/'); await on(); }
  if (order === 'afterEnable') { await w.loadURL('sb-x://a/'); await enable(); await on(); }
  for (const type of ['mouseDown', 'mouseUp']) c.sendInputEvent({ type, x: 50, y: 20, button: 'left', clickCount: 1 });
  await wait(1200);
  console.log(order, box || 'plain', 'clicked', await Promise.race([c.executeJavaScript('typeof n'), wait(800).then(() => 'NO ANSWER')]), 'told', seen.filter((m) => /file/i.test(m)).join() || 'nothing');
  app.exit(0);
});

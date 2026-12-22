// Issue 2090: a page must be laid out at exactly the panel's size, and Windows
// rounds a window up when the display is scaled. The debugger can set the exact
// size; is that safe with a page that can end its own process at any moment?
//
// Run: node_modules/electron/dist/electron.exe spike/probes/2090/size-probe.cjs <what>.<when>
//   what: none cdp size input paint focus ask   when: now later
// (when the window is destroyed: inside `render-process-gone`, or a moment after)
//
// Electron 43.1.1: `cdp` (Emulation.setDeviceMetricsOverride) crashes the APP, on
// the first try, as it does before a page is loaded. Every other one survives 25
// dying pages. So the size is corrected with plain window sizes instead.
const { app, BrowserWindow } = require('electron');
app.setPath('userData', require('fs').mkdtempSync(require('os').tmpdir() + '/sb-dbg-'));
setTimeout(() => { console.log('timeout'); app.exit(2); }, 45000);
const [act, when] = process.argv[process.argv.length - 1].split('.');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  app.on('window-all-closed', () => {});
  const acts = {
    none: () => {},
    cdp: (w, n) => w.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 300 + n % 90, height: 411, deviceScaleFactor: 0, mobile: false }).catch(() => {}),
    size: (w, n) => w.setContentSize(300 + n % 90, 411),
    input: (w, n) => w.webContents.sendInputEvent({ type: 'mouseMove', x: n % 90, y: 5 }),
    paint: (w) => { w.webContents.invalidate(); w.webContents.stopPainting(); w.webContents.startPainting(); },
    focus: (w, n) => w.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: n % 2 === 0 }).catch(() => {}),
    ask: (w) => w.webContents.executeJavaScriptInIsolatedWorld(9, [{ code: '1' }]).catch(() => {}),
  };
  let sent = 0;
  for (let i = 0; i < 25; i++) {
    const w = new BrowserWindow({ show: false, width: 700, height: 500, frame: false, webPreferences: { offscreen: { deviceScaleFactor: 1 }, sandbox: true } });
    const c = w.webContents; let gone = false;
    c.debugger.attach('1.3'); await w.loadURL('data:text/html,x');
    const end = () => { gone = true; w.destroy(); };
    c.on('render-process-gone', () => (when === 'later' ? setImmediate(end) : end()));
    process.kill(c.getOSProcessId());
    while (!gone) { acts[act](w, sent++); await new Promise(setImmediate); }
    if (i === 0) console.log('first one fine');
  }
  console.log('ALIVE sent', sent);
  app.exit(0);
});

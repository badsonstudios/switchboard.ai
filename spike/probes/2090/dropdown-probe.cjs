// Issue 2090: a click on a dropdown in an offscreen window, and the page's process or
// its window goes while Chromium opens it. Does the app live?
//
// Run: node_modules/electron/dist/electron.exe spike/probes/2090/dropdown-probe.cjs <kind>.<end>.<css>
//   kind: select color date datalist   end: kill destroy   css: plain user
//   (user: a user stylesheet that draws the dropdown in the page, with no popup window)
// Prints ALIVE and how many windows it took, or nothing at all when it crashed.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
app.setPath('userData', fs.mkdtempSync(require('os').tmpdir() + '/sb-dbg-'));
app.on('window-all-closed', () => {});
const [kind, end, css] = process.argv[process.argv.length - 1].split('.');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const el = { select: '<select id=e><option>a<option>b</select>', color: '<input id=e type=color>', date: '<input id=e type=date>', datalist: '<input id=e list=l><datalist id=l><option>aa</datalist>' }[kind];
const CSS = 'select, ::picker(select) { appearance: base-select !important } input[type=color] { pointer-events: none !important } ::-webkit-calendar-picker-indicator { display: none !important }';
app.whenReady().then(async () => {
  const until = Date.now() + 22000; let n = 0, opened = 0;
  while (Date.now() < until && n < 60) {
    const w = new BrowserWindow({ show: false, width: 600, height: 400, frame: false, webPreferences: { offscreen: { deviceScaleFactor: 1 }, sandbox: true } });
    const c = w.webContents;
    await w.loadURL('data:text/html,' + encodeURIComponent('<!doctype html><style>#e{position:absolute;left:0;top:0;width:200px;height:60px}</style>' + el));
    if (css === 'user') await c.insertCSS(CSS, { cssOrigin: 'user' });
    await wait(100);
    for (const type of ['mouseDown', 'mouseUp']) c.sendInputEvent({ type, x: 100, y: 20, button: 'left', clickCount: 1 });
    await wait([0, 5, 10, 15, 20, 40][n % 6]);
    if (kind === 'select' && n % 6 === 5) opened += (await c.executeJavaScript("e.matches(':open')").catch(() => 0)) ? 1 : 0;
    if (end === 'kill') { process.kill(c.getOSProcessId()); await wait(120); }
    w.destroy(); await wait(20); n++;
  }
  console.log('ALIVE after', n, 'opened', opened);
  app.exit(0);
});

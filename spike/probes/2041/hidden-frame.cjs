// Issue 2041: does a frame wait for a minimised (or covered) window, and does
// the page say "hidden" meanwhile? Plain Electron, no Playwright: under the e2e
// harness the page never goes hidden at all (Playwright's debugger connection
// keeps it "visible" and painting), so the harness cannot answer this.
//
// Run: env -u ELECTRON_RUN_AS_NODE node_modules/electron/dist/electron.exe spike/probes/2041/hidden-frame.cjs
// Prints one P2041FRAME line per case and quits.
const { app, BrowserWindow } = require('electron');

const PAGE = `data:text/html,<body style="background:%23246">x</body>`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The app's measuring pattern: rAF, then one task. Records visibility at arm,
// every visibilitychange in between, and at resolve.
const ARM = `(() => {
  const g = (window.__p = { states: [], atArm: document.visibilityState });
  if (!window.__listening) {
    window.__listening = true;
    document.addEventListener('visibilitychange', () => window.__p && window.__p.states.push(document.visibilityState));
  }
  const t0 = performance.now();
  requestAnimationFrame(() => setTimeout(() => { g.ms = Math.round(performance.now() - t0); g.atResolve = document.visibilityState; }, 0));
})()`;
const READ = `JSON.stringify(window.__p)`;

async function run() {
  const win = new BrowserWindow({ width: 800, height: 600, x: 100, y: 100, show: true });
  await win.loadURL(PAGE);
  await wait(1500);

  // 1. visible: the baseline
  await win.webContents.executeJavaScript(ARM);
  await wait(500);
  console.log(`P2041FRAME visible ${await win.webContents.executeJavaScript(READ)}`);

  // 2. minimised, armed while minimised, restored 5 s later
  win.minimize();
  await wait(1500);
  await win.webContents.executeJavaScript(ARM);
  await wait(5000);
  const during = await win.webContents.executeJavaScript(READ);
  win.restore();
  await wait(1500);
  console.log(`P2041FRAME minimised during=${during} after=${await win.webContents.executeJavaScript(READ)}`);

  // 3. armed while visible, then covered by another window of the same size
  //    (a popped-out session raised over this one), uncovered 5 s later
  const cover = new BrowserWindow({ width: 820, height: 620, x: 90, y: 90, show: true });
  await cover.loadURL(`data:text/html,<body style="background:%23642">cover</body>`);
  win.webContents.executeJavaScript(ARM);
  await wait(5000);
  const coveredDuring = await win.webContents.executeJavaScript(READ);
  cover.close();
  win.focus();
  await wait(1500);
  console.log(`P2041FRAME covered during=${coveredDuring} after=${await win.webContents.executeJavaScript(READ)}`);

  // 4. armed while minimised by the app itself between click and paint:
  //    arm, minimise in the same tick, restore 5 s later
  await win.webContents.executeJavaScript(ARM);
  win.minimize();
  await wait(5000);
  const raceDuring = await win.webContents.executeJavaScript(READ);
  win.restore();
  await wait(1500);
  console.log(`P2041FRAME arm-then-minimise during=${raceDuring} after=${await win.webContents.executeJavaScript(READ)}`);
  app.quit();
}

app.whenReady().then(() => run().catch((e) => { console.log(`P2041FRAME error ${e}`); app.quit(); }));

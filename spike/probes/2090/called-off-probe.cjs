// What does Electron say of a page that calls its own loading off? (issue 2090)
//
//   npx electron spike/probes/2090/called-off-probe.cjs
//
// A script that goes somewhere (refused here, as the preview refuses it) or says
// `stop()` while its page is still being read. Neither gets a `dom-ready`; after
// `stop()` there is no `did-finish-load` either, and the error has no name. With
// something still loading, `loadURL` itself rejects: the page is there all the same.
const { app, BrowserWindow, protocol, session } = require('electron');

protocol.registerSchemesAsPrivileged([{ scheme: 'sb-probe', privileges: { standard: true } }]);
const LINK = '<a id=a href="https://example.com/there">x</a>';
const PAGES = {
  plain: '<p>x',
  link: `${LINK}<script>a.click()</script>`,
  'link, a picture on its way': `${LINK}<img src=slow.png><script>a.click()</script><p>x`,
  stop: '<script>stop()</script>',
  'stop, a picture on its way': '<img src=slow.png><script>stop()</script><p>x',
};
const EVENTS = ['did-navigate', 'dom-ready', 'did-finish-load', 'did-fail-load', 'did-stop-loading'];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.on('window-all-closed', () => undefined);
app.whenReady().then(async () => {
  let body = '';
  session.fromPartition('probe').protocol.handle('sb-probe', async (request) => {
    if (!request.url.endsWith('slow.png')) return new Response(`<!doctype html><body>${body}`, { headers: { 'content-type': 'text/html' } });
    await wait(300);
    return new Response(null, { status: 404 });
  });
  for (const [name, page] of Object.entries(PAGES)) {
    body = page;
    const win = new BrowserWindow({ show: false, webPreferences: { partition: 'probe', offscreen: true, sandbox: true } });
    const seen = [];
    for (const event of EVENTS) win.webContents.on(event, () => seen.push(event));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    const load = await win.loadURL('sb-probe://page/').then(() => 'resolves', (err) => `REJECTS errno ${err.errno} code "${err.code}" for ${err.url}`);
    await wait(500);
    console.log(`RESULT ${name}: ${load}; ${seen.join(', ')}`);
    win.destroy();
  }
  app.exit(0);
});

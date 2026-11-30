// Issue 1218: what does Chromium's speechSynthesis.getVoices() list inside
// Electron on this machine? A standalone throwaway script, NOT the app.
//
//   <repo>/node_modules/electron/dist/electron.exe spike/probes/1218/electron-voices/main.cjs \
//       --user-data-dir=C:/tmp/tts-spike/electron-profile
//
// Opens one hidden window on a data: URL, waits for `voiceschanged` (or 5 s),
// prints the list as JSON on stdout, and quits. It never speaks.
const { app, BrowserWindow } = require('electron');

const page = `<!doctype html><script>
  function dump(why) {
    const v = speechSynthesis.getVoices().map(x => ({ name: x.name, voiceURI: x.voiceURI, lang: x.lang,
      localService: x.localService, default: x.default }));
    document.title = JSON.stringify({ why, count: v.length, voices: v });
  }
  speechSynthesis.addEventListener('voiceschanged', () => dump('voiceschanged'));
  setTimeout(() => dump('timeout-5s'), 5000);
  dump('immediate');
</script>`;

app.whenReady().then(() => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  const seen = [];
  win.on('page-title-updated', (_e, title) => {
    try {
      const r = JSON.parse(title);
      seen.push(r);
      if (r.why !== 'immediate' || r.count > 0) {
        process.stdout.write(
          JSON.stringify({ electron: process.versions.electron, chrome: process.versions.chrome, seen }, null, 1) + '\n'
        );
        app.quit();
      }
    } catch {
      /* not ours */
    }
  });
  win.loadURL('data:text/html,' + encodeURIComponent(page));
  setTimeout(() => app.quit(), 10000);
});

// Issue 1218: Kokoro on onnxruntime-web (WASM) inside an Electron renderer,
// the path that needs NO native module. A standalone throwaway script, not the
// app. Speaks the same line protocol as kokoro-worker.mjs so bench.py can time
// it and charge it every Electron process's CPU and memory.
//
//   <repo>/node_modules/electron/dist/electron.exe electron-kokoro-wasm/main.cjs \
//       --root C:/tmp/tts-spike [--dtype fp32|q8] [--voice af_heart] [--threads N]
//       --user-data-dir=C:/tmp/tts-spike/electron-profile
//
// OFFLINE BY CONSTRUCTION: every http and https request from the probe's
// session is answered from local files; a URL with no local mapping gets a 404
// and is reported on stderr. The kokoro-js web bundle points at huggingface.co
// and cdn.jsdelivr.net by default; those URLs are mapped onto the scratch
// folder, so nothing leaves the machine.
const { app, BrowserWindow, session } = require('electron');
const { readFileSync, writeFileSync, existsSync } = require('node:fs');
const { join, extname } = require('node:path');
const readline = require('node:readline');

const argv = process.argv;
const arg = (k, d) => {
  const i = argv.indexOf('--' + k);
  return i > 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};
const root = arg('root');
const dtype = arg('dtype', 'fp32');
const voice = arg('voice', 'af_heart');
const threads = Number(arg('threads', '0'));
if (!root) {
  process.stderr.write('need --root\n');
  process.exit(2);
}
const nm = join(root, 'kokoro', 'node', 'node_modules');
const modelDir = join(root, 'kokoro', 'dl', 'Kokoro-82M-v1.0-ONNX');

const page = `<!doctype html><meta charset="utf-8"><script type="module">
  import { KokoroTTS, TextSplitterStream, env } from '/kokoro.web.js';
  env.wasmPaths = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1/dist/';
  const t0 = performance.now();
  const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: '${dtype}', device: 'wasm' });
  window.__loadMs = performance.now() - t0;
  window.say = async (text) => {
    const start = performance.now();
    const s = new TextSplitterStream(); s.push(text); s.close();
    let first = null; const parts = []; let rate = 24000;
    for await (const c of tts.stream(s, { voice: '${voice}' })) {
      if (first === null) first = performance.now();
      parts.push(c.audio.audio); rate = c.audio.sampling_rate;
    }
    const total = performance.now();
    const n = parts.reduce((a, p) => a + p.length, 0);
    const pcm = new Int16Array(n); let o = 0;
    for (const p of parts) for (let i = 0; i < p.length; i++) { const v = Math.max(-1, Math.min(1, p[i])); pcm[o++] = v < 0 ? v * 32768 : v * 32767; }
    let bin = ''; const u8 = new Uint8Array(pcm.buffer);
    for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return { firstAudioMs: first - start, totalMs: total - start, audioSec: n / rate, rate, chunks: parts.length,
             b64: btoa(bin), isolated: self.crossOriginIsolated, cores: navigator.hardwareConcurrency };
  };
  window.__ready = true;
</script>`;

const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };
function fileResponse(path) {
  if (!existsSync(path)) return null;
  return new Response(readFileSync(path), {
    headers: {
      'content-type': types[extname(path)] ?? 'application/octet-stream',
      'access-control-allow-origin': '*',
      'cross-origin-resource-policy': 'cross-origin',
      'cross-origin-embedder-policy': 'require-corp',
      'cross-origin-opener-policy': 'same-origin',
    },
  });
}
function route(url) {
  const u = new URL(url);
  if (u.hostname === 'local.test') {
    if (u.pathname === '/') {
      return new Response(page, {
        headers: {
          'content-type': 'text/html',
          'cross-origin-embedder-policy': 'require-corp',
          'cross-origin-opener-policy': 'same-origin',
        },
      });
    }
    if (u.pathname === '/kokoro.web.js') return fileResponse(join(nm, 'kokoro-js', 'dist', 'kokoro.web.js'));
  }
  const hf = u.hostname === 'huggingface.co' && u.pathname.match(/^\/onnx-community\/Kokoro-82M-v1\.0-ONNX\/resolve\/[^/]+\/(.+)$/);
  if (hf) return fileResponse(join(modelDir, ...hf[1].split('/')));
  const cdn = u.hostname === 'cdn.jsdelivr.net' && u.pathname.match(/\/dist\/([^/]+)$/);
  if (cdn) return fileResponse(join(nm, 'onnxruntime-web', 'dist', cdn[1]));
  return null;
}

app.whenReady().then(async () => {
  const t0 = Date.now();
  const ses = session.fromPartition('tts-probe-1218');
  const handler = (req) => {
    const r = route(req.url);
    if (r) return r;
    process.stderr.write(`[offline] refused ${req.url}\n`);
    return new Response('not available offline', { status: 404 });
  };
  ses.protocol.handle('https', handler);
  ses.protocol.handle('http', handler);
  const win = new BrowserWindow({ show: false, webPreferences: { session: ses, backgroundThrottling: false } });
  win.webContents.on('console-message', (e) => process.stderr.write(`[page] ${e.message}\n`));
  if (threads) {
    // onnxruntime-web reads env.backends.onnx.wasm.numThreads; kokoro-js does not expose it,
    // so this probe leaves the default (min(4, cores/2) when cross-origin isolated).
    process.stderr.write('[note] --threads is not applied on the WASM path\n');
  }
  await win.loadURL('https://local.test/');
  for (;;) {
    const ok = await win.webContents.executeJavaScript('window.__ready === true').catch(() => false);
    if (ok) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  const loadMs = await win.webContents.executeJavaScript('window.__loadMs');
  emit({ ready: true, loadMs, sinceStartMs: Date.now() - t0, dtype, voice, backend: 'wasm' });

  // On Windows, Electron's main process does not receive piped stdin (measured:
  // requests written to it never arrived). When started by relay.mjs, requests
  // and replies go over Node's IPC channel instead; plain stdin is the fallback.
  if (process.send) {
    process.on('message', (m) => void handle(String(m)));
    process.on('disconnect', () => app.quit());
  } else {
    const rl = readline.createInterface({ input: process.stdin });
    rl.on('line', (line) => void handle(line));
    rl.on('close', () => app.quit());
  }

  async function handle(line) {
    if (!line.trim()) return;
    const req = JSON.parse(line);
    try {
      const r = await win.webContents.executeJavaScript(`say(${JSON.stringify(req.text)})`);
      const pcm = Buffer.from(r.b64, 'base64');
      if (req.out) {
        const h = Buffer.alloc(44);
        h.write('RIFF', 0, 'ascii'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8, 'ascii');
        h.write('fmt ', 12, 'ascii'); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
        h.writeUInt32LE(r.rate, 24); h.writeUInt32LE(r.rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
        h.write('data', 36, 'ascii'); h.writeUInt32LE(pcm.length, 40);
        writeFileSync(req.out, Buffer.concat([h, pcm]));
      }
      emit({ id: req.id, ok: true, firstAudioMs: r.firstAudioMs, totalMs: r.totalMs,
        audioSec: r.audioSec, chunks: r.chunks, crossOriginIsolated: r.isolated, cores: r.cores });
    } catch (err) {
      emit({ id: req.id, ok: false, error: String(err) });
    }
  }
});

function emit(obj) {
  const line = JSON.stringify(obj);
  if (process.send) process.send(line);
  else process.stdout.write(line + '\n');
}

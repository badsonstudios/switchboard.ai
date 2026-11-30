// Kokoro 82M as a long-lived worker speaking a line protocol (issue 1218).
//
// The shape a real integration would take: one process, model loaded once,
// requests in on stdin, results out on stdout. bench.py drives it and measures
// the process from outside (wall time, CPU time, peak working set).
//
//   node kokoro-worker.mjs --kokoro-node <dir> --model-root <dir>
//        [--dtype q8|fp32] [--device cpu|wasm] [--voice af_heart]
//        [--threads N] [--no-spin]
//
// --kokoro-node : a scratch npm project with kokoro-js installed (NOT this repo)
// --model-root  : folder that contains Kokoro-82M-v1.0-ONNX/ (config, tokenizer, onnx/)
//
// stdin  : {"id":1,"text":"...","out":"C:/path/file.wav"}   one JSON per line
// stdout : {"ready":true,"loadMs":..}  once, then per request
//          {"id":1,"ok":true,"firstAudioMs":..,"totalMs":..,"audioSec":..,"chunks":n}
//
// Nothing here touches the network: remote model loading is switched off, and
// kokoro-js reads its voice files from its own package folder under Node.
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { writeWavFloat } from './lib/wav.mjs';

const t0 = performance.now();
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), [])
);
const kokoroNode = args['kokoro-node'];
const modelRoot = args['model-root'];
const dtype = args.dtype ?? 'q8';
const device = args.device ?? 'cpu';
const voice = args.voice ?? 'af_heart';
if (!kokoroNode || !modelRoot) {
  console.error('need --kokoro-node and --model-root');
  process.exit(2);
}

const nm = join(kokoroNode, 'node_modules');
const transformers = await import(
  pathToFileURL(join(nm, '@huggingface', 'transformers', 'dist', 'transformers.node.mjs')).href
);
transformers.env.allowRemoteModels = false;
transformers.env.allowLocalModels = true;
transformers.env.localModelPath = modelRoot.endsWith('/') ? modelRoot : modelRoot + '/';
const { KokoroTTS, TextSplitterStream } = await import(pathToFileURL(join(nm, 'kokoro-js', 'dist', 'kokoro.js')).href);
const tImport = performance.now();

// --threads N / --no-spin: onnxruntime's own defaults use every core and let
// idle pool threads spin, which is the CPU bill measured as "untuned". kokoro-js
// does not forward session options, so the tuned variant builds the same two
// objects KokoroTTS.from_pretrained builds, with the options added.
let tts;
const threads = args.threads ? Number(args.threads) : 0;
const noSpin = process.argv.includes('--no-spin');
if (threads || noSpin) {
  const session_options = {};
  if (threads) {
    session_options.intraOpNumThreads = threads;
    session_options.interOpNumThreads = 1;
  }
  if (noSpin) session_options.extra = { session: { intra_op: { allow_spinning: '0' }, inter_op: { allow_spinning: '0' } } };
  const id = 'Kokoro-82M-v1.0-ONNX';
  const [model, tokenizer] = await Promise.all([
    transformers.StyleTextToSpeech2Model.from_pretrained(id, { dtype, device, session_options }),
    transformers.AutoTokenizer.from_pretrained(id),
  ]);
  tts = new KokoroTTS(model, tokenizer);
} else {
  tts = await KokoroTTS.from_pretrained('Kokoro-82M-v1.0-ONNX', { dtype, device });
}
const tLoad = performance.now();
process.stdout.write(
  JSON.stringify({
    ready: true,
    importMs: +(tImport - t0).toFixed(1),
    loadMs: +(tLoad - tImport).toFixed(1),
    dtype,
    device,
    voice,
    threads: threads || 'default',
    spinning: !noSpin,
  }) + '\n'
);

const rl = createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    continue;
  }
  const start = performance.now();
  try {
    let first = null;
    const parts = [];
    let rate = 24000;
    // kokoro-js 1.2.1's stream(string) never closes its own splitter, so the
    // loop would wait forever for "more text" after the last sentence. Hand it
    // a splitter we have already closed: same sentence splitting, ends cleanly.
    const splitter = new TextSplitterStream();
    splitter.push(req.text);
    splitter.close();
    for await (const chunk of tts.stream(splitter, { voice })) {
      if (first === null) first = performance.now();
      parts.push(chunk.audio.audio);
      rate = chunk.audio.sampling_rate;
    }
    const total = performance.now();
    const n = parts.reduce((s, p) => s + p.length, 0);
    const all = new Float32Array(n);
    let o = 0;
    for (const p of parts) {
      all.set(p, o);
      o += p.length;
    }
    if (req.out) writeWavFloat(req.out, all, rate);
    const ru = process.resourceUsage();
    process.stdout.write(
      JSON.stringify({
        id: req.id,
        ok: true,
        firstAudioMs: +(first - start).toFixed(1),
        totalMs: +(total - start).toFixed(1),
        audioSec: +(n / rate).toFixed(3),
        chunks: parts.length,
        selfMaxRssKB: ru.maxRSS,
      }) + '\n'
    );
  } catch (err) {
    process.stdout.write(JSON.stringify({ id: req.id, ok: false, error: String(err) }) + '\n');
  }
}

// Issue 2027 + issue 693 probe: one real CLI session, two short turns, on the
// cheapest model, with switchboard's own stream flag list.
//
//   turn 1  a plain text prompt  -> what a sent prompt's user line looks like in
//           the JSONL, and whether the turn's (empty) THINKING is a line of its
//           own in the file while the stream opens a block for it (issue 2027)
//   turn 2  an IMAGE-ONLY prompt (an 8x8 PNG, no text item) -> is it an ordinary
//           `user` line or `isMeta`, and does any extra user frame reach the
//           stream around it (issue 693)
//
// Writes the raw frames and the raw transcript to the folder given as argv[2]
// (keep that git-ignored: it is a real session's bytes) and prints a SHAPE
// report on stdout: types, flags, content-item kinds, ids present. No text.
//
// Real CLI, no `--bg`: nothing survives the kill. The temp cwd is removed at the
// end. Run `claude agents --json` before and after anyway.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = process.argv[2];
if (!outDir) throw new Error('usage: node probe-prompt-and-attachment-turns.mjs <outDir> [model]');
const model = process.argv[3] ?? 'haiku';
fs.mkdirSync(outDir, { recursive: true });
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sb2027-probe-'));
const CONTROL = 'QUINCE-2027';

/** A valid 8x8 solid-red PNG, built here so no file is read from anywhere. */
function tinyPng() {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(8, 0);
  ihdr.writeUInt32BE(8, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rows = [];
  for (let y = 0; y < 8; y++) {
    rows.push(Buffer.from([0]));
    for (let x = 0; x < 8; x++) rows.push(Buffer.from([255, 0, 0]));
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// switchboard's stream flag list (`src/main/providers/claude.ts`), copied for
// #978's reason: measure what the shipped spawn does. `--permission-mode default`
// so nothing here may use a tool without asking (and nothing answers).
const ARGS = [
  '--output-format', 'stream-json',
  '--verbose',
  '--input-format', 'stream-json',
  '--permission-prompt-tool', 'stdio',
  '--replay-user-messages',
  '--include-partial-messages',
  '--permission-mode', 'default',
  '--model', model,
];

const env = { ...process.env, SWITCHBOARD_NO_AUTO_REMOTE_CONTROL: '1' };
const child =
  process.platform === 'win32'
    ? spawn('cmd.exe', ['/c', 'claude', ...ARGS], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn('claude', ARGS, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });

const frames = [];
let sessionId = null;
let results = 0;
const waiters = [];
let buf = '';
const stderrChunks = [];
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    frames.push({ turn: results + 1, frame: m });
    if (m.type === 'system' && m.subtype === 'init' && typeof m.session_id === 'string') sessionId = m.session_id;
    if (m.type === 'result') {
      results++;
      for (const w of waiters.splice(0)) w();
    }
  }
});
child.stderr.setEncoding('utf8');
child.stderr.on('data', (c) => stderrChunks.push(c));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const untilResults = (n, ms) =>
  Promise.race([
    new Promise((r) => {
      const check = () => (results >= n ? r() : waiters.push(check));
      check();
    }),
    sleep(ms),
  ]);

// #760: a frame written at t=0 is silently lost
await sleep(2500);
child.stdin.write(
  JSON.stringify({
    type: 'user',
    uuid: '20270000-0000-4000-8000-000000000001',
    message: { role: 'user', content: [{ type: 'text', text: `Reply with exactly the word ${CONTROL} and nothing else.` }] },
    parent_tool_use_id: null,
    session_id: '',
  }) + '\n'
);
await untilResults(1, 120_000);
await sleep(1500);
// the composer's attachment-only shape: `userMessage` sends no text item at all
child.stdin.write(
  JSON.stringify({
    type: 'user',
    uuid: '20270000-0000-4000-8000-000000000002',
    message: {
      role: 'user',
      content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: tinyPng().toString('base64') } }],
    },
    parent_tool_use_id: null,
    session_id: '',
  }) + '\n'
);
await untilResults(2, 120_000);
await sleep(3000);

if (process.platform === 'win32' && child.pid) {
  spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
}
child.stdin.end();
child.kill();
await sleep(1000);

function findTranscript(id) {
  const root = path.join(os.homedir(), '.claude', 'projects');
  for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const f = path.join(root, dir.name, `${id}.jsonl`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}
const transcript = sessionId ? findTranscript(sessionId) : null;
const transcriptText = transcript ? fs.readFileSync(transcript, 'utf8') : '';
fs.writeFileSync(path.join(outDir, 'frames.json'), JSON.stringify(frames.map((f) => f.frame), null, 1));
fs.writeFileSync(path.join(outDir, 'transcript.jsonl'), transcriptText);

const kindsOf = (c) =>
  typeof c === 'string' ? 'string' : Array.isArray(c) ? c.map((x) => x && x.type).join(',') : '-';
const flagsOf = (o) =>
  Object.entries(o)
    .filter(([k]) => /^is[_A-Z]/.test(k))
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
    .join(' ');
const frameShape = ({ turn, frame: m }) => {
  if (m.type === 'stream_event') {
    const e = m.event ?? {};
    const cb = e.content_block ? `:${e.content_block.type}` : '';
    const d = e.delta ? `:${e.delta.type}` : '';
    return `t${turn} stream_event ${e.type}${cb}${d}`;
  }
  const msg = m.message;
  const extra =
    msg && typeof msg === 'object'
      ? ` kinds=[${kindsOf(msg.content)}] msgId=${!!msg.id}` +
        (Array.isArray(msg.content)
          ? ` thinkingLen=${msg.content.filter((x) => x?.type === 'thinking').map((x) => (x.thinking ?? '').length).join('/')}`
          : '')
      : '';
  return `t${turn} ${m.type}${m.subtype ? ':' + m.subtype : ''}${extra} uuid=${!!m.uuid} ${flagsOf(m)}`;
};
// consecutive stream_event deltas of one kind collapsed, so the shape reads
const shapes = [];
for (const f of frames) {
  const s = frameShape(f);
  const last = shapes[shapes.length - 1];
  if (last && last.s === s) last.n++;
  else shapes.push({ s, n: 1 });
}
const lineShapes = transcriptText
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => {
    let e;
    try {
      e = JSON.parse(l);
    } catch {
      return 'unparsable';
    }
    const msg = e.message;
    const k = msg && typeof msg === 'object' ? ` kinds=[${kindsOf(msg.content)}] msgId=${!!msg.id}` : '';
    const th =
      msg && Array.isArray(msg.content) && msg.content.some((x) => x?.type === 'thinking')
        ? ` thinkingLen=${msg.content.filter((x) => x?.type === 'thinking').map((x) => (x.thinking ?? '').length).join('/')}`
        : '';
    return `${e.type}${e.subtype ? ':' + e.subtype : ''}${k}${th} isMeta=${e.isMeta === undefined ? 'absent' : e.isMeta} uuid=${!!e.uuid} ${flagsOf(e)}`;
  });

const controlText = frames
  .map((f) => f.frame)
  .filter((m) => m.type === 'assistant')
  .flatMap((m) => (Array.isArray(m.message?.content) ? m.message.content : []))
  .filter((c) => c?.type === 'text')
  .map((c) => c.text)
  .join('');

const report = {
  cli: spawnSync(process.platform === 'win32' ? 'cmd.exe' : 'claude', process.platform === 'win32' ? ['/c', 'claude', '--version'] : ['--version'], { encoding: 'utf8' }).stdout.trim(),
  model,
  args: ARGS,
  sessionId,
  transcriptFound: !!transcript,
  results,
  controlWorked: controlText.includes(CONTROL),
  frames: shapes.map((x) => (x.n > 1 ? `${x.s} x${x.n}` : x.s)),
  transcriptLines: lineShapes,
  stderrTail: stderrChunks.join('').slice(-600),
};
process.stdout.write(JSON.stringify(report, null, 2) + '\n');

await sleep(800);
for (let i = 0; i < 6; i++) {
  try {
    fs.rmSync(cwd, { recursive: true, force: true });
  } catch {
    /* handle may linger */
  }
  if (!fs.existsSync(cwd)) break;
  await sleep(500);
}
if (fs.existsSync(cwd)) process.stderr.write(`!! temp cwd survived: ${cwd}\n`);
process.exit(0);

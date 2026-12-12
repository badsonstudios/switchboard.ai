// Issue 1809 probe: do control requests written the INSTANT the CLI is spawned
// take, and how long do their answers take?
//
// `start_session` with a model and effort sets both on a session that was
// spawned milliseconds earlier, then hands it its task. The effort contract
// (spike/findings/1115-effort.md) was measured on a cold session that had
// already answered something. This asks the binary on PATH, with no prompt
// (no turn, no cost):
//   1. set_model sonnet, written at once after spawn
//   2. apply_flag_settings {effortLevel: high}, written right behind it
//   3. get_settings, to read back what is applied
//   4. set_model with a name that does not exist: refused, or "success"?
//   5. get_settings again
import { spawn } from 'node:child_process';

const cwd = process.argv[2] || process.cwd();
const cli = process.argv[3] || 'claude';
const args = [
  '--output-format', 'stream-json', '--verbose',
  '--input-format', 'stream-json',
  '--permission-prompt-tool', 'stdio',
];
const t0 = Date.now();
const child = spawn(cli, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], shell: process.platform === 'win32' });
const ms = () => `${String(Date.now() - t0).padStart(5)}ms`;

let n = 0;
const sent = new Map();
const send = (request, note) => {
  const id = 'sb-' + ++n;
  sent.set(id, note);
  child.stdin.write(JSON.stringify({ type: 'control_request', request_id: id, request }) + '\n');
  console.log(`${ms()} -> ${note}`);
};

let buf = '';
let answered = 0;
child.stdout.on('data', (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.type !== 'control_response') continue;
    const r = m.response || {};
    const note = sent.get(r.request_id) ?? '??';
    const applied = r.response?.applied;
    const extra = applied ? ` applied=${JSON.stringify({ model: applied.model, effort: applied.effort })}` : '';
    const err = r.error ? ` error=${JSON.stringify(String(r.error).slice(0, 160))}` : '';
    console.log(`${ms()} <- ${note}: ${r.subtype}${extra}${err}`);
    answered++;
    if (answered === 3) {
      send({ subtype: 'set_model', model: 'no-such-model-1809' }, 'set_model no-such-model-1809');
      send({ subtype: 'get_settings' }, 'get_settings (after the unknown model)');
    }
    if (answered === 5) child.stdin.end();
  }
});
child.stderr.on('data', (d) => console.log(`${ms()} stderr: ${d.toString().trim().slice(0, 200)}`));
child.on('exit', (code) => { console.log(`${ms()} exit ${code}`); process.exit(0); });

// written at once: nothing has been read from the CLI yet
send({ subtype: 'set_model', model: 'sonnet' }, 'set_model sonnet');
send({ subtype: 'apply_flag_settings', settings: { effortLevel: 'high' } }, 'apply_flag_settings high');
send({ subtype: 'get_settings' }, 'get_settings');
setTimeout(() => { console.log(`${ms()} gave up`); child.kill(); }, 60_000);

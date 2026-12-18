// Issue 1962 probe: ONE real, interrupted turn against the PATH CLI, to see
//   1. the `Interrupt` hook fire for a stream-json `interrupt` control request
//      (source / reason / via), and when it lands against the turn's `result`;
//   2. that the CLI accepts a `--settings` hooks block with the `Interrupt` key
//      in the app's exec form (SessionStart / UserPromptSubmit / Stop firing
//      beside it is the proof);
//   3. what an interrupted turn's `result` says (`subtype`, `is_error`): the
//      app's turn-end `failed` flag is read off those two;
//   4. `fast_mode_state` / `fast_mode_disabled_reason` on `system:init` and
//      on the `result`, in an ordinary session (no fast mode opt-in, so no
//      usage credits).
//
// Usage: node probe1962.mjs <scratch-cwd> [model]
// Prints a timeline of frame TYPES and the named fields only. The prompt is a
// fixed one-liner and the turn is stopped at its first streamed delta, so it
// costs a few tokens. No conversation content is printed.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cwd = process.argv[2];
const model = process.argv[3];
if (!cwd) throw new Error('usage: node probe1962.mjs <scratch-cwd> [model]');
fs.mkdirSync(cwd, { recursive: true });

const hookLog = path.join(cwd, 'hooks.jsonl');
fs.rmSync(hookLog, { force: true });
const base = {
  type: 'command',
  timeout: 10,
  command: process.execPath,
  args: [path.join(here, 'record-hook.mjs'), hookLog],
};
// The app's shape (hook-listener.ts `buildHookSettings`, exec form): the
// status events, the two background ones async, and `Interrupt` synchronous.
const hooks = {};
for (const ev of ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Notification', 'SubagentStop', 'Stop']) {
  hooks[ev] = [{ hooks: [ev === 'PostToolUse' || ev === 'SubagentStop' ? { ...base, async: true } : base] }];
}
hooks.Interrupt = [{ hooks: [base] }];
const settingsPath = path.join(cwd, 'settings.json');
fs.writeFileSync(settingsPath, JSON.stringify({ hooks }, null, 2));

const args = [
  '--settings', settingsPath,
  '--output-format', 'stream-json',
  '--verbose',
  '--input-format', 'stream-json',
  '--permission-prompt-tool', 'stdio',
  '--replay-user-messages',
  '--include-partial-messages',
  '--permission-mode', 'default',
];
if (model) args.push('--model', model);

const cli = process.env.CLAUDE_CLI || 'claude';
const t0 = Date.now();
const ms = (t = Date.now()) => `${String(t - t0).padStart(6)}ms`;
const child = spawn(cli, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], shell: process.platform === 'win32' });

let interruptAt = 0;
let resultAt = 0;
const interrupt = (why) => {
  if (interruptAt) return;
  interruptAt = Date.now();
  child.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'sb-int-1', request: { subtype: 'interrupt' } }) + '\n');
  console.log(`${ms(interruptAt)} -> control_request interrupt (${why})`);
};

let buf = '';
let deltas = 0;
child.stdout.on('data', (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      console.log(`${ms()} <- (not json, ${line.length} bytes)`);
      continue;
    }
    if (m.type === 'stream_event') {
      const et = m.event?.type;
      if (et === 'content_block_delta') {
        deltas++;
        interrupt('first delta');
        continue; // deltas are content; counted, not printed
      }
      console.log(`${ms()} <- stream_event ${et}`);
      continue;
    }
    if (m.type === 'system' && m.subtype === 'init') {
      console.log(`${ms()} <- system:init claude_code_version=${m.claude_code_version} model=${m.model} fast_mode_state=${JSON.stringify(m.fast_mode_state)} fast_mode_disabled_reason=${JSON.stringify(m.fast_mode_disabled_reason)}`);
      continue;
    }
    if (m.type === 'result') {
      resultAt = Date.now();
      console.log(`${ms(resultAt)} <- result subtype=${m.subtype} is_error=${m.is_error} stop_reason=${JSON.stringify(m.stop_reason)} fast_mode_state=${JSON.stringify(m.fast_mode_state)} fast_mode_disabled_reason=${JSON.stringify(m.fast_mode_disabled_reason)} keys=${Object.keys(m).sort().join(',')}`);
      // give the un-awaited Interrupt hook time to land, then close
      setTimeout(() => child.stdin.end(), 5000);
      continue;
    }
    if (m.type === 'control_response') {
      const r = m.response || {};
      console.log(`${ms()} <- control_response ${r.request_id} ${r.subtype}${r.error ? ' error=' + String(r.error).slice(0, 120) : ''} ${r.response ? JSON.stringify(r.response).slice(0, 160) : ''}`);
      continue;
    }
    if (m.type === 'control_request') {
      console.log(`${ms()} <- control_request ${m.request?.subtype} (unexpected; not answered)`);
      continue;
    }
    console.log(`${ms()} <- ${m.type}${m.subtype ? ':' + m.subtype : ''}`);
  }
});
child.stderr.on('data', (d) => console.log(`${ms()} stderr: ${d.toString().trim().slice(0, 300)}`));
child.on('exit', (code) => {
  console.log(`${ms()} exit ${code}; content deltas seen: ${deltas}`);
  const lines = fs.existsSync(hookLog) ? fs.readFileSync(hookLog, 'utf8').trim().split('\n').filter(Boolean) : [];
  console.log(`--- hooks (${lines.length}) ---`);
  for (const l of lines) {
    const h = JSON.parse(l);
    const vsResult = resultAt ? ` (${h.at - resultAt >= 0 ? '+' : ''}${h.at - resultAt}ms vs result)` : '';
    const extra = h.event === 'Interrupt' ? ` source=${h.source} reason=${h.reason} via=${h.via} keys=${h.keys.join(',')}` : '';
    console.log(`${ms(h.born)} hook born, ${ms(h.at)} hook read: ${h.event}${extra}${vsResult}`);
  }
  process.exit(0);
});

child.stdin.write(
  JSON.stringify({
    type: 'user',
    message: { role: 'user', content: 'Write the numbers 1 to 200, one per line, nothing else. Do not use any tools.' },
  }) + '\n'
);
console.log(`${ms()} -> user prompt`);
// a turn that streams nothing for 30 s is stopped anyway
setTimeout(() => interrupt('30 s fallback'), 30_000);
setTimeout(() => {
  console.log(`${ms()} gave up`);
  child.kill();
}, 90_000);

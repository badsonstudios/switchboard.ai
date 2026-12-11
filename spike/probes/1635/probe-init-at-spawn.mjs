// #1635: is an `initialize` written the instant `spawn()` returns answered?
//
// The app's controls are built right after the spawn, and the option has to
// reach the CLI before the first prompt does (a second `initialize` after the
// session has initialised takes `promptSuggestions` only behind a gate). #760
// recorded "a control request at t=0 is silently lost"; this checks that
// claim for `initialize` itself. FREE: no prompt is sent, no model call.
//
// Usage: node spike/probes/1635/probe-init-at-spawn.mjs
import { spawn } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const NL = String.fromCharCode(10);
const CLI = join(homedir(), 'AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe');
const args = [
  '--output-format', 'stream-json',
  '--verbose',
  '--input-format', 'stream-json',
  '--permission-prompt-tool', 'stdio',
  '--replay-user-messages',
  '--include-partial-messages',
  '--model', 'haiku',
  '--permission-mode', 'default',
];
const t0 = Date.now();
const child = spawn(CLI, args, { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
child.stdin.write(
  JSON.stringify({ type: 'control_request', request_id: 'z-1', request: { subtype: 'initialize', promptSuggestions: true } }) + NL
);
console.log(`[${Date.now() - t0}ms] wrote initialize at spawn`);
let buf = '';
let answered = false;
child.stdout.on('data', (d) => {
  buf += d.toString('utf8');
  let i;
  while ((i = buf.indexOf(NL)) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    try {
      const m = JSON.parse(line);
      if (m.type === 'control_response' && m.response?.request_id === 'z-1') {
        answered = true;
        console.log(`[${Date.now() - t0}ms] answered: ${m.response.subtype}`);
        child.stdin.end();
      }
    } catch {
      /* not json */
    }
  }
});
child.on('exit', (code) => {
  console.log(`[${Date.now() - t0}ms] exit ${code}; answered=${answered}`);
  process.exit(0);
});
setTimeout(() => {
  console.log('timeout; answered=' + answered);
  child.kill();
}, 20000);

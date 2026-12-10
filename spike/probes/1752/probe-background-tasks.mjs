// #1752: which kinds of background work does the PATH CLI list in
// `system:background_tasks_changed`, and what does each entry carry?
//
// The app reduces that message to a count today (#1359). #1752 wants the
// DESCRIPTIONS too, to say "background" (not "waiting for you") on a session
// whose turn is over while something it started is still running. This probe
// sends one short prompt per mode and records every line the CLI writes, from
// the prompt until a while after the first `result`, so the capture shows:
//
//   - whether the work is listed at all, with which `task_type` and
//     `description`;
//   - when the list empties again;
//   - whether the CLI starts a NEW turn by itself when the work settles (the
//     "wakes the session" half of the acceptance list).
//
// Usage:
//   node spike/probes/1752/probe-background-tasks.mjs <mode>
//
//   bash     a `Bash` call with `run_in_background: true` (`sleep 20`)
//   monitor  a `Monitor` watching a short command that prints three ticks
//   wakeup   a pending `ScheduleWakeup` (60 s, the minimum the CLI accepts)
//
// The backgrounded SUBAGENT (`local_agent`) is not re-run: #1268's capture
// already has it (`spike/probes/1268/captures/subagent.json`).
//
// Same spawn as #1268's probe: the npm-global `claude.exe` directly, EXACTLY
// the stream flags `providers/claude.ts` pushes, `--model haiku`, a minted
// `--session-id` so the transcript can be removed, its own temp folder. Every
// `can_use_tool` is allowed (the probe is about what runs, not about asking).
// The child is killed at the end; check `claude agents --json` afterwards.
//
// Artifacts: spike/probes/1752/captures/<mode>.json
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NL = String.fromCharCode(10);
const HERE = dirname(fileURLToPath(import.meta.url));
const MODES = ['bash', 'monitor', 'wakeup'];
const mode = (process.argv[2] || '').toLowerCase();
if (!MODES.includes(mode)) {
  console.error('mode must be one of: ' + MODES.join(', '));
  process.exit(2);
}

const CLI = join(homedir(), 'AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe');
const PROJECTS = join(homedir(), '.claude', 'projects');

const STREAM_FLAGS = [
  '--output-format', 'stream-json',
  '--verbose',
  '--input-format', 'stream-json',
  '--permission-prompt-tool', 'stdio',
  '--replay-user-messages',
  '--include-partial-messages',
];

const sessionId = randomUUID();
const work = mkdtempSync(join(tmpdir(), 'sb1752-'));
const args = [...STREAM_FLAGS, '--model', 'haiku', '--permission-mode', 'default', '--session-id', sessionId];

const END_NOW = ' Then end your turn at once with a one-word reply. Do not wait for it, do not check on it, use no other tool.';
const PROMPTS = {
  bash: 'Use the Bash tool right now with run_in_background set to true to run exactly this command: sleep 20 && echo finished.' + END_NOW,
  monitor:
    'Use the Monitor tool right now to watch exactly this command: for i in 1 2 3; do sleep 5; echo tick $i; done' + END_NOW,
  wakeup:
    'Call the ScheduleWakeup tool right now with delaySeconds 60, reason "probe", and prompt "Reply with just the word WOKE and use no tools."' +
    END_NOW,
};
// how long to keep listening after the first `result`: long enough for the
// work to settle and for any turn it starts to end
const LISTEN_MS = { bash: 40000, monitor: 40000, wakeup: 90000 };

const t0 = Date.now();
const at = () => Date.now() - t0;
const record = {
  mode,
  cli: CLI,
  cliVersion: null,
  model: null,
  startedAt: new Date().toISOString(),
  lines: [],
  streamEvents: 0,
  results: [],
  stderr: [],
};

const child = spawn(CLI, args, { cwd: work, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
function send(o) {
  const line = JSON.stringify(o);
  record.lines.push({ dir: 'OUT', atMs: at(), msg: o });
  console.log(`[${at()}ms] OUT ${line.slice(0, 300)}`);
  child.stdin.write(line + NL);
}

let listening = false;
let buf = '';
child.stdout.on('data', (d) => {
  buf += d.toString('utf8');
  let i;
  while ((i = buf.indexOf(NL)) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      record.lines.push({ dir: 'IN', atMs: at(), raw: line.slice(0, 500) });
      continue;
    }
    if (m.type === 'stream_event') {
      record.streamEvents += 1;
      continue;
    }
    record.lines.push({ dir: 'IN', atMs: at(), msg: m });
    console.log(`[${at()}ms] IN  ${line.slice(0, 400)}`);
    if (m.type === 'system' && m.subtype === 'init') {
      record.cliVersion = m.claude_code_version || null;
      record.model = m.model || null;
    }
    if (m.type === 'control_request') {
      const req = m.request || {};
      const response =
        req.subtype === 'can_use_tool' ? { behavior: 'allow', updatedInput: req.input } : {};
      send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
      continue;
    }
    if (m.type === 'result') {
      record.results.push({ atMs: at(), subtype: m.subtype, result: String(m.result || '').slice(0, 200) });
      if (!listening) {
        listening = true;
        console.log(`[${at()}ms] first result; listening ${LISTEN_MS[mode]} ms more`);
        setTimeout(finish, LISTEN_MS[mode]);
      }
    }
  }
});
child.stderr.on('data', (d) => {
  const s = d.toString().trim();
  if (s) record.stderr.push({ atMs: at(), text: s.slice(0, 500) });
});
child.on('exit', (code, signal) => {
  record.exit = { code, signal, atMs: at() };
  console.log(`[${at()}ms] child exit ${code} ${signal}`);
});

let done = false;
function finish() {
  if (done) return;
  done = true;
  record.endedAt = new Date().toISOString();
  const out = join(HERE, 'captures');
  mkdirSync(out, { recursive: true });
  const file = join(out, `${mode}.json`);
  try {
    child.stdin.end();
  } catch {
    /* gone */
  }
  setTimeout(() => {
    try {
      child.kill();
    } catch {
      /* gone */
    }
    let removed = 0;
    try {
      for (const d of readdirSync(PROJECTS)) {
        const f = join(PROJECTS, d, `${sessionId}.jsonl`);
        if (existsSync(f)) {
          rmSync(f, { force: true });
          removed += 1;
        }
        const sub = join(PROJECTS, d, sessionId);
        if (existsSync(sub)) rmSync(sub, { recursive: true, force: true });
      }
    } catch {
      /* best effort */
    }
    setTimeout(() => {
      rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      const key = work.replace(/[^A-Za-z0-9]/g, '-');
      rmSync(join(PROJECTS, key), { recursive: true, force: true });
      rmSync(join(tmpdir(), 'claude', key), { recursive: true, force: true });
      record.cleanup = { transcriptsRemoved: removed };
      writeFileSync(file, JSON.stringify(record, null, 2));
      console.log('artifact:', file, 'transcripts removed:', removed);
      setTimeout(() => process.exit(0), 300);
    }, 1000);
  }, 1500);
}

setTimeout(() => {
  send({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text: PROMPTS[mode] }] },
    parent_tool_use_id: null,
    session_id: '',
  });
}, 1500);

// hard stop
setTimeout(() => {
  console.log('[probe] hard timeout');
  finish();
}, 180000);

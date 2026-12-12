// #1782: what does the PATH CLI do with `remote_control` on a stream-json
// session we host?
//
// The VS Code extension switches Remote Control on and off for a running
// session with `control_request {subtype:"remote_control", enabled, name?,
// reattach_session_id?, keep_session_on_exit?, work_secret?}` and reads
// `session_url` / `connect_url` / `bridge_epoch` / `bridge_session_id` off the
// answer. This probe measures, on a throwaway session with NO model turn:
//
//   basic  initialize (the remote_control_* keys, and whether `/remote-control`
//          is in the CLI's own command list) -> enable with a name -> every
//          frame for 20 s -> enable again (idempotent?) -> disable -> enable ->
//          end the session (stdin closed) with keep_session_on_exit unset.
//   keep   enable with keep_session_on_exit:true -> end the session; then a
//          SECOND process reattaches to the same remote session with
//          reattach_session_id and keep_session_on_exit:false, and ends —
//          which is also how the kept remote session is cleaned up.
//   noinit (issue 1847) enable IMMEDIATELY after spawn with NO `initialize`
//          and no wait, which is what the app does when it turns Remote
//          Control on by its setting on a session whose prompt suggestions are
//          off (the only thing that makes the app send `initialize`).
//          -> disable -> end.
//   busy   (issue 1847) the two other ways a session starts in the app:
//          A: enable and a USER MESSAGE written in the same tick (a session
//             started with a briefing), one short haiku turn, disable, end
//             keeping the transcript;
//          B: `--resume` of that conversation and enable at once (every card
//             after an app restart), disable, end, transcript removed.
//
// No `work_secret` is ever sent, so the CLI has nothing to refresh; if it asks
// anyway (`remote_control_work_secret`), the probe REFUSES with an error
// response, which is what the app will do, and records that it asked.
//
// SECRETS NEVER REACH THE CAPTURE. Every URL is reduced to its shape (scheme,
// host, path with id-like segments replaced), every key that smells of a
// secret is replaced with its length, and the remote ids are replaced with
// stable placeholders (<bridge-1>, <env-1>). stderr is redacted the same way.
//
// Same spawn as #1752's probe: the npm-global `claude.exe`, exactly the stream
// flags `providers/claude.ts` pushes, a minted `--session-id` so the local
// transcript can be removed, its own scratch folder under .claude/work_files.
//
// Usage: node spike/probes/1782/probe-remote-control.mjs <basic|keep>
// Artifacts: spike/probes/1782/captures/<mode>.json
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const NL = String.fromCharCode(10);
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const mode = (process.argv[2] || '').toLowerCase();
if (!['basic', 'keep', 'noinit', 'busy'].includes(mode)) {
  console.error('mode must be basic, keep, noinit or busy');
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
const NAME = 'sb-probe-1782';

// ── redaction ────────────────────────────────────────────────────────────────
const ids = new Map();
function placeholder(kind, value) {
  const k = kind + ':' + value;
  if (!ids.has(k)) ids.set(k, `<${kind}-${[...ids.keys()].filter((x) => x.startsWith(kind + ':')).length + 1}>`);
  return ids.get(k);
}
const SECRETISH = /secret|token|password|credential|authorization|cookie|api_?key/i;
function shapeUrl(u) {
  try {
    const url = new URL(u);
    const path = url.pathname
      .split('/')
      .map((seg) => (seg.length >= 12 || /\d{3,}/.test(seg) ? '<id>' : seg))
      .join('/');
    const q = [...url.searchParams.keys()].map((k) => `${k}=<redacted>`).join('&');
    return `${url.protocol}//${url.host}${path}${q ? '?' + q : ''}${url.hash ? '#<redacted>' : ''}`;
  } catch {
    return '<unparseable url>';
  }
}
function redactString(s) {
  return s
    .replace(/https?:\/\/[^\s"'<>]+/g, (m) => shapeUrl(m))
    .replace(/\b(session|cse|env|environment|bridge)_[A-Za-z0-9]{8,}\b/g, (m) => placeholder(m.split('_')[0], m));
}
function redact(v, key = '') {
  if (typeof v === 'string') {
    if (SECRETISH.test(key)) return `<redacted ${v.length} chars>`;
    if (key === 'bridge_session_id' || key === 'reattach_session_id') return placeholder('bridge', v);
    if (key === 'environment_id') return placeholder('env', v);
    return redactString(v);
  }
  if (Array.isArray(v)) return v.map((x) => redact(x, key));
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = redact(x, k);
    return o;
  }
  return v;
}

// ── one CLI process ──────────────────────────────────────────────────────────
const t0 = Date.now();
const at = () => Date.now() - t0;
const record = {
  mode,
  // without the home folder: the capture is committed
  cli: CLI.replace(homedir(), '~'),
  name: NAME,
  startedAt: new Date().toISOString(),
  processes: [],
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startProcess(label, opts = {}) {
  // `resume`: {sessionId, work} of an earlier process, reopened with --resume
  // in the same folder. `keep`: leave the transcript and folder for that.
  const sessionId = opts.resume?.sessionId ?? randomUUID();
  const work = opts.resume?.work ?? join(REPO, '.claude', 'work_files', `probe-1782-${label}-${sessionId.slice(0, 8)}`);
  mkdirSync(work, { recursive: true });
  const args = [
    ...STREAM_FLAGS,
    '--model', 'haiku',
    '--permission-mode', 'default',
    ...(opts.resume ? ['--resume', sessionId] : ['--session-id', sessionId]),
  ];
  const proc = { label, sessionId: '<local-session>', lines: [], stderr: [], streamEvents: 0, exit: null };
  record.processes.push(proc);
  const child = spawn(CLI, args, { cwd: work, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const waiting = new Map();
  let seq = 0;
  let exited;
  const exitedP = new Promise((r) => (exited = r));

  function write(o) {
    proc.lines.push({ dir: 'OUT', atMs: at(), msg: redact(o) });
    console.log(`[${at()}ms] ${label} OUT ${JSON.stringify(redact(o)).slice(0, 300)}`);
    child.stdin.write(JSON.stringify(o) + NL);
  }
  function request(body, timeoutMs = 60000) {
    const request_id = `sb-probe-${++seq}`;
    const sentAt = at();
    return new Promise((res) => {
      const timer = setTimeout(() => {
        waiting.delete(request_id);
        res({ timedOut: true, ms: at() - sentAt });
      }, timeoutMs);
      waiting.set(request_id, (resp) => {
        clearTimeout(timer);
        res({ ...resp, ms: at() - sentAt });
      });
      write({ type: 'control_request', request_id, request: body });
    });
  }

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
        proc.lines.push({ dir: 'IN', atMs: at(), raw: redactString(line.slice(0, 500)) });
        continue;
      }
      if (m.type === 'stream_event') {
        proc.streamEvents += 1;
        continue;
      }
      // the initialize answer is ~28 KB: keep only what this probe is about
      let kept = m;
      // `system:init` (a turn's first frame, `busy` mode) lists this machine's
      // tools, MCP servers, plugins, skills and memory folders. None of it is
      // about Remote Control, and the capture is committed: keep its shape only.
      if (m.type === 'system' && m.subtype === 'init') {
        kept = { type: 'system', subtype: 'init', '(trimmed by probe)': true, keys: Object.keys(m).sort() };
      }
      // a model turn's own frames: what was said is not what this measures
      if (m.type === 'assistant' || m.type === 'result' || m.type === 'rate_limit_event') {
        kept = { type: m.type, subtype: m.subtype, is_error: m.is_error, '(trimmed by probe)': true };
      }
      if (m.type === 'control_response' && m.response?.response?.commands) {
        const r = m.response.response;
        kept = {
          ...m,
          response: {
            ...m.response,
            response: {
              '(trimmed by probe)': true,
              keys: Object.keys(r),
              remote_control_keys: Object.fromEntries(Object.entries(r).filter(([k]) => k.startsWith('remote_control'))),
              commands_named_remote: (r.commands || []).filter((c) => /remote/i.test(c?.name || '')),
              commandCount: (r.commands || []).length,
            },
          },
        };
      }
      const red = redact(kept);
      proc.lines.push({ dir: 'IN', atMs: at(), msg: red });
      console.log(`[${at()}ms] ${label} IN  ${JSON.stringify(red).slice(0, 400)}`);
      if (m.type === 'control_response') {
        const id = m.response?.request_id;
        const w = waiting.get(id);
        if (w) {
          waiting.delete(id);
          w(m.response);
        }
        continue;
      }
      if (m.type === 'control_request') {
        const sub = m.request?.subtype;
        if (sub === 'can_use_tool') {
          write({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { behavior: 'deny', message: 'probe' } } });
        } else {
          // refuse cleanly, exactly as the app will
          write({
            type: 'control_response',
            response: { subtype: 'error', request_id: m.request_id, error: `switchboard probe does not answer ${sub}` },
          });
        }
      }
    }
  });
  child.stderr.on('data', (d) => {
    const s = d.toString().trim();
    if (s) proc.stderr.push({ atMs: at(), text: redactString(s.slice(0, 800)) });
  });
  child.on('exit', (code, signal) => {
    proc.exit = { code, signal, atMs: at() };
    console.log(`[${at()}ms] ${label} exit ${code} ${signal}`);
    exited();
  });

  async function end(graceMs = 20000) {
    const before = at();
    try {
      child.stdin.end();
    } catch {
      /* gone */
    }
    const t = await Promise.race([exitedP.then(() => 'exited'), sleep(graceMs).then(() => 'timeout')]);
    if (t === 'timeout') {
      proc.killedAfterGrace = true;
      try {
        child.kill();
      } catch {
        /* gone */
      }
      await Promise.race([exitedP, sleep(3000)]);
    }
    proc.endTookMs = at() - before;
    if (opts.keep) return;
    // local transcript + scratch folder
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
    await sleep(500);
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    proc.transcriptsRemoved = removed;
  }

  /** wait for an incoming frame of this type (the turn's `result`) */
  async function waitFor(type, timeoutMs = 90000) {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      const hit = proc.lines.find((l) => l.dir === 'IN' && l.msg?.type === type);
      if (hit) return hit.msg;
      await sleep(250);
    }
    return null;
  }
  return {
    request,
    end,
    write,
    waitFor,
    resumeInfo: { sessionId, work },
    mark: (note) => proc.lines.push({ dir: 'NOTE', atMs: at(), note }),
  };
}

function save() {
  record.endedAt = new Date().toISOString();
  const out = join(HERE, 'captures');
  mkdirSync(out, { recursive: true });
  const file = join(out, `${mode}.json`);
  writeFileSync(file, JSON.stringify(record, null, 2));
  console.log('artifact:', file);
}

const summary = (r) => JSON.stringify(redact(r)).slice(0, 600);

async function basic() {
  const p = startProcess('basic');
  await sleep(1500);
  const init = await p.request({ subtype: 'initialize' });
  console.log('initialize', init.subtype, init.ms + 'ms');

  p.mark('enable with a name');
  const on = await p.request({ subtype: 'remote_control', enabled: true, name: NAME });
  console.log('enable ->', summary(on));
  const bridge = on.response?.bridge_session_id;
  p.mark('listening 20 s');
  await sleep(20000);

  p.mark('enable again, same name (idempotent?)');
  const again = await p.request({ subtype: 'remote_control', enabled: true, name: NAME });
  console.log('enable again ->', summary(again));
  record.sameBridgeOnSecondEnable = !!bridge && again.response?.bridge_session_id === bridge;
  await sleep(3000);

  p.mark('disable');
  const off = await p.request({ subtype: 'remote_control', enabled: false });
  console.log('disable ->', summary(off));
  await sleep(8000);

  p.mark('disable again while already off');
  const offAgain = await p.request({ subtype: 'remote_control', enabled: false });
  console.log('disable again ->', summary(offAgain));

  p.mark('enable once more, then end the session with keep_session_on_exit unset');
  const on2 = await p.request({ subtype: 'remote_control', enabled: true, name: NAME });
  console.log('enable 2 ->', summary(on2));
  record.newBridgeAfterOffOn = !!bridge && !!on2.response?.bridge_session_id && on2.response.bridge_session_id !== bridge;
  await sleep(8000);
  p.mark('stdin closed');
  await p.end();
}

async function noinit() {
  const p = startProcess('noinit');
  p.mark('enable at once: no initialize, no wait');
  const on = await p.request({ subtype: 'remote_control', enabled: true, name: NAME });
  console.log('enable ->', summary(on));
  record.enabledWithoutInitialize = on.subtype === 'success' && !!on.response?.bridge_session_id;
  await sleep(4000);
  p.mark('disable');
  const off = await p.request({ subtype: 'remote_control', enabled: false });
  console.log('disable ->', summary(off));
  await sleep(3000);
  p.mark('stdin closed');
  await p.end();
}

async function busy() {
  const a = startProcess('busy-a', { keep: true });
  a.mark('enable and a user message in the same tick');
  const onP = a.request({ subtype: 'remote_control', enabled: true, name: NAME });
  a.write({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text: 'Reply with the single word ok.' }] },
  });
  const on = await onP;
  console.log('enable (with a prompt) ->', summary(on));
  record.enabledWithPromptAtOnce = on.subtype === 'success' && !!on.response?.bridge_session_id;
  const result = await a.waitFor('result');
  record.turnFinished = !!result && result.is_error !== true;
  console.log('turn result ->', result ? result.subtype : 'none');
  const off = await a.request({ subtype: 'remote_control', enabled: false });
  console.log('disable ->', summary(off));
  await sleep(2000);
  await a.end();

  await sleep(2000);
  const b = startProcess('busy-b', { resume: a.resumeInfo });
  b.mark('--resume, enable at once');
  const on2 = await b.request({ subtype: 'remote_control', enabled: true, name: NAME });
  console.log('enable (resumed) ->', summary(on2));
  record.enabledOnResumeAtOnce = on2.subtype === 'success' && !!on2.response?.bridge_session_id;
  await sleep(4000);
  const off2 = await b.request({ subtype: 'remote_control', enabled: false });
  console.log('disable ->', summary(off2));
  await sleep(2000);
  await b.end();
}

async function keep() {
  const a = startProcess('keep-a');
  await sleep(1500);
  a.mark('enable with keep_session_on_exit:true');
  const on = await a.request({ subtype: 'remote_control', enabled: true, name: NAME + '-keep', keep_session_on_exit: true });
  console.log('enable keep ->', summary(on));
  const bridge = on.response?.bridge_session_id;
  await sleep(8000);
  a.mark('stdin closed');
  await a.end();

  if (typeof bridge !== 'string') {
    record.reattach = 'skipped: no bridge_session_id';
    return;
  }
  await sleep(3000);
  const b = startProcess('keep-b');
  await sleep(1500);
  b.mark('reattach with keep_session_on_exit:false (also the cleanup of the kept session)');
  const re = await b.request({
    subtype: 'remote_control',
    enabled: true,
    name: NAME + '-keep',
    reattach_session_id: bridge,
    keep_session_on_exit: false,
  });
  console.log('reattach ->', summary(re));
  record.reattachSameBridge = re.response?.bridge_session_id === bridge;
  await sleep(8000);
  b.mark('disable');
  const off = await b.request({ subtype: 'remote_control', enabled: false });
  console.log('disable ->', summary(off));
  await sleep(3000);
  b.mark('stdin closed');
  await b.end();
}

const hard = setTimeout(() => {
  console.log('[probe] hard timeout');
  record.hardTimeout = true;
  save();
  process.exit(1);
}, 240000);

(mode === 'basic' ? basic() : mode === 'noinit' ? noinit() : mode === 'busy' ? busy() : keep())
  .catch((e) => {
    record.error = String(e && e.message);
  })
  .finally(() => {
    clearTimeout(hard);
    save();
    setTimeout(() => process.exit(0), 300);
  });

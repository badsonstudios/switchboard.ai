// #1635: does the PATH CLI emit `{type:"prompt_suggestion", suggestion}` after a
// turn when `initialize` asks for it, and when exactly?
//
// Read first (free): the PATH binary's own zod schema says the frame is
//   {type:"prompt_suggestion", suggestion, uuid, session_id, written_at?}
// "emitted after each turn when promptSuggestions is enabled", and the
// generator runs from the turn's `afterResult`. This probe measures it.
//
// Usage:
//   node spike/probes/1635/probe-prompt-suggestions.mjs on
//   node spike/probes/1635/probe-prompt-suggestions.mjs disabled
//
//   on        initialize {promptSuggestions:true}, then six one-line turns:
//               1 plain           (expected: none, "early_conversation")
//               2 plain           (expected: one, after `result`)
//               3 plain, paused   (set_prompt_suggestions_paused true first)
//               4 ends in a question to the user
//               5 interrupted mid-reply
//               6 asks for a tool; the permission request is DENIED
//             plus free checks: prompt_draft_activity (cold and between
//             turns) and set_prompt_suggestions_paused with a bad value.
//   disabled  the same initialize, but `--settings` carries
//             {"promptSuggestionEnabled": false}: two plain turns, then the
//             yes-or-no question that drew a suggestion in `on`. Does the
//             CLI honour the user's own switch by itself?
//
// Spawn: the npm-global `claude.exe` directly, EXACTLY the stream flags
// `providers/claude.ts` pushes, `--model haiku`, a minted `--session-id` so
// the transcript can be removed, a scratch folder under `.claude/work_files/`.
// `--permission-mode default` and prompts that give no reason to act (the
// permission turn is denied). The child is killed at the end; check
// `claude agents --json` afterwards.
//
// Artifact: spike/probes/1635/captures/<mode>.json (stream_event frames are
// counted, not stored; the initialize answer is reduced to its keys).
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { slim } from './slim.mjs';

const NL = String.fromCharCode(10);
const HERE = dirname(fileURLToPath(import.meta.url));
const mode = (process.argv[2] || '').toLowerCase();
if (mode !== 'on' && mode !== 'disabled') {
  console.error('mode must be one of: on, disabled');
  process.exit(2);
}

const CLI = join(homedir(), 'AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe');
const PROJECTS = join(homedir(), '.claude', 'projects');
const REPO = resolve(HERE, '..', '..', '..');
const work = join(REPO, '.claude', 'work_files', `probe-1635-${mode}`);
mkdirSync(work, { recursive: true });

const STREAM_FLAGS = [
  '--output-format', 'stream-json',
  '--verbose',
  '--input-format', 'stream-json',
  '--permission-prompt-tool', 'stdio',
  '--replay-user-messages',
  '--include-partial-messages',
];

const sessionId = randomUUID();
const args = [...STREAM_FLAGS, '--model', 'haiku', '--permission-mode', 'default', '--session-id', sessionId];
if (mode === 'disabled') {
  const settingsFile = join(work, 'settings.json');
  writeFileSync(settingsFile, JSON.stringify({ promptSuggestionEnabled: false }));
  args.push('--settings', settingsFile);
}

const t0 = Date.now();
const at = () => Date.now() - t0;
const record = {
  mode,
  cliVersion: null,
  model: null,
  startedAt: new Date().toISOString(),
  steps: [],
  lines: [],
  streamEvents: 0,
  stderr: [],
};

const child = spawn(CLI, args, { cwd: work, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
function send(o) {
  const line = JSON.stringify(o);
  record.lines.push({ dir: 'OUT', atMs: at(), msg: o });
  console.log(`[${at()}ms] OUT ${line.slice(0, 300)}`);
  child.stdin.write(line + NL);
}

// ── waiting on frames ─────────────────────────────────────────────────────
const waiters = [];
function waitFor(pred, ms, label) {
  return new Promise((res) => {
    const w = { pred, res, timer: null };
    w.timer = setTimeout(() => {
      waiters.splice(waiters.indexOf(w), 1);
      console.log(`[${at()}ms] (no ${label} within ${ms} ms)`);
      res(null);
    }, ms);
    waiters.push(w);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let seq = 0;
async function control(request) {
  const id = `p-${++seq}`;
  send({ type: 'control_request', request_id: id, request });
  const reply = await waitFor(
    (m) => m.type === 'control_response' && m.response && m.response.request_id === id,
    10000,
    `answer to ${request.subtype}`
  );
  return reply ? reply.response : null;
}

let denyNextPermission = false;
let interruptOnFirstText = false;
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
      if (interruptOnFirstText && m.event && m.event.type === 'content_block_delta') {
        interruptOnFirstText = false;
        send({ type: 'control_request', request_id: `p-int-${++seq}`, request: { subtype: 'interrupt' } });
      }
      continue;
    }
    record.lines.push({ dir: 'IN', atMs: at(), msg: slim(m) });
    console.log(`[${at()}ms] IN  ${line.slice(0, 300)}`);
    if (m.type === 'system' && m.subtype === 'init') {
      record.cliVersion = m.claude_code_version || null;
      record.model = m.model || null;
    }
    if (m.type === 'control_request') {
      const req = m.request || {};
      if (req.subtype === 'can_use_tool') {
        const response = denyNextPermission
          ? { behavior: 'deny', message: 'The probe declines; reply with the word ok and stop.' }
          : { behavior: 'allow', updatedInput: req.input };
        send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
      } else {
        send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
      }
    }
    for (const w of [...waiters]) {
      if (w.pred(m)) {
        clearTimeout(w.timer);
        waiters.splice(waiters.indexOf(w), 1);
        w.res(m);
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

/** One turn: send, wait for `result`, then listen for a suggestion. */
async function turn(label, text, listenMs) {
  const sentAt = at();
  send({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text }] },
    parent_tool_use_id: null,
    session_id: '',
    uuid: randomUUID(),
  });
  // a suggestion that beats the result counts too: listen from the send
  const suggestion = waitFor((m) => m.type === 'prompt_suggestion', 90000 + listenMs, `${label} suggestion`);
  const result = await waitFor((m) => m.type === 'result', 90000, `${label} result`);
  const resultAt = at();
  const s = await Promise.race([suggestion, sleep(listenMs).then(() => 'none')]);
  const step = {
    label,
    sentAtMs: sentAt,
    resultAtMs: result ? resultAt : null,
    resultSubtype: result ? result.subtype : null,
    resultText: result ? String(result.result || '').slice(0, 160) : null,
    suggestion: s && s !== 'none' ? s : null,
    suggestionAtMs: s && s !== 'none' ? at() : null,
  };
  if (step.suggestion) step.msAfterResult = step.suggestionAtMs - (step.resultAtMs ?? step.suggestionAtMs);
  record.steps.push(step);
  console.log(`[${at()}ms] STEP ${JSON.stringify(step).slice(0, 400)}`);
  return step;
}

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
    record.cleanup = { transcriptsRemoved: removed };
    writeFileSync(file, JSON.stringify(record, null, 2));
    console.log('artifact:', file, 'transcripts removed:', removed);
    setTimeout(() => process.exit(0), 300);
  }, 1500);
}

async function main() {
  // #760: a control request written at t=0 is silently lost
  await sleep(1500);
  const draftCold = await control({ subtype: 'prompt_draft_activity' });
  record.steps.push({ label: 'prompt_draft_activity before initialize', reply: draftCold });
  const init = await control({ subtype: 'initialize', promptSuggestions: true });
  record.steps.push({ label: 'initialize', ok: init ? init.subtype : null, error: init?.error ?? null });

  await turn('1 plain', 'Reply with just the word: one.', 15000);
  await turn('2 plain', 'Reply with just the word: two.', 25000);
  if (mode === 'disabled') {
    // the `on` run's turn 2 drew no suggestion and made no extra model call
    // (its cache was still cold), so ask for the turn that drew one there
    await turn('3 ends in a question', 'Ask me one short yes-or-no question and say nothing else.', 25000);
    return finish();
  }

  const draft = await control({ subtype: 'prompt_draft_activity' });
  record.steps.push({ label: 'prompt_draft_activity between turns', reply: draft });
  const bad = await control({ subtype: 'set_prompt_suggestions_paused', paused: 'yes' });
  record.steps.push({ label: 'paused with a non-boolean', reply: bad });
  const pause = await control({ subtype: 'set_prompt_suggestions_paused', paused: true });
  record.steps.push({ label: 'paused true', reply: pause });
  await turn('3 plain, paused', 'Reply with just the word: three.', 20000);
  const resume = await control({ subtype: 'set_prompt_suggestions_paused', paused: false });
  record.steps.push({ label: 'paused false', reply: resume });

  await turn('4 ends in a question', 'Ask me one short yes-or-no question and say nothing else.', 25000);

  interruptOnFirstText = true;
  await turn('5 interrupted', 'Count from 1 to 300 in words, one per line.', 20000);

  denyNextPermission = true;
  await turn(
    '6 permission denied',
    'Use the Write tool to create a file named a.txt containing the word hi. Nothing else.',
    20000
  );
  finish();
}

main().catch((e) => {
  console.error(e);
  finish();
});
setTimeout(() => {
  console.log('[probe] hard timeout');
  finish();
}, 600000);

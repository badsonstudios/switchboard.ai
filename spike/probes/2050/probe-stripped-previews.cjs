// Issue 2050: does the CLI accept an AskUserQuestion answer whose questions
// come back with the option PREVIEWS stripped?
//
// Why it matters: the answer carries the CLI's own input back on
// `updatedInput`, previews included, and main caps that payload at 128 KB
// (`MAX_UPDATED_INPUT_BYTES`, src/main/sessions/stream-permissions.ts). A
// question whose previews alone pass the cap could never be answered.
//
// What reading the CLI said first (the 2.1.332 binary bundled with the VS Code
// extension still carries source; the PATH 2.1.352 binary is bytecode and only
// its string pool greps, where the same rule names appear): the tool has a
// card-answer admitter that refuses an answer which CHANGES a field the card
// showed ("changed_shown_field"), with one written exception for `questions`
// — an option sent back WITHOUT a `preview` key is compared against the shown
// option with its preview removed. So stripping should be admitted, and
// altering a preview should not. This probe measures both on the PATH CLI.
//
// Usage:
//   node probe-stripped-previews.cjs <mode>
//
//   full      the input sent back verbatim, previews and all (the control)
//   stripped  every option's `preview` key deleted
//   changed   the first preview ALTERED, not stripped (proves the check is live)
//
// Haiku, one short turn per mode. Artifacts: ../../findings/artifacts/2050/
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MODES = ['full', 'stripped', 'changed'];
const mode = (process.argv[2] || '').toLowerCase();
if (!MODES.includes(mode)) {
  console.error('mode must be one of: ' + MODES.join(', '));
  process.exit(2);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-probe-2050-'));
const outDir = path.join(__dirname, '..', '..', 'findings', 'artifacts', '2050');
fs.mkdirSync(outDir, { recursive: true });

// A clean environment: an inherited CLAUDECODE / CLAUDE_CODE_* variable from the
// session running this probe is one of S-09's four false negatives.
const env = {};
for (const [k, v] of Object.entries(process.env)) {
  if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_')) continue;
  env[k] = v;
}
// The host opt-in that makes the CLI offer `preview` to the model at all
// (`src/main/providers/claude.ts`).
env.CLAUDE_CODE_QUESTION_PREVIEW_FORMAT = 'markdown';

const cli = process.env.SB_CLAUDE || 'claude.cmd';
const args = [
  '--output-format', 'stream-json',
  '--verbose',
  '--input-format', 'stream-json',
  '--permission-prompt-tool', 'stdio',
  '--model', 'haiku',
];
const isCmd = process.platform === 'win32' && cli.toLowerCase().endsWith('.cmd');
const proc = spawn(isCmd ? 'cmd.exe' : cli, isCmd ? ['/c', cli, ...args] : args, {
  cwd: work, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env,
});

const record = {
  mode,
  cli,
  cliVersion: null,
  startedAt: new Date().toISOString(),
  askInput: null,
  ourResponse: null,
  toolResults: [],
  assistantText: [],
  result: null,
  stderr: [],
};

function send(o) { proc.stdin.write(JSON.stringify(o) + '\n'); }

function withoutPreviews(input) {
  return {
    ...input,
    questions: input.questions.map((q) => ({
      ...q,
      options: q.options.map((o) => {
        const rest = { ...o };
        delete rest.preview;
        return rest;
      }),
    })),
  };
}

function withFirstPreviewChanged(input) {
  let done = false;
  return {
    ...input,
    questions: input.questions.map((q) => ({
      ...q,
      options: q.options.map((o) => {
        if (done || typeof o.preview !== 'string') return o;
        done = true;
        return { ...o, preview: o.preview + '\nPROBE-ALTERED' };
      }),
    })),
  };
}

let asked = 0;
let buf = '';
proc.stdout.on('data', (d) => {
  buf += d.toString('utf8');
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }

    if (m.type === 'system' && m.subtype === 'init') {
      record.cliVersion = m.claude_code_version || m.version || null;
      continue;
    }
    if (m.type === 'control_request') {
      const req = m.request || {};
      if (req.subtype !== 'can_use_tool') {
        send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
        continue;
      }
      asked += 1;
      if (req.tool_name !== 'AskUserQuestion' || asked > 1) {
        send({
          type: 'control_response',
          response: { subtype: 'success', request_id: m.request_id, response: { behavior: 'deny', message: 'Probe: not needed.' } },
        });
        continue;
      }
      const input = req.input || {};
      record.askInput = input;
      const q1 = input.questions[0];
      const answers = { [q1.question]: q1.options[0].label };
      const base = mode === 'stripped' ? withoutPreviews(input) : mode === 'changed' ? withFirstPreviewChanged(input) : input;
      const response = { behavior: 'allow', updatedInput: { ...base, answers } };
      record.ourResponse = response;
      record.previewsInAsk = input.questions.flatMap((q) => q.options).filter((o) => typeof o.preview === 'string').length;
      record.previewsInAnswer = response.updatedInput.questions.flatMap((q) => q.options).filter((o) => typeof o.preview === 'string').length;
      console.log('--> previews asked', record.previewsInAsk, 'sent back', record.previewsInAnswer);
      send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
      continue;
    }
    if (m.type === 'assistant') {
      for (const c of (m.message && m.message.content) || []) {
        if (c.type === 'text' && c.text.trim()) record.assistantText.push(c.text);
      }
      continue;
    }
    if (m.type === 'user') {
      for (const c of (m.message && m.message.content) || []) {
        if (c.type === 'tool_result') {
          record.toolResults.push(c);
          console.log('[tool_result]', JSON.stringify(c).slice(0, 1500));
        }
      }
      continue;
    }
    if (m.type === 'result') {
      record.result = { subtype: m.subtype, is_error: m.is_error, duration_ms: m.duration_ms };
      finish();
    }
  }
});
proc.stderr.on('data', (d) => {
  const s = d.toString().trim();
  if (s) record.stderr.push(s.slice(0, 500));
});

let done = false;
function finish() {
  if (done) return;
  done = true;
  record.endedAt = new Date().toISOString();
  const file = path.join(outDir, `stripped-previews-${mode}.json`);
  fs.writeFileSync(file, JSON.stringify(record, null, 2));
  console.log('artifact:', file, 'tool_results:', record.toolResults.length);
  proc.stdin.end();
  proc.kill();
  setTimeout(() => process.exit(0), 500);
}

const PROMPT = [
  'Use the AskUserQuestion tool right now, before anything else, to ask me ONE question:',
  'which greeting I prefer for a README, with exactly two options, "Formal" and "Casual".',
  'Give EACH option a short markdown preview showing a three-line example README greeting.',
  'Then, in one sentence, tell me what I answered. Do not use any other tool.',
].join(' ');

setTimeout(() => {
  send({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text: PROMPT }] },
    parent_tool_use_id: null,
    session_id: '',
  });
}, 1500);

setTimeout(() => { console.log('[probe] timeout'); finish(); }, 150000);

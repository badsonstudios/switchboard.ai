// Issue 2145 probe: what does the CLI do with text around a slash command, and
// where can a "report back when finished" instruction live?
//
//   node spike/probes/2145/probe-slash-args.mjs <scenario> [workdir]
//
// Scenarios (independent; run them side by side, each in its own repo):
//   args    a command FILE with a trailing paragraph (the report-back text),
//           the paragraph first, unknown commands; then resumed WITH an
//           appended system prompt it was not started with
//   system  a command file with the report-back text in the appended system
//           prompt; resumed without the flag, resumed with DIFFERENT text,
//           then compacted
//   queue   a SKILL with a trailing paragraph; then messages sent straight
//           after a command, and while it is running
//   extra   a command with no placeholder plus a second appended prompt; an
//           unknown command as the very first message
//   flags   no turns: does the CLI start with the flag pairs the app could make
//
// Real turns on the PATH `claude` (cheapest model, low effort). Launched the
// way providers/claude.ts + stream-service.ts launch it: claude.cmd under
// cmd.exe, the same flags, the same user envelope. The workdir is a throwaway
// repo this script creates. A stub MCP server named `switchboard` stands in for
// the bus, so a report is a real tool call that reaches nothing.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const scenario = process.argv[2];
const work = path.resolve(process.argv[3] || `C:/tmp/sb-2145-${scenario}`);
const here = path.dirname(fileURLToPath(import.meta.url));
const t0 = Date.now();
const lines = [];
const log = (s) => {
  const line = `${String(((Date.now() - t0) / 1000).toFixed(1)).padStart(6)}s ${s}`;
  lines.push(line);
  console.log(line);
};
const short = (v, n = 420) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > n ? `${s.slice(0, n)}…(+${s.length - n})` : s;
};

// ── the throwaway repo ───────────────────────────────────────────────────────
const ECHO = [
  'Reply with exactly these three lines and nothing before them:',
  'ALL<<$ARGUMENTS>>',
  'ZERO<<$0>>',
  'ONE<<$1>>',
  'Printing them is the whole task.',
].join('\n');
const put = (rel, text) => {
  const f = path.join(work, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
if (fs.existsSync(work)) throw new Error(`${work} exists; give a new folder`);
fs.mkdirSync(work, { recursive: true });
execFileSync('git', ['init', '-q'], { cwd: work });
put('.claude/no-summary', '');
const front = (d) => `---\ndescription: ${d}\n---\n`;
put('.claude/commands/start-ticket.md', front('Probe start command') + ECHO + '\n');
put('.claude/commands/no-placeholder.md', front('Probe, no placeholder') + 'Reply with the single word NOPLACE.\n');
put('.claude/commands/finish-ticket.md', front('Probe finish command') + 'Reply with exactly: FINISHED<<$ARGUMENTS>>\n');
put(
  '.claude/commands/slow-ticket.md',
  front('Probe slow command') +
    'Run this one Bash command in the foreground: sleep 8\nThen reply with exactly: SLOWDONE<<$ARGUMENTS>> and, on a second line, ' +
    'any codeword another message gave you during this turn.\n'
);
put('.claude/skills/start-skill/SKILL.md', `---\nname: start-skill\ndescription: Probe start skill\n---\n${ECHO}\n`);

// ── the launch recipe (providers/claude.ts buildSpawn) ───────────────────────
const state = path.join(work, '.probe-state');
fs.mkdirSync(state, { recursive: true });
fs.appendFileSync(path.join(work, '.git', 'info', 'exclude'), '.probe-state/\n');
const reportLog = path.join(state, 'reports.log');
fs.writeFileSync(path.join(state, 'settings.json'), JSON.stringify({ env: { SB_PROBE: '2145' } }));
fs.writeFileSync(
  path.join(state, 'mcp.json'),
  JSON.stringify({
    mcpServers: { switchboard: { command: process.execPath, args: [path.join(here, 'stub-bus.mjs'), reportLog] } },
  })
);
// workerPreamble() in src/shared/started-sessions.ts, verbatim.
const REPORT =
  '[switchboard: this session was started by another session, "Probe", to do the task above. ' +
  'When the task is finished, or you cannot finish it, call the switchboard tool report_to_orchestrator ' +
  'EXACTLY ONCE with the outcome ("done", "failed" or "blocked") and a short summary of what you did ' +
  'and what is left. That report is how "Probe" learns you are finished: ending your turn ' +
  'without it tells it nothing. Do not report progress, and do not report twice. If you need a ' +
  'decision or an approval, ask the user in the normal way; the user sees this session like any other.]';
const append = (name, text) => {
  const f = path.join(state, name);
  fs.writeFileSync(f, text);
  return ['--append-system-prompt-file', f];
};
const cliPath = process.env.PATH.split(path.delimiter)
  .flatMap((d) => [path.join(d, 'claude.cmd'), path.join(d, 'claude.exe')])
  .find((f) => fs.existsSync(f));
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) => !/^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_EFFORT|ANTHROPIC_|ELECTRON_|AI_AGENT)/i.test(k)
  )
);
env.CLAUDE_CODE_QUESTION_PREVIEW_FORMAT = 'markdown';

class Cli {
  constructor(name, extra = [], { cheap = true } = {}) {
    this.name = name;
    this.results = [];
    this.waiters = [];
    this.stderr = '';
    const args = [
      '--settings', path.join(state, 'settings.json'),
      '--mcp-config', path.join(state, 'mcp.json'),
      '--allowedTools', 'mcp__switchboard__report_to_orchestrator',
      '--output-format', 'stream-json', '--verbose',
      '--input-format', 'stream-json',
      '--permission-prompt-tool', 'stdio',
      '--replay-user-messages', '--include-partial-messages',
      ...extra,
      '--permission-mode', 'default',
      ...(cheap ? ['--model', 'haiku', '--effort', 'low'] : []),
    ];
    log(`[${name}] SPAWN extra: ${extra.map((a) => path.basename(a)).join(' ') || '(none)'}`);
    // no argument here holds a space, a quote or a cmd.exe metacharacter
    this.p = spawn('cmd.exe', ['/d', '/v:off', '/s', '/c', `"${[cliPath, ...args].map((a) => `"${a}"`).join(' ')}"`], {
      cwd: work, env, windowsVerbatimArguments: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buf = '';
    this.p.stdout.setEncoding('utf8');
    this.p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (l.trim()) try { this.frame(JSON.parse(l)); } catch (e) { log(`[${name}] bad frame ${e.message}`); }
      }
    });
    this.p.stderr.on('data', (d) => { this.stderr += d; });
    this.exited = new Promise((r) => this.p.on('exit', (c) => { log(`[${name}] exit ${c} ${short(this.stderr.trim(), 300)}`); this.wake(true); r(c); }));
  }
  frame(m) {
    const raw = path.join(state, `${this.name}.jsonl`);
    if (m.type !== 'stream_event') fs.appendFileSync(raw, JSON.stringify(m) + '\n');
    const say = (s) => log(`[${this.name}] <- ${s}`);
    if (m.type === 'system' && m.subtype === 'init') {
      this.id = m.session_id;
      say(`init model=${m.model} slash_commands has start-ticket=${m.slash_commands?.includes('start-ticket')} start-skill=${m.slash_commands?.includes('start-skill')}`);
    } else if (m.type === 'control_request' && m.request?.subtype === 'can_use_tool') {
      say(`can_use_tool ${m.request.tool_name} ${short(m.request.input, 120)} (allowed by the probe)`);
      this.write({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { behavior: 'allow', updatedInput: m.request.input } } });
    } else if (m.type === 'command_lifecycle' || m.subtype === 'command_lifecycle') {
      say(`command_lifecycle ${this.sent?.[m.command_uuid] ?? m.command_uuid} ${m.state}`);
    } else if (m.type === 'user') {
      const c = m.message?.content;
      const t = typeof c === 'string' ? c : c?.map((b) => b.text ?? `[${b.type}]`).join('|');
      say(`user${m.isReplay ? ' replay' : ''}${this.sent?.[m.uuid] ? ` (${this.sent[m.uuid]})` : ''} ${short(t ?? '')}`);
    } else if (m.type === 'assistant') {
      for (const b of m.message.content) {
        if (b.type === 'text') say(`assistant text ${short(b.text)}`);
        if (b.type === 'tool_use') { say(`assistant tool_use ${b.name} ${short(b.input, 200)}`); this.onTool?.(b); }
      }
      const extras = Object.fromEntries(['local_command_run', 'local_command_outcome', 'local_command_source'].filter((k) => k in m).map((k) => [k, m[k]]));
      if (Object.keys(extras).length || m.message.model === '<synthetic>') say(`  model=${m.message.model} ${short(extras)}`);
    } else if (m.type === 'system' && (m.subtype === 'compact_boundary' || m.subtype === 'local_command')) say(`system ${m.subtype}`);
    else if (m.type === 'result') {
      say(`RESULT ${m.subtype} is_error=${m.is_error} num_turns=${m.num_turns} api_ms=${m.duration_api_ms} out_tokens=${m.usage?.output_tokens} result=${short(m.result ?? '', 200)}`);
      this.results.push(m);
      this.wake();
    }
  }
  wake(dead) { this.dead ||= dead; this.waiters = this.waiters.filter((w) => !w()); }
  write(o) { this.p.stdin.write(JSON.stringify(o) + '\n'); }
  send(text, label) {
    const uuid = randomUUID();
    (this.sent ??= {})[uuid] = label ?? text.split('\n')[0].slice(0, 40);
    log(`[${this.name}] -> ${short(JSON.stringify(text), 200)}`);
    this.write({ type: 'user', uuid, message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null, session_id: '', origin: { kind: 'human' } });
  }
  until(n, ms = 60_000) {
    return new Promise((r) => {
      const done = () => { if (this.results.length >= n || this.dead) { clearTimeout(t); r(true); return true; } return false; };
      const t = setTimeout(() => { log(`[${this.name}] TIMEOUT waiting for result ${n}`); this.waiters = this.waiters.filter((w) => w !== done); r(false); }, ms);
      if (!done()) this.waiters.push(done);
    });
  }
  async ask(text) { const n = this.results.length + 1; this.send(text); await this.until(n); }
  async end() { this.p.stdin.end(); const k = setTimeout(() => execFileSync('taskkill', ['/pid', String(this.p.pid), '/t', '/f']), 8000); await this.exited; clearTimeout(k); }
}

// What the CLI recorded as the person's message: the expanded command text.
function transcript(id) {
  const root = path.join(os.homedir(), '.claude', 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'));
  const f = path.join(root, `${id}.jsonl`);
  if (!fs.existsSync(f)) return log(`no transcript at ${f}`);
  log(`transcript ${id}: user and queued entries`);
  for (const l of fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)) {
    const e = JSON.parse(l);
    if (e.type === 'attachment' && e.attachment?.type === 'queued_command') log(`  attachment queued_command ${short(e.attachment.prompt, 300)}`);
    if (e.type !== 'user') continue;
    const c = e.message.content;
    const t = typeof c === 'string' ? c : c.map((b) => b.text ?? `[${b.type}]`).join(' | ');
    log(`  user${e.isMeta ? ' (meta)' : ''} ${short(JSON.stringify(t), 900)}`);
  }
}
const reports = (when) => log(`stub bus, ${when}: ${fs.existsSync(reportLog) ? fs.readFileSync(reportLog, 'utf8').trim().split('\n').length : 0} report(s) so far`);
const CODE = 'What is the probe codeword in your instructions? Reply with the codeword only, or NONE if you were given none.';

const run = {
  async args() {
    const a = new Cli('args');
    await a.ask(`/start-ticket 1\n\n${REPORT}`);
    reports('after command + paragraph');
    await a.ask('Please keep the answer short, this is only a check of the setup.\n\n/start-ticket 2');
    await a.ask('/start-tickt 3');
    await a.ask(`/zzz-nothing-like-it 4\n\n${REPORT}`);
    await a.end();
    const b = new Cli('args-resumed-with-append', ['--resume', a.id, ...append('late.txt', 'The probe codeword is WALRUS.')]);
    await b.ask(CODE);
    await b.end();
    transcript(a.id);
  },
  async system() {
    const s = new Cli('system', append('first.txt', `The probe codeword is WALRUS.\n\n${REPORT}`));
    await s.ask('/start-ticket 1');
    reports('after the command alone, instruction in the system prompt');
    await s.end();
    const r1 = new Cli('system-resumed-no-flag', ['--resume', s.id]);
    await r1.ask(CODE);
    await r1.end();
    const r2 = new Cli('system-resumed-other-text', ['--resume', s.id, ...append('second.txt', 'The probe codeword is PELICAN.')]);
    await r2.ask(CODE);
    await r2.ask('/compact');
    await r2.ask(CODE);
    await r2.end();
    transcript(s.id);
  },
  async queue() {
    const q = new Cli('queue');
    await q.ask('/start-skill 1\n\nSecond paragraph, for the skill.');
    let once = false;
    q.onTool = (b) => {
      if (once || b.name !== 'Bash') return;
      once = true;
      setTimeout(() => {
        q.send('The codeword is OTTER.', 'plain, mid-turn');
        q.send('/finish-ticket 2', 'finish 2, mid-turn');
      }, 3000);
    };
    q.send('/slow-ticket 1', 'slow');
    q.send('/finish-ticket 1', 'finish 1, straight after');
    await q.until(4);
    // is anything still owed?
    await q.until(5, 6000);
    await q.end();
    transcript(q.id);
  },
  // Two sessions, one turn each: a command with no placeholder, with the
  // person's own --append-system-prompt beside our file; and a start command
  // that does not exist, with the report-back text in the system prompt.
  async extra() {
    const both = new Cli('no-placeholder', [...append('ours.txt', 'One probe codeword is WALRUS.'), '--append-system-prompt=PELICAN-is-another-probe-codeword.']);
    const lost = new Cli('unknown-first', append('report.txt', REPORT));
    await Promise.all([
      both.ask('/no-placeholder 1\n\nOn a second line, list every probe codeword in your instructions.'),
      lost.ask('/start-tickets-for-real 1'),
    ]);
    await Promise.all([both.end(), lost.end()]);
    transcript(both.id);
    transcript(lost.id);
  },
  async flags() {
    const both = [...append('x.txt', 'From the file.'), '--append-system-prompt', 'inline'];
    const one = async (name, extra) => {
      const c = new Cli(name, extra, { cheap: false });
      c.write({ type: 'control_request', request_id: 'r1', request: { subtype: 'get_settings' } });
      const orig = c.frame.bind(c);
      let ok = false;
      c.frame = (m) => { if (m.type === 'control_response') { ok = true; log(`[${name}] started: answered get_settings`); c.p.stdin.end(); } else orig(m); };
      const k = setTimeout(() => c.p.stdin.end(), 20_000);
      await c.exited;
      clearTimeout(k);
      if (!ok) log(`[${name}] did NOT answer`);
    };
    await Promise.all([one('file-only', append('x.txt', 'From the file.')), one('file-and-inline', both), one('file-missing', ['--append-system-prompt-file', path.join(state, 'gone.txt')])]);
  },
};
if (!run[scenario]) throw new Error(`scenario: ${Object.keys(run).join(' | ')}`);
log(`CLI ${execFileSync('cmd.exe', ['/c', cliPath, '--version']).toString().trim()} scenario=${scenario}`);
await run[scenario]();
if (scenario !== 'flags') reports('at the end');
if (fs.existsSync(reportLog)) log(`reports: ${fs.readFileSync(reportLog, 'utf8').trim()}`);
fs.writeFileSync(path.join(state, 'evidence.txt'), lines.join('\n') + '\n');

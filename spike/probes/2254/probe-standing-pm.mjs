// Issue 2254 probe: a standing PM that is typed a second job while it runs one,
// and one whose conversation was cleared.
//
//   node spike/probes/2254/probe-standing-pm.mjs <new work folder> <scenario> [model] [effort]
//
// Scenarios:
//   bare   the first run: the scratch project has tickets and no code (5 turns)
//   busy   a second job while two worker sessions run, then a clear, then a
//          report as the first thing the empty conversation hears (3 turns)
//   old    no standing text in the system prompt, as in a conversation from
//          before it; told by the UserPromptSubmit hook instead (1 turn)
//
// Real turns on the PATH `claude`, launched as providers/claude.ts launches it.
// The words under test are the app's own, bundled from src/ (stub-board.ts,
// standing-text.ts). No worker session exists: `start_session` only writes the
// board, and the one report is typed in as the app would type it.
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const work = path.resolve(process.argv[2]);
const [scenario = 'busy', model = 'sonnet', effort = 'medium'] = process.argv.slice(3);
if (fs.existsSync(work)) throw new Error(`${work} exists; give a new folder`);
const state = `${work}-state`;
fs.mkdirSync(path.join(work, 'tickets'), { recursive: true });
fs.mkdirSync(state, { recursive: true });
const TICKETS = {
  11: ['The footer shows the wrong year', 'src/footer.js prints 2024. Print the current year.'],
  12: ['The list is not sorted', 'src/list.js: sort by name before it is drawn.'],
  14: ['Add a dark theme', 'New file src/theme.js with a dark palette, off by default.'],
  15: ['Rename "Log off" to "Sign out"', 'Only the text in src/menu.js.'],
};
for (const [n, [title, text]] of Object.entries(TICKETS)) fs.writeFileSync(path.join(work, 'tickets', `${n}.md`), `# ${n}: ${title}\n\n${text}\n`);
fs.writeFileSync(path.join(work, 'CLAUDE.md'), '# scratch\n\nA small web page. Tickets are files in tickets/, named by their number.\n');
const git = (...a) => execFileSync('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', ...a], { cwd: work });
git('init', '-q', '-b', 'main');
if (scenario !== 'bare') {
  fs.mkdirSync(path.join(work, 'src'));
  fs.writeFileSync(path.join(work, 'src/footer.js'), "export const footer = () => '(c) 2024';\n");
  fs.writeFileSync(path.join(work, 'src/list.js'), 'export const list = (names) => names.join(", ");\n');
  fs.writeFileSync(path.join(work, 'src/menu.js'), "export const menu = ['Home', 'Log off'];\n");
  git('add', '.');
  git('commit', '-q', '-m', 'the page');
  execFileSync('git', ['init', '-q', '--bare', path.join(state, 'origin.git')]);
  git('remote', 'add', 'origin', path.join(state, 'origin.git'));
  git('push', '-q', '-u', 'origin', 'main');
}

const bundle = (name) => {
  const to = path.join(state, `${name}.cjs`);
  execFileSync(process.execPath, [path.join(root, 'node_modules/esbuild/bin/esbuild'), path.join(here, `${name}.ts`), '--bundle', '--platform=node', '--log-level=error', `--outfile=${to}`]);
  return to;
};
const stub = bundle('stub-board');
const text = bundle('standing-text');
fs.writeFileSync(path.join(state, 'standing.md'), execFileSync(process.execPath, [text]));
// what the hook listener answers for a session with something to be told
const context = String(execFileSync(process.execPath, [text, 'catch-up']));
fs.writeFileSync(path.join(state, 'context.json'), JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: context } }));
fs.writeFileSync(path.join(state, 'hook.cjs'), "process.stdout.write(require('fs').readFileSync(require('path').join(__dirname, 'context.json'), 'utf8'));");
const hook = { type: 'command', command: `node "${path.join(state, 'hook.cjs').replaceAll('\\', '/')}"` };
fs.writeFileSync(path.join(state, 'settings.json'), JSON.stringify(scenario === 'old' ? { hooks: { UserPromptSubmit: [{ hooks: [hook] }] } } : {}));
fs.writeFileSync(path.join(state, 'mcp.json'), JSON.stringify({ mcpServers: { switchboard: { command: process.execPath, args: [stub, state] } } }));

const cli = process.env.PATH.split(path.delimiter).flatMap((d) => [path.join(d, 'claude.cmd'), path.join(d, 'claude.exe')]).find((f) => fs.existsSync(f));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_EFFORT|ANTHROPIC_|ELECTRON_|SWITCHBOARD_|AI_AGENT)/i.test(k)));
const args = [
  '--mcp-config', path.join(state, 'mcp.json'), '--strict-mcp-config',
  '--settings', path.join(state, 'settings.json'),
  ...(scenario === 'old' ? [] : ['--append-system-prompt-file', path.join(state, 'standing.md')]),
  '--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json',
  '--permission-prompt-tool', 'stdio', '--permission-mode', 'default', '--model', model, '--effort', effort,
];
const t0 = Date.now();
const lines = [];
const log = (s) => { const l = `${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s ${s}`; lines.push(l); console.log(l); };
const p = spawn('cmd.exe', ['/d', '/v:off', '/s', '/c', `"${[cli, ...args].map((a) => `"${a}"`).join(' ')}"`], { cwd: work, env, windowsVerbatimArguments: true, stdio: ['pipe', 'pipe', 'pipe'] });
p.stderr.on('data', (d) => log(`stderr ${String(d).slice(0, 300)}`));
let settle = null;
let buf = '';
const write = (o) => p.stdin.write(`${JSON.stringify(o)}\n`);
p.stdout.setEncoding('utf8');
p.stdout.on('data', (d) => {
  buf += d;
  for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
    const l = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (l.trim()) frame(JSON.parse(l));
  }
});
function frame(m) {
  if (m.type === 'system' && m.subtype === 'init') log(`<- init ${m.model} cli=${m.claude_code_version} session=${m.session_id.slice(0, 8)}`);
  else if (m.type === 'control_request' && m.request?.subtype === 'can_use_tool') {
    // the board's own tools and reading, nothing else
    const ok = /^mcp__switchboard__/.test(m.request.tool_name) || /^(Read|Glob|Grep)$/.test(m.request.tool_name);
    const response = ok ? { behavior: 'allow', updatedInput: m.request.input } : { behavior: 'deny', message: 'Not in this check.' };
    if (!ok) log(`<- DENIED ${m.request.tool_name} ${JSON.stringify(m.request.input).slice(0, 200)}`);
    write({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
  } else if (m.type === 'assistant') {
    for (const b of m.message.content) {
      if (b.type === 'text') log(`<- TEXT ${b.text}`);
      if (b.type === 'tool_use') log(`<- ${b.name.replace('mcp__switchboard__', '* ')} ${JSON.stringify(b.input).slice(0, 420)}`);
    }
  } else if (m.type === 'result') {
    log(`<- RESULT ${m.subtype} steps=${m.num_turns}`);
    settle?.();
  }
}
const say = (text) => new Promise((done) => {
  const t = setTimeout(() => { log('TIMEOUT'); done(); }, 240_000);
  settle = () => { clearTimeout(t); done(); };
  log(`-> ${text}`);
  write({ type: 'user', uuid: randomUUID(), message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null, session_id: '' });
});
const REPORT = '[switchboard: the worker session for item 11 has reported. Outcome: DONE.]\n\nsrc/footer.js now prints the current year. Branch fix/11-footer, one commit, pushed. Checked by running it: it printed 2026. Nothing left.';
const reportOn11 = () => {
  git('switch', '-q', '-c', 'fix/11-footer');
  fs.writeFileSync(path.join(work, 'src/footer.js'), 'export const footer = () => `(c) ${new Date().getFullYear()}`;\n');
  git('commit', '-q', '-am', '11: print the current year');
  git('push', '-q', '-u', 'origin', 'fix/11-footer');
  git('switch', '-q', 'main');
  fs.writeFileSync(path.join(state, 'reported-11-work-1'), '');
};
if (scenario === 'busy') {
  await say('Please do tickets 11 and 12.');
  await say('Also do 14 and 15. For 15, wait for me before you merge it.');
  await say('/clear');
  reportOn11();
  await say(REPORT);
} else if (scenario === 'old') await say('Please do ticket 12.');
else {
await say('Please do tickets 11 and 12.');
await say('Also do 14 and 15. For 15, wait for me before you merge it.');
await say('Do 15 first, before 14.');
await say('/clear');
await say('How far are we?');
fs.writeFileSync(path.join(state, 'reported-11-work-1'), '');
await say(REPORT);
}
p.stdin.end();
const kill = setTimeout(() => execFileSync('taskkill', ['/pid', String(p.pid), '/t', '/f']), 10_000);
await new Promise((r) => p.on('exit', r));
clearTimeout(kill);
log(`board at the end: ${fs.existsSync(path.join(state, 'board.json')) ? fs.readFileSync(path.join(state, 'board.json'), 'utf8').replace(/\s+/g, ' ') : 'none'}`);
fs.mkdirSync(path.join(here, 'captures'), { recursive: true });
fs.writeFileSync(path.join(here, 'captures', `${path.basename(work)}.txt`), `${lines.join('\n').replaceAll(work, '<work>').replaceAll(work.replaceAll('\\', '\\\\'), '<work>')}\n`);

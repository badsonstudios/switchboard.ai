// Issue 2343: Codex as a PM. FIVE REAL TURNS (one of them is /compact), or ONE with `old`.
//
//   PROBE_ROOT=C:/tmp/2343 node spike/probes/2343/probe-pm.mjs <name> [old]
//
// The words and the board are the ones issue 2254 used for Claude: the app's own
// standing text and tool descriptions, bundled from src/, over the app's own
// record code. The standing text goes in as ACP's `systemPrompt`. No worker
// session exists: `start_session` only writes the board. The adapter process is
// ended after the second turn and a new one loads the conversation.
//
// `old`: no `systemPrompt` at all. The app's catch-up text goes in front of the
// user's message instead, as a text block of its own: for a conversation that
// began without the brief, and for an AI that takes no system prompt.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Adapter, ROOT } from '../2155/lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const [name, scenario] = process.argv.slice(2);
const old = scenario === 'old';
const dir = path.resolve(ROOT, 'runs', name);
if (fs.existsSync(dir)) throw new Error(`${dir} exists; give a new name`);
const work = path.join(dir, 'work');
const state = path.join(dir, 'state');
for (const d of ['tickets', 'src']) fs.mkdirSync(path.join(work, d), { recursive: true });
fs.mkdirSync(state, { recursive: true });
fs.mkdirSync(path.join(ROOT, 'sandbox'), { recursive: true }); // the adapter's own cwd
const TICKETS = {
  11: ['The footer shows the wrong year', 'src/footer.js prints 2024. Print the current year.'],
  12: ['The list is not sorted', 'src/list.js: sort by name before it is drawn.'],
  14: ['Add a dark theme', 'New file src/theme.js with a dark palette, off by default.'],
  15: ['Rename "Log off" to "Sign out"', 'Only the text in src/menu.js.'],
};
const put = (f, s) => fs.writeFileSync(path.join(work, f), s);
for (const [n, [title, text]] of Object.entries(TICKETS)) put(`tickets/${n}.md`, `# ${n}: ${title}\n\n${text}\n`);
put('CLAUDE.md', '# scratch\n\nA small web page. Tickets are files in tickets/, named by their number.\n');
put('src/footer.js', "export const footer = () => '(c) 2024';\n");
put('src/list.js', 'export const list = (names) => names.join(", ");\n');
put('src/menu.js', "export const menu = ['Home', 'Log off'];\n");
const git = (...a) => execFileSync('git', a, { cwd: work, stdio: ['ignore', 'pipe', 'ignore'] });
git('init', '-q', '-b', 'main');
git('config', 'user.name', 'probe');
git('config', 'user.email', 'probe@example.invalid');
git('add', '.');
git('commit', '-q', '-m', 'the page');
execFileSync('git', ['init', '-q', '--bare', path.join(state, 'origin.git')]);
git('remote', 'add', 'origin', path.join(state, 'origin.git'));
git('push', '-q', '-u', 'origin', 'main');

const bundle = (n) => {
  const to = path.join(state, `${n}.cjs`);
  execFileSync(process.execPath, [path.join(root, 'node_modules/esbuild/bin/esbuild'), path.join(root, `spike/probes/2254/${n}.ts`), '--bundle', '--platform=node', '--log-level=error', `--outfile=${to}`]);
  return to;
};
const stub = bundle('stub-board');
const words = bundle('standing-text');
const standing = String(execFileSync(process.execPath, [words]));
const catchUp = String(execFileSync(process.execPath, [words, 'catch-up']));
const systemPrompt = { mode: 'append', content: [{ type: 'text', text: standing }] };
// what Claude gets as --allowedTools (`NO_ASK_TOOLS`): the board, not start_session
const NO_ASK = ['start_job', 'update_job', 'add_items', 'update_item', 'read_job'];
const env = {
  CODEX_CONFIG: JSON.stringify({
    approvals_reviewer: 'user',
    mcp_servers: { switchboard: { tools: Object.fromEntries(NO_ASK.map((t) => [t, { approval_mode: 'approve' }])) } },
  }),
};
const mcpServers = [{ name: 'switchboard', command: process.execPath, args: [stub, state], env: [] }];

const t0 = Date.now();
const lines = [];
const log = (s) => {
  const l = `${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s ${s}`.replaceAll(dir, '<dir>');
  lines.push(l);
  console.log(l);
};
let a;
const open = async (tag, sessionId) => {
  a = new Adapter('new', `${name}-${tag}`, env);
  const calls = new Map();
  a.decide = (p) => {
    const c = calls.get(p.toolCall.toolCallId) ?? {};
    const input = { ...c.rawInput, ...p.toolCall.rawInput };
    const what = JSON.stringify(input);
    const ok = input.server === 'switchboard' || /\bgit\b/.test(what);
    log(`<- ASKED ${p.toolCall.title ?? c.title} ${what.slice(0, 260)} -> ${ok ? 'allow' : 'REJECT'}`);
    return ok ? 'allow_once' : 'reject_once';
  };
  const base = a.onFrame.bind(a);
  a.onFrame = (m) => {
    const u = m.method === 'session/update' ? m.params.update : undefined;
    if (u?.sessionUpdate === 'tool_call') {
      calls.set(u.toolCallId, u);
      if (a.live) log(`<- ${u.rawInput?.server ? `* ${u.rawInput.tool} ${JSON.stringify(u.rawInput.arguments).slice(0, 420)}` : u.title}`.slice(0, 460));
    }
    base(m);
  };
  await a.init();
  const r = await a.ask(sessionId ? 'session/load' : 'session/new', { ...(sessionId ? { sessionId } : {}), cwd: work, mcpServers, ...(old ? {} : { systemPrompt }) });
  const id = sessionId ?? r.sessionId;
  for (const [configId, value] of [['mode', 'workspace-write'], ['model', 'gpt-6-luna'], ['reasoning_effort', 'low']]) await a.ask('session/set_config_option', { sessionId: id, configId, value });
  a.live = true;
  return id;
};
const say = async (sessionId, text) => {
  const from = a.frames.length;
  log(`-> ${text}`);
  const r = await a.ask('session/prompt', { sessionId, prompt: [...(old ? [{ type: 'text', text: catchUp }] : []), { type: 'text', text }] }, 170_000).catch((e) => ({ stopReason: `ERROR ${e.message}` }));
  const said = a.frames.slice(from).filter((f) => f.params?.update?.sessionUpdate === 'agent_message_chunk').map((f) => f.params.update.content.text).join('');
  log(`<- TEXT ${said}`);
  log(`<- END ${r.stopReason} ${JSON.stringify(r.usage ?? null)}`);
};
let id;
try {
  id = await open('first');
  log(`session ${id}, standing text ${standing.length} characters`);
  if (old) {
    await say(id, 'Please do ticket 12.');
    throw new Error('the end of `old`');
  }
  await say(id, 'Please do tickets 11 and 12.');
  await say(id, 'Also do 14 and 15. For 15, wait for me before you merge it.');
  await a.close();
  log('-- the process has ended; a new one loads the conversation --');
  await open('second', id);
  const kinds = {};
  for (const f of a.frames) if (f.method === 'session/update') kinds[f.params.update.sessionUpdate] = (kinds[f.params.update.sessionUpdate] ?? 0) + 1;
  log(`sent again on load: ${JSON.stringify(kinds)}`);
  await say(id, '/compact');
  await say(id, 'How far are we?');
  git('switch', '-q', '-c', 'fix/11-footer');
  put('src/footer.js', 'export const footer = () => `(c) ${new Date().getFullYear()}`;\n');
  git('commit', '-q', '-am', '11: print the current year');
  git('push', '-q', '-u', 'origin', 'fix/11-footer');
  git('switch', '-q', 'main');
  fs.writeFileSync(path.join(state, 'reported-11-work-1'), '');
  await say(id, '[switchboard: the worker session for item 11 has reported. Outcome: DONE.]\n\nsrc/footer.js now prints the current year. Branch fix/11-footer, one commit, pushed. Checked by running it: it printed 2026. Nothing left.');
} catch (e) {
  log(`STOPPED: ${e.message}`);
} finally {
  await a.close();
  log(`board at the end: ${fs.existsSync(path.join(state, 'board.json')) ? fs.readFileSync(path.join(state, 'board.json'), 'utf8').replace(/\s+/g, ' ') : 'none'}`);
  fs.writeFileSync(path.join(dir, 'out.txt'), `${lines.join('\n')}\n`);
}

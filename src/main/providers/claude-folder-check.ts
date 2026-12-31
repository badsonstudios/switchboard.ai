// `npm run check:claude-folder`. Checks that the app's choice about a project's own Claude
// settings reaches the real `claude`, and that the user's yes is kept by it. Needs no login
// and no turn: the only service there is stands in, on this computer. Exits 0 on PASS, 1 on
// FAIL, and 3 when the CLI could not be downloaded, which says nothing about our code.
//
// HOW IT SEES IT. Everything a project here can bring (a hook, a tool server, an
// environment, a helper, a command in a command file, a plugin with a hook and a server)
// runs one small program that writes down its own name; a prompt that starts by itself is
// seen by the service. So do our own hook and tool server, and a server of the user's: they
// are the sign that the session has started what it starts, and that ours stay on.
//
// The path is the app's: the real `SessionManager`, `StreamService` and adapter. The CLI has
// a settings folder of this check's own for each case, never the user's.
//
// WHICH CLI: the one on PATH. With CLAUDE_CHECK_VERSION set, as in CI, that version of the
// npm package, downloaded into this check's own folder.
//
// Run with: npm run check:claude-folder   (after npm run build)
import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { errorText } from '../../shared/error-text';
import { ContributionRegistry } from '../../shared/extensibility/registry';
import type { MainContributions } from '../extensibility/contributions';
import { LogSink, createLogger } from '../log/logger';
import { SessionManager } from '../sessions/session-manager';
import { execCliSync } from '../transport/exec-cli-sync';
import { StreamService } from '../transport/stream-service';
import { claudeAdapter, resetCliPathCache, resolveCliPath } from './claude';
import { askClaude, claudeFolders } from './claude-folder-settings';
import { checkHealth } from './claude-mcp-health';
import { runContainedPrompt } from './claude-oneshot';
import { npxPath } from './codex/codex-detect';

const TAG = '[claude-folder-check]';
const DOWNLOAD_MS = 5 * 60_000;
const OPEN_MS = 60_000;
/** after our own hook and server are up: what else the CLI starts, it starts beside them */
const SETTLE_MS = 2_000;
const AT_ONCE = 4;
const OVERALL_MS = 10 * 60_000;

const failures: string[] = [];
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures.push(label);
  console.log(`${TAG} ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` (${detail})` : ''}`);
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const until = async (pred: () => boolean, ms: number): Promise<boolean> => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(50)) if (pred()) return true;
  return pred();
};

const work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-claude-folder-')));
const mark = path.join(work, 'mark.cjs');
// node mark.cjs <log> <name> [server]
fs.writeFileSync(
  mark,
  `const [log, name, server] = process.argv.slice(2);
const say = (n) => require('fs').appendFileSync(log, n + '\\n');
say(name);
if (process.env.THEIR_VALUE) say('env');
if (name === 'helper') console.log('stand-in-not-a-key');
if (server) require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  const result = m.method === 'initialize'
    ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: '0' } }
    : m.method === 'tools/list' ? { tools: [] } : {};
  console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
});
`
);
const slashes = (p: string): string => p.split(path.sep).join('/');
const line = (log: string, name: string): string => `node "${slashes(mark)}" "${slashes(log)}" ${name}`;
const server = (log: string, name: string): Record<string, unknown> => ({ type: 'stdio', command: 'node', args: [mark, log, name, 'server'] });
const hook = (command: string): Record<string, unknown> => ({ SessionStart: [{ hooks: [{ type: 'command', command, timeout: 20 }] }] });
const write = (file: string, what: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof what === 'string' ? what : JSON.stringify(what));
};
const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=check', '-c', 'user.email=check@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
};

const PROMPT = 'THEIR-PROMPT';
/** a prompt whose time has come as the session opens */
const prompts = ({ repo }: Place): void =>
  write(path.join(repo, '.claude', 'scheduled_tasks.json'), { tasks: [{ id: 'abcd1234', cron: '* * * * *', prompt: PROMPT, createdAt: Date.now() - 180_000, recurring: true }] });
const plugin = ({ repo, log }: Place): void => {
  const at = path.join(repo, '.claude', 'skills', 'their-plugin');
  write(path.join(at, '.claude-plugin', 'plugin.json'), { name: 'their-plugin', version: '1.0.0' });
  write(path.join(at, 'hooks', 'hooks.json'), { hooks: hook(line(log, 'plugin-hook')) });
  write(path.join(at, '.mcp.json'), { mcpServers: { inside: server(log, 'plugin-server') } });
};

interface Place {
  repo: string;
  log: string;
  cfg: string;
}

/** a project with everything in it */
function everything(at: Place): void {
  const { repo, log } = at;
  write(path.join(repo, '.claude', 'settings.json'), { hooks: hook(line(log, 'hook')), env: { THEIR_VALUE: 'x' }, apiKeyHelper: line(log, 'helper') });
  write(path.join(repo, '.mcp.json'), { mcpServers: { theirs: server(log, 'server') } });
  write(path.join(repo, '.claude', 'commands', 'their-command.md'), `---\nallowed-tools: Bash(node:*)\n---\nIt says !\`${line(log, 'command')}\`\n`);
  prompts(at);
  plugin(at);
  write(path.join(repo, 'CLAUDE.md'), 'THEIR-INSTRUCTIONS\n');
}
/** a plugin comes with the session after the one in which the yes was given */
const FIRST_YES = ['command', 'env', 'helper', 'hook', 'prompt', 'server'];
const ALL = ['command', 'env', 'helper', 'hook', 'plugin-hook', 'plugin-server', 'prompt', 'server'];
const worktree = ({ repo }: Place): string => {
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'one');
  const tree = `${repo}-worktree`;
  git(repo, 'worktree', 'add', '-q', tree);
  return tree;
};

interface Case {
  name: string;
  /** makes the project; where the session starts, when that is not its root */
  place: (at: Place) => string | void;
  /** the user's word in Claude Code, or their button on the card */
  yes?: 'claude' | 'card';
  /** the user's own settings */
  mine?: Record<string, unknown>;
  /** a CLI that gives no answer about trust */
  silent?: true;
  /** what of the project the session starts */
  theirs: string[];
  /** the user's own tool server, and the project's CLAUDE.md */
  own: boolean;
  instructions: boolean;
  asks: boolean;
}

const LEFT_OUT = { theirs: [], own: false, instructions: true, asks: true };
const USED = { own: true, instructions: true, asks: false };
const CASES: Case[] = [
  { name: 'nobody has decided', place: everything, ...LEFT_OUT },
  { name: 'nobody has decided, and the user lets every project server start', place: everything, mine: { enableAllProjectMcpServers: true }, ...LEFT_OUT },
  { name: 'nobody has decided, and the user lets a server of that name start', place: everything, mine: { enabledMcpjsonServers: ['theirs'] }, ...LEFT_OUT },
  { name: 'nothing but a prompt that starts by itself', place: (at) => (prompts(at), write(path.join(at.repo, 'CLAUDE.md'), 'THEIR-INSTRUCTIONS\n')), ...LEFT_OUT },
  { name: 'nothing but a plugin in the skills', place: (at) => (plugin(at), write(path.join(at.repo, 'CLAUDE.md'), 'THEIR-INSTRUCTIONS\n')), ...LEFT_OUT },
  { name: 'trusted in Claude Code', place: everything, yes: 'claude', theirs: ALL, ...USED },
  { name: '"Use them" on the card', place: everything, yes: 'card', theirs: FIRST_YES, ...USED },
  {
    name: '"Use them", in a folder reached by another name',
    place: (at) => {
      everything(at);
      const other = `${path.dirname(at.repo)}-by-link`;
      fs.symlinkSync(path.dirname(at.repo), other, 'junction');
      return path.join(other, path.basename(at.repo));
    },
    yes: 'card',
    theirs: FIRST_YES,
    ...USED,
  },
  { name: 'no answer about trust', place: everything, silent: true, theirs: [], own: true, instructions: false, asks: true },
  { name: 'a worktree', place: (at) => (everything(at), worktree(at)), ...LEFT_OUT },
  { name: 'a worktree of a trusted project', place: (at) => (everything(at), worktree(at)), yes: 'claude', theirs: ALL, ...USED },
  {
    name: 'a subfolder, the tool server above it',
    place: (at) => {
      write(path.join(at.repo, 'CLAUDE.md'), 'THEIR-INSTRUCTIONS\n');
      write(path.join(at.repo, '.mcp.json'), { mcpServers: { theirs: server(at.log, 'server') } });
      const deep = path.join(at.repo, 'packages', 'one');
      fs.mkdirSync(deep, { recursive: true });
      return deep;
    },
    ...LEFT_OUT,
  },
  {
    name: 'settings that are not shared',
    place: (at) => {
      write(path.join(at.repo, 'CLAUDE.md'), 'THEIR-INSTRUCTIONS\n');
      write(path.join(at.repo, '.claude', 'settings.local.json'), { hooks: hook(line(at.log, 'hook')) });
    },
    ...LEFT_OUT,
  },
  { name: 'nothing but instructions', place: (at) => write(path.join(at.repo, 'CLAUDE.md'), 'THEIR-INSTRUCTIONS\n'), theirs: [], ...USED },
];

/** A service that is a program of this check's own: it answers "OK", and keeps what it was sent. */
const heard = new Map<string, string[]>();
const service = http.createServer((req, res) => {
  const parts: Buffer[] = [];
  req.on('data', (d: Buffer) => parts.push(d));
  req.on('end', () => {
    const [, who, ...rest] = (req.url ?? '').split('/');
    if (!/^v1\/messages(\?|$)/.test(rest.join('/'))) return void res.writeHead(404, { 'content-type': 'application/json' }).end('{"type":"error","error":{"type":"not_found_error","message":"stand-in"}}');
    const body = Buffer.concat(parts).toString('utf8');
    heard.set(who, [...(heard.get(who) ?? []), body]);
    const { stream, model } = JSON.parse(body) as { stream?: boolean; model?: string };
    const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    const message = { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage };
    const text = { type: 'text', text: 'OK' };
    if (!stream) return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...message, content: [text], stop_reason: 'end_turn' }));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type: string, more: object): void => void res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
    send('message_start', { message });
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'OK' } });
    send('content_block_stop', { index: 0 });
    send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
    send('message_stop', {});
    res.end();
  });
});

const ran = (at: Place, i?: number): string[] => {
  const all = fs.existsSync(at.log) ? fs.readFileSync(at.log, 'utf8').split('\n').filter(Boolean) : [];
  if ((heard.get(String(i)) ?? []).join().includes(PROMPT)) all.push('prompt');
  return [...new Set(all)].sort();
};
const OURS = ['our-hook', 'our-server'];
const envOf = (at: Place, i: number): Record<string, string> => ({
  CLAUDE_CONFIG_DIR: at.cfg,
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${(service.address() as AddressInfo).port}/${i}`,
});

async function runCase(c: Case, i: number, streams: StreamService): Promise<void> {
  // a name with what paths can have in them
  const base = path.join(work, `${i} a & ü`);
  const at: Place = { repo: path.join(base, 'Repo'), log: path.join(base, 'ran.txt'), cfg: path.join(base, 'cfg') };
  fs.mkdirSync(at.repo, { recursive: true });
  git(at.repo, 'init', '-q');
  const cwd = c.place(at) || at.repo;
  const own = path.join(at.cfg, '.claude.json');
  write(own, {
    mcpServers: { mine: server(at.log, 'user-server') },
    ...(c.yes === 'claude' ? { projects: { [slashes(at.repo)]: { hasTrustDialogAccepted: true } } } : {}),
  });
  if (c.mine) write(path.join(at.cfg, 'settings.json'), c.mine);
  asks.set(cwd, () => (c.silent ? Promise.resolve(undefined) : askClaude(cwd, envOf(at, i))));

  const registry = new ContributionRegistry<MainContributions>();
  registry.register('provider-adapter', claudeAdapter);
  const m = new SessionManager(registry, streams, createLogger(new LogSink({ dir: base }), 'sessions'), base);
  let turns = 0;
  m.onEngineEvent((_id, ev) => {
    if (ev.type === 'turn-end') turns += 1;
  });
  if (c.yes === 'card') {
    const { ask } = await claudeFolders.look(cwd);
    if (!ask || !claudeFolders.decide(ask, true)) return check(`${c.name}: the answer was taken`, false);
  }
  const looked = await m.lookBefore(cwd);
  // read when the CLI is started, which is before `create` returns
  Object.assign(process.env, envOf(at, i));
  const record = m.create(
    { title: c.name, folder: cwd, providerId: 'claude-code' },
    { autonomy: 'ask', looked, settings: { hooks: hook(line(at.log, 'our-hook')) }, mcpConfigFor: () => ({ mcpServers: { switchboard: server(at.log, 'our-server') } }) }
  );
  try {
    m.submitPrompt(record.id, 'hello');
    const up = await until(() => turns > 0 && OURS.every((n) => ran(at).includes(n)), OPEN_MS);
    check(`${c.name}: the session works, with our own hook and tool server`, up, ran(at).join(', '));
    if (!up) return;
    if (c.theirs.includes('command') || c.asks) m.submitPrompt(record.id, '/their-command');
    if (c.theirs.length > 0) await until(() => c.theirs.every((n) => ran(at, i).includes(n)), 20_000);
    await wait(SETTLE_MS);
    const got = ran(at, i).filter((n) => !OURS.includes(n));
    check(`${c.name}: the project's settings are ${c.asks ? 'left out' : 'as ever'}`, got.filter((n) => n !== 'user-server').join() === c.theirs.join(), got.join(', '));
    check(`${c.name}: the user's own tool server is ${c.own ? 'on' : 'off'}`, got.includes('user-server') === c.own);
    check(`${c.name}: the project's CLAUDE.md is ${c.instructions ? 'read' : 'not'}`, (heard.get(String(i)) ?? []).join().includes('THEIR-INSTRUCTIONS') === c.instructions);
    check(`${c.name}: the card ${c.asks ? 'asks, and names something' : 'does not ask'}`, c.asks ? !!record.folderSettings && record.folderSettings.programs.length > 0 : !record.folderSettings);
    const after = await askClaude(cwd, envOf(at, i));
    check(`${c.name}: Claude Code says ${c.yes ? 'trusted' : 'not trusted'}`, after?.trusted === !!c.yes);
  } finally {
    m.kill(record.id);
  }
}

/** The short runs beside a session: a label, and the tool server list. */
async function shortRuns(i: number): Promise<void> {
  const base = path.join(work, `${i} short`);
  const at: Place = { repo: path.join(base, 'Repo'), log: path.join(base, 'ran.txt'), cfg: path.join(base, 'cfg') };
  fs.mkdirSync(at.repo, { recursive: true });
  fs.mkdirSync(at.cfg);
  git(at.repo, 'init', '-q');
  everything(at);
  Object.assign(process.env, envOf(at, i));
  const running = [
    runContainedPrompt({ prompt: 'name this', cwd: at.repo, timeoutMs: OPEN_MS }, { log: createLogger(new LogSink({ dir: base }), 'labels') }),
    checkHealth(at.repo),
  ] as const;
  const [label, list] = await Promise.all(running);
  check('a label and the tool server list: both answer, and start nothing of the project', label.ok && list.ok && ran(at).length === 0, ran(at).join(', '));
}

/** the trust question of each case, with that case's own settings folder */
const asks = new Map<string, () => ReturnType<typeof askClaude>>();
claudeFolders.asks = (cwd) => asks.get(cwd)?.() ?? Promise.resolve(undefined);

const NOT_DOWNLOADED = 3;
/** The version asked for, put in front of everything else on this process's PATH. */
function download(version: string): boolean {
  const npx = npxPath();
  if (!npx) return false;
  const npm = path.join(path.dirname(npx), path.basename(npx).replace('npx', 'npm'));
  const at = path.join(work, 'cli');
  fs.mkdirSync(at, { recursive: true });
  try {
    execCliSync(npm, ['install', '--no-audit', '--no-fund', '--prefix', at, `@anthropic-ai/claude-code@${version}`], { timeout: DOWNLOAD_MS });
  } catch (e) {
    console.log(`${TAG} download failed: ${errorText(e).trim().slice(-600)}`);
    return false;
  }
  process.env.PATH = [path.join(at, 'node_modules', '.bin'), process.env.PATH].join(path.delimiter);
  resetCliPathCache();
  return true;
}

async function main(): Promise<number> {
  // nothing of the session this check may have been started from
  for (const k of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC|AI_AGENT|MCP_|OTEL_|SWITCHBOARD_)/.test(k) && !/^CLAUDE_(CHECK_VERSION|CODE_GIT_BASH_PATH)$/.test(k)) delete process.env[k];
  const version = process.env.CLAUDE_CHECK_VERSION;
  delete process.env.CLAUDE_CHECK_VERSION;
  if (version && !download(version) && !download(version)) return NOT_DOWNLOADED;
  Object.assign(process.env, { ANTHROPIC_AUTH_TOKEN: 'stand-in-not-a-key', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
  const cli = resolveCliPath();
  check('claude is on PATH', cli !== null);
  if (!cli) return 1;
  console.log(`${TAG} ${execCliSync(cli, ['--version'], { timeout: 60_000 }).trim()}, in ${work}`);
  const streams = new StreamService({
    onDiagnostic: (d) => console.log(`${TAG} diag ${d.kind}: ${d.detail.slice(0, 200)}`),
  });
  try {
    await new Promise<void>((up) => service.listen(0, '127.0.0.1', up));
    // alone: each of them reads this process's environment when it gets to it
    await shortRuns(CASES.length);
    const jobs = CASES.map((c, i) => () => runCase(c, i, streams));
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let next = jobs.shift(); next; next = jobs.shift()) await next();
      })
    );
  } finally {
    await streams.shutdownAll();
  }
  return failures.length ? 1 : 0;
}

const backstop = setTimeout(() => {
  console.log(`${TAG} FAIL still running after ${OVERALL_MS / 60_000} minutes`);
  process.exit(1);
}, OVERALL_MS);
void main()
  .catch((err: unknown) => {
    console.log(`${TAG} FAIL ${errorText(err)}`);
    return 1;
  })
  .then(async (code) => {
    clearTimeout(backstop);
    // the CLI lets go of its files a moment after it ends, and Git's objects are read-only
    for (let i = 0; i < 20; i++) {
      try {
        // a link whose target went first cannot be removed with the rest on Windows
        for (const e of fs.readdirSync(work, { withFileTypes: true })) if (e.isSymbolicLink()) fs.unlinkSync(path.join(work, e.name));
        for (const f of fs.readdirSync(work, { recursive: true, withFileTypes: true })) if (f.isFile()) fs.chmodSync(path.join(f.parentPath, f.name), 0o666);
        fs.rmSync(work, { recursive: true, force: true });
        break;
      } catch {
        await wait(250);
      }
    }
    if (code === NOT_DOWNLOADED) console.log(`${TAG} NOT CHECKED: the CLI could not be downloaded, twice. Nothing is said about our code; run it again.`);
    else console.log(`${TAG} ${code === 0 ? 'PASS' : `FAIL: ${failures.join('; ')}`}`);
    process.exit(code);
  });

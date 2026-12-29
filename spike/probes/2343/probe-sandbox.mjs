// Issue 2343, NO TURN: what Codex's own sandbox lets through in each mode, by
// running the same commands with `command/exec` of `codex app-server`.
//
//   node spike/probes/2343/probe-sandbox.mjs <name> <worktree|repo> <readOnly|workspaceWrite> [plus-git]
//
// `command/exec` never asks: what fails here is what Codex must ask about.
// `plus-git` adds the repository's .git to the writable folders.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.env.PROBE_ROOT || 'C:/tmp/2343';
const [name, where, type, plus] = process.argv.slice(2);
const dir = path.resolve(ROOT, 'runs', name);
if (fs.existsSync(dir)) throw new Error(`${dir} exists; give a new name`);
const repo = path.join(dir, 'repo');
const tree = path.join(dir, 'worktree');
fs.mkdirSync(repo, { recursive: true });
const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
git('init', '-q', '-b', 'main');
git('config', 'user.name', 'probe');
git('config', 'user.email', 'probe@example.invalid');
fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
git('add', '.');
git('commit', '-q', '-m', 'begin');
git('worktree', 'add', '-q', '-b', 'item', tree);
const cwd = where === 'repo' ? repo : tree;

const exe = path.join(ROOT, 'new/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe');
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|SWITCHBOARD_|ELECTRON_|CODEX_)/i.test(k)));
const p = spawn(exe, ['app-server'], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
let buf = '';
let id = 0;
const waiting = new Map();
p.stdout.setEncoding('utf8');
p.stdout.on('data', (d) => {
  buf += d;
  for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (m.method === undefined) waiting.get(m.id)?.(m);
  }
});
const ask = (method, params) => new Promise((done) => {
  waiting.set(++id, done);
  p.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
});
await ask('initialize', { clientInfo: { name: 'probe-2343', version: '0' }, capabilities: { experimentalApi: true } });
p.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`);
const sandboxPolicy = type === 'readOnly'
  ? { type, networkAccess: false }
  : { type, writableRoots: plus ? [path.join(repo, '.git')] : [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
const tests = [
  ['read here', 'git log --oneline -1'],
  ['write here', 'echo hello> notes.txt'],
  ['git add', 'git add notes.txt'],
  ['git commit', 'git commit -q -m notes'],
  ['write in temp', `echo x> %TEMP%\\probe-2343-${name}.txt`],
  ['write outside', 'echo x> ..\\outside.txt'],
  ['network', 'curl -s -m 8 -o NUL https://example.com'],
];
for (const [what, command] of tests) {
  const t = Date.now();
  const r = await ask('command/exec', { command: ['cmd.exe', '/d', '/c', command], cwd, sandboxPolicy, timeoutMs: 45_000 });
  const x = r.result ?? {};
  console.log(`${what.padEnd(14)} ${r.error ? `ERROR ${r.error.message}` : x.exitCode === 0 ? 'ok' : `exit ${x.exitCode}`} ${((Date.now() - t) / 1000).toFixed(1)}s ${`${x.stdout ?? ''}${x.stderr ?? ''}`.trim().replace(/\s+/g, ' ').slice(0, 170)}`);
}
fs.rmSync(path.join(process.env.TEMP, `probe-2343-${name}.txt`), { force: true });
p.stdin.end();
const gone = await Promise.race([new Promise((r) => p.on('exit', () => r(true))), new Promise((r) => setTimeout(() => r(false), 4000))]);
if (!gone) spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });

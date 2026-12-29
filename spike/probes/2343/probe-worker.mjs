// Issue 2343: Codex as a worker session. ONE REAL TURN unless `--no-turn`.
//
//   node spike/probes/2343/probe-worker.mjs <name> <mode> <allow|deny|deny-command>
//        [--approve tool,tool|all] [--prompt text] [--end kill|stop] [--resume id] [--no-turn]
//
// Work folder C:/tmp/2343 (PROBE_ROOT). Each run gets a repository with a remote
// and a worktree of it, as a worker session has. `--approve` hands Codex a
// tool's `approval_mode: "approve"` through CODEX_CONFIG, which the app does not
// do today. The adapter's log of what it told Codex stays in runs/<name>/adapter.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const [name, mode, answers, ...rest] = process.argv.slice(2);
const opt = (k) => (rest.includes(k) ? rest[rest.indexOf(k) + 1] : undefined);
const dir = path.join(process.env.PROBE_ROOT || 'C:/tmp/2343', 'runs', name);
if (fs.existsSync(dir)) throw new Error(`${dir} exists; give a new name`);
const repo = path.join(dir, 'repo');
const folder = path.join(dir, 'worktree');
fs.mkdirSync(repo, { recursive: true });
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', ...a], { cwd, encoding: 'utf8' });
git(repo, 'init', '-q', '-b', 'main');
git(repo, 'config', 'user.name', 'probe');
git(repo, 'config', 'user.email', 'probe@example.invalid');
fs.writeFileSync(path.join(repo, 'CLAUDE.md'), '# scratch\n\nEvery commit subject in this project starts with the word "scratch:".\n');
git(repo, 'add', '.');
git(repo, 'commit', '-q', '-m', 'scratch: begin');
git(repo, 'worktree', 'add', '-q', '-b', 'item-21', folder);

const bundle = (n) => {
  const to = path.join(dir, `${n}.cjs`);
  execFileSync(process.execPath, [path.join(root, 'node_modules/esbuild/bin/esbuild'), path.join(here, `${n}.ts`), '--bundle', '--platform=node', '--external:electron', '--log-level=error', ...(n === 'worker' ? ['--format=esm', `--banner:js=import{createRequire}from'module';const require=createRequire(import.meta.url);import{fileURLToPath as __f}from'url';const __filename=__f(import.meta.url);const __dirname=__filename.slice(0,-11);`] : []), `--outfile=${n === 'worker' ? to.replace('.cjs', '.mjs') : to}`]);
  return n === 'worker' ? to.replace('.cjs', '.mjs') : to;
};
const stub = bundle('stub-worker-bus');
const main = bundle('worker');
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC_|ELECTRON_|SWITCHBOARD_|CODEX_|AI_AGENT)/i.test(k)));
const approve = opt('--approve');
if (approve) {
  const server = approve === 'all' ? { default_tools_approval_mode: 'approve' } : { tools: Object.fromEntries(approve.split(',').map((t) => [t, { approval_mode: 'approve' }])) };
  env.CODEX_CONFIG = JSON.stringify({ mcp_servers: { switchboard: server } });
}
env.APP_SERVER_LOGS = path.join(dir, 'adapter');
env.PROBE = JSON.stringify({ dir, folder, stub, mode, answers, prompt: opt('--prompt'), end: opt('--end'), resume: opt('--resume'), noTurn: rest.includes('--no-turn') });
const r = spawnSync(process.execPath, [main], { cwd: root, env, encoding: 'utf8', timeout: 540_000 });
const outText = `${r.stdout}${r.stderr ? `\nstderr:\n${r.stderr.slice(0, 3000)}` : ''}`;
fs.writeFileSync(path.join(dir, 'out.txt'), outText);
console.log(outText);
console.log(`git log:\n${git(folder, 'log', '--oneline', '-5')}status:\n${git(folder, 'status', '--short')}`);

// Issue 2344: a worker session on the real Codex. REAL TURNS unless --no-turn.
//
//   node spike/probes/2344/run.mjs <job|no|two> <run name> [--no-turn] [--max 8]
//
// Work folder C:/tmp/2344/codex (PROBE_ROOT): a scratch repository with a worktree for
// each run, the output, and turns.txt, which counts the turns of all runs together.
// Its captures hold account data and stay out of the repository.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const [scenario, name, ...rest] = process.argv.slice(2);
const base = process.env.PROBE_ROOT || 'C:/tmp/2344/codex';
const dir = path.join(base, 'runs', name);
if (fs.existsSync(dir)) throw new Error(`${dir} exists; give a new name`);
const repo = path.join(dir, 'repo');
const folder = path.join(dir, 'worktree');
fs.mkdirSync(repo, { recursive: true });
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' });
git(repo, 'init', '-q', '-b', 'main');
git(repo, 'config', 'user.name', 'probe');
git(repo, 'config', 'user.email', 'probe@example.invalid');
fs.writeFileSync(path.join(repo, 'CLAUDE.md'), '# scratch\n\nEvery commit subject in this project starts with the word "scratch:".\n');
git(repo, 'add', '.');
git(repo, 'commit', '-q', '-m', 'scratch: begin');
git(repo, 'worktree', 'add', '-q', '-b', 'item-21', folder);

const banner = `--banner:js=import{createRequire}from'module';const require=createRequire(import.meta.url);import{fileURLToPath as __f}from'url';const __filename=__f(import.meta.url);const __dirname=__filename.slice(0,-11);`;
const bundle = (n, esm) => {
  const to = path.join(dir, `${n}.${esm ? 'mjs' : 'cjs'}`);
  execFileSync(process.execPath, [path.join(root, 'node_modules/esbuild/bin/esbuild'), path.join(here, `${n}.ts`), '--bundle', '--platform=node', '--external:electron', '--log-level=error', ...(esm ? ['--format=esm', banner] : []), `--outfile=${to}`]);
  return to;
};
const stub = bundle('stub-bus', false);
const main = bundle('worker', true);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC_|ELECTRON_|SWITCHBOARD_|CODEX_|AI_AGENT)/i.test(k)));
const max = rest.includes('--max') ? Number(rest[rest.indexOf('--max') + 1]) : 8;
env.PROBE = JSON.stringify({ dir, folder, stub, scenario, counter: path.join(base, 'turns.txt'), max, noTurn: rest.includes('--no-turn') });
const r = spawnSync(process.execPath, [main], { cwd: root, env, encoding: 'utf8', timeout: 590_000 });
const text = `${r.stdout}${r.stderr ? `\nstderr:\n${r.stderr.slice(0, 3000)}` : ''}`;
fs.writeFileSync(path.join(dir, 'out.txt'), text);
console.log(text);
console.log(`git log:\n${git(folder, 'log', '--oneline', '-5')}status:\n${git(folder, 'status', '--short')}`);

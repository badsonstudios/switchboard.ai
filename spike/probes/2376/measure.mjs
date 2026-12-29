// Issue 2376: how many git processes the worktree figures start, how many are
// alive at once, and how long starting them holds the main thread.
//
//   node spike/probes/2376/measure.mjs [worktrees=20] [refreshes=1,3]
//
// The real `GitService` and `WorktreeFinisher`, bundled as they are in this
// checkout, on a throwaway repository. The counting is done on `execFile`
// itself, so the same probe runs on the code before the fix and after it.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const worktrees = Number(process.argv[2] ?? 20);
const rounds = (process.argv[3] ?? '1,3').split(',').map(Number);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-2376-'));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });

const repo = path.join(dir, 'repo');
fs.mkdirSync(repo);
git(repo, 'init', '-q', '-b', 'main');
git(repo, 'config', 'user.name', 't');
git(repo, 'config', 'user.email', 't@t');
fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
git(repo, 'add', '.');
git(repo, 'commit', '-q', '-m', 'init');
// the primary checkout is one of them, as in `git worktree list`
for (let i = 1; i < worktrees; i++) git(repo, 'worktree', 'add', '-q', '-b', `w${i}`, path.join(dir, `w${i}`));

const out = path.join(dir, 'bundle.cjs');
await build({
  stdin: {
    contents: `export { GitService } from './src/main/git/git-service';
export { WorktreeFinisher } from './src/main/workspace/worktree-finish';`,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: out,
  logLevel: 'error',
});

const require = createRequire(import.meta.url);
const cp = require('child_process');
const real = cp.execFile;
let seen;
const reset = () => (seen = { started: 0, alive: 0, most: 0, ms: 0 });
cp.execFile = (...args) => {
  const at = performance.now();
  const child = real(...args);
  seen.ms += performance.now() - at;
  seen.started++;
  seen.alive++;
  seen.most = Math.max(seen.most, seen.alive);
  let over = false;
  const end = () => {
    if (!over) seen.alive--;
    over = true;
  };
  child.once('exit', end);
  child.once('error', end);
  return child;
};

const { GitService, WorktreeFinisher } = require(out);
const log = { debug() {}, info() {}, warn() {}, error() {}, child: () => log };
const project = { id: 'p1', name: 'r', color: '#5e9fe6', commonDir: path.join(repo, '.git'), primaryPath: repo, hiddenWorktrees: [] };
const gh = async () => ({ ok: false, out: '', err: '', failure: 'missing' });
const make = () =>
  new WorktreeFinisher({ git: new GitService(), gh, log, store: { listProjects: () => [project], upsertProject: () => true } });

reset();
await make().stats('p1'); // git and the disk warmed up
for (const n of rounds) {
  const f = make();
  reset();
  const at = performance.now();
  const got = await Promise.all(Array.from({ length: n }, () => f.stats('p1')));
  const wall = performance.now() - at;
  const read = got.every((g) => g?.worktrees.length === worktrees && g.worktrees.every((w) => w.ahead !== null && w.added !== null));
  console.log(
    `refreshes at once: ${n} | git started: ${seen.started} | most alive: ${seen.most} | ` +
      `main thread starting them: ${Math.round(seen.ms)} ms | all done after ${Math.round(wall)} ms | every figure read: ${read}`
  );
}
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

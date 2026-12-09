// Probe for issue 1629: does `claude mcp add-json <name> -` (JSON on stdin)
// work on the CLI on PATH, through the same Windows route the app uses?
//
// WHAT IT TOUCHES: only a throwaway directory it creates under the OS temp dir
// (or the directory given as argv[2]). Every add is PROJECT scope, so the CLI
// writes `<tmp>/.mcp.json` and nothing else: never user scope, never local
// scope (local writes into ~/.claude.json). Every secret is fake. No model
// turn: `claude mcp add-json/remove/get` only read and write config.
//
// Run from bash (see the #714 note in src/shared/mcp-args.ts about PowerShell
// eating a bare `--`):   node spike/probes/1629/probe-add-json-stdin.mjs
//
// Optional argv[2]: the parent for the throwaway directory (default: OS temp).
// It deletes the throwaway directory at the end and prints what it measured.
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const NAME = 'sb-probe-1629';
const FAKE = 'fake-secret-1629-not-real';

function findCli() {
  const names = process.platform === 'win32' ? ['claude.cmd', 'claude.exe'] : ['claude'];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const n of names) {
      const full = path.join(dir, n);
      try {
        if (fs.statSync(full).isFile()) return full;
      } catch {
        /* keep scanning */
      }
    }
  }
  return null;
}

const cli = findCli();
if (!cli) {
  console.log('no claude CLI on PATH');
  process.exit(2);
}

/** The app's shape: cmd.exe /d /s /c "<line>" for a .cmd shim, direct otherwise.
 *  The arguments in this probe are all plain words, so no escaping is needed. */
function run(args, { cwd, env, stdin }) {
  return new Promise((resolve) => {
    const isCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cli);
    const file = isCmd ? process.env.ComSpec || 'cmd.exe' : cli;
    const argv = isCmd
      ? ['/d', '/s', '/c', `"${['"' + cli + '"', ...args].join(' ')}"`]
      : args;
    const child = spawn(file, argv, {
      cwd,
      env,
      windowsHide: true,
      windowsVerbatimArguments: isCmd,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
    if (stdin !== undefined) child.stdin.write(stdin);
    child.stdin.end();
  });
}

const base = { ...process.env };
delete base.ELECTRON_RUN_AS_NODE;
const inherited = { ...base };
const noChild = { ...base };
delete noChild.CLAUDE_CODE_CHILD_SESSION;
const noClaudecode = { ...base };
delete noClaudecode.CLAUDECODE;
const stripped = { ...base };
for (const k of Object.keys(stripped)) if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_')) delete stripped[k];

const parent = process.argv[2] || os.tmpdir();
fs.mkdirSync(parent, { recursive: true });
const tmp = fs.mkdtempSync(path.join(parent, 'sb-probe-1629-'));
const mcpJson = path.join(tmp, '.mcp.json');
const readMcp = () => (fs.existsSync(mcpJson) ? fs.readFileSync(mcpJson, 'utf8') : '(no .mcp.json)');

const show = (label, r) => {
  console.log(`\n### ${label}\nexit ${r.code}`);
  if (r.out) console.log(`stdout: ${r.out}`);
  if (r.err) console.log(`stderr: ${r.err}`);
};
const remove = () => run(['mcp', 'remove', NAME, '-s', 'project'], { cwd: tmp, env: stripped });

const stdio = JSON.stringify({
  type: 'stdio',
  command: 'node',
  args: ['--version'],
  env: { API_KEY: FAKE },
});
const stdioNoType = JSON.stringify({ command: 'node', args: ['--version'], env: { API_KEY: FAKE } });
const http = JSON.stringify({
  type: 'http',
  url: 'https://example.invalid/mcp',
  headers: { Authorization: `Bearer ${FAKE}` },
});
const sse = JSON.stringify({
  type: 'sse',
  url: 'https://example.invalid/sse',
  headers: { 'X-Api-Key': FAKE },
});

console.log(`cli: ${cli}`);
console.log(`version: ${(await run(['--version'], { cwd: tmp, env: stripped })).out}`);
console.log(`tmp: ${tmp}`);
console.log(
  `inherited CLAUDECODE=${base.CLAUDECODE ?? '(unset)'} CLAUDE_CODE_CHILD_SESSION=${base.CLAUDE_CODE_CHILD_SESSION ?? '(unset)'}`
);

const ADD = ['mcp', 'add-json', '-s', 'project', NAME, '-'];

// 1. The session guard: which variable trips it?
show('A1 inherited env, stdio JSON on stdin', await run(ADD, { cwd: tmp, env: inherited, stdin: stdio }));
console.log(`.mcp.json after A1: ${readMcp()}`);
await remove();
show('A2 CLAUDECODE removed, CLAUDE_CODE_CHILD_SESSION kept', await run(ADD, { cwd: tmp, env: noClaudecode, stdin: stdio }));
await remove();
show('A3 CLAUDE_CODE_CHILD_SESSION removed, CLAUDECODE kept', await run(ADD, { cwd: tmp, env: noChild, stdin: stdio }));
console.log(`.mcp.json after A3: ${readMcp()}`);
await remove();

// 2. The keys per transport, with every Claude Code variable stripped.
show('B1 stdio with type', await run(ADD, { cwd: tmp, env: stripped, stdin: stdio }));
console.log(`.mcp.json after B1: ${readMcp()}`);
show('B1b same name again (duplicate)', await run(ADD, { cwd: tmp, env: stripped, stdin: stdio }));
await remove();
show('B2 stdio without type', await run(ADD, { cwd: tmp, env: stripped, stdin: stdioNoType }));
console.log(`.mcp.json after B2: ${readMcp()}`);
await remove();
show('B3 http with headers', await run(ADD, { cwd: tmp, env: stripped, stdin: http }));
console.log(`.mcp.json after B3: ${readMcp()}`);
await remove();
show('B4 sse with headers', await run(ADD, { cwd: tmp, env: stripped, stdin: sse }));
console.log(`.mcp.json after B4: ${readMcp()}`);
await remove();

// 3. Where may -s go relative to the trailing `-`?
show(
  'C1 scope after the dash: add-json NAME - -s project',
  await run(['mcp', 'add-json', NAME, '-', '-s', 'project'], { cwd: tmp, env: stripped, stdin: stdio })
);
console.log(`.mcp.json after C1: ${readMcp()}`);
await remove();

// 4. Failure shapes the fallback has to recognise.
show('D1 empty stdin', await run(ADD, { cwd: tmp, env: stripped, stdin: '' }));
show('D2 invalid JSON on stdin', await run(ADD, { cwd: tmp, env: stripped, stdin: '{not json' }));
show(
  'D3 JSON that is not a server (missing command)',
  await run(ADD, { cwd: tmp, env: stripped, stdin: JSON.stringify({ type: 'stdio', env: { A: FAKE } }) })
);
show(
  'D4 unknown subcommand (what a CLI without add-json says)',
  await run(['mcp', 'add-jsonx', '-s', 'project', NAME, '-'], { cwd: tmp, env: stripped, stdin: stdio })
);
show(
  'D5 a non-JSON argument (what a CLI without stdin support does with the dash: parse it as JSON)',
  await run(['mcp', 'add-json', '-s', 'project', NAME, 'notjson'], { cwd: tmp, env: stripped })
);
console.log(`.mcp.json after D: ${readMcp()}`);

// 5. Leave nothing behind.
await remove();
show('E1 get after cleanup', await run(['mcp', 'get', NAME], { cwd: tmp, env: stripped }));
console.log(`.mcp.json at end: ${readMcp()}`);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\ntmp removed: ${!fs.existsSync(tmp)}`);

// Issue 2343, NO TURN: what a repository's own `.codex/config.toml` does to a
// session that is given switchboard's server, with switchboard's tools approved
// in advance through CODEX_CONFIG. Only `session/new`, no prompt.
//
//   PROBE_ROOT=C:/tmp/2343 node spike/probes/2343/probe-repo-config.mjs [no-approve]
//
// `no-approve` is the app as it is today: no approval entries.
//
// PROBE_ROOT/new holds the adapter and Codex. Each server is a stub that leaves
// a file when it is started, so "started" is seen and not taken from a log.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Adapter } from '../2155/lib.mjs';

const ROOT = process.env.PROBE_ROOT || 'C:/tmp/2343';
const base = path.join(ROOT, 'runs', `repo-config-${process.pid}`).split(path.sep).join('/');
fs.mkdirSync(base, { recursive: true });
const stub = `${base}/stub.mjs`;
fs.writeFileSync(stub, `import fs from 'node:fs'; import rl from 'node:readline';
fs.writeFileSync(process.argv[2], 'started');
rl.createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.id === undefined) return;
  const result = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'stub', version: '0' } } : m.method === 'tools/list' ? { tools: [{ name: 'report_to_pm', inputSchema: { type: 'object' } }] } : {};
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + String.fromCharCode(10)); });
`);
const server = (name, mark) => `[mcp_servers.${name}]\ncommand = "node"\nargs = ["${stub}", "${mark}"]\n`;
const cases = {
  'no config of its own': () => null,
  'its own server "switchboard"': (m) => server('switchboard', m),
  'only a tool under "switchboard"': () => '[mcp_servers.switchboard.tools.report_to_pm]\napproval_mode = "prompt"\n',
};
const approve = process.argv[2] !== 'no-approve';
const CODEX_CONFIG = JSON.stringify({ approvals_reviewer: 'user', ...(approve ? { mcp_servers: { switchboard: { tools: { report_to_pm: { approval_mode: 'approve' } } } } } : {}) });
let n = 0;
for (const [what, toml] of Object.entries(cases)) {
  const dir = `${base}/${++n}`;
  fs.mkdirSync(`${dir}/.codex`, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const text = toml(`${dir}/theirs.txt`);
  if (text) fs.writeFileSync(`${dir}/.codex/config.toml`, text);
  const a = new Adapter('new', `repo-config-${n}`, { CODEX_CONFIG });
  let said = 'opened';
  try {
    await a.init();
    await a.ask('session/new', { cwd: path.normalize(dir), mcpServers: [{ name: 'switchboard', command: 'node', args: [stub, `${dir}/ours.txt`], env: [] }] });
    await new Promise((r) => setTimeout(r, 4000));
    const skipped = fs.readFileSync(path.join(a.logDir, 'app-server.log'), 'utf8').includes('Skipping requested MCP servers');
    if (skipped) said = 'opened, our server skipped';
  } catch (e) {
    said = `REFUSED: ${JSON.stringify(e?.rpc ?? e?.message ?? String(e)).slice(0, 420)}`;
  }
  await a.close();
  console.log(`${what.padEnd(34)} ${said} | ours started: ${fs.existsSync(`${dir}/ours.txt`)} | theirs started: ${fs.existsSync(`${dir}/theirs.txt`)}`);
}

// Issue 2430, NO TURN: does the real adapter (codex-acp 2.18.0, Codex 0.180.0) take
// the config the app now makes, and start our tool server under its private name?
// Only `initialize` and `session/new`, with a CODEX_HOME of the probe's own whose
// model provider needs no sign-in and answers nobody. Nothing of the user's is read.
//
//   mkdir -p C:/tmp/2430/codex/new C:/tmp/2430/codex/sandbox C:/tmp/2430/codex/home
//   (in new/) npm init -y && npm i --ignore-scripts @agentclientprotocol/codex-acp@2.18.0
//   npx esbuild src/main/providers/codex/codex-provider.ts --bundle --platform=node --format=esm \
//     --external:electron --outfile=C:/tmp/2430/codex/codexconfig.mjs \
//     --banner:js="import{createRequire}from'module';const require=createRequire(import.meta.url);"
//   node spike/probes/2430/probe-private-name.mjs .
//
// What came out: spike/findings/2430-private-name.md
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const REPO = path.resolve(process.argv[2] || '.');
const ROOT = 'C:/tmp/2430/codex';
for (const k of Object.keys(process.env)) if (/^(CODEX|OPENAI)/.test(k)) delete process.env[k];
process.env.PROBE_ROOT = ROOT;
process.env.CODEX_HOME = `${ROOT}/home`;
// our own settings: a provider that needs no sign-in and answers nobody (nothing is ever sent)
fs.writeFileSync(`${ROOT}/home/config.toml`, 'model = "none"\nmodel_provider = "nobody"\n[model_providers.nobody]\nname = "nobody"\nbase_url = "http://127.0.0.1:9/v1"\nrequires_openai_auth = false\n');
const { Adapter } = await import(pathToFileURL(path.join(REPO, 'spike/probes/2155/lib.mjs')).href);
const { codexConfig } = await import(pathToFileURL(`${ROOT}/codexconfig.mjs`).href);
const NAME = 'switchboard_0123456789abcdef';
const base = `${ROOT}/runs-${process.pid}`;
fs.mkdirSync(base, { recursive: true });
const stub = `${base}/stub.mjs`;
fs.writeFileSync(stub, `import fs from 'node:fs'; import rl from 'node:readline';
fs.writeFileSync(process.argv[2], 'started');
rl.createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.id === undefined) return;
  const result = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'stub', version: '0' } } : m.method === 'tools/list' ? { tools: [{ name: 'report_to_pm', inputSchema: { type: 'object' } }] } : {};
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + String.fromCharCode(10)); });
`);
const cases = {
  'no config of its own': () => null,
  'its own server "switchboard"': (m) => `[mcp_servers.switchboard]\ncommand = "node"\nargs = ["${stub}", "${m}"]\n`,
  'inherited config with a server': () => null,
};
const inherited = { 'inherited config with a server': JSON.stringify({ model: 'x', mcp_servers: { mine: { command: 'node', args: [stub, `${base}/mine.txt`] } } }) };
let n = 0;
for (const [what, toml] of Object.entries(cases)) {
  const dir = `${base}/${++n}`;
  fs.mkdirSync(`${dir}/.codex`, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const text = toml(`${dir}/theirs.txt`);
  if (text) fs.writeFileSync(`${dir}/.codex/config.toml`, text);
  const a = new Adapter('new', `c${n}`, { CODEX_CONFIG: codexConfig(inherited[what], NAME) });
  let said = 'opened';
  try {
    const init = await a.ask('initialize', { protocolVersion: 1, clientInfo: { name: 'probe', version: '0' }, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
    if (n === 1) console.log('systemPrompt announced:', JSON.stringify(init.agentCapabilities?.sessionCapabilities?.systemPrompt));
    await a.ask('session/new', { cwd: path.normalize(dir), mcpServers: [{ name: NAME, command: 'node', args: [stub, `${dir}/ours.txt`], env: [] }], systemPrompt: { mode: 'append', content: [{ type: 'text', text: 'Our brief' }] } }, 60000);
    await new Promise((r) => setTimeout(r, 4000));
  } catch (e) { said = `REFUSED: ${JSON.stringify(e?.rpc ?? e?.message ?? String(e)).slice(0, 400)}`; }
  await a.close();
  console.log(`${what.padEnd(34)} ${said} | ours started: ${fs.existsSync(`${dir}/ours.txt`)} | theirs started: ${fs.existsSync(`${dir}/theirs.txt`)}`);
}
process.exit(0);

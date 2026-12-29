// Issue 2343: a conversation opened again. No turn, or ONE with `--prompt`.
//
//   PROBE_ROOT=C:/tmp/2343 node spike/probes/2343/probe-load.mjs <name> <sessionId> <cwd>
//        [--read] [--system text] [--mode id] [--stub bus.cjs] [--prompt text]
//
// Prints what is sent again, kind by kind. `--read` uses the adapter's own
// `_session/read` instead of ACP's `session/load`: it opens nothing.
import fs from 'node:fs';
import path from 'node:path';
import { Adapter, ROOT, modeOf } from '../2155/lib.mjs';

const [name, sessionId, cwd, ...rest] = process.argv.slice(2);
const opt = (k) => (rest.includes(k) ? rest[rest.indexOf(k) + 1] : undefined);
fs.mkdirSync(path.join(ROOT, 'sandbox'), { recursive: true });
const a = new Adapter('new', `load-${name}`, { CODEX_CONFIG: JSON.stringify({ approvals_reviewer: 'user' }) });
const text = opt('--system');
const stub = opt('--stub');
const mcpServers = stub ? [{ name: 'switchboard', command: process.execPath, args: [stub, path.join(ROOT, `${name}-calls.log`)], env: [] }] : [];
try {
  await a.init();
  const t = Date.now();
  if (rest.includes('--read')) await a.ask('_session/read', { sessionId, cwd });
  else {
    const r = await a.ask('session/load', { sessionId, cwd, mcpServers, ...(text ? { systemPrompt: { mode: 'append', content: [{ type: 'text', text }] } } : {}) });
    console.log(`opened in mode ${modeOf(r)}`);
  }
  console.log(`answered after ${Date.now() - t} ms; sent before that:`);
  for (const f of a.frames.filter((x) => x.method === 'session/update')) {
    const u = f.params.update;
    if (u.sessionUpdate === 'available_commands_update') continue;
    const { sessionUpdate, ...more } = u;
    console.log(`  ${sessionUpdate} ${JSON.stringify(more).slice(0, 330)}`);
  }
  if (opt('--mode')) await a.ask('session/set_config_option', { sessionId, configId: 'mode', value: opt('--mode') });
  if (opt('--prompt')) {
    a.frames.length = 0;
    const r = await a.ask('session/prompt', { sessionId, prompt: [{ type: 'text', text: opt('--prompt') }] }, 100_000);
    console.log(`asked us: ${JSON.stringify(a.asked.map((p) => p.toolCall.title ?? p.toolCall.toolCallId))}`);
    console.log(`tools: ${JSON.stringify(a.updates('tool_call').map((u) => u.title))}`);
    console.log(`reply: ${JSON.stringify(a.text())} (${r.stopReason})`);
  }
} catch (e) {
  console.log(`ERROR ${e.message} ${JSON.stringify(e.rpc ?? '')}`);
} finally {
  await a.close();
}
